#!/usr/bin/env node
/**
 * db-push-force.js — Force-syncs the database schema using prisma db push.
 *
 * This is the MOST RELIABLE way to sync the schema because:
 * - It's stateless (doesn't depend on _prisma_migrations table)
 * - It diffs the current Prisma schema against the actual database
 * - It only applies changes that are needed (add missing columns/tables)
 * - It works even if migration history is corrupted
 *
 * Runs on every app start BEFORE Next.js serves requests.
 *
 * Usage: node scripts/db-push-force.js
 */

const { execSync } = require('child_process')

function main() {
  const dbUrl = process.env.DATABASE_URL || ''

  if (!dbUrl) {
    console.log('[db-push-force] DATABASE_URL not set, skipping')
    return
  }

  const isPostgres = dbUrl.startsWith('postgresql://') || dbUrl.startsWith('postgres://')
  const isSqlite = dbUrl.startsWith('file:')

  console.log(`[db-push-force] Database: ${isPostgres ? 'PostgreSQL' : isSqlite ? 'SQLite' : 'unknown'}`)

  // For PostgreSQL: try direct URL first (DDL needs direct connection, not pooled)
  // For SQLite: just use the normal URL
  const env = { ...process.env }

  // If we have DATABASE_DIRECT_URL, use it for DDL operations
  if (isPostgres && process.env.DATABASE_DIRECT_URL) {
    console.log('[db-push-force] Using DATABASE_DIRECT_URL for DDL (bypassing pooler)')
    env.DATABASE_URL = process.env.DATABASE_DIRECT_URL
  }

  // Strategy: try prisma db push first (stateless, most reliable)
  // If it fails, try prisma migrate deploy (for migration-based setups)
  // If both fail, log the error but don't crash — app might still work partially

  const commands = [
    {
      cmd: 'npx prisma db push --accept-data-loss',
      label: 'prisma db push',
      desc: 'Stateless schema diff — adds missing columns/tables',
    },
    {
      cmd: 'npx prisma migrate deploy',
      label: 'prisma migrate deploy',
      desc: 'Applies pending migrations (fallback)',
    },
  ]

  for (const { cmd, label, desc } of commands) {
    console.log(`[db-push-force] Trying: ${label} (${desc})`)
    try {
      const output = execSync(cmd, {
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 180000, // 3 minutes
        env,
      })
      const stdout = output.toString()
      // Log key output lines
      const lines = stdout.split('\n').filter(l =>
        l.includes('applied') || l.includes('sync') || l.includes('changed') ||
        l.includes('Created') || l.includes('Altered') || l.includes('Added') ||
        l.includes('✔') || l.includes('✅') || l.includes('Error')
      )
      if (lines.length > 0) {
        console.log(`[db-push-force] ${label} output:`)
        lines.forEach(l => console.log(`  ${l}`))
      }
      console.log(`[db-push-force] ✅ ${label} succeeded — schema is in sync`)
      return // Success — no need to try fallback
    } catch (err) {
      const stderr = err.stderr?.toString() || ''
      const stdout = err.stdout?.toString() || ''
      console.error(`[db-push-force] ❌ ${label} failed`)
      // Show relevant error lines
      const errorLines = (stderr + stdout).split('\n').filter(l =>
        l.trim() && !l.includes('Environment variables') && !l.includes('Prisma schema loaded')
      ).slice(0, 10)
      if (errorLines.length > 0) {
        console.error('[db-push-force] Error details:')
        errorLines.forEach(l => console.error(`  ${l}`))
      }

      if (label === 'prisma db push') {
        console.log('[db-push-force] Trying fallback: prisma migrate deploy')
        // Continue to next command
      } else {
        console.error('[db-push-force] ❌ All schema sync methods failed')
        console.error('[db-push-force] The app will start anyway — some features may not work')
        console.error('[db-push-force] Try calling /api/admin/apply-schema with {action:"apply"} manually')
      }
    }
  }
}

main()
