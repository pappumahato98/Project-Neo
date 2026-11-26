import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { getSettingsMap, afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { NEPAL_VAT_RATE, formatDateShort } from '@/lib/nepal-standards'
import { calculateNepaliBill, NEPAL_TAX_CONFIG } from '@/lib/nepali-rules'
import { postRoomRevenue } from '@/lib/accounting/auto-post'
import { clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── Date helpers ─────────────────────────────────────────
function toDateOnly(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function addDays(d: Date, days: number): Date {
  const result = new Date(d)
  result.setDate(result.getDate() + days)
  return result
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

// ─── Recalculate folio balance ────────────────────────────
async function recalcFolioBalance(folioId: string) {
  const charges = await db.folioTransaction.findMany({
    where: { folioId },
    select: { totalAmount: true },
  })
  const totalCharges = charges.reduce((sum, c) => sum + c.totalAmount, 0)

  const payments = await db.folioPayment.findMany({
    where: { folioId },
    select: { amount: true },
  })
  const totalPayments = payments.reduce((sum, p) => sum + p.amount, 0)

  const newBalance = totalCharges - totalPayments
  await db.folio.update({
    where: { id: folioId },
    data: { balance: newBalance },
  })
  return newBalance
}

// ─── Recalculate reservation totals ───────────────────────
async function recalcReservationTotals(reservationId: string) {
  const folios = await db.folio.findMany({
    where: { reservationId },
    include: {
      transactions: { select: { totalAmount: true } },
      payments: { select: { amount: true } },
    },
  })

  const totalAmount = folios.reduce(
    (sum, f) => sum + f.transactions.reduce((s, t) => s + t.totalAmount, 0),
    0,
  )
  const paidAmount = folios.reduce(
    (sum, f) => sum + f.payments.reduce((s, p) => s + p.amount, 0),
    0,
  )

  await db.reservation.update({
    where: { id: reservationId },
    data: {
      totalAmount,
      paidAmount,
      paymentStatus: paidAmount >= totalAmount ? 'paid' : 'unpaid',
    },
  })
}

// ──────────────────────────────────────────────────────────
// GET /api/room-rate-posting?reservationId=xxx
// ──────────────────────────────────────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const reservationId = searchParams.get('reservationId')

    if (!reservationId) {
      return NextResponse.json(
        { error: 'reservationId query parameter is required' },
        { status: 400 },
      )
    }

    const postings = await db.roomRatePosting.findMany({
      where: { propertyId, reservationId, status: 'posted' },
      include: {
        folio: {
          select: {
            id: true,
            balance: true,
            status: true,
            transactions: {
              where: { transactionType: 'room' },
              orderBy: { createdAt: 'desc' },
            },
          },
        },
        reservation: {
          select: {
            id: true,
            confirmationNo: true,
            roomRate: true,
            status: true,
            room: { select: { id: true, number: true } },
          },
        },
      },
      orderBy: { postingDate: 'asc' },
    })

    return NextResponse.json({ postings, count: postings.length })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Room Rate Posting GET error:', error)
    return NextResponse.json(
      { error: 'Failed to fetch rate postings' },
      { status: 500 },
    )
  }
}

// ──────────────────────────────────────────────────────────
// POST /api/room-rate-posting
// ──────────────────────────────────────────────────────────
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const body = await request.json()
    const { reservationId, dates, postedBy, forcePost, customRate } = body as {
      reservationId: string
      dates?: string[]
      postedBy?: string
      forcePost?: boolean
      customRate?: number
    }

    if (!reservationId) {
      return NextResponse.json(
        { error: 'reservationId is required' },
        { status: 400 },
      )
    }

    // 1. Fetch the reservation with room, folios, and property
    const reservation = await db.reservation.findUnique({
      where: { id: reservationId },
      include: {
        room: { select: { id: true, number: true } },
        folios: { select: { id: true, guestId: true } },
        guest: { select: { firstName: true, lastName: true } },
        property: { select: { id: true, name: true, currency: true, taxRate: true } },
      },
    })

    if (!reservation || reservation.propertyId !== propertyId) {
      return NextResponse.json(
        { error: 'Reservation not found' },
        { status: 404 },
      )
    }

    if (!reservation.room) {
      return NextResponse.json( 
        { error: 'Reservation has no room assigned' },
        { status: 400 },
      )
    }

    if (reservation.folios.length === 0) {
      return NextResponse.json( 
        { error: 'No folio found for this reservation. Create a folio first.' },
        { status: 400 },
      )
    }

    const folioId = reservation.folios[0].id
    const roomNumber = reservation.room.number
    const roomId = reservation.room.id
    // Rate override — the UI sends a custom rate for this posting; fall
    // back to the reservation's contracted rate when absent/invalid.
    const roomRate = customRate && Number(customRate) > 0 ? Number(customRate) : reservation.roomRate

    // 2. Read tax, service charge, tourism tax, and GST from system settings
    const s = await getSettingsMap()
    const taxRate = (s.taxRate as number) ?? NEPAL_VAT_RATE
    const serviceChargeRate = (s.serviceCharge as number) ?? NEPAL_TAX_CONFIG.serviceChargeRate
    const tourismTaxPerNight = (s.tourismTax as number) ?? 0  // Flat NPR per night
    const gstEnabled = (s.gstEnabled as boolean) ?? false

    // 3. Calculate posting dates
    let postingDates: Date[]

    if (dates && dates.length > 0) {
      postingDates = dates.map((d) => {
        const dt = new Date(d)
        dt.setHours(0, 0, 0, 0)
        return dt
      })
    } else {
      // From checkIn date to checkOut date - 1 day
      postingDates = []
      const checkIn = new Date(reservation.checkIn)
      checkIn.setHours(0, 0, 0, 0)
      const checkOut = new Date(reservation.checkOut)
      checkOut.setHours(0, 0, 0, 0)

      let current = new Date(checkIn)
      while (current < checkOut) {
        postingDates.push(new Date(current))
        current = addDays(current, 1)
      }
    }

    if (postingDates.length === 0) {
      return NextResponse.json(
        { error: 'No posting dates calculated for this reservation' },
        { status: 400 },
      )
    }

    // 4. For each date, check if already posted to avoid duplicates
    const existingPostings = await db.roomRatePosting.findMany({
      where: {
        propertyId,
        reservationId,
        status: 'posted',
      },
      select: { postingDate: true },
    })

    const existingDateSet = new Set(
      existingPostings.map((p) => toDateOnly(new Date(p.postingDate))),
    )

    const newDates = postingDates.filter(
      (d) => !existingDateSet.has(toDateOnly(d)),
    )

    if (newDates.length === 0) {
      // Nothing new to post, return existing
      const allPostings = await db.roomRatePosting.findMany({
        where: { reservationId },
        include: {
          folio: { select: { id: true, balance: true, status: true } },
        },
        orderBy: { postingDate: 'asc' },
      })

      return NextResponse.json({
        message: 'All nights already posted. No new postings created.',
        postings: allPostings,
        newCount: 0,
        skippedCount: postingDates.length,
      })
    }

    // 5. Collect all posting and transaction data, then batch insert
    const poster = postedBy || 'System'
    const postingsData: Array<{
      reservationId: string
      folioId: string
      roomId: string
      postingDate: Date
      roomRate: number
      taxAmount: number
      serviceCharge: number
      totalAmount: number
      status: 'posted'
      postedBy: string
    }> = []
    // propertyId is stamped on every transaction row: the FolioTransaction
    // schema default 'prop-001' is only valid for local dev — in production it
    // violates FolioTransaction_propertyId_fkey (prod 23503, 2026-11-26).
    const transactionsData: Array<{
      propertyId: string
      folioId: string
      transactionType: 'room'
      description: string
      amount: number
      taxAmount: number
      totalAmount: number
      quantity: number
      reference: string
      postedBy: string
    }> = []

    for (const postingDate of newDates) {
      // Use calculateNepaliBill for consistent tax calculation across all modules
      const bill = calculateNepaliBill(roomRate, 0, tourismTaxPerNight)
      // Override VAT/service charge rates from dynamic settings (calculateNepaliBill uses static defaults)
      const taxAmount = roomRate * (taxRate / 100)
      const serviceCharge = roomRate * (serviceChargeRate / 100)
      const tourismFee = tourismTaxPerNight  // Flat per-night tourism fee
      const totalAmount = roomRate + taxAmount + serviceCharge + tourismFee
      const dateStr = formatDateShort(postingDate)

      // Generate a placeholder ID for reference construction (will be replaced after createMany)
      const tempRef = `tmp-${toDateOnly(postingDate)}-${Math.random().toString(36).slice(2, 9)}`

      postingsData.push({
        propertyId,
        reservationId,
        folioId,
        roomId,
        postingDate,
        roomRate,
        taxAmount: Math.round(taxAmount * 100) / 100,
        serviceCharge: Math.round(serviceCharge * 100) / 100,
        totalAmount: Math.round(totalAmount * 100) / 100,
        status: 'posted',
        postedBy: poster,
      })

      const roomTxnTotal = roomRate + taxAmount
      transactionsData.push({
        propertyId,
        folioId,
        transactionType: 'room',
        description: `Room Charge - ${roomNumber} - ${dateStr}`,
        amount: roomRate,
        taxAmount: Math.round(taxAmount * 100) / 100,
        totalAmount: Math.round(roomTxnTotal * 100) / 100,
        quantity: 1,
        reference: tempRef,
        postedBy: poster,
      })

      if (serviceCharge > 0) {
        transactionsData.push({
          propertyId,
          folioId,
          transactionType: 'room',
          description: `Service Charge - ${roomNumber} - ${dateStr}`,
          amount: Math.round(serviceCharge * 100) / 100,
          taxAmount: 0,
          totalAmount: Math.round(serviceCharge * 100) / 100,
          quantity: 1,
          reference: `${tempRef}-sc`,
          postedBy: poster,
        })
      }

      if (tourismFee > 0) {
        transactionsData.push({
          propertyId,
          folioId,
          transactionType: 'room',
          description: `Tourism Fee - ${roomNumber} - ${dateStr}`,
          amount: Math.round(tourismFee * 100) / 100,
          taxAmount: 0,
          totalAmount: Math.round(tourismFee * 100) / 100,
          quantity: 1,
          reference: `${tempRef}-tf`,
          postedBy: poster,
        })
      }
    }

    // Batch insert postings and transactions in parallel
    const createdPostings = postingsData.length > 0
      ? await db.roomRatePosting.createMany({ data: postingsData })
      : null
    if (transactionsData.length > 0) {
      await db.folioTransaction.createMany({ data: transactionsData })
    }

    // 6. Update folio balance
    await recalcFolioBalance(folioId)

    // 7. Update reservation totals
    await recalcReservationTotals(reservationId)

    // 8. Return all postings for the reservation (including previously existing)
    const allPostings = await db.roomRatePosting.findMany({
      where: { reservationId, status: 'posted' },
      include: {
        folio: {
          select: { id: true, balance: true, status: true },
        },
      },
      orderBy: { postingDate: 'asc' },
    })

    const updatedFolio = await db.folio.findUnique({
      where: { id: folioId },
      include: {
        transactions: { orderBy: { createdAt: 'desc' } },
        payments: { orderBy: { createdAt: 'desc' } },
      },
    })

    const newCount = createdPostings?.count ?? postingsData.length

    // Invalidate dependent server caches — folio balances changed, so the
    // folio lists / guest ledger / dashboards must refresh too.
    afterMutation('folio')
    afterMutation('reservations')

    // Auto-post room revenue to accounting. The journal covers the FULL
    // nightly charge (room rate + service charge + tourism fee + VAT on the
    // room rate) so the AR debit matches what landed on the folio. Every
    // folio transaction created above is LINKED to the journal entry —
    // without the link the sync-sales backfill re-posts them as duplicates.
    const totalNewAmount = newDates.length * round2(roomRate + serviceChargeRate / 100 * roomRate + tourismTaxPerNight)
    const totalNewTax = newDates.length * roomRate * (taxRate / 100)
    const guestName = reservation.guest
      ? `${reservation.guest.firstName} ${reservation.guest.lastName}`.trim()
      : `Reservation ${reservationId.slice(0, 8)}`
    try {
      const posted = await postRoomRevenue({
        folioId,
        reservationId,
        guestName,
        amount: totalNewAmount,
        taxAmount: totalNewTax,
        description: `Room charges for ${newDates.length} night(s) — ${roomNumber}`,
        postedBy: poster,
        propertyId,
      })
      if (posted.entryId) {
        const txnRefs = transactionsData.map((t) => t.reference)
        await db.folioTransaction.updateMany({
          where: { folioId, reference: { in: txnRefs } },
          data: { journalEntryId: posted.entryId },
        }).catch(() => {})
      }
    } catch (err) {
      console.error('[auto-post] Room revenue posting failed:', err)
    }

    return NextResponse.json({
      message: `Successfully posted room charges for ${newCount} night(s)`,
      newPostings: allPostings.slice(-newCount),
      postings: allPostings,
      folio: updatedFolio,
      newCount,
      skippedCount: postingDates.length - newDates.length,
    }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Room Rate Posting POST error:', error)
    return NextResponse.json(
      { error: 'Failed to post room charges' },
      { status: 500 },
    )
  }
}

// ──────────────────────────────────────────────────────────
// DELETE /api/room-rate-posting?id=xxx
// ──────────────────────────────────────────────────────────
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')

    if (!id) {
      return NextResponse.json(
        { error: 'id query parameter is required' },
        { status: 400 },
      )
    }

    const posting = await db.roomRatePosting.findUnique({
      where: { id },
      include: {
        reservation: { select: { id: true } },
        folio: {
          select: {
            id: true,
            transactions: {
              where: {
                transactionType: 'room',
                OR: [
                  { reference: id },
                  { reference: `${id}-sc` },
                ],
              },
            },
          },
        },
      },
    })

    if (!posting || posting.propertyId !== propertyId) {
      return NextResponse.json(
        { error: 'Rate posting not found' },
        { status: 404 },
      )
    }

    if (posting.status === 'voided') {
      return NextResponse.json(
        { error: 'Rate posting is already voided' },
        { status: 400 },
      )
    }

    const folioId = posting.folioId
    const reservationId = posting.reservationId

    // Void the posting
    await db.roomRatePosting.update({
      where: { id },
      data: {
        status: 'voided',
        voidedBy: 'System',
        voidReason: 'Deleted via API',
      },
    })

    // Void corresponding folio transactions in batch
    const txnIds = posting.folio.transactions.map(t => t.id)
    if (txnIds.length > 0) {
      // Build voided descriptions from in-memory data, then batch zero amounts
      await db.folioTransaction.updateMany({
        where: { id: { in: txnIds } },
        data: {
          amount: 0,
          taxAmount: 0,
          totalAmount: 0,
        },
      })
      // Description append requires original value — use parallel updates since count is small (1-2 per posting)
      await Promise.all(
        posting.folio.transactions.map(txn =>
          db.folioTransaction.update({
            where: { id: txn.id },
            data: { description: `${txn.description} [VOIDED: Rate posting deleted]` },
          })
        )
      )
    }

    // Recalculate folio balance
    await recalcFolioBalance(folioId)

    // Recalculate reservation totals
    await recalcReservationTotals(reservationId)

    const updatedFolio = await db.folio.findUnique({
      where: { id: folioId },
      include: {
        transactions: { orderBy: { createdAt: 'desc' } },
        payments: { orderBy: { createdAt: 'desc' } },
      },
    })

    afterMutation('reservations')

    return NextResponse.json({
      message: 'Rate posting voided successfully',
      voidedPosting: posting,
      folio: updatedFolio,
    })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Room Rate Posting DELETE error:', error)
    return NextResponse.json(
      { error: 'Failed to void rate posting' },
      { status: 500 },
    )
  }
}