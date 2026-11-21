import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, requireDb, resolvePropertyId } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { notifyHub } from '@/lib/notify-hub'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * Priority rank for correct sort order. A plain `priority: 'desc'` orderBy is
 * alphabetical and puts emergency LAST (normal > low > high > emergency),
 * so severity ordering is applied in code.
 */
const PRIORITY_RANK: Record<string, number> = {
  emergency: 4,
  high: 3,
  normal: 2,
  low: 1,
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

    const propertyId = await resolvePropertyId(request)

    try {
    const { searchParams } = new URL(request.url)
    const status = searchParams.get('status')
    const priority = searchParams.get('priority')
    const category = searchParams.get('category')

    const cacheKey = propertyCacheKey(`work-orders:list:${status || ''}:${priority || ''}:${category || ''}`, propertyId)
    const data = await getOrSet(cacheKey, async () => {
      const where: Prisma.WorkOrderWhereInput = { propertyId }

      if (status) where.status = status
      if (priority) where.priority = priority
      if (category) where.category = category

      const workOrders = await db.workOrder.findMany({
        where,
        include: {
          room: {
            select: { id: true, number: true, floor: true, wing: true, type: { select: { name: true } } },
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        take: 500,
      })

      // Severity first (emergency on top), then newest
      workOrders.sort((a, b) =>
        (PRIORITY_RANK[b.priority] ?? 0) - (PRIORITY_RANK[a.priority] ?? 0)
        || b.createdAt.getTime() - a.createdAt.getTime(),
      )

      // Resolve assignee/reporter names — assignedTo may hold an Employee id
      const employeeIds = [
        ...new Set(workOrders.map((o) => o.assignedTo).filter((v): v is string => !!v)),
      ]
      const employees = employeeIds.length
        ? await db.employee.findMany({
            where: { id: { in: employeeIds }, propertyId },
            select: { id: true, firstName: true, lastName: true },
          })
        : []
      const nameMap = new Map(employees.map((e) => [e.id, `${e.firstName} ${e.lastName}`]))
      const enriched = workOrders.map((o) => ({
        ...o,
        assignedToName: o.assignedTo ? (nameMap.get(o.assignedTo) ?? o.assignedTo) : null,
      }))

      const summary = {
        total: enriched.length,
        open: enriched.filter((o) => o.status === 'open').length,
        assigned: enriched.filter((o) => o.status === 'assigned').length,
        inProgress: enriched.filter((o) => o.status === 'in_progress').length,
        completed: enriched.filter((o) => o.status === 'completed').length,
        closed: enriched.filter((o) => o.status === 'closed').length,
        emergency: enriched.filter((o) => o.priority === 'emergency' && o.status !== 'closed' && o.status !== 'completed').length,
      }

      return { workOrders: enriched, summary }
    }, 60_000)

    return cachedJson(data, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Work Orders API error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch work orders', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

    const propertyId = await resolvePropertyId(request)

    try {
    const body = await request.json()
    if (!body.title || typeof body.title !== 'string' || !body.title.trim()) {
      return cachedError('Title is required', 400)
    }
    const priority = ['emergency', 'high', 'normal', 'low'].includes(body.priority) ? body.priority : 'normal'
    const category = ['electrical', 'plumbing', 'hvac', 'furniture', 'painting', 'general'].includes(body.category) ? body.category : 'general'

    // Room must belong to this property (tenant scoping)
    if (body.roomId) {
      const room = await db.room.findFirst({ where: { id: body.roomId, propertyId }, select: { id: true } })
      if (!room) return cachedError('Room not found for this property', 404)
    }

    const workOrder = await withRetry(() =>
      db.workOrder.create({
      data: {
        propertyId,
          title: body.title.trim(),
          description: body.description || '',
          priority,
          status: 'open',
          category,
          roomId: body.roomId || null,
          assignedTo: body.assignedTo || null,
          reportedBy: body.reportedBy || `${auth.user.firstName} ${auth.user.lastName}`.trim(),
        },
      }),
    )

    afterMutation('work-orders')
    broadcastEvent('work_order:created', workOrder)

    // ── MICROSERVICES: maintenance alert through the notification hub —
    // engineering/maintenance sees new work orders live in the bell,
    // emergency/high priorities toast; degrades silently when down ──
    let woRoomNumber: string | null = null
    if (workOrder.roomId) {
      const woRoom = await db.room.findUnique({
        where: { id: workOrder.roomId },
        select: { number: true },
      }).catch(() => null)
      woRoomNumber = woRoom?.number ?? null
    }
    void notifyHub({
      propertyId,
      category: 'maintenance',
      severity: priority === 'emergency' ? 'error' : priority === 'high' ? 'warning' : 'info',
      title: `Work order · ${workOrder.title}`,
      message: `${category}${woRoomNumber ? ` · Room ${woRoomNumber}` : ''} · ${priority} priority${workOrder.assignedTo ? ` · assigned to ${workOrder.assignedTo}` : ' · unassigned'}`,
      action: { module: 'maintenance', subModule: 'work-orders' },
      dedupeKey: `wo:${workOrder.id}`,
      createdBy: workOrder.reportedBy ?? undefined,
    })
    return NextResponse.json({ workOrder }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Work Orders POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create work order', 500, msg.substring(0, 300))
  }
}
