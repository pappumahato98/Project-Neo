import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { apiForbidden } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// Tables that need propertyId column
const TABLES_WITH_PROPERTY_ID = [
  'RoomType', 'Room', 'RoomRestriction', 'RatePlan', 'DailyRate',
  'Guest', 'Reservation', 'Folio', 'FolioTransaction', 'FolioPayment',
  'Outlet', 'TaxConfiguration', 'MenuItem', 'PosOrder', 'OrderItem',
  'HkTask', 'HkInspectionAudit', 'LostFound', 'Event', 'Employee',
  'NightAudit', 'CashierShift', 'InventoryItem', 'StockMovement',
  'Recipe', 'RecipeIngredient', 'WorkOrder', 'LedgerAccount',
  'JournalEntry', 'JournalEntryLine', 'AccountingPeriod',
  'Reconciliation', 'Attendance', 'Payroll', 'Vendor',
  'PurchaseOrder', 'Requisition', 'Asset', 'SupportTicket',
  'Channel', 'BookingContact', 'GuestDocument', 'RoomRatePosting',
  'ActivityLog', 'SecurityEvent', 'WaitlistEntry', 'WakeUpCall',
  'LeaveRequest', 'PerformanceReview', 'TrainingSession', 'TrainingEnrollment',
  'ShiftExchange', 'JobPosting', 'JobApplication', 'Budget',
  'Invoice', 'InvoiceLineItem', 'TaxReturn', 'TaxDeduction',
  'CostCenter', 'CostAllocation', 'EmployeeDocument', 'Grievance',
  'DisciplinaryAction', 'OvertimeEntry', 'SalaryStructure',
  'BenefitPlan', 'DeductionType', 'EmployeeBenefit', 'EmployeeDeduction',
  'FixedAsset', 'AssetDisposal', 'BankAccount', 'BankTransaction',
  'BankTransfer', 'ProfitCenter', 'Campaign', 'LoyaltyTransaction',
  'CompetitorRate', 'ShiftAssignment', 'Department',
  'GoodsReceivedNote', 'GoodsReceivedNoteLine', 'DepreciationEntry',
  'StaffAnnouncement', 'StaffDocument', 'StaffShift', 'StaffPerformance',
  'FeatureFlag', 'ApiKey', 'SystemSetting',
]

/**
 * POST /api/admin/db-sync
 * Syncs the database schema by adding missing propertyId columns.
 * Processes tables one at a time (or in small batches) to avoid timeouts.
 *
 * Body:
 *   { action: 'diagnostic' } - Check current state
 *   { action: 'sync', table: 'TableName' } - Sync one table
 *   { action: 'sync-batch', offset: 0, limit: 5 } - Sync a batch of tables
 *   { action: 'list' } - List tables needing sync
 */
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  if (auth.user.role !== 'admin') {
    return apiForbidden('Admin access required')
  }

  const body = await req.json().catch(() => ({}))
  const action = body?.action || 'diagnostic'

  try {
    // Get valid property IDs
    let validPropertyIds: string[] = []
    try {
      const props = await db.property.findMany({ select: { id: true } })
      validPropertyIds = props.map(p => p.id)
    } catch {}
    const defaultPropId = validPropertyIds[0] || 'prop-1'

    if (action === 'diagnostic') {
      // Quick diagnostic
      const tables = await db.$queryRaw<Array<{ tablename: string }>>`
        SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
      `
      const ssCols = await db.$queryRaw<Array<{ column_name: string }>>`
        SELECT column_name FROM information_schema.columns
        WHERE table_name = 'SystemSetting' AND table_schema = 'public'
      `
      return NextResponse.json({
        status: 'diagnostic',
        tableCount: tables.length,
        tables: tables.map(t => t.tablename),
        systemSettingHasPropertyId: ssCols.some(c => c.column_name === 'propertyId'),
        propertyIds: validPropertyIds,
      })
    }

    if (action === 'list') {
      // List tables that need propertyId
      const needing: string[] = []
      const already: string[] = []
      const notExist: string[] = []

      for (const table of TABLES_WITH_PROPERTY_ID) {
        try {
          const cols = await db.$queryRaw<Array<{ column_name: string }>>`
            SELECT column_name FROM information_schema.columns
            WHERE table_name = ${table} AND table_schema = 'public'
          `
          if (cols.length === 0) notExist.push(table)
          else if (cols.some(c => c.column_name === 'propertyId')) already.push(table)
          else needing.push(table)
        } catch {
          notExist.push(table)
        }
      }

      return NextResponse.json({ needing, already, notExist })
    }

    if (action === 'sync' && body?.table) {
      // Sync a single table
      const table = body.table as string
      const results: string[] = []

      try {
        const cols = await db.$queryRaw<Array<{ column_name: string }>>`
          SELECT column_name FROM information_schema.columns
          WHERE table_name = ${table} AND table_schema = 'public'
        `
        if (cols.length === 0) {
          return NextResponse.json({ status: 'skip', message: `Table ${table} does not exist yet` })
        }
        if (cols.some(c => c.column_name === 'propertyId')) {
          return NextResponse.json({ status: 'skip', message: `Table ${table} already has propertyId` })
        }

        // Add propertyId column
        await db.$executeRawUnsafe(`
          ALTER TABLE "${table}" ADD COLUMN "propertyId" TEXT NOT NULL DEFAULT '${defaultPropId}'
        `)
        results.push(`Added propertyId column with default '${defaultPropId}'`)

        // Add index
        try {
          await db.$executeRawUnsafe(`
            CREATE INDEX IF NOT EXISTS "${table}_propertyId_idx" ON "${table}"("propertyId")
          `)
          results.push('Added index')
        } catch {}

        // Add FK constraint
        try {
          await db.$executeRawUnsafe(`
            ALTER TABLE "${table}" ADD CONSTRAINT "${table}_propertyId_fkey"
            FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE
          `)
          results.push('Added FK constraint')
        } catch (e: unknown) {
          results.push(`FK skipped: ${e instanceof Error ? e.message.substring(0, 80) : 'unknown'}`)
        }

        return NextResponse.json({ status: 'synced', table, results })
      } catch (e: unknown) {
        return NextResponse.json({
          status: 'error',
          table,
          error: e instanceof Error ? e.message : String(e),
        })
      }
    }

    if (action === 'sync-batch') {
      // Sync a batch of tables
      const offset = body?.offset || 0
      const limit = body?.limit || 5
      const batch = TABLES_WITH_PROPERTY_ID.slice(offset, offset + limit)
      const results: Record<string, string> = {}

      for (const table of batch) {
        try {
          const cols = await db.$queryRaw<Array<{ column_name: string }>>`
            SELECT column_name FROM information_schema.columns
            WHERE table_name = ${table} AND table_schema = 'public'
          `
          if (cols.length === 0) { results[table] = 'not_exist'; continue }
          if (cols.some(c => c.column_name === 'propertyId')) { results[table] = 'already_has'; continue }

          await db.$executeRawUnsafe(`
            ALTER TABLE "${table}" ADD COLUMN "propertyId" TEXT NOT NULL DEFAULT '${defaultPropId}'
          `)
          try {
            await db.$executeRawUnsafe(`
              CREATE INDEX IF NOT EXISTS "${table}_propertyId_idx" ON "${table}"("propertyId")
            `)
          } catch {}
          try {
            await db.$executeRawUnsafe(`
              ALTER TABLE "${table}" ADD CONSTRAINT "${table}_propertyId_fkey"
              FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE
            `)
          } catch {}
          results[table] = 'synced'
        } catch (e: unknown) {
          results[table] = `error: ${e instanceof Error ? e.message.substring(0, 60) : 'unknown'}`
        }
      }

      return NextResponse.json({
        status: 'batch-synced',
        offset,
        limit,
        nextOffset: offset + limit,
        total: TABLES_WITH_PROPERTY_ID.length,
        results,
      })
    }

    return NextResponse.json({ error: 'Unknown action. Use: diagnostic, list, sync, sync-batch' }, { status: 400 })
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: 'Sync failed', detail: msg }, { status: 500 })
  }
}
