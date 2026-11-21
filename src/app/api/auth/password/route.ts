import { NextRequest, NextResponse } from 'next/server'
import { db, awaitSchemaSync } from '@/lib/db'
import { requireAuth, getClientIp, getClientUA, checkRateLimit } from '@/lib/security/auth-helpers'
import { logSecurityEvent } from '@/lib/security'
import { verifyPassword, hashPassword, isLegacyHash } from '@/lib/security/password'
import { withModuleResilience } from '@/lib/resilience/guard'

export const PUT = withModuleResilience(PUTHandler)

async function PUTHandler(req: NextRequest) {
  // Require authenticated session
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

  // Strict per-user rate limiting for password changes (3/15min)
  const ip = getClientIp(req)
  const rateErr = await checkRateLimit(req, 'auth:password', `auth:password:${auth.user.userId}`)
  if (rateErr) {
    logSecurityEvent({
      type: 'rate_limit_exceeded', level: 'warning',
      userId: auth.user.userId, email: auth.user.email,
      ipAddress: ip, path: '/api/auth/password', method: 'PUT',
      details: `Password change rate limit exceeded for user ${auth.user.email}`,
    })
    return rateErr
  }

  try {
    const body = await req.json()
    const { currentPassword, newPassword } = body

    if (!currentPassword || !newPassword) {
      return NextResponse.json(
        { error: 'Current password and new password are required' },
        { status: 400 }
      )
    }

    if (newPassword.length < 8) {
      return NextResponse.json(
        { error: 'New password must be at least 8 characters' },
        { status: 400 }
      )
    }

    // Fetch current password hash from DB
    await awaitSchemaSync().catch(() => {})
    const user = await db.authUser.findUnique({
      where: { id: auth.user.userId },
      select: { id: true, email: true, passwordHash: true },
    })

    if (!user || !user.passwordHash) {
      return NextResponse.json(
        { error: 'No password set for this account. Contact administrator.' },
        { status: 401 }
      )
    }

    // Verify current password using centralized helper (supports legacy SHA-256 migration)
    const valid = await verifyPassword(currentPassword, user.passwordHash)
    if (!valid) {
      logSecurityEvent({
        type: 'password_change_failure', level: 'warning',
        userId: auth.user.userId, email: auth.user.email,
        ipAddress: ip, path: '/api/auth/password', method: 'PUT',
        details: 'Password change attempt with incorrect current password',
      })
      return NextResponse.json(
        { error: 'Current password is incorrect' },
        { status: 401 }
      )
    }

    // Hash and update the new password using centralized helper (bcrypt with 12 rounds)
    const newHash = await hashPassword(newPassword)
    await db.authUser.update({
      where: { id: user.id },
      data: {
        passwordHash: newHash,
        lastPasswordChangedAt: new Date(), // audit trail: when the password last changed
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    })

    // Revoke ALL refresh tokens (sessions) for this user so they must re-login.
    // This prevents the old session from continuing after a password change.
    await db.refreshToken.deleteMany({
      where: { userId: user.id },
    }).catch((err) => {
      console.error('[auth] Failed to revoke sessions after password change:', err)
    })

    logSecurityEvent({
      type: 'password_change', level: 'info',
      userId: auth.user.userId, email: auth.user.email,
      ipAddress: ip, userAgent: getClientUA(req),
      path: '/api/auth/password', method: 'PUT',
      details: 'Password changed successfully — all sessions revoked',
    })

    return NextResponse.json({
      message: 'Password changed successfully. Please log in again.',
    })
  } catch (error) {
    console.error('Password change error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
