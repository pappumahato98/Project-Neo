/**
 * schema-heal.ts — Reusable, on-demand schema self-healing.
 *
 * WHY THIS EXISTS:
 *   The project deploys to Render (free tier) with Supabase PostgreSQL.
 *   The startup sync in src/instrumentation.ts heals missing tables/columns
 *   on boot — but it runs ONCE, and on a free-tier cold wake the database
 *   may not accept connections in the first moments after the process
 *   starts. When that happened, the sync aborted, marked itself done, and
 *   every subsequent Guest/Event query failed with PostgreSQL 42703
 *   ("column Guest.title does not exist") until the next restart.
 *
 *   This module extracts the healing core so it can ALSO run on demand:
 *   `healAndRetry(fn, tables)` wraps a query — on a missing-schema error
 *   (42703 / 42P01 / P2021 / P2022) it re-runs the column/table sync for
 *   the affected tables and retries the query once. Idempotent SQL
 *   (IF NOT EXISTS) makes this safe to run any number of times.
 *
 * FIVE-LAYER DEFENSE (L3 — Human Approval Gate, applied to tooling):
 *   healing is WRITE-shaped SQL. On a production-classified instance where
 *   the db-guard denies writes, every healing attempt would be rejected —
 *   so this module DEFERS instead of hammering the guard: healSchema returns
 *   `{ deferred: true }` after read-only pre-checks, stages the exact SQL
 *   as a prepared artifact for the operator path
 *   (backups/prepared-sql/pending-schema-heal.sql), and healAndRetry
 *   re-throws the original error rather than attempting a doomed heal.
 *   A boot ritual that is denied every single time is denial NOISE — and
 *   denials are meant to be signal (docs/FIVE_LAYER_DEFENSE.md §6).
 *
 * USAGE:
 *   import { healAndRetry } from '@/lib/schema-heal'
 *   const guests = await healAndRetry(() => db.guest.findMany({...}), ['Guest'])
 *
 * DATA SOURCE:
 *   src/lib/schema-patches.json — auto-generated from prisma/schema.prisma.
 *   Regenerate with `bun run db:schema-patches` after every schema change.
 */

import fs from 'node:fs'
import path from 'node:path'
import type { PrismaClient } from '@prisma/client'
import { prodWritesDenied } from '@/lib/security/db-guard'
import SCHEMA_PATCHES_RAW from '@/lib/schema-patches.json'

const SCHEMA_PATCHES = SCHEMA_PATCHES_RAW as [string, string, string, string][]

// ─── Unique constraints from Prisma schema (table → [[name, columns]]) ──
// Used by the CREATE TABLE builder so self-healed tables match the schema.
export const UNIQUE_CONSTRAINTS: Record<string, [string, string[]][]> = {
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
  // Purchase bills (direct vendor purchase without PO) — bill number unique per property
  PurchaseBill: [['PurchaseBill_billNumber_propertyId_key', ['billNumber', 'propertyId']]],
  DepreciationEntry: [['DepreciationEntry_assetId_period_key', ['assetId', 'period']]],
  StaffPerformance: [['StaffPerformance_employeeId_period_key', ['employeeId', 'period']]],
  FeatureFlag: [['FeatureFlag_key_propertyId_key', ['key', 'propertyId']]],
  // Secret Management vault — slug is unique per environment+tenant
  // (propertyId NULL = platform-global; SQLite treats NULLs as distinct in
  // unique indexes, matching Postgres behavior for partial uniqueness).
  ManagedSecret: [['ManagedSecret_slug_environment_propertyId_key', ['slug', 'environment', 'propertyId']]],
  ManagedSecretVersion: [['ManagedSecretVersion_secretId_version_key', ['secretId', 'version']]],
  EncryptionKey: [['EncryptionKey_keyVersion_key', ['keyVersion']]],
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
  // CRM Guest/Company Profile categories — the '+' quick-create flow in the
  // profile form races the same way bill-to companies used to.
  GuestCategory: [['GuestCategory_propertyId_name_key', ['propertyId', 'name']]],
}

// ─── Unique-constraint healing (canonical list) ───────────────────────
// Deployments that created these tables BEFORE their unique constraints
// were added to UNIQUE_CONSTRAINTS may carry duplicate rows (double-seeded
// floor plans / forked bill-counter settings). Dedupe first (keep the
// lowest id per natural key), then create the unique index so the race can
// never duplicate rows again. Shared by the boot path (instrumentation),
// the admin repair path (db-fix) and the prepared-SQL operator artifact —
// one list, three consumers, no drift between them.
export interface UniqueHealingSpec {
  table: string
  indexName: string
  columns: string[]
  dedupeSql: string
  indexSql: string
}

export const UNIQUE_HEALING: UniqueHealingSpec[] = [
  {
    table: 'PosTable',
    indexName: 'PosTable_outletId_number_key',
    columns: ['outletId', 'number'],
    dedupeSql: `DELETE FROM "PosTable" WHERE "id" NOT IN (SELECT MIN("id") FROM "PosTable" GROUP BY "outletId", "number")`,
    indexSql: `CREATE UNIQUE INDEX IF NOT EXISTS "PosTable_outletId_number_key" ON "PosTable"("outletId", "number")`,
  },
  {
    table: 'PosSetting',
    indexName: 'PosSetting_propertyId_key',
    columns: ['propertyId'],
    dedupeSql: `DELETE FROM "PosSetting" WHERE "id" NOT IN (SELECT MIN("id") FROM "PosSetting" GROUP BY "propertyId")`,
    indexSql: `CREATE UNIQUE INDEX IF NOT EXISTS "PosSetting_propertyId_key" ON "PosSetting"("propertyId")`,
  },
]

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

export interface HealResult {
  tablesCreated: number
  columnsAdded: number
  skipped: number
  errors: number
  /** L3 operator path: true when the instance is production-classified and
   *  writes are denied by the db-guard — nothing was attempted; the
   *  prepared-SQL artifact carries what a human must apply instead. */
  deferred?: boolean
  /** Summary of the staged artifact (deferred path only). */
  prepared?: PreparedHealSummary
}

/** What the prepared-SQL artifact contains (deferred path only). */
export interface PreparedHealSummary {
  path: string
  missingTables: string[]
  missingColumnCount: number
  /** Index names that need creating (empty = none pending). */
  uniquePending: string[]
  /** Rows the dedupe pass would remove (-1 = pre-check unavailable). */
  duplicateRows: number
  precheckComplete: boolean
}

/** Group SCHEMA_PATCHES rows into table → [[column, pgType, sqliteType]] */
function groupSchemaPatches(tables?: string[]): Map<string, [string, string, string][]> {
  const tableColumns = new Map<string, [string, string, string][]>()
  for (const [table, column, pgType, sqliteType] of SCHEMA_PATCHES) {
    if (tables && !tables.includes(table)) continue
    if (!tableColumns.has(table)) tableColumns.set(table, [])
    tableColumns.get(table)!.push([column, pgType, sqliteType])
  }
  return tableColumns
}

// ─── Schema audit (read-only) ────────────────────────────────────────────

export interface SchemaAudit {
  provider: 'postgresql' | 'sqlite'
  expectedTables: number
  existingTables: number
  missingTables: string[]
  missingColumns: Array<{ table: string; columns: string[] }>
  /** _prisma_migrations health (postgresql only; null when the table
   *  does not exist — e.g. a database that was never migrate-managed). */
  migrationState: { applied: number; failed: number } | null
  ok: boolean
}

/** Does _prisma_migrations exist? (db-push-provisioned databases have none) */
async function migrationTableExists(db: PrismaClient, isPostgres: boolean): Promise<boolean> {
  const rows = isPostgres
    ? await db.$queryRawUnsafe(
        `SELECT 1 AS ok FROM pg_tables WHERE schemaname = 'public' AND tablename = '_prisma_migrations'`
      ) as Array<{ ok: number }>
    : await db.$queryRawUnsafe(
        `SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = '_prisma_migrations'`
      ) as Array<{ ok: number }>
  return Array.isArray(rows) && rows.length > 0
}

/**
 * Read-only counterpart of healSchema: reports which tables/columns the
 * database is missing relative to the Prisma schema (via schema-patches.json)
 * and whether _prisma_migrations carries failed rows. Powers the
 * Admin → System Health → Database Schema card and /api/admin/db-fix.
 */
export async function auditSchema(db: PrismaClient): Promise<SchemaAudit> {
  const dbUrl = process.env.DATABASE_URL || ''
  const isPostgres = dbUrl.startsWith('postgresql://') || dbUrl.startsWith('postgres://')
  const tableColumns = groupSchemaPatches()

  const missingTables: string[] = []
  const missingColumns: Array<{ table: string; columns: string[] }> = []
  let existingTables = 0
  let migrationState: SchemaAudit['migrationState'] = null

  if (isPostgres) {
    const existingTablesRaw = await db.$queryRawUnsafe(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`
    ) as Array<{ tablename: string }>
    const existingTableSet = new Set(existingTablesRaw.map(t => t.tablename))

    const existingCols = await db.$queryRawUnsafe(
      `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`
    ) as Array<{ table_name: string; column_name: string }>
    const existingColSet = new Set(existingCols.map(c => `${c.table_name}.${c.column_name}`))

    for (const [table, columns] of tableColumns) {
      if (!existingTableSet.has(table)) {
        missingTables.push(table)
        continue
      }
      existingTables++
      const missing = columns.map(([col]) => col).filter(col => !existingColSet.has(`${table}.${col}`))
      if (missing.length > 0) missingColumns.push({ table, columns: missing })
    }

    try {
      if (!(await migrationTableExists(db, true))) {
        migrationState = null // database was never migrate-managed
      } else {
        const rows = await db.$queryRawUnsafe(
          `SELECT finished_at FROM "_prisma_migrations"`
        ) as Array<{ finished_at: Date | string | null }>
        migrationState = {
          applied: rows.filter(r => r.finished_at != null).length,
          failed: rows.filter(r => r.finished_at == null).length,
        }
      }
    } catch {
      migrationState = null
    }
  } else {
    const sqliteTables = await db.$queryRawUnsafe(
      `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`
    ) as Array<{ name: string }>
    const existingTableSet = new Set(sqliteTables.map(t => t.name))

    for (const [table, columns] of tableColumns) {
      if (!existingTableSet.has(table)) {
        missingTables.push(table)
        continue
      }
      existingTables++
      const cols = await db.$queryRawUnsafe(
        `PRAGMA table_info("${table}")`
      ) as Array<{ name: string }>
      const colSet = new Set(cols.map(c => c.name))
      const missing = columns.map(([col]) => col).filter(col => !colSet.has(col))
      if (missing.length > 0) missingColumns.push({ table, columns: missing })
    }
  }

  return {
    provider: isPostgres ? 'postgresql' : 'sqlite',
    expectedTables: tableColumns.size,
    existingTables,
    missingTables,
    missingColumns,
    migrationState,
    ok: missingTables.length === 0 && missingColumns.length === 0,
  }
}

// ─── Prepared healing — the L3 operator path ───────────────────────────

/** Read-only: is the unique index already enforcing these columns?
 *  PostgreSQL: pg_indexes by name (constraint-backed indexes carry the
 *  constraint's exact name). SQLite: PRAGMA index_list + index_info — inline
 *  UNIQUE constraints become sqlite_autoindex_* under a different name, so
 *  match on the ordered column set instead. Unreadable → treat as missing
 *  (fail toward preparing the SQL, never toward silently skipping). */
export async function uniqueIndexMissing(
  db: PrismaClient,
  isPostgres: boolean,
  table: string,
  indexName: string,
  columns: string[],
): Promise<boolean> {
  try {
    if (isPostgres) {
      const rows = await db.$queryRawUnsafe(
        `SELECT "indexname" FROM pg_indexes WHERE schemaname = 'public' AND tablename = '${table}'`
      ) as Array<{ indexname: string }>
      return !rows.some(r => r.indexname === indexName)
    }
    const indexes = await db.$queryRawUnsafe(`PRAGMA index_list("${table}")`) as Array<{
      name: string
      unique: number | boolean
    }>
    for (const idx of indexes) {
      if (Number(idx.unique) !== 1) continue
      const cols = await db.$queryRawUnsafe(`PRAGMA index_info("${idx.name}")`) as Array<{ name: string }>
      const names = cols.map(c => c.name)
      if (names.length === columns.length && columns.every((c, k) => names[k] === c)) return false
    }
    return true
  } catch {
    return true
  }
}

/** Read-only: how many rows would the dedupe DELETE remove? (0 = clean,
 *  -1 = pre-check unavailable). CAST keeps COUNT() an INTEGER on both
 *  providers (Postgres bigint would arrive as a string). */
export async function countDuplicateRows(
  db: PrismaClient,
  table: string,
  columns: string[],
): Promise<number> {
  try {
    const groupBy = columns.map(c => `"${c}"`).join(', ')
    const rows = await db.$queryRawUnsafe(
      `SELECT CAST(COUNT(*) AS INTEGER) AS n FROM "${table}" ` +
        `WHERE "id" NOT IN (SELECT MIN("id") FROM "${table}" GROUP BY ${groupBy})`
    ) as Array<{ n: number | string }>
    return Number(rows[0]?.n ?? 0)
  } catch {
    return -1
  }
}

/**
 * Stage the prepared-SQL artifact for the operator path (Layer 3):
 * everything the schema sync WOULD have applied, written to
 * backups/prepared-sql/pending-schema-heal.sql for a human to review and
 * run during an approved deployment window — never executed by the app.
 *
 * Read-only throughout: the audit finds missing tables/columns, the unique
 * pre-checks find missing indexes and duplicate rows. When nothing is
 * pending the (stale) artifact is REMOVED, so the file's presence always
 * means "work a human still owes this database".
 */
export async function writePreparedHealSql(db: PrismaClient): Promise<PreparedHealSummary> {
  const dbUrl = process.env.DATABASE_URL || ''
  const isPostgres = dbUrl.startsWith('postgresql://') || dbUrl.startsWith('postgres://')
  const generatedAt = new Date().toISOString()

  // 1. Which tables/columns are missing? (read-only audit)
  let audit: SchemaAudit | null = null
  try {
    audit = await auditSchema(db)
  } catch {
    audit = null
  }

  // 2. Which unique indexes are missing, and how many rows must be deduped?
  const uniquePending: Array<{ spec: UniqueHealingSpec; duplicates: number }> = []
  for (const spec of UNIQUE_HEALING) {
    if (await uniqueIndexMissing(db, isPostgres, spec.table, spec.indexName, spec.columns)) {
      uniquePending.push({
        spec,
        duplicates: await countDuplicateRows(db, spec.table, spec.columns),
      })
    }
  }

  const dir = path.join(process.cwd(), 'backups', 'prepared-sql')
  const filePath = path.join(dir, 'pending-schema-heal.sql')
  const missingColumnCount = (audit?.missingColumns ?? []).reduce((n, t) => n + t.columns.length, 0)
  const missingTables = audit?.missingTables ?? []
  const precheckComplete = audit !== null

  // Nothing pending → remove a stale artifact so its presence == work owed.
  if (precheckComplete && missingTables.length === 0 && missingColumnCount === 0 && uniquePending.length === 0) {
    try { fs.rmSync(filePath, { force: true }) } catch { /* best-effort */ }
    return { path: filePath, missingTables, missingColumnCount, uniquePending: [], duplicateRows: 0, precheckComplete }
  }

  // 3. Build the artifact — the exact statements the sync would have run.
  const lines: string[] = []
  lines.push('-- ══════════════════════════════════════════════════════════════════')
  lines.push('-- PREPARED SCHEMA HEALING — PRODUCTION — PREPARED, NOT EXECUTED')
  lines.push('-- ══════════════════════════════════════════════════════════════════')
  lines.push(`-- Generated : ${generatedAt}`)
  lines.push(`-- Provider  : ${isPostgres ? 'PostgreSQL' : 'SQLite'}`)
  lines.push('-- Reason    : this instance classifies its database as PRODUCTION, and the')
  lines.push('--             db-guard denies every write (Five-Layer Defense L1/L4).')
  lines.push('--             Layer 3 requires destructive schema work to be human-approved,')
  lines.push('--             so nothing below has run. THIS FILE IS THE APPROVAL REQUEST.')
  lines.push('--')
  lines.push('-- TO APPLY (operator — pick one):')
  lines.push('--   a) Boot the app once with ALLOW_PROD_WRITES=1 during an approved')
  lines.push('--      deployment window: the startup sync applies exactly this plan and')
  lines.push('--      every write is counted; remove the flag afterwards.')
  lines.push('--   b) Or apply this file with the owner role, e.g.')
  lines.push('--        psql "$DATABASE_URL" -f backups/prepared-sql/pending-schema-heal.sql')
  lines.push('--')
  lines.push('-- STEP 0 (L5 — MANDATORY pre-action snapshot; the dedupe DELETE is')
  lines.push('--         not reversible without one):')
  lines.push('--   pg_dump "$DATABASE_URL" > backups/pre-heal-$(date +%Y%m%d-%H%M%S).sql')
  lines.push('--   (or, from the repo root: bun run db:snapshot — records sha256 + row counts)')
  lines.push('--')
  if (!precheckComplete) {
    lines.push('-- ⚠️ The read-only audit could not complete (cold wake?). Unique-healing')
    lines.push('--    statements are included unconditionally below — CREATE INDEX IF NOT')
    lines.push('--    EXISTS and the GROUP BY dedupe make them safe either way.')
    lines.push('--')
  }
  lines.push(`-- PENDING: ${missingTables.length} table(s), ${missingColumnCount} column(s), ` +
    `${uniquePending.length} unique index(es)` +
    (uniquePending.some(u => u.duplicates > 0)
      ? `, ${uniquePending.reduce((n, u) => n + Math.max(u.duplicates, 0), 0)} duplicate row(s) to dedupe`
      : ''))

  if (missingTables.length > 0 || missingColumnCount > 0) {
    lines.push('')
    lines.push('-- ── 1. Missing tables / columns (idempotent) ─────────────────────────')
    const allPatches = groupSchemaPatches()
    for (const table of missingTables) {
      const columns = allPatches.get(table) ?? []
      lines.push(`-- create missing table "${table}" (${columns.length} columns)`)
      lines.push((isPostgres ? buildCreateTablePG(table, columns) : buildCreateTableSQLite(table, columns)) + ';')
    }
    for (const { table, columns: cols } of audit?.missingColumns ?? []) {
      for (const col of cols) {
        const spec = (allPatches.get(table) ?? []).find(([c]) => c === col)
        const type = spec ? (isPostgres ? spec[1] : spec[2]) : 'TEXT'
        lines.push(isPostgres
          ? `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "${col}" ${type};`
          : `ALTER TABLE "${table}" ADD COLUMN "${col}" ${type};`)
      }
    }
  }

  if (uniquePending.length > 0) {
    lines.push('')
    lines.push('-- ── 2. Unique-constraint healing (dedupe, then index) ────────────────')
    lines.push('--    Keeps the lowest id per natural key; see STEP 0 above for the snapshot.')
    lines.push('BEGIN;')
    for (const { spec, duplicates } of uniquePending) {
      lines.push(`-- ${spec.indexName}: ${duplicates < 0 ? 'duplicate count unknown (pre-check unavailable)' : `${duplicates} duplicate row(s) to remove`}`)
      lines.push(`${spec.dedupeSql};`)
      lines.push(`${spec.indexSql};`)
    }
    lines.push('COMMIT;')
  }

  lines.push('')
  lines.push('-- ── 3. Verify after applying (read-only) ────────────────────────────')
  for (const { spec, duplicates } of uniquePending) {
    const groupBy = spec.columns.map(c => `"${c}"`).join(', ')
    lines.push(`-- expect 0 remaining duplicates:`)
    lines.push(`SELECT CAST(COUNT(*) AS INTEGER) AS ${spec.indexName}_dups FROM "${spec.table}" ` +
      `WHERE "id" NOT IN (SELECT MIN("id") FROM "${spec.table}" GROUP BY ${groupBy});`)
  }
  if (isPostgres && uniquePending.length > 0) {
    lines.push(`-- expect both indexes listed:`)
    lines.push(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('PosTable', 'PosSetting');`)
  }
  lines.push('')
  lines.push('-- After applying, the next boot re-checks (read-only), finds no drift and stays silent.')
  lines.push('-- No bookkeeping needed: this file is a request, not a migration record.')

  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(filePath, lines.join('\n') + '\n', 'utf8')

  return {
    path: filePath,
    missingTables,
    missingColumnCount,
    uniquePending: uniquePending.map(u => u.spec.indexName),
    duplicateRows: uniquePending.reduce((n, u) => n + Math.max(u.duplicates, 0), 0),
    precheckComplete,
  }
}

/**
 * Clear poisoned Prisma migration bookkeeping (postgresql only):
 *   - rows of migrations that failed mid-apply (finished_at IS NULL) —
 *     these block every future `prisma migrate deploy` with
 *     "found failed migration"
 *   - rows of the idempotent baseline, whose checksum goes stale whenever
 *     the baseline is regenerated — re-applying is a no-op by design, so
 *     dropping the row lets deploy re-record it with the fresh checksum
 */
export async function cleanMigrationBookkeeping(db: PrismaClient, baselineName: string): Promise<number> {
  try {
    // L3: on a production-classified instance the DELETE would be denied by
    // the guard — do not attempt it (the operator path owns prod-side DML).
    if (prodWritesDenied()) return 0
    const dbUrl = process.env.DATABASE_URL || ''
    const isPostgres = dbUrl.startsWith('postgresql://') || dbUrl.startsWith('postgres://')
    // db-push-provisioned databases have no _prisma_migrations at all —
    // probing first keeps the Prisma engine from logging a raw
    // "no such table" failure for what is an expected state.
    if (!(await migrationTableExists(db, isPostgres))) return 0
    const result = await db.$executeRawUnsafe(
      `DELETE FROM "_prisma_migrations" WHERE "finished_at" IS NULL OR "migration_name" = '${baselineName}'`
    )
    return typeof result === 'number' ? result : 0
  } catch {
    return 0
  }
}

/**
 * Run the schema self-heal: create missing tables, add missing columns.
 *
 * @param db     Prisma client (passed in — instrumentation imports it
 *               dynamically to stay Edge-compatible at module scope)
 * @param tables Optional allow-list — heal only these tables (used by the
 *               on-demand path so a Guest heal doesn't scan all 107 models)
 * @param log    Log per-item ✅ progress (startup: true, on-demand: false)
 * @param full   Also run the critical index + FK pass (startup only)
 */
export async function healSchema(opts: {
  db: PrismaClient
  tables?: string[]
  log?: boolean
  full?: boolean
}): Promise<HealResult> {
  const { db, tables, log = true, full = false } = opts

  // ── L3 gate: the operator path, not the guard, owns prod writes ─────
  // On a production-classified instance without the human-set override,
  // every healing statement would be denied by the db-guard. Instead of
  // hammering it (denial noise — §6: denials are signal, a boot ritual
  // denied every time is noise), DEFER: run read-only pre-checks, stage
  // the exact SQL as a prepared artifact for the operator, log one line.
  if (prodWritesDenied()) {
    let prepared: PreparedHealSummary | null = null
    try {
      prepared = await writePreparedHealSql(db)
    } catch (err) {
      console.warn(
        '[schema-sync] ⚠️ Could not stage the prepared-SQL artifact:',
        err instanceof Error ? err.message : String(err),
      )
    }
    const drift = prepared
      ? prepared.missingTables.length > 0 || prepared.missingColumnCount > 0 || prepared.uniquePending.length > 0
        ? `Pending: ${prepared.missingTables.length} table(s), ${prepared.missingColumnCount} column(s), ` +
          `${prepared.uniquePending.length} unique index(es)` +
          (prepared.duplicateRows > 0 ? ` (+${prepared.duplicateRows} duplicate row(s) to dedupe)` : '') +
          `. Prepared SQL → ${prepared.path} — apply during a human-approved deployment window ` +
          '(ALLOW_PROD_WRITES=1, set by an operator) or with the owner role.'
        : 'Read-only pre-checks found no drift — nothing pending.'
      : 'Pre-checks could not complete (cold wake?) — the operator path will be re-attempted on the next boot.'
    console.warn(
      '[schema-sync] ⚠️ PRODUCTION-classified instance (writes denied by the db-guard, L1/L4) — ' +
        `schema healing DEFERRED to the operator path (L3). ${drift}`,
    )
    return { tablesCreated: 0, columnsAdded: 0, skipped: 0, errors: 0, deferred: true, prepared: prepared ?? undefined }
  }

  const dbUrl = process.env.DATABASE_URL || ''
  const isPostgres = dbUrl.startsWith('postgresql://') || dbUrl.startsWith('postgres://')

  const result: HealResult = { tablesCreated: 0, columnsAdded: 0, skipped: 0, errors: 0 }
  const scope = tables?.length ? ` for [${tables.join(', ')}]` : ''
  if (log) {
    console.log(`[schema-sync] Starting comprehensive sync (${isPostgres ? 'PostgreSQL' : 'SQLite'})${scope}...`)
  }

  // Group patches by table: Map<tableName, [[col, pgType, sqliteType]]>
  const tableColumns = groupSchemaPatches(tables)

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

    if (log) {
      console.log(`[schema-sync] Found ${existingTableSet.size} existing tables, checking ${tableColumns.size} schema tables...`)
    }

    // 3. Create missing tables with ALL their columns
    for (const [table, columns] of tableColumns) {
      if (!existingTableSet.has(table)) {
        const sql = buildCreateTablePG(table, columns)
        try {
          await db.$executeRawUnsafe(sql)
          console.log(`[schema-sync] ✅ Created table "${table}" with ${columns.length} columns`)
          result.tablesCreated++
        } catch (err) {
          console.warn(`[schema-sync] ⚠️ Failed to create table "${table}":`, err instanceof Error ? err.message : String(err))
          result.errors++
        }
        continue // Table was just created with all columns — skip column patching
      }

      // 4. Add missing columns to existing tables
      for (const [col, pgType] of columns) {
        if (existingColSet.has(`${table}.${col}`)) {
          result.skipped++
          continue
        }
        try {
          await db.$executeRawUnsafe(
            `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "${col}" ${pgType}`
          )
          console.log(`[schema-sync] ✅ Added ${table}.${col}`)
          result.columnsAdded++
        } catch (err) {
          console.warn(`[schema-sync] ⚠️ Failed to add ${table}.${col}:`, err instanceof Error ? err.message : String(err))
          result.errors++
        }
      }
    }

    if (full) {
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
        `CREATE INDEX IF NOT EXISTS "GuestCategory_propertyId_idx" ON "GuestCategory"("propertyId")`,
        // Resilience layer (SystemIncident) — parity with the model's
        // @@index declarations: status/occurredAt drives countOpenIncidents
        // (the System Health poll) and the status-ordered incident list;
        // moduleKey+signature drives the dedupe-merge lookup.
        `CREATE INDEX IF NOT EXISTS "SystemIncident_status_occurredAt_idx" ON "SystemIncident"("status", "occurredAt")`,
        `CREATE INDEX IF NOT EXISTS "SystemIncident_moduleKey_signature_idx" ON "SystemIncident"("moduleKey", "signature")`,
        `CREATE INDEX IF NOT EXISTS "SystemIncident_component_occurredAt_idx" ON "SystemIncident"("component", "occurredAt")`,
        `CREATE INDEX IF NOT EXISTS "SystemIncident_occurredAt_idx" ON "SystemIncident"("occurredAt")`,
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
          result.tablesCreated++
        } catch (err) {
          console.warn(`[schema-sync] ⚠️ Failed to create table "${table}":`, err instanceof Error ? err.message : String(err))
          result.errors++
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
          result.errors++
          continue
        }
      }

      for (const [col, , sqliteType] of columns) {
        if (colSet.has(col)) {
          result.skipped++
          continue
        }
        try {
          await db.$executeRawUnsafe(
            `ALTER TABLE "${table}" ADD COLUMN "${col}" ${sqliteType}`
          )
          console.log(`[schema-sync] ✅ Added ${table}.${col}`)
          result.columnsAdded++
        } catch {
          result.errors++
        }
      }
    }
  }

  if (log) {
    if (result.tablesCreated > 0 || result.columnsAdded > 0) {
      console.log(`[schema-sync] ✅ Schema patched: ${result.columnsAdded} columns added, ${result.tablesCreated} tables created, ${result.skipped} already exist, ${result.errors} errors`)
    } else {
      console.log(`[schema-sync] ✅ Schema is up to date (${result.skipped} columns checked)`)
    }
  }

  return result
}

// ─── On-demand healing (42703 / 42P01 safety net) ────────────────────────

/**
 * Detect "missing schema" errors worth healing + retrying:
 *   - PostgreSQL 42703 — column "X" does not exist
 *   - PostgreSQL 42P01 — relation "X" does not exist
 *   - Prisma P2021 (table does not exist) / P2022 (column does not exist)
 *   - SQLite "no such column" / "no such table"
 */
export function isMissingSchemaError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const code = (err as { code?: string }).code
  if (code === 'P2021' || code === 'P2022') return true
  const msg = err.message
  if (/\bP202[12]\b/.test(msg)) return true
  if (/no such (column|table)/i.test(msg)) return true
  return /does not exist/i.test(msg) && /\b(column|relation|table)\b/i.test(msg)
}

// Dedupe concurrent heals + rate-limit repeats. ALTER TABLE ... IF NOT EXISTS
// is idempotent, but concurrent ALTERs on the same table can lock-wait in
// Postgres, and a persistently failing heal shouldn't run on every request.
const inflightHeals = new Map<string, Promise<HealResult>>()
const lastHealAttempt = new Map<string, number>()
const HEAL_COOLDOWN_MS = 30_000

async function healOnce(tables: string[]): Promise<HealResult> {
  const key = tables.slice().sort().join(',')
  let promise = inflightHeals.get(key)
  if (!promise) {
    promise = (async () => {
      const { db } = await import('@/lib/db')
      return healSchema({ db, tables, log: false, full: false })
    })().finally(() => inflightHeals.delete(key))
    inflightHeals.set(key, promise)
  }
  return promise
}

/**
 * Run a query; if it fails because a table/column is missing (the startup
 * self-heal failed or hasn't run — e.g. a cold wake on a free-tier host),
 * heal the affected tables on demand and retry the query once.
 *
 * Safe for single statements (creates/updates/deletes): a failed statement
 * applied nothing, so the retry cannot double-apply. Do NOT wrap multi-step
 * side-effectful sequences — retry only re-runs `fn` itself.
 */
export async function healAndRetry<T>(fn: () => Promise<T>, tables: string[]): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (!isMissingSchemaError(err)) throw err

    // L3: on a production-classified instance the healing write would be
    // denied by the db-guard — do NOT attempt it (no denial noise), do NOT
    // retry the query (it would fail identically). Re-throw the original
    // error; the prepared-SQL artifact from healSchema's deferred branch
    // (backups/prepared-sql/pending-schema-heal.sql) owns the fix.
    if (prodWritesDenied()) {
      const key = tables.slice().sort().join(',')
      const now = Date.now()
      if (now - (lastHealAttempt.get(key) ?? 0) > HEAL_COOLDOWN_MS) {
        lastHealAttempt.set(key, now)
        console.warn(
          `[schema-heal] On-demand heal for [${tables.join(', ')}] DEFERRED — production-classified, ` +
            'writes denied by the db-guard (L1/L4). Apply the prepared SQL ' +
            '(backups/prepared-sql/pending-schema-heal.sql) or boot once with ALLOW_PROD_WRITES=1.',
        )
      }
      throw err
    }

    const key = tables.slice().sort().join(',')
    const now = Date.now()
    if (now - (lastHealAttempt.get(key) ?? 0) > HEAL_COOLDOWN_MS) {
      lastHealAttempt.set(key, now)
      try {
        const healed = await healOnce(tables)
        console.warn(
          `[schema-heal] On-demand heal for [${tables.join(', ')}]: ` +
          `+${healed.tablesCreated} tables, +${healed.columnsAdded} columns — retrying query`
        )
      } catch (healErr) {
        console.warn(
          '[schema-heal] On-demand heal failed:',
          healErr instanceof Error ? healErr.message : String(healErr)
        )
      }
    }
    return await fn()
  }
}
