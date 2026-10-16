#!/usr/bin/env node
/**
 * db-migrate.js — Runs the appropriate database migration based on provider.
 *
 * - SQLite: Uses `prisma db push` (no migration table needed)
 * - PostgreSQL: Uses `prisma migrate deploy` (applies pending migrations)
 *   Falls back to `prisma db push` if migrate deploy fails
 * - Uses DATABASE_DIRECT_URL for DDL operations (Supabase requires
 *   direct connection, not pooled, for schema changes)
 *
 * Usage: node scripts/db-migrate.js
 */

const { execSync } = require('child_process')

function main() {
  const dbUrl = process.env.DATABASE_URL || ''
  const isPostgres = dbUrl.startsWith('postgresql://') || dbUrl.startsWith('postgres://')

  if (!dbUrl) {
    console.log('[db-migrate] DATABASE_URL not set, skipping migration')
    return
  }

  if (isPostgres) {
    // For DDL operations (CREATE TABLE, ALTER TABLE), use the DIRECT connection.
    // Supabase pooled connections (via Supavisor/PgBouncer) don't support DDL.
    // Prisma reads DATABASE_DIRECT_URL from schema.prisma's directUrl config.
    const directUrl = process.env.DATABASE_DIRECT_URL || ''

    console.log('[db-migrate] PostgreSQL detected — running prisma migrate deploy')
    console.log(`[db-migrate] Using ${directUrl ? 'DATABASE_DIRECT_URL (direct connection)' : 'DATABASE_URL (pooled — DDL may fail)'}`)

    // Try migrate deploy first, then fall back to db push
    const migrateOk = tryCommand('npx prisma migrate deploy', 'migrate deploy')
    if (!migrateOk) {
      console.log('[db-migrate] migrate deploy failed — falling back to prisma db push')
      console.log('[db-migrate] (This is normal if the DB was set up with db push instead of migrations)')
      tryCommand('npx prisma db push --accept-data-loss', 'db push (with accept-data-loss)')
    }
  } else {
    console.log('[db-migrate] SQLite detected — running prisma db push')
    tryCommand('npx prisma db push', 'db push')
  }
}

/**
 * Run a command and return true if it succeeded, false if it failed.
 */
function tryCommand(command, label) {
  try {
    execSync(command, {
      stdio: 'inherit',
      timeout: 180000, // 3 minutes — large databases may need more time
      env: { ...process.env }
    })
    console.log(`[db-migrate] ✅ ${label} succeeded`)
    return true
  } catch (err) {
    console.error(`[db-migrate] ❌ ${label} failed`)
    if (err.stderr) {
      console.error(`[db-migrate] stderr: ${err.stderr.toString().slice(0, 500)}`)
    }
    // Don't exit — let the app try to start anyway
    return false
  }
}

main()
