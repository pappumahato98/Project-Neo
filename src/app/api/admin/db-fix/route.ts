import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { apiForbidden } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'
import { withErrorDetail, sanitizeErrorText } from '@/lib/api-error-detail'

/**
 * POST /api/admin/db-fix
 * Fixes database schema by adding missing columns directly via SQL.
 * Does NOT use prisma db push (which can timeout/fail on Render).
 */

// Known columns that might be missing from the production database.
// Each entry: [table, column, type, default]
const KNOWN_COLUMNS: Array<[string, string, string, string?]> = [
  ['JournalEntry', 'fiscalYear', 'TEXT', null],
  ['JournalEntry', 'voucherType', 'TEXT', null],
  ['JournalEntry', 'voucherNo', 'TEXT', null],
  ['JournalEntry', 'narration', 'TEXT', null],
  ['JournalEntry', 'attachments', 'TEXT', null],
  ['JournalEntry', 'status', 'TEXT', "'draft'"],
  ['JournalEntry', 'sourceModule', 'TEXT', null],
  ['JournalEntry', 'sourceId', 'TEXT', null],
  ['JournalEntry', 'createdBy', 'TEXT', null],
  ['JournalEntry', 'postedBy', 'TEXT', null],
  ['JournalEntry', 'postedAt', 'TIMESTAMP(3)', null],
  ['JournalEntryLine', 'subAccountId', 'TEXT', null],
  ['JournalEntryLine', 'ledgerFolio', 'TEXT', null],
  ['JournalEntryLine', 'narration', 'TEXT', null],
  ['JournalEntryLine', 'remarks', 'TEXT', null],
  ['PosOrder', 'voidedAt', 'TIMESTAMP(3)', null],
  ['PosOrder', 'voidedBy', 'TEXT', null],
  ['PosOrder', 'voidReason', 'TEXT', null],
]

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  if (auth.user.role !== 'admin') {
    return apiForbidden('Admin access required')
  }

  const body = await req.json().catch(() => ({}))
  const action = body?.action || 'status'

  if (action === 'status') {
    try {
      const tables = await db.$queryRaw<Array<{ tablename: string }>>`
        SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
      `
      const checks: Record<string, boolean> = {}

      // Check key columns
      const keyChecks = [
        { table: 'SystemSetting', col: 'propertyId' },
        { table: 'PosOrder', col: 'voidedAt' },
        { table: 'Room', col: 'propertyId' },
        { table: 'Reservation', col: 'propertyId' },
        { table: 'JournalEntry', col: 'fiscalYear' },
      ]
      for (const { table, col } of keyChecks) {
        try {
          const cols = await db.$queryRaw<Array<{ column_name: string }>>`
            SELECT column_name FROM information_schema.columns
            WHERE table_name = ${table} AND table_schema = 'public' AND column_name = ${col}
          `
          checks[`${table}.${col}`] = cols.length > 0
        } catch {
          checks[`${table}.${col}`] = false
        }
      }

      // Check which KNOWN_COLUMNS are missing
      const missing: Array<{ table: string; col: string }> = []
      for (const [table, col] of KNOWN_COLUMNS) {
        try {
          const cols = await db.$queryRaw<Array<{ column_name: string }>>`
            SELECT column_name FROM information_schema.columns
            WHERE table_name = ${table} AND table_schema = 'public' AND column_name = ${col}
          `
          if (cols.length === 0) {
            missing.push({ table, col })
          }
        } catch {
          missing.push({ table, col })
        }
      }

      return NextResponse.json({
        tableCount: tables.length,
        checks,
        missingColumns: missing,
        missingCount: missing.length,
      })
    } catch (e: unknown) {
      // SECURITY: raw driver errors can carry SQL + build paths — sanitize.
      return NextResponse.json({ error: withErrorDetail('Could not read database status', e) }, { status: 500 })
    }
  }

  if (action === 'fix-columns') {
    try {
      const results: Record<string, string> = {}

      for (const [table, col, type, defaultVal] of KNOWN_COLUMNS) {
        try {
          // Check if column exists
          const cols = await db.$queryRaw<Array<{ column_name: string }>>`
            SELECT column_name FROM information_schema.columns
            WHERE table_name = ${table} AND table_schema = 'public' AND column_name = ${col}
          `
          if (cols.length > 0) {
            results[`${table}.${col}`] = 'already_exists'
            continue
          }

          // Check if table exists
          const tables = await db.$queryRaw<Array<{ tablename: string }>>`
            SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = ${table}
          `
          if (tables.length === 0) {
            results[`${table}.${col}`] = 'table_not_found'
            continue
          }

          // Add missing column
          const defaultClause = defaultVal ? ` DEFAULT ${defaultVal}` : ''
          await db.$executeRawUnsafe(
            `ALTER TABLE "${table}" ADD COLUMN "${col}" ${type}${defaultClause}`
          )
          results[`${table}.${col}`] = 'added'
        } catch (e: unknown) {
          results[`${table}.${col}`] = `error: ${sanitizeErrorText(e instanceof Error ? e.message : String(e), 80)}`
        }
      }

      // Also ensure prisma db push runs for full schema sync (tables, indexes, constraints)
      // But do it after adding the critical columns so the app works immediately
      return NextResponse.json({
        status: 'ok',
        results,
        addedCount: Object.values(results).filter(v => v === 'added').length,
        alreadyCount: Object.values(results).filter(v => v === 'already_exists').length,
        errorCount: Object.values(results).filter(v => v.startsWith('error')).length,
      })
    } catch (e: unknown) {
      return NextResponse.json({
        status: 'error',
        error: withErrorDetail('Could not apply column fixes', e),
      }, { status: 500 })
    }
  }

  if (action === 'full-sync') {
    // Run prisma db push for full schema sync (tables, constraints, indexes)
    // This uses child_process.execSync which can timeout on slow connections
    try {
      const { execSync } = await import('child_process')
      const output = execSync('npx prisma db push 2>&1', {
        timeout: 120_000,
        env: { ...process.env },
      }).toString()
      // SECURITY: prisma CLI output embeds absolute paths — sanitize.
      return NextResponse.json({ status: 'ok', output: sanitizeErrorText(output, 2000) })
    } catch (e: unknown) {
      const err = e as { stdout?: string; stderr?: string; message?: string }
      return NextResponse.json({
        status: 'error',
        // SECURITY: prisma CLI output embeds absolute paths and environment
        // details — sanitize before it reaches the browser.
        output: sanitizeErrorText(err.stdout || '', 1000),
        error: sanitizeErrorText(err.stderr || err.message || 'Schema sync failed', 1000),
      })
    }
  }

  return NextResponse.json({
    error: 'Unknown action',
    availableActions: ['status', 'fix-columns', 'full-sync'],
  }, { status: 400 })
}
