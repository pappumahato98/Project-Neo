import { NextRequest, NextResponse } from 'next/server'
import NepaliDate from 'nepali-date-converter'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import type {
  NAMeta,
  NAManagerRow,
  NAManagerTotals,
  NAForecastRow,
  NASalesRecapRow,
  NACashierRow,
} from '@/components/modules/operations/night-audit-reports-data'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * Night Audit reports — GET /api/night-audit/reports?type=…&from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * The Operations "Reports" tab — the night-audit close paperwork. Uniform
 * envelope (mirrors the front-desk / POS report contract):
 *   { type, meta: { from, to, bsFrom, bsTo, generatedAt, users? }, rows: […], totals: { … } }
 *
 * Report types:
 *   manager    — Night Audit Manager Report: per business date (occupancy,
 *                ADR / RevPAR, revenue split, arrivals / departures /
 *                no-shows / cancellations, payments collected, audit status
 *                and who closed the day). totals.runs carries the NightAudit
 *                run trail — WHO ran each audit and WHEN.
 *   forecast   — Daily Forecast: on-the-books rooms, expected revenue, pax
 *                and expected arrivals / departures for the NEXT 14 days
 *                after the "to" date (the range's "to" sets the start).
 *   sales-recap— Daily Sales Recapitulation: every revenue center (Rooms,
 *                POS outlets, minor operating) with gross / discount / tax /
 *                net and revenue share; totals.byCategory rolls it up.
 *   cashier    — Night Audit Cashier Report: per cashier — shifts, folio &
 *                POS collections by method, refunds and shift variance.
 *
 * Detail filter (optional):
 *   &user=…  cashier only — exact cashier name ('all' = no filter).
 *   meta.users carries the distinct cashier roster (scoped to the date
 *   range only, BEFORE the filter, so dropdown options never collapse).
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

const REPORT_TYPES = ['manager', 'forecast', 'sales-recap', 'cashier']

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

/** FolioPayment methods bucketed into the "other" column */
const FOLIO_OTHER_METHODS = ['voucher', 'gift_card', 'foreign_currency']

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

    const meta: NAMeta = {
      from: fromStr,
      to: toStr,
      bsFrom: toBs(fromStart),
      bsTo: toBs(toDate),
      generatedAt: new Date().toISOString(),
    }

    // ── cashier filter: exact cashier name ('all' = no filter) ──
    const userFilter = searchParams.get('user') ?? 'all'

    // ══════════════════════════════════════════════════════════════
    // MANAGER — the Night Audit Manager Report (one row per business date)
    // ══════════════════════════════════════════════════════════════
    if (type === 'manager') {
      const [totalRooms, stays, starts, txns, payments, audits] = await Promise.all([
        db.room.count({ where: { propertyId } }),
        // actual occupancy — stays overlapping the range
        db.reservation.findMany({
          where: {
            propertyId,
            status: { in: ['checked_in', 'checked_out'] },
            checkIn: { lt: toEnd },
            checkOut: { gt: fromStart },
          },
          select: { checkIn: true, checkOut: true },
        }),
        // every stay STARTING in range (arrivals + no-shows + cancellations)
        db.reservation.findMany({
          where: { propertyId, checkIn: { gte: fromStart, lt: toEnd } },
          select: { checkIn: true, status: true },
        }),
        db.folioTransaction.findMany({
          where: { propertyId, isVoided: false, createdAt: { gte: fromStart, lt: toEnd } },
          select: { transactionType: true, taxAmount: true, totalAmount: true, createdAt: true },
        }),
        db.folioPayment.findMany({
          where: { propertyId, status: 'completed', createdAt: { gte: fromStart, lt: toEnd } },
          select: { amount: true, createdAt: true },
        }),
        db.nightAudit.findMany({
          where: { propertyId, businessDate: { gte: fromStart, lt: toEnd } },
          select: {
            businessDate: true, status: true,
            startedBy: true, completedBy: true, startedAt: true, completedAt: true,
          },
          orderBy: { businessDate: 'asc' },
        }),
      ])

      const auditByDay = new Map(audits.map((a) => [ymd(new Date(a.businessDate)), a]))

      const rows: NAManagerRow[] = []
      for (let i = 0; i < days; i++) {
        const day = new Date(fromStart.getTime() + i * DAY_MS)
        const nextDay = new Date(day.getTime() + DAY_MS)
        // occupied = stays overlapping the day (checked_in / checked_out)
        const occupied = stays.filter((s) => s.checkIn < nextDay && s.checkOut > day).length
        const dayTxns = txns.filter((t) => t.createdAt >= day && t.createdAt < nextDay)
        const sumType = (t: string) =>
          dayTxns.filter((x) => x.transactionType === t).reduce((s, x) => s + x.totalAmount, 0)
        const roomRevenue = sumType('room')
        const fAndBRevenue = sumType('f_and_b')
        const otherRevenue = dayTxns
          .filter((x) => x.transactionType !== 'room' && x.transactionType !== 'f_and_b')
          .reduce((s, x) => s + x.totalAmount, 0)
        const dayStarts = starts.filter((r) => r.checkIn >= day && r.checkIn < nextDay)
        const arrivals = dayStarts.filter((r) => r.status !== 'cancelled' && r.status !== 'no_show').length
        const audit = auditByDay.get(ymd(day))
        const who = audit
          ? Array.from(new Set([audit.startedBy, audit.completedBy].filter((n): n is string => !!n)))
          : []
        rows.push({
          date: ymd(day),
          bsDate: toBs(day),
          totalRooms,
          occupiedRooms: occupied,
          occupancyPct: totalRooms > 0 ? Math.round((occupied / totalRooms) * 100) : 0,
          adr: occupied > 0 ? round2(roomRevenue / occupied) : 0,
          revpar: totalRooms > 0 ? round2(roomRevenue / totalRooms) : 0,
          roomRevenue: round2(roomRevenue),
          fAndBRevenue: round2(fAndBRevenue),
          otherRevenue: round2(otherRevenue),
          totalRevenue: round2(roomRevenue + fAndBRevenue + otherRevenue),
          tax: round2(dayTxns.reduce((s, x) => s + x.taxAmount, 0)),
          arrivals,
          departures: stays.filter((r) => r.checkOut >= day && r.checkOut < nextDay).length,
          noShows: dayStarts.filter((r) => r.status === 'no_show').length,
          cancellations: dayStarts.filter((r) => r.status === 'cancelled').length,
          stayovers: occupied - arrivals,
          paymentsCollected: round2(
            payments
              .filter((p) => p.createdAt >= day && p.createdAt < nextDay)
              .reduce((s, p) => s + p.amount, 0),
          ),
          auditStatus: audit?.status ?? 'not_started',
          auditBy: who.length > 0 ? who.join(' → ') : null,
        })
      }

      const sum = (fn: (r: NAManagerRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const occupiedSum = sum((r) => r.occupiedRooms)
      const roomRevSum = sum((r) => r.roomRevenue)
      const totals: NAManagerTotals = {
        days: rows.length,
        totalRooms,
        occupiedRoomNights: occupiedSum,
        avgOccupancyPct: totalRooms * rows.length > 0
          ? Math.round((occupiedSum / (totalRooms * rows.length)) * 100)
          : 0,
        avgAdr: occupiedSum > 0 ? round2(roomRevSum / occupiedSum) : 0,
        avgRevpar: totalRooms * rows.length > 0 ? round2(roomRevSum / (totalRooms * rows.length)) : 0,
        roomRevenue: round2(roomRevSum),
        fAndBRevenue: round2(sum((r) => r.fAndBRevenue)),
        otherRevenue: round2(sum((r) => r.otherRevenue)),
        totalRevenue: round2(sum((r) => r.totalRevenue)),
        tax: round2(sum((r) => r.tax)),
        arrivals: sum((r) => r.arrivals),
        departures: sum((r) => r.departures),
        noShows: sum((r) => r.noShows),
        cancellations: sum((r) => r.cancellations),
        stayovers: sum((r) => r.stayovers),
        paymentsCollected: round2(sum((r) => r.paymentsCollected)),
        // the night-audit run trail — WHO closed each business date and WHEN
        runs: audits.map((a) => ({
          businessDate: ymd(new Date(a.businessDate)),
          bsDate: toBs(new Date(a.businessDate)),
          status: a.status,
          startedBy: a.startedBy,
          startedAt: a.startedAt ? a.startedAt.toISOString() : null,
          completedBy: a.completedBy,
          completedAt: a.completedAt ? a.completedAt.toISOString() : null,
        })),
      }
      return NextResponse.json({ type, meta, rows, totals }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // FORECAST — on-the-books for the 14 days after "to"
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

      const rows: NAForecastRow[] = []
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

      const sum = (fn: (r: NAForecastRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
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
      const roomRow: NASalesRecapRow | null = roomTxns.length > 0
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
      const outletRows: NASalesRecapRow[] = Array.from(byOutlet.entries())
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
      const minorRows: NASalesRecapRow[] = []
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

      const sum = (fn: (r: NASalesRecapRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          centers: rows.length,
          transactions: sum((r) => r.transactions),
          gross: round2(sum((r) => r.gross)),
          discount: round2(sum((r) => r.discount)),
          tax: round2(sum((r) => r.tax)),
          net: round2(netSum),
          byCategory,
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // CASHIER — per-cashier collections, refunds & variance
    // ══════════════════════════════════════════════════════════════
    if (type === 'cashier') {
      const [folioPayments, posPayments, shifts] = await Promise.all([
        db.folioPayment.findMany({
          where: { propertyId, createdAt: { gte: fromStart, lt: toEnd } },
          select: { receivedBy: true, paymentMethod: true, amount: true },
        }),
        db.posPayment.findMany({
          where: { propertyId, status: 'completed', createdAt: { gte: fromStart, lt: toEnd } },
          select: { receivedBy: true, method: true, amount: true },
        }),
        db.cashierShift.findMany({
          where: { propertyId, startDate: { gte: fromStart, lt: toEnd } },
          select: { cashierName: true, totalRefunds: true, variance: true },
        }),
      ])

      // cashier roster scoped BEFORE the user filter so options never collapse
      const roster = new Set<string>()
      for (const p of folioPayments) if (p.receivedBy) roster.add(p.receivedBy)
      for (const p of posPayments) if (p.receivedBy) roster.add(p.receivedBy)
      for (const s of shifts) roster.add(s.cashierName)
      meta.users = Array.from(roster).sort((a, b) => a.localeCompare(b))

      const names = userFilter !== 'all' ? [userFilter] : meta.users
      const rows: NACashierRow[] = names
        .map((cashier): NACashierRow => {
          const fp = folioPayments.filter((p) => p.receivedBy === cashier)
          const pp = posPayments.filter((p) => p.receivedBy === cashier)
          const sh = shifts.filter((s) => s.cashierName === cashier)
          const folioBy = (m: string) =>
            round2(fp.filter((p) => p.paymentMethod === m).reduce((s, p) => s + p.amount, 0))
          const posBy = (m: string) =>
            round2(pp.filter((p) => p.method === m).reduce((s, p) => s + p.amount, 0))
          const folioTotal = round2(fp.reduce((s, p) => s + p.amount, 0))
          const posTotal = round2(pp.reduce((s, p) => s + p.amount, 0))
          return {
            cashier,
            shifts: sh.length,
            folioPayments: fp.length,
            folioCash: folioBy('cash'),
            folioCard: folioBy('card'),
            folioBankTransfer: folioBy('bank_transfer'),
            folioCheque: folioBy('cheque'),
            folioCityLedger: folioBy('city_ledger'),
            folioOther: round2(
              fp
                .filter((p) => FOLIO_OTHER_METHODS.includes(p.paymentMethod))
                .reduce((s, p) => s + p.amount, 0),
            ),
            posPayments: pp.length,
            posCash: posBy('cash'),
            posCard: posBy('card'),
            posWalletBank: posBy('wallet_bank'),
            posCredit: posBy('credit'),
            posRoomCharge: posBy('room_charge'),
            totalCollected: round2(folioTotal + posTotal),
            totalRefunds: round2(sh.reduce((s, x) => s + x.totalRefunds, 0)),
            variance: round2(sh.reduce((s, x) => s + (x.variance ?? 0), 0)),
          }
        })
        .sort((a, b) => b.totalCollected - a.totalCollected)

      const sum = (fn: (r: NACashierRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          cashiers: rows.length,
          shifts: sum((r) => r.shifts),
          folioPayments: sum((r) => r.folioPayments),
          folioCash: round2(sum((r) => r.folioCash)),
          folioCard: round2(sum((r) => r.folioCard)),
          folioBankTransfer: round2(sum((r) => r.folioBankTransfer)),
          folioCheque: round2(sum((r) => r.folioCheque)),
          folioCityLedger: round2(sum((r) => r.folioCityLedger)),
          folioOther: round2(sum((r) => r.folioOther)),
          posPayments: sum((r) => r.posPayments),
          posCash: round2(sum((r) => r.posCash)),
          posCard: round2(sum((r) => r.posCard)),
          posWalletBank: round2(sum((r) => r.posWalletBank)),
          posCredit: round2(sum((r) => r.posCredit)),
          posRoomCharge: round2(sum((r) => r.posRoomCharge)),
          totalCollected: round2(sum((r) => r.totalCollected)),
          totalRefunds: round2(sum((r) => r.totalRefunds)),
          variance: round2(sum((r) => r.variance)),
        },
      }, { headers: NO_STORE })
    }

    return bad('Unknown report type')
  } catch (error) {
    console.error('[night-audit-reports:GET]', error)
    return bad('Could not generate report', 500)
  }
}
