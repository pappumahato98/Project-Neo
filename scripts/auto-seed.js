#!/usr/bin/env node
/**
 * auto-seed.js — Automatically seeds the database if it's empty.
 *
 * This runs as part of the start command on Render/production.
 * It checks if the AuthUser table has records, and if not,
 * runs the prisma/seed.js script.
 *
 * Usage: node scripts/auto-seed.js
 */

const { execSync } = require('child_process')
const fs = require('fs')
const path = require('path')

// Pooler-safe DATABASE_URL (SQLSTATE 26000 defense — see scripts/lib/db-url.js).
// Normalizing IN PLACE covers every child spawned below with the inherited
// environment: the temp count-check script AND `node prisma/seed.js`.
require('./lib/db-url.js').normalizeProcessEnvDatabaseUrl()

function main() {
  const dbUrl = process.env.DATABASE_URL || ''

  if (!dbUrl) {
    console.log('[auto-seed] DATABASE_URL not set, skipping')
    return
  }

  console.log('[auto-seed] Checking if database needs seeding...')

  // Create a temporary check script
  const checkScript = path.join(__dirname, '_check-db-count.js')
  fs.writeFileSync(checkScript, `
const { PrismaClient } = require('@prisma/client');
const p = new PrismaClient();
(async () => {
  try {
    const count = await p.authUser.count();
    console.log('COUNT:' + count);
  } catch (e) {
    // FAIL-CLOSED: a query error must NEVER be treated as an empty DB.
    // A transient client-init error once re-seeded a LIVE database,
    // wiping business data. Print a non-numeric sentinel so the caller
    // skips seeding (count stays -1 → "could not determine" path).
    console.log('COUNT:ERROR');
    console.error('Check error:', e.message);
  } finally {
    await p['$disconnect']();
  }
})();
`)

  try {
    const result = execSync(`node "${checkScript}"`, {
      timeout: 15000,
      env: { ...process.env },
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe']
    })

    const countMatch = result.match(/COUNT:(\d+)/)
    const count = countMatch ? parseInt(countMatch[1]) : -1

    if (count > 0) {
      console.log(`[auto-seed] Database already has ${count} users — skipping seed`)
      return
    }

    if (count === -1) {
      console.log('[auto-seed] Could not determine record count — skipping seed (will seed on first API call)')
      return
    }

    console.log('[auto-seed] Database is empty — seeding...')

    try {
      execSync('node prisma/seed.js', {
        stdio: 'inherit',
        timeout: 120000,
        env: { ...process.env }
      })
      console.log('[auto-seed] ✅ Database seeded successfully')
    } catch (seedErr) {
      console.error('[auto-seed] ❌ Seed script failed:', seedErr.message)
      console.log('[auto-seed] The app will still start — you can seed manually via POST /api/seed?seed=true')
    }
  } catch (err) {
    console.error('[auto-seed] Could not check database:', err.message)
    console.log('[auto-seed] Skipping auto-seed — you can seed manually via POST /api/seed?seed=true')
  } finally {
    // Clean up temp script
    try { fs.unlinkSync(checkScript) } catch {}
  }
}

// ── Stale-pooler-host heal pre-step (see scripts/lib/db-host-heal.js) ──
// Heals process.env.DATABASE_URL BEFORE the count-check script and the
// seed child spawn with the inherited environment. Non-fatal: an
// inconclusive probe keeps the configured host.
require('./lib/db-host-heal.js')
  .healProcessEnvDatabaseUrl()
  .catch(err => {
    console.error(
      '[auto-seed] Host-heal pre-step failed (continuing):',
      err instanceof Error ? err.message : String(err),
    )
  })
  .then(() => main())
