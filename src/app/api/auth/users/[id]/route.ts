import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { afterMutation, invalidateCache } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { isSuperAdmin, SUPER_ADMIN_EMAILS } from '@/lib/auth/super-admins'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET /api/auth/users/[id] ─────────────────────────────────
// Get single user with activity log count. Admin + gm (view access).
export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

  try {
    const { id } = await params
    const user = await db.authUser.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        department: true,
        position: true,
        phone: true,
        dateOfBirth: true,
        gender: true,
        address: true,
        city: true,
        country: true,
        nationality: true,
        idType: true,
        idNumber: true,
        avatarUrl: true,
        twoFactorEnabled: true,
        active: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { activityLogs: true, refreshTokens: true } },
      },
    })

    if (!user) {
      return cachedError('User not found', 404)
    }

    return cachedJson({ user }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('AuthUser GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch user', 500, msg.substring(0, 300))
  }
}

// ─── PATCH /api/auth/users/[id] ───────────────────────────────
// Update user fields. Admin only.
// Super admin emails cannot have their role downgraded or be deactivated.
// Uses centralized config from @/lib/auth/super-admins.

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const { id } = await params
    const body = await request.json()

    // Verify user exists
    const existing = await db.authUser.findUnique({ where: { id } })
    if (!existing) {
      return cachedError('User not found', 404)
    }

    // Protect super admin emails from role downgrade or deactivation
    const isTargetSuperAdmin = isSuperAdmin(existing.email ?? '')
    if (isTargetSuperAdmin) {
      if (body.role !== undefined && body.role !== 'admin') {
        return cachedError('Cannot downgrade role for super administrator', 403)
      }
      if (body.active !== undefined && body.active === false) {
        return cachedError('Cannot deactivate super administrator', 403)
      }
    }

    // Build update data — only allow specific fields
    const data: Record<string, unknown> = {}
    if (body.role !== undefined) data.role = body.role
    if (body.department !== undefined) data.department = body.department
    if (body.position !== undefined) data.position = body.position
    if (body.firstName !== undefined) data.firstName = body.firstName
    if (body.lastName !== undefined) data.lastName = body.lastName
    if (body.phone !== undefined) data.phone = body.phone
    if (body.active !== undefined) data.active = body.active
    if (body.twoFactorEnabled !== undefined) data.twoFactorEnabled = body.twoFactorEnabled

    const user = await db.authUser.update({
      where: { id },
      data,
    })

    // Invalidate all auth-users cache entries so list refreshes immediately
    invalidateCache(['auth-users'])
    afterMutation('settings')

    // Log the update
    await db.activityLog.create({
      data: {
        userId: auth.user.userId,
        userName: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
        action: 'user_updated',
        module: 'Admin',
        details: `Updated user ${user.email}: ${Object.keys(data).join(', ')}`,
      },
    }).catch(() => {})

    // Return user without passwordHash
    const { passwordHash: _ph, ...safeUser } = user
    return NextResponse.json({ user: safeUser }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('AuthUser PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update user', 500, msg.substring(0, 300))
  }
}

// ─── DELETE /api/auth/users/[id] ──────────────────────────────
// Deactivate user (set active: false). Admin only. Cannot deactivate self.
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const { id } = await params

    // Cannot deactivate yourself
    if (id === auth.user.userId) {
      return cachedError('Cannot deactivate your own account', 400)
    }

    // Verify user exists
    const existing = await db.authUser.findUnique({ where: { id } })
    if (!existing) {
      return cachedError('User not found', 404)
    }

    // Protect super admin emails from deactivation
    if (SUPER_ADMIN_EMAILS.has(existing.email?.toLowerCase() ?? '')) {
      return cachedError('Cannot deactivate super administrator', 403)
    }

    if (!existing.active) {
      return cachedError('User is already deactivated', 400)
    }

    // Deactivate user
    const user = await db.authUser.update({
      where: { id },
      data: { active: false },
    })

    // Invalidate all auth-users cache entries so list refreshes immediately
    invalidateCache(['auth-users'])
    afterMutation('settings')

    // Log the deactivation
    await db.activityLog.create({
      data: {
        userId: auth.user.userId,
        userName: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
        action: 'user_deactivated',
        module: 'Admin',
        details: `Deactivated user ${user.email}`,
      },
    }).catch(() => {})

    return NextResponse.json({ success: true, userId: id }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('AuthUser DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to deactivate user', 500, msg.substring(0, 300))
  }
}
