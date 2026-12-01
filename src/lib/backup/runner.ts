/**
 * Backup runner — the single spawn path for the Layer 5 scripts.
 * (docs/FIVE_LAYER_DEFENSE.md §7)
 *
 * Shared by:
 *   - api/admin/backup        (the Backup & Restore console)
 *   - api/admin/data-management (the pre-cleanup snapshot gate)
 *
 * Everything goes through one module-level queue so concurrent requests can
 * never race on backups/manifest.json, and one spawn implementation with the
 * same bun→node fallback + result-marker parsing in both routes.
 *
 * Layer 5 policy enforced here: takePreActionSnapshot() backs the
 * "a fresh snapshot precedes EVERY approved destructive action" checklist
 * item — it returns null when the snapshot failed, and every caller MUST
 * refuse the destructive action in that case (fail closed).
 */
import { execFile } from 'node:child_process'

export interface BackupSnapshot {
  id: string
  name: string
  createdAt: string
  sizeBytes: number
  sizeLabel?: string
  sha256: string
  provider: string
  tables: { [model: string]: number }
  tableCount: number
  totalRows: number
  triggeredBy: string
  source: string
}

export interface BackupDrill {
  at: string
  snapshotName: string
  rtoMs: number
  verified: boolean
  tablesChecked: number
  mismatches: string[]
  runBy: string
  mode?: string
}

const ROOT = process.cwd()

/** Spawn a backup script (bun → node fallback), captured + bounded. */
export function runBackupScript(script: string, args: string[]): Promise<Record<string, unknown>> {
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
export function enqueueBackupOp<T>(op: () => Promise<T>): Promise<T> {
  const run = opQueue.then(op, op)
  opQueue = run.catch(() => {})
  return run
}

export interface SnapshotResult {
  ok: boolean
  snapshot?: BackupSnapshot
  pruned?: number
  error?: string
}

/** Take a real snapshot (spawns scripts/snapshot-db.mjs). */
export function takeSnapshot(opts: { by: string; source: string }): Promise<SnapshotResult> {
  return enqueueBackupOp(() =>
    runBackupScript('scripts/snapshot-db.mjs', [
      '--by', opts.by.slice(0, 120),
      '--source', opts.source,
    ]),
  ).then((r) => r as unknown as SnapshotResult)
}

/**
 * Layer 5: a fresh snapshot MUST precede every approved destructive action.
 * Fail closed: returns null when the snapshot failed — callers refuse the
 * action. (docs/FIVE_LAYER_DEFENSE.md §10 adoption checklist)
 */
export async function takePreActionSnapshot(by: string, action: string): Promise<BackupSnapshot | null> {
  let result: SnapshotResult
  try {
    result = await takeSnapshot({ by, source: `pre-${action}` })
  } catch (err) {
    console.error(`[backup] pre-${action} snapshot failed:`, err instanceof Error ? err.message : String(err))
    return null
  }
  if (!result.ok || !result.snapshot) {
    console.error(`[backup] pre-${action} snapshot failed:`, result.error ?? 'no snapshot returned')
    return null
  }
  return result.snapshot
}

export function formatBackupBytes(bytes: number): string {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
