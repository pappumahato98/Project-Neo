/**
 * Incident manager — the persistent "black box" of the resilience layer.
 *
 * Every failure the guard sees (and every frontend crash reported by the
 * ModuleErrorBoundary) becomes an incident with:
 *   · module + component (backend / frontend / database / server / service)
 *   · severity (critical / high / medium / low)
 *   · a stable signature for dedupe (same error ≠ new incident, it bumps
 *     `occurrences` and `lastSeenAt` instead)
 *   · numbered fix points the admin page renders as an actionable checklist
 *
 * PERSISTENCE MODEL — the recording path must NEVER throw (it runs inside
 * error handlers; a throwing recorder would mask the original error):
 *   1. incident goes into an in-memory ring immediately (survives DB outages)
 *   2. best-effort write/merge into the SystemIncident table
 *   3. listing merges DB rows (source of truth) with the memory ring for
 *      incidents that could not be persisted (DB down)
 *
 * SELF-HEALING: every SystemIncident query is wrapped in healAndRetry —
 * if the table is missing (PostgreSQL 42P01, e.g. a deployment whose
 * startup sync predated this model, or a cold wake where all startup heal
 * attempts failed), the schema is healed on demand (CREATE TABLE IF NOT
 * EXISTS) and the query retried once. Without this, the incidents
 * "black box" stayed volatile-only for the whole process lifetime while
 * the DB filled with 42P01 errors.
 */

import type { Prisma } from '@prisma/client'
import { sanitizeErrorText } from '@/lib/api-error-detail'
import { healAndRetry } from '@/lib/schema-heal'

/**
 * SECURITY: incident messages are rendered in the admin Incidents UI — they
 * must never carry raw SQL, build paths or bundler identifiers from the
 * underlying database/driver error. Sanitized once here (the single
 * recording choke point) so every producer (guard, routes, frontend
 * boundary reports) is covered.
 */
function sanitizeIncidentMessage(message: string): string {
  const clean = sanitizeErrorText(message, 1000)
  return clean || 'No further detail is available.'
}

export type IncidentComponent = 'backend' | 'frontend' | 'database' | 'server' | 'service' | 'external'
export type IncidentSeverity = 'critical' | 'high' | 'medium' | 'low'
export type IncidentStatus = 'open' | 'acknowledged' | 'resolved'

export interface IncidentInput {
  moduleKey: string
  moduleName: string
  component: IncidentComponent
  severity: IncidentSeverity
  title: string
  message: string
  errorCode?: string | null
  suggestions?: string[]
  meta?: Record<string, unknown>
  propertyId?: string | null
  reportedBy?: string | null
}

export interface IncidentRecord {
  id: string
  moduleKey: string
  moduleName: string
  component: IncidentComponent
  severity: IncidentSeverity
  status: IncidentStatus
  title: string
  message: string
  errorCode: string | null
  occurrences: number
  suggestions: string[]
  meta: Record<string, unknown> | null
  propertyId: string | null
  reportedBy: string | null
  occurredAt: string
  lastSeenAt: string
  resolvedAt: string | null
  resolvedBy: string | null
  resolutionNote: string | null
  /** true while the incident only exists in the memory ring (DB was down) */
  volatileOnly: boolean
}

// ─── Memory ring ───────────────────────────────────────────────────────

const RING_SIZE = 150
const DEDUPE_WINDOW_MS = 10 * 60 // same signature within 10 min → merge

const G = globalThis as unknown as { __meridianIncidentRing?: IncidentRecord[] }
const RING: IncidentRecord[] = G.__meridianIncidentRing ?? []
G.__meridianIncidentRing = RING

function rid(): string {
  return `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function incidentSignature(moduleKey: string, errorCode: string | null | undefined, message: string): string {
  const norm = message
    .toLowerCase()
    .replace(/[0-9a-f]{8,}/g, '#id') // ids / hex
    .replace(/\b\d{2,}\b/g, '#n')    // numbers
    .replace(/[^a-z #]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 12)
    .join(' ')
    .slice(0, 120)
  return `${moduleKey}:${errorCode || 'ERR'}:${norm || 'unknown'}`
}

// ─── DB access (lazy, best-effort) ─────────────────────────────────────

async function db() {
  const { db } = await import('@/lib/db')
  return db
}

function rowToRecord(row: Prisma.SystemIncidentGetPayload<object>): IncidentRecord {
  return {
    id: row.id,
    moduleKey: row.moduleKey,
    moduleName: row.moduleName,
    component: row.component as IncidentComponent,
    severity: row.severity as IncidentSeverity,
    status: row.status as IncidentStatus,
    title: row.title,
    message: row.message,
    errorCode: row.errorCode,
    occurrences: row.occurrences,
    suggestions: safeParseArray(row.suggestions),
    meta: row.meta ? safeParseRecord(row.meta) : null,
    propertyId: row.propertyId,
    reportedBy: row.reportedBy,
    occurredAt: row.occurredAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    resolvedBy: row.resolvedBy,
    resolutionNote: row.resolutionNote,
    volatileOnly: false,
  }
}

function safeParse(json: string | null | undefined): Record<string, unknown> | string[] {
  if (!json) return []
  try {
    return JSON.parse(json)
  } catch {
    return []
  }
}

/** Typed accessors for the two JSON shapes this table stores. */
function safeParseArray(json: string | null | undefined): string[] {
  const parsed = safeParse(json)
  return Array.isArray(parsed) ? parsed : []
}

function safeParseRecord(json: string | null | undefined): Record<string, unknown> | null {
  const parsed = safeParse(json)
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
}

// ─── Record / merge ────────────────────────────────────────────────────

/**
 * Record an incident. Fire-and-forget safe: returns the (volatile) record
 * synchronously; DB persistence happens in the background.
 */
export function recordIncident(input: IncidentInput): IncidentRecord {
  const signature = incidentSignature(input.moduleKey, input.errorCode, input.message)
  const now = new Date()

  // 1. merge into an existing open incident (memory ring first)
  const existingMem = RING.find(
    (i) => i.status !== 'resolved' && i.moduleKey === input.moduleKey && signatureMatches(i, signature)
      && Date.now() - Date.parse(i.lastSeenAt) < DEDUPE_WINDOW_MS,
  )
  if (existingMem) {
    existingMem.occurrences += 1
    existingMem.lastSeenAt = now.toISOString()
    existingMem.message = sanitizeIncidentMessage(input.message)
    existingMem.suggestions = input.suggestions ?? existingMem.suggestions
    void mergePersist(existingMem, signature)
    return existingMem
  }

  const record: IncidentRecord = {
    id: rid(),
    moduleKey: input.moduleKey,
    moduleName: input.moduleName,
    component: input.component,
    severity: input.severity,
    status: 'open',
    title: input.title.slice(0, 200),
    message: sanitizeIncidentMessage(input.message),
    errorCode: input.errorCode ?? null,
    occurrences: 1,
    suggestions: input.suggestions ?? [],
    meta: input.meta ?? null,
    propertyId: input.propertyId ?? null,
    reportedBy: input.reportedBy ?? null,
    occurredAt: now.toISOString(),
    lastSeenAt: now.toISOString(),
    resolvedAt: null,
    resolvedBy: null,
    resolutionNote: null,
    volatileOnly: true,
  }
  RING.push(record)
  if (RING.length > RING_SIZE) RING.splice(0, RING.length - RING_SIZE)

  void persistNew(record, signature)
  return record
}

function signatureMatches(record: IncidentRecord, signature: string): boolean {
  // memory records carry their signature in meta to keep merging exact
  if (record.meta && typeof record.meta === 'object' && '__sig' in (record.meta as Record<string, unknown>)) {
    return (record.meta as Record<string, unknown>).__sig === signature
  }
  return incidentSignature(record.moduleKey, record.errorCode, record.message) === signature
}

async function persistNew(record: IncidentRecord, signature: string): Promise<void> {
  try {
    const client = await db()
    const created = await healAndRetry(() => client.systemIncident.create({
      data: {
        moduleKey: record.moduleKey,
        moduleName: record.moduleName,
        component: record.component,
        severity: record.severity,
        status: record.status,
        title: record.title,
        message: record.message,
        errorCode: record.errorCode,
        signature,
        occurrences: record.occurrences,
        suggestions: JSON.stringify(record.suggestions),
        meta: JSON.stringify({ ...(record.meta ?? {}), __sig: signature }),
        propertyId: record.propertyId,
        reportedBy: record.reportedBy,
        occurredAt: new Date(record.occurredAt),
        lastSeenAt: new Date(record.lastSeenAt),
      },
    }), ['SystemIncident'])
    // adopt the DB id — subsequent merges update the row
    record.id = created.id
    record.volatileOnly = false
  } catch {
    /* DB unavailable — the memory ring already holds the incident */
  }
}

async function mergePersist(record: IncidentRecord, signature: string): Promise<void> {
  if (record.volatileOnly) return // never persisted; persistNew owns it
  try {
    const client = await db()
    await healAndRetry(() => client.systemIncident.update({
      where: { id: record.id },
      data: {
        occurrences: { set: record.occurrences },
        lastSeenAt: new Date(record.lastSeenAt),
        message: record.message,
        severity: record.severity, // may escalate
        suggestions: JSON.stringify(record.suggestions),
      },
    }), ['SystemIncident']).catch(async () => {
      // id not in DB (ring recovered from a different boot) — create instead
      await persistNew(record, signature)
    })
  } catch {
    /* best-effort */
  }
}

// ─── Query / update ────────────────────────────────────────────────────

export interface IncidentFilters {
  status?: IncidentStatus | 'all'
  severity?: IncidentSeverity | 'all'
  component?: IncidentComponent | 'all'
  moduleKey?: string | 'all'
  limit?: number
}

export async function listIncidents(filters: IncidentFilters = {}): Promise<IncidentRecord[]> {
  const limit = Math.min(200, Math.max(1, filters.limit ?? 50))
  let dbRows: IncidentRecord[] = []
  let dbOk = true
  try {
    const client = await db()
    const where: Prisma.SystemIncidentWhereInput = {}
    if (filters.status && filters.status !== 'all') where.status = filters.status
    if (filters.severity && filters.severity !== 'all') where.severity = filters.severity
    if (filters.component && filters.component !== 'all') where.component = filters.component
    if (filters.moduleKey && filters.moduleKey !== 'all') where.moduleKey = filters.moduleKey
    const rows = await healAndRetry(() => client.systemIncident.findMany({
      where,
      orderBy: [{ status: 'asc' }, { lastSeenAt: 'desc' }],
      take: limit,
    }), ['SystemIncident'])
    dbRows = rows.map(rowToRecord)
  } catch {
    dbOk = false
  }

  // merge volatile ring entries (DB-down incidents) on top
  const dbIds = new Set(dbRows.map((r) => r.id))
  const volatile = RING.filter((r) => r.volatileOnly || !dbIds.has(r.id))
  const merged = [...volatile, ...dbRows]

  // re-apply filters on the merged set (ring rows bypassed DB filters)
  const filtered = merged.filter((r) => {
    if (filters.status && filters.status !== 'all' && r.status !== filters.status) return false
    if (filters.severity && filters.severity !== 'all' && r.severity !== filters.severity) return false
    if (filters.component && filters.component !== 'all' && r.component !== filters.component) return false
    if (filters.moduleKey && filters.moduleKey !== 'all' && r.moduleKey !== filters.moduleKey) return false
    return true
  })

  const order: Record<IncidentStatus, number> = { open: 0, acknowledged: 1, resolved: 2 }
  filtered.sort((a, b) =>
    order[a.status] - order[b.status] || Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))
  return filtered.slice(0, limit)
}

export async function countOpenIncidents(): Promise<number | null> {
  try {
    const client = await db()
    return await healAndRetry(
      () => client.systemIncident.count({ where: { status: { not: 'resolved' } } }),
      ['SystemIncident'],
    )
  } catch {
    // DB down — count from ring
    return RING.filter((r) => r.status !== 'resolved').length
  }
}

export async function updateIncidentStatus(
  id: string,
  status: IncidentStatus,
  by: string,
  note?: string,
): Promise<IncidentRecord | null> {
  // update the memory ring twin (if present) so the UI reflects it instantly
  const mem = RING.find((r) => r.id === id)
  if (mem) {
    mem.status = status
    mem.resolvedAt = status === 'resolved' ? new Date().toISOString() : null
    mem.resolvedBy = status === 'resolved' ? by : null
    mem.resolutionNote = note ?? mem.resolutionNote
    mem.volatileOnly = mem.volatileOnly && status !== 'resolved'
  }

  try {
    const client = await db()
    const row = await healAndRetry(() => client.systemIncident.update({
      where: { id },
      data: {
        status,
        resolvedAt: status === 'resolved' ? new Date() : null,
        resolvedBy: status === 'resolved' ? by : null,
        resolutionNote: note,
      },
    }), ['SystemIncident'])
    return rowToRecord(row)
  } catch {
    return mem ?? null
  }
}
