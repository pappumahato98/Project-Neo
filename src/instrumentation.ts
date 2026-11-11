/**
 * Next.js Instrumentation — runs once at server startup.
 *
 * What runs here (fast):
 *   1. Environment validation (< 1ms)
 *   2. Token cleanup timer (< 1ms)
 *   3. Store init (< 100ms, in-memory or Redis connect)
 *   4. Self-ping keep-alive (for non-Render environments)
 *
 * Note: This file must be compatible with Edge Runtime.
 * Node.js-specific code (like db.ts which uses process.cwd) is
 * only imported after confirming we're in Node.js runtime.
 */

export async function register() {
  // Skip Node.js-specific initialization in Edge Runtime
  if (process.env.NEXT_RUNTIME === 'edge') {
    return
  }

  // ── Safety net: Force-correct DATABASE_URL if system env points to SQLite ──
  // The dev-wrapper.js handles env override before the server starts.
  // This is a runtime fallback using a server-only dynamic import.
  const _currentUrl = process.env.DATABASE_URL || ''
  if (_currentUrl.startsWith('file:')) {
    try {
      await import('@/lib/force-env-server')
    } catch {
      // .env loading failed — non-fatal
    }
  }

  // Dynamic import to avoid circular dependencies at module evaluation time
  const { validateEnv } = await import('@/lib/env')
  const result = validateEnv()

  if (!result.valid) {
    const errMsg = result.errors.map(e => `  - ${e.key}: ${e.message}`).join('\n')
    if (process.env.NODE_ENV === 'production') {
      console.error(`[startup] ⚠️  Environment has ${result.errors.length} error(s):\n${errMsg}\n[startup] App starting anyway — /api/health for diagnostics`)
    } else {
      console.log(`[startup] Environment validation ⚠️ — ${result.errors.length} errors, ${result.warnings.length} warnings`)
    }
  } else if (process.env.NODE_ENV !== 'production') {
    console.log(`[startup] Environment validation ✅ — ${result.errors.length} errors, ${result.warnings.length} warnings`)
  }

  // Start periodic cleanup of expired refresh tokens (every 5 min)
  try {
    const { startTokenCleanup } = await import('@/lib/auth/cleanup')
    startTokenCleanup()
    console.log('[startup] Token cleanup daemon started (5-min interval)')
  } catch (err) {
    console.warn('[startup] Could not start token cleanup:', err)
  }

  // Pre-warm the store connection (Redis or in-memory) — fast, non-blocking
  try {
    const { getStore, isDistributedStore } = await import('@/lib/redis')
    const store = await getStore()
    const distributed = await isDistributedStore()
    console.log(`[startup] Store initialized — ${distributed ? 'Redis (distributed)' : 'in-memory (single-instance)'}`)
  } catch (err) {
    console.warn('[startup] Store initialization warning:', err)
  }

  // ─── Self-Healing Schema Sync ────────────────────────────────────────
  // On every server start, check for and apply missing columns/tables.
  // This uses direct SQL (ALTER TABLE ADD COLUMN / CREATE TABLE IF NOT EXISTS)
  // which is fast, safe, and doesn't depend on migration history.
  // Also includes auto-seed safety net for empty databases.
  // Fire-and-forget — doesn't block server startup, but other modules
  // can await schemaSyncPromise to ensure DB is ready.
  syncSchema()

  // ─── Self-Ping Keep-Alive ────────────────────────────────────────────
  // Prevents free-tier services (Render, Railway, etc.) from spinning down
  // due to 15-min inactivity. Pings /api/ping every 14 minutes.
  //
  // ⚠️  LIMITATION: If the server is ALREADY sleeping, this internal timer
  //     is also sleeping — it CANNOT wake itself. For Render specifically,
  //     use an EXTERNAL cron (UptimeRobot, cron-job.org, or render.yaml cron)
  //     as the PRIMARY keep-alive method. This internal ping is a BACKUP.
  //
  // ⚠️  NOT FOR VERCEL: Vercel uses serverless functions — there is no
  //     persistent server to ping. setInterval doesn't survive between
  //     invocations. Skip entirely on Vercel.
  //
  // Set KEEP_ALIVE=false to disable (e.g. if using only external pings).
  if (!process.env.VERCEL) {
    startKeepAlive()
  }

  // ─── Dev-only: Realtime Mini-Service Autostart ───────────────────────
  // (merged from the former src/instrumentation/node.ts — single-file
  // instrumentation avoids ambiguous hook resolution)
  // Auto-starts the socket.io realtime mini-service (:3004) in development
  // if it is not already running. Skipped in production: single-service
  // hosts (e.g. Render) don't run the mini-service; the app falls back to
  // polling there.
  await maybeStartRealtimeService()
}

async function maybeStartRealtimeService() {
  if (process.env.NODE_ENV === 'production') return

  // Already running? (e.g. dev server restart while service survives)
  try {
    const res = await fetch('http://localhost:3004/health', {
      signal: AbortSignal.timeout(1500),
    })
    if (res.ok) {
      console.log('[instrumentation] realtime-service already running on :3004')
      return
    }
  } catch {
    // Not running — start it below.
  }

  try {
    const { spawn } = await import('child_process')
    const path = await import('path')
    const fs = await import('fs')

    const svcDir = path.join(process.cwd(), 'mini-services', 'realtime-service')
    if (!fs.existsSync(path.join(svcDir, 'index.ts'))) {
      console.warn('[instrumentation] realtime-service not found, skipping autostart')
      return
    }

    // Detached + unref: the service runs independently of the server
    // process lifecycle; logs append to /tmp/rt-svc.log.
    const logFd = fs.openSync('/tmp/rt-svc.log', 'a')
    const child = spawn('bun', ['run', 'dev'], {
      cwd: svcDir,
      detached: true,
      stdio: ['ignore', logFd, logFd],
      env: { ...process.env },
    })
    child.unref()
    console.log(`[instrumentation] realtime-service spawned on :3004 (pid ${child.pid})`)
  } catch (err) {
    console.warn('[instrumentation] failed to autostart realtime-service:', err)
  }
}

// ─── Keep-Alive Implementation ────────────────────────────────────────
function startKeepAlive() {
  // Disable if explicitly turned off
  if (process.env.KEEP_ALIVE === 'false') return

  // Skip on Vercel — serverless functions don't support persistent timers
  if (process.env.VERCEL) return

  // Only run in production or when explicitly enabled
  // In development, the server is always awake
  const isProduction = process.env.NODE_ENV === 'production'
  const isKeepAliveDev = process.env.KEEP_ALIVE === 'true'
  if (!isProduction && !isKeepAliveDev) return

  const PING_INTERVAL_MS = 14 * 60 * 1000 // 14 minutes (Render sleeps at 15 min)
  const port = process.env.PORT || '3000'

  // Determine the self-ping URL
  // In production on Render/Railway, the app serves on 0.0.0.0:PORT
  // We ping localhost to avoid going through the public internet
  const pingUrl = `http://localhost:${port}/api/ping`

  const timer = setInterval(async () => {
    try {
      const res = await fetch(pingUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(10_000), // 10s timeout
      })
      if (res.ok) {
        const data = await res.json()
        console.log(`[keep-alive] ✅ Self-ping OK — uptime: ${Math.round(data.uptime || 0)}s`)
      } else {
        console.warn(`[keep-alive] ⚠️ Self-ping returned ${res.status}`)
      }
    } catch (err) {
      // Non-fatal — server might be shutting down or network issue
      console.warn(`[keep-alive] ⚠️ Self-ping failed:`, err instanceof Error ? err.message : String(err))
    }
  }, PING_INTERVAL_MS)

  // Keep the interval referenced so it keeps the process alive.
  // Previously used .unref() which allowed the process to exit prematurely
  // when no HTTP connections were active (caused server to die after ~30s).

  // Also ping once after a short delay (let server fully start)
  setTimeout(async () => {
    try {
      const res = await fetch(pingUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(10_000),
      })
      if (res.ok) {
        console.log(`[keep-alive] ✅ Initial self-ping OK — server is awake`)
      }
    } catch {
      // Ignore — server might still be starting
    }
  }, 5_000)

  console.log(`[startup] Keep-alive daemon started — pings /api/ping every 14 min`)
}

// ─── Self-Healing Schema Sync ──────────────────────────────────────────
// Comprehensive: covers ALL 105 tables and 1,379 non-id columns from the Prisma schema.
// Data loaded from schema-patches.json (auto-generated from schema).
// On server start:
//   1. Checks which tables exist → creates missing ones with ALL columns
//   2. Checks which columns exist → adds missing ones via ALTER TABLE ADD COLUMN
//   3. Adds critical indexes and FK constraints
// This eliminates the 42P01 (undefined table) error that occurred when
// ALTER TABLE was called on a table that didn't exist in the deployed DB.
import SCHEMA_PATCHES_RAW from '@/lib/schema-patches.json'
const SCHEMA_PATCHES = SCHEMA_PATCHES_RAW as [string, string, string, string][]

// ─── Awaitable Schema Sync ────────────────────────────────────────────
// Uses globalThis to communicate sync state to db.ts without creating
// circular imports (instrumentation → db → instrumentation).
const globalForSync = globalThis as unknown as {
  __schemaSyncDone?: boolean
  __schemaSyncPromise?: Promise<void>
}

let _schemaSyncResolve: () => void
globalForSync.__schemaSyncPromise = new Promise<void>((resolve) => {
  _schemaSyncResolve = resolve
})
globalForSync.__schemaSyncDone = false

// Unique constraints from Prisma schema (table → [[constraintName, columns]])
const UNIQUE_CONSTRAINTS: Record<string, string[][]> = {
  AuthUser: [['AuthUser_email_key', ['email']]],
  RefreshToken: [['RefreshToken_tokenHash_key', ['tokenHash']]],
  PasswordReset: [['PasswordReset_tokenHash_key', ['tokenHash']]],
  Property: [['Property_code_key', ['code']]],
  RoomType: [['RoomType_code_propertyId_key', ['code', 'propertyId']]],
  Room: [['Room_number_propertyId_key', ['number', 'propertyId']]],
  DailyRate: [['DailyRate_ratePlanId_date_key', ['ratePlanId', 'date']]],
  Outlet: [['Outlet_code_propertyId_key', ['code', 'propertyId']]],
  InventoryItem: [['InventoryItem_barcode_propertyId_key', ['barcode', 'propertyId']]],
  LedgerAccount: [['LedgerAccount_code_propertyId_key', ['code', 'propertyId']]],
  AccountingPeriod: [['AccountingPeriod_period_propertyId_key', ['period', 'propertyId']]],
  PurchaseOrder: [['PurchaseOrder_poNumber_propertyId_key', ['poNumber', 'propertyId']]],
  SupportTicket: [['SupportTicket_ticketNo_propertyId_key', ['ticketNo', 'propertyId']]],
  Invoice: [['Invoice_invoiceNumber_propertyId_key', ['invoiceNumber', 'propertyId']]],
  TaxReturn: [['TaxReturn_period_propertyId_key', ['period', 'propertyId']]],
  CostCenter: [['CostCenter_code_propertyId_key', ['code', 'propertyId']]],
  Grievance: [['Grievance_grievanceNumber_propertyId_key', ['grievanceNumber', 'propertyId']]],
  SalaryStructure: [['SalaryStructure_employeeId_propertyId_key', ['employeeId', 'propertyId']]],
  BankAccount: [['BankAccount_accountNumber_propertyId_key', ['accountNumber', 'propertyId']]],
  ProfitCenter: [['ProfitCenter_code_propertyId_key', ['code', 'propertyId']]],
  SystemSetting: [['SystemSetting_key_propertyId_key', ['key', 'propertyId']]],
  CompetitorRate: [['CompetitorRate_competitorName_roomType_date_propertyId_key', ['competitorName', 'roomType', 'date', 'propertyId']]],
  ShiftAssignment: [['ShiftAssignment_employeeId_date_key', ['employeeId', 'date']]],
  Department: [['Department_name_propertyId_key', ['name', 'propertyId']], ['Department_code_propertyId_key', ['code', 'propertyId']]],
  GoodsReceivedNote: [['GoodsReceivedNote_grnNumber_propertyId_key', ['grnNumber', 'propertyId']]],
  DepreciationEntry: [['DepreciationEntry_assetId_period_key', ['assetId', 'period']]],
  StaffPerformance: [['StaffPerformance_employeeId_period_key', ['employeeId', 'period']]],
  FeatureFlag: [['FeatureFlag_key_propertyId_key', ['key', 'propertyId']]],
  // POS floor plan / settings — the count-then-seed race in ensurePosTables()
  // could double-insert the default floor plan on deployments where these
  // tables were created WITHOUT the unique constraint (Postgres path),
  // which made every table appear twice and broke the terminal's table
  // picker (Radix Select requires unique option values).
  PosTable: [['PosTable_outletId_number_key', ['outletId', 'number']]],
  PosSetting: [['PosSetting_propertyId_key', ['propertyId']]],
  // POS bill-to companies (Customer Info tab) — inline-create race in the
  // terminal's '+' button could double-insert the same company name.
  PosCompany: [['PosCompany_propertyId_name_key', ['propertyId', 'name']]],
  // POS delivery persons (Take-away Delivery Person box) — same guard
  // against double-insert from the '+' quick-add flow.
  PosDeliveryPerson: [['PosDeliveryPerson_propertyId_name_key', ['propertyId', 'name']]],
}

/** Build CREATE TABLE IF NOT EXISTS SQL from schema-patches columns */
function buildCreateTablePG(table: string, columns: [string, string, string][]): string {
  const colDefs = columns.map(([col, pgType]) => `  "${col}" ${pgType}`)
  const uniques = (UNIQUE_CONSTRAINTS[table] || []).map(
    ([name, cols]) => `  CONSTRAINT "${name}" UNIQUE (${cols.map(c => `"${c}"`).join(', ')})`
  )
  const allDefs = [`  "id" TEXT NOT NULL`, ...colDefs, ...uniques, `  CONSTRAINT "${table}_pkey" PRIMARY KEY ("id")`]
  return `CREATE TABLE IF NOT EXISTS "${table}" (\n${allDefs.join(',\n')}\n)`
}

function buildCreateTableSQLite(table: string, columns: [string, string, string][]): string {
  const colDefs = columns.map(([col, , sqliteType]) => `  "${col}" ${sqliteType}`)
  const uniques = (UNIQUE_CONSTRAINTS[table] || []).map(
    ([, cols]) => `  UNIQUE (${cols.map(c => `"${c}"`).join(', ')})`
  )
  const allDefs = [`  "id" TEXT NOT NULL PRIMARY KEY`, ...colDefs, ...uniques]
  return `CREATE TABLE IF NOT EXISTS "${table}" (\n${allDefs.join(',\n')}\n)`
}

async function syncSchema() {
  // Short delay to let DB connection pool initialize first
  // (200ms — just enough for the pool to be ready on cold starts)
  await new Promise(r => setTimeout(r, 200))

  try {
    const { db } = await import('@/lib/db')

    // Detect PostgreSQL vs SQLite by checking DATABASE_URL
    // (faster and quieter than querying pg_tables which logs an error on SQLite)
    const dbUrl = process.env.DATABASE_URL || ''
    const isPostgres = dbUrl.startsWith('postgresql://') || dbUrl.startsWith('postgres://')

    console.log(`[schema-sync] Starting comprehensive sync (${isPostgres ? 'PostgreSQL' : 'SQLite'})...`)

    let addedColumns = 0
    let addedTables = 0
    let skipped = 0
    let errors = 0

    // Group patches by table: Map<tableName, [[col, pgType, sqliteType]]>
    const tableColumns = new Map<string, [string, string, string][]>()
    for (const [table, column, pgType, sqliteType] of SCHEMA_PATCHES) {
      if (!tableColumns.has(table)) tableColumns.set(table, [])
      tableColumns.get(table)!.push([column, pgType, sqliteType])
    }

    if (isPostgres) {
      // ── PostgreSQL Path ──────────────────────────────────────────────
      // 1. Get existing tables in one query
      const existingTablesRaw = await db.$queryRawUnsafe(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`
      ) as Array<{ tablename: string }>
      const existingTableSet = new Set(existingTablesRaw.map(t => t.tablename))

      // 2. Get existing columns in one query
      const existingCols = await db.$queryRawUnsafe(
        `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`
      ) as Array<{ table_name: string; column_name: string }>
      const existingColSet = new Set(existingCols.map(c => `${c.table_name}.${c.column_name}`))

      console.log(`[schema-sync] Found ${existingTableSet.size} existing tables, checking ${tableColumns.size} schema tables...`)

      // 3. Create missing tables with ALL their columns
      for (const [table, columns] of tableColumns) {
        if (!existingTableSet.has(table)) {
          const sql = buildCreateTablePG(table, columns)
          try {
            await db.$executeRawUnsafe(sql)
            console.log(`[schema-sync] ✅ Created table "${table}" with ${columns.length} columns`)
            addedTables++
          } catch (err) {
            console.warn(`[schema-sync] ⚠️ Failed to create table "${table}":`, err instanceof Error ? err.message : String(err))
            errors++
          }
          continue // Table was just created with all columns — skip column patching
        }

        // 4. Add missing columns to existing tables
        for (const [col, pgType] of columns) {
          if (existingColSet.has(`${table}.${col}`)) {
            skipped++
            continue
          }
          try {
            await db.$executeRawUnsafe(
              `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "${col}" ${pgType}`
            )
            console.log(`[schema-sync] ✅ Added ${table}.${col}`)
            addedColumns++
          } catch (err) {
            console.warn(`[schema-sync] ⚠️ Failed to add ${table}.${col}:`, err instanceof Error ? err.message : String(err))
            errors++
          }
        }
      }

      // 5. Add critical indexes (non-fatal)
      const indexes = [
        `CREATE INDEX IF NOT EXISTS "FolioTransaction_journalEntryId_idx" ON "FolioTransaction"("journalEntryId")`,
        `CREATE INDEX IF NOT EXISTS "PosOrder_reservationId_idx" ON "PosOrder"("reservationId")`,
        `CREATE INDEX IF NOT EXISTS "PosOrder_folioId_idx" ON "PosOrder"("folioId")`,
        `CREATE INDEX IF NOT EXISTS "LedgerAccount_parentId_idx" ON "LedgerAccount"("parentId")`,
        `CREATE INDEX IF NOT EXISTS "HkWorkFlow_propertyId_idx" ON "HkWorkFlow"("propertyId")`,
        `CREATE INDEX IF NOT EXISTS "ActivityLog_propertyId_idx" ON "ActivityLog"("propertyId")`,
        `CREATE INDEX IF NOT EXISTS "Reservation_propertyId_idx" ON "Reservation"("propertyId")`,
        `CREATE INDEX IF NOT EXISTS "Room_propertyId_idx" ON "Room"("propertyId")`,
        `CREATE INDEX IF NOT EXISTS "Guest_propertyId_idx" ON "Guest"("propertyId")`,
        `CREATE INDEX IF NOT EXISTS "Folio_propertyId_idx" ON "Folio"("propertyId")`,
        `CREATE INDEX IF NOT EXISTS "PosCompany_propertyId_idx" ON "PosCompany"("propertyId")`,
        `CREATE INDEX IF NOT EXISTS "PosOrder_companyId_idx" ON "PosOrder"("companyId")`,
      ]
      for (const idxSQL of indexes) {
        try { await db.$executeRawUnsafe(idxSQL) } catch { /* non-fatal */ }
      }

      // 6. Add critical FK constraints (non-fatal if fails)
      const fks = [
        `ALTER TABLE "PosOrder" DROP CONSTRAINT IF EXISTS "PosOrder_reservationId_fkey"`,
        `ALTER TABLE "PosOrder" ADD CONSTRAINT "PosOrder_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
        `ALTER TABLE "PosOrder" DROP CONSTRAINT IF EXISTS "PosOrder_folioId_fkey"`,
        `ALTER TABLE "PosOrder" ADD CONSTRAINT "PosOrder_folioId_fkey" FOREIGN KEY ("folioId") REFERENCES "Folio"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
        `ALTER TABLE "PosOrder" DROP CONSTRAINT IF EXISTS "PosOrder_companyId_fkey"`,
        `ALTER TABLE "PosOrder" ADD CONSTRAINT "PosOrder_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "PosCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
        `ALTER TABLE "PosCompany" DROP CONSTRAINT IF EXISTS "PosCompany_propertyId_fkey"`,
        `ALTER TABLE "PosCompany" ADD CONSTRAINT "PosCompany_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE`,
      ]
      for (const fkSQL of fks) {
        try { await db.$executeRawUnsafe(fkSQL) } catch { /* non-fatal */ }
      }

    } else {
      // ── SQLite Path ──────────────────────────────────────────────────
      // Get list of existing tables
      const sqliteTables = await db.$queryRawUnsafe(
        `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`
      ) as Array<{ name: string }>
      const existingTableSet = new Set(sqliteTables.map(t => t.name))

      // Column cache per table
      const tableCache = new Map<string, Set<string>>()

      for (const [table, columns] of tableColumns) {
        if (!existingTableSet.has(table)) {
          // Create missing table
          const sql = buildCreateTableSQLite(table, columns)
          try {
            await db.$executeRawUnsafe(sql)
            console.log(`[schema-sync] ✅ Created table "${table}" with ${columns.length} columns`)
            addedTables++
          } catch (err) {
            console.warn(`[schema-sync] ⚠️ Failed to create table "${table}":`, err instanceof Error ? err.message : String(err))
            errors++
          }
          continue
        }

        // Add missing columns to existing table
        let colSet = tableCache.get(table)
        if (!colSet) {
          try {
            const cols = await db.$queryRawUnsafe(`PRAGMA table_info("${table}")`) as Array<{ name: string }>
            colSet = new Set(cols.map(c => c.name))
            tableCache.set(table, colSet)
          } catch {
            errors++
            continue
          }
        }

        for (const [col, , sqliteType] of columns) {
          if (colSet.has(col)) {
            skipped++
            continue
          }
          try {
            await db.$executeRawUnsafe(
              `ALTER TABLE "${table}" ADD COLUMN "${col}" ${sqliteType}`
            )
            console.log(`[schema-sync] ✅ Added ${table}.${col}`)
            addedColumns++
          } catch (err) {
            errors++
          }
        }
      }
    }

    // ── Unique-constraint healing (both providers) ─────────────────────
    // Deployments that created PosTable/PosSetting BEFORE their unique
    // constraints were added to UNIQUE_CONSTRAINTS may carry duplicate rows
    // (double-seeded floor plans / forked bill-counter settings). Dedupe
    // first (keep the lowest id per natural key), then create the unique
    // index so the race can never duplicate rows again. Non-fatal.
    const uniqueHealing: [string, string][] = [
      [
        'PosTable',
        `DELETE FROM "PosTable" WHERE "id" NOT IN (SELECT MIN("id") FROM "PosTable" GROUP BY "outletId", "number")`,
      ],
      [
        'PosTable',
        `CREATE UNIQUE INDEX IF NOT EXISTS "PosTable_outletId_number_key" ON "PosTable"("outletId", "number")`,
      ],
      [
        'PosSetting',
        `DELETE FROM "PosSetting" WHERE "id" NOT IN (SELECT MIN("id") FROM "PosSetting" GROUP BY "propertyId")`,
      ],
      [
        'PosSetting',
        `CREATE UNIQUE INDEX IF NOT EXISTS "PosSetting_propertyId_key" ON "PosSetting"("propertyId")`,
      ],
    ]
    for (const [table, sql] of uniqueHealing) {
      try {
        await db.$executeRawUnsafe(sql)
      } catch (err) {
        console.warn(
          `[schema-sync] ⚠️ Unique healing skipped for ${table}:`,
          err instanceof Error ? err.message : String(err),
        )
      }
    }

    if (addedColumns > 0 || addedTables > 0) {
      console.log(`[schema-sync] ✅ Schema patched: ${addedColumns} columns added, ${addedTables} tables created, ${skipped} already exist, ${errors} errors`)
    } else {
      console.log(`[schema-sync] ✅ Schema is up to date (${skipped} columns checked)`)
    }

    // ── Auto-Seed Safety Net ──────────────────────────────────────────
    // If the AuthUser table is empty, run the BASE seed (scripts/auto-seed.js
    // → prisma/seed.js: property, users, rooms, outlets, menu) as a detached
    // child process, then best-effort the supplemental seed via /api/seed.
    // This heals environments where the boot sequence only ran `prisma db
    // push` (schema but zero rows) — e.g. a sandbox state-restore that drops
    // the gitignored SQLite file. Fire-and-forget: the app serves meanwhile
    // and works once the seed lands.
    try {
      const userCount = await db.authUser.count()
      if (userCount === 0) {
        console.log('[schema-sync] ⚠️ Database is empty — spawning base seed (scripts/auto-seed.js)')
        setTimeout(async () => {
          try {
            const { spawn } = await import('child_process')
            const fs = await import('fs')
            const logFd = fs.openSync('/tmp/auto-seed.log', 'a')
            const child = spawn('node', ['scripts/auto-seed.js'], {
              cwd: process.cwd(),
              detached: true,
              stdio: ['ignore', logFd, logFd],
              env: { ...process.env },
            })
            child.unref()
            // supplemental demo data (rooms occupied, HK workflows, ledger,
            // payroll…) — only when the deployment sets the internal secret;
            // skipped silently in dev sandboxes where JWT_SECRET is unset.
            child.on?.('exit', () => {
              const seedUrl = `http://localhost:${process.env.PORT || '3000'}/api/seed?seed=true`
              fetch(seedUrl, {
                method: 'POST',
                headers: { 'x-internal-secret': process.env.JWT_SECRET || '' },
                signal: AbortSignal.timeout(120_000),
              })
                .then(res => {
                  if (res.ok) console.log('[schema-sync] ✅ Supplemental seed completed')
                })
                .catch(() => { /* best-effort only */ })
            })
          } catch (spawnErr) {
            console.warn('[schema-sync] ⚠️ Base seed spawn failed:', spawnErr instanceof Error ? spawnErr.message : String(spawnErr))
          }
        }, 2000)
      } else {
        console.log(`[schema-sync] ✅ Database has ${userCount} users — seed not needed`)
      }
    } catch (countErr) {
      console.warn('[schema-sync] ⚠️ Could not check user count:', countErr instanceof Error ? countErr.message : String(countErr))
    }

    // Mark sync as complete
    globalForSync.__schemaSyncDone = true
    _schemaSyncResolve()
  } catch (err) {
    console.warn('[schema-sync] ⚠️ Schema sync failed (non-fatal):', err instanceof Error ? err.message : String(err))
    // Still resolve so requests don't hang forever — the app may still work
    // if prisma db push already ran in the start command.
    globalForSync.__schemaSyncDone = true
    _schemaSyncResolve()
  }
}
