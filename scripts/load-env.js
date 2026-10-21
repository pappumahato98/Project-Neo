#!/usr/bin/env node
/**
 * load-env.js — Load .env values into process.env, overriding system defaults.
 *
 * Next.js / dotenv do NOT override system env vars with .env values.
 * This script reads .env and explicitly sets each var in process.env,
 * ensuring .env is the source of truth regardless of the system environment.
 *
 * Usage: node scripts/load-env.js && next dev
 * Or:   eval $(node scripts/load-env.js --export) && next dev
 */

const fs = require('fs')
const path = require('path')

const envPath = path.join(__dirname, '..', '.env')

if (!fs.existsSync(envPath)) {
  console.error('[load-env] .env file not found')
  process.exit(1)
}

const content = fs.readFileSync(envPath, 'utf8')
const lines = content.split('\n')

let count = 0
const exports = []

for (const line of lines) {
  const trimmed = line.trim()
  // Skip comments and empty lines
  if (!trimmed || trimmed.startsWith('#')) continue

  const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
  if (!match) continue

  const [, key, value] = match
  // Remove surrounding quotes if present
  const cleanValue = value.replace(/^["']|["']$/g, '')

  // Always set in process.env (override system defaults)
  process.env[key] = cleanValue
  count++

  if (process.argv.includes('--export')) {
    exports.push(`export ${key}="${cleanValue.replace(/"/g, '\\"')}"`)
  }
}

if (process.argv.includes('--export')) {
  // Output shell export commands
  console.log(exports.join('\n'))
} else {
  // Just log what was loaded
  console.log(`[load-env] Loaded ${count} variables from .env (overriding system defaults)`)
}
