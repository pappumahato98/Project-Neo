/**
 * Shared room-rate auto-posting utility.
 *
 * Used by:
 *  - Check-in endpoints (auto-post all nights on check-in)
 *  - Night audit (auto-post pending nights for in-house guests)
 *  - Bulk-post route
 *
 * Creates RoomRatePosting + FolioTransaction records, recalculates
 * folio balance & reservation totals, and fires postRoomRevenue()
 * for accounting journal entries (fire-and-forget).
 */

import { db } from '@/lib/db'
import { getSettingsMap, afterMutation } from '@/lib/cache'
import { postRoomRevenue } from '@/lib/accounting/auto-post'
import { NEPAL_VAT_RATE, formatDateShort } from '@/lib/nepal-standards'
import { NEPAL_TAX_CONFIG } from '@/lib/nepali-rules'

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
// Exported so other write-paths (e.g. folio payments) can keep
// reservation.totalAmount / paidAmount / paymentStatus in sync.
export async function recalcReservationTotals(reservationId: string) {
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

// ─── Public interface ─────────────────────────────────────

export interface AutoPostRoomRatesParams {
  reservationId: string
  folioId: string
  roomId: string
  roomNumber: string
  roomRate: number
  checkIn: Date | string
  checkOut: Date | string
  postedBy?: string
  /** Only post nights up to and including this date (for bulk-post / night audit).
   *  Defaults to checkOut - 1 (i.e. all nights of the stay). */
  upToDate?: Date | string
  /** Guest name for accounting journal entries */
  guestName?: string
  /** Property scope for chart-of-accounts lookup (enables self-healing seeding) */
  propertyId?: string
}

export interface AutoPostResult {
  postedCount: number
  totalAmount: number
  skippedCount: number
}

/**
 * Auto-post room rates for a reservation.
 *
 * 1. Calculates posting dates from checkIn to checkOut-1 (or upToDate)
 * 2. Skips dates that already have a RoomRatePosting (avoids duplicates)
 * 3. Creates RoomRatePosting + FolioTransaction records
 * 4. Recalculates folio balance & reservation totals
 * 5. Fires postRoomRevenue() for accounting journal entries (fire-and-forget)
 */
export async function autoPostRoomRates(params: AutoPostRoomRatesParams): Promise<AutoPostResult> {
  const {
    reservationId,
    folioId,
    roomId,
    roomNumber,
    roomRate,
    checkIn,
    checkOut,
    postedBy = 'System',
    upToDate,
    guestName,
    propertyId,
  } = params

  // Resolve propertyId for accounting lookups — fall back to the folio's own
  // property when the caller didn't pass one. Without this, chart-of-accounts
  // self-healing is skipped and room-revenue journal entries are silently lost.
  let propertyIdForGl = propertyId
  if (!propertyIdForGl) {
    const folioProp = await db.folio.findUnique({ where: { id: folioId }, select: { propertyId: true } })
    propertyIdForGl = folioProp?.propertyId ?? undefined
  }
  // Without a resolvable property id we cannot stamp FolioTransaction /
  // RoomRatePosting rows — Prisma would fall back to the 'prop-001' schema
  // default, which violates the Property FK outside local dev (prod 23503).
  if (!propertyIdForGl) {
    console.error('[autoPostRoomRates] Cannot resolve propertyId for folio', folioId, '— aborting to avoid FK violation')
    return { postedCount: 0, totalAmount: 0, skippedCount: 0 }
  }

  // 1. Read tax, service charge, tourism tax from system settings
  const s = await getSettingsMap()
  const taxRate = (s.taxRate as number) ?? NEPAL_VAT_RATE
  const serviceChargeRate = (s.serviceCharge as number) ?? NEPAL_TAX_CONFIG.serviceChargeRate
  const tourismTaxPerNight = (s.tourismTax as number) ?? 0  // Flat NPR per night

  // 2. Calculate all expected posting dates (checkIn to checkOut-1)
  const checkInDate = new Date(checkIn)
  checkInDate.setHours(0, 0, 0, 0)
  const checkOutDate = new Date(checkOut)
  checkOutDate.setHours(0, 0, 0, 0)

  const allDates: Date[] = []
  let current = new Date(checkInDate)
  while (current < checkOutDate) {
    allDates.push(new Date(current))
    current = addDays(current, 1)
  }

  // 3. Filter to dates up to upToDate if specified
  let eligibleDates = allDates
  if (upToDate) {
    const upTo = new Date(upToDate)
    upTo.setHours(23, 59, 59, 999)
    eligibleDates = allDates.filter((d) => d <= upTo)
  }

  if (eligibleDates.length === 0) {
    return { postedCount: 0, totalAmount: 0, skippedCount: 0 }
  }

  // 4. Check for existing postings (avoid duplicates)
  const existingPostings = await db.roomRatePosting.findMany({
    where: { reservationId, status: 'posted' },
    select: { postingDate: true },
  })
  const existingDateSet = new Set(
    existingPostings.map((p) => toDateOnly(new Date(p.postingDate))),
  )

  const newDates = eligibleDates.filter(
    (d) => !existingDateSet.has(toDateOnly(d)),
  )

  if (newDates.length === 0) {
    return {
      postedCount: 0,
      totalAmount: 0,
      skippedCount: eligibleDates.length,
    }
  }

  // 5. Create RoomRatePosting + FolioTransaction records
  // NOTE: propertyId is stamped explicitly on every row. Both models carry a
  // client-side schema default ('prop-001') which is only valid for the local
  // dev seed — in production the active property id differs and the default
  // violates FolioTransaction_propertyId_fkey / RoomRatePosting_propertyId_fkey
  // (prod 23503, 2026-11-26). propertyIdForGl is resolved above with a folio
  // fallback, so it always holds the folio's true property.
  const postingsData: Array<{
    propertyId: string
    reservationId: string
    folioId: string
    roomId: string
    postingDate: Date
    roomRate: number
    taxAmount: number
    serviceCharge: number
    totalAmount: number
    status: string
    postedBy: string
  }> = []

  const transactionsData: Array<{
    propertyId: string
    folioId: string
    transactionType: string
    description: string
    amount: number
    taxAmount: number
    totalAmount: number
    quantity: number
    reference: string
    postedBy: string
  }> = []

  for (const postingDate of newDates) {
    const taxAmount = roomRate * (taxRate / 100)
    const serviceCharge = roomRate * (serviceChargeRate / 100)
    const tourismFee = tourismTaxPerNight  // Flat per-night tourism fee from settings
    const totalAmount = roomRate + taxAmount + serviceCharge + tourismFee
    const dateStr = formatDateShort(postingDate)

    const tempRef = `tmp-${toDateOnly(postingDate)}-${Math.random().toString(36).slice(2, 9)}`

    postingsData.push({
      propertyId: propertyIdForGl!,
      reservationId,
      folioId,
      roomId,
      postingDate,
      roomRate,
      taxAmount: Math.round(taxAmount * 100) / 100,
      serviceCharge: Math.round(serviceCharge * 100) / 100,
      totalAmount: Math.round(totalAmount * 100) / 100,
      status: 'posted',
      postedBy,
    })

    const roomTxnTotal = roomRate + taxAmount
    transactionsData.push({
      propertyId: propertyIdForGl!,
      folioId,
      transactionType: 'room',
      description: `Room Charge - ${roomNumber} - ${dateStr}`,
      amount: roomRate,
      taxAmount: Math.round(taxAmount * 100) / 100,
      totalAmount: Math.round(roomTxnTotal * 100) / 100,
      quantity: 1,
      reference: tempRef,
      postedBy,
    })

    if (serviceCharge > 0) {
      transactionsData.push({
        propertyId: propertyIdForGl!,
        folioId,
        transactionType: 'room',
        description: `Service Charge - ${roomNumber} - ${dateStr}`,
        amount: Math.round(serviceCharge * 100) / 100,
        taxAmount: 0,
        totalAmount: Math.round(serviceCharge * 100) / 100,
        quantity: 1,
        reference: `${tempRef}-sc`,
        postedBy,
      })
    }

    if (tourismFee > 0) {
      transactionsData.push({
        propertyId: propertyIdForGl!,
        folioId,
        transactionType: 'room',
        description: `Tourism Fee - ${roomNumber} - ${dateStr}`,
        amount: Math.round(tourismFee * 100) / 100,
        taxAmount: 0,
        totalAmount: Math.round(tourismFee * 100) / 100,
        quantity: 1,
        reference: `${tempRef}-tf`,
        postedBy,
      })
    }
  }

  // Batch insert postings and transactions
  if (postingsData.length > 0) {
    await db.roomRatePosting.createMany({ data: postingsData })
  }
  if (transactionsData.length > 0) {
    await db.folioTransaction.createMany({ data: transactionsData })
  }

  // 6. Recalculate folio balance
  await recalcFolioBalance(folioId)

  // 7. Recalculate reservation totals
  await recalcReservationTotals(reservationId)

  // 8. Fire-and-forget accounting journal entries
  // The journal must cover the FULL nightly charge (room rate + service
  // charge + tourism fee + VAT on the room rate) so the AR debit matches
  // what landed on the folio — folio balance and GL stay in sync.
  const perNightNet = Math.round((roomRate + (serviceChargeRate / 100) * roomRate + tourismTaxPerNight) * 100) / 100
  const totalNewAmount = newDates.length * perNightNet
  const totalNewTax = newDates.length * roomRate * (taxRate / 100)
  const effectiveGuestName = guestName || `Reservation ${reservationId.slice(0, 8)}`

  postRoomRevenue({
    folioId,
    reservationId,
    guestName: effectiveGuestName,
    amount: totalNewAmount,
    taxAmount: totalNewTax,
    description: `Room charges for ${newDates.length} night(s) — ${roomNumber}`,
    postedBy,
    propertyId: propertyIdForGl,
  }).then(async (posted) => {
    // Link every folio transaction created above to the journal entry so
    // the sync-sales backfill (which re-posts txns with journalEntryId =
    // null) never duplicates them.
    if (posted.entryId && transactionsData.length > 0) {
      const refs = transactionsData.map((t) => t.reference)
      await db.folioTransaction.updateMany({
        where: { folioId, reference: { in: refs } },
        data: { journalEntryId: posted.entryId },
      }).catch(() => {})
    }
  }).catch((err) => console.error('[auto-post] Room revenue posting failed:', err))

  // 9. Invalidate caches
  afterMutation('reservations')

  return {
    postedCount: newDates.length,
    totalAmount: totalNewAmount,
    skippedCount: eligibleDates.length - newDates.length,
  }
}
