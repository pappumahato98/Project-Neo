#!/usr/bin/env node
/**
 * switch-db.js — Switch Prisma provider between SQLite and PostgreSQL.
 *
 * Usage:
 *   node scripts/switch-db.js sqlite      # Switch to SQLite (local dev)
 *   node scripts/switch-db.js postgres    # Switch to PostgreSQL/Neon (production)
 *   node scripts/switch-db.js status      # Show current provider
 *
 * After switching, run: npx prisma generate
 */

const fs = require('fs')
const path = require('path')

const SCHEMA_PATH = path.join(__dirname, '..', 'prisma', 'schema.prisma')

function getCurrentProvider(content) {
  const match = content.match(/provider\s*=\s*"(\w+)"/)
  return match ? match[1] : null
}

function switchTo(target) {
  const content = fs.readFileSync(SCHEMA_PATH, 'utf8')
  const current = getCurrentProvider(content)

  if (current === target) {
    console.log(`✅ Already using ${target}`)
    return
  }

  let updated = content

  if (target === 'sqlite') {
    // Switch provider to sqlite
    updated = updated.replace(/provider\s*=\s*"postgresql"/, 'provider = "sqlite"')
    // Remove directUrl line
    updated = updated.replace(/\s*directUrl\s*=\s*env\("DATABASE_DIRECT_URL"\)\n/, '\n')
    console.log(`✅ Switched from ${current} to sqlite`)
  } else if (target === 'postgres' || target === 'postgresql') {
    // Switch provider to postgresql
    updated = updated.replace(/provider\s*=\s*"sqlite"/, 'provider = "postgresql"')
    // Add directUrl if not present
    if (!updated.includes('directUrl')) {
      updated = updated.replace(
        /url\s*=\s*env\("DATABASE_URL"\)\n/,
        'url       = env("DATABASE_URL")\n  directUrl = env("DATABASE_DIRECT_URL")\n'
      )
    }
    console.log(`✅ Switched from ${current} to postgresql`)
  } else {
    console.error(`❌ Unknown target: ${target}. Use "sqlite" or "postgres"`)
    process.exit(1)
  }

  fs.writeFileSync(SCHEMA_PATH, updated, 'utf8')
}

function showStatus() {
  const content = fs.readFileSync(SCHEMA_PATH, 'utf8')
  const provider = getCurrentProvider(content)
  const hasDirectUrl = content.includes('directUrl')

  console.log(`Current Prisma provider: ${provider}`)
  console.log(`directUrl configured: ${hasDirectUrl}`)

  // Check .env
  const envPath = path.join(__dirname, '..', '.env')
  if (fs.existsSync(envPath)) {
    const env = fs.readFileSync(envPath, 'utf8')
    const dbUrl = env.match(/DATABASE_URL=(.+)/)?.[1] || 'not set'
    const neonUrl = env.match(/NEON_DATABASE_URL=(.+)/)?.[1] || 'not set'
    console.log(`\nDATABASE_URL: ${dbUrl.slice(0, 50)}${dbUrl.length > 50 ? '...' : ''}`)
    console.log(`NEON_DATABASE_URL: ${neonUrl === 'not set' ? 'not set' : 'configured'}`)
  }

  console.log(`\nTo switch: node scripts/switch-db.js <sqlite|postgres>`)
}

// Main
const arg = process.argv[2]?.toLowerCase()

if (!arg || arg === 'status' || arg === '--status') {
  showStatus()
} else if (arg === 'sqlite') {
  switchTo('sqlite')
} else if (arg === 'postgres' || arg === 'postgresql') {
  switchTo('postgres')
} else {
  console.error(`Usage: node scripts/switch-db.js <sqlite|postgres|status>`)
  process.exit(1)
}
