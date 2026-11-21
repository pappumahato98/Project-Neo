import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { afterMutation, getOrSet, invalidateCache } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import type { Prisma } from '@prisma/client'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET /api/auth/users ──────────────────────────────────────
// List all AuthUser records (admin + gm). Supports search, pagination,
// role filter, and status filter. Returns user list with counts.
// GM users have view-only access (cannot create/modify users).
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

  try {
    const { searchParams } = new URL(request.url)
    const page = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10))
    const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get('pageSize') ?? '25', 10)))
    const skip = (page - 1) * pageSize
    const search = searchParams.get('search')?.trim()
    const role = searchParams.get('role')
    const status = searchParams.get('status') // 'active' | 'inactive'

    const cacheKey = `auth-users:list:${page}:${pageSize}:${search || ''}:${role || ''}:${status || ''}`
    const data = await getOrSet(cacheKey, async () => {
      const where: Prisma.AuthUserWhereInput = {}

      // Search filter (email, firstName, lastName)
      if (search) {
        where.OR = [
          { email: { contains: search } },
          { firstName: { contains: search } },
          { lastName: { contains: search } },
        ]
      }

      // Role filter
      if (role) {
        where.role = role
      }

      // Status filter
      if (status === 'active') {
        where.active = true
      } else if (status === 'inactive') {
        where.active = false
      }

      // GM users can only view, not modify — enforce read-only select
      const selectFields = {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        department: true,
        position: true,
        phone: true,
        active: true,
        twoFactorEnabled: true,
        lastLoginAt: true,
        createdAt: true,
        avatarUrl: true,
        _count: { select: { activityLogs: true } },
      }

      const [users, total, activeCount, inactiveCount, roleBreakdown] = await Promise.all([
        db.authUser.findMany({
          where,
          select: selectFields,
          orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
          skip,
          take: pageSize,
        }),
        db.authUser.count({ where }),
        db.authUser.count({ where: { active: true } }),
        db.authUser.count({ where: { active: false } }),
        db.authUser.groupBy({
          by: ['role'],
          _count: { role: true },
        }),
      ])

      const roleMap: Record<string, number> = {}
      for (const item of roleBreakdown) {
        roleMap[item.role] = item._count.role
      }

      return {
        users,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
        counts: { active: activeCount, inactive: inactiveCount, roleBreakdown: roleMap },
      }
    }, 15_000)  // 15s TTL — user list changes frequently

    return cachedJson(data, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('AuthUsers GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch users', 500, msg.substring(0, 300))
  }
}

// ─── POST /api/auth/users ─────────────────────────────────────
// Create new user (admin only). Hashes password with bcrypt.
// Default role: 'staff', active: true.
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json()
    const { email, password, firstName, lastName, role, department, position, phone } = body

    if (!email || !password || !firstName || !lastName) {
      return cachedError('email, password, firstName, and lastName are required', 400)
    }

    // Check if email already exists
    const existing = await db.authUser.findUnique({ where: { email: email.toLowerCase() } })
    if (existing) {
      return cachedError('A user with this email already exists', 409)
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, 12)

    const user = await db.authUser.create({
      data: {
        email: email.toLowerCase(),
        passwordHash,
        lastPasswordChangedAt: new Date(), // audit trail: when the password last changed
        firstName,
        lastName,
        role: role || 'staff',
        department: department || 'Management',
        position: position || 'Staff',
        phone: phone || null,
        active: true,
        twoFactorEnabled: false,
      },
    })

    // Invalidate all auth-users cache entries so list refreshes immediately
    invalidateCache(['auth-users'])
    afterMutation('settings')

    // Log the creation
    await db.activityLog.create({
      data: {
        userId: auth.user.userId,
        userName: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
        action: 'user_created',
        module: 'Admin',
        details: `Created user ${user.email} with role ${user.role}`,
      },
    }).catch(() => {})

    // Return user without passwordHash
    const { passwordHash: _ph, ...safeUser } = user
    return NextResponse.json({ user: safeUser }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('AuthUsers POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create user', 500, msg.substring(0, 300))
  }
}
