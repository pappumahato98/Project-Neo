import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { postRoomRevenue } from '@/lib/accounting/auto-post'
import { NEPAL_VAT_RATE } from '@/lib/nepal-standards'
import { withModuleResilience } from '@/lib/resilience/guard'

// Fields allowed to be updated via PATCH
const ALLOWED_FIELDS = new Set([
  'status',
  'roomId',
  'roomTypeId',
  'ratePlanId',
  'guestId',
  'checkIn',
  'checkOut',
  'adults',
  'children',
  'roomRate',
  'totalAmount',
  'paidAmount',
  'specialRequests',
  'source',
  'paymentStatus',
  'guaranteed',
  'notes',
  'company',
  'poNumber',
  'bookedBy',
  'reservationType',
])

const DATE_FIELDS = ['checkIn', 'checkOut'] as const

export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)
    const reservation = await db.reservation.findUnique({
      where: { id },
      include: {
        guest: true,
        room: { include: { type: true } },
        folios: {
          include: {
            transactions: { orderBy: { createdAt: 'desc' } },
            payments: { orderBy: { createdAt: 'desc' } },
          },
        },
        property: { select: { id: true, name: true, currency: true, taxRate: true } },
      },
    })

    if (!reservation || reservation.propertyId !== propertyId) {
      return cachedError('Reservation not found', 404)
    }

    return cachedJson({ reservation }, request, { tier: 'medium' })
  } catch (error) {
    console.error('Reservation detail error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch reservation', 500, msg.substring(0, 300))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)
    const body = await request.json()

    // ─── Whitelist: only allow known fields ───────────────────────
    const updateData: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(body)) {
      if (ALLOWED_FIELDS.has(key)) {
        // Convert date strings to Date objects for Prisma
        if (DATE_FIELDS.includes(key as typeof DATE_FIELDS[number]) && typeof value === 'string') {
          const parsed = new Date(value)
          if (!isNaN(parsed.getTime())) {
            updateData[key] = parsed
          }
        } else {
          updateData[key] = value
        }
      }
    }

    if (Object.keys(updateData).length === 0) {
      return cachedError('No valid fields to update', 400)
    }

    // ─── Validate dates if changing ───────────────────────────────
    if (updateData.checkIn && updateData.checkOut) {
      const ci = new Date(updateData.checkIn as string)
      const co = new Date(updateData.checkOut as string)
      if (co <= ci) {
        return cachedError('Check-out must be after check-in', 400)
      }
    }

    // ─── Validate roomId exists if changing room ──────────────────
    if (updateData.roomId) {
      const roomExists = await db.room.findUnique({ where: { id: updateData.roomId as string } })
      if (!roomExists) {
        return cachedError('Target room not found', 400)
      }
    }

    // ─── Room availability validation ──────────────────────────────
    const isRoomOrDateChange = 'roomId' in body || 'checkIn' in body || 'checkOut' in body
    if (isRoomOrDateChange) {
      // Fetch the current reservation to resolve effective values
      const currentRes = await db.reservation.findUnique({
        where: { id },
        select: { roomId: true, checkIn: true, checkOut: true },
      })
      if (!currentRes) {
        return cachedError('Reservation not found', 404)
      }

      const effectiveRoomId = (updateData.roomId as string) ?? currentRes.roomId
      const effectiveCheckIn = (updateData.checkIn as Date) ?? currentRes.checkIn
      const effectiveCheckOut = (updateData.checkOut as Date) ?? currentRes.checkOut

      // Only check if we have a valid room and both dates
      if (effectiveRoomId && effectiveCheckIn && effectiveCheckOut) {
        const excludedStatuses = ['cancelled', 'no_show', 'checked_out']

        const conflicting = await db.reservation.findFirst({
          where: {
            id: { not: id },
            roomId: effectiveRoomId,
            status: { notIn: excludedStatuses },
            checkIn: { lt: effectiveCheckOut },
            checkOut: { gt: effectiveCheckIn },
          },
          include: {
            room: { select: { number: true } },
            guest: { select: { firstName: true, lastName: true } },
          },
        })

        if (conflicting) {
          const roomNumber = conflicting.room?.number ?? effectiveRoomId
          const guestName = conflicting.guest
            ? `${conflicting.guest.firstName} ${conflicting.guest.lastName}`
            : 'Unknown'
          const ci = effectiveCheckIn instanceof Date
            ? effectiveCheckIn.toISOString().slice(0, 10)
            : String(effectiveCheckIn)
          const co = effectiveCheckOut instanceof Date
            ? effectiveCheckOut.toISOString().slice(0, 10)
            : String(effectiveCheckOut)

          return cachedError(`Room ${roomNumber} is not available for ${ci} – ${co}. It conflicts with reservation ${conflicting.confirmationNo} (${guestName}).`, 409)
        }
      }
    }

    // ─── Room status side-effects for check-in / check-out ─────────
    if (updateData.status === 'checked_in' && updateData.roomId) {
      await withRetry(() => db.room.update({
        where: { id: updateData.roomId as string },
        data: { status: 'occupied' },
      }))
    }

    // If checking out, update the OLD room status (fetch current reservation first)
    if (updateData.status === 'checked_out') {
      const currentRes = await db.reservation.findUnique({
        where: { id },
        select: { roomId: true, room: { select: { number: true } } },
      })
      if (currentRes?.roomId) {
        await db.room.update({
          where: { id: currentRes.roomId },
          data: { status: 'vacant_dirty' },
        })
        // Auto-create housekeeping task for the dirty room
        // (scheduledTime is REQUIRED on HkTask — omitting it throws
        // PrismaClientValidationError and silently kills the task creation)
        try {
          await db.hkTask.create({
            data: {
              roomId: currentRes.roomId,
              taskType: 'checkout',
              status: 'pending',
              priority: 'high',
              scheduledTime: new Date(),
              notes: `Auto-created: Room ${currentRes.room.number} needs cleaning after check-out`,
              propertyId,
            },
          })
        } catch (hkErr) {
          console.error('Failed to auto-create HK task on checkout:', hkErr)
        }
      }
    }

    // ── If cancelling or no-show a checked-in reservation, free the room ──
    if (updateData.status === 'cancelled' || updateData.status === 'no_show') {
      const currentRes = await db.reservation.findUnique({
        where: { id },
        select: { roomId: true, status: true, room: { select: { number: true } } },
      })
      if (currentRes?.roomId && currentRes.status === 'checked_in') {
        // Room was occupied — mark as vacant_dirty since guest is leaving
        await db.room.update({
          where: { id: currentRes.roomId },
          data: { status: 'vacant_dirty' },
        })
        // Auto-create housekeeping task
        try {
          await db.hkTask.create({
            data: {
              roomId: currentRes.roomId,
              taskType: 'checkout',
              status: 'pending',
              priority: 'high',
              scheduledTime: new Date(),
              notes: `Auto-created: Room ${currentRes.room.number} needs cleaning after ${updateData.status === 'cancelled' ? 'cancellation' : 'no-show'} of checked-in guest`,
              propertyId,
            },
          })
        } catch (hkErr) {
          console.error('Failed to auto-create HK task on cancellation/no-show:', hkErr)
        }
      }
    }

    // ─── If changing room for a checked-in guest, update room statuses ──
    if (updateData.roomId && !updateData.status) {
      const currentRes = await db.reservation.findUnique({
        where: { id },
        select: { roomId: true, status: true, room: { select: { number: true } } },
      })
      if (currentRes?.status === 'checked_in' && currentRes?.roomId && currentRes.roomId !== updateData.roomId) {
        // Free the old room
        await withRetry(() => db.room.update({
          where: { id: currentRes.roomId },
          data: { status: 'vacant_dirty' },
        }))
        // Auto-create HK task for the vacated room
        try {
          await db.hkTask.create({
            data: {
              roomId: currentRes.roomId,
              taskType: 'stayover',
              status: 'pending',
              priority: 'medium',
              scheduledTime: new Date(),
              notes: `Auto-created: Room ${currentRes.room.number} needs cleaning after room change`,
              propertyId,
            },
          })
        } catch (hkErr) {
          console.error('Failed to auto-create HK task on room change:', hkErr)
        }
        // Occupy the new room
        await withRetry(() => db.room.update({
          where: { id: updateData.roomId as string },
          data: { status: 'occupied' },
        }))
      }
    }

    // ─── Auto-recalculate totalAmount when rate or dates change ────
    if ('roomRate' in body || 'checkIn' in body || 'checkOut' in body) {
      const currentRes = await db.reservation.findUnique({
        where: { id },
        select: { roomRate: true, checkIn: true, checkOut: true, property: { select: { taxRate: true } } },
      })
      if (currentRes) {
        const effectiveRate = typeof updateData.roomRate === 'number' ? updateData.roomRate : currentRes.roomRate
        const effectiveCheckIn = (updateData.checkIn as Date) ?? currentRes.checkIn
        const effectiveCheckOut = (updateData.checkOut as Date) ?? currentRes.checkOut
        const taxRate = currentRes.property?.taxRate ?? NEPAL_VAT_RATE
        const serviceRate = 10 // 10% service charge

        if (effectiveRate != null && effectiveCheckIn && effectiveCheckOut) {
          const nights = Math.max(1, Math.ceil((effectiveCheckOut.getTime() - effectiveCheckIn.getTime()) / (1000 * 60 * 60 * 24)))
          const subtotal = effectiveRate * nights
          const taxAmount = subtotal * (taxRate / 100)
          const serviceAmount = subtotal * (serviceRate / 100)
          updateData.totalAmount = subtotal + taxAmount + serviceAmount
        }
      }
    }

    const reservation = await withRetry(() => db.reservation.update({
      where: { id },
      data: updateData,
      include: {
        guest: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, vipLevel: true } },
        room: { select: { id: true, number: true, floor: true, wing: true, type: { select: { name: true, code: true, bedConfig: true } } } },
        folios: { select: { id: true, balance: true, status: true } },
      },
    }))

    afterMutation('reservations')
    // Room statuses were mutated above (occupied / vacant_dirty) — make sure
    // the rooms + housekeeping caches refresh alongside the reservation cache.
    afterMutation('rooms')
    afterMutation('housekeeping')

    // Auto-post room revenue to accounting on check-in (fire-and-forget)
    if (updateData.status === 'checked_in' && reservation.folios.length > 0) {
      const folioId = reservation.folios[0].id
      const guestName = reservation.guest
        ? `${reservation.guest.firstName} ${reservation.guest.lastName}`.trim()
        : `Reservation ${id.slice(0, 8)}`
      postRoomRevenue({
        folioId,
        reservationId: id,
        guestName,
        amount: reservation.roomRate ?? 0,
        taxAmount: (reservation.roomRate ?? 0) * 0.13, // Nepal VAT 13%
        description: `Check-in room revenue — Room ${reservation.room?.number ?? ''}`,
        postedBy: 'System',
        propertyId,
      }).catch(err => console.error('[auto-post] Check-in room revenue posting failed:', err))
    }

    return NextResponse.json({ reservation }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Update reservation error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update reservation', 500, msg.substring(0, 300))
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)

    // Free the room if reservation is checked-in
    const res = await db.reservation.findUnique({
      where: { id },
      select: { propertyId: true, roomId: true, status: true },
    })
    if (!res || res.propertyId !== propertyId) {
      return cachedError('Reservation not found', 404)
    }
    if (res.roomId && res.status === 'checked_in') {
      await db.room.update({
        where: { id: res.roomId },
        data: { status: 'vacant_dirty' },
      })
    }

    await withRetry(() => db.reservation.delete({ where: { id } }))
    afterMutation('reservations')
    afterMutation('rooms')
    afterMutation('housekeeping')
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Delete reservation error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete reservation', 500, msg.substring(0, 300))
  }
}
