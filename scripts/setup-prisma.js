#!/usr/bin/env node
/**
 * setup-prisma.js — Dynamically configures Prisma schema provider
 * based on DATABASE_URL.
 *
 * - postgresql:// or postgres:// URL → PostgreSQL provider (Supabase / Render PG)
 * - file: URL → SQLite provider (local dev legacy fallback)
 * - No URL → defaults to PostgreSQL (Supabase)
 *
 * This script MUST run before `prisma generate` so the correct
 * provider is set in schema.prisma. It also manages the directUrl
 * line which is only valid for PostgreSQL (Supabase migrations).
 *
 * Usage: node scripts/setup-prisma.js
 */

const fs = require('fs')
const path = require('path')

const SCHEMA_PATH = path.join(__dirname, '..', 'prisma', 'schema.prisma')

// ── Load .env values, overriding system defaults ──────────────────────
// System env vars (e.g., DATABASE_URL=file:...) take precedence in dotenv,
// but we want .env to be the source of truth. Load and override.
function loadDotEnvOverride() {
  const envPath = path.join(__dirname, '..', '.env')
  if (!fs.existsSync(envPath)) return
  const content = fs.readFileSync(envPath, 'utf8')
  for (const line of content.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
    if (match) {
      const [, key, value] = match
      const clean = value.replace(/^["']|["']$/g, '')
      // An EMPTY .env value is a placeholder (e.g. `DATABASE_URL=` in the
      // Supabase template), NOT an instruction to blank the variable. Keep
      // whatever the system environment provides — in the sandbox that is
      // DATABASE_URL=file:…/custom.db, which must select the SQLite provider.
      if (!clean) continue
      process.env[key] = clean
    }
  }
}
loadDotEnvOverride()

function main() {
  const dbUrl = process.env.DATABASE_URL || ''
  const isPostgres = dbUrl.startsWith('postgresql://') || dbUrl.startsWith('postgres://')
  // Default to postgresql only when NO url is set anywhere (production
  // intent). A system-provided file: URL (sandbox) keeps SQLite — the fix
  // above stops an empty .env placeholder from blanking it out.
  const isSqlite = dbUrl.startsWith('file:')
  const provider = isSqlite ? 'sqlite' : 'postgresql'

  console.log(`[setup-prisma] DATABASE_URL=${dbUrl ? (isPostgres ? 'postgresql://***' : isSqlite ? 'file:***' : '(unknown)') : '(not set)'}`)
  console.log(`[setup-prisma] Provider: ${provider}`)

  if (!fs.existsSync(SCHEMA_PATH)) {
    console.error('[setup-prisma] ERROR: prisma/schema.prisma not found')
    process.exit(1)
  }

  let schema = fs.readFileSync(SCHEMA_PATH, 'utf8')
  let modified = false

  // ── Update provider line ───────────────────────────────────────
  const originalProvider = schema.match(/provider\s*=\s*"(sqlite|postgresql)"/)
  if (originalProvider && originalProvider[1] !== provider) {
    schema = schema.replace(
      /provider\s*=\s*"(sqlite|postgresql)"/,
      `provider = "${provider}"`
    )
    modified = true
    console.log(`[setup-prisma] Switching provider: "${originalProvider[1]}" → "${provider}"`)
  } else if (originalProvider) {
    console.log(`[setup-prisma] Provider already set to "${originalProvider[1]}", no change needed`)
  } else {
    console.error('[setup-prisma] ERROR: Could not find provider line in schema.prisma')
    process.exit(1)
  }

  // ── Manage directUrl line ──────────────────────────────────────
  // directUrl is only valid for PostgreSQL (used by Supabase for migrations)
  // For SQLite, it must be removed or Prisma will error
  const hasDirectUrl = /directUrl\s*=/.test(schema)

  if (provider === 'postgresql' && !hasDirectUrl) {
    // Add directUrl after url line
    schema = schema.replace(
      /(url\s*=\s*env\("DATABASE_URL"\))/,
      '$1\n  directUrl = env("DATABASE_DIRECT_URL")'
    )
    modified = true
    console.log('[setup-prisma] Added directUrl for PostgreSQL/Supabase')
  } else if (provider === 'sqlite' && hasDirectUrl) {
    // Remove directUrl (not valid for SQLite)
    schema = schema.replace(/\n\s*directUrl\s*=\s*env\("DATABASE_DIRECT_URL"\)/, '')
    modified = true
    console.log('[setup-prisma] Removed directUrl (not valid for SQLite)')
  }

  if (modified) {
    fs.writeFileSync(SCHEMA_PATH, schema, 'utf8')
    console.log(`[setup-prisma] ✅ Updated schema.prisma`)
  }

  // ── Update migration_lock.toml ─────────────────────────────────
  const lockPath = path.join(__dirname, '..', 'prisma', 'migrations', 'migration_lock.toml')
  if (fs.existsSync(lockPath)) {
    let lock = fs.readFileSync(lockPath, 'utf8')
    const originalLock = lock
    lock = lock.replace(
      /provider\s*=\s*"(sqlite|postgresql)"/,
      `provider = "${provider}"`
    )
    if (lock !== originalLock) {
      fs.writeFileSync(lockPath, lock, 'utf8')
      console.log(`[setup-prisma] ✅ Updated migration_lock.toml provider to "${provider}"`)
    }
  }
}

main()
