import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { getOrSet } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError } from '@/lib/api-response'
import type { Prisma } from '@prisma/client'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET /api/admin/audit-logs ────────────────────────────────
// List activity logs with filtering (userId, action, dateFrom, dateTo, search).
// Pagination support. Admin only.
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const { searchParams } = new URL(request.url)
    const page = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10))
    const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get('pageSize') ?? '25', 10)))
    const skip = (page - 1) * pageSize
    const userId = searchParams.get('userId')
    const action = searchParams.get('action')
    const dateFrom = searchParams.get('dateFrom')
    const dateTo = searchParams.get('dateTo')
    const search = searchParams.get('search')?.trim()

    const cacheKey = `admin:audit-logs:${page}:${pageSize}:${userId || ''}:${action || ''}:${dateFrom || ''}:${dateTo || ''}:${search || ''}`
    const data = await getOrSet(cacheKey, async () => {
      const where: Prisma.ActivityLogWhereInput = {}

      // User filter
      if (userId) {
        where.userId = userId
      }

      // Action filter
      if (action) {
        where.action = action
      }

      // Date range filter
      if (dateFrom || dateTo) {
        where.createdAt = {
          ...(dateFrom ? { gte: new Date(dateFrom) } : {}),
          ...(dateTo ? { lte: new Date(dateTo + 'T23:59:59.999Z') } : {}),
        }
      }

      // Search filter (userName, action, module, details)
      if (search) {
        where.OR = [
          { userName: { contains: search } },
          { action: { contains: search } },
          { module: { contains: search } },
          { details: { contains: search } },
        ]
      }

      const [logs, total] = await Promise.all([
        db.activityLog.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip,
          take: pageSize,
          include: {
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                role: true,
              },
            },
          },
        }),
        db.activityLog.count({ where }),
      ])

      // Get distinct actions and modules for filter dropdowns
      const [actions, modules] = await Promise.all([
        db.activityLog.findMany({
          select: { action: true },
          distinct: ['action'],
          orderBy: { action: 'asc' },
          take: 100,
        }),
        db.activityLog.findMany({
          select: { module: true },
          distinct: ['module'],
          orderBy: { module: 'asc' },
          take: 100,
        }),
      ])

      return {
        logs,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
        filters: {
          actions: actions.map((a) => a.action),
          modules: modules.map((m) => m.module),
        },
      }
    }, 60000)

    return cachedJson(data, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Admin AuditLogs GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch audit logs', 500, msg.substring(0, 300))
  }
}
