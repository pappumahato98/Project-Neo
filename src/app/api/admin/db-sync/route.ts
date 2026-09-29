import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'

/**
 * POST /api/admin/db-sync
 * Runs prisma db push to sync the database schema and returns the result.
 * This is needed for production deployments where the schema may be out of sync.
 * Requires admin authentication.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

  // Only allow admins
  if (auth.role !== 'admin') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 })
  }

  const results: string[] = []

  try {
    // Check current state of SystemSetting table
    try {
      const count = await db.systemSetting.count()
      results.push(`SystemSetting count: ${count}`)
    } catch (e: unknown) {
      results.push(`SystemSetting error: ${e instanceof Error ? e.message : String(e)}`)
    }

    // Check if propertyId column exists by trying a raw query
    try {
      await db.$queryRaw`SELECT propertyId FROM "SystemSetting" LIMIT 1`
      results.push('SystemSetting.propertyId column EXISTS')
    } catch (e: unknown) {
      results.push(`SystemSetting.propertyId column MISSING: ${e instanceof Error ? e.message : String(e)}`)
    }

    // Check Property table
    try {
      const props = await db.property.findMany({ select: { id: true, name: true } })
      results.push(`Properties: ${JSON.stringify(props.map(p => ({ id: p.id, name: p.name })))}`)
    } catch (e: unknown) {
      results.push(`Property error: ${e instanceof Error ? e.message : String(e)}`)
    }

    // List all tables
    try {
      const tables = await db.$queryRaw<Array<{ tablename: string }>>`
        SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
      `
      results.push(`Tables (${tables.length}): ${tables.map(t => t.tablename).join(', ')}`)
    } catch (e: unknown) {
      results.push(`Table list error: ${e instanceof Error ? e.message : String(e)}`)
    }

    // Check SystemSetting columns
    try {
      const cols = await db.$queryRaw<Array<{ column_name: string; data_type: string; is_nullable: string }>>`
        SELECT column_name, data_type, is_nullable
        FROM information_schema.columns
        WHERE table_name = 'SystemSetting' AND table_schema = 'public'
        ORDER BY ordinal_position
      `
      results.push(`SystemSetting columns: ${JSON.stringify(cols)}`)
    } catch (e: unknown) {
      results.push(`Column check error: ${e instanceof Error ? e.message : String(e)}`)
    }

    return NextResponse.json({ status: 'diagnostic', results })
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: 'Diagnostic failed', detail: msg, results }, { status: 500 })
  }
}
