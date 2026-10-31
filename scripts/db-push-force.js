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
 * PostgreSQL connection ladder (each candidate is tried in order):
 *   1. DATABASE_DIRECT_URL            — direct connection (Supabase db.xxx:5432)
 *   2. Supavisor session-mode URL     — derived from pooled DATABASE_URL by
 *                                       swapping :6543 → :5432 on the pooler host.
 *                                       IPv4-friendly; supports DDL + prepared
 *                                       statements. Fixes the common failure where
 *                                       the direct URL is IPv6-only and unreachable
 *                                       from the host (Render free tier).
 *   3. DATABASE_URL as-is             — last resort (may fail on transaction poolers)
 *
 * For SQLite there is a single candidate (the file URL).
 *
 * Fallback if ALL db push candidates fail: prisma migrate deploy.
 *
 * Usage: node scripts/db-push-force.js
 */

const { execSync } = require('child_process')

function runPrisma(cmd, env, timeoutMs) {
  const output = execSync(cmd, {
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: timeoutMs,
    env,
  })
  return output.toString()
}

function logKeyLines(label, stdout) {
  const lines = stdout.split('\n').filter(l =>
    l.includes('applied') || l.includes('sync') || l.includes('changed') ||
    l.includes('Created') || l.includes('Altered') || l.includes('Added') ||
    l.includes('✔') || l.includes('✅') || l.includes('Error')
  )
  if (lines.length > 0) {
    console.log(`[db-push-force] ${label} output:`)
    lines.forEach(l => console.log(`  ${l}`))
  }
}

function errDetails(err) {
  const stderr = err.stderr?.toString() || ''
  const stdout = err.stdout?.toString() || ''
  return (stderr + stdout).split('\n')
    .filter(l => l.trim() && !l.includes('Environment variables') && !l.includes('Prisma schema loaded'))
    .slice(0, 6)
}

function main() {
  const dbUrl = process.env.DATABASE_URL || ''

  if (!dbUrl) {
    console.log('[db-push-force] DATABASE_URL not set, skipping')
    return
  }

  const isPostgres = dbUrl.startsWith('postgresql://') || dbUrl.startsWith('postgres://')
  const isSqlite = dbUrl.startsWith('file:')

  console.log(`[db-push-force] Database: ${isPostgres ? 'PostgreSQL' : isSqlite ? 'SQLite' : 'unknown'}`)

  if (isSqlite) {
    // SQLite — single attempt with the file URL
    try {
      const out = runPrisma('prisma db push --accept-data-loss', { ...process.env }, 180000)
      logKeyLines('prisma db push', out)
      console.log('[db-push-force] ✅ prisma db push succeeded — schema is in sync')
    } catch (err) {
      console.error('[db-push-force] ❌ prisma db push failed')
      errDetails(err).forEach(l => console.error(`  ${l}`))
    }
    return
  }

  if (!isPostgres) {
    console.log('[db-push-force] Unknown database type, skipping')
    return
  }

  // ── PostgreSQL: build the connection candidate ladder ────────────────
  const candidates = []

  if (process.env.DATABASE_DIRECT_URL) {
    candidates.push({ label: 'DATABASE_DIRECT_URL', url: process.env.DATABASE_DIRECT_URL, timeout: 120000 })
  }

  // Supavisor session-mode fallback: pooled :6543 (transaction mode) → :5432
  // (session mode) on the same pooler host. Session mode supports prepared
  // statements and DDL, and resolves over IPv4 — unlike the IPv6-only direct
  // db.<ref>.supabase.co hostname which many hosts (e.g. Render free tier)
  // cannot reach.
  if (/:6543/.test(dbUrl) && dbUrl.includes('pooler.supabase.com')) {
    candidates.push({ label: 'Supavisor session-mode (:5432 on pooler host)', url: dbUrl.replace(':6543', ':5432'), timeout: 60000 })
  }

  // Last resort: the pooled URL itself (works when the pooler is in session
  // mode already, or for non-pooled PostgreSQL)
  candidates.push({ label: 'DATABASE_URL (pooled)', url: dbUrl, timeout: 60000 })

  // ── Try prisma db push on each candidate ─────────────────────────────
  for (const { label, url, timeout } of candidates) {
    // prisma uses directUrl (declared in schema.prisma for postgresql) for DDL.
    // Point BOTH urls at the candidate so it always resolves, even when
    // DATABASE_DIRECT_URL is not configured in the environment.
    const env = {
      ...process.env,
      DATABASE_URL: url,
      DATABASE_DIRECT_URL: url,
    }

    console.log(`[db-push-force] Trying: prisma db push via ${label}`)
    try {
      const out = runPrisma('prisma db push --accept-data-loss', env, timeout)
      logKeyLines('prisma db push', out)
      console.log(`[db-push-force] ✅ prisma db push succeeded via ${label} — schema is in sync`)
      return // Success — no need to try fallbacks
    } catch (err) {
      console.error(`[db-push-force] ❌ prisma db push failed via ${label}`)
      errDetails(err).forEach(l => console.error(`  ${l}`))
      // Continue to next candidate
    }
  }

  // ── Final fallback: prisma migrate deploy ────────────────────────────
  console.log('[db-push-force] All db push candidates failed — trying fallback: prisma migrate deploy')
  try {
    const env = { ...process.env }
    if (process.env.DATABASE_DIRECT_URL) {
      env.DATABASE_URL = process.env.DATABASE_DIRECT_URL
    }
    const out = runPrisma('prisma migrate deploy', env, 120000)
    logKeyLines('prisma migrate deploy', out)
    console.log('[db-push-force] ✅ prisma migrate deploy succeeded')
  } catch (err) {
    console.error('[db-push-force] ❌ prisma migrate deploy failed')
    errDetails(err).forEach(l => console.error(`  ${l}`))
    console.error('[db-push-force] ❌ All schema sync methods failed')
    console.error('[db-push-force] The app will start anyway — the runtime self-healing sync (instrumentation.ts)')
    console.error('[db-push-force] will add missing columns on server start, or call /api/admin/apply-schema manually')
  }
}

main()
