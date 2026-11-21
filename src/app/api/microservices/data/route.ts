import { NextRequest, NextResponse } from 'next/server'
import { requireInternalSecret } from '@/lib/security/auth-helpers'
import { db, awaitSchemaSync } from '@/lib/db'

/**
 * Microservices dataset endpoint — INTERNAL ONLY (X-Internal-Secret).
 *
 * This is the app's side of the API-COMPOSITION contract: services that
 * need property data (the report-service building a CSV, a future ML
 * service scoring demand) call THIS endpoint instead of touching the
 * database directly — preserving the database-per-service boundary
 * (the app is the single owner of Prisma/SQLite).
 *
 * Datasets are WHITELISTED and parameter-validated; every response is
 * read-only JSON. No user tokens are involved — the internal secret is
 * the service identity, and it can never mutate data through here.
 *
 *   POST { dataset: 'pos-daily-sales', propertyId, params: { date } }
 *   POST { dataset: 'night-audit-summary', propertyId, params: { date } }
 *   POST { dataset: 'occupancy', propertyId, params: { from, to } }
 */

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function dayBounds(date: string): { start: Date; end: Date } {
  const start = new Date(`${date}T00:00:00.000Z`)
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000)
  return { start, end }
}

// ─── Dataset: POS daily sales (per-outlet aggregates for one date) ─────

async function posDailySales(propertyId: string, date: string) {
  const { start, end } = dayBounds(date)

  const orders = await db.posOrder.findMany({
    where: {
      propertyId,
      createdAt: { gte: start, lt: end },
    },
    include: { outlet: true, items: true, payments: true },
  })

  const byOutlet = new Map<
    string,
    {
      outletName: string
      orderCount: number
      itemCount: number
      grossAmount: number
      discountAmount: number
      taxAmount: number
      netAmount: number
      settledCount: number
      openCount: number
    }
  >()

  for (const o of orders) {
    const key = o.outletId
    const agg =
      byOutlet.get(key) ??
      {
        outletName: o.outlet?.name ?? 'Unknown outlet',
        orderCount: 0,
        itemCount: 0,
        grossAmount: 0,
        discountAmount: 0,
        taxAmount: 0,
        netAmount: 0,
        settledCount: 0,
        openCount: 0,
      }
    const items = (o.items ?? []).filter((i) => i.status !== 'voided')
    agg.orderCount += 1
    agg.itemCount += items.reduce((s, i) => s + i.quantity, 0)
    agg.grossAmount = round2(agg.grossAmount + items.reduce((s, i) => s + i.totalPrice, 0))
    agg.discountAmount = round2(agg.discountAmount + (o.discountAmount ?? 0))
    agg.taxAmount = round2(agg.taxAmount + (o.taxAmount ?? 0))
    agg.netAmount = round2(agg.netAmount + o.totalAmount)
    if (o.status === 'closed') agg.settledCount += 1
    else agg.openCount += 1
    byOutlet.set(key, agg)
  }

  const outlets = [...byOutlet.values()]
  const totals = outlets.reduce(
    (t, o) => ({
      orderCount: t.orderCount + o.orderCount,
      itemCount: t.itemCount + o.itemCount,
      grossAmount: round2(t.grossAmount + o.grossAmount),
      discountAmount: round2(t.discountAmount + o.discountAmount),
      taxAmount: round2(t.taxAmount + o.taxAmount),
      netAmount: round2(t.netAmount + o.netAmount),
      settledCount: t.settledCount + o.settledCount,
      openCount: t.openCount + o.openCount,
    }),
    { orderCount: 0, itemCount: 0, grossAmount: 0, discountAmount: 0, taxAmount: 0, netAmount: 0, settledCount: 0, openCount: 0 },
  )

  const paymentsByMethod: Record<string, number> = {}
  for (const o of orders) {
    for (const p of o.payments ?? []) {
      paymentsByMethod[p.method] = round2((paymentsByMethod[p.method] ?? 0) + p.amount)
    }
  }

  return { date, outlets, totals, paymentsByMethod }
}

// ─── Dataset: night-audit summary (one business date) ──────────────────

async function nightAuditSummary(propertyId: string, date: string) {
  const { start, end } = dayBounds(date)

  const [arrivals, departures, inHouseResvs, rooms, noShows, folioPosts, posOrders] = await Promise.all([
    db.reservation.findMany({
      where: { propertyId, checkIn: { gte: start, lt: end } },
      select: { id: true, status: true },
    }),
    db.reservation.findMany({
      where: { propertyId, checkOut: { gte: start, lt: end } },
      select: { id: true, status: true },
    }),
    db.reservation.findMany({
      where: { propertyId, status: 'checked_in' },
      select: { id: true },
    }),
    db.room.findMany({ where: { propertyId }, select: { id: true, status: true } }),
    db.reservation.count({ where: { propertyId, status: 'no_show' } }),
    db.folioTransaction.findMany({
      where: { propertyId, createdAt: { gte: start, lt: end }, transactionType: 'room', isVoided: false },
      select: { amount: true },
    }),
    db.posOrder.findMany({
      where: { propertyId, createdAt: { gte: start, lt: end }, status: 'closed' },
      select: { totalAmount: true },
    }),
  ])

  const paymentsReceived = await db.folioPayment.findMany({
    where: { propertyId, createdAt: { gte: start, lt: end } },
    select: { amount: true },
  })

  const roomsOccupied = rooms.filter((r) => r.status === 'occupied').length
  return {
    date,
    summary: {
      arrivalsCheckedIn: arrivals.filter((r) => r.status === 'checked_in' || r.status === 'checked_out').length,
      arrivalsPending: arrivals.filter((r) => r.status === 'confirmed' || r.status === 'pending').length,
      departuresCheckedOut: departures.filter((r) => r.status === 'checked_out').length,
      departuresPending: departures.filter((r) => r.status === 'checked_in').length,
      inHouse: inHouseResvs.length,
      roomsOccupied,
      roomsVacant: rooms.length - roomsOccupied,
      noShows,
      roomRevenue: round2(folioPosts.reduce((s, f) => s + f.amount, 0)),
      posRevenue: round2(posOrders.reduce((s, o) => s + o.totalAmount, 0)),
      paymentsReceived: round2(paymentsReceived.reduce((s, p) => s + p.amount, 0)),
    },
  }
}

// ─── Dataset: occupancy & RevPAR (date range) ──────────────────────────

async function occupancyDataset(propertyId: string, from: string, to: string) {
  const start = new Date(`${from}T00:00:00.000Z`)
  const end = new Date(`${to}T00:00:00.000Z`)
  end.setUTCDate(end.getUTCDate() + 1) // inclusive last day

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    throw new Error('Invalid date range')
  }
  // cap the range at 62 days
  const MAX_DAYS = 62
  const days = Math.round((end.getTime() - start.getTime()) / 86400000)
  if (days > MAX_DAYS) throw new Error(`Range too large (max ${MAX_DAYS} days)`)

  const [rooms, reservations] = await Promise.all([
    db.room.findMany({ where: { propertyId }, select: { id: true } }),
    db.reservation.findMany({
      where: {
        propertyId,
        status: { in: ['checked_in', 'checked_out', 'confirmed'] },
        checkIn: { lt: end },
        checkOut: { gt: start },
      },
      select: { checkIn: true, checkOut: true, totalAmount: true },
    }),
  ])

  const totalRooms = rooms.length || 1
  const dayList: {
    date: string
    occupied: number
    total: number
    occupancyPct: number
    adr: number
    revpar: number
  }[] = []

  for (let d = new Date(start); d < end; d.setUTCDate(d.getUTCDate() + 1)) {
    const dayStart = new Date(d)
    const dayEnd = new Date(dayStart.getTime() + 86400000)
    let occupied = 0
    let revenue = 0
    for (const r of reservations) {
      const ci = new Date(r.checkIn)
      const co = new Date(r.checkOut)
      if (ci < dayEnd && co > dayStart) {
        occupied += 1
        // prorate the stay's total across its nights (flat per night)
        const nights = Math.max(1, Math.round((co.getTime() - ci.getTime()) / 86400000))
        revenue += (r.totalAmount ?? 0) / nights
      }
    }
    revenue = round2(revenue)
    const occupancyPct = round2((occupied / totalRooms) * 100)
    const adr = occupied > 0 ? round2(revenue / occupied) : 0
    const revpar = round2(revenue / totalRooms)
    dayList.push({
      date: dayStart.toISOString().slice(0, 10),
      occupied,
      total: totalRooms,
      occupancyPct,
      adr,
      revpar,
    })
  }

  return { from, to, days: dayList }
}

// ─── Route ─────────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  // Internal-secret guard — services only, never browsers
  const secretErr = requireInternalSecret(request)
  if (secretErr) return secretErr

  try {
    await awaitSchemaSync()
    const body = (await request.json().catch(() => ({}))) as {
      dataset?: string
      propertyId?: string
      params?: Record<string, string>
    }

    const dataset = String(body.dataset ?? '')
    const propertyId = String(body.propertyId ?? '')
    const params = body.params ?? {}

    if (!propertyId) return NextResponse.json({ error: 'propertyId is required' }, { status: 400, headers: NO_STORE })

    if (dataset === 'pos-daily-sales') {
      const date = String(params.date ?? '')
      if (!DATE_RE.test(date)) return NextResponse.json({ error: 'params.date must be YYYY-MM-DD' }, { status: 400, headers: NO_STORE })
      return NextResponse.json(await posDailySales(propertyId, date), { headers: NO_STORE })
    }

    if (dataset === 'night-audit-summary') {
      const date = String(params.date ?? '')
      if (!DATE_RE.test(date)) return NextResponse.json({ error: 'params.date must be YYYY-MM-DD' }, { status: 400, headers: NO_STORE })
      return NextResponse.json(await nightAuditSummary(propertyId, date), { headers: NO_STORE })
    }

    if (dataset === 'occupancy') {
      const from = String(params.from ?? '')
      const to = String(params.to ?? '')
      if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
        return NextResponse.json({ error: 'params.from and params.to must be YYYY-MM-DD' }, { status: 400, headers: NO_STORE })
      }
      return NextResponse.json(await occupancyDataset(propertyId, from, to), { headers: NO_STORE })
    }

    return NextResponse.json(
      {
        error: 'Unknown dataset',
        available: ['pos-daily-sales', 'night-audit-summary', 'occupancy'],
      },
      { status: 404, headers: NO_STORE },
    )
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: 'Dataset query failed', detail: msg.slice(0, 300) }, { status: 500, headers: NO_STORE })
  }
}
