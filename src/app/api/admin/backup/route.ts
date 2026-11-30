import { NextRequest, NextResponse } from 'next/server'
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'child_process'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { getDbGuardStatus } from '@/lib/security/db-guard'
import { clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'
import { afterMutation } from '@/lib/cache'

// ─── Admin Backup & Restore — the Five-Layer Defense console ──────
//
// Replaces the previous simulated backup endpoint (in-memory history,
// random durations) with the real thing:
//
//   L1/L4  GET status — the db-guard's environment classification and
//          write-mode, enforced in the permission layer (lib/security/db-guard.ts)
//   L5     snapshots — real database snapshots (VACUUM INTO / pg_dump) with
//          sha256 + per-table row counts, a retention window (default 7 days),
//          and a RESTORE DRILL that restores into an isolated scratch copy and
//          verifies every table count (measured RTO)
//   L3     destructive ops gated — deleting a snapshot requires typing its
//          exact name; restoring OVER the live DB is a human-only runbook,
//          deliberately not automatable from this console
//
// The snapshot/drill logic lives in scripts/snapshot-db.mjs and
// scripts/restore-drill.mjs (the same implementations the daily cron and the
// monthly drill use); this route spawns them and persists results to
// backups/manifest.json — the manifest survives restarts (unlike the old
// in-memory history).

const ROOT = process.cwd()
const BACKUP_DIR = path.join(ROOT, 'backups')
const MANIFEST_PATH = path.join(BACKUP_DIR, 'manifest.json')
const DEFAULT_RETENTION_DAYS = 7

interface SnapshotTables {
  [model: string]: number
}

interface Snapshot {
  id: string
  name: string
  createdAt: string
  sizeBytes: number
  sizeLabel?: string
  sha256: string
  provider: string
  tables: SnapshotTables
  tableCount: number
  totalRows: number
  triggeredBy: string
  source: string
}

interface DrillRecord {
  at: string
  snapshotName: string
  rtoMs: number
  verified: boolean
  tablesChecked: number
  mismatches: string[]
  runBy: string
  mode?: string
}

interface Manifest {
  version: number
  config: { schedule: 'daily' | 'weekly' | 'off'; retentionDays: number }
  snapshots: Snapshot[]
  drills: DrillRecord[]
  lastDrill: DrillRecord | null
}

/** Core models counted per snapshot — mirror of scripts/snapshot-db.mjs. */
const CORE_MODELS = [
  'authUser', 'property', 'room', 'roomType', 'reservation', 'guest', 'folio',
  'employee', 'posOrder', 'hkTask', 'inventoryItem', 'journalEntry',
  'activityLog', 'securityEvent',
]

function readManifest(): Manifest {
  try {
    const m = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as Partial<Manifest>
    return {
      version: 1,
      config: {
        schedule: m.config?.schedule ?? 'daily',
        retentionDays: m.config?.retentionDays ?? DEFAULT_RETENTION_DAYS,
      },
      snapshots: Array.isArray(m.snapshots) ? m.snapshots : [],
      drills: Array.isArray(m.drills) ? m.drills : [],
      lastDrill: m.lastDrill ?? null,
    }
  } catch {
    return {
      version: 1,
      config: { schedule: 'daily', retentionDays: DEFAULT_RETENTION_DAYS },
      snapshots: [],
      drills: [],
      lastDrill: null,
    }
  }
}

function writeManifest(manifest: Manifest): void {
  fs.mkdirSync(BACKUP_DIR, { recursive: true })
  const tmp = MANIFEST_PATH + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2) + '\n')
  fs.renameSync(tmp, MANIFEST_PATH)
}

/** Spawn a backup script (bun → node fallback), captured + bounded. */
function runBackupScript(script: string, args: string[]): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const tryWith = (bin: 'bun' | 'node', binArgs: string[]) => {
      execFile(
        bin,
        binArgs,
        { cwd: ROOT, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error && bin === 'bun') return tryWith('node', [script, ...args])
          const out = String(stdout)
          const marker = script.includes('drill') ? '__DRILL_RESULT__' : '__SNAPSHOT_RESULT__'
          const line = out.split('\n').filter((l) => l.startsWith(marker)).pop()
          if (line) {
            try {
              resolve(JSON.parse(line.slice(marker.length).trim()))
              return
            } catch { /* fall through */ }
          }
          reject(
            new Error(
              `${script}: ${error?.message ?? 'no result marker'}\n${out.split('\n').slice(-3).join('\n') || stderr || ''}`.slice(0, 500),
            ),
          )
        },
      )
    }
    tryWith('bun', ['run', script, ...args])
  })
}

// Serialize snapshot/drill/delete operations so concurrent requests can never
// race on manifest.json (module-level queue; single process concern).
let opQueue: Promise<unknown> = Promise.resolve()
function enqueue<T>(op: () => Promise<T>): Promise<T> {
  const run = opQueue.then(op, op)
  opQueue = run.catch(() => {})
  return run
}

function formatBytes(bytes: number): string {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

// ─── GET /api/admin/backup — status + snapshots + last drill ─────

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const manifest = readManifest()
    const snapshots = manifest.snapshots
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 50)
      .map((s) => ({ ...s, sizeLabel: s.sizeLabel ?? formatBytes(s.sizeBytes) }))

    // Live row count across the core models (read-only — guard-transparent)
    const counts = await Promise.all(
      CORE_MODELS.map((m) =>
        (db as unknown as Record<string, { count: () => Promise<number> }>)[m]
          ?.count()
          .catch(() => 0) ?? Promise.resolve(0),
      ),
    )
    const totalRecords = counts.reduce((a, b) => a + b, 0)

    return NextResponse.json(
      {
        status: getDbGuardStatus(),
        snapshots,
        lastDrill: manifest.lastDrill,
        config: manifest.config,
        stats: {
          totalRecords,
          totalBackups: manifest.snapshots.length,
          successfulBackups: manifest.snapshots.length,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Backup GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json(
      { error: 'Failed to load backup status', detail: msg.slice(0, 300) },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}

// ─── POST /api/admin/backup ────────────────────────────────────────
// Actions:
//   snapshot        — take a real snapshot (spawns scripts/snapshot-db.mjs)
//   run-drill       — restore latest snapshot into a scratch copy + verify
//   delete-snapshot — gated: requires confirmName === name (Layer 3)

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  const name = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email
  const audit = (action: string, details: string) =>
    db.activityLog
      .create({
        data: { userId: auth.user.userId, userName: name, action, module: 'Admin', details },
      })
      .catch(() => {})

  try {
    const body = await request.json().catch(() => ({}))
    const action = String(body.action ?? '')

    switch (action) {
      case 'snapshot': {
        const result = (await enqueue(() =>
          runBackupScript('scripts/snapshot-db.mjs', ['--by', name, '--source', 'manual']),
        )) as { ok?: boolean; snapshot?: Snapshot; error?: string; pruned?: number }
        if (!result.ok || !result.snapshot) {
          return NextResponse.json(
            { error: result.error ?? 'Snapshot failed' },
            { status: 500, headers: { 'Cache-Control': 'no-store' } },
          )
        }
        const s = result.snapshot
        await audit(
          'data_backup',
          `Took manual snapshot ${s.name} — ${s.tableCount} tables, ${s.totalRows} rows, ` +
            `${formatBytes(s.sizeBytes)}${result.pruned ? `, pruned ${result.pruned} expired` : ''}`,
        )
        afterMutation()
        return NextResponse.json(
          {
            success: true,
            message: `Snapshot ${s.name} created (${formatBytes(s.sizeBytes)}, ${s.totalRows} rows)`,
            snapshot: { ...s, sizeLabel: formatBytes(s.sizeBytes) },
          },
          { headers: clearCacheHeaders() },
        )
      }

      case 'run-drill': {
        const result = (await enqueue(() =>
          runBackupScript('scripts/restore-drill.mjs', ['--by', name]),
        )) as { ok?: boolean; drill?: DrillRecord; error?: string }
        if (!result.drill) {
          return NextResponse.json(
            { error: result.error ?? 'Restore drill failed' },
            { status: 500, headers: { 'Cache-Control': 'no-store' } },
          )
        }
        const d = result.drill
        await audit(
          'restore_drill',
          `Restore drill on ${d.snapshotName} — ${d.verified ? 'VERIFIED' : 'FAILED'}: ` +
            `${d.tablesChecked} table(s) checked in ${d.rtoMs}ms${d.mismatches.length ? ` — mismatches: ${d.mismatches.join('; ').slice(0, 200)}` : ''}`,
        )
        afterMutation()
        return NextResponse.json(
          {
            success: true,
            message: d.verified
              ? `Restore verified — ${d.tablesChecked} tables matched in ${d.rtoMs}ms`
              : `Restore FAILED verification — ${d.mismatches.length} mismatch(es)`,
            drill: d,
          },
          { headers: clearCacheHeaders() },
        )
      }

      case 'delete-snapshot': {
        const targetName = String(body.name ?? '')
        const confirmName = String(body.confirmName ?? '')
        if (!targetName) {
          return NextResponse.json(
            { error: 'name is required' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
          )
        }
        if (confirmName !== targetName) {
          return NextResponse.json(
            {
              error:
                'Destructive action (Layer 3): type the exact snapshot name to confirm deletion — the typed confirmation does not match.',
            },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
          )
        }
        const deleted = await enqueue(() =>
          (async () => {
            const manifest = readManifest()
            const snapshot = manifest.snapshots.find((s) => s.name === targetName)
            if (!snapshot) return null
            try {
              fs.rmSync(path.join(BACKUP_DIR, snapshot.name))
            } catch { /* file already gone — still drop the manifest entry */ }
            manifest.snapshots = manifest.snapshots.filter((s) => s.name !== targetName)
            writeManifest(manifest)
            return snapshot
          })(),
        )
        if (!deleted) {
          return NextResponse.json(
            { error: `Snapshot not found: ${targetName}` },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
          )
        }
        await audit(
          'backup_delete',
          `Deleted snapshot ${deleted.name} (${formatBytes(deleted.sizeBytes)}, ${deleted.totalRows} rows) — typed-confirmation gate passed`,
        )
        afterMutation()
        return NextResponse.json(
          {
            success: true,
            message: `Snapshot ${deleted.name} deleted`,
          },
          { headers: clearCacheHeaders() },
        )
      }

      default:
        return NextResponse.json(
          { error: `Unknown action: ${action}. Valid actions: snapshot, run-drill, delete-snapshot` },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        )
    }
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Backup POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json(
      { error: 'Backup action failed', detail: msg.slice(0, 300) },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}

// ─── PUT /api/admin/backup — snapshot policy (schedule + retention) ──

export const PUT = withModuleResilience(PUTHandler)

async function PUTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  const name = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email

  try {
    const body = await request.json().catch(() => ({}))
    const manifest = readManifest()

    if (body.schedule !== undefined) {
      if (!['daily', 'weekly', 'off'].includes(String(body.schedule))) {
        return NextResponse.json(
          { error: 'schedule must be daily, weekly or off' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        )
      }
      manifest.config.schedule = body.schedule as 'daily' | 'weekly' | 'off'
    }
    if (body.retentionDays !== undefined) {
      const days = Number(body.retentionDays)
      if (!Number.isFinite(days) || days < 1 || days > 3650) {
        return NextResponse.json(
          { error: 'retentionDays must be a number between 1 and 3650' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        )
      }
      manifest.config.retentionDays = days
    }

    await enqueue(() =>
      (async () => {
        writeManifest(manifest)
      })(),
    )
    await db.activityLog
      .create({
        data: {
          userId: auth.user.userId,
          userName: name,
          action: 'backup_config_updated',
          module: 'Admin',
          details: `Snapshot policy: ${manifest.config.schedule}, ${manifest.config.retentionDays}-day window`,
        },
      })
      .catch(() => {})
    afterMutation()

    return NextResponse.json(
      { success: true, config: manifest.config },
      { headers: clearCacheHeaders() },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Backup PUT error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json(
      { error: 'Failed to update backup config', detail: msg.slice(0, 300) },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}
