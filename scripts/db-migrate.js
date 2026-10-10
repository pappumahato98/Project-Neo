#!/usr/bin/env node
/**
 * db-migrate.js — Runs the appropriate database migration based on provider.
 *
 * - SQLite: Uses `prisma db push` (no migration table needed)
 * - PostgreSQL: Uses `prisma migrate deploy` (applies pending migrations)
 *   Falls back to `prisma db push` if no migrations exist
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

    tryCommand('npx prisma migrate deploy', 'migrate deploy')
  } else {
    console.log('[db-migrate] SQLite detected — running prisma db push')
    tryCommand('npx prisma db push', 'db push')
  }
}

function tryCommand(command, label) {
  try {
    execSync(command, {
      stdio: 'inherit',
      timeout: 120000,
      env: { ...process.env }
    })
    console.log(`[db-migrate] ✅ ${label} succeeded`)
  } catch (err) {
    if (label === 'migrate deploy') {
      console.log('[db-migrate] migrate deploy failed, falling back to prisma db push')
      tryCommand('npx prisma db push', 'db push')
    } else {
      console.error(`[db-migrate] ❌ ${label} failed — schema may be out of sync`)
      // Don't exit — let the app try to start anyway
    }
  }
}

main()
