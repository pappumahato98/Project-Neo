#!/usr/bin/env node
/**
 * db-migrate.js — Runs the appropriate database migration based on provider.
 *
 * - SQLite: Uses `prisma db push` (no migration table needed)
 * - PostgreSQL: Uses `prisma db push` FIRST (stateless, diffs against the
 *   real database — always safe on a db-push-provisioned production).
 *   `prisma migrate deploy` only runs when FORCE_PRISMA_MIGRATE=1 is set:
 *   the migrations folder is a single idempotent baseline, but deploy still
 *   requires a direct connection + a clean `_prisma_migrations` state, so
 *   it must never be the automatic path (it used to die with PostgreSQL
 *   42P07 "relation already exists" on every boot fallback).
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

    if (process.env.FORCE_PRISMA_MIGRATE === '1') {
      console.log('[db-migrate] PostgreSQL detected — FORCE_PRISMA_MIGRATE=1 → running prisma migrate deploy')
      console.log(`[db-migrate] Using ${directUrl ? 'DATABASE_DIRECT_URL (direct connection)' : 'DATABASE_URL (pooled — DDL may fail)'}`)
      const ok = tryCommand('npx prisma migrate deploy', 'migrate deploy')
      if (!ok) process.exitCode = 1
      return
    }

    console.log('[db-migrate] PostgreSQL detected — running prisma db push (stateless schema diff)')
    console.log(`[db-migrate] Using ${directUrl ? 'DATABASE_DIRECT_URL (direct connection)' : 'DATABASE_URL (pooled — DDL may fail)'}`)
    const ok = tryCommand('npx prisma db push --accept-data-loss', 'db push (with accept-data-loss)')
    if (!ok) {
      console.log('[db-migrate] db push failed — the runtime self-heal (instrumentation.ts) will sync on boot;')
      console.log('[db-migrate] Admin → System Health → Database Schema can audit + repair on demand.')
      console.log('[db-migrate] (Set FORCE_PRISMA_MIGRATE=1 to use the idempotent migration baseline instead.)')
      process.exitCode = 1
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
