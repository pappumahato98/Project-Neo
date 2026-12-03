/**
 * Pooler-safe DATABASE_URL handling for the app runtime.
 *
 * Canonical implementation: scripts/lib/db-url.js (zero-dep CommonJS) —
 * deliberately shared with the plain-Node operator scripts so the
 * prepared-statement defense has ONE implementation and cannot drift.
 *
 * What it prevents: SQLSTATE 26000 ("prepared statement sNN does not
 * exist") — Prisma's cached named statements vs. Supavisor swapping the
 * backend connection underneath the client. See scripts/lib/db-url.js.
 */

export {
  isPostgresUrl,
  isSupabaseUrl,
  isSupabasePoolerUrl,
  shouldUseSimpleProtocol,
  normalizeRuntimeDbUrl,
  normalizeProcessEnvDatabaseUrl,
} from '../../scripts/lib/db-url'
