#!/usr/bin/env bun
/**
 * Five-Layer Defense — Layer 5: real database snapshot. (docs/FIVE_LAYER_DEFENSE.md)
 *
 * Daily snapshots with a 7-day window. This script is the single snapshot
 * implementation used by:
 *   - the admin console (spawned by api/admin/backup — manual, audit-logged)
 *   - the daily cron:     0 2 * * * cd /app && bun scripts/snapshot-db.mjs --source scheduled
 *
 * SQLite     → VACUUM INTO  (consistent snapshot of a LIVE database, no locks)
 * PostgreSQL → pg_dump      (plain SQL dump; production Supabase should also
 *                            enable PITR — this file vault is the portable copy)
 *
 * The manifest (backups/manifest.json) records every snapshot with sha256 +
 * per-table row counts — the counts are what the restore drill verifies.
 *
 * Prints `__SNAPSHOT_RESULT__ <json>` as the final line (parsed by the API).
 */
import { PrismaClient } from '@prisma/client'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { normalizeProcessEnvDatabaseUrl } from './lib/db-url.js'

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

// Pooler-safe DATABASE_URL (SQLSTATE 26000/22P03 defense — scripts/lib/db-url.js)
normalizeProcessEnvDatabaseUrl()

const ROOT = process.cwd()
const BACKUP_DIR = path.join(ROOT, 'backups')
const MANIFEST = path.join(BACKUP_DIR, 'manifest.json')
const DEFAULT_RETENTION_DAYS = 7

/** Core tables recorded per snapshot — what the restore drill verifies. */
const CORE_MODELS = [
  'authUser', 'property', 'room', 'roomType', 'reservation', 'guest', 'folio',
  'employee', 'posOrder', 'hkTask', 'inventoryItem', 'journalEntry',
  'activityLog', 'securityEvent',
]

function parseArgs(argv) {
  const args = { by: 'system', source: 'cli', retentionDays: undefined }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--by') args.by = String(argv[++i] ?? '').slice(0, 120)
    else if (argv[i] === '--source') args.source = String(argv[++i] ?? 'cli')
    else if (argv[i] === '--retention-days') args.retentionDays = parseInt(argv[++i], 10)
  }
  return args
}

export function readManifest() {
  try {
    const m = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
    return {
      version: 1,
      config: { schedule: 'daily', retentionDays: DEFAULT_RETENTION_DAYS, ...(m.config || {}) },
      snapshots: Array.isArray(m.snapshots) ? m.snapshots : [],
      drills: Array.isArray(m.drills) ? m.drills : [],
      lastDrill: m.lastDrill ?? null,
    }
  } catch {
    return {
      version: 1,
      config: { schedule: 'daily', retentionDays: DEFAULT_RETENTION_DAYS },
      snapshots: [], drills: [], lastDrill: null,
    }
  }
}

/** Atomic manifest write (temp file + rename) — the API may read concurrently. */
export function writeManifest(m) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true })
  const tmp = MANIFEST + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(m, null, 2) + '\n')
  fs.renameSync(tmp, MANIFEST)
}

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const url = process.env.DATABASE_URL || ''
  if (!url) throw new Error('DATABASE_URL is not set')

  fs.mkdirSync(BACKUP_DIR, { recursive: true })
  const manifest = readManifest()
  const retentionDays =
    Number.isFinite(args.retentionDays) && args.retentionDays > 0
      ? args.retentionDays
      : manifest.config.retentionDays || DEFAULT_RETENTION_DAYS

  const createdAt = new Date()
  const isSqlite = url.startsWith('file:')
  const isPostgres = url.startsWith('postgresql://') || url.startsWith('postgres://')
  if (!isSqlite && !isPostgres) throw new Error(`Unsupported DATABASE_URL scheme: ${url.slice(0, 24)}`)

  // Snapshot names have second-granularity timestamps. Two snapshots in the
  // same second (e.g. two pre-action gates firing back-to-back) collide —
  // the name would exist and the destructive action would be refused. Retry
  // with a counter suffix instead (meridian-…-053858-2.db).
  const baseName = `meridian-${stamp(createdAt)}`
  const ext = isSqlite ? 'db' : 'sql'
  let name = `${baseName}.${ext}`
  for (let attempt = 2; fs.existsSync(path.join(BACKUP_DIR, name)); attempt++) {
    name = `${baseName}-${attempt}.${ext}`
    if (attempt > 30) throw new Error(`Snapshot already exists: ${name} (30 collisions — check backups/)`)
  }
  const target = path.join(BACKUP_DIR, name)

  const prisma = new PrismaClient()
  try {
    if (isSqlite) {
      // Consistent snapshot of a live SQLite database (VACUUM INTO requires
      // that the target does NOT exist and never locks the source).
      await prisma.$executeRawUnsafe(`VACUUM INTO '${target.replace(/'/g, "''")}'`)
    } else {
      // PostgreSQL — plain pg_dump (no shell). L2: the connection string
      // never rides in argv where `ps` can echo it — the password travels
      // via PGPASSWORD in the child env, and --dbname carries the URL
      // without its userinfo password (docs/FIVE_LAYER_DEFENSE.md §4).
      let dbArg = url
      const childEnv = { ...process.env }
      try {
        const u = new URL(url)
        if (u.password) {
          try {
            childEnv.PGPASSWORD = decodeURIComponent(u.password)
          } catch {
            childEnv.PGPASSWORD = u.password // not valid percent-encoding — use as-is
          }
          u.password = ''
          dbArg = u.toString()
        }
      } catch {
        // Unparseable URL — fall through with the original argument
      }
      const out = fs.openSync(target, 'w')
      try {
        execFileSync('pg_dump', ['--no-owner', '--no-privileges', '--dbname', dbArg], {
          stdio: ['ignore', out, 'pipe'],
          env: childEnv,
        })
      } finally {
        fs.closeSync(out)
      }
    }

    // Record row counts for the drill's verification step
    const tables = {}
    for (const model of CORE_MODELS) {
      try {
        tables[model] = await prisma[model].count()
      } catch {
        tables[model] = 0
      }
    }

    const buf = fs.readFileSync(target)
    const snapshot = {
      id: `snap_${createdAt.getTime().toString(36)}`,
      name,
      createdAt: createdAt.toISOString(),
      sizeBytes: buf.byteLength,
      sizeLabel: fmtBytes(buf.byteLength),
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      provider: isSqlite ? 'sqlite' : 'postgres',
      tables,
      tableCount: Object.keys(tables).length,
      totalRows: Object.values(tables).reduce((a, b) => a + b, 0),
      triggeredBy: args.by || 'system',
      // pre-delete / pre-cleanup: the Layer 5 fail-closed snapshots taken
      // automatically before an approved destructive action (runner.takePreActionSnapshot)
      source: ['manual', 'scheduled', 'cli', 'pre-delete', 'pre-cleanup'].includes(args.source) ? args.source : 'cli',
    }

    // Retention window (default 7 days) — prune expired snapshots
    const cutoff = createdAt.getTime() - retentionDays * 86400_000
    const kept = []
    let pruned = 0
    for (const s of [...manifest.snapshots, snapshot].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    )) {
      if (s.name === name || new Date(s.createdAt).getTime() >= cutoff) {
        kept.push(s)
      } else {
        try {
          fs.rmSync(path.join(BACKUP_DIR, s.name))
        } catch { /* already gone */ }
        pruned++
      }
    }
    manifest.snapshots = kept
    writeManifest(manifest)

    console.log(
      `Snapshot ${name}: ${snapshot.sizeLabel}, ${snapshot.tableCount} tables, ` +
        `${snapshot.totalRows} rows${pruned ? `, pruned ${pruned} expired (window ${retentionDays}d)` : ''}`,
    )
    console.log('__SNAPSHOT_RESULT__ ' + JSON.stringify({ ok: true, snapshot, pruned, retentionDays }))
  } finally {
    await prisma.$disconnect().catch(() => {})
  }
}

function fmtBytes(bytes) {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

main().catch((err) => {
  console.error(`Snapshot failed: ${err instanceof Error ? err.message : String(err)}`)
  console.log(
    '__SNAPSHOT_RESULT__ ' +
      JSON.stringify({ ok: false, error: String(err instanceof Error ? err.message : err).slice(0, 400) }),
  )
  process.exit(1)
})
