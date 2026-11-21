import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)
    const room = await db.room.findUnique({
      where: { id },
      include: {
        type: true,
        property: true,
        reservations: {
          select: {
            id: true, confirmationNo: true, checkIn: true, checkOut: true,
            roomRate: true, adults: true, children: true, source: true,
            guest: { select: { id: true, firstName: true, lastName: true, vipLevel: true, phone: true, nationality: true } },
          },
          where: { status: { in: ['confirmed', 'checked_in'] } },
          orderBy: { checkIn: 'desc' },
          take: 1,
        },
      },
    })
    if (!room || room.propertyId !== propertyId) {
      return cachedError('Room not found', 404)
    }
    return cachedJson({ room }, request, { tier: 'medium' })
  } catch (error) {
    console.error('Room GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch room', 500, msg.substring(0, 300))
  }
}

// ─── Valid room status transitions ──────────────────────────────
// Each key maps to the set of statuses from which transition is allowed.
const VALID_TRANSITIONS: Record<string, Set<string>> = {
  occupied: new Set(['vacant_clean', 'inspected', 'on_change']),       // check-in
  vacant_dirty: new Set(['occupied', 'cleaning', 'out_of_order', 'on_change']), // checkout / maintenance found
  cleaning: new Set(['vacant_dirty']),                                   // HK starts cleaning
  inspected: new Set(['cleaning']),                                      // HK completes, awaits inspection
  vacant_clean: new Set(['inspected', 'on_change', 'out_of_order']),     // inspection pass / maintenance done
  out_of_order: new Set(['vacant_clean', 'vacant_dirty', 'cleaning', 'inspected']), // maintenance issue
  out_of_inventory: new Set(['vacant_clean']),                            // back from inventory
  on_change: new Set(['occupied', 'vacant_clean', 'vacant_dirty']),      // room change in progress
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)
    const body = await request.json()
    const { status, force } = body

    const room = await db.room.findUnique({ where: { id } })
    if (!room || room.propertyId !== propertyId) {
      return cachedError('Room not found', 404)
    }

    // ── Validate status transition ──
    if (status !== undefined && status !== room.status) {
      const allowedFrom = VALID_TRANSITIONS[status]
      if (!force && allowedFrom && !allowedFrom.has(room.status)) {
        return cachedError(
          `Invalid status transition: ${room.status} → ${status}. Current room status "${room.status}" cannot transition to "${status}". Use force=true to override.`,
          409,
        )
      }

      // Prevent setting to 'occupied' if no checked_in reservation exists (unless forced)
      if (status === 'occupied' && !force) {
        const activeRes = await db.reservation.findFirst({
          where: { roomId: id, status: 'checked_in' },
        })
        if (!activeRes) {
          return cachedError(
            `Cannot set room to "occupied" — no checked-in reservation found for room ${room.number}. Check in the guest first or use force=true.`,
            409,
          )
        }
      }

      // Prevent changing away from 'occupied' if a checked_in reservation exists (unless forced)
      if (room.status === 'occupied' && status !== 'occupied' && !force) {
        const activeRes = await db.reservation.findFirst({
          where: { roomId: id, status: 'checked_in' },
        })
        if (activeRes) {
          return cachedError(
            `Cannot change room ${room.number} from "occupied" — an active checked-in guest exists. Check out the guest first or use force=true.`,
            409,
          )
        }
      }
    }

    const allowedUpdateFields = ['number', 'typeId', 'floor', 'wing', 'view', 'notes', 'status']
    const updateData: Record<string, unknown> = {}
    for (const field of allowedUpdateFields) {
      if (body[field] !== undefined) updateData[field] = body[field]
    }
    // Note: force is only for validation, not stored in DB

    const updated = await withRetry(() =>
      db.room.update({
        where: { id },
        data: updateData,
        include: {
          type: true,
          property: true,
          reservations: {
            select: {
              id: true, confirmationNo: true, checkIn: true, checkOut: true,
            roomRate: true, adults: true, children: true, source: true,
            guest: { select: { id: true, firstName: true, lastName: true, vipLevel: true, phone: true, nationality: true } },
          },
          where: { status: { in: ['confirmed', 'checked_in'] } },
          orderBy: { checkIn: 'desc' },
          take: 1,
          },
        },
      }),
    )

    // ── Auto-create HK task when room is manually set to vacant_dirty ──
    if (updateData.status === 'vacant_dirty' && room.status !== 'vacant_dirty') {
      try {
        await db.hkTask.create({
          data: {
            roomId: id,
            taskType: 'deep_clean',
            status: 'pending',
            priority: 'normal',
            scheduledTime: new Date(),
            notes: `Auto-created: Room ${room.number} set to dirty manually`,
            propertyId,
          },
        })
      } catch (hkErr) {
        console.error('Failed to auto-create HK task on manual dirty status:', hkErr)
      }
    }

    // ── Auto-create HK task when room is sent for cleaning without one ──
    // "Send for Cleaning" (vacant_dirty → cleaning) used to only flip the room
    // status; if no open task existed (e.g. seeded dirty rooms), the HK board
    // then showed the room as cleaning with every menu action disabled. Create
    // an in_progress task so attendants can act on it immediately.
    if (updateData.status === 'cleaning' && room.status !== 'cleaning') {
      try {
        const openTask = await db.hkTask.findFirst({
          where: { roomId: id, status: { in: ['pending', 'assigned', 'in_progress'] } },
          select: { id: true },
        })
        if (!openTask) {
          await db.hkTask.create({
            data: {
              roomId: id,
              taskType: 'deep_clean',
              status: 'in_progress',
              priority: 'normal',
              scheduledTime: new Date(),
              notes: `Auto-created: Room ${room.number} sent for cleaning`,
              propertyId,
            },
          })
        }
      } catch (hkErr) {
        console.error('Failed to auto-create HK task on send-for-cleaning:', hkErr)
      }
    }

    // ── Log the status change to activity log ──
    if (updateData.status !== undefined && updateData.status !== room.status) {
      try {
        const userId = auth.user?.userId || 'system'
        await db.activityLog.create({
          data: {
            userId,
            userName: auth.user ? `${auth.user.firstName} ${auth.user.lastName}` : 'System',
            action: 'room_status_change',
            module: 'rooms',
            details: `Room ${room.number}: ${room.status} → ${updateData.status}${updateData.notes ? ` (${updateData.notes})` : ''}${force ? ' [FORCED]' : ''}`,
          },
        })
      } catch (logErr) {
        console.error('Failed to log room status change:', logErr)
      }
    }

    // Room status may have changed + an HK task may have been created —
    // invalidate the housekeeping cache alongside rooms.
    afterMutation('rooms')
    afterMutation('housekeeping')
    return NextResponse.json({ room: updated }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Room PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update room', 500, msg.substring(0, 300))
  }
}
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)

    const room = await db.room.findUnique({ where: { id } })
    if (!room || room.propertyId !== propertyId) {
      return cachedError('Room not found', 404)
    }

    await withRetry(() => db.room.delete({ where: { id } }))
    afterMutation('rooms')
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Room DELETE error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete room', 500, msg.substring(0, 300))
  }
}
