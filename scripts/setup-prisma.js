#!/usr/bin/env node
/**
 * setup-prisma.js — Dynamically configures Prisma schema provider
 * based on DATABASE_URL.
 *
 * - file: URL → SQLite provider (local dev)
 * - postgresql:// or postgres:// URL → PostgreSQL provider (production)
 * - No URL → defaults to SQLite for local dev
 *
 * This script MUST run before `prisma generate` so the correct
 * provider is set in schema.prisma.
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
  const provider = isPostgres ? 'postgresql' : 'sqlite'

  console.log(`[setup-prisma] NEON_DATABASE_URL=${neonUrl ? 'postgresql://***' : '(not set)'}`)
  console.log(`[setup-prisma] DATABASE_URL=${dbUrl ? (isPostgres ? 'postgresql://***' : 'file:***') : '(not set)'}`)
  console.log(`[setup-prisma] Provider: ${provider}`)

  if (!fs.existsSync(SCHEMA_PATH)) {
    console.error('[setup-prisma] ERROR: prisma/schema.prisma not found')
    process.exit(1)
  }

  let schema = fs.readFileSync(SCHEMA_PATH, 'utf8')

  // Replace the provider line in the datasource block
  const originalSchema = schema

  // Match: provider = "sqlite" or provider = "postgresql"
  schema = schema.replace(
    /provider\s*=\s*"(sqlite|postgresql)"/,
    `provider = "${provider}"`
  )

  if (schema === originalSchema) {
    // No change needed or pattern not found
    const currentProvider = schema.match(/provider\s*=\s*"(sqlite|postgresql)"/)
    if (currentProvider) {
      console.log(`[setup-prisma] Provider already set to "${currentProvider[1]}", no change needed`)
    } else {
      console.error('[setup-prisma] ERROR: Could not find provider line in schema.prisma')
      process.exit(1)
    }
  } else {
    fs.writeFileSync(SCHEMA_PATH, schema, 'utf8')
    console.log(`[setup-prisma] ✅ Updated schema.prisma provider to "${provider}"`)
  }

  // Also update the migration_lock.toml if switching to PostgreSQL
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
