#!/usr/bin/env bun
/**
 * Five-Layer Defense — Layer 5 host wiring: the daily snapshot + monthly
 * restore-drill schedule. (docs/FIVE_LAYER_DEFENSE.md §7, §9)
 *
 * Installs (idempotently, into the CURRENT user's crontab):
 *
 *   0 2 * * *  snapshot-db.mjs --source scheduled   — daily 02:00 snapshot
 *   30 3 1 * * restore-drill.mjs --by cron         — monthly drill, 1st 03:30
 *                (a tested restore with measured RTO — "trust the restore,
 *                 not the agent"; restoring OVER the live DB stays a
 *                 human-only runbook, Layer 3)
 *
 * Usage:
 *   bun run backup:install-cron            — install (or refresh) the block
 *   bun run backup:install-cron -- --print    — show what would be installed
 *   bun run backup:install-cron -- --uninstall — remove the block
 *
 * Idempotent: everything is placed between BEGIN/END markers; re-running
 * replaces the previous block, leaving any OTHER crontab entries untouched.
 * Prints `__CRON_INSTALL__ <json>` as the final line.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const ROOT = process.cwd()
const LOG_REL = 'backups/cron.log'
const BEGIN = '# meridian-pms-backup:BEGIN — installed by scripts/install-cron.mjs'
const END = '# meridian-pms-backup:END'

const flags = process.argv.slice(2)
const dryRun = flags.includes('--print')
const uninstall = flags.includes('--uninstall')

const result = { installed: false, uninstalled: false, entries: [], reason: '' }

// The runtime for the cron jobs — bun if available (matches dev usage),
// otherwise node (both scripts are plain node-compatible .mjs).
function resolveRunner() {
  const probe = (bin) => {
    const r = spawnSync('which', [bin], { encoding: 'utf8' })
    return r.status === 0 && r.stdout?.trim() ? r.stdout.trim() : null
  }
  return probe('bun') ?? probe('node')
}

function fail(msg) {
  result.reason = msg
  console.error(`install-cron: ${msg}`)
  console.log('__CRON_INSTALL__ ' + JSON.stringify(result))
  process.exit(1)
}

// Build the marked block. Absolute paths — cron has no cwd of its own.
function buildBlock(runner) {
  return [
    BEGIN,
    `# Daily 02:00 snapshot (Layer 5) — real snapshot, sha256 + row counts,`,
    `# 7-day retention window (prunes itself).`,
    `0 2 * * * cd ${ROOT} && ${runner} scripts/snapshot-db.mjs --source scheduled --by cron >> ${LOG_REL} 2>&1`,
    `# Monthly restore drill — restores into a scratch copy + verifies every`,
    `# table count + measures RTO. Over-the-live-DB restore = human runbook.`,
    `30 3 1 * * cd ${ROOT} && ${runner} scripts/restore-drill.mjs --by cron >> ${LOG_REL} 2>&1`,
    END,
  ].join('\n')
}

// Read the current crontab (empty when none / not installed).
function readCrontab() {
  const r = spawnSync('crontab', ['-l'], { encoding: 'utf8' })
  if (r.status !== 0 && !/no crontab for/i.test(String(r.stderr || ''))) {
    return { ok: false, text: '', err: String(r.stderr || r.error || `exit ${r.status}`) }
  }
  return { ok: true, text: r.status === 0 ? String(r.stdout || '') : '' }
}

function writeCrontab(text) {
  const r = spawnSync('crontab', ['-'], { input: text, encoding: 'utf8' })
  return r.status === 0
}

// ─── Pre-flight ──────────────────────────────────────────────────────────

const runner = resolveRunner()
if (!runner) fail('neither bun nor node found on PATH')

const current = readCrontab()
if (!current.ok) {
  // No crontab tool on this host (common in minimal containers) — show the
  // entries and the honest remediation instead of pretending.
  const block = buildBlock(runner)
  result.entries = block.split('\n').filter((l) => l.includes('*') && l.includes(ROOT) || l.startsWith('# meridian'))
  console.log('No usable crontab on this host. The schedule to install:\n')
  console.log(block + '\n')
  console.error('Remediation: install cron/vixie-cron (or use a systemd timer / Task Scheduler with')
  console.error('the same two command lines), then re-run `bun run backup:install-cron`.')
  console.error('The snapshot and drill scripts themselves are verified — only host')
  console.error('scheduling is pending (docs/FIVE_LAYER_DEFENSE.md §9, L5).')
  result.reason = 'crontab unavailable on this host'
  console.log('__CRON_INSTALL__ ' + JSON.stringify(result))
  process.exit(dryRun ? 0 : 1)
}

// ─── Uninstall ───────────────────────────────────────────────────────────

if (uninstall) {
  const lines = current.text.split('\n')
  const kept = []
  let inBlock = false
  for (const line of lines) {
    if (line.trim() === BEGIN) { inBlock = true; continue }
    if (line.trim() === END) { inBlock = false; continue }
    if (!inBlock) kept.push(line)
  }
  const next = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
  const changed = writeCrontab(next)
  result.uninstalled = changed
  console.log(changed ? 'Uninstalled — the meridian backup block was removed from the crontab.' : 'crontab write failed')
  console.log('__CRON_INSTALL__ ' + JSON.stringify(result))
  process.exit(changed ? 0 : 1)
}

// ─── Install (replace any previous block, keep everything else) ──────────

const block = buildBlock(runner)
result.entries = block.split('\n').filter((l) => l.startsWith('0 2') || l.startsWith('30 3'))

if (dryRun) {
  console.log('Dry run — the schedule that would be installed:\n')
  console.log(block)
  console.log(`\n(runner: ${runner}, log: ${path.join(ROOT, LOG_REL)})`)
  console.log('__CRON_INSTALL__ ' + JSON.stringify({ ...result, installed: true, dryRun: true }))
  process.exit(0)
}

const lines = current.text.split('\n')
const kept = []
let inBlock = false
for (const line of lines) {
  if (line.trim() === BEGIN) { inBlock = true; continue }
  if (line.trim() === END) { inBlock = false; continue }
  if (!inBlock) kept.push(line)
}
const next = kept.join('\n').trim() + (kept.join('').trim() ? '\n\n' : '') + block + '\n'

if (!writeCrontab(next)) fail('crontab write failed — nothing was changed')

// Verify by reading back (trust the read-back, not the exit code)
const after = readCrontab()
const verified = after.ok && after.text.includes('0 2 * * *') && after.text.includes('30 3 1 * *') &&
  after.text.includes(BEGIN)
result.installed = verified

// Cron redirects its log into backups/ — make sure the directory exists.
fs.mkdirSync(path.join(ROOT, 'backups'), { recursive: true })

if (verified) {
  console.log('Installed — the meridian backup schedule in the current user\'s crontab:\n')
  console.log(after.text.split(BEGIN)[1] ? BEGIN + after.text.split(BEGIN)[1] : after.text)
  console.log(`\nrunner: ${runner} · log: ${path.join(ROOT, LOG_REL)}`)
  console.log('Next: snapshots run daily 02:00 (7-day window); the restore drill runs monthly (1st, 03:30).')
  console.log('Remove anytime:  bun run backup:install-cron -- --uninstall')
} else {
  console.error('crontab was written but the read-back could not verify the entries — check manually: crontab -l')
}
console.log('__CRON_INSTALL__ ' + JSON.stringify(result))
process.exit(verified ? 0 : 1)
