import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { requireAuth, getClientIp } from '@/lib/security/auth-helpers'
import { logSecurityEvent } from '@/lib/security/audit'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/auth/sessions — Fetch user's active sessions and security events
export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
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
          expiresAt: { gt: new Date() },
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

// DELETE /api/auth/sessions — Revoke ALL refresh tokens for the user (logout all devices)
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

  try {
    const userId = auth.user.userId

    // Revoke all active refresh tokens for this user
    const result = await db.refreshToken.updateMany({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: {
        revokedAt: new Date(),
      },
    })

    // Log security event
    logSecurityEvent({
      type: 'logout_all_devices',
      level: 'info',
      userId,
      email: auth.user.email,
      ipAddress: getClientIp(req),
      path: '/api/auth/sessions',
      method: 'DELETE',
      details: `Revoked ${result.count} refresh token(s) — all devices logged out`,
    })

    return NextResponse.json({
      message: 'All devices logged out successfully',
      revokedCount: result.count,
    })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Logout all devices error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
