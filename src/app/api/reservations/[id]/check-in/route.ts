import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedError, clearCacheHeaders } from '@/lib/api-response'
import { autoPostRoomRates } from '@/lib/room-rate-auto-post'
import { notifyHub } from '@/lib/notify-hub'
import { withModuleResilience } from '@/lib/resilience/guard'

// POST /api/reservations/[id]/check-in — Enhanced check-in endpoint
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)
    const body = await request.json()
    const { advanceAmount, documentSkipped, checkedInBy } = body

    // 1. Validate reservation exists and status is confirmed/tentative
    const reservation = await db.reservation.findUnique({
      where: { id },
      include: {
        guest: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            vipLevel: true,
          },
        },
        room: {
          select: {
            id: true,
            number: true,
            floor: true,
            wing: true,
            status: true,
            type: { select: { name: true, code: true, bedConfig: true } },
          },
        },
        folios: {
          select: { id: true, balance: true, status: true },
        },
      },
    })

    if (!reservation || reservation.propertyId !== propertyId) {
      return cachedError('Reservation not found', 404)
    }

    if (!['confirmed', 'tentative'].includes(reservation.status)) {
      return cachedError(`Cannot check in a reservation with status "${reservation.status}". Only confirmed or tentative reservations can be checked in.`, 400)
    }

    // Validate room exists and status allows check-in
    if (reservation.roomId && reservation.room) {
      if (reservation.room.status === 'out_of_order') {
        return cachedError(`Room ${reservation.room.number} is out of order and cannot be checked into`, 400)
      }
      if (reservation.room.status === 'occupied') {
        return cachedError(`Room ${reservation.room.number} is already occupied. Please choose another room or check out the current guest first.`, 400)
      }
      if (reservation.room.status === 'cleaning') {
        return cachedError(`Room ${reservation.room.number} is currently being cleaned. Please wait for housekeeping to complete.`, 400)
      }
      // Warn but allow for vacant_dirty, on_change — they're not ideal but may be business decision
      if (reservation.room.status === 'vacant_dirty' || reservation.room.status === 'on_change') {
        // Allow check-in but log a warning — the UI should have shown a warning
        console.warn(`[check-in] Room ${reservation.room.number} status is ${reservation.room.status} — allowing check-in with override`)
      }
    }

    // 2. Build update data
    const updateData: Record<string, unknown> = {
      status: 'checked_in',
    }

    // Handle advance amount
    const effectiveAdvance = advanceAmount && advanceAmount > 0 ? advanceAmount : 0
    if (effectiveAdvance > 0) {
      updateData.advanceAmount = effectiveAdvance
      updateData.paidAmount = {
        increment: effectiveAdvance,
      }
    }

    // Wrap sequential DB writes in withRetry for transient error resilience
    const updatedReservation = await withRetry(async () => {
      // 3. Update room status to occupied if roomId is assigned
      if (reservation.roomId) {
        await db.room.update({
          where: { id: reservation.roomId },
          data: { status: 'occupied' },
        })
      }

      // 4. Create a guest folio if not exists
      if (reservation.guestId) {
        const existingFolio = await db.folio.findFirst({
          where: {
            reservationId: id,
            guestId: reservation.guestId,
            folioType: 'guest',
          },
        })

        if (!existingFolio) {
          await db.folio.create({
            data: {
              propertyId,
              reservationId: id,
              guestId: reservation.guestId,
              folioType: 'guest',
              status: 'open',
              balance: 0,
            },
          })
        }
      }

      // 5. Update the reservation
      return db.reservation.update({
        where: { id },
        data: updateData,
        include: {
          guest: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              phone: true,
              vipLevel: true,
            },
          },
          room: {
            select: {
              id: true,
              number: true,
              floor: true,
              wing: true,
              type: { select: { name: true, code: true, bedConfig: true } },
            },
          },
          folios: {
            select: { id: true, balance: true, status: true },
          },
        },
      })
    })

    // 6. Auto-post room rates to the folio (after check-in completes)
    if (
      reservation.guestId &&
      reservation.roomId &&
      reservation.room &&
      reservation.roomRate > 0 &&
      updatedReservation.folios.length > 0
    ) {
      const folio = updatedReservation.folios[0]
      const guestName = reservation.guest
        ? `${reservation.guest.firstName} ${reservation.guest.lastName}`.trim()
        : undefined

      try {
        await autoPostRoomRates({
          reservationId: id,
          folioId: folio.id,
          roomId: reservation.roomId,
          roomNumber: reservation.room.number,
          roomRate: reservation.roomRate,
          checkIn: reservation.checkIn,
          checkOut: reservation.checkOut,
          postedBy: checkedInBy || 'System',
          guestName,
        })
      } catch (autoPostErr) {
        // Log but don't fail the check-in if auto-post fails
        console.error('[check-in] Auto-post room rates failed:', autoPostErr)
      }
    }

    afterMutation('reservations')
    // The room status changed to occupied — refresh rooms + housekeeping
    // caches so pickers and boards don't serve stale availability.
    afterMutation('rooms')
    afterMutation('housekeeping')

    // ── MICROSERVICES: check-in notification through the notification hub
    // (port 3005) — the whole property sees the arrival live in the bell;
    // degrades silently when the hub is down ──
    void notifyHub({
      propertyId,
      category: 'reservation',
      severity: 'success',
      title: `Room ${updatedReservation.room?.number ?? '—'} checked in`,
      message: `${reservation.guest ? `${reservation.guest.firstName} ${reservation.guest.lastName}`.trim() : 'Guest'} arrived · by ${checkedInBy || 'Front desk'}`,
      action: { module: 'front-desk', subModule: 'in-house' },
      dedupeKey: `checkin:${id}`,
      createdBy: checkedInBy || 'Front desk',
    })
    return NextResponse.json({ reservation: updatedReservation }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Check-in error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to check in reservation', 500, msg.substring(0, 300))
  }
}
