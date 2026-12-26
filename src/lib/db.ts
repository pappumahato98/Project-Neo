/**
 * Prisma Client — Multi-Provider Database Connection.
 *
 * Supports:
 *   - Supabase PostgreSQL — Production (pooled connection via Supavisor)
 *   - Any PostgreSQL (postgresql://) — Self-hosted / Render
 *   - SQLite (file:) — Local development (legacy fallback)
 *
 * Features:
 *   - Lazy initialization via Proxy (avoids env-loading race conditions)
 *   - Global singleton in development (prevents multiple clients on hot-reload)
 *   - DATABASE_DIRECT_URL for Supabase migrations (non-pooled connection)
 *   - Health check and diagnostics
 *   - Connection pool retry logic (pass-through for SQLite)
 *   - Schema sync support
 *
 * Supabase Connection URLs:
 *   - DATABASE_URL       = pooled connection  (postgresql://user:pass@aws-0-region.pooler.supabase.com:6543/postgres)
 *   - DATABASE_DIRECT_URL = direct connection (postgresql://user:pass@db.project-ref.supabase.co:5432/postgres)
 *
 * This module is the SINGLE source of truth for database connections.
 * All API routes should use: import { db } from '@/lib/db'
 */

import { PrismaClient } from '@prisma/client'
import { NextResponse } from 'next/server'
import { createDbGuardExtension } from '@/lib/security/db-guard'
import { isPostgresUrl, isSupabaseUrl, normalizeRuntimeDbUrl } from '@/lib/db-url'
import { getDbHostHealInfo } from '@/lib/db-host-heal'

// ── Safety net: Force-correct DATABASE_URL if system env points to SQLite ──
// The dev-wrapper.js handles env override before the server starts.
// This is a runtime fallback that only activates if DATABASE_URL somehow
// still points to SQLite at module load time (should not happen with dev-wrapper).
// Uses dynamic import to avoid Edge Runtime and webpack issues.
if (typeof process !== 'undefined' && process.env.NEXT_RUNTIME !== 'edge') {
  const _currentUrl = process.env.DATABASE_URL || ''
  if (_currentUrl.startsWith('file:')) {
    // Try to load .env values via a server-only dynamic import
    import('@/lib/force-env-server').catch(() => {
      console.warn('[db] Could not load server env override')
    })
  }
}

// ─── Global Singleton for Dev Hot-Reload ──────────────────────────────
// In development, Next.js hot-reloads modules, creating new PrismaClient
// instances each time. We store the client on globalThis to reuse it.
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

let _db: PrismaClient | undefined

// The RAW DATABASE_URL the current _db was constructed with. If the env
// is later rewritten in-process (Supavisor pooler-family heal — see
// scripts/lib/db-host-heal.js and src/instrumentation-node.ts), the
// already-built client stays pinned to the stale host and must be rebuilt.
let _dbUrlUsed: string | undefined

// ─── Database URL Resolution ──────────────────────────────────────────
// DATABASE_URL is set by:
//   1. process.env.DATABASE_URL (primary — from .env or production config)
//   2. .env file (loaded by Next.js)
//
// Supports Supabase PostgreSQL, any PostgreSQL, and SQLite (file:).

function resolveDbUrl(): string {
  const envUrl = process.env.DATABASE_URL || ''
  if (envUrl) return envUrl

  // Fallback: if no URL is configured, log a warning
  console.warn('[db] DATABASE_URL is not set. Database operations will fail.')
  return ''
}

/**
 * Resolve the direct (non-pooled) database URL.
 * Used by Prisma for migrations and DDL operations that need
 * a direct connection (not through Supavisor/PgBouncer).
 *
 * For Supabase:
 *   DATABASE_DIRECT_URL = direct connection (no pooler)
 *   Falls back to DATABASE_URL if not set
 */
function resolveDirectUrl(): string | undefined {
  const directUrl = process.env.DATABASE_DIRECT_URL || ''
  if (directUrl) {
    console.log('[db] Using DATABASE_DIRECT_URL for migrations')
    return directUrl
  }

  // If not set, fall back to the resolved URL (may not work with pooler)
  const resolvedUrl = resolveDbUrl()
  if (resolvedUrl) return resolvedUrl
  return undefined
}

/** Check if the URL points to a SQLite database */
function isSqliteUrl(url: string): boolean {
  return url.startsWith('file:')
}

// isPostgresUrl / isSupabaseUrl / pooler detection + normalization live in
// @/lib/db-url (canonical implementation: scripts/lib/db-url.js — shared
// with the operator scripts so the defense cannot drift between app+tools).

/**
 * Get the runtime DATABASE_URL, made pooler-safe.
 *
 * Supabase (and many cloud hosts) put PostgreSQL behind Supavisor/PgBouncer
 * for connection pooling. Transaction mode does NOT support named prepared
 * statements — and session mode loses them whenever the pooler recycles the
 * backend — causing SQLSTATE 26000 "prepared statement does not exist"
 * errors (SQLSTATE 26000, invalid_sql_statement_name).
 *
 * `pgbouncer=true` makes the Prisma query engine stop caching NAMED
 * prepared statements — on Prisma 6.x each query is wrapped in
 * BEGIN / DEALLOCATE ALL / COMMIT, so a pooler backend swap can no longer
 * strand a stale statement name. NOTE: binary parameter binds still
 * occur in this mode; column-TYPE drift (SQLSTATE 22P03) is instead
 * repaired by the boot-time schema heal (schema-heal.ts →
 * repairColumnTypes) and scripts/audit-column-types.cjs.
 *
 * Canonical rules live in scripts/lib/db-url.js:
 *   1. ANY Supabase pooler host (*.pooler.supabase.com, either port) — always
 *   2. other PostgreSQL — only in production (NODE_ENV === 'production')
 *   3. an explicit pgbouncer=… already in the URL is respected as-is
 *
 * This is ONLY for the app runtime — CLI tools like `prisma db push` /
 * `prisma migrate deploy` use the raw URL (DATABASE_DIRECT_URL) because
 * they need DDL access which the pooler may restrict.
 */
function getRuntimeDbUrl(url: string): string {
  const runtimeUrl = normalizeRuntimeDbUrl(url)
  if (runtimeUrl !== url) {
    console.log('[db] PgBouncer mode enabled — using simple queries (no prepared statements)')
  }
  return runtimeUrl
}

const DB_URL = (() => {
  const url = resolveDbUrl()

  if (!url) {
    console.error('[db] FATAL: DATABASE_URL is not set.')
  } else {
    // Ensure process.env.DATABASE_URL is always set for Prisma internals
    process.env.DATABASE_URL = url

    // Log the active provider for easy debugging
    const provider = isSqliteUrl(url) ? 'SQLite' : isSupabaseUrl(url) ? 'Supabase PostgreSQL' : isPostgresUrl(url) ? 'PostgreSQL' : 'Unknown'
    console.log(`[db] Active provider: ${provider} — URL: ${url.replace(/\/\/[^:]+:[^@]+@/, '//***:***@')}`)
  }

  return url
})()

// ─── Lazy PrismaClient Initialization ─────────────────────────────────
function getDb(): PrismaClient {
  // ── Live-env heal guard ─────────────────────────────────────────────
  // The boot-time Supavisor pooler-host heal can rewrite
  // process.env.DATABASE_URL AFTER this module was first loaded (tenant
  // moved aws-0 → aws-1 …). A client already constructed stays pinned to
  // the stale host — rebuild when the env moved underneath it. The heal
  // swaps only the host; credentials and params are preserved.
  const liveEnvUrl = process.env.DATABASE_URL || ''
  if (_db && _dbUrlUsed && liveEnvUrl && liveEnvUrl !== _dbUrlUsed) {
    const staleClient = _db
    console.log('[db] DATABASE_URL changed after client init — rebuilding PrismaClient')
    void staleClient.$disconnect().catch(() => { /* best-effort teardown */ })
    _db = undefined
    globalForPrisma.prisma = undefined
  }

  if (_db) return _db

  // Reuse global singleton in development to survive hot-reloads
  if (globalForPrisma.prisma) {
    _db = globalForPrisma.prisma
    _dbUrlUsed = liveEnvUrl || undefined
    return _db
  }

  // Prefer the LIVE env URL over the module-load capture (DB_URL): the
  // boot heal may have rewritten it between module load and first use.
  const url = process.env.DATABASE_URL || DB_URL || resolveDbUrl()
  if (url) {
    process.env.DATABASE_URL = url
  }

  if (!url) {
    throw new Error(
      '[db] Cannot create PrismaClient: DATABASE_URL is not set. ' +
      'Ensure .env file exists with DATABASE_URL=file:./db/custom.db',
    )
  }

  const baseClient = new PrismaClient({
    datasources: {
      db: {
        url: getRuntimeDbUrl(url),
      },
    },
    log: ['error'] as const,
  })

  // ── Five-Layer Defense (L1/L4): the permission layer ──────────────
  // Every model write + raw execute goes through the db-guard. In dev it
  // is a no-op; the moment this process is pointed at a remote (non-local)
  // database, writes are denied in the system — enforced here, where the
  // agent cannot bypass them. See docs/FIVE_LAYER_DEFENSE.md.
  _db = baseClient.$extends(createDbGuardExtension()) as unknown as PrismaClient

  // Note: directUrl is configured in prisma/schema.prisma as env("DATABASE_DIRECT_URL")
  // Prisma reads it automatically at generate time and runtime.
  // No need to set it programmatically here.

  // Cache on globalThis for dev hot-reload survival
  if (process.env.NODE_ENV !== 'production') {
    globalForPrisma.prisma = _db
  }

  _dbUrlUsed = url

  return _db
}

// ─── Public API: Proxy-wrapped PrismaClient ───────────────────────────
// This Proxy delegates every property access to the lazily-created client.
// Usage: `db.ledgerAccount.findUnique(...)` — no await needed to get the client.
export const db = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    const client = getDb()
    const value = Reflect.get(client, prop, receiver)
    if (typeof value === 'function') {
      return value.bind(client)
    }
    return value
  },
})

// ─── Health Check & Diagnostics ───────────────────────────────────────
export function getDbDiagnostics() {
  const directUrl = process.env.DATABASE_DIRECT_URL || ''
  return {
    isSQLite: isSqliteUrl(DB_URL),
    isPostgres: isPostgresUrl(DB_URL),
    isSupabase: isSupabaseUrl(DB_URL),
    hostHeal: getDbHostHealInfo(),
    dbUrl: DB_URL.replace(/\/\/[^:]+:[^@]+@/, '//***:***@'), // redact credentials
    directUrl: directUrl ? directUrl.replace(/\/\/[^:]+:[^@]+@/, '//***:***@') : '(not set)',
    envUrl: (process.env.DATABASE_URL || '').replace(/\/\/[^:]+:[^@]+@/, '//***:***@'),
    urlMatches: DB_URL === (process.env.DATABASE_URL || ''),
  }
}

/**
 * Check if the database is reachable.
 * For SQLite, the file-based DB is always reachable.
 * For PostgreSQL, performs a connectivity test via SELECT 1.
 * Returns null if OK, or an error Response if unreachable.
 */
export async function requireDb(_req?: Request): Promise<NextResponse | null> {
  const url = process.env.DATABASE_URL || DB_URL
  if (!url) {
    return NextResponse.json(
      {
        error: 'Database not configured',
        code: 'DB_NOT_CONFIGURED',
        detail: 'DATABASE_URL is not set. Add it to your .env file.',
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  // For SQLite, file-based DB is always reachable
  if (isSqliteUrl(url)) {
    return null
  }

  // For PostgreSQL (or any other DB), do a quick connectivity test
  try {
    const client = getDb()
    await client.$queryRaw`SELECT 1`
    return null
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return NextResponse.json(
      {
        error: 'Database unreachable',
        code: 'DB_UNREACHABLE',
        detail: msg.slice(0, 200),
      },
      { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '10' } },
    )
  }
}

/**
 * Get the database client, ensuring it's initialized.
 * Returns null if DATABASE_URL is not configured.
 */
export async function ensureDb(): Promise<PrismaClient | null> {
  const url = process.env.DATABASE_URL || DB_URL
  if (!url) return null
  return getDb()
}

// ─── Schema Sync (PostgreSQL) ────────────────────────────────────────
// Schema sync runs in instrumentation.ts on server startup.
// These functions allow API routes to wait for sync completion
// before querying the database, preventing 42P01/42703 errors.
// Uses globalThis to avoid circular imports (instrumentation → db → instrumentation).

const globalForSync = globalThis as unknown as {
  __schemaSyncDone?: boolean
  __schemaSyncPromise?: Promise<void>
}

/**
 * Trigger schema sync.
 * For PostgreSQL, this is a no-op at runtime — schema sync is
 * triggered automatically by instrumentation.ts on server startup.
 */
export async function syncSchema(): Promise<void> {
  // No-op — schema sync is managed by instrumentation.ts
}

/**
 * Await schema sync completion.
 * Waits for the instrumentation.ts schema sync to finish before
 * allowing database queries. This prevents 42P01 (undefined table)
 * and 42703 (undefined column) errors on cold starts.
 *
 * Returns immediately if sync is already done (fast path).
 * Times out after 30 seconds to prevent hanging requests.
 */
export async function awaitSchemaSync(): Promise<void> {
  // Fast path: sync already completed
  if (globalForSync.__schemaSyncDone) return

  // Slow path: wait for the sync promise
  const promise = globalForSync.__schemaSyncPromise
  if (!promise) {
    // Promise not set yet — instrumentation.ts hasn't started yet
    // This can happen on the very first request. Just skip and proceed.
    return
  }

  try {
    // Race with a 30-second timeout to prevent hanging
    await Promise.race([
      promise,
      new Promise<void>((_, reject) =>
        setTimeout(() => reject(new Error('Schema sync timeout')), 30_000)
      ),
    ])
  } catch (err) {
    // Timeout — log and continue (DB may still be usable if prisma db push ran)
    console.warn('[db] Schema sync wait failed:', err instanceof Error ? err.message : String(err))
  }
}

// ─── Retry Logic (PostgreSQL) ────────────────────────────────────────
// PostgreSQL can have transient connection issues (pool exhaustion,
// network timeouts, etc.) that warrant retry logic.

const MAX_RETRIES = 3
const RETRY_BASE_DELAY_MS = 200

/**
 * Retry wrapper with exponential backoff for PostgreSQL transient errors.
 * For SQLite, this degrades to a simple pass-through (no retries).
 */
export async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  if (isSqliteUrl(DB_URL)) {
    return fn()
  }

  let lastError: unknown
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fn()
    } catch (err) {
      lastError = err
      // Only retry on transient connection errors
      if (!isRetryableError(err)) throw err
      if (attempt < MAX_RETRIES) {
        const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt)
        await new Promise(r => setTimeout(r, delay))
      }
    }
  }
  throw lastError
}

/**
 * Pool retry wrapper — retries on pool exhaustion errors.
 * For SQLite, this degrades to a simple pass-through.
 */
export async function withPoolRetry<T>(fn: () => Promise<T>): Promise<T> {
  if (isSqliteUrl(DB_URL)) {
    return fn()
  }

  let lastError: unknown
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fn()
    } catch (err) {
      lastError = err
      if (!isPoolTimeoutError(err)) throw err
      if (attempt < MAX_RETRIES) {
        const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt)
        console.warn(`[db] Pool timeout on attempt ${attempt + 1}, retrying in ${delay}ms...`)
        await new Promise(r => setTimeout(r, delay))
      }
    }
  }
  throw lastError
}

/**
 * Check if an error is retryable (transient connection error).
 */
function isRetryableError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const msg = err.message.toLowerCase()
  // PostgreSQL transient error indicators
  return (
    msg.includes('connection') ||
    msg.includes('timeout') ||
    msg.includes('econnrefused') ||
    msg.includes('econnreset') ||
    msg.includes('epipe') ||
    msg.includes('pool') ||
    // PgBouncer prepared-statement errors (26000)
    msg.includes('prepared statement') ||
    // PostgreSQL error codes for transient errors
    msg.includes('57p01') || // admin_shutdown
    msg.includes('57p02') || // crash_shutdown
    msg.includes('57p03') || // cannot_connect_now
    msg.includes('08003') || // connection_does_not_exist
    msg.includes('08006') || // connection_failure
    msg.includes('08001') || // sqlclient_unable_to_establish_sqlconnection
    msg.includes('08004') || // sqlserver_rejected_establishment_of_sqlconnection
    msg.includes('08007') || // transaction_resolution_unknown
    msg.includes('08p01')    // protocol_violation
  )
}

/**
 * Check if an error is a pool timeout error.
 * Detects PostgreSQL pg-pool timeout errors.
 */
export function isPoolTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const msg = err.message.toLowerCase()
  return (
    msg.includes('pool') && msg.includes('timeout') ||
    msg.includes('all connections are busy') ||
    msg.includes('connection pool') ||
    msg.includes('too many connections')
  )
}

/**
 * Return a 503 pool timeout response.
 */
export function poolTimeoutResponse() {
  return NextResponse.json(
    {
      error: 'Database connection pool full',
      code: 'DB_POOL_EXHAUSTED',
      detail: 'All database connections are busy. Please retry after a few seconds.',
    },
    { status: 503, headers: { 'Retry-After': '5', 'Cache-Control': 'no-store' } },
  )
}

// ─── Property-Scoped Query Helpers ────────────────────────────────────
// These helpers enforce multi-tenancy by ensuring every query is scoped
// to the active property. This is the single source of truth for property
// isolation — all API routes MUST use these helpers.

/**
 * Extract propertyId from a Next.js Request (x-property-id header).
 * Returns null if the header is not present.
 */
export function getPropertyIdFromRequest(req: Request): string | null {
  return req.headers.get('x-property-id') || null
}

/**
 * Get the active propertyId from a request, falling back to the first
 * active property in the database if the header is missing.
 *
 * SECURITY (multi-tenancy): a provided x-property-id header is VALIDATED
 * against the Property table before use. A stale/invalid header (e.g. the
 * database was reset while a session was open) previously flowed straight
 * into queries: reads silently returned empty lists and — far worse —
 * auto-seeding/create paths (POS outlets, settings…) crashed with a raw
 * Prisma P2003 foreign-key 500 that leaked build internals. Now it fails
 * fast with a clean, typed PROPERTY_NOT_FOUND error that catch blocks and
 * the resilience guard map to a friendly 400.
 *
 * Validation results are cached (positive 60s / negative 10s) — one PK
 * lookup per property per minute, not per request.
 *
 * Usage in API routes:
 *   const propertyId = await resolvePropertyId(req)
 *   const guests = await db.guest.findMany({ where: { propertyId } })
 */
export class PropertyNotFoundError extends Error {
  readonly code = 'PROPERTY_NOT_FOUND'
  constructor(propertyId: string) {
    super(`Property ${propertyId} does not exist — it may have been removed or the database was reset.`)
    this.name = 'PropertyNotFoundError'
  }
}

const _propIdCache = globalThis as unknown as {
  __propertyIdValidity?: Map<string, { ok: boolean; at: number }>
}
const PROP_ID_VALIDITY: Map<string, { ok: boolean; at: number }> =
  _propIdCache.__propertyIdValidity ?? new Map()
_propIdCache.__propertyIdValidity = PROP_ID_VALIDITY

const PROP_CACHE_OK_TTL = 60_000
const PROP_CACHE_MISS_TTL = 10_000

async function isValidPropertyId(id: string): Promise<boolean> {
  const hit = PROP_ID_VALIDITY.get(id)
  if (hit) {
    const age = Date.now() - hit.at
    if (hit.ok && age < PROP_CACHE_OK_TTL) return true
    if (!hit.ok && age < PROP_CACHE_MISS_TTL) return false
  }
  const prop = await getDb().property.findUnique({ where: { id }, select: { id: true } })
  const ok = !!prop
  PROP_ID_VALIDITY.set(id, { ok, at: Date.now() })
  if (PROP_ID_VALIDITY.size > 100) {
    // tiny size guard — evict the 50 oldest entries
    const oldest = [...PROP_ID_VALIDITY.entries()]
      .sort((a, b) => a[1].at - b[1].at)
      .slice(0, 50)
    for (const [k] of oldest) PROP_ID_VALIDITY.delete(k)
  }
  return ok
}

/**
 * Validate a property header value (shared with the resilience guard so it
 * can reject stale tenant contexts BEFORE a handler runs). Results are
 * cached; a DB error here must NEVER block the request — the caller falls
 * back to letting the handler run and produce its own, proper error.
 */
export async function isValidPropertyIdSafe(id: string): Promise<boolean> {
  try {
    return await isValidPropertyId(id)
  } catch {
    return true // fail-open: DB unreachable → handler produces the 503
  }
}

export async function resolvePropertyId(req: Request): Promise<string> {
  const headerId = getPropertyIdFromRequest(req)
  if (headerId) {
    if (await isValidPropertyId(headerId)) return headerId
    throw new PropertyNotFoundError(headerId)
  }

  // Fallback: find the first active property
  const client = getDb()
  const prop = await client.property.findFirst({ where: { active: true } })
  if (prop) return prop.id

  throw new Error('[db] No active property found. Create a property first.')
}

/**
 * Build a property-scoped where clause.
 * Merges `propertyId` into the caller's existing where conditions.
 * 
 * Usage:
 *   const where = propertyWhere(propertyId, { status: 'active' })
 *   // Result: { propertyId: 'xxx', status: 'active' }
 */
export function propertyWhere(
  propertyId: string,
  extraWhere?: Record<string, unknown>,
): Record<string, unknown> {
  return { propertyId, ...extraWhere }
}

/**
 * Super admin emails with PERMANENT, irrevocable property-switching access.
 * These users always retain full admin capability regardless of role changes.
 * Uses centralized config from @/lib/auth/super-admins.
 */
import { SUPER_ADMIN_EMAILS } from '@/lib/auth/super-admins'

/**
 * Check if a user role/email is allowed to switch properties.
 * Uses role hierarchy: any role at GM level (4) or above can switch.
 * Super admin emails always return true regardless of role.
 * Case-insensitive: 'Admin', 'ADMIN', 'admin' all match.
 */
export function canSwitchProperty(role: string, email?: string): boolean {
  // Super admin emails always have property switching access
  if (email && SUPER_ADMIN_EMAILS.has(email.toLowerCase())) return true
  const ROLE_HIERARCHY: Record<string, number> = {
    admin: 5,
    gm: 4,
    manager: 3,
    supervisor: 2,
    staff: 1,
  }
  const MIN_LEVEL = 4 // gm level
  const level = ROLE_HIERARCHY[role.toLowerCase()] ?? 0
  return level >= MIN_LEVEL
}
