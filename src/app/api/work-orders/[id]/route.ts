import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

    const propertyId = await resolvePropertyId(request)

    try {
    const { id } = await params
    const workOrder = await db.workOrder.findFirst({ where: { id, propertyId },
      include: {
        room: {
          select: { id: true, number: true, floor: true, wing: true, type: { select: { name: true } } },
        },
      },
    })

    if (!workOrder) {
      return cachedError('Work order not found', 404)
    }

    return cachedJson({ workOrder }, request, { tier: 'medium' })
  } catch (error) {
    console.error('Work Order GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch work order', 500, msg.substring(0, 300))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

    const propertyId = await resolvePropertyId(request)

    try {
    const { id } = await params
    const body = await request.json()

    // Tenant scoping + status-transition validation
    const existing = await db.workOrder.findFirst({ where: { id, propertyId }, select: { status: true } })
    if (!existing) return cachedError('Work order not found', 404)

    const ALLOWED_TRANSITIONS: Record<string, string[]> = {
      open: ['assigned', 'in_progress', 'cancelled', 'closed'],
      assigned: ['in_progress', 'open', 'cancelled', 'closed'],
      in_progress: ['completed', 'cancelled'],
      completed: ['closed'],
      closed: [],
      cancelled: [],
    }
    if (body.status && body.status !== existing.status) {
      const allowed = ALLOWED_TRANSITIONS[existing.status] ?? []
      if (!allowed.includes(body.status)) {
        return cachedError(`Invalid transition: ${existing.status} → ${body.status}`, 409)
      }
    }

    const data: Record<string, unknown> = {}
    if (body.status) data.status = body.status
    if (body.title) data.title = body.title
    if (body.description !== undefined) data.description = body.description
    if (body.priority) data.priority = body.priority
    if (body.category) data.category = body.category
    if (body.assignedTo !== undefined) data.assignedTo = body.assignedTo
    // Completing stamps the timestamp server-side
    if (body.status === 'completed') data.completedAt = new Date()
    else if (body.completedAt) data.completedAt = new Date(body.completedAt)

    const workOrder = await withRetry(() =>
      db.workOrder.update({
        where: { id },
        data,
        include: {
          room: {
            select: { id: true, number: true, floor: true, wing: true, type: { select: { name: true } } },
          },
        },
      }),
    )

    afterMutation('work-orders')
    broadcastEvent('work_order:updated', workOrder)
    return NextResponse.json({ workOrder }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Work Order PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update work order', 500, msg.substring(0, 300))
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

    const propertyId = await resolvePropertyId(request)

    try {
    const { id } = await params
    // Tenant scoping — can only delete work orders of this property
    const existing = await db.workOrder.findFirst({ where: { id, propertyId }, select: { id: true } })
    if (!existing) return cachedError('Work order not found', 404)
    await withRetry(() => db.workOrder.delete({ where: { id } }))
    afterMutation('work-orders')
    broadcastEvent('work_order:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Work Order DELETE error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete work order', 500, msg.substring(0, 300))
  }
}
