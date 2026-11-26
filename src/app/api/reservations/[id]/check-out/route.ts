import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedError, clearCacheHeaders } from '@/lib/api-response'
import { broadcastEvent } from '@/lib/broadcast'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * POST /api/reservations/[id]/check-out
 *
 * Dedicated check-out endpoint that handles the full check-out workflow:
 * 1. Validate reservation is checked_in
 * 2. Set room status to vacant_dirty
 * 3. Auto-create housekeeping checkout task
 * 4. Close the folio (if balance is 0)
 * 5. Update reservation status to checked_out
 * 6. Trigger folio settlement auto-post to accounting
 */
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
    const { paymentMethod, paymentAmount, checkedOutBy } = body

    // 1. Validate reservation exists and is checked_in
    const reservation = await db.reservation.findUnique({
      where: { id },
      include: {
        guest: {
          select: { id: true, firstName: true, lastName: true, email: true, phone: true },
        },
        room: {
          select: { id: true, number: true, floor: true, wing: true, status: true, type: { select: { name: true } } },
        },
        folios: {
          include: {
            transactions: { orderBy: { createdAt: 'desc' } },
            payments: { orderBy: { createdAt: 'desc' } },
          },
        },
      },
    })

    if (!reservation || reservation.propertyId !== propertyId) {
      return cachedError('Reservation not found', 404)
    }

    if (reservation.status !== 'checked_in') {
      return cachedError(`Cannot check out a reservation with status "${reservation.status}". Only checked-in reservations can be checked out.`, 400)
    }

    const guestName = reservation.guest
      ? `${reservation.guest.firstName} ${reservation.guest.lastName}`.trim()
      : 'Guest'
    const postedBy = checkedOutBy || (auth ? `${auth.user.firstName} ${auth.user.lastName}` : 'System')

    // 2. Process payment if amount provided
    if (paymentAmount && paymentAmount > 0 && reservation.folios.length > 0 && paymentMethod) {
      const folio = reservation.folios[0]
      await db.folioPayment.create({
        data: {
          // The folio's own property — never the 'prop-001' schema default
          // (invalid outside local dev, prod 23503).
          propertyId: folio.propertyId,
          folioId: folio.id,
          paymentMethod,
          amount: paymentAmount,
          receivedBy: postedBy,
        },
      })

      // Recalculate folio balance
      const [charges, payments] = await Promise.all([
        db.folioTransaction.findMany({ where: { folioId: folio.id }, select: { totalAmount: true } }),
        db.folioPayment.findMany({ where: { folioId: folio.id }, select: { amount: true } }),
      ])
      const totalCharges = charges.reduce((s, c) => s + c.totalAmount, 0)
      const totalPayments = payments.reduce((s, p) => s + p.amount, 0)
      const newBalance = totalCharges - totalPayments

      await db.folio.update({
        where: { id: folio.id },
        data: {
          balance: Math.max(0, newBalance),
          status: newBalance <= 0.01 ? 'closed' : 'open',
        },
      })

      // Auto-post folio settlement to accounting (fire-and-forget)
      const { postFolioSettlement } = await import('@/lib/accounting/auto-post')
      postFolioSettlement({
        folioId: folio.id,
        guestName,
        paymentMethod,
        amount: paymentAmount,
        postedBy,
        propertyId,
      }).catch(() => {})
    }

    // 3. Wrap sequential DB writes in withRetry
    const updatedReservation = await withRetry(async () => {
      // Update room status to vacant_dirty
      if (reservation.roomId) {
        await db.room.update({
          where: { id: reservation.roomId },
          data: { status: 'vacant_dirty' },
        })

        // Auto-create housekeeping checkout task
        // (scheduledTime is a REQUIRED field on HkTask — omitting it throws
        // PrismaClientValidationError and 500s the whole check-out)
        await db.hkTask.create({
          data: {
            roomId: reservation.roomId,
            taskType: 'checkout',
            priority: 'high',
            status: 'pending',
            assignedTo: null,
            scheduledTime: new Date(),
            notes: `Checkout cleaning for Room ${reservation.room?.number} — Guest: ${guestName}`,
            propertyId,
          },
        })
      }

      // Close any open folios with zero balance
      for (const folio of reservation.folios) {
        if (folio.status === 'open' && folio.balance <= 0.01) {
          await db.folio.update({
            where: { id: folio.id },
            data: { status: 'closed' },
          })
        }
      }

      // Update reservation
      return db.reservation.update({
        where: { id },
        data: {
          status: 'checked_out',
          paidAmount: paymentAmount ? { increment: paymentAmount } : undefined,
        },
        include: {
          guest: {
            select: { id: true, firstName: true, lastName: true, email: true, phone: true },
          },
          room: {
            select: { id: true, number: true, floor: true, wing: true, type: { select: { name: true } } },
          },
          folios: {
            select: { id: true, balance: true, status: true },
          },
        },
      })
    })

    afterMutation('reservations')
    afterMutation('rooms')
    afterMutation('housekeeping')
    afterMutation('folio')

    broadcastEvent('reservation:checked_out', {
      reservationId: id,
      roomId: reservation.roomId,
      roomNumber: reservation.room?.number,
      guestName,
    })

    return NextResponse.json({
      reservation: updatedReservation,
      message: `Guest ${guestName} checked out successfully. Room ${reservation.room?.number} marked for cleaning.`,
    }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Check-out error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to check out reservation', 500, msg.substring(0, 300))
  }
}
