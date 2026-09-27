import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'

// ─── Valid room status transitions ──────────────────────────────
const VALID_TRANSITIONS: Record<string, Set<string>> = {
  occupied: new Set(['vacant_clean', 'inspected', 'on_change']),
  vacant_dirty: new Set(['occupied', 'cleaning', 'out_of_order', 'on_change']),
  cleaning: new Set(['vacant_dirty']),
  inspected: new Set(['cleaning']),
  vacant_clean: new Set(['inspected', 'on_change', 'out_of_order']),
  out_of_order: new Set(['vacant_clean', 'vacant_dirty', 'cleaning', 'inspected']),
  out_of_inventory: new Set(['vacant_clean']),
  on_change: new Set(['occupied', 'vacant_clean', 'vacant_dirty']),
}

// GET: Reconcile all room statuses with active reservations
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    const [rooms, activeReservations] = await Promise.all([
      db.room.findMany({ where: { propertyId }, select: { id: true, number: true, status: true } }),
      db.reservation.findMany({
        where: { propertyId, status: 'checked_in' },
        select: { roomId: true },
      }),
    ])

    const occupiedRoomIds = new Set(activeReservations.map(r => r.roomId).filter(Boolean))
    const discrepancies: Array<{ id: string; number: string; currentStatus: string; expectedStatus: string }> = []

    for (const room of rooms) {
      const hasGuest = occupiedRoomIds.has(room.id)
      if (room.status === 'occupied' && !hasGuest) {
        discrepancies.push({ id: room.id, number: room.number, currentStatus: room.status, expectedStatus: 'vacant_dirty' })
      } else if (room.status !== 'occupied' && room.status !== 'out_of_order' && room.status !== 'out_of_inventory' && hasGuest) {
        discrepancies.push({ id: room.id, number: room.number, currentStatus: room.status, expectedStatus: 'occupied' })
      }
    }

    return cachedJson({
      totalRooms: rooms.length,
      occupiedByReservations: occupiedRoomIds.size,
      discrepancies,
      summary: {
        vacant_clean: rooms.filter(r => r.status === 'vacant_clean').length,
        vacant_dirty: rooms.filter(r => r.status === 'vacant_dirty').length,
        occupied: rooms.filter(r => r.status === 'occupied').length,
        cleaning: rooms.filter(r => r.status === 'cleaning').length,
        inspected: rooms.filter(r => r.status === 'inspected').length,
        out_of_order: rooms.filter(r => r.status === 'out_of_order').length,
        on_change: rooms.filter(r => r.status === 'on_change').length,
      },
    }, req, { tier: 'short' })
  } catch (error) {
    console.error('Room status GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to check room status', 500, msg.substring(0, 300))
  }
}

// PUT: Update room status with validation and reconciliation
export async function PUT(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    const body = await req.json()
    const { roomId, status, reason, force } = body

    if (!roomId || !status) {
      return cachedError('roomId and status are required', 400)
    }

    const room = await db.room.findUnique({ where: { id: roomId } })
    if (!room || room.propertyId !== propertyId) {
      return cachedError('Room not found', 404)
    }

    // Validate status value
    const validStatuses = ['vacant_clean', 'vacant_dirty', 'occupied', 'cleaning', 'inspected', 'out_of_order', 'out_of_inventory', 'on_change']
    if (!validStatuses.includes(status)) {
      return cachedError(`Invalid status "${status}". Valid statuses: ${validStatuses.join(', ')}`, 400)
    }

    // Validate transition (unless force)
    if (status !== room.status && !force) {
      const allowedFrom = VALID_TRANSITIONS[status]
      if (allowedFrom && !allowedFrom.has(room.status)) {
        return cachedError(
          `Invalid transition: ${room.status} → ${status}. Allowed from: ${[...allowedFrom].join(', ')}. Use force=true to override.`,
          409,
        )
      }

      // Prevent setting occupied without checked_in reservation
      if (status === 'occupied') {
        const activeRes = await db.reservation.findFirst({
          where: { roomId, status: 'checked_in' },
        })
        if (!activeRes) {
          return cachedError(
            `Cannot set room to "occupied" — no checked-in reservation for room ${room.number}. Check in first or use force=true.`,
            409,
          )
        }
      }

      // Prevent changing from occupied with active guest
      if (room.status === 'occupied' && status !== 'occupied') {
        const activeRes = await db.reservation.findFirst({
          where: { roomId, status: 'checked_in' },
        })
        if (activeRes) {
          return cachedError(
            `Cannot change room ${room.number} from "occupied" — active guest exists. Check out first or use force=true.`,
            409,
          )
        }
      }
    }

    // Update room status
    const updated = await withRetry(() =>
      db.room.update({
        where: { id: roomId },
        data: { status },
        include: {
          type: { select: { id: true, name: true, code: true } },
        },
      })
    )

    // Auto-create HK task when setting to vacant_dirty
    if (status === 'vacant_dirty' && room.status !== 'vacant_dirty') {
      try {
        await db.hkTask.create({
          data: {
            roomId,
            taskType: 'scheduled_clean',
            status: 'pending',
            priority: 'normal',
            scheduledTime: new Date(),
            notes: `Auto-created: Room ${room.number} set to dirty${reason ? ` — ${reason}` : ''}`,
          },
        })
      } catch (hkErr) {
        console.error('Failed to auto-create HK task:', hkErr)
      }
    }

    // Log activity
    try {
      const userId = (auth as { userId?: string }).userId || 'system'
      await db.activityLog.create({
        data: {
          userId,
          userName: 'System',
          action: 'room_status_change',
          module: 'rooms',
          details: `Room ${room.number}: ${room.status} → ${status}${reason ? ` (${reason})` : ''}${force ? ' [FORCED]' : ''}`,
        },
      })
    } catch (logErr) {
      console.error('Failed to log activity:', logErr)
    }

    afterMutation('rooms')
    return NextResponse.json(
      { room: updated, previousStatus: room.status },
      { headers: clearCacheHeaders() },
    )
  } catch (error) {
    console.error('Room status PUT error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update room status', 500, msg.substring(0, 300))
  }
}
