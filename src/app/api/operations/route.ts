import { NextRequest, NextResponse } from 'next/server'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { db, withPoolRetry, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { postNightAuditSummary } from '@/lib/accounting/auto-post'
import { getHotelNow, getHotelStartOfDay, DEFAULT_TIMEZONE } from '@/lib/timezone'
import { autoPostRoomRates } from '@/lib/room-rate-auto-post'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── Hotel timezone helpers (replaces manual offset math) ──────
function getNepalNow(): Date { return getHotelNow() }
function getNepalToday(): Date { return getHotelStartOfDay() }

function getNepalTomorrow(): Date {
  const d = getHotelNow()
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)
}

// ─── Friendly label for transaction types ───────────────────────
const TRANSACTION_TYPE_LABELS: Record<string, string> = {
  room: 'Room Revenue',
  f_and_b: 'Food & Beverage',
  laundry: 'Laundry',
  spa: 'Spa & Wellness',
  phone: 'Phone',
  minibar: 'Minibar',
  business_center: 'Business Center',
  miscellaneous: 'Other Services',
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

    const propertyId = await resolvePropertyId(req)

    try {
    const data = await getOrSet(propertyCacheKey('operations:dashboard', propertyId), async () => {
    const nepalToday = getNepalToday()
    const nepalTomorrow = getNepalTomorrow()
    const todayStr = nepalToday.toISOString().split('T')[0]
    const dayOfWeek = getNepalNow().toLocaleDateString('en-US', { weekday: 'long' })

    // ── Parallel queries ───────────────────────────────────────────
    const [
      nightAudits,
      cashierShifts,
      allRooms,
      inHouseReservations,
      todayArrivals,
      todayDepartures,
      walkInReservations,
      noShowReservations,
      cancelledReservations,
      todayTransactions,
      todayPayments,
      todayHkTasks,
      openWorkOrders,
      openPosOrders,
      vipInHouseReservations,
      openFolios,
      property,
      todayArrivalsCheckedIn,
      todayDeparturesDone,
      foliosAboveCredit,
      posPaymentsToday,
      posDirectOrders,
    ] = await withPoolRetry(() => Promise.all([
      // Night audits (last 30)
      db.nightAudit.findMany({
        where: { propertyId },
        orderBy: { businessDate: 'desc' },
        take: 30,
      }),

      // Cashier shifts (last 50, ordered by sessionNo desc)
      db.cashierShift.findMany({
        where: { propertyId },
        orderBy: { sessionNo: 'desc' },
        take: 50,
      }),

      // All rooms
      db.room.findMany({
        where: { propertyId },
        select: { id: true, number: true, status: true, floor: true },
      }),

      // In-house reservations (checked_in, where today falls within stay)
      db.reservation.findMany({
        where: {
          propertyId,
          status: 'checked_in',
          checkIn: { lt: nepalTomorrow },
          checkOut: { gt: nepalToday },
        },
        include: { guest: true, room: true },
      }),

      // Today's arrivals (confirmed/checked_in with checkIn today)
      db.reservation.count({
        where: {
          propertyId,
          checkIn: { gte: nepalToday, lt: nepalTomorrow },
          status: { in: ['confirmed', 'checked_in'] },
        },
      }),

      // Today's departures (checked_out with checkOut today, OR checked_in with checkOut today)
      db.reservation.count({
        where: {
          propertyId,
          checkOut: { gte: nepalToday, lt: nepalTomorrow },
          status: { in: ['checked_in', 'checked_out'] },
        },
      }),

      // Walk-in reservations today
      db.reservation.count({
        where: {
          propertyId,
          reservationType: 'walk_in',
          checkIn: { gte: nepalToday, lt: nepalTomorrow },
          status: { not: 'cancelled' },
        },
      }),

      // No-show reservations today
      db.reservation.count({
        where: {
          propertyId,
          status: 'no_show',
          checkIn: { gte: nepalToday, lt: nepalTomorrow },
        },
      }),

      // Cancelled reservations today
      db.reservation.count({
        where: {
          propertyId,
          status: 'cancelled',
          createdAt: { gte: nepalToday, lt: nepalTomorrow },
        },
      }),

      // Today's folio transactions
      db.folioTransaction.findMany({
        where: {
          propertyId,
          createdAt: { gte: nepalToday, lt: nepalTomorrow },
        },
        select: { transactionType: true, amount: true, taxAmount: true, totalAmount: true },
      }),

      // Today's folio payments
      db.folioPayment.findMany({
        where: {
          propertyId,
          createdAt: { gte: nepalToday, lt: nepalTomorrow },
          status: 'completed',
        },
        select: { paymentMethod: true, amount: true },
      }),

      // Today's HK tasks
      db.hkTask.findMany({
        where: {
          propertyId,
          scheduledTime: { gte: nepalToday, lt: nepalTomorrow },
        },
        select: { id: true, status: true },
      }),

      // Open work orders
      db.workOrder.findMany({
        where: {
          propertyId,
          status: { in: ['open', 'assigned', 'in_progress'] },
        },
        select: { id: true },
      }),

      // Open POS orders
      db.posOrder.findMany({
        where: {
          propertyId,
          status: { in: ['open', 'in_progress', 'ready', 'served'] },
        },
        select: { id: true, totalAmount: true },
      }),

      // VIP in-house guests
      db.reservation.findMany({
        where: {
          propertyId,
          status: 'checked_in',
          checkIn: { lt: nepalTomorrow },
          checkOut: { gt: nepalToday },
          guest: {
            vipLevel: { not: 'none' },
          },
        },
        include: { guest: true, room: true },
      }),

      // Open folios with balance (for pending folio balance)
      db.folio.findMany({
        where: {
          propertyId,
          status: 'open',
          balance: { gt: 0 },
        },
        select: { balance: true },
      }),

      // Property config
      db.property.findFirst({
        where: { id: propertyId },
        select: { totalRooms: true },
      }),

      // Today's arrivals: already checked in
      db.reservation.count({
        where: {
          propertyId,
          checkIn: { gte: nepalToday, lt: nepalTomorrow },
          status: 'checked_in',
        },
      }),

      // Today's departures: already checked out
      db.reservation.count({
        where: {
          propertyId,
          checkOut: { gte: nepalToday, lt: nepalTomorrow },
          status: 'checked_out',
        },
      }),

      // Folios above credit limit
      // TODO: Cross-field comparison (folio.balance > reservation.creditLimit) can't be done in Prisma where.
      // Currently uses schema default creditLimit (15000). For per-reservation limits, filter in app code.
      db.reservation.findMany({
        where: {
          propertyId,
          status: 'checked_in',
          checkIn: { lt: nepalTomorrow },
          checkOut: { gt: nepalToday },
          folios: {
            some: {
              status: 'open',
              balance: { gt: 15000 },
            },
          },
        },
        select: {
          id: true,
          confirmationNo: true,
          creditLimit: true,
          guest: { select: { firstName: true, lastName: true } },
          room: { select: { number: true } },
        },
      }),

      // POS payments taken at the outlets today (cash / card / wallet /
      // credit). room_charge is a folio CHARGE, not a payment — excluded so
      // the cashier summary never double-counts it against folio revenue.
      db.posPayment.findMany({
        where: {
          propertyId,
          createdAt: { gte: nepalToday, lt: nepalTomorrow },
          status: 'completed',
          method: { not: 'room_charge' },
        },
        select: { method: true, amount: true },
      }),

      // POS direct sales settled today (paid at the outlet — never creates
      // folioTransactions). Without this, outlet revenue is invisible to the
      // Operations dashboard (day close KPIs + night audit revenue).
      db.posOrder.findMany({
        where: {
          propertyId,
          status: 'closed',
          // room_charge orders already created folioTransactions (counted in
          // todayTransactions) — exclude to avoid double counting;
          // complimentary orders are gifts, not revenue.
          paymentStatus: { notIn: ['room_charge', 'complimentary'] },
          settledAt: { gte: nepalToday, lt: nepalTomorrow },
        },
        select: { totalAmount: true },
      }),
    ]))

    // ─── Derive values ────────────────────────────────────────────

    const latestAudit = nightAudits[0] ?? null
    // Audit status is only meaningful for TODAY's business date — otherwise
    // a completed audit from a previous day would permanently lock the
    // Run Night Audit button ('completed' forever) instead of resetting
    // to 'pending' for the new business day.
    const latestAuditToday = latestAudit && latestAudit.businessDate >= nepalToday ? latestAudit : null

    const openShifts = cashierShifts.filter((s) => s.status === 'open')
    const closedShifts = cashierShifts.filter((s) => s.status === 'closed')

    // Room counts
    const totalRooms = property?.totalRooms ?? allRooms.length
    const occupiedRooms = allRooms.filter((r) => r.status === 'occupied').length
    const outOfOrderRooms = allRooms.filter((r) => r.status === 'out_of_order').length
    const availableRooms = totalRooms - occupiedRooms - outOfOrderRooms
    const occupancyPercent = totalRooms > 0 ? Math.round((occupiedRooms / totalRooms) * 100) : 0

    // ADR = total room revenue from in-house guests / occupied rooms
    const totalRoomRevenueInHouse = inHouseReservations.reduce((sum, r) => sum + r.roomRate, 0)
    const adr = occupiedRooms > 0 ? Math.round(totalRoomRevenueInHouse / occupiedRooms) : 0

    // RevPAR = ADR × occupancy rate (as decimal)
    const revpar = Math.round(adr * (occupancyPercent / 100))

    // Pending arrivals / departures (front-desk sync state) — used by the
    // night-audit + day-close checklists and the shift handover snapshot
    const todayArrivalsPending = Math.max(0, todayArrivals - todayArrivalsCheckedIn)
    const todayDeparturesPending = Math.max(0, todayDepartures - todayDeparturesDone)

    // ─── Night Audit Data ────────────────────────────────────────
    // Revenue is ALWAYS computed live from today's front-desk folio
    // transactions + in-house room rates + POS direct sales, so the
    // pre-audit view reflects every charge posted during the day.
    // (Previously a stale snapshot from the last audit — possibly days
    // old — masked all front-desk / POS activity.)
    const posDirectRevenue = posDirectOrders.reduce((sum, o) => sum + o.totalAmount, 0)
    const fbRevenueToday = todayTransactions
      .filter((t) => t.transactionType === 'f_and_b')
      .reduce((sum, t) => sum + t.amount, 0)
    const otherRevenueToday = todayTransactions
      .filter((t) => t.transactionType !== 'room' && t.transactionType !== 'f_and_b')
      .reduce((sum, t) => sum + t.amount, 0) + posDirectRevenue
    const totalRevenueTodayLive = todayTransactions.reduce((sum, t) => sum + t.totalAmount, 0) + posDirectRevenue
    const totalTaxToday = todayTransactions.reduce((sum, t) => sum + t.taxAmount, 0)

    const nightAuditRevenue = {
      roomRevenue: totalRoomRevenueInHouse,
      fAndBRevenue: fbRevenueToday,
      otherRevenue: otherRevenueToday,
      totalRevenue: totalRevenueTodayLive,
      totalTax: totalTaxToday,
      netRevenue: totalRevenueTodayLive - totalTaxToday,
    }

    const nightAuditData = {
      // Status is per-business-date: yesterday's audit must not lock today's
      status: latestAuditToday?.status ?? 'pending',
      checklist: [
        { id: 'arrivals', label: 'All arrivals checked in or acknowledged', checked: todayArrivalsPending === 0 },
        { id: 'departures', label: 'All departures checked out or acknowledged', checked: todayDeparturesPending === 0 },
        { id: 'pos_tables', label: 'No open POS tables', checked: openPosOrders.length === 0 },
        { id: 'unposted_charges', label: 'No unposted charges', checked: false },
        { id: 'cashier_recon', label: 'Cashier reconciliation complete', checked: openShifts.length === 0 },
      ],
      revenue: nightAuditRevenue,
      occupancy: {
        percent: occupancyPercent,
        adr,
        revpar,
        totalRooms,
        occupiedRooms,
        availableRooms: Math.max(0, availableRooms),
        outOfOrderRooms,
      },
      previousAudits: nightAudits.slice(0, 7).map((a) => ({
        id: a.id,
        date: a.businessDate,
        revenue: a.totalRevenue,
        occupancy: a.occupancy,
        status: a.status,
        completedBy: a.completedBy ?? '—',
      })),
    }

    // ─── Day Close Data ───────────────────────────────────────────

    // Average room rate from today's active reservations
    const todayActiveReservations = inHouseReservations.length > 0 ? inHouseReservations : []
    const averageRate = todayActiveReservations.length > 0
      ? Math.round(todayActiveReservations.reduce((sum, r) => sum + r.roomRate, 0) / todayActiveReservations.length)
      : 0

    // Total revenue = today's folio transactions + POS direct outlet sales
    // (reuses the live night-audit computation so both views always agree)
    const totalRevenueToday = totalRevenueTodayLive

    // Total payments today = front-desk folio payments + POS outlet payments
    const posPaymentsTotalToday = posPaymentsToday.reduce((sum, p) => sum + p.amount, 0)
    const totalPaymentsToday = todayPayments.reduce((sum, p) => sum + p.amount, 0) + posPaymentsTotalToday

    // Pending folio balance (open folios)
    const pendingFolioBalance = openFolios
      .reduce((sum, f) => sum + f.balance, 0)

    // Revenue breakdown by transaction type (+ POS direct outlet sales)
    const breakdownMap = new Map<string, number>()
    for (const t of todayTransactions) {
      breakdownMap.set(t.transactionType, (breakdownMap.get(t.transactionType) ?? 0) + t.amount)
    }
    if (posDirectRevenue > 0) breakdownMap.set('pos_direct', posDirectRevenue)
    const revenueBreakdown = Array.from(breakdownMap.entries())
      .map(([type, amount]) => ({
        department: type === 'pos_direct'
          ? 'POS Outlets (Direct Sales)'
          : (TRANSACTION_TYPE_LABELS[type] ?? type),
        amount,
        percentage: totalRevenueToday > 0 ? Math.round((amount / totalRevenueToday) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.amount - a.amount)

    const dayCloseData = {
      businessDate: todayStr,
      dayOfWeek,
      checklist: [
        { id: 'dc_arrivals', label: 'All arrivals processed', checked: todayArrivalsPending === 0 },
        { id: 'dc_departures', label: 'All departures processed', checked: todayDeparturesPending === 0 },
        { id: 'dc_charges', label: 'All charges posted to folios', checked: false },
        { id: 'dc_payments', label: 'All payments applied', checked: false },
        { id: 'dc_hk', label: 'Housekeeping tasks reviewed', checked: todayHkTasks.every((t) => t.status !== 'pending') },
        { id: 'dc_pos', label: 'All POS orders closed', checked: openPosOrders.length === 0 },
      ],
      kpis: {
        roomsSold: occupiedRooms,
        arrivals: todayArrivals,
        departures: todayDepartures,
        walkIns: walkInReservations,
        noShows: noShowReservations,
        cancellations: cancelledReservations,
        averageRate,
        totalRevenue: totalRevenueToday,
        totalPayments: totalPaymentsToday,
        pendingFolioBalance,
      },
      revenueBreakdown,
    }

    // ─── Cashier Shift Data ──────────────────────────────────────

    // Active shift: real data or null (no fake fallback)
    const activeShiftRow = openShifts[0] ?? null

    // While a shift is OPEN its totalPayments field is a stale snapshot
    // (only written at close time). Compute LIVE totals from every payment
    // taken since the shift started — front-desk folio payments AND POS
    // outlet payments — so the cashier card and handover balance are
    // correct in real time.
    let liveShiftPayments = 0
    let liveShiftTxnCount = 0
    if (activeShiftRow) {
      const [shiftFolioPayments, shiftPosPayments] = await Promise.all([
        db.folioPayment.findMany({
          where: {
            propertyId,
            status: 'completed',
            createdAt: { gte: activeShiftRow.startDate },
          },
          select: { amount: true },
        }),
        db.posPayment.findMany({
          where: {
            propertyId,
            status: 'completed',
            method: { not: 'room_charge' },
            createdAt: { gte: activeShiftRow.startDate },
          },
          select: { amount: true },
        }),
      ])
      liveShiftPayments =
        shiftFolioPayments.reduce((sum, p) => sum + p.amount, 0) +
        shiftPosPayments.reduce((sum, p) => sum + p.amount, 0)
      liveShiftTxnCount = shiftFolioPayments.length + shiftPosPayments.length
    }

    const activeShift = activeShiftRow
      ? {
          ...activeShiftRow,
          totalPayments: liveShiftPayments,
          transactionCount: liveShiftTxnCount,
        }
      : null

    const shiftHistory = cashierShifts.map((s) => {
      const isOpenActive = activeShiftRow && s.id === activeShiftRow.id && s.status === 'open'
      return {
        id: s.id,
        sessionNo: s.sessionNo,
        cashierName: s.cashierName,
        cashierId: s.cashierId,
        shiftType: s.shiftType,
        startDate: s.startDate,
        endDate: s.endDate,
        openingFloat: s.openingFloat,
        closingFloat: s.closingFloat,
        totalPayments: isOpenActive ? liveShiftPayments : s.totalPayments,
        totalRefunds: s.totalRefunds,
        variance: s.variance ?? (s.closingFloat ? (s.openingFloat + s.totalPayments - s.totalRefunds - s.closingFloat) : 0),
        transactionCount: isOpenActive ? liveShiftTxnCount : (s.transactionCount ?? 0),
        status: s.status,
      }
    })

    // Cashier summary aggregated by payment method — front-desk folio
    // payments PLUS POS outlet payments (cash / card / wallet / credit)
    const paymentMap = new Map<string, { count: number; amount: number }>()
    const addPayment = (method: string, amount: number) => {
      const existing = paymentMap.get(method) ?? { count: 0, amount: 0 }
      existing.count += 1
      existing.amount += amount
      paymentMap.set(method, existing)
    }
    for (const p of todayPayments) addPayment(p.paymentMethod, p.amount)
    for (const p of posPaymentsToday) {
      // POS wallet/bank payments belong with bank transfers in the summary
      addPayment(p.method === 'wallet_bank' ? 'bank_transfer' : p.method, p.amount)
    }

    const cashierSummary = {
      cash: paymentMap.get('cash') ?? { count: 0, amount: 0 },
      card: paymentMap.get('card') ?? { count: 0, amount: 0 },
      bankTransfer: paymentMap.get('bank_transfer') ?? { count: 0, amount: 0 },
      other: (() => {
        // Aggregate all other payment methods
        const excluded = new Set(['cash', 'card', 'bank_transfer'])
        let count = 0
        let amount = 0
        for (const [method, data] of paymentMap) {
          if (!excluded.has(method)) {
            count += data.count
            amount += data.amount
          }
        }
        return { count, amount }
      })(),
    }

    // ─── Shift Handover Data ─────────────────────────────────────

    // In-house guests
    const inHouseCount = inHouseReservations.length

    // HK task completion rate
    const hkCompleted = todayHkTasks.filter((t) => t.status === 'cleaned' || t.status === 'inspected').length
    const hkTotal = todayHkTasks.length
    const hkTaskCompletion = hkTotal > 0 ? Math.round((hkCompleted / hkTotal) * 100) : 0

    // Cashier balance (live: opening float + all payments since shift start)
    const cashierBalance = activeShift
      ? activeShift.openingFloat + liveShiftPayments - activeShift.totalRefunds
      : 0

    // VIP in-house guests
    const vipGuests = vipInHouseReservations.map((r) => ({
      name: r.guest ? `${r.guest.firstName} ${r.guest.lastName}` : 'Unknown',
      room: r.room?.number ?? 'N/A',
      reason: r.guest?.vipLevel
        ? `${r.guest.vipLevel.charAt(0).toUpperCase() + r.guest.vipLevel.slice(1)} tier guest`
        : 'VIP',
    }))

    // Determine shift label from active shift
    const shiftLabel = activeShift?.shiftType
      ? `${activeShift.shiftType.charAt(0).toUpperCase() + activeShift.shiftType.slice(1)} Shift`
      : 'Day'

    const shiftHandoverData = {
      generatedAt: new Date().toISOString(),
      shiftType: shiftLabel,
      outgoingSupervisor: activeShift?.cashierName ?? '—',
      incomingSupervisor: '—',
      acknowledged: false,
      acknowledgedAt: null,
      sections: {
        inHouseGuests: inHouseCount,
        arrivals: { checkedIn: todayArrivalsCheckedIn, pending: Math.max(0, todayArrivalsPending) },
        departures: { done: todayDeparturesDone, pending: Math.max(0, todayDeparturesPending) },
        hkTaskCompletion,
        openWorkOrders: openWorkOrders.length,
        openPosTables: openPosOrders.length,
        cashierBalance,
        pendingFoliosAboveCredit: foliosAboveCredit.length,
        vipInHouse: vipGuests,
        specialNotes: [] as string[],
      },
    }

    return {
      nightAudit: nightAuditData,
      dayClose: dayCloseData,
      cashier: {
        activeShift,
        shiftHistory,
        summary: cashierSummary,
      },
      shiftHandover: shiftHandoverData,
    }
    }, 120000)
    return cachedJson(data, req, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Operations API error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch operations data', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

    const propertyId = await resolvePropertyId(request)

    try {
    const body = await request.json()
    const { action, data } = body

    if (action === 'run-audit') {
      // Calculate real revenue and occupancy from DB
      const nepalToday = getNepalToday()
      const nepalTomorrow = getNepalTomorrow()

      const [inHouseReservations, todayTransactions, allRooms, property, arrivalsCount, departuresCount, posOrdersToday] = await withPoolRetry(() => Promise.all([
        db.reservation.findMany({
          where: {
            propertyId,
            status: 'checked_in',
            checkIn: { lt: nepalTomorrow },
            checkOut: { gt: nepalToday },
          },
          select: { roomRate: true, totalAmount: true },
        }),
        db.folioTransaction.findMany({
          where: { propertyId, createdAt: { gte: nepalToday, lt: nepalTomorrow } },
          select: { transactionType: true, amount: true, taxAmount: true, totalAmount: true },
        }),
        db.room.findMany({ where: { propertyId }, select: { status: true } }),
        db.property.findFirst({ where: { id: propertyId }, select: { totalRooms: true } }),
        // Compute arrivals & departures counts locally (fix scope bug)
        db.reservation.count({
          where: {
            propertyId,
            checkIn: { gte: nepalToday, lt: nepalTomorrow },
            status: { in: ['confirmed', 'checked_in'] },
          },
        }),
        db.reservation.count({
          where: {
            propertyId,
            checkOut: { gte: nepalToday, lt: nepalTomorrow },
            status: { in: ['checked_in', 'checked_out'] },
          },
        }),
        // POS direct sales (cash/card at the outlet) settled today — these
        // never create folioTransactions, so without this query they would
        // be missing from the audit revenue entirely.
        db.posOrder.findMany({
          where: {
            propertyId,
            status: 'closed',
            // room_charge orders already created folioTransactions (counted
            // above) — exclude them to avoid double counting; complimentary
            // orders are gifts, not revenue.
            paymentStatus: { notIn: ['room_charge', 'complimentary'] },
            settledAt: { gte: nepalToday, lt: nepalTomorrow },
          },
          select: { totalAmount: true },
        }),
      ]))

      const totalRooms = property?.totalRooms ?? allRooms.length
      const occupiedRooms = allRooms.filter((r) => r.status === 'occupied').length
      const occupancyPct = totalRooms > 0 ? Math.round((occupiedRooms / totalRooms) * 100) : 0

      const roomRevenue = inHouseReservations.reduce((sum, r) => sum + r.roomRate, 0)
      const fbRevenue = todayTransactions.filter((t) => t.transactionType === 'f_and_b').reduce((sum, t) => sum + t.amount, 0)
      // POS direct sales are folded into otherRevenue (the NightAudit model
      // only has room/f&b/other buckets — F&B outlet splits are too complex
      // to attribute here, so POS direct is reported as other/POS sales).
      const posDirectRevenue = posOrdersToday.reduce((sum, o) => sum + o.totalAmount, 0)
      const otherRevenue = todayTransactions.filter((t) => t.transactionType !== 'room' && t.transactionType !== 'f_and_b').reduce((sum, t) => sum + t.amount, 0) + posDirectRevenue
      const totalRev = todayTransactions.reduce((sum, t) => sum + t.totalAmount, 0) + posDirectRevenue
      const totalTax = todayTransactions.reduce((sum, t) => sum + t.taxAmount, 0)
      const calculatedAdr = occupiedRooms > 0 ? Math.round(roomRevenue / occupiedRooms) : 0
      const calculatedRevpar = Math.round(calculatedAdr * (occupancyPct / 100))

      // Attribution: caller-provided name, else the authenticated user
      const auditUser = String(data?.startedBy ?? '').trim()
        || `${auth.user.firstName} ${auth.user.lastName}`.trim()
        || 'System'

      // The audit work below (auto-posting room charges) runs synchronously
      // inside this request — complete any stale 'in_progress' audits first
      // so they don't pile up as "In Progress" forever in the audit history.
      await db.nightAudit.updateMany({
        where: { propertyId, status: 'in_progress' },
        data: {
          status: 'completed',
          completedAt: new Date(),
          completedBy: auditUser,
        },
      })

      // Use caller-provided values if present, otherwise use computed
      const audit = await db.nightAudit.create({
      data: {
        propertyId,
          businessDate: new Date(),
          status: 'completed',
          startedBy: auditUser,
          completedBy: auditUser,
          startedAt: new Date(),
          completedAt: new Date(),
          roomRevenue: data?.roomRevenue ?? roomRevenue,
          fAndBRevenue: data?.fAndBRevenue ?? fbRevenue,
          otherRevenue: data?.otherRevenue ?? otherRevenue,
          totalRevenue: data?.totalRevenue ?? totalRev,
          totalTax: data?.totalTax ?? totalTax,
          occupancy: data?.occupancy ?? occupancyPct,
          totalRooms,
          occupiedRooms,
          arrivals: arrivalsCount,
          departures: departuresCount,
          adr: data?.adr ?? calculatedAdr,
          revpar: data?.revpar ?? calculatedRevpar,
        },
      })

      // Auto-post night audit summary to journal (fire-and-forget)
      const postedBy = data?.startedBy || `${auth.user.firstName} ${auth.user.lastName}`
      const netRoom = (data?.roomRevenue ?? roomRevenue)
      const netFb = (data?.fAndBRevenue ?? fbRevenue)
      const netOther = (data?.otherRevenue ?? otherRevenue)
      const tax = (data?.totalTax ?? totalTax)
      postNightAuditSummary({
        roomRevenue: netRoom,
        fbRevenue: netFb,
        otherRevenue: netOther,
        taxCollected: tax,
        postedBy,
        propertyId,
      }).catch(() => {})

      // ── Auto-post pending room charges for all in-house reservations ───
      const inHouseWithFolio = await db.reservation.findMany({
        where: {
          propertyId,
          status: 'checked_in',
          checkIn: { lt: nepalTomorrow },
          checkOut: { gt: nepalToday },
        },
        include: {
          room: { select: { id: true, number: true } },
          folios: { select: { id: true } },
          guest: { select: { firstName: true, lastName: true } },
        },
      })

      const autoPostResults: Array<{ reservationId: string; postedCount: number; totalAmount: number }> = []

      for (const res of inHouseWithFolio) {
        if (!res.room || res.folios.length === 0 || res.roomRate <= 0) continue
        try {
          const result = await autoPostRoomRates({
            reservationId: res.id,
            folioId: res.folios[0].id,
            roomId: res.room.id,
            roomNumber: res.room.number,
            roomRate: res.roomRate,
            checkIn: res.checkIn,
            checkOut: res.checkOut,
            postedBy,
            upToDate: nepalToday, // only post up to today
            guestName: res.guest
              ? `${res.guest.firstName} ${res.guest.lastName}`.trim()
              : undefined,
          })
          if (result.postedCount > 0) {
            autoPostResults.push({
              reservationId: res.id,
              postedCount: result.postedCount,
              totalAmount: result.totalAmount,
            })
          }
        } catch (autoPostErr) {
          console.error(`[night-audit] Auto-post failed for reservation ${res.id}:`, autoPostErr)
        }
      }

      afterMutation('operations')

      // Auto check-out expected departures (info-only in run-audit, actual checkout happens in close-day)
      const expectedDepartures = await db.reservation.findMany({
        where: {
          propertyId,
          status: 'checked_in',
          checkOut: { lte: nepalToday },
        },
        select: {
          id: true,
          confirmationNo: true,
          room: { select: { number: true } },
          guest: { select: { firstName: true, lastName: true } },
        },
      })

      return NextResponse.json({
        success: true,
        audit,
        autoPosted: autoPostResults,
        autoPostedSummary: {
          reservationsPosted: autoPostResults.length,
          totalNightsPosted: autoPostResults.reduce((s, r) => s + r.postedCount, 0),
          totalAmountPosted: autoPostResults.reduce((s, r) => s + r.totalAmount, 0),
        },
        expectedDepartures: expectedDepartures.map(d => ({
          reservationId: d.id,
          confirmationNo: d.confirmationNo,
          roomNumber: d.room?.number || 'N/A',
          guestName: d.guest ? `${d.guest.firstName} ${d.guest.lastName}`.trim() : 'Guest',
        })),
      }, { headers: clearCacheHeaders() })
    }

    if (action === 'close-day') {
      // ── Close day: run night audit (auto-post all pending charges + create audit record) ──
      const nepalToday = getNepalToday()
      const nepalTomorrow = getNepalTomorrow()
      const postedBy = data?.closedBy || `${auth.user.firstName} ${auth.user.lastName}`

      // 1. Auto-post pending room charges for all in-house reservations
      const inHouseReservations = await db.reservation.findMany({
        where: {
          propertyId,
          status: 'checked_in',
          checkIn: { lt: nepalTomorrow },
          checkOut: { gt: nepalToday },
        },
        include: {
          room: { select: { id: true, number: true } },
          folios: { select: { id: true } },
          guest: { select: { firstName: true, lastName: true } },
        },
      })

      const autoPostResults: Array<{ reservationId: string; postedCount: number; totalAmount: number }> = []
      for (const res of inHouseReservations) {
        if (!res.room || res.folios.length === 0 || res.roomRate <= 0) continue
        try {
          const result = await autoPostRoomRates({
            reservationId: res.id,
            folioId: res.folios[0].id,
            roomId: res.room.id,
            roomNumber: res.room.number,
            roomRate: res.roomRate,
            checkIn: res.checkIn,
            checkOut: res.checkOut,
            postedBy,
            upToDate: nepalToday,
            guestName: res.guest
              ? `${res.guest.firstName} ${res.guest.lastName}`.trim()
              : undefined,
          })
          if (result.postedCount > 0) {
            autoPostResults.push({
              reservationId: res.id,
              postedCount: result.postedCount,
              totalAmount: result.totalAmount,
            })
          }
        } catch (autoPostErr) {
          console.error(`[close-day] Auto-post failed for reservation ${res.id}:`, autoPostErr)
        }
      }

      // 2. Auto check-out expected departures (guests whose checkOut date has passed)
      const expectedDepartures = await db.reservation.findMany({
        where: {
          propertyId,
          status: 'checked_in',
          checkOut: { lte: nepalToday },
        },
        include: {
          room: { select: { id: true, number: true } },
          guest: { select: { firstName: true, lastName: true } },
          folios: { select: { id: true, balance: true, status: true } },
        },
      })

      const autoCheckOutResults: Array<{ reservationId: string; roomNumber: string; guestName: string; folioBalance: number }> = []

      for (const res of expectedDepartures) {
        try {
          const guestName = res.guest ? `${res.guest.firstName} ${res.guest.lastName}`.trim() : 'Guest'

          // Update room status to vacant_dirty
          if (res.roomId) {
            await db.room.update({
              where: { id: res.roomId },
              data: { status: 'vacant_dirty' },
            })

            // Create housekeeping checkout task (scheduledTime is a REQUIRED
            // field — omitting it throws PrismaClientValidationError and 500s
            // the whole close-day)
            await db.hkTask.create({
              data: {
                roomId: res.roomId,
                taskType: 'checkout',
                priority: 'high',
                status: 'pending',
                assignedTo: null,
                scheduledTime: new Date(),
                notes: `Auto checkout cleaning — ${guestName}`,
                propertyId,
              },
            })
          }

          // Close zero-balance folios
          for (const folio of res.folios) {
            if (folio.status === 'open' && folio.balance <= 0.01) {
              await db.folio.update({
                where: { id: folio.id },
                data: { status: 'closed' },
              })
            }
          }

          // Update reservation status
          await db.reservation.update({
            where: { id: res.id },
            data: { status: 'checked_out' },
          })

          autoCheckOutResults.push({
            reservationId: res.id,
            roomNumber: res.room?.number || 'N/A',
            guestName,
            folioBalance: res.folios.length > 0 ? res.folios[0].balance : 0,
          })
        } catch (checkoutErr) {
          console.error(`[close-day] Auto check-out failed for reservation ${res.id}:`, checkoutErr)
        }
      }

      // 3. Compute revenue/occupancy for the audit record
      const [todayTransactions, allRooms, property, arrivalsCount, departuresCount, posOrdersToday] = await withPoolRetry(() => Promise.all([
        db.folioTransaction.findMany({
          where: { propertyId, createdAt: { gte: nepalToday, lt: nepalTomorrow } },
          select: { transactionType: true, amount: true, taxAmount: true, totalAmount: true },
        }),
        db.room.findMany({ where: { propertyId }, select: { status: true } }),
        db.property.findFirst({ where: { id: propertyId }, select: { totalRooms: true } }),
        db.reservation.count({
          where: {
            propertyId,
            checkIn: { gte: nepalToday, lt: nepalTomorrow },
            status: { in: ['confirmed', 'checked_in'] },
          },
        }),
        db.reservation.count({
          where: {
            propertyId,
            checkOut: { gte: nepalToday, lt: nepalTomorrow },
            status: { in: ['checked_in', 'checked_out'] },
          },
        }),
        // POS direct sales (cash/card at the outlet) settled today — these
        // never create folioTransactions, so include them to avoid missing
        // outlet revenue in the audit.
        db.posOrder.findMany({
          where: {
            propertyId,
            status: 'closed',
            // room_charge orders already created folioTransactions (counted
            // above) — exclude them to avoid double counting; complimentary
            // orders are gifts, not revenue.
            paymentStatus: { notIn: ['room_charge', 'complimentary'] },
            settledAt: { gte: nepalToday, lt: nepalTomorrow },
          },
          select: { totalAmount: true },
        }),
      ]))

      const totalRooms = property?.totalRooms ?? allRooms.length
      const occupiedRooms = allRooms.filter((r) => r.status === 'occupied').length
      const occupancyPct = totalRooms > 0 ? Math.round((occupiedRooms / totalRooms) * 100) : 0
      const roomRevenue = inHouseReservations.reduce((sum, r) => sum + r.roomRate, 0)
      const fbRevenue = todayTransactions.filter((t) => t.transactionType === 'f_and_b').reduce((sum, t) => sum + t.amount, 0)
      // POS direct sales folded into otherRevenue (NightAudit only has
      // room/f&b/other buckets — F&B outlet splits are too complex to
      // attribute here, so POS direct is reported as other/POS sales).
      const posDirectRevenue = posOrdersToday.reduce((sum, o) => sum + o.totalAmount, 0)
      const otherRevenue = todayTransactions.filter((t) => t.transactionType !== 'room' && t.transactionType !== 'f_and_b').reduce((sum, t) => sum + t.amount, 0) + posDirectRevenue
      const totalRev = todayTransactions.reduce((sum, t) => sum + t.totalAmount, 0) + posDirectRevenue
      const totalTax = todayTransactions.reduce((sum, t) => sum + t.taxAmount, 0)
      const calculatedAdr = occupiedRooms > 0 ? Math.round(roomRevenue / occupiedRooms) : 0
      const calculatedRevpar = Math.round(calculatedAdr * (occupancyPct / 100))

      // 3. Create the night audit record — and complete any stale
      // 'in_progress' audits so the history never shows stuck rows
      await db.nightAudit.updateMany({
        where: { propertyId, status: 'in_progress' },
        data: {
          status: 'completed',
          completedAt: new Date(),
          completedBy: postedBy,
        },
      })
      const audit = await db.nightAudit.create({
      data: {
        propertyId,
          businessDate: new Date(),
          status: 'completed',
          startedBy: postedBy,
          completedBy: postedBy,
          startedAt: new Date(),
          completedAt: new Date(),
          roomRevenue,
          fAndBRevenue: fbRevenue,
          otherRevenue,
          totalRevenue: totalRev,
          totalTax,
          occupancy: occupancyPct,
          totalRooms,
          occupiedRooms,
          arrivals: arrivalsCount,
          departures: departuresCount,
          adr: calculatedAdr,
          revpar: calculatedRevpar,
          notes: 'Auto-created by day close',
        },
      })

      // 4. Post night audit summary to accounting journal (fire-and-forget)
      postNightAuditSummary({
        roomRevenue,
        fbRevenue,
        otherRevenue,
        taxCollected: totalTax,
        postedBy,
        propertyId,
      }).catch(() => {})

      // Room statuses changed + HK tasks created above — invalidate those
      // caches too so Room Management / Housekeeping boards refresh.
      afterMutation('rooms')
      afterMutation('housekeeping')
      afterMutation('operations')

      return NextResponse.json({
        success: true,
        message: 'Day closed successfully',
        audit,
        autoPosted: autoPostResults,
        autoPostedSummary: {
          reservationsPosted: autoPostResults.length,
          totalNightsPosted: autoPostResults.reduce((s, r) => s + r.postedCount, 0),
          totalAmountPosted: autoPostResults.reduce((s, r) => s + r.totalAmount, 0),
        },
        autoCheckOut: autoCheckOutResults,
        autoCheckOutSummary: {
          reservationsCheckedOut: autoCheckOutResults.length,
          outstandingBalances: autoCheckOutResults.filter(r => r.folioBalance > 0.01).length,
        },
      }, { headers: clearCacheHeaders() })
    }

    if (action === 'open-shift') {
      // ── Open shift: start a new cashier session ──
      const existingOpen = await db.cashierShift.findFirst({
        where: { propertyId, status: 'open' },
      })
      if (existingOpen) {
        return cachedError('A cashier shift is already open', 400)
      }

      const shiftType = ['morning', 'evening', 'night'].includes(String(data?.shiftType ?? ''))
        ? String(data!.shiftType)
        : 'morning'
      const openingFloat = Math.max(0, Math.round(Number(data?.openingFloat ?? 0) * 100) / 100)
      const cashierName = String(data?.cashierName ?? '').trim()
        || `${auth.user.firstName} ${auth.user.lastName}`.trim()
        || 'Cashier'

      const last = await db.cashierShift.findFirst({
        where: { propertyId },
        orderBy: { sessionNo: 'desc' },
        select: { sessionNo: true },
      })

      const shift = await db.cashierShift.create({
        data: {
          propertyId,
          sessionNo: (last?.sessionNo ?? 0) + 1,
          cashierName,
          shiftType,
          startDate: new Date(),
          openingFloat,
          status: 'open',
        },
      })

      afterMutation('operations')

      return NextResponse.json({
        success: true,
        message: 'Shift opened successfully',
        shift,
      }, { headers: clearCacheHeaders() })
    }

    if (action === 'close-shift') {
      // ── Close shift: record the shift close timestamp ──
      const shiftId = data?.shiftId as string | undefined
      const closingFloat = data?.closingFloat as number | undefined
      const closedBy = data?.closedBy || `${auth.user.firstName} ${auth.user.lastName}`

      if (shiftId) {
        // Close a specific cashier shift
        const shift = await db.cashierShift.findUnique({ where: { id: shiftId } })
        if (!shift) {
          return cachedError('Shift not found', 404)
        }
        if (shift.propertyId !== propertyId) {
          return cachedError('Shift not found', 404)
        }
        if (shift.status === 'closed') {
          return cachedError('Shift is already closed', 400)
        }

        // Calculate totals from this shift's payments: front-desk folio
        // payments PLUS POS outlet payments (property-scoped — previously
        // the missing propertyId filter leaked payments across tenants)
        const [shiftFolioPayments, shiftPosPayments] = await Promise.all([
          db.folioPayment.findMany({
            where: {
              propertyId,
              createdAt: { gte: shift.startDate, lt: new Date() },
              status: 'completed',
            },
            select: { amount: true },
          }),
          db.posPayment.findMany({
            where: {
              propertyId,
              status: 'completed',
              method: { not: 'room_charge' },
              createdAt: { gte: shift.startDate, lt: new Date() },
            },
            select: { amount: true },
          }),
        ])

        const totalPayments =
          shiftFolioPayments.reduce((sum, p) => sum + p.amount, 0) +
          shiftPosPayments.reduce((sum, p) => sum + p.amount, 0)
        const variance = closingFloat != null
          ? shift.openingFloat + totalPayments - 0 - (closingFloat ?? 0)
          : null

        await db.cashierShift.update({
          where: { id: shiftId },
          data: {
            status: 'closed',
            endDate: new Date(),
            closingFloat: closingFloat ?? null,
            totalPayments,
            totalRefunds: 0,
            variance,
            transactionCount: shiftFolioPayments.length + shiftPosPayments.length,
          },
        })
      } else {
        // Close any open shift
        const openShift = await db.cashierShift.findFirst({
          where: { propertyId, status: 'open' },
          orderBy: { sessionNo: 'desc' },
        })

        if (openShift) {
          const [shiftFolioPayments, shiftPosPayments] = await Promise.all([
            db.folioPayment.findMany({
              where: {
                propertyId,
                createdAt: { gte: openShift.startDate, lt: new Date() },
                status: 'completed',
              },
              select: { amount: true },
            }),
            db.posPayment.findMany({
              where: {
                propertyId,
                status: 'completed',
                method: { not: 'room_charge' },
                createdAt: { gte: openShift.startDate, lt: new Date() },
              },
              select: { amount: true },
            }),
          ])

          const totalPayments =
            shiftFolioPayments.reduce((sum, p) => sum + p.amount, 0) +
            shiftPosPayments.reduce((sum, p) => sum + p.amount, 0)
          const variance = closingFloat != null
            ? openShift.openingFloat + totalPayments - 0 - (closingFloat ?? 0)
            : null

          await db.cashierShift.update({
            where: { id: openShift.id },
            data: {
              status: 'closed',
              endDate: new Date(),
              closingFloat: closingFloat ?? null,
              totalPayments,
              totalRefunds: 0,
              variance,
              transactionCount: shiftFolioPayments.length + shiftPosPayments.length,
            },
          })
        }
      }

      afterMutation('operations')

      return NextResponse.json({
        success: true,
        message: 'Shift closed successfully',
        closedAt: new Date().toISOString(),
        closedBy,
      }, { headers: clearCacheHeaders() })
    }

    if (action === 'acknowledge-handover') {
      return NextResponse.json({
        success: true,
        acknowledgedAt: new Date().toISOString(),
        acknowledgedBy: data?.name ?? 'Unknown',
      }, { headers: clearCacheHeaders() })
    }

    return cachedError('Unknown action', 400)
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Operations POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to process operation', 500, msg.substring(0, 300))
  }
}
