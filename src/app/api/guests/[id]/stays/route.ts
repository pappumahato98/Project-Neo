import { db, resolvePropertyId } from '@/lib/db'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/guests/[id]/stays — Fetch guest's past and current stays
export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(req)

    const guest = await db.guest.findUnique({
      where: { id },
      select: { id: true, firstName: true, lastName: true, propertyId: true },
    })

    if (!guest || guest.propertyId !== propertyId) {
      return cachedError('Guest not found', 404)
    }

    const reservations = await db.reservation.findMany({
      where: {
        propertyId,
        guestId: id,
        status: { in: ['checked_in', 'checked_out'] },
      },
      orderBy: { checkIn: 'desc' },
      take: 20,
      select: {
        id: true,
        checkIn: true,
        checkOut: true,
        status: true,
        room: { select: { number: true } },
      },
    })

    const stays = reservations.map((r) => ({
      id: r.id,
      checkIn: r.checkIn.toISOString(),
      checkOut: r.checkOut.toISOString(),
      roomNumber: r.room?.number || 'N/A',
      status: r.status,
      guestName: `${guest.firstName} ${guest.lastName}`,
    }))

    return cachedJson(stays, req, { tier: 'medium' })
  } catch (error) {
    console.error('Fetch guest stays error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Internal server error', 500, msg.substring(0, 300))
  }
}