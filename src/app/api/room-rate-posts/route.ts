import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

// Helper: read tax/service charge settings from DB
async function getSettingsMap() {
  const rows = await db.systemSetting.findMany()
  const map: Record<string, unknown> = {}
  for (const r of rows) {
    if (r.type === 'number') map[r.key] = parseFloat(r.value)
    else if (r.type === 'boolean') map[r.key] = r.value === 'true'
    else if (r.type === 'json') {
      try {
        map[r.key] = JSON.parse(r.value)
      } catch {
        map[r.key] = r.value
      }
    } else map[r.key] = r.value
  }
  return map
}

// POST /api/room-rate-posts — Create room rate post(s)
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    // Property scope for every row this route writes. Folio / FolioTransaction /
    // RoomRatePosting all carry a 'prop-001' client-side default that violates
    // the Property FK outside local dev (prod 23503, 2026-11-26).
    const requestPropertyId = await resolvePropertyId(request)
    const body = await request.json()
    const {
      reservationId,
      roomId,
      postDate,
      roomRate,
      serviceCharge: bodyServiceCharge,
      postedBy,
    } = body

    if (!reservationId || !postDate || roomRate === undefined || roomRate === null) {
      return NextResponse.json(
        { error: 'reservationId, postDate, and roomRate are required' },
        { status: 400 }
      )
    }

    // 1. Find the reservation
    const reservation = await db.reservation.findUnique({
      where: { id: reservationId },
      include: {
        guest: { select: { id: true, firstName: true, lastName: true } },
        room: { select: { id: true, number: true } },
      },
    })

    if (!reservation) {
      return NextResponse.json({ error: 'Reservation not found' }, { status: 404 })
    }

    // 2. Find or create the guest folio for this reservation
    let folio = await db.folio.findFirst({
      where: {
        reservationId,
        guestId: reservation.guestId,
        folioType: 'guest',
      },
    })

    if (!folio) {
      folio = await db.folio.create({
        data: {
          propertyId: requestPropertyId,
          reservationId,
          guestId: reservation.guestId,
          folioType: 'guest',
          status: 'open',
          balance: 0,
        },
      })
    }
    // The folio's own property is authoritative for its child rows.
    const propertyId = folio.propertyId

    // 3. Calculate amounts
    const settings = await getSettingsMap()
    const taxRate = (settings.taxRate as number) ?? 13
    const serviceCharge = bodyServiceCharge ?? ((settings.serviceCharge as number) ?? 0)
    const effectiveRoomId = roomId || reservation.roomId || ''

    const taxAmount = roomRate * (taxRate / 100)
    const totalAmount = roomRate + taxAmount + serviceCharge

    const parsedPostDate = new Date(postDate)

    // 4. Create the RoomRatePosting record (matches schema: postingDate, not postDate)
    const ratePost = await db.roomRatePosting.create({
      data: {
        propertyId,
        reservationId,
        folioId: folio.id,
        roomId: effectiveRoomId,
        postingDate: parsedPostDate,
        roomRate,
        taxAmount: Math.round(taxAmount * 100) / 100,
        serviceCharge: Math.round(serviceCharge * 100) / 100,
        totalAmount: Math.round(totalAmount * 100) / 100,
        postedBy: postedBy || null,
      },
    })

    // 5. Create a FolioTransaction (type: "room")
    await db.folioTransaction.create({
      data: {
        propertyId,
        folioId: folio.id,
        transactionType: 'room',
        description: `Room charge - ${reservation.room?.number || 'N/A'} - ${parsedPostDate.toLocaleDateString()}`,
        amount: roomRate,
        taxAmount: Math.round(taxAmount * 100) / 100,
        totalAmount: Math.round(totalAmount * 100) / 100,
        quantity: 1,
        postedBy: postedBy || null,
      },
    })

    // 6. Update folio balance (add totalAmount)
    const updatedFolio = await db.folio.update({
      where: { id: folio.id },
      data: {
        balance: {
          increment: Math.round(totalAmount * 100) / 100,
        },
      },
    })

    return NextResponse.json({
      ratePost,
      folioBalance: updatedFolio.balance,
      folioId: updatedFolio.id,
    }, { status: 201 })
  } catch (error) {
    console.error('Create room rate post error:', error)
    return NextResponse.json({ error: 'Failed to create room rate post' }, { status: 500 })
  }
}

// GET /api/room-rate-posts — List rate posts
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { searchParams } = new URL(request.url)
    const reservationId = searchParams.get('reservationId')
    const folioId = searchParams.get('folioId')

    if (!reservationId && !folioId) {
      return NextResponse.json(
        { error: 'Either reservationId or folioId query parameter is required' },
        { status: 400 }
      )
    }

    const where: Record<string, unknown> = {}
    if (reservationId) where.reservationId = reservationId
    if (folioId) where.folioId = folioId

    const ratePosts = await db.roomRatePosting.findMany({
      where,
      include: {
        reservation: {
          select: {
            id: true,
            confirmationNo: true,
            status: true,
            guest: {
              select: { id: true, firstName: true, lastName: true },
            },
          },
        },
        folio: {
          select: {
            id: true,
            folioType: true,
            status: true,
            balance: true,
          },
        },
      },
      orderBy: { postingDate: 'desc' },
    })

    return NextResponse.json({ ratePosts })
  } catch (error) {
    console.error('List room rate posts error:', error)
    return NextResponse.json(
      { error: 'Failed to fetch room rate posts' },
      { status: 500 }
    )
  }
}
