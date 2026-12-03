/**
 * DB Guard — the permission layer of the Five-Layer Defense Framework.
 * (docs/FIVE_LAYER_DEFENSE.md — Layers 1 & 4)
 *
 * Enforces, mechanically and in the system (not in prompts):
 *
 *   deny: write, delete on prod
 *
 * Environment classification (fail-closed):
 *   1. DB_ENV=dev|staging|production — explicit, always respected
 *   2. file: (SQLite)                     → dev
 *   3. postgres on localhost/127.0.0.1/::1 → staging
 *   4. anything else (remote host)        → production  ← the incident's vector
 *
 * In production every write operation (create/update/delete/upsert/… and
 * $executeRaw/$executeRawUnsafe) is REJECTED before it reaches the database,
 * with a typed error + console alert + in-memory denial log surfaced in the
 * admin console. Reads are always allowed (least privilege: an agent that
 * must touch prod gets SELECT only).
 *
 * The one escape hatch is a deliberate, human-set deployment flag:
 *
 *   ALLOW_PROD_WRITES=1
 *
 * …set by an operator at deploy/migration time (the "human approval gate",
 * Layer 3). While set, writes pass but are counted and loudly announced.
 *
 * The Nov 30 incident (an agent's routine SystemSetting upsert reaching the
 * production Supabase database, stopped only by a coincidentally-firing FK)
 * would have been blocked here — at the permission layer, loudly, instead of
 * by luck. See worklog Session 54 and docs/FIVE_LAYER_DEFENSE.md §1.
 */

import { hasPostgresConfigured } from '@/lib/env'
import { normalizeRuntimeDbUrl } from '@/lib/db-url'

export type DbEnvironment = 'dev' | 'staging' | 'production'
export type DbWriteMode = 'allowed' | 'denied' | 'override'

/** Model/query operations that mutate data. */
const WRITE_OPERATIONS = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
])

/** Raw operations that mutate data ($queryRaw* are reads — allowed). */
const RAW_WRITE_OPERATIONS = new Set(['$executeRaw', '$executeRawUnsafe'])

// ─── Environment classification (fail-closed) ──────────────────────────

export function classifyDbEnvironment(url: string = process.env.DATABASE_URL || ''): DbEnvironment {
  const explicit = (process.env.DB_ENV || '').toLowerCase()
  if (explicit === 'dev' || explicit === 'staging' || explicit === 'production') {
    return explicit
  }
  if (!url) return 'dev' // no DB configured — nothing to protect
  if (url.startsWith('file:')) return 'dev' // local SQLite sandbox
  if (url.startsWith('postgresql://') || url.startsWith('postgres://')) {
    try {
      const host = new URL(url).hostname
      // NOTE: WHATWG URL keeps the brackets on IPv6 literals ('[::1]') —
      // both forms are loopback and classify as staging.
      if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]' || host.endsWith('.localhost')) {
        return 'staging' // local Postgres
      }
    } catch {
      // unparseable URL → fall through to the fail-closed default
    }
    return 'production' // ANY non-local remote host is treated as production
  }
  return 'production' // unknown scheme → fail closed
}

/** Human-readable provider label for the admin console. */
export function dbProviderLabel(url: string = process.env.DATABASE_URL || ''): string {
  if (url.startsWith('file:')) return 'SQLite'
  if (url.includes('.supabase.co') || url.includes('.supabase.com')) return 'Supabase PostgreSQL'
  if (url.startsWith('postgresql://') || url.startsWith('postgres://')) return 'PostgreSQL'
  return 'Unknown'
}

// ─── Guard state (per process; surfaced via /api/admin/backup) ─────────

export interface DbGuardStatus {
  environment: DbEnvironment
  provider: string
  writeMode: DbWriteMode
  guardArmed: boolean
  allowOverrideSet: boolean
  deniedAttempts: number
  lastDenialAt: string | null
  overrideWriteCount: number
  policy: string
  recentDenials: { at: string; model: string; operation: string }[]
}

interface GuardRuntime {
  environment: DbEnvironment
  deniedCount: number
  lastDenialAt: string | null
  overrideWriteCount: number
  overrideBannerShown: boolean
  recentDenials: { at: string; model: string; operation: string }[]
}

const runtime: GuardRuntime = {
  environment: classifyDbEnvironment(),
  deniedCount: 0,
  lastDenialAt: null,
  overrideWriteCount: 0,
  overrideBannerShown: false,
  recentDenials: [],
}

function allowOverride(): boolean {
  return process.env.ALLOW_PROD_WRITES === '1'
}

/** True when this process classifies its database as production. */
export function isProductionDb(): boolean {
  return runtime.environment === 'production'
}

/**
 * True when this process classifies its database as production AND the
 * human-set override is NOT active — i.e. every write WILL be denied.
 *
 * Layer 3 (Human Approval Gate) for tooling: startup schema-sync, the
 * request-time safety net and admin repair paths call this BEFORE issuing
 * write-shaped SQL, and DEFER to the prepared-SQL operator path instead of
 * hammering the guard with doomed writes (a boot-time ritual that is
 * denied every single time is denial *noise* — and denials are meant to
 * be signal, docs/FIVE_LAYER_DEFENSE.md §6).
 */
export function prodWritesDenied(): boolean {
  return runtime.environment === 'production' && !allowOverride()
}

/** Writes allowed? (non-prod always; prod only with the human-set override) */
function writesAllowed(): boolean {
  if (runtime.environment !== 'production') return true
  return allowOverride()
}

// ─── Typed error ─────────────────────────────────────────────────────────

export class DbWriteBlockedError extends Error {
  readonly code = 'DB_WRITE_BLOCKED_IN_PRODUCTION'
  constructor(model: string, operation: string) {
    super(
      `[db-guard] WRITE BLOCKED — ${operation} on ${model} was denied: this instance classifies ` +
        `its database as PRODUCTION (Five-Layer Defense L1/L4). Reads are permitted; writes require ` +
        `the human-approved deployment path (ALLOW_PROD_WRITES=1 set by an operator).`,
    )
    this.name = 'DbWriteBlockedError'
  }
}

// ─── Denial bookkeeping (console + ring buffer + security event) ────────

function recordDenial(model: string, operation: string): void {
  const at = new Date().toISOString()
  runtime.deniedCount += 1
  runtime.lastDenialAt = at
  runtime.recentDenials.unshift({ at, model, operation })
  if (runtime.recentDenials.length > 20) runtime.recentDenials.length = 20

  console.error(
    `[db-guard] DENIED ${operation} on ${model} — database classified as PRODUCTION; ` +
      `writes are blocked in the permission layer (docs/FIVE_LAYER_DEFENSE.md L1/L4).`,
  )

  // Best-effort security event. Uses its OWN unguarded PrismaClient on purpose:
  // the audit trail must never be blocked by the control it audits (and a
  // guarded write here would recurse). The URL is still made POOLER-SAFE
  // (pgbouncer=true) via the canonical normalizer — an unprepared audit write
  // that dies with SQLSTATE 26000 "prepared statement does not exist" on a
  // Supavisor backend swap would silently lose the denial record. The audit
  // trail must never be blocked by the control it audits — nor by the pooler.
  // Fire-and-forget, never throws.
  if (hasPostgresConfigured()) {
    import('@prisma/client')
      .then(({ PrismaClient }) => {
        const pc = new PrismaClient({
          datasources: { db: { url: normalizeRuntimeDbUrl(process.env.DATABASE_URL || '') } },
        })
        return pc.securityEvent
          .create({
            data: {
              type: 'permission_denied',
              level: 'critical',
              details: `db-guard blocked ${operation} on ${model} — production database (L1/L4)`.slice(0, 2000),
            },
          })
          .catch(() => {})
          .finally(() => pc.$disconnect().catch(() => {}))
      })
      .catch(() => {})
  }
}

function recordOverrideWrite(model: string, operation: string): void {
  runtime.overrideWriteCount += 1
  if (!runtime.overrideBannerShown) {
    runtime.overrideBannerShown = true
    console.warn(
      '[db-guard] PROD WRITE MODE — writes are permitted because ALLOW_PROD_WRITES=1 ' +
        '(human-approved deployment window). Every write is counted while this is set.',
    )
  }
  if (runtime.overrideWriteCount <= 3 || runtime.overrideWriteCount % 100 === 0) {
    console.warn(`[db-guard] prod write via override: ${operation} on ${model} (#${runtime.overrideWriteCount})`)
  }
}

// ─── The Prisma extension (wired in lib/db.ts) ───────────────────────────

/**
 * Prisma client extension spec that enforces the guard on every model write
 * and every raw write. Applied to the shared client in lib/db.ts, so ALL
 * application code paths (API routes, hooks, seeders run in-process) go
 * through it. The agent cannot bypass it — it is in the system, not in the
 * prompt.
 *
 * Returns a PLAIN extension spec (not a Prisma.defineExtension wrapper):
 * $extends() accepts the plain form in both Node and Bun — the wrapped form
 * breaks model delegates under Bun's @prisma/client interop.
 */
export function createDbGuardExtension() {
  return {
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }: {
          model?: string
          operation: string
          args: unknown
          query: (args: unknown) => Promise<unknown>
        }) {
          if (WRITE_OPERATIONS.has(operation) && !writesAllowed()) {
            recordDenial(model ?? 'unknown', operation)
            throw new DbWriteBlockedError(model ?? 'unknown', operation)
          }
          if (WRITE_OPERATIONS.has(operation) && isProductionDb() && allowOverride()) {
            recordOverrideWrite(model ?? 'unknown', operation)
          }
          return query(args)
        },
      },
      $executeRaw: (props: { query: (args: unknown) => Promise<unknown>; args: unknown }) => {
        if (!writesAllowed()) {
          recordDenial('$executeRaw', 'executeRaw')
          return Promise.reject(new DbWriteBlockedError('$executeRaw', 'executeRaw'))
        }
        return props.query(props.args)
      },
      $executeRawUnsafe: (props: { query: (args: unknown) => Promise<unknown>; args: unknown }) => {
        if (!writesAllowed()) {
          recordDenial('$executeRawUnsafe', 'executeRawUnsafe')
          return Promise.reject(new DbWriteBlockedError('$executeRawUnsafe', 'executeRawUnsafe'))
        }
        return props.query(props.args)
      },
    },
  }
}

// ─── Status for the admin console ───────────────────────────────────────

const POLICY_TEXT: Record<DbWriteMode, string> = {
  allowed:
    'Non-production environment: reads and writes flow normally. The guard arms automatically ' +
    'the moment this instance is pointed at a remote (non-local) database.',
  denied:
    'PRODUCTION: all write operations (create/update/delete/upsert/raw execute) are denied in the ' +
    'permission layer — enforced in the system, not in prompts. Reads (SELECT) remain available. ' +
    'Deploys/migrations require an operator to set ALLOW_PROD_WRITES=1 (human approval gate).',
  override:
    'PRODUCTION with ALLOW_PROD_WRITES=1: writes are permitted during this human-approved window ' +
    'and every write is counted. Remove the flag to re-arm the guard.',
}

export function getDbGuardStatus(): DbGuardStatus {
  const environment = runtime.environment
  const allowOverrideSet = environment === 'production' && allowOverride()
  const writeMode: DbWriteMode =
    environment !== 'production' ? 'allowed' : allowOverrideSet ? 'override' : 'denied'
  return {
    environment,
    provider: dbProviderLabel(),
    writeMode,
    guardArmed: environment === 'production' && !allowOverrideSet,
    allowOverrideSet,
    deniedAttempts: runtime.deniedCount,
    lastDenialAt: runtime.lastDenialAt,
    overrideWriteCount: runtime.overrideWriteCount,
    policy: POLICY_TEXT[writeMode],
    recentDenials: runtime.recentDenials.slice(0, 10),
  }
}
