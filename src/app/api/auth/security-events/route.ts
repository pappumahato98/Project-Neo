import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/auth/security-events — Fetch security events and sessions for the current user
// Returns security events, active sessions (refresh tokens), and login history
export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

  try {
    const { searchParams } = new URL(req.url)
    const limit = parseInt(searchParams.get('limit') ?? '20', 10)
    const type = searchParams.get('type') // filter by event type
    const userId = auth.user.userId

    // Fetch security events, active sessions, and recent login history in parallel
    const [securityEvents, activeSessions, loginHistory, eventStats] = await Promise.all([
      // Security events for this user
      db.securityEvent.findMany({
        where: {
          userId,
          ...(type && type !== 'all' ? { type } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: Math.min(limit, 100),
      }),

      // Active sessions (non-expired refresh tokens)
      db.refreshToken.findMany({
        where: {
          userId,
          expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          userAgent: true,
          ipAddress: true,
          createdAt: true,
          expiresAt: true,
        },
      }),

      // Recent login activity (auth_success events)
      db.securityEvent.findMany({
        where: {
          userId,
          type: 'auth_success',
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          ipAddress: true,
          userAgent: true,
          createdAt: true,
        },
      }),

      // Event type counts
      db.securityEvent.groupBy({
        by: ['type'],
        where: { userId },
        _count: { type: true },
      }),
    ])

    // Get distinct event types for filter dropdown
    const eventTypes = eventStats.map(e => e.type)

    return NextResponse.json({
      securityEvents,
      activeSessions,
      loginHistory,
      eventTypes,
      stats: {
        totalEvents: eventStats.reduce((sum, e) => sum + e._count.type, 0),
        authSuccesses: eventStats.find(e => e.type === 'auth_success')?._count.type ?? 0,
        authFailures: eventStats.find(e => e.type === 'auth_failure')?._count.type ?? 0,
        activeSessionsCount: activeSessions.length,
      },
    })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Fetch security events error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
