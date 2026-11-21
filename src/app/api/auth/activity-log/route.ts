import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { getOrSet } from '@/lib/cache'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/auth/activity-log — Fetch activity log
// Users can only see their own logs; admins can see all or filter by userId
export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

  try {
    const { searchParams } = new URL(req.url)
    const limit = parseInt(searchParams.get('limit') ?? '50', 10)
    const module_ = searchParams.get('module')

    // Non-admin users can only see their own logs
    // Admins can optionally pass userId to view another user's logs
    let userId: string
    if (auth.user.role === 'admin' && searchParams.get('userId')) {
      userId = searchParams.get('userId')!
    } else {
      userId = auth.user.userId
    }

    const cacheKey = `activity-log:list:${userId}:${limit}:${module_ || 'all'}`
    const data = await getOrSet(cacheKey, async () => {
      const where: Record<string, unknown> = { userId }
      if (module_ && module_ !== 'all') {
        where.module = module_
      }

      const todayStart = new Date()
      todayStart.setHours(0, 0, 0, 0)

      // Fetch logs, summary stats, and distinct modules in parallel
      const [logs, totalCount, loginCount, todayCount, allLogs] = await Promise.all([
        db.activityLog.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          take: Math.min(limit, 200),
        }),
        db.activityLog.count({ where: { userId } }),
        db.activityLog.count({
          where: { userId, action: 'Login' },
        }),
        db.activityLog.count({
          where: {
            userId,
            createdAt: { gte: todayStart },
          },
        }),
        db.activityLog.findMany({
          where: { userId },
          select: { module: true },
          distinct: ['module'],
        }),
      ])
      const modules = allLogs.map((l) => l.module)

      return {
        logs,
        stats: { total: totalCount, logins: loginCount, today: todayCount },
        modules,
      }
    }, 60000)

    return NextResponse.json(data)
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Fetch activity log error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// POST /api/auth/activity-log — Log an activity
// Uses session-derived userId; ignores any userId in the body
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

  try {
    const body = await req.json()
    const { action, module, details, ipAddress } = body

    if (!action) {
      return NextResponse.json(
        { error: 'action is required' },
        { status: 400 }
      )
    }

    // Tenant stamp from the VALIDATED x-property-id header (requireAuth
    // enforces tenant isolation on it) — never from the client body.
    // Lets module-usage entries (e.g. "user opened the Revenue module")
    // appear in property-scoped views like Operations → User Activity.
    const propertyId = req.headers.get('x-property-id') || null

    const log = await db.activityLog.create({
      data: {
        userId: auth.user.userId || 'system', // Session-derived, not from body; fallback prevents Prisma validation error
        userName: `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email,
        action,
        module: module ?? 'General',
        details: details ?? null,
        ipAddress: ipAddress ?? null,
        ...(propertyId ? { propertyId } : {}),
      },
    })

    return NextResponse.json({ log }, { status: 201 })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Create activity log error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}