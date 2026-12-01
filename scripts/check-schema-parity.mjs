#!/usr/bin/env bun
/**
 * Five-Layer Defense — Layer 2: staging schema parity (no silent drift).
 * (docs/FIVE_LAYER_DEFENSE.md §3, adoption checklist §10)
 *
 * Compares the LIVE database at DATABASE_URL against prisma/schema.prisma
 * using `prisma migrate diff --exit-code`:
 *
 *   exit 0 → in sync                      → this script exits 0
 *   exit 2 → DRIFT (the diff is printed)  → this script exits 1 (CI fails)
 *   exit 1 → prisma error                 → this script exits 1 (CI fails)
 *
 * Run against any environment (SQLite dev sandbox, staging Postgres, and
 * in CI against a scratch DB pushed from the schema):
 *
 *   bun run db:parity-check
 *   DATABASE_URL=postgresql://…staging…:5432/postgres bun run db:parity-check
 *
 * Prints `__PARITY_RESULT__ <json>` as the final line.
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

// Minimal .env loader (bun loads .env automatically; node does not)
function loadEnv() {
  if (process.env.DATABASE_URL) return
  try {
    const envPath = path.resolve(process.cwd(), '.env')
    for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
      if (m && !process.env[m[1]]) {
        let v = m[2].trim()
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
          v = v.slice(1, -1)
        }
        process.env[m[1]] = v
      }
    }
  } catch {
    /* no .env — rely on the real environment */
  }
}
loadEnv()

const ROOT = process.cwd()
const URL = process.env.DATABASE_URL || ''
const SCHEMA = path.join(ROOT, 'prisma/schema.prisma')

function fail(error) {
  console.error(`Parity check failed: ${error}`)
  console.log('__PARITY_RESULT__ ' + JSON.stringify({ ok: false, drift: false, error: String(error).slice(0, 400) }))
  process.exit(1)
}

if (!URL) fail('DATABASE_URL is not set')
if (!fs.existsSync(SCHEMA)) fail('prisma/schema.prisma not found')

const isSqlite = URL.startsWith('file:')
const provider = isSqlite ? 'SQLite' : URL.startsWith('postgres') ? 'PostgreSQL' : 'unknown'

// Prefer the project-local prisma binary (no npx/network); fall back to bunx.
const localPrisma = path.join(ROOT, 'node_modules/.bin/prisma')
const hasLocalPrisma = fs.existsSync(localPrisma)

const args = [
  'migrate', 'diff',
  '--from-url', URL,
  '--to-schema-datamodel', SCHEMA,
  '--exit-code',
]

let stdout = ''
let stderr = ''
let code = 0
try {
  if (hasLocalPrisma) {
    execFileSync(localPrisma, args, { cwd: ROOT, timeout: 120_000, maxBuffer: 16 * 1024 * 1024, env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'] })
  } else {
    execFileSync('bunx', ['prisma', ...args], { cwd: ROOT, timeout: 120_000, maxBuffer: 16 * 1024 * 1024, env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'] })
  }
} catch (err) {
  code = typeof err.status === 'number' ? err.status : 1
  stdout = String(err.stdout || '')
  stderr = String(err.stderr || '')
}

const redacted = URL.replace(/\/\/[^:]+:[^@]+@/, '//***:***@')

if (code === 0) {
  console.log(`Schema parity OK — the live ${provider} database matches prisma/schema.prisma (${redacted})`)
  console.log('__PARITY_RESULT__ ' + JSON.stringify({ ok: true, drift: false, provider }))
  process.exit(0)
}

if (code === 2) {
  // Drift — print the actual diff so the human sees exactly what drifted
  const diff = (stdout || '').trim()
  console.error(`SCHEMA DRIFT DETECTED — the live ${provider} database does not match prisma/schema.prisma`)
  console.error(`(${redacted})`)
  console.error('')
  console.error(diff.slice(0, 8000) || '(prisma printed no diff — run with verbose to inspect)')
  console.error('')
  console.error('Fix: align the database and the schema deliberately (bun run db:push after a reviewed schema')
  console.error('change) — never let drift through silently. This check failing in CI is Layer 2 working.')
  console.log('__PARITY_RESULT__ ' + JSON.stringify({ ok: false, drift: true, provider }))
  process.exit(1)
}

fail(`prisma migrate diff exited ${code}: ${(stderr || stdout || 'no output').slice(0, 400)}`)
