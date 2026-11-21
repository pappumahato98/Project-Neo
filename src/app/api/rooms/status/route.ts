import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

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

const VALID_STATUSES = ['vacant_clean', 'vacant_dirty', 'occupied', 'cleaning', 'inspected', 'out_of_order', 'out_of_inventory', 'on_change']

// GET: Reconcile all room statuses with active reservations
export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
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
// Supports both single update { roomId, status } and bulk { rooms: [{ roomId, status }] }
export const PUT = withModuleResilience(PUTHandler)

async function PUTHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    const body = await req.json()

    // ── Determine if bulk or single ──
    const isBulk = Array.isArray(body.rooms)
    const items: Array<{ roomId: string; status: string; reason?: string; force?: boolean }> = isBulk
      ? body.rooms
      : [{ roomId: body.roomId, status: body.status, reason: body.reason, force: body.force }]

    // ── Validate all items ──
    for (const item of items) {
      if (!item.roomId || !item.status) {
        return cachedError('roomId and status are required for each room', 400)
      }
      if (!VALID_STATUSES.includes(item.status)) {
        return cachedError(`Invalid status "${item.status}". Valid statuses: ${VALID_STATUSES.join(', ')}`, 400)
      }
    }

    // ── Process all updates ──
    const results = await Promise.all(
      items.map(async (item) => {
        try {
          const { roomId, status, reason, force } = item

          const room = await db.room.findUnique({ where: { id: roomId } })
          if (!room || room.propertyId !== propertyId) {
            return { roomId, success: false, error: 'Room not found' }
          }

          // Validate transition (unless force)
          if (status !== room.status && !force) {
            const allowedFrom = VALID_TRANSITIONS[status]
            if (allowedFrom && !allowedFrom.has(room.status)) {
              return {
                roomId,
                success: false,
                error: `Invalid transition: ${room.status} → ${status}. Use force=true to override.`,
              }
            }

            // Prevent setting occupied without checked_in reservation
            if (status === 'occupied') {
              const activeRes = await db.reservation.findFirst({
                where: { roomId, status: 'checked_in' },
              })
              if (!activeRes) {
                return {
                  roomId,
                  success: false,
                  error: `Cannot set room to "occupied" — no checked-in reservation. Use force=true.`,
                }
              }
            }

            // Prevent changing from occupied with active guest
            if (room.status === 'occupied' && status !== 'occupied') {
              const activeRes = await db.reservation.findFirst({
                where: { roomId, status: 'checked_in' },
              })
              if (activeRes) {
                return {
                  roomId,
                  success: false,
                  error: `Cannot change from "occupied" — active guest exists. Use force=true.`,
                }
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
                  taskType: 'deep_clean',
                  status: 'pending',
                  priority: 'normal',
                  scheduledTime: new Date(),
                  notes: `Auto-created: Room ${room.number} set to dirty${reason ? ` — ${reason}` : ''}`,
                  propertyId,
                },
              })
            } catch (hkErr) {
              console.error('Failed to auto-create HK task:', hkErr)
            }
          }

          // Log activity
          try {
            const userId = auth.user?.userId || 'system'
            await db.activityLog.create({
              data: {
                userId,
                userName: auth.user ? `${auth.user.firstName} ${auth.user.lastName}` : 'System',
                action: 'room_status_change',
                module: 'rooms',
                details: `Room ${room.number}: ${room.status} → ${status}${reason ? ` (${reason})` : ''}${force ? ' [FORCED]' : ''}`,
              },
            })
          } catch (logErr) {
            console.error('Failed to log activity:', logErr)
          }

          return { roomId, success: true, room: updated, previousStatus: room.status }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          return { roomId: item.roomId, success: false, error: msg.substring(0, 300) }
        }
      })
    )

    // Room statuses changed + HK tasks may have been created — invalidate
    // the housekeeping cache alongside rooms.
    afterMutation('rooms')
    afterMutation('housekeeping')

    // For single update, maintain backward compatibility
    if (!isBulk) {
      const result = results[0]
      if (!result.success) {
        return cachedError(result.error || 'Failed to update room status', 409)
      }
      return NextResponse.json(
        { room: result.room, previousStatus: result.previousStatus },
        { headers: clearCacheHeaders() },
      )
    }

    // For bulk update, return array of results
    return NextResponse.json(
      { results },
      { headers: clearCacheHeaders() },
    )
  } catch (error) {
    console.error('Room status PUT error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update room status', 500, msg.substring(0, 300))
  }
}
