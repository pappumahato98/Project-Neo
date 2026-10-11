/**
 * GET /api/neon — Neon PostgreSQL connection status and diagnostics.
 *
 * Returns:
 *   - Whether Neon is configured
 *   - Connection test result
 *   - Database size and table counts
 *   - Connection pooling info
 *
 * Auth: Requires admin role
 */

import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { isNeonConfigured, getNeonDiagnostics } from '@/lib/neon'
import { requireAuth } from '@/lib/security/auth-helpers'

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const diagnostics = getNeonDiagnostics()
    const isConfigured = isNeonConfigured()

    if (!isConfigured) {
      return NextResponse.json({
        status: 'not_configured',
        configured: false,
        diagnostics,
        hint: 'Set NEON_DATABASE_URL environment variable to enable Neon PostgreSQL. Get your connection string from https://neon.tech',
      })
    }

    // Test connection and get table counts
    const [userCount, roomCount, reservationCount, guestCount, propertyCount] = await Promise.all([
      db.authUser.count().catch(() => -1),
      db.room.count().catch(() => -1),
      db.reservation.count().catch(() => -1),
      db.guest.count().catch(() => -1),
      db.property.count().catch(() => -1),
    ])

    // Try to get database size (PostgreSQL only)
    let dbSize: string | null = null
    try {
      const result = await db.$queryRaw`SELECT pg_size_pretty(pg_database_size(current_database())) as size`
      dbSize = String((result as Array<{ size: string }>)[0]?.size || 'unknown')
    } catch {
      // SQLite or query not supported
    }

    return NextResponse.json({
      status: 'connected',
      configured: true,
      diagnostics,
      database: {
        size: dbSize,
        tables: {
          users: userCount,
          rooms: roomCount,
          reservations: reservationCount,
          guests: guestCount,
          properties: propertyCount,
        },
      },
      hint: 'Neon PostgreSQL is connected and ready.',
    })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()

    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json({
      status: 'error',
      configured: true,
      error: msg.slice(0, 500),
      hint: 'Neon is configured but the connection failed. Check NEON_DATABASE_URL.',
    }, { status: 500 })
  }
}
