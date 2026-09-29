import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { execSync } from 'child_process'

/**
 * POST /api/admin/db-fix
 * Runs prisma db push to fix the database schema.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  if (auth.user.role !== 'admin') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 })
  }

  const body = await req.json().catch(() => ({}))
  const action = body?.action || 'status'

  if (action === 'push') {
    try {
      const output = execSync('npx prisma db push --accept-data-loss --force 2>&1', {
        timeout: 120_000,
        env: { ...process.env },
      }).toString()
      return NextResponse.json({ status: 'ok', output: output.substring(0, 2000) })
    } catch (e: unknown) {
      const err = e as { stdout?: string; stderr?: string; message?: string }
      return NextResponse.json({
        status: 'error',
        output: (err.stdout || '').substring(0, 1000),
        error: (err.stderr || err.message || '').substring(0, 1000),
      })
    }
  }

  if (action === 'status') {
    try {
      const tables = await db.$queryRaw<Array<{ tablename: string }>>`
        SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
      `
      const checks: Record<string, boolean> = {}
      const keyChecks = [
        { table: 'SystemSetting', col: 'propertyId' },
        { table: 'PosOrder', col: 'voidedAt' },
        { table: 'Room', col: 'propertyId' },
        { table: 'Reservation', col: 'propertyId' },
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
      return NextResponse.json({ tableCount: tables.length, checks })
    } catch (e: unknown) {
      return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
    }
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
}
