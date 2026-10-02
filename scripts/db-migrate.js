#!/usr/bin/env node
/**
 * db-migrate.js — Runs the appropriate database migration based on provider.
 *
 * - SQLite: Uses `prisma db push` (no migration table needed)
 * - PostgreSQL: Uses `prisma migrate deploy` (applies pending migrations)
 *   Falls back to `prisma db push` if no migrations exist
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
    console.log('[db-migrate] PostgreSQL detected — running prisma migrate deploy')
    try {
      execSync('npx prisma migrate deploy', {
        stdio: 'inherit',
        timeout: 60000,
        env: { ...process.env }
      })
      console.log('[db-migrate] ✅ Migrations applied successfully')
    } catch (err) {
      console.log('[db-migrate] migrate deploy failed, falling back to prisma db push')
      try {
        execSync('npx prisma db push', {
          stdio: 'inherit',
          timeout: 60000,
          env: { ...process.env }
        })
        console.log('[db-migrate] ✅ Schema pushed successfully (fallback)')
      } catch (err2) {
        console.error('[db-migrate] ❌ Both migrate deploy and db push failed')
        // Don't exit — let the app try to start anyway
      }
    }
  } else {
    console.log('[db-migrate] SQLite detected — running prisma db push')
    try {
      execSync('npx prisma db push', {
        stdio: 'inherit',
        timeout: 60000,
        env: { ...process.env }
      })
      console.log('[db-migrate] ✅ Schema pushed successfully')
    } catch (err) {
      console.error('[db-migrate] ❌ prisma db push failed:', err.message)
      // Don't exit — let the app try to start anyway
    }
  }
}

main()
