import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'

// GET /api/auth/sessions — Fetch user's active sessions and security events
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

  try {
    const userId = auth.user.userId

    // Fetch recent sessions (refresh tokens) and security events in parallel
    const [sessions, securityEvents] = await Promise.all([
      db.refreshToken.findMany({
        where: {
          userId,
          revokedAt: null,
          expiresAt: { gte: new Date() },
        },
        select: {
          id: true,
          userAgent: true,
          ipAddress: true,
          createdAt: true,
          expiresAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      db.securityEvent.findMany({
        where: { userId },
        select: {
          id: true,
          type: true,
          level: true,
          ipAddress: true,
          userAgent: true,
          createdAt: true,
          details: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ])

    // Get login-related activity logs for previous login tracking
    const loginLogs = await db.activityLog.findMany({
      where: {
        userId,
        action: 'Login',
      },
      select: {
        id: true,
        ipAddress: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 5,
    })

    return NextResponse.json({
      sessions,
      securityEvents,
      loginHistory: loginLogs,
    })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Fetch sessions error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
