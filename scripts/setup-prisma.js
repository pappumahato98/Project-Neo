#!/usr/bin/env node
/**
 * setup-prisma.js — Dynamically configures Prisma schema provider
 * based on DATABASE_URL.
 *
 * - postgresql:// or postgres:// URL → PostgreSQL provider (production/Neon)
 * - file: URL → SQLite provider (local dev legacy fallback)
 * - No URL → defaults to PostgreSQL (Neon)
 *
 * This script MUST run before `prisma generate` so the correct
 * provider is set in schema.prisma. It also manages the directUrl
 * line which is only valid for PostgreSQL (Neon).
 *
 * Usage: node scripts/setup-prisma.js
 */

const fs = require('fs')
const path = require('path')

const SCHEMA_PATH = path.join(__dirname, '..', 'prisma', 'schema.prisma')

function main() {
  // NEON_DATABASE_URL takes precedence over DATABASE_URL
  const neonUrl = process.env.NEON_DATABASE_URL || ''
  const dbUrl = neonUrl || process.env.DATABASE_URL || ''
  const isPostgres = dbUrl.startsWith('postgresql://') || dbUrl.startsWith('postgres://')
  // Default to postgresql (no URL = assume Neon/PostgreSQL setup)
  const isSqlite = dbUrl.startsWith('file:')
  const provider = isSqlite ? 'sqlite' : 'postgresql'

  console.log(`[setup-prisma] NEON_DATABASE_URL=${neonUrl ? 'postgresql://***' : '(not set)'}`)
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
  // directUrl is only valid for PostgreSQL (used by Neon for migrations)
  // For SQLite, it must be removed or Prisma will error
  const hasDirectUrl = /directUrl\s*=/.test(schema)

  if (provider === 'postgresql' && !hasDirectUrl) {
    // Add directUrl after url line
    schema = schema.replace(
      /(url\s*=\s*env\("DATABASE_URL"\))/,
      '$1\n  directUrl = env("DATABASE_DIRECT_URL")'
    )
    modified = true
    console.log('[setup-prisma] Added directUrl for PostgreSQL/Neon')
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
