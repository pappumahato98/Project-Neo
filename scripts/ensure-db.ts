/**
 * ensure-db.ts — Auto-initializes the database on startup.
 *
 * For PostgreSQL:
 *   - Checks connectivity to the database
 *   - Syncs the schema with prisma db push (migrate deploy only with
 *     FORCE_PRISMA_MIGRATE=1 — see the note in Step 2)
 *   - Seeds data if the database appears empty
 *
 * For SQLite (fallback):
 *   - Creates the database file if missing
 *   - Runs prisma db push
 *   - Seeds data if empty
 *
 * It is called from package.json "dev" script BEFORE the Next.js server.
 */
import { execSync } from 'node:child_process'

const DB_URL = process.env.DATABASE_URL || ''

function isPostgres(): boolean {
  return DB_URL.startsWith('postgresql://') || DB_URL.startsWith('postgres://')
}

function isSqlite(): boolean {
  return DB_URL.startsWith('file:')
}

async function ensurePostgres() {
  console.log('\n🔍 ensure-db: PostgreSQL detected — checking connection...')

  // ── Step 1: Test connectivity ──────────────────────────────────
  try {
    // Use psql or a simple Node.js check to verify the database is reachable
    const result = execSync(
      `node -e "const{Client}=require('pg');const c=new Client('${DB_URL}');c.connect().then(()=>c.query('SELECT 1')).then(()=>{console.log('OK');c.end()}).catch(e=>{console.error(e.message);process.exit(1)})"`,
      { cwd: process.cwd(), stdio: 'pipe', timeout: 10000 },
    )
    const output = result.toString().trim()
    if (output.includes('OK')) {
      console.log('✅ ensure-db: PostgreSQL connection OK')
    } else {
      console.log('⚠️  ensure-db: unexpected output:', output)
    }
  } catch (err: any) {
    console.error('❌ ensure-db: Cannot connect to PostgreSQL')
    console.error('   Error:', err.stderr?.toString().slice(0, 200) || err.message)
    console.error('   Make sure PostgreSQL is running and DATABASE_URL is correct.')
    // Don't exit — let the dev server start anyway (might fail on DB calls)
    return
  }

  // ── Step 2: Sync the schema (db push first) ────────────────────
  // `prisma db push` is stateless: it diffs the schema against the REAL
  // database and applies only what is missing — always safe on a
  // db-push-provisioned production. `prisma migrate deploy` used to run
  // first here and died with PostgreSQL 42P07 ("relation already exists")
  // because `_prisma_migrations` was never baselined; the migrations
  // folder is now a single idempotent baseline, but migrate stays an
  // opt-in (FORCE_PRISMA_MIGRATE=1), never the automatic path.
  const useMigrate = process.env.FORCE_PRISMA_MIGRATE === '1'
  const primaryCmd = useMigrate
    ? 'npx prisma migrate deploy 2>&1'
    : 'npx prisma db push 2>&1'
  console.log(`⏳ ensure-db: syncing schema (${useMigrate ? 'migrate deploy' : 'db push'})...`)
  try {
    const syncOutput = execSync(primaryCmd, {
      cwd: process.cwd(),
      stdio: 'pipe',
      timeout: 30000,
    })
    console.log(`✅ ensure-db: schema synced via ${useMigrate ? 'migrate deploy' : 'db push'}`)
    const output = syncOutput.toString().trim()
    if (output) {
      console.log('   Output:', output.slice(0, 300))
    }
  } catch (err: any) {
    const stdout = err.stdout?.toString() || ''
    const stderr = err.stderr?.toString() || ''
    console.log('⚠️  ensure-db: schema sync failed (non-fatal)')
    console.log('   Output:', (stdout + stderr).slice(0, 300))
    console.log('   The runtime self-heal (instrumentation.ts) will retry on boot;')
    console.log('   Admin → System Health → Database Schema can audit + repair on demand.')
  }

  // ── Step 3: Check if seeding is needed ─────────────────────────
  console.log('⏳ ensure-db: checking if seed is needed...')
  try {
    const seedCheck = execSync(
      `node -e "const{PrismaClient}=require('@prisma/client');const p=new PrismaClient();p.authUser.count().then(c=>{console.log(c);p.\\$disconnect()}).catch(e=>{console.error(e.message);process.exit(1)})"`,
      { cwd: process.cwd(), stdio: 'pipe', timeout: 15000 },
    )
    const count = parseInt(seedCheck.toString().trim(), 10)
    if (isNaN(count) || count === 0) {
      console.log('⏳ ensure-db: database empty — running seed...')
      try {
        execSync('npx tsx prisma/seed.ts 2>&1', {
          cwd: process.cwd(),
          stdio: 'inherit',
          timeout: 60000,
        })
        console.log('✅ ensure-db: seed complete')
      } catch {
        // Try .js variant
        try {
          execSync('node prisma/seed.js 2>&1', {
            cwd: process.cwd(),
            stdio: 'inherit',
            timeout: 60000,
          })
          console.log('✅ ensure-db: seed complete (via .js)')
        } catch {
          console.log('⚠️  ensure-db: seed failed (non-fatal)')
        }
      }
    } else {
      console.log(`✅ ensure-db: database has ${count} users — skipping seed`)
    }
  } catch {
    console.log('⚠️  ensure-db: could not check user count — attempting seed (idempotent)...')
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

  console.log('🚀 ensure-db: PostgreSQL initialization complete\n')
}

async function ensureSqlite() {
  console.log('\n🔍 ensure-db: SQLite detected — checking database file...')
  const { existsSync } = await import('node:fs')
  const { resolve } = await import('node:path')

  // Strip "file:" prefix to get filesystem path
  const dbPath = DB_URL.replace(/^file:/, '')
  const absDbPath = resolve(process.cwd(), dbPath)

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

  // ── Step 4: Seed if needed ──────────────────────────────────
  console.log('⏳ ensure-db: checking if seed is needed...')
  try {
    const seedCheck = execSync(
      `npx tsx -e "const{db}=require('./src/lib/db');db.authUser.count().then(c=>{console.log(c);process.exit(0)})" 2>&1`,
      { cwd: process.cwd(), stdio: 'pipe', timeout: 15000 },
    )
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

  console.log('🚀 ensure-db: SQLite initialization complete\n')
}

async function main() {
  if (!DB_URL) {
    console.error('❌ ensure-db: DATABASE_URL is not set. Cannot initialize database.')
    process.exit(0)
  }

  if (isPostgres()) {
    await ensurePostgres()
  } else if (isSqlite()) {
    await ensureSqlite()
  } else {
    console.warn('⚠️  ensure-db: Unknown DATABASE_URL format. Skipping initialization.')
  }
}

main().catch((err) => {
  console.error('❌ ensure-db failed:', err)
  // Don't exit — let the dev server start anyway
  process.exit(0)
})
