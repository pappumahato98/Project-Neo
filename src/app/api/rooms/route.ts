import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, withPoolRetry, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// Allow up to 60s on Vercel (Hobby plan default is 10s — this prevents timeouts)
export const maxDuration = 60

export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    // ── Property isolation: scope ALL queries to the active property ──
    const propertyId = await resolvePropertyId(req)
    const data = await getOrSet(propertyCacheKey('rooms:list', propertyId), async () => {

    // ─── Batch ALL independent queries in parallel ───────────
    const [property, rooms, statusBreakdown, roomTypes, restrictions, activeReservations] = await withPoolRetry(() => Promise.all([
      // Property (for optional filtering)
      db.property.findUnique({ where: { id: propertyId } }),
      // Rooms with type info (scoped to active property)
      db.room.findMany({
        where: { propertyId },
        include: {
          type: { select: { id: true, name: true, code: true, baseOccupancy: true, maxOccupancy: true, bedConfig: true, areaSqFt: true, view: true, amenities: true } },
        },
        orderBy: [{ floor: 'asc' }, { number: 'asc' }],
      }),
      // Status breakdown (scoped to active property)
      db.room.groupBy({
        by: ['status'],
        where: { propertyId },
        _count: { status: true },
      }),
      // Room types with counts and rates (scoped to active property)
      db.roomType.findMany({
        where: { active: true, propertyId },
        include: {
          rooms: { select: { id: true } },
          ratePlans: { where: { active: true }, select: { id: true, name: true, code: true, baseRate: true, channel: true } },
        },
        orderBy: { sortOrder: 'asc' },
      }),
      // Restrictions for next 14 days (scoped to active property)
      db.roomRestriction.findMany({
        where: {
          propertyId,
          date: { gte: new Date(), lte: new Date(Date.now() + 13 * 24 * 60 * 60 * 1000) },
        },
        include: { roomType: { select: { id: true, name: true, code: true } } },
        orderBy: [{ date: 'asc' }, { roomTypeId: 'asc' }],
      }),
      // Active reservations — fetch all checked_in (scoped to active property)
      db.reservation.findMany({
        where: { status: 'checked_in', propertyId },
        include: {
          guest: { select: { id: true, firstName: true, lastName: true, vipLevel: true, phone: true, nationality: true } },
        },
        take: 500,
      }),
    ]))

    // Build a map of roomId -> reservation+guest
    const reservationMap = new Map<string, typeof activeReservations[0]>()
    for (const res of activeReservations) {
      if (res.roomId) reservationMap.set(res.roomId, res)
    }

    // ─── Reconcile room statuses with actual reservation state ────
    // A room should ONLY be 'occupied' if there's an active checked_in reservation.
    // After checkout, room should be 'vacant_dirty' (needs housekeeping).
    const roomsToUpdate: { id: string; status: string }[] = []

    for (const room of rooms) {
      // Normalize the legacy seed status 'dirty' → the valid 'vacant_dirty'
      // so every consumer (check-in pickers, RoomBoard, HK board) understands
      // the room state.
      if (room.status === 'dirty') {
        room.status = 'vacant_dirty'
        roomsToUpdate.push({ id: room.id, status: 'vacant_dirty' })
      }

      const hasActiveGuest = reservationMap.has(room.id)

      if (room.status === 'occupied' && !hasActiveGuest) {
        // Room marked occupied but no checked-in guest → needs cleaning
        roomsToUpdate.push({ id: room.id, status: 'vacant_dirty' })
      } else if (
        room.status !== 'occupied' &&
        room.status !== 'out_of_order' &&
        room.status !== 'out_of_inventory' &&
        hasActiveGuest
      ) {
        // Room not occupied but has checked-in guest → mark occupied
        roomsToUpdate.push({ id: room.id, status: 'occupied' })
      }
    }

    // Apply reconciled statuses in batch (only if discrepancies found)
    if (roomsToUpdate.length > 0) {
      console.log(`[rooms:reconcile] Fixing ${roomsToUpdate.length} stale room status(es)`)
      await Promise.all(
        roomsToUpdate.map(r =>
          db.room.update({ where: { id: r.id }, data: { status: r.status } })
        )
      )
    }

    // Apply reconciled statuses to the in-memory data too
    for (const update of roomsToUpdate) {
      const room = rooms.find(r => r.id === update.id)
      if (room) room.status = update.status
    }

    // Re-compute status breakdown after reconciliation
    const statusMap: Record<string, number> = {}
    for (const room of rooms) {
      statusMap[room.status] = (statusMap[room.status] || 0) + 1
    }

    // Floor + wing lists
    const floors = [...new Set(rooms.map(r => r.floor))].sort()
    const wings = [...new Set(rooms.filter(r => r.wing).map(r => r.wing!))].sort()

    // Enrich rooms with guest data
    const enrichedRooms = rooms.map(room => {
      const res = reservationMap.get(room.id)
      return {
        ...room,
        guest: res?.guest || null,
        reservation: res
          ? {
              id: res.id,
              confirmationNo: res.confirmationNo,
              checkIn: res.checkIn,
              checkOut: res.checkOut,
              roomRate: res.roomRate,
              adults: res.adults,
              children: res.children,
              source: res.source,
            }
          : null,
      }
    })

    // Summary stats
    const totalRooms = rooms.length
    const occupied = statusMap['occupied'] || 0
    const vacantClean = statusMap['vacant_clean'] || 0
    const inspected = statusMap['inspected'] || 0
    const available = vacantClean + inspected
    const outOfOrder = statusMap['out_of_order'] || 0
    const dirty = (statusMap['vacant_dirty'] || 0) + (statusMap['cleaning'] || 0) + (statusMap['on_change'] || 0)
    const occupancyRate = totalRooms > 0 ? Math.round((occupied / totalRooms) * 100) : 0

    return {
      rooms: enrichedRooms,
      statusBreakdown: statusMap,
      floors,
      wings,
      roomTypes: roomTypes.map(rt => ({ ...rt, roomCount: rt.rooms.length })),
      restrictions,
      summary: {
        totalRooms, occupied, available, outOfOrder, dirty,
        vacantClean, inspected, occupancyRate,
      },
    }
    }, 120000)

    // ── Optional ?status= filter (comma-separated list allowed, e.g.
    // status=vacant_clean,inspected) — applied server-side AFTER the cached
    // fetch so the shared room list stays cached while check-in pickers and
    // transfer dialogs receive only the rooms they ask for. ──
    const statusFilter = req.nextUrl.searchParams.get('status')
    let responseData = data
    if (statusFilter) {
      const allowedStatuses = new Set(statusFilter.split(',').map((s) => s.trim()).filter(Boolean))
      responseData = { ...data, rooms: data.rooms.filter((r) => allowedStatuses.has(r.status)) }
    }

    return cachedJson(responseData, req, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Rooms API error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch rooms', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const body = await req.json()
    const { number, typeId, status, floor, wing, notes, view, maxOccupancy, extraBed } = body

    // Validate required fields
    if (!number || !typeId || !status || floor === undefined) {
      return NextResponse.json(
        { error: 'Missing required fields: number, typeId, status, floor' },
        { status: 400 },
      )
    }

    // ── Property isolation: scope to the active property ──
    const propertyId = await resolvePropertyId(req)

    const createdRoom = await withRetry(() =>
      db.room.create({
        data: {
          number,
          typeId,
          status,
          floor,
          wing: wing || null,
          view: view || null,
          notes: notes || null,
          propertyId,
        },
        include: {
          type: true,
          property: true,
        },
      }),
    )

    afterMutation('rooms')
    return NextResponse.json({ room: createdRoom }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Create room error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create room', 500, msg.substring(0, 300))
  }
}
