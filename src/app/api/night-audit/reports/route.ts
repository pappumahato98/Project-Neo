import { NextRequest, NextResponse } from 'next/server'
import NepaliDate from 'nepali-date-converter'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import type {
  NAMeta,
  NAManagerRow,
  NAManagerTotals,
  NADayEndRow,
  NADayEndTotals,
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
 *   day-end    — Day End Report (relocated here from Front Desk — user
 *                request): nightly close-out — movement, revenue, payments
 *                and the running ledger brought / carry forward per day
 *                (full-history balance chained day-to-day).
 *   cashier    — Night Audit Cashier Report: per cashier — shifts, folio &
 *                POS collections by method, refunds and shift variance.
 *
 * Detail filter (optional):
 *   &user=…  cashier only — exact cashier name ('all' = no filter).
 *   meta.users carries the distinct cashier roster (scoped to the date
 *   range only, BEFORE the filter, so dropdown options never collapse).
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

const REPORT_TYPES = ['manager', 'day-end', 'cashier']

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
    // DAY END — nightly close-out with running ledger balance
    // (relocated here from the Front Desk report center — user request)
    // ══════════════════════════════════════════════════════════════
    if (type === 'day-end') {
      const [totalRooms, stays, arrivalsAll, departuresAll, txns, payments, openingCharges, openingPayments] = await Promise.all([
        db.room.count({ where: { propertyId } }),
        // stays overlapping the range (the actual occupancy)
        db.reservation.findMany({
          where: { propertyId, status: { in: ['checked_in', 'checked_out'] }, checkIn: { lt: toEnd }, checkOut: { gt: fromStart } },
          select: { checkIn: true, checkOut: true },
        }),
        // arrivals: any status, stay starts in range
        db.reservation.findMany({
          where: { propertyId, checkIn: { gte: fromStart, lt: toEnd } },
          select: { checkIn: true },
        }),
        // departures: expected / actual check-outs in range
        db.reservation.findMany({
          where: { propertyId, checkOut: { gte: fromStart, lt: toEnd }, status: { in: ['confirmed', 'checked_in', 'checked_out'] } },
          select: { checkOut: true },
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
        // ledger outstanding carried INTO the range — full history before fromStart
        db.folioTransaction.aggregate({
          where: { propertyId, isVoided: false, createdAt: { lt: fromStart } },
          _sum: { totalAmount: true },
        }),
        db.folioPayment.aggregate({
          where: { propertyId, createdAt: { lt: fromStart } },
          _sum: { amount: true },
        }),
      ])
      let running = (openingCharges._sum.totalAmount ?? 0) - (openingPayments._sum.amount ?? 0)
      const rows: NADayEndRow[] = []
      for (let i = 0; i < days; i++) {
        const day = new Date(fromStart.getTime() + i * DAY_MS)
        const nextDay = new Date(day.getTime() + DAY_MS)
        const dayTxns = txns.filter((t) => t.createdAt >= day && t.createdAt < nextDay)
        const roomRevenue = dayTxns.filter((t) => t.transactionType === 'room').reduce((s, t) => s + t.totalAmount, 0)
        const fAndBRevenue = dayTxns.filter((t) => t.transactionType === 'f_and_b').reduce((s, t) => s + t.totalAmount, 0)
        const otherRevenue = dayTxns
          .filter((t) => t.transactionType !== 'room' && t.transactionType !== 'f_and_b')
          .reduce((s, t) => s + t.totalAmount, 0)
        const dayPayments = payments.filter((p) => p.createdAt >= day && p.createdAt < nextDay)
        const paymentsTotal = dayPayments.reduce((s, p) => s + p.amount, 0)
        const charges = roomRevenue + fAndBRevenue + otherRevenue
        const broughtForward = running
        const carryForward = broughtForward + charges - paymentsTotal
        running = carryForward
        const occupied = stays.filter((s) => s.checkIn < nextDay && s.checkOut > day).length
        rows.push({
          date: ymd(day),
          bsDate: toBs(day),
          arrivals: arrivalsAll.filter((r) => r.checkIn >= day && r.checkIn < nextDay).length,
          departures: departuresAll.filter((r) => r.checkOut >= day && r.checkOut < nextDay).length,
          occupied,
          occupancyPct: totalRooms > 0 ? Math.round((occupied / totalRooms) * 100) : 0,
          roomRevenue: round2(roomRevenue),
          fAndBRevenue: round2(fAndBRevenue),
          otherRevenue: round2(otherRevenue),
          paymentsTotal: round2(paymentsTotal),
          paymentsCount: dayPayments.length,
          broughtForward: round2(broughtForward),
          carryForward: round2(carryForward),
        })
      }
      const sum = (fn: (r: NADayEndRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const totals: NADayEndTotals = {
        days: rows.length,
        arrivals: sum((r) => r.arrivals),
        departures: sum((r) => r.departures),
        roomRevenue: round2(sum((r) => r.roomRevenue)),
        fAndBRevenue: round2(sum((r) => r.fAndBRevenue)),
        otherRevenue: round2(sum((r) => r.otherRevenue)),
        paymentsTotal: round2(sum((r) => r.paymentsTotal)),
        paymentsCount: sum((r) => r.paymentsCount),
        openingBalance: rows.length > 0 ? rows[0].broughtForward : 0,
        carryForward: rows.length > 0 ? rows[rows.length - 1].carryForward : 0,
      }
      return NextResponse.json({ type, meta, rows, totals }, { headers: NO_STORE })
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
