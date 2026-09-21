import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { randomUUID } from 'crypto'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { afterMutation, getOrSet } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'

// ─── GET /api/admin/security ──────────────────────────────────
// Return security stats (failed login attempts count, active user sessions,
// inactive users, 2FA stats). Admin only.
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const cacheKey = 'admin:security:stats'
    const data = await getOrSet(cacheKey, async () => {
      const now = new Date()
      const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)
      const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)

      // Fetch all security stats in parallel
      const [
        failedLogins24h,
        failedLogins7d,
        activeRefreshTokens,
        totalUsers,
        activeUsers,
        inactiveUsers,
        twoFactorEnabled,
        twoFactorDisabled,
        recentCriticalEvents,
        recentWarningEvents,
      ] = await Promise.all([
        // Failed login attempts (last 24h)
        db.securityEvent.count({
          where: {
            type: 'auth_failure',
            createdAt: { gte: oneDayAgo },
          },
        }),
        // Failed login attempts (last 7 days)
        db.securityEvent.count({
          where: {
            type: 'auth_failure',
            createdAt: { gte: sevenDaysAgo },
          },
        }),
        // Active refresh tokens (not expired, not revoked)
        db.refreshToken.count({
          where: {
            expiresAt: { gt: now },
            revokedAt: null,
          },
        }),
        // User counts
        db.authUser.count(),
        db.authUser.count({ where: { active: true } }),
        db.authUser.count({ where: { active: false } }),
        // 2FA stats
        db.authUser.count({ where: { twoFactorEnabled: true, active: true } }),
        db.authUser.count({ where: { twoFactorEnabled: false, active: true } }),
        // Recent critical security events
        db.securityEvent.count({
          where: { level: 'critical', createdAt: { gte: oneDayAgo } },
        }),
        // Recent warning security events
        db.securityEvent.count({
          where: { level: 'warning', createdAt: { gte: oneDayAgo } },
        }),
      ])

      return {
        failedLogins: {
          last24h: failedLogins24h,
          last7d: failedLogins7d,
        },
        sessions: {
          activeRefreshTokens,
        },
        users: {
          total: totalUsers,
          active: activeUsers,
          inactive: inactiveUsers,
          twoFactorEnabled,
          twoFactorDisabled,
        },
        events: {
          critical24h: recentCriticalEvents,
          warning24h: recentWarningEvents,
        },
        timestamp: now.toISOString(),
      }
    }, 30000) // Short TTL for security stats

    return cachedJson(data, request, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Admin Security GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch security stats', 500, msg.substring(0, 300))
  }
}

// ─── POST /api/admin/security ─────────────────────────────────
// Security actions based on `action` field. Admin only.
// Actions: terminate-sessions, reset-password
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json()
    const { action } = body

    if (!action) {
      return cachedError('action is required', 400)
    }

    switch (action) {
      case 'terminate-sessions': {
        const { userId } = body
        if (!userId) {
          return cachedError('userId is required for terminate-sessions', 400)
        }

        // Verify user exists
        const targetUser = await db.authUser.findUnique({ where: { id: userId } })
        if (!targetUser) {
          return cachedError('User not found', 404)
        }

        // Revoke all refresh tokens for the user
        const now = new Date()
        const result = await db.refreshToken.updateMany({
          where: {
            userId,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
          },
        })

        afterMutation('settings')

        // Log the action
        await db.activityLog.create({
          data: {
            userId: auth.user.userId,
            userName: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
            action: 'security_terminate_sessions',
            module: 'Admin',
            details: `Terminated ${result.count} session(s) for user ${targetUser.email}`,
          },
        }).catch(() => {})

        return NextResponse.json(
          { success: true, message: `${result.count} session(s) terminated for ${targetUser.email}`, terminatedCount: result.count },
          { headers: clearCacheHeaders() },
        )
      }

      case 'reset-password': {
        const { userId, newPassword } = body
        if (!userId || !newPassword) {
          return cachedError('userId and newPassword are required for reset-password', 400)
        }

        if (newPassword.length < 8) {
          return cachedError('Password must be at least 8 characters', 400)
        }

        // Verify user exists
        const targetUser = await db.authUser.findUnique({ where: { id: userId } })
        if (!targetUser) {
          return cachedError('User not found', 404)
        }

        // Hash new password
        const passwordHash = await bcrypt.hash(newPassword, 12)

        // Update password and invalidate all existing sessions
        const now = new Date()
        await Promise.all([
          db.authUser.update({
            where: { id: userId },
            data: { passwordHash },
          }),
          // Revoke all refresh tokens to force re-login
          db.refreshToken.updateMany({
            where: { userId, revokedAt: null },
            data: { revokedAt: now },
          }),
          // Invalidate any pending password resets
          db.passwordReset.updateMany({
            where: { userId, usedAt: null },
            data: { usedAt: now },
          }),
        ])

        afterMutation('settings')

        // Log the action
        await db.activityLog.create({
          data: {
            userId: auth.user.userId,
            userName: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
            action: 'security_reset_password',
            module: 'Admin',
            details: `Password reset for user ${targetUser.email}`,
          },
        }).catch(() => {})

        // Also create a security event
        await db.securityEvent.create({
          data: {
            type: 'password_reset',
            level: 'warning',
            userId,
            email: targetUser.email,
            details: `Admin ${auth.user.email} reset password for ${targetUser.email}`,
          },
        }).catch(() => {})

        return NextResponse.json(
          { success: true, message: `Password reset successfully for ${targetUser.email}` },
          { headers: clearCacheHeaders() },
        )
      }

      default:
        return cachedError(`Unknown action: ${action}. Valid actions: terminate-sessions, reset-password`, 400)
    }
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Admin Security POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to execute security action', 500, msg.substring(0, 300))
  }
}
