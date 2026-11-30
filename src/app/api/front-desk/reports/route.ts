import { NextRequest, NextResponse } from 'next/server'
import NepaliDate from 'nepali-date-converter'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import type {
  FDReportMeta,
  FDOverviewTotals,
  FDArrivalRow,
  FDDepartureRow,
  FDInHouseRow,
  FDOccupancyRow,
  FDRevenueRow,
  FDRoomTypeRow,
  FDSourceRow,
  FDGuestLedgerRow,
  FDPaymentRow,
  FDFolioTxnRow,
  FDCancellationRow,
  FDRoomMoveRow,
  FDActivityLogRow,
  FDCashierRow,
  FDFlashRoomTypeRow,
  FDFlashTotals,
  FDManagerRow,
  FDForecastRow,
  FDSalesRecapRow,
  FDSalesRecapTotals,
  FDRoomGuestLedgerRow,
  FDReservationsRow,
  FDDueBalanceRow,
  FDDailyMovementRow,
  FDConciergeRow,
} from '@/components/modules/front-desk/reports-data'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * Front Desk reports — GET /api/front-desk/reports?type=…&from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * Uniform response (mirrors the POS report contract — user request: "same
 * scenario, full type of reporting in FrontDesk"):
 *   { type, meta: { from, to, bsFrom, bsTo, generatedAt }, rows: […], totals: { … } }
 *
 * Report types:
 *   overview           — chart dashboard over the range (occupancy trend,
 *                        ADR / RevPAR, payment mix, sources, room types,
 *                        status funnel)
 *   arrivals           — reservations checking in over the range
 *   departures         — check-outs with folio balance
 *   in-house           — current occupants snapshot
 *   occupancy          — per-day occupancy % with BS dates + room revenue
 *   revenue            — per-day revenue by posting type (room, F&B, …)
 *   room-type          — room-type performance (reservations, RN, ADR)
 *   source             — source / channel mix with cancellation conversion
 *   guest-ledger       — open folios with outstanding balances
 *   payments           — every folio payment (received by + date & time)
 *   folio-transactions — every folio charge (posted by + date & time)
 *   cancellations      — cancelled + no-show reservations (lost business)
 *   room-moves         — room/date change trail (who moved it and when)
 *   activity-log       — audit trail: every front-desk ActivityLog row with
 *                        WHO did WHAT and WHEN (user + AD/BS date-time),
 *                        filterable by user and action
 *
 * Front Office reports extension:
 *   cashier            — per-cashier collections by method + shift variance
 *                        (user filter = exact cashier name)
 *   flash              — single-day snapshot: KPI payload on totals + one
 *                        row per room type (in-house occupancy / ADR)
 *   manager            — GM daily summary (rooms sold, ADR / RevPAR,
 *                        revenue mix, arrivals, departures, comps, discounts)
 *   room-guest-ledger  — open folios day-ended (brought forward → charges /
 *                        payments → carry forward)
 *   reservations       — booking production: reservations CREATED in range
 *                        (source/status filters apply)
 *   due-balance        — folios with outstanding balance + ageing
 *   daily-movement     — per-day arrivals / departures with pax and stayovers
 *   concierge          — unified concierge-desk activity (wake-up calls,
 *                        lost & found, room service) with WHO + WHEN
 *                        (user + action/category filters)
 *
 * Relocated from Night Audit (user request):
 *   forecast           — Daily Forecast: on-the-books rooms, expected revenue,
 *                        pax and expected arrivals / departures for the 14
 *                        days after the "to" date
 *   sales-recap        — Daily Sales Recapitulation: every revenue center
 *                        (Rooms, POS outlets, minor operating) with gross /
 *                        discount / tax / net and revenue share;
 *                        totals.byCategory rolls it up
 *
 * (The Day End report moved to /api/night-audit/reports and the Material
 *  report to /api/inventory/reports — same envelope contract.)
 *
 * Detail filters (optional):
 *   &source=…  reservation-scoped reports — exact source ('all' = no filter)
 *   &status=…  reservation-scoped reports — exact reservation status
 *   &user=…    activity-log / cashier / concierge — exact user / cashier name
 *   &action=…  activity-log / concierge — exact action / concierge category
 *   meta.sources / meta.users / meta.actions carry the distinct rosters
 *   (scoped to the date range only, so dropdown options never collapse).
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

const REPORT_TYPES = [
  'overview', 'arrivals', 'departures', 'in-house', 'occupancy', 'revenue',
  'room-type', 'source', 'guest-ledger', 'payments', 'folio-transactions',
  'cancellations', 'room-moves', 'activity-log',
  // Front Office reports extension
  'cashier', 'flash', 'manager', 'room-guest-ledger',
  'reservations', 'due-balance', 'daily-movement', 'concierge',
  // Relocated from Night Audit (user request)
  'forecast', 'sales-recap',
]

const TXN_TYPES = ['room', 'f_and_b', 'laundry', 'spa', 'phone', 'minibar', 'business_center', 'miscellaneous'] as const

/** forecast horizon — the 14 days after the "to" date */
const FORECAST_DAYS = 14

/** minor operating revenue centers (folio posting types, display order) */
const MINOR_CENTERS: { type: string; center: string }[] = [
  { type: 'minibar', center: 'Minibar' },
  { type: 'laundry', center: 'Laundry' },
  { type: 'spa', center: 'Spa' },
  { type: 'phone', center: 'Phone' },
  { type: 'business_center', center: 'Business Center' },
  { type: 'miscellaneous', center: 'Miscellaneous' },
]

/** POS outlet type → sales-recap category */
const OUTLET_CATEGORY: Record<string, string> = {
  restaurant: 'Food & Beverage',
  bar: 'Food & Beverage',
  cafe: 'Food & Beverage',
  bakery: 'Food & Beverage',
  spa: 'Minor Operating',
  laundry: 'Minor Operating',
  business_center: 'Minor Operating',
  gift_shop: 'Retail',
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

/** Bikram Sambat formatting — never let a calendar edge crash a report. */
function toBs(date: Date, format = 'YYYY MMMM DD'): string {
  try {
    return new NepaliDate(date).format(format)
  } catch {
    return ''
  }
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const DAY_MS = 24 * 60 * 60 * 1000

function nightsBetween(checkIn: Date, checkOut: Date): number {
  return Math.max(1, Math.round((checkOut.getTime() - checkIn.getTime()) / DAY_MS))
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const type = searchParams.get('type') ?? ''
    if (!type) return bad('A report type is required')
    if (!REPORT_TYPES.includes(type)) return bad('Unknown report type')

    const today = ymd(new Date())
    const fromStr = searchParams.get('from') ?? today
    const toStr = searchParams.get('to') ?? today

    const fromDate = new Date(`${fromStr}T00:00:00`)
    const toDate = new Date(`${toStr}T00:00:00`)
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
      return bad('Invalid from/to date (expected YYYY-MM-DD)')
    }
    if (fromDate.getTime() > toDate.getTime()) return bad('"from" must be on or before "to"')

    const fromStart = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate())
    // "to" is inclusive — query up to (and excluding) the next midnight
    const toEnd = new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate() + 1)
    const days = Math.max(1, Math.round((toEnd.getTime() - fromStart.getTime()) / DAY_MS))

    const meta: FDReportMeta = {
      from: fromStr,
      to: toStr,
      bsFrom: toBs(fromStart),
      bsTo: toBs(toDate),
      generatedAt: new Date().toISOString(),
    }

    // ── detail filters: source / status (reservation scope) and the
    //    activity-log audit axes (user / action). 'all' = no filter.
    const sourceFilter = searchParams.get('source') ?? 'all'
    const statusFilter = searchParams.get('status') ?? 'all'
    const activityUserFilter = searchParams.get('user') ?? 'all'
    const activityActionFilter = searchParams.get('action') ?? 'all'

    /** scope for "reservations whose stay STARTS in range" reports */
    const resScope = (extra: Record<string, unknown> = {}) => ({
      propertyId,
      checkIn: { gte: fromStart, lt: toEnd },
      ...(sourceFilter !== 'all' ? { source: sourceFilter } : {}),
      ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
      ...extra,
    })

    // source roster for the filter dropdown — scoped to the date range only
    // (NOT the source/status filters themselves) so options never collapse
    meta.sources = Array.from(new Set(
      (await db.reservation.findMany({
        where: { propertyId, checkIn: { gte: fromStart, lt: toEnd } },
        select: { source: true },
      }))
        .map((r) => r.source)
        .filter((s): s is string => !!s),
    )).sort((a, b) => a.localeCompare(b))

    // ══════════════════════════════════════════════════════════════
    // OVERVIEW — the analytics dashboard (payload rides on totals)
    // ══════════════════════════════════════════════════════════════
    if (type === 'overview') {
      const [totalRooms, stays, arrivalsAll, payments, txns, openFolios, inHouseNow, newBookings, cxlRows, sourceRows, roomTypeRows, statusRows] = await Promise.all([
        db.room.count({ where: { propertyId } }),
        // stays overlapping the range (checked_in or already checked_out)
        db.reservation.findMany({
          where: {
            propertyId,
            status: { in: ['checked_in', 'checked_out'] },
            checkIn: { lt: toEnd },
            checkOut: { gt: fromStart },
          },
          select: { checkIn: true, checkOut: true, source: true, roomTypeId: true, totalAmount: true, roomType: { select: { name: true } } },
        }),
        // reservations whose stay starts in range (any non-lost status)
        db.reservation.findMany({
          where: { propertyId, checkIn: { gte: fromStart, lt: toEnd }, status: { notIn: ['cancelled', 'no_show'] } },
          select: { checkIn: true, checkOut: true, source: true, roomType: { select: { name: true } }, totalAmount: true, status: true },
        }),
        db.folioPayment.findMany({
          where: { propertyId, status: 'completed', createdAt: { gte: fromStart, lt: toEnd } },
          select: { paymentMethod: true, amount: true },
        }),
        db.folioTransaction.findMany({
          where: { propertyId, isVoided: false, createdAt: { gte: fromStart, lt: toEnd } },
          select: { transactionType: true, totalAmount: true, createdAt: true },
        }),
        db.folio.findMany({
          where: { propertyId, status: 'open' },
          select: { balance: true },
        }),
        db.reservation.count({ where: { propertyId, status: 'checked_in' } }),
        db.reservation.count({ where: { propertyId, createdAt: { gte: fromStart, lt: toEnd } } }),
        db.reservation.findMany({
          where: { propertyId, checkIn: { gte: fromStart, lt: toEnd }, status: { in: ['cancelled', 'no_show'] } },
          select: { status: true },
        }),
        db.reservation.findMany({
          where: { propertyId, checkIn: { gte: fromStart, lt: toEnd } },
          select: { status: true, source: true },
        }),
        db.reservation.findMany({
          where: { propertyId, checkIn: { gte: fromStart, lt: toEnd }, status: { notIn: ['cancelled', 'no_show'] } },
          select: { roomType: { select: { name: true } }, checkIn: true, checkOut: true, totalAmount: true },
        }),
        db.reservation.findMany({
          where: { propertyId, checkIn: { gte: fromStart, lt: toEnd } },
          select: { status: true },
        }),
      ])

      // ── per-day occupancy trend (zero-filled) ──
      const trend: FDOverviewTotals['trend'] = []
      let occupiedRoomNights = 0
      for (let i = 0; i < days; i++) {
        const day = new Date(fromStart.getTime() + i * DAY_MS)
        const nextDay = new Date(day.getTime() + DAY_MS)
        // occupied = stays overlapping the day (checked_in / checked_out
        // statuses — the actual occupancy; confirmed future stays are
        // reflected in the status funnel instead)
        const occupied = stays
          .filter((s) => s.checkIn < nextDay && s.checkOut > day)
          .length
        const arrivals = arrivalsAll.filter((r) => r.checkIn >= day && r.checkIn < nextDay).length
        const departures = stays.filter((r) => r.checkOut >= day && r.checkOut < nextDay).length
        const dayTxns = txns.filter((t) => t.createdAt >= day && t.createdAt < nextDay)
        const revenue = dayTxns.reduce((s, t) => s + t.totalAmount, 0)
        occupiedRoomNights += occupied
        trend.push({
          date: ymd(day),
          bsDate: toBs(day),
          occupancyPct: totalRooms > 0 ? Math.round((occupied / totalRooms) * 100) : 0,
          revenue: round2(revenue),
          arrivals,
          departures,
        })
      }

      const roomRevenue = txns.filter((t) => t.transactionType === 'room').reduce((s, t) => s + t.totalAmount, 0)
      const totalRevenue = txns.reduce((s, t) => s + t.totalAmount, 0)
      const paymentsCollected = payments.reduce((s, p) => s + p.amount, 0)
      const outstanding = openFolios.reduce((s, f) => s + f.balance, 0)

      // ── groupings ──
      const byPaymentMap = new Map<string, { count: number; amount: number }>()
      for (const p of payments) {
        const e = byPaymentMap.get(p.paymentMethod) ?? { count: 0, amount: 0 }
        e.count += 1
        e.amount += p.amount
        byPaymentMap.set(p.paymentMethod, e)
      }

      const bySourceMap = new Map<string, { reservations: number; revenue: number }>()
      for (const r of arrivalsAll) {
        const key = r.source ?? 'unspecified'
        const e = bySourceMap.get(key) ?? { reservations: 0, revenue: 0 }
        e.reservations += 1
        e.revenue += r.totalAmount
        bySourceMap.set(key, e)
      }

      const byRoomTypeMap = new Map<string, { roomNights: number; revenue: number }>()
      for (const r of roomTypeRows) {
        const key = r.roomType?.name ?? 'Unassigned'
        const e = byRoomTypeMap.get(key) ?? { roomNights: 0, revenue: 0 }
        e.roomNights += nightsBetween(r.checkIn, r.checkOut)
        e.revenue += r.totalAmount
        byRoomTypeMap.set(key, e)
      }

      const byStatusMap = new Map<string, number>()
      for (const r of statusRows) byStatusMap.set(r.status, (byStatusMap.get(r.status) ?? 0) + 1)

      const totals = {
        kpis: {
          totalRooms,
          days,
          occupiedRoomNights,
          occupancyPct: totalRooms * days > 0 ? Math.round((occupiedRoomNights / (totalRooms * days)) * 100) : 0,
          adr: occupiedRoomNights > 0 ? round2(roomRevenue / occupiedRoomNights) : 0,
          revpar: totalRooms * days > 0 ? round2(roomRevenue / (totalRooms * days)) : 0,
          roomRevenue: round2(roomRevenue),
          totalRevenue: round2(totalRevenue),
          paymentsCollected: round2(paymentsCollected),
          outstanding: round2(outstanding),
          arrivals: arrivalsAll.length,
          departures: stays.filter((s) => s.checkOut >= fromStart && s.checkOut < toEnd).length,
          inHouseNow,
          newBookings,
          cancellations: cxlRows.filter((r) => r.status === 'cancelled').length,
          noShows: cxlRows.filter((r) => r.status === 'no_show').length,
        },
        trend,
        byPayment: Array.from(byPaymentMap.entries())
          .map(([method, v]) => ({ method, count: v.count, amount: round2(v.amount) }))
          .sort((a, b) => b.amount - a.amount),
        bySource: Array.from(bySourceMap.entries())
          .map(([source, v]) => ({ source, reservations: v.reservations, revenue: round2(v.revenue) }))
          .sort((a, b) => b.revenue - a.revenue),
        byRoomType: Array.from(byRoomTypeMap.entries())
          .map(([roomType, v]) => ({ roomType, roomNights: v.roomNights, revenue: round2(v.revenue) }))
          .sort((a, b) => b.revenue - a.revenue),
        byStatus: Array.from(byStatusMap.entries())
          .map(([status, count]) => ({ status, count }))
          .sort((a, b) => b.count - a.count),
      }
      return NextResponse.json({ type, meta, rows: [], totals }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // ARRIVALS — every reservation checking in over the range
    // ══════════════════════════════════════════════════════════════
    if (type === 'arrivals') {
      const reservations = await db.reservation.findMany({
        where: resScope(),
        include: {
          guest: { select: { firstName: true, lastName: true, vipLevel: true } },
          room: { select: { number: true } },
          roomType: { select: { name: true } },
        },
        orderBy: { checkIn: 'asc' },
        take: 2000,
      })
      const rows: FDArrivalRow[] = reservations.map((r) => ({
        id: r.id,
        confirmationNo: r.confirmationNo,
        guestName: r.guest ? `${r.guest.firstName} ${r.guest.lastName}`.trim() : 'Walk-in',
        vipLevel: r.guest?.vipLevel ?? null,
        roomNumber: r.room?.number ?? null,
        roomTypeName: r.roomType?.name ?? null,
        checkIn: r.checkIn.toISOString(),
        checkOut: r.checkOut.toISOString(),
        nights: nightsBetween(r.checkIn, r.checkOut),
        pax: r.adults + r.children,
        roomRate: round2(r.roomRate),
        totalAmount: round2(r.totalAmount),
        paidAmount: round2(r.paidAmount),
        source: r.source,
        status: r.status,
        bookedBy: r.bookedBy,
        createdAt: r.createdAt.toISOString(),
      }))
      const sum = (fn: (r: FDArrivalRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          reservations: rows.length,
          roomNights: sum((r) => r.nights),
          pax: sum((r) => r.pax),
          revenue: round2(sum((r) => r.totalAmount)),
          paid: round2(sum((r) => r.paidAmount)),
          avgRate: rows.length > 0 ? round2(sum((r) => r.roomRate) / rows.length) : 0,
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // DEPARTURES — check-outs with folio balance
    // ══════════════════════════════════════════════════════════════
    if (type === 'departures') {
      const reservations = await db.reservation.findMany({
        where: resScope({
          checkOut: { gte: fromStart, lt: toEnd },
          checkIn: undefined,
          status: { in: ['confirmed', 'checked_in', 'checked_out'] },
        }),
        include: {
          guest: { select: { firstName: true, lastName: true } },
          room: { select: { number: true } },
          folios: { select: { balance: true, status: true } },
        },
        orderBy: { checkOut: 'asc' },
        take: 2000,
      })
      const rows: FDDepartureRow[] = reservations.map((r) => {
        const openBalance = r.folios.filter((f) => f.status === 'open').reduce((s, f) => s + f.balance, 0)
        return {
          id: r.id,
          confirmationNo: r.confirmationNo,
          guestName: r.guest ? `${r.guest.firstName} ${r.guest.lastName}`.trim() : 'Walk-in',
          roomNumber: r.room?.number ?? null,
          checkOut: r.checkOut.toISOString(),
          nights: nightsBetween(r.checkIn, r.checkOut),
          totalAmount: round2(r.totalAmount),
          paidAmount: round2(r.paidAmount),
          folioBalance: round2(openBalance > 0 ? openBalance : Math.max(0, r.totalAmount - r.paidAmount)),
          paymentStatus: r.paymentStatus,
          status: r.status,
          source: r.source,
        }
      })
      const sum = (fn: (r: FDDepartureRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          departures: rows.length,
          roomNights: sum((r) => r.nights),
          revenue: round2(sum((r) => r.totalAmount)),
          paid: round2(sum((r) => r.paidAmount)),
          outstanding: round2(sum((r) => r.folioBalance)),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // IN-HOUSE — current occupants snapshot
    // ══════════════════════════════════════════════════════════════
    if (type === 'in-house') {
      const reservations = await db.reservation.findMany({
        where: {
          propertyId,
          status: 'checked_in',
          ...(sourceFilter !== 'all' ? { source: sourceFilter } : {}),
        },
        include: {
          guest: { select: { firstName: true, lastName: true, vipLevel: true } },
          room: { select: { number: true } },
          roomType: { select: { name: true } },
          folios: { select: { balance: true, status: true } },
        },
        orderBy: [{ room: { number: 'asc' } }],
        take: 1000,
      })
      const now = Date.now()
      const rows: FDInHouseRow[] = reservations.map((r) => {
        const openBalance = r.folios.filter((f) => f.status === 'open').reduce((s, f) => s + f.balance, 0)
        return {
          id: r.id,
          confirmationNo: r.confirmationNo,
          guestName: r.guest ? `${r.guest.firstName} ${r.guest.lastName}`.trim() : 'Walk-in',
          vipLevel: r.guest?.vipLevel ?? null,
          roomNumber: r.room?.number ?? null,
          roomTypeName: r.roomType?.name ?? null,
          checkIn: r.checkIn.toISOString(),
          checkOut: r.checkOut.toISOString(),
          nightsStayed: Math.max(0, Math.floor((now - r.checkIn.getTime()) / DAY_MS)),
          nightsRemaining: Math.max(0, Math.ceil((r.checkOut.getTime() - now) / DAY_MS)),
          pax: r.adults + r.children,
          folioBalance: round2(openBalance),
          totalAmount: round2(r.totalAmount),
          paidAmount: round2(r.paidAmount),
          bookedBy: r.bookedBy,
        }
      })
      const sum = (fn: (r: FDInHouseRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          guests: rows.length,
          pax: sum((r) => r.pax),
          charges: round2(sum((r) => r.totalAmount)),
          paid: round2(sum((r) => r.paidAmount)),
          outstanding: round2(sum((r) => r.folioBalance)),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // OCCUPANCY — per-day occupancy % with room revenue
    // ══════════════════════════════════════════════════════════════
    if (type === 'occupancy') {
      const [totalRooms, stays, arrivalsAll, roomTxns] = await Promise.all([
        db.room.count({ where: { propertyId } }),
        db.reservation.findMany({
          where: {
            propertyId,
            status: { in: ['checked_in', 'checked_out'] },
            checkIn: { lt: toEnd },
            checkOut: { gt: fromStart },
          },
          select: { checkIn: true, checkOut: true },
        }),
        db.reservation.findMany({
          where: { propertyId, checkIn: { gte: fromStart, lt: toEnd }, status: { notIn: ['cancelled', 'no_show'] } },
          select: { checkIn: true },
        }),
        db.folioTransaction.findMany({
          where: { propertyId, transactionType: 'room', isVoided: false, createdAt: { gte: fromStart, lt: toEnd } },
          select: { totalAmount: true, createdAt: true },
        }),
      ])
      const rows: FDOccupancyRow[] = []
      for (let i = 0; i < days; i++) {
        const day = new Date(fromStart.getTime() + i * DAY_MS)
        const nextDay = new Date(day.getTime() + DAY_MS)
        const occupied = stays.filter((s) => s.checkIn < nextDay && s.checkOut > day).length
        const roomRevenue = roomTxns
          .filter((t) => t.createdAt >= day && t.createdAt < nextDay)
          .reduce((s, t) => s + t.totalAmount, 0)
        rows.push({
          date: ymd(day),
          bsDate: toBs(day),
          totalRooms,
          occupied,
          occupancyPct: totalRooms > 0 ? Math.round((occupied / totalRooms) * 100) : 0,
          arrivals: arrivalsAll.filter((r) => r.checkIn >= day && r.checkIn < nextDay).length,
          departures: stays.filter((r) => r.checkOut >= day && r.checkOut < nextDay).length,
          roomRevenue: round2(roomRevenue),
        })
      }
      const occupiedSum = rows.reduce((s, r) => s + r.occupied, 0)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          days: rows.length,
          totalRooms,
          avgOccupancyPct: totalRooms * rows.length > 0 ? Math.round((occupiedSum / (totalRooms * rows.length)) * 100) : 0,
          arrivals: rows.reduce((s, r) => s + r.arrivals, 0),
          departures: rows.reduce((s, r) => s + r.departures, 0),
          totalRoomRevenue: round2(rows.reduce((s, r) => s + r.roomRevenue, 0)),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // REVENUE — per-day revenue by posting type
    // ══════════════════════════════════════════════════════════════
    if (type === 'revenue') {
      const txns = await db.folioTransaction.findMany({
        where: { propertyId, isVoided: false, createdAt: { gte: fromStart, lt: toEnd } },
        select: { transactionType: true, totalAmount: true, createdAt: true },
      })
      const rows: FDRevenueRow[] = []
      for (let i = 0; i < days; i++) {
        const day = new Date(fromStart.getTime() + i * DAY_MS)
        const nextDay = new Date(day.getTime() + DAY_MS)
        const dayTxns = txns.filter((t) => t.createdAt >= day && t.createdAt < nextDay)
        const byType: Record<string, number> = {}
        for (const t of dayTxns) byType[t.transactionType] = (byType[t.transactionType] ?? 0) + t.totalAmount
        const row: FDRevenueRow = {
          date: ymd(day),
          bsDate: toBs(day),
          room: round2(byType.room ?? 0),
          f_and_b: round2(byType.f_and_b ?? 0),
          laundry: round2(byType.laundry ?? 0),
          spa: round2(byType.spa ?? 0),
          phone: round2(byType.phone ?? 0),
          minibar: round2(byType.minibar ?? 0),
          business_center: round2(byType.business_center ?? 0),
          miscellaneous: round2(byType.miscellaneous ?? 0),
          total: 0,
        }
        row.total = round2(TXN_TYPES.reduce((s, t) => s + row[t], 0))
        rows.push(row)
      }
      const totals: Record<string, number> = { days: rows.length }
      for (const t of TXN_TYPES) totals[t] = round2(rows.reduce((s, r) => s + r[t], 0))
      totals.total = round2(rows.reduce((s, r) => s + r.total, 0))
      return NextResponse.json({ type, meta, rows, totals }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // ROOM-TYPE — performance per room type
    // ══════════════════════════════════════════════════════════════
    if (type === 'room-type') {
      const [reservations, roomTypeCounts] = await Promise.all([
        db.reservation.findMany({
          where: resScope({ status: { notIn: ['cancelled', 'no_show'] } }),
          include: { roomType: { select: { name: true } } },
          take: 3000,
        }),
        db.room.findMany({
          where: { propertyId },
          select: { typeId: true, type: { select: { name: true } } },
        }),
      ])
      const roomsByType = new Map<string, number>()
      for (const rm of roomTypeCounts) {
        const key = rm.type?.name ?? 'Unassigned'
        roomsByType.set(key, (roomsByType.get(key) ?? 0) + 1)
      }
      const map = new Map<string, { reservations: number; roomNights: number; revenue: number }>()
      for (const r of reservations) {
        const key = r.roomType?.name ?? 'Unassigned'
        const e = map.get(key) ?? { reservations: 0, roomNights: 0, revenue: 0 }
        e.reservations += 1
        e.roomNights += nightsBetween(r.checkIn, r.checkOut)
        e.revenue += r.totalAmount
        map.set(key, e)
      }
      const totalRevenue = Array.from(map.values()).reduce((s, v) => s + v.revenue, 0)
      const rows: FDRoomTypeRow[] = Array.from(map.entries())
        .map(([roomType, v]) => ({
          roomType,
          rooms: roomsByType.get(roomType) ?? 0,
          reservations: v.reservations,
          roomNights: v.roomNights,
          revenue: round2(v.revenue),
          adr: v.roomNights > 0 ? round2(v.revenue / v.roomNights) : 0,
          sharePct: totalRevenue > 0 ? Math.round((v.revenue / totalRevenue) * 100) : 0,
        }))
        .sort((a, b) => b.revenue - a.revenue)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          roomTypes: rows.length,
          reservations: rows.reduce((s, r) => s + r.reservations, 0),
          roomNights: rows.reduce((s, r) => s + r.roomNights, 0),
          revenue: round2(totalRevenue),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // SOURCE — channel mix with cancellation conversion
    // ══════════════════════════════════════════════════════════════
    if (type === 'source') {
      const reservations = await db.reservation.findMany({
        where: {
          propertyId,
          checkIn: { gte: fromStart, lt: toEnd },
          ...(sourceFilter !== 'all' ? { source: sourceFilter } : {}),
        },
        select: { source: true, status: true, checkIn: true, checkOut: true, totalAmount: true },
        take: 4000,
      })
      const map = new Map<string, { total: number; kept: number; roomNights: number; revenue: number; cancelled: number; noShow: number }>()
      for (const r of reservations) {
        const key = r.source ?? 'unspecified'
        const e = map.get(key) ?? { total: 0, kept: 0, roomNights: 0, revenue: 0, cancelled: 0, noShow: 0 }
        e.total += 1
        if (r.status === 'cancelled') e.cancelled += 1
        else if (r.status === 'no_show') e.noShow += 1
        else {
          e.kept += 1
          e.roomNights += nightsBetween(r.checkIn, r.checkOut)
          e.revenue += r.totalAmount
        }
        map.set(key, e)
      }
      const rows: FDSourceRow[] = Array.from(map.entries())
        .map(([source, v]) => ({
          source,
          reservations: v.total,
          roomNights: v.roomNights,
          revenue: round2(v.revenue),
          avgRate: v.roomNights > 0 ? round2(v.revenue / v.roomNights) : 0,
          cancelled: v.cancelled,
          noShow: v.noShow,
          cancelRate: v.total > 0 ? Math.round(((v.cancelled + v.noShow) / v.total) * 100) : 0,
        }))
        .sort((a, b) => b.revenue - a.revenue)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          sources: rows.length,
          reservations: rows.reduce((s, r) => s + r.reservations, 0),
          roomNights: rows.reduce((s, r) => s + r.roomNights, 0),
          revenue: round2(rows.reduce((s, r) => s + r.revenue, 0)),
          cancelled: rows.reduce((s, r) => s + r.cancelled, 0),
          noShows: rows.reduce((s, r) => s + r.noShow, 0),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // GUEST LEDGER — open folios with outstanding balances
    // ══════════════════════════════════════════════════════════════
    if (type === 'guest-ledger') {
      const folios = await db.folio.findMany({
        where: { propertyId, status: 'open' },
        include: {
          guest: { select: { firstName: true, lastName: true } },
          reservation: { select: { confirmationNo: true, room: { select: { number: true } } } },
          transactions: { select: { createdAt: true }, orderBy: { createdAt: 'desc' }, take: 1 },
        },
        orderBy: { balance: 'desc' },
        take: 500,
      })
      const rows: FDGuestLedgerRow[] = folios.map((f) => ({
        id: f.id,
        folioNo: f.id.slice(-8).toUpperCase(),
        guestName: f.guest ? `${f.guest.firstName} ${f.guest.lastName}`.trim() : '—',
        folioType: f.folioType,
        status: f.status,
        confirmationNo: f.reservation?.confirmationNo ?? null,
        roomNumber: f.reservation?.room?.number ?? null,
        balance: round2(f.balance),
        lastTransactionAt: f.transactions[0]?.createdAt.toISOString() ?? null,
        openedAt: f.createdAt.toISOString(),
      }))
      return NextResponse.json({
        type, meta, rows,
        totals: {
          folios: rows.length,
          outstanding: round2(rows.reduce((s, r) => s + r.balance, 0)),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // PAYMENTS — every folio payment (settlement ledger)
    // ══════════════════════════════════════════════════════════════
    if (type === 'payments') {
      const payments = await db.folioPayment.findMany({
        where: { propertyId, createdAt: { gte: fromStart, lt: toEnd } },
        include: {
          folio: {
            select: {
              guest: { select: { firstName: true, lastName: true } },
              reservation: { select: { confirmationNo: true, room: { select: { number: true } } } },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
        take: 2000,
      })
      const rows: FDPaymentRow[] = payments.map((p) => ({
        id: p.id,
        createdAt: p.createdAt.toISOString(),
        bsDate: toBs(p.createdAt),
        guestName: p.folio?.guest ? `${p.folio.guest.firstName} ${p.folio.guest.lastName}`.trim() : '—',
        confirmationNo: p.folio?.reservation?.confirmationNo ?? null,
        roomNumber: p.folio?.reservation?.room?.number ?? null,
        method: p.paymentMethod,
        amount: round2(p.amount),
        reference: p.reference,
        cardType: p.cardType,
        receivedBy: p.receivedBy,
        status: p.status,
      }))
      const byMethod: Record<string, number> = {}
      for (const p of payments) byMethod[p.paymentMethod] = round2((byMethod[p.paymentMethod] ?? 0) + p.amount)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          payments: rows.length,
          total: round2(rows.reduce((s, r) => s + r.amount, 0)),
          byMethod,
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // FOLIO TRANSACTIONS — every posting (who posted what and when)
    // ══════════════════════════════════════════════════════════════
    if (type === 'folio-transactions') {
      const txns = await db.folioTransaction.findMany({
        where: { propertyId, createdAt: { gte: fromStart, lt: toEnd } },
        include: {
          folio: {
            select: {
              guest: { select: { firstName: true, lastName: true } },
              reservation: { select: { room: { select: { number: true } } } },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
        take: 2000,
      })
      const rows: FDFolioTxnRow[] = txns.map((t) => ({
        id: t.id,
        createdAt: t.createdAt.toISOString(),
        bsDate: toBs(t.createdAt),
        guestName: t.folio?.guest ? `${t.folio.guest.firstName} ${t.folio.guest.lastName}`.trim() : '—',
        confirmationNo: null,
        roomNumber: t.folio?.reservation?.room?.number ?? null,
        transactionType: t.transactionType,
        description: t.description,
        quantity: t.quantity,
        amount: round2(t.amount),
        taxAmount: round2(t.taxAmount),
        totalAmount: round2(t.totalAmount),
        outlet: t.outlet,
        postedBy: t.postedBy,
        isVoided: t.isVoided,
      }))
      const active = rows.filter((r) => !r.isVoided)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          postings: rows.length,
          voided: rows.length - active.length,
          amount: round2(active.reduce((s, r) => s + r.amount, 0)),
          tax: round2(active.reduce((s, r) => s + r.taxAmount, 0)),
          total: round2(active.reduce((s, r) => s + r.totalAmount, 0)),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // CANCELLATIONS — cancelled + no-show reservations
    // ══════════════════════════════════════════════════════════════
    if (type === 'cancellations') {
      const reservations = await db.reservation.findMany({
        where: resScope({ status: { in: ['cancelled', 'no_show'] } }),
        include: {
          guest: { select: { firstName: true, lastName: true } },
          room: { select: { number: true } },
        },
        orderBy: { updatedAt: 'desc' },
        take: 2000,
      })
      const rows: FDCancellationRow[] = reservations.map((r) => ({
        id: r.id,
        confirmationNo: r.confirmationNo,
        guestName: r.guest ? `${r.guest.firstName} ${r.guest.lastName}`.trim() : 'Walk-in',
        roomNumber: r.room?.number ?? null,
        checkIn: r.checkIn.toISOString(),
        checkOut: r.checkOut.toISOString(),
        nights: nightsBetween(r.checkIn, r.checkOut),
        totalAmount: round2(r.totalAmount),
        status: r.status,
        source: r.source,
        bookedBy: r.bookedBy,
        updatedAt: r.updatedAt.toISOString(),
        bsDate: toBs(r.updatedAt),
      }))
      return NextResponse.json({
        type, meta, rows,
        totals: {
          cancelled: rows.filter((r) => r.status === 'cancelled').length,
          noShows: rows.filter((r) => r.status === 'no_show').length,
          lostValue: round2(rows.reduce((s, r) => s + r.totalAmount, 0)),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // ROOM MOVES — who moved what and when
    // ══════════════════════════════════════════════════════════════
    if (type === 'room-moves') {
      const moves = await db.roomMoveLog.findMany({
        where: { propertyId, createdAt: { gte: fromStart, lt: toEnd } },
        orderBy: { createdAt: 'desc' },
        take: 1000,
      })
      const rows: FDRoomMoveRow[] = moves.map((m) => ({
        id: m.id,
        createdAt: m.createdAt.toISOString(),
        bsDate: toBs(m.createdAt),
        confirmationNo: m.confirmationNo,
        moveType: m.moveType,
        fromRoom: m.fromRoomNumber,
        toRoom: m.toRoomNumber,
        fromDate: m.fromCheckIn ? ymd(new Date(m.fromCheckIn)) : null,
        toDate: m.toCheckIn ? ymd(new Date(m.toCheckIn)) : null,
        reason: m.reason,
        changedByName: m.changedByName,
      }))
      return NextResponse.json({
        type, meta, rows,
        totals: {
          moves: rows.length,
          roomChanges: rows.filter((r) => r.moveType === 'room_change').length,
          dateChanges: rows.filter((r) => r.moveType === 'date_change').length,
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // ACTIVITY LOG — the audit trail (user + date & time)
    // ══════════════════════════════════════════════════════════════
    if (type === 'activity-log') {
      // front-desk scope: the mutation tracker logs every authenticated
      // write under module 'Front Desk' (reservations, check-in/out,
      // folios, guests, rooms, room moves…)
      const baseWhere = {
        OR: [{ propertyId }, { propertyId: null }],
        module: 'Front Desk',
        createdAt: { gte: fromStart, lt: toEnd },
      }
      // rosters scoped BEFORE the user/action filters so options persist
      const [rosterLogs, logs] = await Promise.all([
        db.activityLog.findMany({
          where: baseWhere,
          select: { userName: true, action: true },
          take: 5000,
        }),
        db.activityLog.findMany({
          where: {
            ...baseWhere,
            ...(activityUserFilter !== 'all' ? { userName: activityUserFilter } : {}),
            ...(activityActionFilter !== 'all' ? { action: activityActionFilter } : {}),
          },
          orderBy: { createdAt: 'desc' },
          take: 2000,
        }),
      ])
      meta.users = Array.from(new Set(
        rosterLogs.map((l) => l.userName).filter((u): u is string => !!u),
      )).sort((a, b) => a.localeCompare(b))
      meta.actions = Array.from(new Set(rosterLogs.map((l) => l.action))).sort((a, b) => a.localeCompare(b))

      const rows: FDActivityLogRow[] = logs.map((l) => ({
        id: l.id,
        createdAt: l.createdAt.toISOString(),
        bsDate: toBs(l.createdAt),
        userName: l.userName,
        action: l.action,
        details: l.details,
        module: l.module,
        ipAddress: l.ipAddress,
      }))
      const byAction: Record<string, number> = {}
      for (const l of logs) byAction[l.action] = (byAction[l.action] ?? 0) + 1
      const times = logs.map((l) => l.createdAt.getTime()).sort((a, b) => a - b)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          total: rows.length,
          users: new Set(rows.map((r) => r.userName)).size,
          firstAt: times.length > 0 ? new Date(times[0]).toISOString() : null,
          lastAt: times.length > 0 ? new Date(times[times.length - 1]).toISOString() : null,
          byAction,
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // CASHIER — per-cashier collections by method + shift variance
    // ══════════════════════════════════════════════════════════════
    if (type === 'cashier') {
      const [payments, shifts] = await Promise.all([
        db.folioPayment.findMany({
          where: { propertyId, createdAt: { gte: fromStart, lt: toEnd } },
          select: { receivedBy: true, paymentMethod: true, amount: true },
          take: 4000,
        }),
        db.cashierShift.findMany({
          where: { propertyId, startDate: { gte: fromStart, lt: toEnd } },
          select: { cashierName: true, variance: true },
          take: 1000,
        }),
      ])
      // cashier roster scoped to the range only (BEFORE the user filter)
      meta.users = Array.from(new Set([
        ...payments.map((p) => p.receivedBy).filter((n): n is string => !!n),
        ...shifts.map((s) => s.cashierName),
      ])).sort((a, b) => a.localeCompare(b))

      const paymentsIn = activityUserFilter !== 'all'
        ? payments.filter((p) => p.receivedBy === activityUserFilter)
        : payments
      const shiftsIn = activityUserFilter !== 'all'
        ? shifts.filter((s) => s.cashierName === activityUserFilter)
        : shifts

      const map = new Map<string, {
        payments: number; cash: number; card: number; bankTransfer: number
        cheque: number; cityLedger: number; other: number; total: number
        shifts: number; variance: number
      }>()
      const bucket = (name: string) => {
        let e = map.get(name)
        if (!e) {
          e = { payments: 0, cash: 0, card: 0, bankTransfer: 0, cheque: 0, cityLedger: 0, other: 0, total: 0, shifts: 0, variance: 0 }
          map.set(name, e)
        }
        return e
      }
      for (const p of paymentsIn) {
        const e = bucket(p.receivedBy ?? 'Unattributed')
        e.payments += 1
        if (p.paymentMethod === 'cash') e.cash += p.amount
        else if (p.paymentMethod === 'card') e.card += p.amount
        else if (p.paymentMethod === 'bank_transfer') e.bankTransfer += p.amount
        else if (p.paymentMethod === 'cheque') e.cheque += p.amount
        else if (p.paymentMethod === 'city_ledger') e.cityLedger += p.amount
        else e.other += p.amount // voucher + gift_card + foreign_currency
        e.total += p.amount
      }
      for (const s of shiftsIn) {
        const e = bucket(s.cashierName)
        e.shifts += 1
        e.variance += s.variance ?? 0
      }
      const rows: FDCashierRow[] = Array.from(map.entries())
        .map(([cashier, v]) => ({
          cashier,
          payments: v.payments,
          cash: round2(v.cash),
          card: round2(v.card),
          bankTransfer: round2(v.bankTransfer),
          cheque: round2(v.cheque),
          cityLedger: round2(v.cityLedger),
          other: round2(v.other),
          total: round2(v.total),
          shifts: v.shifts,
          variance: round2(v.variance),
        }))
        .sort((a, b) => b.total - a.total)
      const sum = (fn: (r: FDCashierRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          cashiers: rows.length,
          payments: sum((r) => r.payments),
          cash: round2(sum((r) => r.cash)),
          card: round2(sum((r) => r.card)),
          bankTransfer: round2(sum((r) => r.bankTransfer)),
          cheque: round2(sum((r) => r.cheque)),
          cityLedger: round2(sum((r) => r.cityLedger)),
          other: round2(sum((r) => r.other)),
          total: round2(sum((r) => r.total)),
          shifts: sum((r) => r.shifts),
          variance: round2(sum((r) => r.variance)),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // FLASH — single-day snapshot (KPIs on totals + room-type rows)
    // ══════════════════════════════════════════════════════════════
    if (type === 'flash') {
      const [roomTypes, rooms, stays, fAndBTxns, otherTxns, arrivalsAll, departuresAll, inHouseNow, dueOutTomorrow, payments] = await Promise.all([
        db.roomType.findMany({ where: { propertyId }, select: { id: true, name: true } }),
        db.room.findMany({ where: { propertyId }, select: { typeId: true } }),
        // in-house stays overlapping the range
        db.reservation.findMany({
          where: { propertyId, status: 'checked_in', checkIn: { lt: toEnd }, checkOut: { gt: fromStart } },
          select: { roomTypeId: true, roomRate: true, checkIn: true, checkOut: true },
        }),
        db.folioTransaction.findMany({
          where: { propertyId, isVoided: false, transactionType: 'f_and_b', createdAt: { gte: fromStart, lt: toEnd } },
          select: { totalAmount: true },
        }),
        db.folioTransaction.findMany({
          where: { propertyId, isVoided: false, createdAt: { gte: fromStart, lt: toEnd }, transactionType: { notIn: ['room', 'f_and_b'] } },
          select: { totalAmount: true },
        }),
        db.reservation.count({ where: { propertyId, checkIn: { gte: fromStart, lt: toEnd } } }),
        db.reservation.count({ where: { propertyId, checkOut: { gte: fromStart, lt: toEnd } } }),
        db.reservation.count({ where: { propertyId, status: 'checked_in' } }),
        db.reservation.count({
          where: { propertyId, status: 'checked_in', checkOut: { gte: toEnd, lt: new Date(toEnd.getTime() + DAY_MS) } },
        }),
        db.folioPayment.findMany({
          where: { propertyId, status: 'completed', createdAt: { gte: fromStart, lt: toEnd } },
          select: { paymentMethod: true, amount: true },
        }),
      ])
      // nights of each stay that fall inside the range (roomRate × nights)
      const nightsInRange = (ci: Date, co: Date): number => {
        const start = Math.max(ci.getTime(), fromStart.getTime())
        const end = Math.min(co.getTime(), toEnd.getTime())
        return Math.max(0, Math.round((end - start) / DAY_MS))
      }
      const roomsByType = new Map<string, number>()
      for (const rm of rooms) roomsByType.set(rm.typeId, (roomsByType.get(rm.typeId) ?? 0) + 1)
      const nameById = new Map(roomTypes.map((rt) => [rt.id, rt.name]))
      const map = new Map<string, { rooms: number; occupied: number; roomRevenue: number }>()
      for (const rt of roomTypes) map.set(rt.id, { rooms: roomsByType.get(rt.id) ?? 0, occupied: 0, roomRevenue: 0 })
      for (const s of stays) {
        const key = s.roomTypeId ?? 'unassigned'
        let e = map.get(key)
        if (!e) {
          e = { rooms: 0, occupied: 0, roomRevenue: 0 }
          map.set(key, e)
        }
        e.occupied += 1
        e.roomRevenue += s.roomRate * nightsInRange(s.checkIn, s.checkOut)
      }
      const rows: FDFlashRoomTypeRow[] = Array.from(map.entries())
        .map(([id, v]) => ({
          roomType: nameById.get(id) ?? 'Unassigned',
          rooms: v.rooms,
          occupied: v.occupied,
          occupancyPct: v.rooms > 0 ? Math.round((v.occupied / v.rooms) * 100) : 0,
          adr: v.occupied > 0 ? round2(v.roomRevenue / v.occupied) : 0,
          roomRevenue: round2(v.roomRevenue),
        }))
        .sort((a, b) => b.roomRevenue - a.roomRevenue)
      const totalRooms = rooms.length
      const occupied = stays.length
      const roomRevenue = rows.reduce((s, r) => s + r.roomRevenue, 0)
      const fAndBRevenue = fAndBTxns.reduce((s, t) => s + t.totalAmount, 0)
      const otherRevenue = otherTxns.reduce((s, t) => s + t.totalAmount, 0)
      const paymentsCollected = payments.reduce((s, p) => s + p.amount, 0)
      const byMethod: Record<string, number> = {}
      for (const p of payments) byMethod[p.paymentMethod] = round2((byMethod[p.paymentMethod] ?? 0) + p.amount)
      const totals: FDFlashTotals = {
        kpis: {
          totalRooms,
          occupied,
          occupancyPct: totalRooms > 0 ? Math.round((occupied / totalRooms) * 100) : 0,
          adr: occupied > 0 ? round2(roomRevenue / occupied) : 0,
          revpar: totalRooms > 0 ? round2(roomRevenue / totalRooms) : 0,
          roomRevenue: round2(roomRevenue),
          fAndBRevenue: round2(fAndBRevenue),
          otherRevenue: round2(otherRevenue),
          arrivals: arrivalsAll,
          departures: departuresAll,
          inHouseNow,
          dueOutTomorrow,
          paymentsCollected: round2(paymentsCollected),
        },
        byMethod,
      }
      return NextResponse.json({ type, meta, rows, totals }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // MANAGER — GM daily summary
    // ══════════════════════════════════════════════════════════════
    if (type === 'manager') {
      const [totalRooms, stays, arrivalsAll, txns, payments, posOrders] = await Promise.all([
        db.room.count({ where: { propertyId } }),
        db.reservation.findMany({
          where: { propertyId, status: { in: ['checked_in', 'checked_out'] }, checkIn: { lt: toEnd }, checkOut: { gt: fromStart } },
          select: { checkIn: true, checkOut: true },
        }),
        // every stay starting in range — split by status in JS (arrivals /
        // no-shows / cancellations share one query)
        db.reservation.findMany({
          where: { propertyId, checkIn: { gte: fromStart, lt: toEnd } },
          select: { checkIn: true, status: true },
        }),
        db.folioTransaction.findMany({
          where: { propertyId, isVoided: false, createdAt: { gte: fromStart, lt: toEnd } },
          select: { transactionType: true, totalAmount: true, createdAt: true },
          take: 4000,
        }),
        db.folioPayment.findMany({
          where: { propertyId, status: 'completed', createdAt: { gte: fromStart, lt: toEnd } },
          select: { amount: true, createdAt: true },
          take: 4000,
        }),
        // comps + discounted orders in range
        db.posOrder.findMany({
          where: { propertyId, createdAt: { gte: fromStart, lt: toEnd }, OR: [{ isComplimentary: true }, { discountAmount: { gt: 0 } }] },
          select: { isComplimentary: true, discountAmount: true, totalAmount: true, createdAt: true },
          take: 2000,
        }),
      ])
      const rows: FDManagerRow[] = []
      for (let i = 0; i < days; i++) {
        const day = new Date(fromStart.getTime() + i * DAY_MS)
        const nextDay = new Date(day.getTime() + DAY_MS)
        const dayTxns = txns.filter((t) => t.createdAt >= day && t.createdAt < nextDay)
        const roomRevenue = dayTxns.filter((t) => t.transactionType === 'room').reduce((s, t) => s + t.totalAmount, 0)
        const fAndBRevenue = dayTxns.filter((t) => t.transactionType === 'f_and_b').reduce((s, t) => s + t.totalAmount, 0)
        const otherRevenue = dayTxns
          .filter((t) => t.transactionType !== 'room' && t.transactionType !== 'f_and_b')
          .reduce((s, t) => s + t.totalAmount, 0)
        const roomsSold = stays.filter((s) => s.checkIn < nextDay && s.checkOut > day).length
        const dayStarts = arrivalsAll.filter((r) => r.checkIn >= day && r.checkIn < nextDay)
        const dayOrders = posOrders.filter((o) => o.createdAt >= day && o.createdAt < nextDay)
        const dayComps = dayOrders.filter((o) => o.isComplimentary)
        rows.push({
          date: ymd(day),
          bsDate: toBs(day),
          roomsSold,
          occupancyPct: totalRooms > 0 ? Math.round((roomsSold / totalRooms) * 100) : 0,
          adr: roomsSold > 0 ? round2(roomRevenue / roomsSold) : 0,
          revpar: totalRooms > 0 ? round2(roomRevenue / totalRooms) : 0,
          roomRevenue: round2(roomRevenue),
          fAndBRevenue: round2(fAndBRevenue),
          otherRevenue: round2(otherRevenue),
          totalRevenue: round2(roomRevenue + fAndBRevenue + otherRevenue),
          arrivals: dayStarts.filter((r) => r.status !== 'cancelled' && r.status !== 'no_show').length,
          departures: stays.filter((r) => r.checkOut >= day && r.checkOut < nextDay).length,
          noShows: dayStarts.filter((r) => r.status === 'no_show').length,
          cancellations: dayStarts.filter((r) => r.status === 'cancelled').length,
          comps: dayComps.length,
          compValue: round2(dayComps.reduce((s, o) => s + o.totalAmount, 0)),
          discounts: round2(dayOrders.filter((o) => o.discountAmount > 0).reduce((s, o) => s + o.discountAmount, 0)),
          paymentsCollected: round2(payments
            .filter((p) => p.createdAt >= day && p.createdAt < nextDay)
            .reduce((s, p) => s + p.amount, 0)),
        })
      }
      const sum = (fn: (r: FDManagerRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          days: rows.length,
          roomsSold: sum((r) => r.roomsSold),
          avgOccupancyPct: rows.length > 0 ? Math.round(sum((r) => r.occupancyPct) / rows.length) : 0,
          avgAdr: rows.length > 0 ? round2(sum((r) => r.adr) / rows.length) : 0,
          avgRevpar: rows.length > 0 ? round2(sum((r) => r.revpar) / rows.length) : 0,
          roomRevenue: round2(sum((r) => r.roomRevenue)),
          fAndBRevenue: round2(sum((r) => r.fAndBRevenue)),
          otherRevenue: round2(sum((r) => r.otherRevenue)),
          totalRevenue: round2(sum((r) => r.totalRevenue)),
          arrivals: sum((r) => r.arrivals),
          departures: sum((r) => r.departures),
          noShows: sum((r) => r.noShows),
          cancellations: sum((r) => r.cancellations),
          comps: sum((r) => r.comps),
          compValue: round2(sum((r) => r.compValue)),
          discounts: round2(sum((r) => r.discounts)),
          paymentsCollected: round2(sum((r) => r.paymentsCollected)),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // ROOM GUEST LEDGER — open folios day-ended (brought / carry fwd)
    // ══════════════════════════════════════════════════════════════
    if (type === 'room-guest-ledger') {
      const folios = await db.folio.findMany({
        where: { propertyId, status: 'open' },
        include: {
          guest: { select: { firstName: true, lastName: true } },
          reservation: { select: { checkIn: true, checkOut: true, room: { select: { number: true } } } },
        },
        orderBy: { balance: 'desc' },
        take: 500,
      })
      const folioIds = folios.map((f) => f.id)
      const [txns, pays] = await Promise.all([
        db.folioTransaction.findMany({
          where: { propertyId, folioId: { in: folioIds }, isVoided: false, createdAt: { gte: fromStart, lt: toEnd } },
          select: { folioId: true, totalAmount: true, createdAt: true },
          take: 4000,
        }),
        db.folioPayment.findMany({
          where: { propertyId, folioId: { in: folioIds }, createdAt: { gte: fromStart, lt: toEnd } },
          select: { folioId: true, amount: true },
          take: 4000,
        }),
      ])
      const chargesByFolio = new Map<string, number>()
      const lastTxnByFolio = new Map<string, Date>()
      for (const t of txns) {
        chargesByFolio.set(t.folioId, (chargesByFolio.get(t.folioId) ?? 0) + t.totalAmount)
        const prev = lastTxnByFolio.get(t.folioId)
        if (!prev || t.createdAt > prev) lastTxnByFolio.set(t.folioId, t.createdAt)
      }
      const paymentsByFolio = new Map<string, number>()
      for (const p of pays) paymentsByFolio.set(p.folioId, (paymentsByFolio.get(p.folioId) ?? 0) + p.amount)
      const rows: FDRoomGuestLedgerRow[] = folios.map((f) => {
        const charges = chargesByFolio.get(f.id) ?? 0
        const payments = paymentsByFolio.get(f.id) ?? 0
        const lastTxn = lastTxnByFolio.get(f.id) ?? null
        return {
          id: f.id,
          folioNo: f.id.slice(-8).toUpperCase(),
          roomNumber: f.reservation?.room?.number ?? null,
          guestName: f.guest ? `${f.guest.firstName} ${f.guest.lastName}`.trim() : '—',
          nights: f.reservation ? nightsBetween(f.reservation.checkIn, f.reservation.checkOut) : 0,
          // balance before the range's activity (folio balance walked back)
          broughtForward: round2(f.balance - (charges - payments)),
          charges: round2(charges),
          payments: round2(payments),
          carryForward: round2(f.balance),
          lastTransactionAt: lastTxn ? lastTxn.toISOString() : null,
          bsDate: lastTxn ? toBs(lastTxn) : null,
        }
      })
      const sum = (fn: (r: FDRoomGuestLedgerRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          folios: rows.length,
          broughtForward: round2(sum((r) => r.broughtForward)),
          charges: round2(sum((r) => r.charges)),
          payments: round2(sum((r) => r.payments)),
          carryForward: round2(sum((r) => r.carryForward)),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // RESERVATIONS — booking production (CREATED in range)
    // ══════════════════════════════════════════════════════════════
    if (type === 'reservations') {
      const [rosterRows, reservations] = await Promise.all([
        // source roster scoped to BOOKING time (before the source filter)
        db.reservation.findMany({
          where: { propertyId, createdAt: { gte: fromStart, lt: toEnd } },
          select: { source: true },
          take: 4000,
        }),
        db.reservation.findMany({
          where: {
            propertyId,
            createdAt: { gte: fromStart, lt: toEnd },
            ...(sourceFilter !== 'all' ? { source: sourceFilter } : {}),
            ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
          },
          include: {
            guest: { select: { firstName: true, lastName: true } },
            roomType: { select: { name: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 2000,
        }),
      ])
      meta.sources = Array.from(new Set(
        rosterRows.map((r) => r.source).filter((s): s is string => !!s),
      )).sort((a, b) => a.localeCompare(b))
      const rows: FDReservationsRow[] = reservations.map((r) => ({
        id: r.id,
        confirmationNo: r.confirmationNo,
        reservationNumber: r.reservationNumber,
        guestName: r.guest ? `${r.guest.firstName} ${r.guest.lastName}`.trim() : 'Walk-in',
        bookedAt: r.createdAt.toISOString(),
        bsDate: toBs(r.createdAt),
        bookedBy: r.bookedBy,
        checkIn: r.checkIn.toISOString(),
        checkOut: r.checkOut.toISOString(),
        nights: nightsBetween(r.checkIn, r.checkOut),
        pax: r.adults + r.children,
        roomTypeName: r.roomType?.name ?? null,
        roomRate: round2(r.roomRate),
        totalAmount: round2(r.totalAmount),
        paidAmount: round2(r.paidAmount),
        source: r.source,
        status: r.status,
      }))
      const sum = (fn: (r: FDReservationsRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          reservations: rows.length,
          nights: sum((r) => r.nights),
          pax: sum((r) => r.pax),
          totalAmount: round2(sum((r) => r.totalAmount)),
          paidAmount: round2(sum((r) => r.paidAmount)),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // DUE BALANCE — folios with outstanding balance + ageing
    // ══════════════════════════════════════════════════════════════
    if (type === 'due-balance') {
      const folios = await db.folio.findMany({
        where: {
          propertyId,
          OR: [
            { status: 'open', balance: { not: 0 } },
            { status: 'closed', balance: { gt: 0 } },
          ],
        },
        include: {
          guest: { select: { firstName: true, lastName: true } },
          reservation: { select: { room: { select: { number: true } } } },
          payments: { select: { amount: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
        },
        orderBy: { balance: 'desc' },
        take: 500,
      })
      const folioIds = folios.map((f) => f.id)
      const txns = await db.folioTransaction.findMany({
        where: { propertyId, folioId: { in: folioIds }, isVoided: false, createdAt: { gte: fromStart, lt: toEnd } },
        select: { folioId: true, totalAmount: true },
        take: 4000,
      })
      const chargesByFolio = new Map<string, number>()
      for (const t of txns) chargesByFolio.set(t.folioId, (chargesByFolio.get(t.folioId) ?? 0) + t.totalAmount)
      const now = Date.now()
      const rows: FDDueBalanceRow[] = folios.map((f) => {
        const charges = chargesByFolio.get(f.id) ?? 0
        const payments = f.payments
          .filter((p) => p.createdAt >= fromStart && p.createdAt < toEnd)
          .reduce((s, p) => s + p.amount, 0)
        const lastPayment = f.payments.length > 0 ? f.payments[f.payments.length - 1] : null
        const anchor = lastPayment ? lastPayment.createdAt : f.createdAt
        return {
          id: f.id,
          folioNo: f.id.slice(-8).toUpperCase(),
          guestName: f.guest ? `${f.guest.firstName} ${f.guest.lastName}`.trim() : '—',
          roomNumber: f.reservation?.room?.number ?? null,
          folioType: f.folioType,
          status: f.status,
          previousDue: round2(f.balance - (charges - payments)),
          charges: round2(charges),
          payments: round2(payments),
          currentDue: round2(f.balance),
          lastPaymentAt: lastPayment ? lastPayment.createdAt.toISOString() : null,
          daysOutstanding: Math.max(0, Math.floor((now - anchor.getTime()) / DAY_MS)),
        }
      })
      const sum = (fn: (r: FDDueBalanceRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          folios: rows.length,
          previousDue: round2(sum((r) => r.previousDue)),
          currentDue: round2(sum((r) => r.currentDue)),
          overdue: rows.filter((r) => r.daysOutstanding > 30).length,
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // DAILY MOVEMENT — arrivals & departures with pax and stayovers
    // ══════════════════════════════════════════════════════════════
    if (type === 'daily-movement') {
      const [totalRooms, stays, arrivalsAll] = await Promise.all([
        db.room.count({ where: { propertyId } }),
        db.reservation.findMany({
          where: { propertyId, status: { in: ['checked_in', 'checked_out'] }, checkIn: { lt: toEnd }, checkOut: { gt: fromStart } },
          select: { checkIn: true, checkOut: true, adults: true, children: true },
        }),
        db.reservation.findMany({
          where: { propertyId, checkIn: { gte: fromStart, lt: toEnd }, status: { notIn: ['cancelled', 'no_show'] } },
          select: { checkIn: true, adults: true, children: true },
        }),
      ])
      const rows: FDDailyMovementRow[] = []
      for (let i = 0; i < days; i++) {
        const day = new Date(fromStart.getTime() + i * DAY_MS)
        const nextDay = new Date(day.getTime() + DAY_MS)
        const dayArrivals = arrivalsAll.filter((r) => r.checkIn >= day && r.checkIn < nextDay)
        const dayDepartures = stays.filter((r) => r.checkOut >= day && r.checkOut < nextDay)
        const occupied = stays.filter((s) => s.checkIn < nextDay && s.checkOut > day).length
        rows.push({
          date: ymd(day),
          bsDate: toBs(day),
          arrivals: dayArrivals.length,
          arrivalPax: dayArrivals.reduce((s, r) => s + r.adults + r.children, 0),
          departures: dayDepartures.length,
          departurePax: dayDepartures.reduce((s, r) => s + r.adults + r.children, 0),
          occupied,
          occupancyPct: totalRooms > 0 ? Math.round((occupied / totalRooms) * 100) : 0,
          stayovers: Math.max(0, occupied - dayArrivals.length),
        })
      }
      const sum = (fn: (r: FDDailyMovementRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          days: rows.length,
          arrivals: sum((r) => r.arrivals),
          arrivalPax: sum((r) => r.arrivalPax),
          departures: sum((r) => r.departures),
          departurePax: sum((r) => r.departurePax),
          stayovers: sum((r) => r.stayovers),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // CONCIERGE — unified concierge-desk activity (WHO + WHEN)
    // ══════════════════════════════════════════════════════════════
    if (type === 'concierge') {
      const [calls, lostFound, roomService] = await Promise.all([
        db.wakeUpCall.findMany({
          where: { propertyId, createdAt: { gte: fromStart, lt: toEnd } },
          select: { id: true, roomNumber: true, guestName: true, scheduledTime: true, status: true, createdAt: true },
          take: 2000,
        }),
        // LostFound stores roomId without a Prisma relation — numbers are
        // resolved with a follow-up room lookup below
        db.lostFound.findMany({
          where: { propertyId, foundDate: { gte: fromStart, lt: toEnd } },
          select: { id: true, itemName: true, foundBy: true, foundDate: true, status: true, roomId: true },
          take: 1000,
        }),
        db.posOrder.findMany({
          where: { propertyId, orderType: 'room_service', createdAt: { gte: fromStart, lt: toEnd } },
          include: {
            items: { select: { id: true } },
            reservation: { select: { room: { select: { number: true } } } },
          },
          take: 2000,
        }),
      ])
      const lostFoundRoomIds = Array.from(new Set(
        lostFound.map((l) => l.roomId).filter((id): id is string => !!id),
      ))
      const lostFoundRooms = await db.room.findMany({
        where: { id: { in: lostFoundRoomIds } },
        select: { id: true, number: true },
      })
      const roomNumberById = new Map(lostFoundRooms.map((r) => [r.id, r.number]))
      const rows: FDConciergeRow[] = []
      for (const c of calls) {
        rows.push({
          id: `wuc-${c.id}`,
          category: 'Wake-up Call',
          detail: `Scheduled ${c.scheduledTime}`,
          room: c.roomNumber,
          guest: c.guestName,
          handledBy: null,
          dateTime: c.createdAt.toISOString(),
          bsDate: toBs(c.createdAt),
          status: c.status,
          value: 0,
        })
      }
      for (const l of lostFound) {
        rows.push({
          id: `lf-${l.id}`,
          category: 'Lost & Found',
          detail: l.itemName,
          room: l.roomId ? (roomNumberById.get(l.roomId) ?? null) : null,
          guest: null,
          handledBy: l.foundBy,
          dateTime: l.foundDate.toISOString(),
          bsDate: toBs(l.foundDate),
          status: l.status,
          value: 0,
        })
      }
      for (const o of roomService) {
        rows.push({
          id: `rs-${o.id}`,
          category: 'Room Service',
          detail: `${o.items.length} item${o.items.length === 1 ? '' : 's'}`,
          room: o.reservation?.room?.number ?? null,
          guest: o.guestName,
          handledBy: o.serverName,
          dateTime: o.createdAt.toISOString(),
          bsDate: toBs(o.createdAt),
          status: o.status,
          value: round2(o.totalAmount),
        })
      }
      rows.sort((a, b) => (a.dateTime < b.dateTime ? 1 : a.dateTime > b.dateTime ? -1 : 0))
      // rosters scoped BEFORE the user/action filters so options persist
      meta.users = Array.from(new Set(
        rows.map((r) => r.handledBy).filter((u): u is string => !!u),
      )).sort((a, b) => a.localeCompare(b))
      meta.actions = Array.from(new Set(rows.map((r) => r.category))).sort((a, b) => a.localeCompare(b))
      const filtered = rows.filter((r) =>
        (activityUserFilter === 'all' || r.handledBy === activityUserFilter)
        && (activityActionFilter === 'all' || r.category === activityActionFilter))
      const byCategory: Record<string, number> = {}
      for (const r of filtered) byCategory[r.category] = (byCategory[r.category] ?? 0) + 1
      return NextResponse.json({
        type, meta, rows: filtered,
        totals: {
          total: filtered.length,
          byCategory,
          value: round2(filtered.reduce((s, r) => s + r.value, 0)),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // FORECAST — on-the-books for the 14 days after "to"
    // (relocated here from the Night Audit report center — user request)
    // ══════════════════════════════════════════════════════════════
    if (type === 'forecast') {
      // exclusive end of the last forecast day (toEnd + 14 days)
      const horizon = new Date(toEnd.getTime() + FORECAST_DAYS * DAY_MS)
      const [totalRooms, onBooks] = await Promise.all([
        db.room.count({ where: { propertyId } }),
        // confirmed / tentative / checked-in stays still on the books past "to"
        db.reservation.findMany({
          where: {
            propertyId,
            status: { in: ['confirmed', 'tentative', 'checked_in'] },
            checkIn: { lt: horizon },
            checkOut: { gt: toEnd },
          },
          select: { checkIn: true, checkOut: true, roomRate: true, adults: true, children: true },
        }),
      ])

      const rows: FDForecastRow[] = []
      for (let i = 0; i < FORECAST_DAYS; i++) {
        const day = new Date(toEnd.getTime() + i * DAY_MS)
        const nextDay = new Date(day.getTime() + DAY_MS)
        const staying = onBooks.filter((r) => r.checkIn < nextDay && r.checkOut > day)
        const roomsOnBooks = staying.length
        rows.push({
          date: ymd(day),
          bsDate: toBs(day),
          roomsOnBooks,
          roomNights: roomsOnBooks,
          expectedRoomRevenue: round2(staying.reduce((s, r) => s + r.roomRate, 0)),
          expectedPax: staying.reduce((s, r) => s + r.adults + r.children, 0),
          arrivalsExpected: onBooks.filter((r) => r.checkIn >= day && r.checkIn < nextDay).length,
          departuresExpected: onBooks.filter((r) => r.checkOut >= day && r.checkOut < nextDay).length,
          occupancyPct: totalRooms > 0 ? Math.round((roomsOnBooks / totalRooms) * 100) : 0,
        })
      }

      const sum = (fn: (r: FDForecastRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const roomsSum = sum((r) => r.roomsOnBooks)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          days: rows.length,
          totalRooms,
          roomsOnBooks: roomsSum,
          roomNights: sum((r) => r.roomNights),
          expectedRoomRevenue: round2(sum((r) => r.expectedRoomRevenue)),
          expectedPax: sum((r) => r.expectedPax),
          avgOccupancyPct: totalRooms * rows.length > 0
            ? Math.round((roomsSum / (totalRooms * rows.length)) * 100)
            : 0,
          upcomingArrivals: sum((r) => r.arrivalsExpected),
          departuresExpected: sum((r) => r.departuresExpected),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // SALES RECAP — all revenue centers, gross / discount / tax / net
    // (relocated here from the Night Audit report center — user request)
    // ══════════════════════════════════════════════════════════════
    if (type === 'sales-recap') {
      const [txns, posOrders] = await Promise.all([
        db.folioTransaction.findMany({
          where: { propertyId, isVoided: false, createdAt: { gte: fromStart, lt: toEnd } },
          select: { transactionType: true, amount: true, taxAmount: true, totalAmount: true },
        }),
        // settled POS orders (settledAt, falling back to createdAt for legacy rows)
        db.posOrder.findMany({
          where: {
            propertyId,
            status: { in: ['closed', 'refunded'] },
            OR: [
              { settledAt: { gte: fromStart, lt: toEnd } },
              { settledAt: null, createdAt: { gte: fromStart, lt: toEnd } },
            ],
          },
          select: {
            totalAmount: true, taxAmount: true, discountAmount: true,
            settledAt: true, createdAt: true,
            outlet: { select: { name: true, type: true } },
          },
        }),
      ])

      // ── Rooms ──
      const roomTxns = txns.filter((t) => t.transactionType === 'room')
      const roomRow: FDSalesRecapRow | null = roomTxns.length > 0
        ? {
            center: 'Rooms',
            category: 'Rooms',
            transactions: roomTxns.length,
            gross: round2(roomTxns.reduce((s, t) => s + t.amount, 0)),
            discount: 0,
            tax: round2(roomTxns.reduce((s, t) => s + t.taxAmount, 0)),
            net: round2(roomTxns.reduce((s, t) => s + t.totalAmount, 0)),
            sharePct: 0,
          }
        : null

      // ── POS outlets ──
      const byOutlet = new Map<string, { category: string; transactions: number; gross: number; discount: number; tax: number }>()
      for (const o of posOrders) {
        const center = o.outlet?.name ?? 'POS Sales'
        const category = OUTLET_CATEGORY[o.outlet?.type ?? ''] ?? 'Food & Beverage'
        const e = byOutlet.get(center) ?? { category, transactions: 0, gross: 0, discount: 0, tax: 0 }
        e.transactions += 1
        e.gross += o.totalAmount
        e.discount += o.discountAmount
        e.tax += o.taxAmount
        byOutlet.set(center, e)
      }
      const outletRows: FDSalesRecapRow[] = Array.from(byOutlet.entries())
        .map(([center, v]) => ({
          center,
          category: v.category,
          transactions: v.transactions,
          gross: round2(v.gross),
          discount: round2(v.discount),
          tax: round2(v.tax),
          net: round2(v.gross - v.discount),
          sharePct: 0,
        }))
        .sort((a, b) => b.net - a.net)

      // ── minor operating centers (folio postings) ──
      const minorRows: FDSalesRecapRow[] = []
      for (const m of MINOR_CENTERS) {
        const list = txns.filter((t) => t.transactionType === m.type)
        if (list.length === 0) continue
        minorRows.push({
          center: m.center,
          category: 'Minor Operating',
          transactions: list.length,
          gross: round2(list.reduce((s, t) => s + t.amount, 0)),
          discount: 0,
          tax: round2(list.reduce((s, t) => s + t.taxAmount, 0)),
          net: round2(list.reduce((s, t) => s + t.totalAmount, 0)),
          sharePct: 0,
        })
      }

      const rows = [...(roomRow ? [roomRow] : []), ...outletRows, ...minorRows]
      const netSum = rows.reduce((s, r) => s + r.net, 0)
      for (const r of rows) r.sharePct = netSum > 0 ? Math.round((r.net / netSum) * 100) : 0

      // category rollup
      const catMap = new Map<string, { transactions: number; gross: number; discount: number; tax: number; net: number }>()
      for (const r of rows) {
        const e = catMap.get(r.category) ?? { transactions: 0, gross: 0, discount: 0, tax: 0, net: 0 }
        e.transactions += r.transactions
        e.gross += r.gross
        e.discount += r.discount
        e.tax += r.tax
        e.net += r.net
        catMap.set(r.category, e)
      }
      const byCategory = Array.from(catMap.entries())
        .map(([category, v]) => ({
          category,
          transactions: v.transactions,
          gross: round2(v.gross),
          discount: round2(v.discount),
          tax: round2(v.tax),
          net: round2(v.net),
        }))
        .sort((a, b) => b.net - a.net)

      const sum = (fn: (r: FDSalesRecapRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const totals: FDSalesRecapTotals = {
        centers: rows.length,
        transactions: sum((r) => r.transactions),
        gross: round2(sum((r) => r.gross)),
        discount: round2(sum((r) => r.discount)),
        tax: round2(sum((r) => r.tax)),
        net: round2(netSum),
        byCategory,
      }
      return NextResponse.json({ type, meta, rows, totals }, { headers: NO_STORE })
    }

    return bad('Unknown report type')
  } catch (error) {
    console.error('[front-desk-reports:GET]', error)
    return bad('Could not generate report', 500)
  }
}
