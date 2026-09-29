import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'

/**
 * POST /api/admin/db-sync
 * Diagnostic: checks the current database schema state
 * Force-sync: adds missing propertyId columns using raw SQL
 * Requires admin authentication.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

  // Only allow admins
  if (auth.user.role !== 'admin') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 })
  }

  const body = await req.json().catch(() => ({}))
  const forceSync = body?.forceSync === true

  const results: string[] = []

  try {
    // List all tables
    try {
      const tables = await db.$queryRaw<Array<{ tablename: string }>>`
        SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
      `
      results.push(`Tables (${tables.length}): ${tables.map(t => t.tablename).join(', ')}`)
    } catch (e: unknown) {
      results.push(`Table list error: ${e instanceof Error ? e.message : String(e)}`)
    }

    // Check Property table for valid IDs
    let validPropertyIds: string[] = []
    try {
      const props = await db.property.findMany({ select: { id: true, name: true } })
      validPropertyIds = props.map(p => p.id)
      results.push(`Properties: ${JSON.stringify(props.map(p => ({ id: p.id, name: p.name })))}`)
    } catch (e: unknown) {
      results.push(`Property error: ${e instanceof Error ? e.message : String(e)}`)
    }

    // Check SystemSetting columns
    try {
      const cols = await db.$queryRaw<Array<{ column_name: string; data_type: string; is_nullable: string }>>`
        SELECT column_name, data_type, is_nullable
        FROM information_schema.columns
        WHERE table_name = 'SystemSetting' AND table_schema = 'public'
        ORDER BY ordinal_position
      `
      results.push(`SystemSetting columns: ${cols.map(c => c.column_name).join(', ')}`)
      const hasPropertyId = cols.some(c => c.column_name === 'propertyId')
      results.push(`SystemSetting.propertyId exists: ${hasPropertyId}`)
    } catch (e: unknown) {
      results.push(`Column check error: ${e instanceof Error ? e.message : String(e)}`)
    }

    // If forceSync is requested, add missing propertyId columns
    if (forceSync) {
      results.push('--- FORCE SYNC START ---')

      // Get all tables that might need propertyId
      const tablesWithPropertyId = [
        'SystemSetting', 'RoomType', 'Room', 'RoomRestriction', 'RatePlan', 'DailyRate',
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
        'FeatureFlag', 'ApiKey',
      ]

      const defaultPropId = validPropertyIds[0] || 'prop-1'

      for (const table of tablesWithPropertyId) {
        try {
          // Check if table exists and propertyId column is missing
          const cols = await db.$queryRaw<Array<{ column_name: string }>>`
            SELECT column_name FROM information_schema.columns
            WHERE table_name = ${table} AND table_schema = 'public'
          `
          const colNames = cols.map(c => c.column_name)
          const hasPropertyId = colNames.includes('propertyId')

          if (!hasPropertyId && colNames.length > 0) {
            // First drop any unique constraints that might involve key + propertyId
            try {
              await db.$executeRawUnsafe(`
                ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "${table}_key_propertyId_key"
              `)
              results.push(`  ${table}: dropped key_propertyId constraint`)
            } catch {
              // No constraint to drop
            }

            // Add propertyId column with default
            await db.$executeRawUnsafe(`
              ALTER TABLE "${table}" ADD COLUMN "propertyId" TEXT NOT NULL DEFAULT '${defaultPropId}'
            `)
            results.push(`  ${table}: added propertyId column with default '${defaultPropId}'`)

            // Create index
            try {
              await db.$executeRawUnsafe(`
                CREATE INDEX IF NOT EXISTS "${table}_propertyId_idx" ON "${table}"("propertyId")
              `)
            } catch {
              // Index creation failed, non-fatal
            }
          } else if (hasPropertyId) {
            results.push(`  ${table}: propertyId already exists, skipping`)
          }
          // Table doesn't exist - that's OK, prisma db push will create it
        } catch (e: unknown) {
          results.push(`  ${table}: error - ${e instanceof Error ? e.message : String(e)}`)
        }
      }

      results.push('--- FORCE SYNC END ---')

      // Now try to add foreign key constraints (non-fatal)
      results.push('--- Adding FK constraints ---')
      for (const table of tablesWithPropertyId) {
        try {
          await db.$executeRawUnsafe(`
            ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "${table}_propertyId_fkey"
          `)
          await db.$executeRawUnsafe(`
            ALTER TABLE "${table}" ADD CONSTRAINT "${table}_propertyId_fkey"
            FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE
          `)
          results.push(`  ${table}: FK added`)
        } catch (e: unknown) {
          results.push(`  ${table}: FK skipped - ${e instanceof Error ? e.message.substring(0, 100) : String(e).substring(0, 100)}`)
        }
      }

      // Add unique constraints for tables that need them
      results.push('--- Adding unique constraints ---')
      const uniqueConstraints: Array<[string, string[]]> = [
        ['SystemSetting', ['key', 'propertyId']],
        ['RoomType', ['code', 'propertyId']],
        ['Room', ['number', 'propertyId']],
        ['RatePlan', ['name', 'propertyId']],
        ['FeatureFlag', ['key', 'propertyId']],
      ]
      for (const [table, cols] of uniqueConstraints) {
        try {
          const constraintName = `${table}_${cols.join('_')}_key`
          await db.$executeRawUnsafe(`
            ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "${constraintName}"
          `)
          await db.$executeRawUnsafe(`
            ALTER TABLE "${table}" ADD CONSTRAINT "${constraintName}" UNIQUE (${cols.map(c => `"${c}"`).join(', ')})
          `)
          results.push(`  ${table}: unique constraint ${cols.join('+')} added`)
        } catch (e: unknown) {
          results.push(`  ${table}: unique skipped - ${e instanceof Error ? e.message.substring(0, 100) : String(e).substring(0, 100)}`)
        }
      }
    }

    return NextResponse.json({ status: forceSync ? 'force-sync' : 'diagnostic', results })
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: 'Sync failed', detail: msg, results }, { status: 500 })
  }
}
