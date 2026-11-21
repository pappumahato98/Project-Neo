import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { afterMutation, invalidateCache } from '@/lib/cache'
import { requireAuth, getClientIp, getClientUA } from '@/lib/security/auth-helpers'
import { logSecurityEvent } from '@/lib/security/audit'
import { clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── PUT /api/auth/users/[id]/reset-password ───────────────────
// Admin direct password reset (no email/token needed).
// Sets new password hash, revokes all refresh tokens, invalidates
// pending password resets, logs security event.
export const PUT = withModuleResilience(PUTHandler)

async function PUTHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const { id: userId } = await params
    const body = await request.json()
    const { newPassword } = body

    if (!newPassword || typeof newPassword !== 'string') {
      return NextResponse.json({ error: 'newPassword is required' }, { status: 400 })
    }

    if (newPassword.length < 8) {
      return NextResponse.json({ error: 'Password must be at least 8 characters' }, { status: 400 })
    }

    // Verify user exists
    const targetUser = await db.authUser.findUnique({ where: { id: userId } })
    if (!targetUser) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    // Hash new password
    const passwordHash = await bcrypt.hash(newPassword, 12)
    const now = new Date()

    // Update password, revoke all sessions, invalidate pending resets
    await Promise.all([
      db.authUser.update({
        where: { id: userId },
        data: {
          passwordHash,
          lastPasswordChangedAt: now, // audit trail: when the password last changed
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      }),
      db.refreshToken.deleteMany({ where: { userId } }),
      db.passwordReset.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: now },
      }),
    ])

    // Invalidate cache
    invalidateCache(['auth-users'])
    afterMutation('settings')

    // Log activity
    await db.activityLog.create({
      data: {
        userId: auth.user.userId,
        userName: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
        action: 'security_reset_password',
        module: 'Admin',
        details: `Password reset for user ${targetUser.email} via direct admin reset`,
      },
    }).catch(() => {})

    // Log security event
    logSecurityEvent({
      type: 'password_change',
      level: 'warning',
      userId,
      email: targetUser.email,
      ipAddress: getClientIp(request),
      userAgent: getClientUA(request),
      path: `/api/auth/users/${userId}/reset-password`,
      method: 'PUT',
      details: `Admin ${auth.user.email} directly reset password for ${targetUser.email}`,
    })

    return NextResponse.json(
      { success: true, message: `Password reset successfully for ${targetUser.email}` },
      { headers: clearCacheHeaders() },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Admin direct password reset error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: 'Failed to reset password' }, { status: 500 })
  }
}
