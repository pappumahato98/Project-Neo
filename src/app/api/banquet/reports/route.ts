import { NextRequest, NextResponse } from 'next/server'
import NepaliDate from 'nepali-date-converter'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import type {
  BQReportMeta,
  BQOverviewTotals,
  BQEventRow,
  BQBeoItemRow,
  BQVenueRow,
  BQTypeRow,
  BQStatusRow,
  BQPosSaleRow,
  BQDepositRow,
  BQHandlerRow,
  BQActivityLogRow,
} from '@/components/modules/pos/banquet-report-data'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * Banquet (Events & Banquet) reports — GET /api/banquet/reports?type=…&from=…&to=…
 *
 * Uniform response (mirrors the POS report contract — user request: "same
 * scenario, full type of reporting in banquet"):
 *   { type, meta: { from, to, bsFrom, bsTo, generatedAt }, rows: […], totals: { … } }
 *
 * Report types:
 *   overview      — chart dashboard (trend, type / status mix, venues,
 *                   deposits, top organizers)
 *   events        — the events register: organizer, venue, pax, revenue,
 *                   deposits, handler, BEO status
 *   beo-items     — every BEO service line (parsed from Event.notes JSON)
 *   venue-wise    — events / pax / revenue per hall
 *   type-wise     — corporate / wedding / birthday / conference / meeting
 *   status-wise   — tentative → confirmed → … funnel
 *   pos-sales     — PosOrders linked to events (kitchen tickets)
 *   deposits      — deposit ledger: collected vs pending per event
 *   handler-wise  — performance per booking handler (takenByName)
 *   activity-log  — audit trail: banquet ActivityLog rows with WHO did
 *                   WHAT and WHEN (user + AD/BS date-time) — covers both
 *                   the explicit entries (event_created, deposit_paid,
 *                   beo_saved…) and the auto-tracked mutation entries
 *
 * Detail filters (optional):
 *   &status=…    event-scoped reports — exact event status
 *   &eventType=… event-scoped reports — corporate|wedding|birthday|…
 *   &user=…      activity-log only — exact ActivityLog.userName
 *   &action=…    activity-log only — exact ActivityLog.action
 *
 * Date semantics: events whose START DATE falls inside [from, to].
 * Banquets book ahead, so the client defaults to a ± window.
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

const REPORT_TYPES = [
  'overview', 'events', 'beo-items', 'venue-wise', 'type-wise',
  'status-wise', 'pos-sales', 'deposits', 'handler-wise', 'activity-log',
]

const DAY_MS = 24 * 60 * 60 * 1000

interface BeoItem {
  service: string
  description?: string
  quantity: number
  unitPrice: number
  total: number
}

interface ParsedBeo {
  items: BeoItem[]
  status: string
  orderDate: string | null
  totalAmount: number
}

function parseBeo(notes: string | null): ParsedBeo {
  if (!notes) return { items: [], status: 'draft', orderDate: null, totalAmount: 0 }
  try {
    const raw = JSON.parse(notes) as {
      items?: BeoItem[]
      status?: string
      orderDate?: string
      totalAmount?: number
    }
    return {
      items: Array.isArray(raw.items) ? raw.items : [],
      status: raw.status ?? 'draft',
      orderDate: raw.orderDate ?? null,
      totalAmount: raw.totalAmount ?? 0,
    }
  } catch {
    return { items: [], status: 'draft', orderDate: null, totalAmount: 0 }
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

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

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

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
    const toEnd = new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate() + 1)
    const days = Math.max(1, Math.round((toEnd.getTime() - fromStart.getTime()) / DAY_MS))

    const meta: BQReportMeta = {
      from: fromStr,
      to: toStr,
      bsFrom: toBs(fromStart),
      bsTo: toBs(toDate),
      generatedAt: new Date().toISOString(),
    }

    const statusFilter = searchParams.get('status') ?? 'all'
    const eventTypeFilter = searchParams.get('eventType') ?? 'all'
    const activityUserFilter = searchParams.get('user') ?? 'all'
    const activityActionFilter = searchParams.get('action') ?? 'all'

    /** events whose start date falls in range (+ detail filters) */
    const eventScope = (extra: Record<string, unknown> = {}) => ({
      propertyId,
      startDate: { gte: fromStart, lt: toEnd },
      ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
      ...(eventTypeFilter !== 'all' ? { eventType: eventTypeFilter } : {}),
      ...extra,
    })

    // ══════════════════════════════════════════════════════════════
    // OVERVIEW — the analytics dashboard
    // ══════════════════════════════════════════════════════════════
    if (type === 'overview') {
      const [events, posTickets] = await Promise.all([
        db.event.findMany({
          where: eventScope(),
          select: {
            id: true, name: true, organizerName: true, eventType: true, venue: true,
            startDate: true, expectedPax: true, actualPax: true, status: true,
            totalRevenue: true, depositAmount: true, depositPaid: true,
          },
        }),
        db.posOrder.findMany({
          where: {
            propertyId,
            eventId: { not: null },
            status: { in: ['closed', 'refunded'] },
            OR: [
              { settledAt: { gte: fromStart, lt: toEnd } },
              { settledAt: null, createdAt: { gte: fromStart, lt: toEnd } },
            ],
          },
          select: { totalAmount: true },
        }),
      ])

      // trend by start date (zero-filled)
      const trendMap = new Map<string, { events: number; revenue: number; pax: number }>()
      for (let i = 0; i < days; i++) {
        const d = ymd(new Date(fromStart.getTime() + i * DAY_MS))
        trendMap.set(d, { events: 0, revenue: 0, pax: 0 })
      }
      for (const e of events) {
        const key = ymd(e.startDate)
        const bucket = trendMap.get(key)
        if (!bucket) continue
        bucket.events += 1
        bucket.revenue += e.totalRevenue
        bucket.pax += e.expectedPax
      }
      const trend: BQOverviewTotals['trend'] = Array.from(trendMap.entries()).map(([date, v]) => ({
        date,
        bsDate: toBs(new Date(`${date}T00:00:00`)),
        events: v.events,
        revenue: round2(v.revenue),
        pax: v.pax,
      }))

      const byTypeMap = new Map<string, { events: number; revenue: number }>()
      const byStatusMap = new Map<string, number>()
      const byVenueMap = new Map<string, { events: number; revenue: number }>()
      const byOrganizerMap = new Map<string, { events: number; revenue: number }>()
      for (const e of events) {
        const t = byTypeMap.get(e.eventType) ?? { events: 0, revenue: 0 }
        t.events += 1
        t.revenue += e.totalRevenue
        byTypeMap.set(e.eventType, t)

        byStatusMap.set(e.status, (byStatusMap.get(e.status) ?? 0) + 1)

        const vKey = e.venue?.trim() || 'Unassigned venue'
        const v = byVenueMap.get(vKey) ?? { events: 0, revenue: 0 }
        v.events += 1
        v.revenue += e.totalRevenue
        byVenueMap.set(vKey, v)

        const o = byOrganizerMap.get(e.organizerName) ?? { events: 0, revenue: 0 }
        o.events += 1
        o.revenue += e.totalRevenue
        byOrganizerMap.set(e.organizerName, o)
      }

      const cancelled = events.filter((e) => e.status === 'cancelled').length
      const confirmedPlus = events.filter((e) => ['confirmed', 'in_progress', 'completed'].includes(e.status)).length

      const totals = {
        kpis: {
          events: events.length,
          pax: events.reduce((s, e) => s + e.expectedPax, 0),
          actualPax: events.reduce((s, e) => s + (e.actualPax ?? 0), 0),
          contractedRevenue: round2(events.reduce((s, e) => s + e.totalRevenue, 0)),
          depositsPaid: round2(events.reduce((s, e) => s + e.depositPaid, 0)),
          depositsPending: round2(events.reduce((s, e) => s + Math.max(0, e.depositAmount - e.depositPaid), 0)),
          posSales: round2(posTickets.reduce((s, o) => s + o.totalAmount, 0)),
          cancelled,
          conversionPct: events.length > 0 ? Math.round((confirmedPlus / events.length) * 100) : 0,
        },
        trend,
        byType: Array.from(byTypeMap.entries())
          .map(([eventType, v]) => ({ eventType, events: v.events, revenue: round2(v.revenue) }))
          .sort((a, b) => b.revenue - a.revenue),
        byStatus: Array.from(byStatusMap.entries())
          .map(([status, count]) => ({ status, count }))
          .sort((a, b) => b.count - a.count),
        byVenue: Array.from(byVenueMap.entries())
          .map(([venue, v]) => ({ venue, events: v.events, revenue: round2(v.revenue) }))
          .sort((a, b) => b.revenue - a.revenue),
        topOrganizers: Array.from(byOrganizerMap.entries())
          .map(([name, v]) => ({ name, events: v.events, revenue: round2(v.revenue) }))
          .sort((a, b) => b.revenue - a.revenue)
          .slice(0, 8),
      }
      return NextResponse.json({ type, meta, rows: [], totals }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // EVENTS — the register
    // ══════════════════════════════════════════════════════════════
    if (type === 'events') {
      const events = await db.event.findMany({
        where: eventScope(),
        orderBy: { startDate: 'asc' },
        take: 2000,
      })
      const rows: BQEventRow[] = events.map((e) => {
        const beo = parseBeo(e.notes)
        return {
          id: e.id,
          name: e.name,
          organizerName: e.organizerName,
          organizerPhone: e.organizerPhone,
          eventType: e.eventType,
          venue: e.venue,
          startDate: e.startDate.toISOString(),
          endDate: e.endDate.toISOString(),
          bsStart: toBs(e.startDate),
          expectedPax: e.expectedPax,
          actualPax: e.actualPax,
          status: e.status,
          totalRevenue: round2(e.totalRevenue),
          depositAmount: round2(e.depositAmount),
          depositPaid: round2(e.depositPaid),
          depositDue: round2(Math.max(0, e.depositAmount - e.depositPaid)),
          takenByName: e.takenByName,
          beoStatus: beo.items.length > 0 ? beo.status : null,
          beoItems: beo.items.length,
          createdAt: e.createdAt.toISOString(),
        }
      })
      const sum = (fn: (r: BQEventRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          events: rows.length,
          pax: sum((r) => r.expectedPax),
          revenue: round2(sum((r) => r.totalRevenue)),
          depositPaid: round2(sum((r) => r.depositPaid)),
          depositDue: round2(sum((r) => r.depositDue)),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // BEO ITEMS — every service line on the stored sheets
    // ══════════════════════════════════════════════════════════════
    if (type === 'beo-items') {
      const events = await db.event.findMany({
        where: eventScope(),
        orderBy: { startDate: 'asc' },
        take: 2000,
      })
      const rows: BQBeoItemRow[] = []
      const byService: Record<string, { count: number; amount: number }> = {}
      for (const e of events) {
        const beo = parseBeo(e.notes)
        const orderDate = beo.orderDate ?? ymd(e.startDate)
        const bsDate = toBs(new Date(`${orderDate}T00:00:00`))
        for (const item of beo.items) {
          rows.push({
            eventId: e.id,
            eventName: e.name,
            orderDate,
            bsDate,
            service: item.service,
            description: item.description ?? null,
            quantity: item.quantity,
            unitPrice: round2(item.unitPrice),
            total: round2(item.total),
            beoStatus: beo.status,
            organizerName: e.organizerName,
          })
          const svc = byService[item.service] ?? { count: 0, amount: 0 }
          svc.count += 1
          svc.amount += item.total
          byService[item.service] = svc
        }
      }
      for (const [svc, v] of Object.entries(byService)) byService[svc] = { count: v.count, amount: round2(v.amount) }
      return NextResponse.json({
        type, meta, rows,
        totals: {
          items: rows.length,
          events: new Set(rows.map((r) => r.eventId)).size,
          total: round2(rows.reduce((s, r) => s + r.total, 0)),
          byService,
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // VENUE / TYPE / STATUS break-downs
    // ══════════════════════════════════════════════════════════════
    if (type === 'venue-wise' || type === 'type-wise' || type === 'status-wise') {
      // each break-down keeps the OTHER dimension's filter but ignores
      // its own (a filter on the grouped column would collapse the table
      // to a single row)
      const ignoreStatus = type === 'status-wise'
      const ignoreEventType = type === 'type-wise'
      const events = await db.event.findMany({
        where: {
          propertyId,
          startDate: { gte: fromStart, lt: toEnd },
          ...(statusFilter !== 'all' && !ignoreStatus ? { status: statusFilter } : {}),
          ...(eventTypeFilter !== 'all' && !ignoreEventType ? { eventType: eventTypeFilter } : {}),
        },
        select: { venue: true, eventType: true, status: true, expectedPax: true, totalRevenue: true, depositPaid: true },
        take: 3000,
      })

      if (type === 'venue-wise') {
        const map = new Map<string, { events: number; pax: number; revenue: number; depositsPaid: number }>()
        for (const e of events) {
          const key = e.venue?.trim() || 'Unassigned venue'
          const v = map.get(key) ?? { events: 0, pax: 0, revenue: 0, depositsPaid: 0 }
          v.events += 1
          v.pax += e.expectedPax
          v.revenue += e.totalRevenue
          v.depositsPaid += e.depositPaid
          map.set(key, v)
        }
        const rows: BQVenueRow[] = Array.from(map.entries())
          .map(([venue, v]) => ({
            venue,
            events: v.events,
            pax: v.pax,
            revenue: round2(v.revenue),
            depositsPaid: round2(v.depositsPaid),
            avgEventValue: v.events > 0 ? round2(v.revenue / v.events) : 0,
          }))
          .sort((a, b) => b.revenue - a.revenue)
        return NextResponse.json({
          type, meta, rows,
          totals: {
            venues: rows.length,
            events: rows.reduce((s, r) => s + r.events, 0),
            pax: rows.reduce((s, r) => s + r.pax, 0),
            revenue: round2(rows.reduce((s, r) => s + r.revenue, 0)),
            depositsPaid: round2(rows.reduce((s, r) => s + r.depositsPaid, 0)),
          },
        }, { headers: NO_STORE })
      }

      if (type === 'type-wise') {
        const map = new Map<string, { events: number; pax: number; revenue: number }>()
        for (const e of events) {
          const v = map.get(e.eventType) ?? { events: 0, pax: 0, revenue: 0 }
          v.events += 1
          v.pax += e.expectedPax
          v.revenue += e.totalRevenue
          map.set(e.eventType, v)
        }
        const totalRevenue = Array.from(map.values()).reduce((s, v) => s + v.revenue, 0)
        const rows: BQTypeRow[] = Array.from(map.entries())
          .map(([eventType, v]) => ({
            eventType,
            events: v.events,
            pax: v.pax,
            revenue: round2(v.revenue),
            avgPax: v.events > 0 ? Math.round(v.pax / v.events) : 0,
            sharePct: totalRevenue > 0 ? Math.round((v.revenue / totalRevenue) * 100) : 0,
          }))
          .sort((a, b) => b.revenue - a.revenue)
        return NextResponse.json({
          type, meta, rows,
          totals: {
            types: rows.length,
            events: rows.reduce((s, r) => s + r.events, 0),
            pax: rows.reduce((s, r) => s + r.pax, 0),
            revenue: round2(totalRevenue),
          },
        }, { headers: NO_STORE })
      }

      // status-wise
      const map = new Map<string, { events: number; pax: number; revenue: number }>()
      for (const e of events) {
        const v = map.get(e.status) ?? { events: 0, pax: 0, revenue: 0 }
        v.events += 1
        v.pax += e.expectedPax
        v.revenue += e.totalRevenue
        map.set(e.status, v)
      }
      const totalEvents = Array.from(map.values()).reduce((s, v) => s + v.events, 0)
      const rows: BQStatusRow[] = Array.from(map.entries())
        .map(([status, v]) => ({
          status,
          events: v.events,
          pax: v.pax,
          revenue: round2(v.revenue),
          conversionPct: totalEvents > 0 ? Math.round((v.events / totalEvents) * 100) : 0,
        }))
        .sort((a, b) => b.events - a.events)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          events: totalEvents,
          pax: rows.reduce((s, r) => s + r.pax, 0),
          revenue: round2(rows.reduce((s, r) => s + r.revenue, 0)),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // POS SALES — banquet kitchen / bar tickets
    // ══════════════════════════════════════════════════════════════
    if (type === 'pos-sales') {
      const [orders, events] = await Promise.all([
        db.posOrder.findMany({
          where: {
            propertyId,
            eventId: { not: null },
            createdAt: { gte: fromStart, lt: toEnd },
          },
          orderBy: { createdAt: 'asc' },
          take: 2000,
        }),
        db.event.findMany({
          where: { propertyId },
          select: { id: true, name: true },
        }),
      ])
      const eventById = new Map(events.map((e) => [e.id, e]))
      const rows: BQPosSaleRow[] = orders.map((o) => ({
        id: o.id,
        billNo: o.billNo,
        createdAt: o.createdAt.toISOString(),
        bsDate: toBs(o.createdAt),
        eventName: o.eventId ? (eventById.get(o.eventId)?.name ?? null) : null,
        status: o.status,
        paymentStatus: o.paymentStatus,
        totalAmount: round2(o.totalAmount),
        taxAmount: round2(o.taxAmount),
        settledBy: o.settledBy,
        serverName: o.serverName,
      }))
      return NextResponse.json({
        type, meta, rows,
        totals: {
          tickets: rows.length,
          total: round2(rows.reduce((s, r) => s + r.totalAmount, 0)),
          tax: round2(rows.reduce((s, r) => s + r.taxAmount, 0)),
          settled: rows.filter((r) => r.status === 'closed').length,
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // DEPOSITS — the deposit ledger
    // ══════════════════════════════════════════════════════════════
    if (type === 'deposits') {
      const events = await db.event.findMany({
        where: eventScope(),
        orderBy: { startDate: 'asc' },
        take: 2000,
      })
      const rows: BQDepositRow[] = events.map((e) => ({
        id: e.id,
        name: e.name,
        organizerName: e.organizerName,
        startDate: e.startDate.toISOString(),
        bsDate: toBs(e.startDate),
        status: e.status,
        totalRevenue: round2(e.totalRevenue),
        depositAmount: round2(e.depositAmount),
        depositPaid: round2(e.depositPaid),
        depositDue: round2(Math.max(0, e.depositAmount - e.depositPaid)),
        collectionPct: e.depositAmount > 0 ? Math.min(100, Math.round((e.depositPaid / e.depositAmount) * 100)) : (e.depositPaid > 0 ? 100 : 0),
        balanceAfterDeposit: round2(Math.max(0, e.totalRevenue - e.depositPaid)),
      }))
      return NextResponse.json({
        type, meta, rows,
        totals: {
          events: rows.length,
          revenue: round2(rows.reduce((s, r) => s + r.totalRevenue, 0)),
          depositAmount: round2(rows.reduce((s, r) => s + r.depositAmount, 0)),
          depositPaid: round2(rows.reduce((s, r) => s + r.depositPaid, 0)),
          depositDue: round2(rows.reduce((s, r) => s + r.depositDue, 0)),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // HANDLER — performance per booking handler
    // ══════════════════════════════════════════════════════════════
    if (type === 'handler-wise') {
      const events = await db.event.findMany({
        where: eventScope(),
        select: { takenByName: true, expectedPax: true, totalRevenue: true, depositPaid: true },
        take: 3000,
      })
      const map = new Map<string, { events: number; pax: number; revenue: number; depositsPaid: number }>()
      for (const e of events) {
        const key = e.takenByName?.trim() || 'Unassigned'
        const v = map.get(key) ?? { events: 0, pax: 0, revenue: 0, depositsPaid: 0 }
        v.events += 1
        v.pax += e.expectedPax
        v.revenue += e.totalRevenue
        v.depositsPaid += e.depositPaid
        map.set(key, v)
      }
      const rows: BQHandlerRow[] = Array.from(map.entries())
        .map(([handler, v]) => ({
          handler,
          events: v.events,
          pax: v.pax,
          revenue: round2(v.revenue),
          depositsPaid: round2(v.depositsPaid),
          avgEventValue: v.events > 0 ? round2(v.revenue / v.events) : 0,
        }))
        .sort((a, b) => b.revenue - a.revenue)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          handlers: rows.length,
          events: rows.reduce((s, r) => s + r.events, 0),
          pax: rows.reduce((s, r) => s + r.pax, 0),
          revenue: round2(rows.reduce((s, r) => s + r.revenue, 0)),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // ACTIVITY LOG — the audit trail (user + date & time)
    // ══════════════════════════════════════════════════════════════
    if (type === 'activity-log') {
      // banquet scope: explicit entries use module 'Events' (written by
      // /api/events + /api/banquet-orders); auto-tracked writes to
      // /api/banquet-orders land under module 'POS' with a banquet path
      // in the action string
      const baseWhere = {
        OR: [{ propertyId }, { propertyId: null }],
        createdAt: { gte: fromStart, lt: toEnd },
        AND: [
          {
            OR: [
              { module: 'Events' },
              { AND: [{ module: 'POS' }, { action: { contains: 'banquet' } }] },
            ],
          },
        ],
      }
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

      const rows: BQActivityLogRow[] = logs.map((l) => ({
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

    return bad('Unknown report type')
  } catch (error) {
    console.error('[banquet-reports:GET]', error)
    return bad('Could not generate report', 500)
  }
}
