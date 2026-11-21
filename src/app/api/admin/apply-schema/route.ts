import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { apiForbidden } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * POST /api/admin/apply-schema
 * Directly applies missing columns/tables to the database using raw SQL.
 * This bypasses Prisma migrations entirely — used as a last resort
 * when migrations fail on the deployed database.
 *
 * Body:
 *   { action: 'check' }   — Check what's missing (dry run)
 *   { action: 'apply' }   — Apply all missing columns/tables
 *   { action: 'full-sync' } — Run prisma db push via child process
 */
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  if (auth.user.role !== 'admin') {
    return apiForbidden('Admin access required')
  }

  const body = await req.json().catch(() => ({}))
  const action = body?.action || 'check'

  try {
    // Detect database provider
    let isPostgres = false
    try {
      await db.$queryRaw`SELECT 1 FROM pg_tables LIMIT 1`
      isPostgres = true
    } catch {
      isPostgres = false
    }

    if (action === 'full-sync') {
      // Run prisma db push as a child process
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { execSync } = require('child_process')
      try {
        const output = execSync('npx prisma db push --accept-data-loss 2>&1', {
          timeout: 120000,
          env: { ...process.env },
        })
        return NextResponse.json({
          status: 'synced',
          method: 'prisma db push',
          output: output.toString().slice(-500),
        })
      } catch (e: unknown) {
        return NextResponse.json({
          status: 'error',
          method: 'prisma db push',
          error: e instanceof Error ? e.message : String(e),
        }, { status: 500 })
      }
    }

    // Define all missing columns/tables that need to be applied
    // These are columns that may be missing from older deployed databases
    // even though they exist in migrations — because migrations may not have run
    const missingColumns = [
      // Cross-module relations
      { table: 'FolioTransaction', column: 'journalEntryId', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
      { table: 'FolioTransaction', column: 'isVoided', type: isPostgres ? 'BOOLEAN NOT NULL DEFAULT false' : 'BOOLEAN NOT NULL DEFAULT 0', default: null },
      // LedgerAccount hierarchy (may be missing if DB was set up with older schema)
      { table: 'LedgerAccount', column: 'parentId', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
      // JournalEntry extended fields (may be missing from older deploys)
      { table: 'JournalEntry', column: 'fiscalYear', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
      { table: 'JournalEntry', column: 'voucherType', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
      { table: 'JournalEntry', column: 'voucherNo', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
      { table: 'JournalEntry', column: 'narration', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
      { table: 'JournalEntry', column: 'attachments', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
      { table: 'JournalEntry', column: 'status', type: isPostgres ? "TEXT NOT NULL DEFAULT 'draft'" : "TEXT NOT NULL DEFAULT 'draft'", default: null },
      { table: 'JournalEntry', column: 'sourceModule', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
      { table: 'JournalEntry', column: 'sourceId', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
      { table: 'JournalEntry', column: 'createdBy', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
      { table: 'JournalEntry', column: 'postedBy', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
      { table: 'JournalEntry', column: 'postedAt', type: isPostgres ? 'TIMESTAMP(3)' : 'DATETIME', default: null },
      // JournalEntryLine extended fields
      { table: 'JournalEntryLine', column: 'subAccountId', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
      { table: 'JournalEntryLine', column: 'ledgerFolio', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
      { table: 'JournalEntryLine', column: 'narration', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
      { table: 'JournalEntryLine', column: 'remarks', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
      // PosOrder void fields
      { table: 'PosOrder', column: 'voidedAt', type: isPostgres ? 'TIMESTAMP(3)' : 'DATETIME', default: null },
      { table: 'PosOrder', column: 'voidedBy', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
      { table: 'PosOrder', column: 'voidReason', type: isPostgres ? 'TEXT' : 'TEXT', default: null },
    ]

    const missingTables = isPostgres ? [
      // WebhookSubscription
      `CREATE TABLE IF NOT EXISTS "WebhookSubscription" (
        "id" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "url" TEXT NOT NULL,
        "secret" TEXT NOT NULL,
        "events" TEXT NOT NULL,
        "active" BOOLEAN NOT NULL DEFAULT true,
        "headers" TEXT,
        "lastSentAt" TIMESTAMP(3),
        "lastStatus" TEXT,
        "failCount" INTEGER NOT NULL DEFAULT 0,
        "propertyId" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL,
        CONSTRAINT "WebhookSubscription_pkey" PRIMARY KEY ("id")
      )`,
      // WebhookDelivery
      `CREATE TABLE IF NOT EXISTS "WebhookDelivery" (
        "id" TEXT NOT NULL,
        "subscriptionId" TEXT NOT NULL,
        "event" TEXT NOT NULL,
        "payload" TEXT NOT NULL,
        "statusCode" INTEGER,
        "response" TEXT,
        "duration" INTEGER,
        "success" BOOLEAN NOT NULL,
        "error" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "WebhookDelivery_pkey" PRIMARY KEY ("id")
      )`,
    ] : [
      // SQLite versions
      `CREATE TABLE IF NOT EXISTS "WebhookSubscription" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "name" TEXT NOT NULL,
        "url" TEXT NOT NULL,
        "secret" TEXT NOT NULL,
        "events" TEXT NOT NULL,
        "active" INTEGER NOT NULL DEFAULT 1,
        "headers" TEXT,
        "lastSentAt" DATETIME,
        "lastStatus" TEXT,
        "failCount" INTEGER NOT NULL DEFAULT 0,
        "propertyId" TEXT,
        "createdAt" DATETIME NOT NULL DEFAULT (datetime('now')),
        "updatedAt" DATETIME NOT NULL DEFAULT (datetime('now'))
      )`,
      `CREATE TABLE IF NOT EXISTS "WebhookDelivery" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "subscriptionId" TEXT NOT NULL,
        "event" TEXT NOT NULL,
        "payload" TEXT NOT NULL,
        "statusCode" INTEGER,
        "response" TEXT,
        "duration" INTEGER,
        "success" INTEGER NOT NULL,
        "error" TEXT,
        "createdAt" DATETIME NOT NULL DEFAULT (datetime('now'))
      )`,
    ]

    const missingIndexes = isPostgres ? [
      `CREATE INDEX IF NOT EXISTS "FolioTransaction_journalEntryId_idx" ON "FolioTransaction"("journalEntryId")`,
      `CREATE INDEX IF NOT EXISTS "PosOrder_reservationId_idx" ON "PosOrder"("reservationId")`,
      `CREATE INDEX IF NOT EXISTS "PosOrder_folioId_idx" ON "PosOrder"("folioId")`,
      `CREATE INDEX IF NOT EXISTS "WebhookDelivery_subscriptionId_idx" ON "WebhookDelivery"("subscriptionId")`,
      `CREATE INDEX IF NOT EXISTS "WebhookDelivery_createdAt_idx" ON "WebhookDelivery"("createdAt")`,
      `CREATE INDEX IF NOT EXISTS "WebhookDelivery_event_idx" ON "WebhookDelivery"("event")`,
    ] : []

    const missingFKs = isPostgres ? [
      `ALTER TABLE "PosOrder" DROP CONSTRAINT IF EXISTS "PosOrder_reservationId_fkey"`,
      `ALTER TABLE "PosOrder" ADD CONSTRAINT "PosOrder_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
      `ALTER TABLE "PosOrder" DROP CONSTRAINT IF EXISTS "PosOrder_folioId_fkey"`,
      `ALTER TABLE "PosOrder" ADD CONSTRAINT "PosOrder_folioId_fkey" FOREIGN KEY ("folioId") REFERENCES "Folio"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
      `ALTER TABLE "WebhookDelivery" DROP CONSTRAINT IF EXISTS "WebhookDelivery_subscriptionId_fkey"`,
      `ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "WebhookSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    ] : []

    // Check what's actually missing
    const report: {
      missingColumns: string[]
      missingTables: string[]
      appliedColumns: string[]
      appliedTables: string[]
      appliedIndexes: string[]
      appliedFKs: string[]
      errors: string[]
    } = {
      missingColumns: [],
      missingTables: [],
      appliedColumns: [],
      appliedTables: [],
      appliedIndexes: [],
      appliedFKs: [],
      errors: [],
    }

    // Check columns
    for (const { table, column } of missingColumns) {
      try {
        if (isPostgres) {
          const cols = await db.$queryRaw<Array<{ column_name: string }>>`
            SELECT column_name FROM information_schema.columns
            WHERE table_name = ${table} AND table_schema = 'public' AND column_name = ${column}
          `
          if (cols.length === 0) report.missingColumns.push(`${table}.${column}`)
        } else {
          const cols = await db.$queryRaw<Array<{ name: string }>>`
            PRAGMA table_info("${table}")
          `
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          if (!(cols as any).some((c: any) => c.name === column)) report.missingColumns.push(`${table}.${column}`)
        }
      } catch {
        report.missingColumns.push(`${table}.${column} (table may not exist)`)
      }
    }

    // Check tables
    for (const tableName of ['WebhookSubscription', 'WebhookDelivery']) {
      try {
        if (isPostgres) {
          const tables = await db.$queryRaw<Array<{ tablename: string }>>`
            SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = ${tableName}
          `
          if (tables.length === 0) report.missingTables.push(tableName)
        } else {
          const tables = await db.$queryRaw<Array<{ name: string }>>`
            SELECT name FROM sqlite_master WHERE type='table' AND name=${tableName}
          `
          if (tables.length === 0) report.missingTables.push(tableName)
        }
      } catch {
        report.missingTables.push(tableName)
      }
    }

    // If just checking, return the report
    if (action === 'check') {
      return NextResponse.json({
        status: 'check',
        provider: isPostgres ? 'postgresql' : 'sqlite',
        missingColumns: report.missingColumns,
        missingTables: report.missingTables,
        needsSync: report.missingColumns.length > 0 || report.missingTables.length > 0,
      })
    }

    // action === 'apply' — actually apply the changes
    // Apply missing tables first
    for (let i = 0; i < missingTables.length; i++) {
      const tableName = ['WebhookSubscription', 'WebhookDelivery'][i]
      if (report.missingTables.includes(tableName!)) {
        try {
          await db.$executeRawUnsafe(missingTables[i])
          report.appliedTables.push(tableName!)
        } catch (e: unknown) {
          report.errors.push(`Create ${tableName}: ${e instanceof Error ? e.message : String(e)}`)
        }
      }
    }

    // Apply missing columns
    for (const { table, column, type } of missingColumns) {
      if (report.missingColumns.includes(`${table}.${column}`)) {
        try {
          await db.$executeRawUnsafe(`ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "${column}" ${type}`)
          report.appliedColumns.push(`${table}.${column}`)
        } catch (e: unknown) {
          // IF NOT EXISTS not supported on all PG versions for ALTER TABLE
          try {
            await db.$executeRawUnsafe(`ALTER TABLE "${table}" ADD COLUMN "${column}" ${type}`)
            report.appliedColumns.push(`${table}.${column}`)
          } catch (e2: unknown) {
            report.errors.push(`Add ${table}.${column}: ${e2 instanceof Error ? e2.message : String(e2)}`)
          }
        }
      }
    }

    // Apply indexes (PostgreSQL only)
    for (const idxSQL of missingIndexes) {
      try {
        await db.$executeRawUnsafe(idxSQL)
        const idxName = idxSQL.match(/"(\w+_idx)"/)?.[1] || 'unknown'
        report.appliedIndexes.push(idxName)
      } catch (e: unknown) {
        report.errors.push(`Index: ${e instanceof Error ? e.message : String(e)}`)
      }
    }

    // Apply FK constraints (PostgreSQL only)
    for (const fkSQL of missingFKs) {
      try {
        await db.$executeRawUnsafe(fkSQL)
        const fkName = fkSQL.match(/"(\w+_fkey)"/)?.[1] || 'unknown'
        report.appliedFKs.push(fkName)
      } catch (e: unknown) {
        // FK errors are non-critical
        report.errors.push(`FK: ${e instanceof Error ? e.message.substring(0, 80) : String(e).substring(0, 80)}`)
      }
    }

    return NextResponse.json({
      status: 'applied',
      provider: isPostgres ? 'postgresql' : 'sqlite',
      appliedColumns: report.appliedColumns,
      appliedTables: report.appliedTables,
      appliedIndexes: report.appliedIndexes,
      appliedFKs: report.appliedFKs,
      errors: report.errors.length > 0 ? report.errors : undefined,
    })
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: 'Schema apply failed', detail: msg }, { status: 500 })
  }
}
