/**
 * db-url.js — Pooler-safe DATABASE_URL normalization.
 *
 * SINGLE SOURCE OF TRUTH for Prisma + Supavisor/PgBouncer coexistence.
 * Shared by the app runtime (via src/lib/db-url.ts) and the plain-Node
 * operator scripts (seeders, sync, verify — CJS and ESM both).
 *
 * WHY THIS EXISTS
 * ───────────────
 * Supabase's pooler (Supavisor) breaks Prisma's extended-query-protocol
 * NAMED prepared statements (s0, s1, … s95, …):
 *
 *   - transaction mode (:6543): every statement may land on a different
 *     backend connection. A cached statement name ("s95") is Parsed on one
 *     backend, then its next Bind is routed to ANOTHER backend that never
 *     parsed it → SQLSTATE 26000 "prepared statement does not exist".
 *   - session mode (:5432 on *.pooler.supabase.com): backends are pinned
 *     1:1, BUT Supavisor recycles/rebalances backends (idle timeout,
 *     maintenance, deploy) — after a swap the client's cached statement
 *     names are stale → the same 26000, just rarer.
 *
 * THE FIX
 * ───────
 * `pgbouncer=true` in the connection URL tells the Prisma query engine to
 * stop caching NAMED prepared statements — on Prisma 6.x every query is
 * wrapped in BEGIN / DEALLOCATE ALL / COMMIT so no statement name can go
 * stale across a pooler backend swap (verified against Postgres statement
 * logs). Safe on every transaction-mode pooler and on any intermediary
 * that can swap the backend connection underneath the client.
 *
 * NOTE — this does NOT close SQLSTATE 22P03 ("incorrect binary data format
 * in bind parameter N"): binary parameter binds still occur in pgbouncer
 * mode, so a column whose live TYPE drifted from the Prisma schema (legacy
 * NUMERIC vs schema Float) still fails until the column is repaired.
 * Repair: `bun run db:fix-types` (scripts/audit-column-types.cjs) or the
 * boot-time schema heal (src/lib/schema-heal.ts → repairColumnTypes).
 *
 * Rules (deliberately conservative, fail-safe):
 *   1. Any Supabase POOLER host (*.pooler.supabase.com — both ports) →
 *      pgbouncer=true, regardless of NODE_ENV.
 *   2. Any other PostgreSQL URL → pgbouncer=true only when
 *      NODE_ENV === "production" (staging/dev keep prepared statements).
 *   3. An explicit pgbouncer=… already in the URL is always respected.
 *   4. Non-Postgres URLs (file:/SQLite) pass through untouched.
 *
 * Zero dependencies. Plain CommonJS with explicit exports so that BOTH
 * `require()` (CJS scripts) and `import { x } from` (ESM .mjs/.ts scripts,
 * via cjs-module-lexer) resolve the named exports.
 */

'use strict'

/** True for postgresql:// / postgres:// URLs. */
function isPostgresUrl(url) {
  return typeof url === 'string' && (url.startsWith('postgresql://') || url.startsWith('postgres://'))
}

/** True for Supabase hosts (.supabase.co / .supabase.com — direct or pooler). */
function isSupabaseUrl(url) {
  return typeof url === 'string' && (url.includes('.supabase.co') || url.includes('.supabase.com'))
}

/**
 * True for Supabase POOLED connections — the URLs whose backends Supavisor
 * controls and can swap underneath the client:
 *   - *.pooler.supabase.com — any port (5432 session / 6543 transaction)
 *   - any other Supabase URL carrying the transaction-pooler port 6543
 */
function isSupabasePoolerUrl(url) {
  if (!isSupabaseUrl(url)) return false
  try {
    const host = new URL(url).hostname
    if (host.includes('.pooler.')) return true
  } catch {
    // unparseable → fall through to the port heuristic
  }
  return url.includes(':6543')
}

/** Should a client on this URL use the simple (unprepared) protocol? */
function shouldUseSimpleProtocol(url) {
  if (isSupabasePoolerUrl(url)) return true
  return process.env.NODE_ENV === 'production' && isPostgresUrl(url)
}

/**
 * Return a pooler-safe copy of `url` (appends pgbouncer=true when needed).
 * NEVER throws; unparseable input passes through untouched.
 */
function normalizeRuntimeDbUrl(url) {
  if (!url || typeof url !== 'string') return url
  if (!shouldUseSimpleProtocol(url)) return url
  if (url.includes('pgbouncer=')) return url // explicit operator choice wins
  const separator = url.includes('?') ? '&' : '?'
  return url + separator + 'pgbouncer=true'
}

/**
 * Normalize process.env.DATABASE_URL IN PLACE.
 * One call at the top of a script makes every subsequent
 * `new PrismaClient()` — however constructed — pooler-safe, because the
 * Prisma engine reads its datasource URL from the environment.
 * Idempotent: safe to call in every entrypoint that might chain others.
 */
function normalizeProcessEnvDatabaseUrl() {
  const url = process.env.DATABASE_URL
  if (!url) return
  const normalized = normalizeRuntimeDbUrl(url)
  if (normalized === url) return
  process.env.DATABASE_URL = normalized
  console.log(
    '[db-url] Pooler-safe protocol enabled for DATABASE_URL (pgbouncer=true — no named prepared statements)',
  )
}

// Explicit per-name exports keep cjs-module-lexer happy for ESM importers.
module.exports.isPostgresUrl = isPostgresUrl
module.exports.isSupabaseUrl = isSupabaseUrl
module.exports.isSupabasePoolerUrl = isSupabasePoolerUrl
module.exports.shouldUseSimpleProtocol = shouldUseSimpleProtocol
module.exports.normalizeRuntimeDbUrl = normalizeRuntimeDbUrl
module.exports.normalizeProcessEnvDatabaseUrl = normalizeProcessEnvDatabaseUrl
