/**
 * ensure-db.ts — Auto-initializes the database on sandbox startup.
 *
 * When the dev sandbox resets, the SQLite file is wiped.
 * This script detects that condition and re-creates the schema + seeds data
 * so the app always starts with a working database.
 *
 * It is called from package.json "dev" script BEFORE the Next.js server.
 */
import { execSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const DB_URL = process.env.DATABASE_URL || 'file:./db/custom.db'
// Strip "file:" prefix to get filesystem path
const dbPath = DB_URL.replace(/^file:/, '')
const absDbPath = resolve(process.cwd(), dbPath)

async function main() {
  console.log('\n🔍 ensure-db: checking database...')

  // ── Step 1: Ensure db directory exists ──────────────────────
  const dbDir = absDbPath.substring(0, absDbPath.lastIndexOf('/'))
  if (!existsSync(dbDir)) {
    console.log(`📂 ensure-db: creating directory ${dbDir}`)
    execSync(`mkdir -p "${dbDir}"`, { stdio: 'inherit' })
  }

  // ── Step 2: Check if database file exists ───────────────────
  const dbFileExists = existsSync(absDbPath)
  if (!dbFileExists) {
    console.log('📦 ensure-db: database file missing — will create schema')
  }

  // ── Step 3: Run prisma db push ONLY if database file doesn't exist ──
  if (!dbFileExists) {
    console.log('⏳ ensure-db: syncing prisma schema (new database)...')
    try {
      execSync('npx prisma db push 2>&1', {
        cwd: process.cwd(),
        stdio: 'pipe',
        timeout: 30000,
      })
      console.log('✅ ensure-db: schema synced')
    } catch (err: any) {
      console.log('⚠️  ensure-db: prisma db push output (non-fatal):', err.stdout?.toString())
    }
  } else {
    console.log('✅ ensure-db: database file exists — skipping schema push')
  }

  // ── Step 4: Run seed ONLY if database appears empty ──────────
  //   The seed itself is now idempotent (checks authUser.count),
  //   but we also guard here to avoid the overhead entirely.
  console.log('⏳ ensure-db: checking if seed is needed...')
  try {
    const seedCheck = execSync('npx tsx -e "const{db}=require(\'./src/lib/db\');db.authUser.count().then(c=>{console.log(c);process.exit(0)})" 2>&1', {
      cwd: process.cwd(),
      stdio: 'pipe',
      timeout: 15000,
    })
    const count = parseInt(seedCheck.toString().trim(), 10)
    if (isNaN(count) || count === 0) {
      console.log('⏳ ensure-db: database empty — running seed...')
      execSync('npx tsx prisma/seed.ts 2>&1', {
        cwd: process.cwd(),
        stdio: 'inherit',
        timeout: 60000,
      })
    } else {
      console.log(`✅ ensure-db: database has ${count} users — skipping seed`)
    }
  } catch {
    // If count check fails, try running seed anyway (safe since it's idempotent)
    console.log('⏳ ensure-db: could not check user count — running seed (idempotent)...')
    try {
      execSync('npx tsx prisma/seed.ts 2>&1', {
        cwd: process.cwd(),
        stdio: 'inherit',
        timeout: 60000,
      })
    } catch {
      // Non-fatal
    }
  }

  console.log('🚀 ensure-db: database initialization complete\n')
  console.log('   NOTE: Auth users are managed by Supabase. Run scripts/vercel-seed.ts to seed demo accounts.')
}

main().catch((err) => {
  console.error('❌ ensure-db failed:', err)
  // Don't exit — let the dev server start anyway
  process.exit(0)
})