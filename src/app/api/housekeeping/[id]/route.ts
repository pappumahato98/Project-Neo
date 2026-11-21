import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET — Fetch single HK task ──────────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const task = await db.hkTask.findUnique({
      where: { id },
      include: {
        room: {
          select: {
            id: true, number: true, floor: true, wing: true, status: true,
            type: { select: { name: true, code: true } },
          },
        },
      },
    })
    if (!task) return cachedError('Task not found', 404)
    return cachedJson(task, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Housekeeping [id] GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch task', 500, msg.substring(0, 300))
  }
}

// ─── PATCH — Update HK task fields ────────────────────────────
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const body = await request.json()

    // Verify task exists and belongs to property
    const existing = await db.hkTask.findFirst({ where: { id, propertyId } })
    if (!existing) return cachedError('Task not found', 404)

    // Build update data from allowed fields
    const allowedFields = ['status', 'priority', 'assignedTo', 'inspectedBy', 'notes', 'taskType', 'estimatedMinutes', 'scheduledTime', 'completedTime'] as const
    const updateData: Record<string, unknown> = {}
    for (const field of allowedFields) {
      if (body[field] !== undefined) {
        if (field === 'scheduledTime' || field === 'completedTime') {
          updateData[field] = body[field] ? new Date(body[field]) : null
        } else {
          updateData[field] = body[field]
        }
      }
    }

    // Auto-set completedTime when status transitions to cleaned/inspected
    if (body.status === 'cleaned' || body.status === 'inspected') {
      if (!updateData.completedTime) updateData.completedTime = new Date()
    }

    const task = await db.hkTask.update({
      where: { id },
      data: updateData,
      include: {
        room: {
          select: {
            id: true, number: true, floor: true, wing: true, status: true,
            type: { select: { name: true, code: true } },
          },
        },
      },
    })

    // Auto-sync room status based on HK task status change (only if room is NOT occupied)
    if (body.status && existing.roomId) {
      const room = await db.room.findUnique({ where: { id: existing.roomId }, select: { id: true, status: true } })
      if (room && room.status !== 'occupied') {
        let newRoomStatus: string | null = null
        if (body.status === 'in_progress') newRoomStatus = 'cleaning'
        else if (body.status === 'cleaned') newRoomStatus = 'vacant_clean'
        else if (body.status === 'inspected') newRoomStatus = 'inspected'

        if (newRoomStatus && room.status !== newRoomStatus) {
          await db.room.update({ where: { id: room.id }, data: { status: newRoomStatus } })
        }
      }
    }

    afterMutation('rooms')
    broadcastEvent('hk-task:updated', task)
    return NextResponse.json(task, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Housekeeping [id] PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update task', 500, msg.substring(0, 300))
  }
}

// ─── DELETE — Delete HK task ──────────────────────────────────
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params

    const existing = await db.hkTask.findFirst({ where: { id, propertyId } })
    if (!existing) return cachedError('Task not found', 404)

    await db.hkTask.delete({ where: { id } })

    afterMutation('rooms')
    broadcastEvent('hk-task:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Housekeeping [id] DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete task', 500, msg.substring(0, 300))
  }
}
