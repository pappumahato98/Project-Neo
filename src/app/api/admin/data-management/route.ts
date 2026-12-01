import { NextRequest, NextResponse } from 'next/server'
import { execFile } from 'child_process'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'
import { takePreActionSnapshot } from '@/lib/backup/runner'

// ─── Admin Data Management ──────────────────────────────────────
//
// One home for the data itself (distinct from Database Management's
// schema/engine focus): live data footprint by domain, demo-data
// seeding (the same idempotent seeders the dev chain uses), JSON
// export of the operational data, and log retention/cleanup. Every
// action writes the audit trail (who ran what & when).

// ── Domain map (whitelist — auth/secrets tables are NEVER exportable) ──

const DOMAINS: Array<{ id: string; label: string; tables: string[] }> = [
  { id: 'guests', label: 'Guests & Profiles', tables: ['guest', 'guestCategory', 'guestDocument', 'loyaltyTransaction'] },
  { id: 'stays', label: 'Reservations & Stays', tables: ['reservation', 'folio', 'folioTransaction', 'folioPayment', 'roomMoveLog', 'waitlistEntry', 'bookingContact'] },
  { id: 'rooms', label: 'Rooms', tables: ['room', 'roomType', 'roomRestriction', 'roomRatePosting'] },
  { id: 'pos', label: 'POS & Banquet', tables: ['posOrder', 'orderItem', 'posPayment', 'posTable', 'posReservation', 'posActivity', 'event', 'wastageLog', 'menuItem'] },
  { id: 'housekeeping', label: 'Housekeeping', tables: ['hkTask', 'hkInspectionAudit', 'hkWorkFlow', 'lostFound', 'wakeUpCall'] },
  { id: 'inventory', label: 'Inventory & Procurement', tables: ['inventoryItem', 'stockMovement', 'purchaseOrder', 'requisition', 'vendor', 'goodsReceivedNote'] },
  { id: 'hr', label: 'HR & Payroll', tables: ['employee', 'payroll', 'attendance', 'leaveRequest', 'shiftAssignment', 'trainingSession'] },
  { id: 'accounting', label: 'Accounting', tables: ['journalEntry', 'invoice', 'ledgerAccount', 'bankTransaction', 'budget'] },
  { id: 'audit', label: 'Audit & Logs', tables: ['activityLog', 'securityEvent'] },
]

// Prisma delegates typed loosely — the domain map is a fixed whitelist.
type AnyDelegate = {
  count: (args?: { where?: unknown }) => Promise<number>
  findMany: (args?: unknown) => Promise<unknown[]>
}

function delegate(model: string): AnyDelegate {
  const d = (db as unknown as Record<string, AnyDelegate>)[model]
  if (!d) throw new Error(`Unknown model: ${model}`)
  return d
}

function labelize(model: string): string {
  return model
    .replace(/^pos([A-Z])/, (_m, c: string) => `POS ${c}`)
    .replace(/^hk([A-Z])/, (_m, c: string) => `HK ${c}`)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase())
}

/** Models without a createdAt column (reference data) — no recency filter/sort. */
const NO_CREATED_AT = new Set(['room', 'menuItem'])

// ── Seed actions the admin can run (same idempotent seeders as the dev chain) ──

const SEED_SCRIPTS = [
  { id: 'demo-core', label: 'Core demo data', description: 'Rooms, guests, reservations, folios, HK tasks, night audits, inventory — the main demo dataset (POST /api/seed).', kind: 'core' as const },
  { id: 'wastage', label: 'Kitchen wastage logs', description: '~40 wastage rows across outlets for the POS Wastage Sheet (skips if rows exist).', kind: 'script' as const, script: 'db/seed-wastage.mjs' },
  { id: 'report-data', label: 'Report demo data', description: 'POS settlements, cashier shifts, stock movements and folio payments that power the report centers (skips if rows exist).', kind: 'script' as const, script: 'db/seed-report-data.mjs' },
  { id: 'minibar', label: 'Housekeeping minibar postings', description: 'Minibar folio postings + audit trail by live HK staff (skips if rows exist).', kind: 'script' as const, script: 'db/seed-minibar.mjs' },
]

/** Run a seed script as its own process (bun → node fallback), captured + bounded. */
function runSeedScript(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const tryWith = (bin: 'bun' | 'node') => {
      execFile(
        bin,
        ['run', script],
        { cwd: process.cwd(), timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error && bin === 'bun') return tryWith('node')
          if (error) return reject(new Error(`${script}: ${error.message}\n${stderr || ''}`.slice(0, 500)))
          resolve(String(stdout).trim().slice(-500))
        },
      )
    }
    tryWith('bun')
  })
}

// ─── GET /api/admin/data-management ─────────────────────────────
// Live data footprint by domain + seed action catalog + retention counts.

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

    const [domainStats, dbSizeBytes] = await Promise.all([
      Promise.all(
        DOMAINS.map(async (domain) => {
          const tables = await Promise.all(
            domain.tables.map(async (model) => {
              const recentWhere = NO_CREATED_AT.has(model) ? undefined : { createdAt: { gte: sevenDaysAgo } }
              const [rows, recent] = await Promise.all([
                delegate(model).count().catch(() => 0),
                recentWhere
                  ? delegate(model).count({ where: recentWhere }).catch(() => 0)
                  : Promise.resolve(0),
              ])
              return { model, label: labelize(model), rows, recent }
            }),
          )
          return {
            id: domain.id,
            label: domain.label,
            tables,
            totalRows: tables.reduce((s, t) => s + t.rows, 0),
            recentRows: tables.reduce((s, t) => s + t.recent, 0),
          }
        }),
      ),
      db
        .$queryRawUnsafe<{ bytes: number }[]>(
          'SELECT (SELECT page_count FROM pragma_page_count()) * (SELECT page_size FROM pragma_page_size()) AS bytes',
        )
        .then((r) => Number(r?.[0]?.bytes ?? 0))
        .catch(() => 0),
    ])

    const totalRecords = domainStats.reduce((s, d) => s + d.totalRows, 0)
    const totalTables = domainStats.reduce((s, d) => s + d.tables.length, 0)

    // Retention candidates (what cleanup would touch per age bracket)
    const retention = {
      olderThanOptions: [30, 60, 90, 180, 365],
      counts: await Promise.all(
        [30, 60, 90, 180, 365].map(async (days) => ({
          days,
          activityLogs: await db.activityLog
            .count({ where: { createdAt: { lt: new Date(Date.now() - days * 864e5) } } })
            .catch(() => 0),
          securityEvents: await db.securityEvent
            .count({ where: { createdAt: { lt: new Date(Date.now() - days * 864e5) } } })
            .catch(() => 0),
        })),
      ),
    }

    return NextResponse.json(
      {
        overview: {
          totalRecords,
          totalTables,
          domains: domainStats.length,
          dbSizeBytes,
          dbSizeLabel: formatBytes(dbSizeBytes),
          generatedAt: new Date().toISOString(),
        },
        domains: domainStats,
        seedActions: SEED_SCRIPTS,
        retention,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Data Management GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json(
      { error: 'Failed to load data overview', detail: msg.slice(0, 300) },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}

// ─── POST /api/admin/data-management ────────────────────────────
// Actions:
//   seed-core      — run the main demo data seeder (delegates to /api/seed)
//   seed-script    — run a standalone seeder (wastage | report-data | minibar)
//   export         — JSON export of a domain (or all) operational data
//   cleanup-logs   — purge activity/security logs older than N days

export const POST = withModuleResilience(POSTHandler)

const EXPORT_ROW_CAP = 5000

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  const name = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email
  const audit = (action: string, details: string) =>
    db.activityLog
      .create({ data: { userId: auth.user.userId, userName: name, action, module: 'Admin', details } })
      .catch(() => {})

  try {
    const body = await request.json()
    const { action } = body

    switch (action) {
      case 'seed-core': {
        // Delegate to the main seeder — same code path as the dev chain,
        // forwarded with the admin's own bearer token (its auth contract).
        const origin = request.nextUrl.origin
        const res = await fetch(new URL('/api/seed', origin), {
          method: 'POST',
          headers: { authorization: request.headers.get('authorization') ?? '' },
        })
        const result = await res.json().catch(() => ({}))
        if (!res.ok) {
          return NextResponse.json(
            { error: (result as { error?: string })?.error ?? 'Core seeder failed' },
            { status: res.status, headers: { 'Cache-Control': 'no-store' } },
          )
        }
        await audit('data_seed', `Seeded core demo data — ${JSON.stringify(result).slice(0, 200)}`)
        return NextResponse.json(
          { success: true, message: 'Core demo data seeded', result },
          { headers: clearCacheHeaders() },
        )
      }

      case 'seed-script': {
        const script = String(body.script ?? '')
        const entry = SEED_SCRIPTS.find((s) => s.id === script && s.kind === 'script')
        if (!entry || entry.kind !== 'script') {
          return NextResponse.json(
            { error: `Unknown seed script: ${script}` },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
          )
        }
        const output = await runSeedScript(entry.script)
        await audit('data_seed', `Ran seeder ${entry.script} — ${output.split('\n').pop()?.slice(0, 160) ?? 'done'}`)
        return NextResponse.json(
          { success: true, message: `${entry.label} seeder completed`, output },
          { headers: clearCacheHeaders() },
        )
      }

      case 'export': {
        const scope = String(body.scope ?? 'all')
        const domains = scope === 'all' ? DOMAINS : DOMAINS.filter((d) => d.id === scope)
        if (domains.length === 0) {
          return NextResponse.json(
            { error: `Unknown export scope: ${scope}` },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
          )
        }
        const payload: Record<string, { rows: unknown[]; truncated: boolean }> = {}
        let totalRows = 0
        for (const domain of domains) {
          for (const model of domain.tables) {
            const args: Record<string, unknown> = { take: EXPORT_ROW_CAP }
            if (!NO_CREATED_AT.has(model)) args.orderBy = { createdAt: 'desc' }
            const rows = (await delegate(model)
              .findMany(args)
              .catch(() => [])) as unknown[]
            payload[model] = { rows, truncated: rows.length >= EXPORT_ROW_CAP }
            totalRows += rows.length
          }
        }
        await audit('data_export', `Exported ${scope} data — ${totalRows} rows across ${Object.keys(payload).length} tables`)
        return NextResponse.json(
          {
            scope,
            exportedAt: new Date().toISOString(),
            exportedBy: name,
            totalRows,
            tables: Object.keys(payload).length,
            data: payload,
          },
          { headers: clearCacheHeaders() },
        )
      }

      case 'cleanup-logs': {
        const scope = String(body.scope ?? 'both') // activity | security | both
        const days = Number(body.olderThanDays)
        if (!['activity', 'security', 'both'].includes(scope)) {
          return NextResponse.json(
            { error: 'scope must be activity, security or both' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
          )
        }
        if (!Number.isFinite(days) || days < 30 || days > 3650) {
          return NextResponse.json(
            { error: 'olderThanDays must be a number between 30 and 3650' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
          )
        }
        // Layer 5: a fresh snapshot precedes EVERY approved destructive action
        // (fail closed — if it cannot be taken, the purge is refused)
        const preSnapshot = await takePreActionSnapshot(name, 'cleanup')
        if (!preSnapshot) {
          return NextResponse.json(
            {
              error:
                'Cleanup refused (Layer 5): a fresh snapshot must precede every destructive action, and the pre-action snapshot failed. ' +
                'Take a manual snapshot first (Admin → Backup & Restore → Take Snapshot), then retry the cleanup.',
            },
            { status: 412, headers: { 'Cache-Control': 'no-store' } },
          )
        }
        await audit(
          'data_backup',
          `Pre-cleanup snapshot ${preSnapshot.name} — ${preSnapshot.tableCount} tables, ${preSnapshot.totalRows} rows ` +
            '(automatic, fail-closed gate before destructive log cleanup)',
        )
        const cutoff = new Date(Date.now() - days * 864e5)
        const purged = { activityLogs: 0, securityEvents: 0 }
        if (scope === 'activity' || scope === 'both') {
          purged.activityLogs = await db.activityLog
            .deleteMany({ where: { createdAt: { lt: cutoff } } })
            .then((r) => r.count)
            .catch(() => 0)
        }
        if (scope === 'security' || scope === 'both') {
          purged.securityEvents = await db.securityEvent
            .deleteMany({ where: { createdAt: { lt: cutoff } } })
            .then((r) => r.count)
            .catch(() => 0)
        }
        // Audit AFTER purging so the record of the purge itself survives.
        await audit(
          'data_cleanup',
          `Purged logs older than ${days} days — ${purged.activityLogs} activity log(s), ${purged.securityEvents} security event(s) ` +
            `(pre-action snapshot ${preSnapshot.name} taken first)`,
        )
        return NextResponse.json(
          {
            success: true,
            message: `Purged ${purged.activityLogs} activity log(s) and ${purged.securityEvents} security event(s) older than ${days} days`,
            purged,
          },
          { headers: clearCacheHeaders() },
        )
      }

      default:
        return NextResponse.json(
          { error: `Unknown action: ${action}. Valid actions: seed-core, seed-script, export, cleanup-logs` },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        )
    }
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Data Management POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json(
      { error: 'Data management action failed', detail: msg.slice(0, 300) },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}

function formatBytes(bytes: number): string {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
