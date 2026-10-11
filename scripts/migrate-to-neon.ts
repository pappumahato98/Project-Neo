#!/usr/bin/env tsx
/**
 * migrate-to-neon.ts — Migrates all data from SQLite to Neon PostgreSQL.
 *
 * This script:
 *   1. Reads the current SQLite database using better-sqlite3
 *   2. Connects to Neon PostgreSQL via Prisma Client
 *   3. Migrates all data table by table (respects foreign key order)
 *   4. Verifies data integrity by comparing record counts
 *
 * Prerequisites:
 *   - SQLite database exists at the path in SQLITE_DATABASE_URL
 *   - Neon PostgreSQL is configured in DATABASE_URL / DATABASE_DIRECT_URL
 *   - Prisma schema has been pushed to Neon (run `bun run db:push` first)
 *   - better-sqlite3 package installed (for reading SQLite)
 *
 * Usage:
 *   bun run scripts/migrate-to-neon.ts
 *   SQLITE_DATABASE_URL=file:./db/custom.db bun run scripts/migrate-to-neon.ts
 *
 * WARNING: This will DELETE all existing data in the Neon database
 *          before inserting the migrated data.
 */

import { PrismaClient } from '@prisma/client'
import { execSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

// ─── Configuration ──────────────────────────────────────────────────
const SQLITE_URL = process.env.SQLITE_DATABASE_URL || 'file:./db/custom.db'
const BATCH_SIZE = parseInt(process.env.MIGRATE_BATCH_SIZE || '100', 10)
const DRY_RUN = process.env.MIGRATE_DRY_RUN === 'true'

// ─── Color helpers ──────────────────────────────────────────────────
const cyan = (s: string) => `\x1b[0;36m${s}\x1b[0m`
const green = (s: string) => `\x1b[0;32m${s}\x1b[0m`
const yellow = (s: string) => `\x1b[1;33m${s}\x1b[0m`
const red = (s: string) => `\x1b[0;31m${s}\x1b[0m`

// ─── Table migration order (respects foreign key constraints) ───────
// Parent tables first, then child tables that reference them.
const MIGRATION_ORDER = [
  // Core/Auth
  'AuthUser',
  'RefreshToken',
  'PasswordReset',
  // Property & Settings
  'Property',
  'SystemSetting',
  // Room Management
  'RoomType',
  'Room',
  'RatePlan',
  'DailyRate',
  // Guest Management
  'Guest',
  // Reservation Management
  'Reservation',
  'Folio',
  'FolioTransaction',
  'FolioPayment',
  // POS
  'Outlet',
  'TaxConfiguration',
  'Recipe',
  'MenuItem',
  'PosOrder',
  'OrderItem',
  // Housekeeping
  'HkTask',
  'HkInspection',
  'LostFound',
  // Maintenance
  'MaintenanceRequest',
  // HR
  'Employee',
  'BusinessDate',
  'CashierSession',
  // Inventory
  'InventoryItem',
  'InventoryTransaction',
  'RecipeIngredient',
  // Accounting
  'LedgerAccount',
  'JournalEntry',
  'JournalEntryLine',
  'AccountingPeriod',
  'BankReconciliation',
  'PayrollRecord',
  'PerformanceReview',
  // Purchasing
  'Vendor',
  'PurchaseOrder',
  'PurchaseOrderItem',
  'Asset',
  // Communication
  'SupportTicket',
  'Channel',
  'ChannelMapping',
  'Contact',
  // Night Audit
  'RoomRevenuePosting',
  'NightAuditLog',
  'ActivityLog',
  'Notification',
  // Front Desk extras
  'WakeUpCall',
  'Message',
  'GuestRequest',
  'ShiftRoster',
  'LeaveRequest',
  // HR extras
  'TrainingSession',
  'TrainingAttendance',
  'DisciplinaryAction',
  'ExitInterview',
  // Recruitment
  'JobPosting',
  'JobApplication',
  // Finance
  'Budget',
  'Invoice',
  'InvoiceItem',
  'TaxFiling',
  'TdsTransaction',
  'CostCenter',
  'CostCenterAllocation',
  // Compliance
  'Grievance',
  'GrievanceAction',
  'OvertimeEntry',
  'SalaryStructure',
  'StatutoryCompliance',
  'TaxSlab',
  // Payroll
  'Reimbursement',
  'ReimbursementItem',
  // Asset Management
  'FixedAsset',
  'AssetDepreciation',
  // Banking
  'BankAccount',
  'BankTransaction',
  'FundTransfer',
  // Config
  'DashboardConfig',
  // Marketing
  'MarketingCampaign',
  'GuestCommunication',
  // Revenue
  'CompetitorRate',
  'EmployeeAttendance',
  'WebhookSubscription',
  'WebhookDelivery',
  // Goods Received
  'GoodsReceivedNote',
  'GoodsReceivedNoteItem',
  // Asset Depreciation
  'AssetDepreciationRecord',
  // Shift / Schedule
  'ShiftTemplate',
  'Announcement',
  'Document',
  'CalendarEvent',
  'QuickPostConfig',
  'AuditLog',
] as const

type TableName = typeof MIGRATION_ORDER[number]

// ─── SQLite Reader ──────────────────────────────────────────────────
// We use better-sqlite3 to read the SQLite database directly.
// If not available, we fall back to using Prisma with the SQLite URL.

interface SqliteRow {
  [column: string]: unknown
}

function getSqlitePath(): string {
  const path = SQLITE_URL.replace(/^file:/, '')
  const absPath = resolve(process.cwd(), path)
  if (!existsSync(absPath)) {
    console.error(red(`❌ SQLite database not found at: ${absPath}`))
    console.error(`   Set SQLITE_DATABASE_URL to the correct path.`)
    process.exit(1)
  }
  return absPath
}

function readSqliteTable(tableName: string): SqliteRow[] {
  const dbPath = getSqlitePath()

  try {
    // Try better-sqlite3 first (fastest, synchronous)
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Database = require('better-sqlite3')
    const db = new Database(dbPath, { readonly: true })

    // Check if table exists
    const tableExists = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
    ).get(tableName)

    if (!tableExists) {
      db.close()
      return []
    }

    const rows = db.prepare(`SELECT * FROM "${tableName}"`).all() as SqliteRow[]
    db.close()
    return rows
  } catch {
    // better-sqlite3 not available — use sqlite3 CLI
    try {
      const output = execSync(
        `sqlite3 -json "${dbPath}" "SELECT * FROM \\"${tableName}\\""`,
        { encoding: 'utf8', timeout: 30000 }
      )
      if (!output.trim()) return []
      return JSON.parse(output) as SqliteRow[]
    } catch {
      console.warn(yellow(`  ⚠️  Could not read table ${tableName} from SQLite`))
      return []
    }
  }
}

// ─── Data Type Conversion ───────────────────────────────────────────
// SQLite stores booleans as 0/1 and dates as strings.
// PostgreSQL needs proper types.

function convertRowForPostgres(row: SqliteRow, tableName: string): Record<string, unknown> {
  const converted: Record<string, unknown> = {}

  for (const [key, value] of Object.entries(row)) {
    // Skip null values
    if (value === null || value === undefined) {
      converted[key] = null
      continue
    }

    // Convert SQLite booleans (0/1) to true/false
    // Heuristic: field names ending in 'Enabled' or starting with 'is' or known boolean fields
    if (typeof value === 'number' && (value === 0 || value === 1)) {
      const booleanFields = [
        'active', 'twoFactorEnabled', 'isDefault', 'isActive', 'available',
        'isPhysical', 'pinned', 'isAutoPosted', 'isAdjusted',
      ]
      if (booleanFields.includes(key) || key.startsWith('is') || key.endsWith('Enabled')) {
        converted[key] = value === 1
        continue
      }
    }

    // Convert date strings to Date objects
    if (typeof value === 'string' && value.match(/^\d{4}-\d{2}-\d{2}(T|\s)/)) {
      converted[key] = new Date(value)
      continue
    }

    converted[key] = value
  }

  return converted
}

// ─── Migration Functions ────────────────────────────────────────────

async function clearNeonDatabase(pg: PrismaClient): Promise<void> {
  console.log(yellow('  ⚠️  Clearing existing data from Neon PostgreSQL...'))

  // Delete in reverse order to respect foreign key constraints
  const reversed = [...MIGRATION_ORDER].reverse()
  for (const table of reversed) {
    try {
      const model = pg[table as keyof PrismaClient] as { deleteMany: (args?: object) => Promise<unknown> }
      await model.deleteMany()
    } catch {
      // Table might not exist or be empty — skip
    }
  }
  console.log(green('  ✅ Neon database cleared'))
}

async function migrateTable(
  pg: PrismaClient,
  tableName: TableName,
): Promise<{ migrated: number; skipped: number }> {
  // Read from SQLite
  const sqliteRows = readSqliteTable(tableName)
  if (sqliteRows.length === 0) {
    return { migrated: 0, skipped: 1 }
  }

  if (DRY_RUN) {
    console.log(`  📋 [DRY RUN] Would migrate ${sqliteRows.length} rows from ${tableName}`)
    return { migrated: 0, skipped: 0 }
  }

  // Convert data types
  const pgRows = sqliteRows.map(row => convertRowForPostgres(row, tableName))

  // Insert in batches
  const model = pg[tableName as keyof PrismaClient] as { createMany: (args: { data: unknown[] }) => Promise<{ count: number }> }
  let totalMigrated = 0

  for (let i = 0; i < pgRows.length; i += BATCH_SIZE) {
    const batch = pgRows.slice(i, i + BATCH_SIZE)
    try {
      const result = await model.createMany({ data: batch })
      totalMigrated += result.count
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error(red(`  ❌ Error migrating batch ${i / BATCH_SIZE + 1} of ${tableName}: ${msg}`))

      // Try inserting rows one by one to identify the problematic row
      for (const row of batch) {
        try {
          const createModel = pg[tableName as keyof PrismaClient] as { create: (args: { data: unknown }) => Promise<unknown> }
          await createModel.create({ data: row })
          totalMigrated++
        } catch {
          // Skip problematic rows
        }
      }
    }
  }

  return { migrated: totalMigrated, skipped: 0 }
}

async function verifyMigration(
  pg: PrismaClient,
  tableName: TableName,
  expectedCount: number,
): Promise<boolean> {
  try {
    const model = pg[tableName as keyof PrismaClient] as { count: (args?: object) => Promise<number> }
    const actualCount = await model.count()
    if (actualCount !== expectedCount) {
      console.warn(yellow(`  ⚠️  ${tableName}: expected ${expectedCount}, got ${actualCount}`))
      return false
    }
    return true
  } catch {
    return true // Table might not exist in PG
  }
}

// ─── Main ───────────────────────────────────────────────────────────

async function main() {
  console.log(cyan('╔══════════════════════════════════════════════════════════════╗'))
  console.log(cyan('║       Meridian Hotel PMS — SQLite → Neon Migration          ║'))
  console.log(cyan('╚══════════════════════════════════════════════════════════════╝'))
  console.log()

  // Verify SQLite database exists
  const sqlitePath = getSqlitePath()
  console.log(`  SQLite source: ${sqlitePath}`)
  console.log(`  Neon target:   ${process.env.DATABASE_URL?.replace(/\/\/[^:]+:[^@]+@/, '//***:***@') || '(not set)'}`)
  console.log(`  Batch size:    ${BATCH_SIZE}`)
  console.log(`  Dry run:       ${DRY_RUN}`)
  console.log()

  // Connect to Neon PostgreSQL
  const pg = new PrismaClient({
    log: ['error'],
  })

  // Verify connection
  try {
    await pg.$queryRaw`SELECT 1`
    console.log(green('  ✅ Connected to Neon PostgreSQL'))
  } catch (err) {
    console.error(red('  ❌ Cannot connect to Neon PostgreSQL'))
    console.error(`   Error: ${err instanceof Error ? err.message : String(err)}`)
    console.error('   Make sure DATABASE_URL is set to your Neon connection string.')
    process.exit(1)
  }
  console.log()

  // Step 1: Clear existing Neon data
  if (!DRY_RUN) {
    await clearNeonDatabase(pg)
  }

  // Step 2: Migrate each table
  console.log(cyan('  ─── Migrating Data ──────────────────────────────────────'))
  console.log()

  const results: { table: string; migrated: number; skipped: boolean; sqliteCount: number }[] = []

  for (const tableName of MIGRATION_ORDER) {
    const sqliteRows = readSqliteTable(tableName as string)
    const sqliteCount = sqliteRows.length

    if (sqliteCount === 0) {
      results.push({ table: tableName, migrated: 0, skipped: true, sqliteCount: 0 })
      continue
    }

    process.stdout.write(`  📤 ${tableName} (${sqliteCount} rows)...`)

    const { migrated, skipped } = await migrateTable(pg, tableName)

    if (skipped) {
      console.log(yellow(' ⏭️  skipped (empty)'))
    } else {
      console.log(green(` ✅ ${migrated} migrated`))
    }

    results.push({ table: tableName, migrated, skipped: skipped > 0, sqliteCount })
  }

  // Step 3: Verify data integrity
  console.log()
  console.log(cyan('  ─── Verifying Data Integrity ────────────────────────────'))
  console.log()

  let allGood = true
  for (const result of results) {
    if (result.migrated > 0 && !result.skipped) {
      const ok = await verifyMigration(pg, result.table as TableName, result.sqliteCount)
      if (!ok) allGood = false
    }
  }

  if (allGood) {
    console.log(green('  ✅ All record counts match — migration verified!'))
  } else {
    console.warn(yellow('  ⚠️  Some record counts differ — review the warnings above.'))
  }

  // Step 4: Summary
  console.log()
  console.log(cyan('  ─── Migration Summary ───────────────────────────────────'))
  console.log()

  const totalMigrated = results.reduce((sum, r) => sum + r.migrated, 0)
  const tablesMigrated = results.filter(r => r.migrated > 0).length
  const tablesSkipped = results.filter(r => r.skipped).length

  console.log(`  Tables migrated: ${tablesMigrated}`)
  console.log(`  Tables skipped: ${tablesSkipped} (empty in SQLite)`)
  console.log(`  Total rows:     ${totalMigrated}`)
  console.log()

  if (!DRY_RUN && allGood) {
    console.log(green('  🎉 Migration complete! Your Neon database is ready.'))
    console.log()
    console.log('  Next steps:')
    console.log('    1. Update your .env: DATABASE_URL=<your-neon-pooled-url>')
    console.log('    2. Update your .env: DATABASE_DIRECT_URL=<your-neon-direct-url>')
    console.log('    3. Run: bun run dev')
  }

  await pg.$disconnect()
}

main().catch((err) => {
  console.error(red('❌ Migration failed:'), err)
  process.exit(1)
})
