/**
 * neon.ts — Neon PostgreSQL Serverless Driver Wrapper
 *
 * Provides a pooled connection for Prisma Client when using
 * Neon's serverless PostgreSQL. This is REQUIRED for:
 *   - Serverless/edge environments (Render, Vercel, Cloudflare)
 *   - Connection pooling (Neon handles this server-side)
 *   - Fast cold starts (~50ms vs 1-5s for traditional PG)
 *
 * Usage in Prisma: Set DATABASE_URL to the Neon connection string
 * with ?pgbouncer=true for runtime, and without for CLI tools.
 *
 * Env vars:
 *   NEON_DATABASE_URL       — Neon pooled connection string (with pgbouncer=true)
 *   DATABASE_URL            — Direct connection (for migrations/CLI)
 *
 * When NEON_DATABASE_URL is set, it takes precedence over DATABASE_URL
 * for the runtime Prisma Client.
 */

import { neon } from '@neondatabase/serverless'

/** Check if Neon is configured */
export function isNeonConfigured(): boolean {
  return !!(process.env.NEON_DATABASE_URL || (
    process.env.DATABASE_URL &&
    (process.env.DATABASE_URL.includes('neon.tech') || process.env.DATABASE_URL.includes('neoncluster'))
  ))
}

/**
 * Get the Neon SQL client for raw queries.
 * Use this for fast, one-off queries that don't need Prisma's type safety.
 *
 * Example:
 *   const sql = getNeonClient()
 *   const result = await sql`SELECT COUNT(*) FROM "AuthUser"`
 */
export function getNeonClient() {
  const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL
  if (!url) {
    throw new Error('[neon] NEON_DATABASE_URL or DATABASE_URL must be set')
  }
  return neon(url)
}

/**
 * Get the optimal DATABASE_URL for Prisma Client runtime.
 *
 * Priority:
 *  1. NEON_DATABASE_URL (pooled, with pgbouncer=true)
 *  2. DATABASE_URL (direct, may add pgbouncer for production PG)
 *  3. Fallback to SQLite for local dev
 */
export function getPrismaDatabaseUrl(): string {
  const neonUrl = process.env.NEON_DATABASE_URL
  if (neonUrl) return neonUrl

  const dbUrl = process.env.DATABASE_URL || ''
  if (!dbUrl) return ''

  // If it's a Neon URL without pgbouncer, add it for production
  if (
    process.env.NODE_ENV === 'production' &&
    (dbUrl.includes('neon.tech') || dbUrl.includes('neoncluster')) &&
    !dbUrl.includes('pgbouncer=true')
  ) {
    const separator = dbUrl.includes('?') ? '&' : '?'
    return `${dbUrl}${separator}pgbouncer=true`
  }

  return dbUrl
}

/**
 * Get the direct DATABASE_URL for CLI tools (migrations, db push).
 * Never uses pgbouncer=true for CLI tools — they need DDL access.
 */
export function getDirectDatabaseUrl(): string {
  const dbUrl = process.env.DATABASE_URL || ''

  // Strip pgbouncer=true if present
  return dbUrl
    .replace(/[?&]pgbouncer=true/g, '')
    .replace(/&$/, '')
    .replace(/\?$/, '')
}

/** Neon connection diagnostics */
export function getNeonDiagnostics() {
  const neonUrl = process.env.NEON_DATABASE_URL
  const dbUrl = process.env.DATABASE_URL
  const isNeon = isNeonConfigured()

  return {
    isNeonConfigured: isNeon,
    hasNeonUrl: !!neonUrl,
    hasDatabaseUrl: !!dbUrl,
    runtimeUrl: isNeon ? 'neon+pooled' : dbUrl?.startsWith('file:') ? 'sqlite' : dbUrl ? 'postgresql' : 'none',
    directUrl: dbUrl ? 'configured' : 'missing',
    environment: process.env.NODE_ENV || 'development',
  }
}
