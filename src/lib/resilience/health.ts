/**
 * Health & diagnostics runner — powers /api/system/health.
 *
 *   quickHealth()     — CHEAP, cached, used by the frontend 30s poll and
 *                       the module gates (registry snapshots + service
 *                       probes with a short cache + cached DB ping).
 *
 *   runDiagnostics()  — DEEP, uncached, admin-triggered "Run Full
 *                       Diagnostics": probes every module's representative
 *                       DB table, inspects server memory, counts frontend
 *                       crashes, probes the mini-services, and attaches
 *                       fix points to every failing component. Never
 *                       throws — a broken component becomes a failed
 *                       check inside the report, not a 500.
 */

import { RESILIENCE_MODULES, findModule, moduleFixPoints } from './modules'
import {
  getAllModuleHealth, getModuleHealth, recordProbeResult,
  type ModuleHealthSnapshot,
} from './registry'
import { getBreaker } from './circuit-breaker'
import { listIncidents, countOpenIncidents, type IncidentRecord } from './incidents'

// ─── Types ─────────────────────────────────────────────────────────────

export type HealthStatus = 'healthy' | 'degraded' | 'critical'

export interface ServiceProbe {
  id: string
  name: string
  status: 'healthy' | 'down'
  latencyMs: number | null
  fixPoints: string[]
}

export interface DatabaseCheck {
  status: 'healthy' | 'down'
  latencyMs: number | null
  provider: string
  detail: string
  fixPoints: string[]
}

export interface ServerCheck {
  status: 'healthy' | 'degraded'
  uptimeSec: number
  memory: { rssMb: number; heapUsedMb: number; heapTotalMb: number }
  nodeVersion: string
  fixPoints: string[]
}

export interface FrontendCheck {
  status: 'healthy' | 'degraded'
  crashes24h: number | null
  lastCrash: { title: string; at: string } | null
  fixPoints: string[]
}

export interface QuickHealthReport {
  generatedAt: string
  overall: HealthStatus
  modules: ModuleHealthSnapshot[]
  services: ServiceProbe[]
  database: DatabaseCheck
  server: ServerCheck
  openIncidents: number | null
}

export interface DiagnosticsReport extends QuickHealthReport {
  deep: true
  moduleProbes: Array<{
    key: string
    name: string
    ok: boolean
    latencyMs: number
    detail: string
    fixPoints: string[]
  }>
  frontend: FrontendCheck
  recentIncidents: IncidentRecord[]
}

// ─── Server info ───────────────────────────────────────────────────────

function serverCheck(): ServerCheck {
  const m = process.memoryUsage()
  const memory = {
    rssMb: Math.round((m.rss / 1024 / 1024) * 10) / 10,
    heapUsedMb: Math.round((m.heapUsed / 1024 / 1024) * 10) / 10,
    heapTotalMb: Math.round((m.heapTotal / 1024 / 1024) * 10) / 10,
  }
  // heap pressure heuristic: >85% of committed heap = degraded
  const heapPressure = memory.heapTotalMb > 0 && memory.heapUsedMb / memory.heapTotalMb > 0.85
  return {
    status: heapPressure ? 'degraded' : 'healthy',
    uptimeSec: Math.floor(process.uptime()),
    memory,
    nodeVersion: process.version,
    fixPoints: heapPressure ? findModule('server')?.fixPoints ?? [] : [],
  }
}

// ─── Database check (cached) ───────────────────────────────────────────

const DB_CACHE_TTL = 20_000
let _dbCache: { at: number; result: DatabaseCheck } | null = null

async function pingDatabase(fresh = false): Promise<DatabaseCheck> {
  if (!fresh && _dbCache && Date.now() - _dbCache.at < DB_CACHE_TTL) return _dbCache.result
  const began = Date.now()
  const provider = (process.env.DATABASE_URL || '').startsWith('file:')
    ? 'SQLite'
    : (process.env.DATABASE_URL || '').includes('postgres')
      ? 'PostgreSQL'
      : 'unknown'
  try {
    const { db } = await import('@/lib/db')
    await withTimeout(db.$queryRaw`SELECT 1`, 3000)
    const result: DatabaseCheck = {
      status: 'healthy',
      latencyMs: Date.now() - began,
      provider,
      detail: 'connection ok (SELECT 1)',
      fixPoints: [],
    }
    _dbCache = { at: Date.now(), result }
    return result
  } catch (error) {
    const result: DatabaseCheck = {
      status: 'down',
      latencyMs: Date.now() - began,
      provider,
      detail: (error instanceof Error ? error.message : String(error)).slice(0, 200),
      fixPoints: findModule('database')?.fixPoints ?? [],
    }
    _dbCache = { at: Date.now(), result }
    return result
  }
}

// ─── Service probes (short cache) ──────────────────────────────────────

const SVC_CACHE_TTL = 15_000
let _svcCache: { at: number; result: ServiceProbe[] } | null = null

async function probeServices(fresh = false): Promise<ServiceProbe[]> {
  if (!fresh && _svcCache && Date.now() - _svcCache.at < SVC_CACHE_TTL) return _svcCache.result
  const { MICROSERVICES, probeService } = await import('@/lib/microservices')
  const probes = await Promise.all(
    MICROSERVICES.map(async (svc): Promise<ServiceProbe> => {
      const status = await probeService(svc)
      return {
        id: svc.id,
        name: svc.name,
        status: status.status,
        latencyMs: status.latencyMs,
        fixPoints: status.status === 'healthy' ? [] : [
          `The ${svc.name} mini-service on :${svc.port} is not answering its /health probe`,
          'Use Admin → Microservices → Restart service (graceful respawn, one attempt per 30s)',
          `From the server shell: cd mini-services/${svc.dir} && bun run dev (logs: /tmp/${svc.id}.log)`,
          'The app degrades gracefully without this service — check which modules consume it: ' + svc.relatedModules.join(', '),
        ],
      }
    }),
  )
  _svcCache = { at: Date.now(), result: probes }
  return probes
}

// ─── Per-module DB probe ───────────────────────────────────────────────

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms)),
  ])
}

async function probeModuleTable(moduleKey: string): Promise<{ ok: boolean; latencyMs: number; detail: string }> {
  const mod = findModule(moduleKey)
  if (!mod?.dbModel) return { ok: true, latencyMs: 0, detail: 'no dedicated storage' }
  const began = Date.now()
  try {
    const { db } = await import('@/lib/db')
    // representative table for the module's data domain
    const model = (db as unknown as Record<string, { count: (args?: { take?: number }) => Promise<number> }>)[mod.dbModel]
    if (!model?.count) return { ok: false, latencyMs: Date.now() - began, detail: `model ${mod.dbModel} unavailable` }
    const count = await withTimeout(model.count({ take: 1 }), 2500)
    return { ok: true, latencyMs: Date.now() - began, detail: `${mod.dbModel}: ${count} rows` }
  } catch (error) {
    return { ok: false, latencyMs: Date.now() - began, detail: (error instanceof Error ? error.message : String(error)).slice(0, 160) }
  }
}

// ─── Overall status ────────────────────────────────────────────────────

function overallStatus(modules: ModuleHealthSnapshot[], db: DatabaseCheck, services: ServiceProbe[]): HealthStatus {
  if (db.status === 'down') return 'critical'
  const isolatedOrDown = modules.filter((m) => m.status === 'isolated' || m.status === 'down')
  if (isolatedOrDown.length > 0) return isolatedOrDown.length >= 3 ? 'critical' : 'degraded'
  if (modules.some((m) => m.status === 'degraded')) return 'degraded'
  if (services.some((s) => s.status === 'down')) return 'degraded'
  return 'healthy'
}

// ─── Public API ────────────────────────────────────────────────────────

export async function quickHealth(): Promise<QuickHealthReport> {
  const [database, services, openIncidents] = await Promise.all([
    pingDatabase(),
    probeServices(),
    countOpenIncidents(),
  ])
  // reflect DB probe on the database module record
  recordProbeResult('database', database.status === 'healthy', database.detail, database.latencyMs ?? 0)

  const modules = getAllModuleHealth()
  return {
    generatedAt: new Date().toISOString(),
    overall: overallStatus(modules, database, services),
    modules,
    services,
    database,
    server: serverCheck(),
    openIncidents,
  }
}

export async function runDiagnostics(): Promise<DiagnosticsReport> {
  // fresh DB + service checks (no cache)
  const [database, services] = await Promise.all([pingDatabase(true), probeServices(true)])
  recordProbeResult('database', database.status === 'healthy', database.detail, database.latencyMs ?? 0)
  recordProbeResult('server', true, `uptime ${Math.floor(process.uptime())}s`, 0)

  // probe every module's representative table in parallel (2.5s cap each)
  const moduleProbes = await Promise.all(
    RESILIENCE_MODULES.filter((m) => m.kind === 'app' || m.key === 'auth').map(async (m) => {
      const probe = await probeModuleTable(m.key)
      recordProbeResult(m.key, probe.ok, probe.detail, probe.latencyMs)
      return {
        key: m.key,
        name: m.name,
        ok: probe.ok,
        latencyMs: probe.latencyMs,
        detail: probe.detail,
        fixPoints: probe.ok ? [] : moduleFixPoints(m.key),
      }
    }),
  )

  const modules = getAllModuleHealth()

  // frontend crash stats (reported by ModuleErrorBoundary via POST /api/system/incidents)
  let frontend: FrontendCheck = {
    status: 'healthy',
    crashes24h: null,
    lastCrash: null,
    fixPoints: [],
  }
  try {
    const since = new Date(Date.now() - 24 * 3600_000)
    const { db } = await import('@/lib/db')
    const rows = await db.systemIncident.findMany({
      where: { component: 'frontend', occurredAt: { gte: since } },
      orderBy: { occurredAt: 'desc' },
      take: 100,
      select: { title: true, occurredAt: true, status: true },
    })
    frontend = {
      status: rows.length >= 5 ? 'degraded' : 'healthy',
      crashes24h: rows.length,
      lastCrash: rows[0] ? { title: rows[0].title, at: rows[0].occurredAt.toISOString() } : null,
      fixPoints: rows.length === 0 ? [] : [
        'A module crashed in the browser — the error boundary kept the rest of the app usable',
        'Open the incident for the exact component stack and module',
        'Repeated crashes of one module usually mirror a backend incident at the same time — cross-check Incidents',
        'If crashes persist after backend recovery, hard-reload to clear a stale bundle',
      ],
    }
  } catch {
    frontend = { ...frontend, crashes24h: null }
  }

  const [openIncidents, recentIncidents] = await Promise.all([
    countOpenIncidents(),
    listIncidents({ limit: 25 }),
  ])

  return {
    generatedAt: new Date().toISOString(),
    deep: true,
    overall: overallStatus(modules, database, services),
    modules,
    services,
    database,
    server: serverCheck(),
    openIncidents,
    moduleProbes,
    frontend,
    recentIncidents,
  }
}

/** Single-module deep check (admin "Probe" action). */
export async function probeSingleModule(moduleKey: string): Promise<ModuleHealthSnapshot | null> {
  const probe = await probeModuleTable(moduleKey)
  recordProbeResult(moduleKey, probe.ok, probe.detail, probe.latencyMs)
  if (!probe.ok) {
    const mod = findModule(moduleKey)
    const { recordIncident } = await import('./incidents')
    recordIncident({
      moduleKey,
      moduleName: mod?.name ?? moduleKey,
      component: 'database',
      severity: 'high',
      title: `${mod?.name ?? moduleKey} data probe failed`,
      message: probe.detail,
      errorCode: 'PROBE_FAIL',
      suggestions: moduleFixPoints(moduleKey),
      meta: { probe: true },
    })
  }
  return getModuleHealth(moduleKey)
}

/** Admin "Restart module" — breaker + counters reset, then a fresh probe. */
export async function restartModule(moduleKey: string): Promise<{ health: ModuleHealthSnapshot | null; note: string }> {
  const { resetModuleRuntime } = await import('./registry')
  resetModuleRuntime(moduleKey)
  const health = await probeSingleModule(moduleKey)
  return {
    health,
    note: `Circuit breaker reset and error counters cleared for ${findModule(moduleKey)?.name ?? moduleKey}. A fresh data probe was executed.`,
  }
}

// re-export for the API routes
export { getBreaker }
