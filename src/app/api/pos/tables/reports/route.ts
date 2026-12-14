import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { apiErrorFrom } from '@/lib/api-error-detail'
import { withModuleResilience } from '@/lib/resilience/guard'
import type { TableReportsResponse } from '@/lib/pos-admin-types'

/**
 * Table performance reports — GET /api/pos/tables/reports
 *
 * Params:
 *   from / to   ISO dates — the analysis window (default: last 7 days).
 *   outletId    optional scope (default: every outlet of the property).
 *   openHours   service hours per day used for utilization (default 12).
 *
 * Computes over dine-in PosOrders with a table number created in [from, to):
 *   • per-table rows (group key outletId:number) — orders, covers, settled
 *     revenue, occupancy minutes, turnover per day and utilization %.
 *     Every table in scope is listed (idle tables show 0%), plus order
 *     groups whose table no longer exists (deleted / legacy numbers).
 *   • outlet aggregates, an hour-of-day timeline (24 zero-filled buckets)
 *     and a property summary with average occupancy and utilization.
 *
 * Response shape: exactly `TableReportsResponse` in pos-admin-types.ts.
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** Utilization is a display percentage — cap at 100, never negative. */
function cap100(n: number): number {
  return Math.min(100, Math.max(0, n))
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)

    // Range: default = last 7 days
    const toRaw = searchParams.get('to')
    const fromRaw = searchParams.get('from')
    const to = toRaw ? new Date(toRaw) : new Date()
    const from = fromRaw
      ? new Date(fromRaw)
      : new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000)
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      return bad('from and to must be valid ISO dates')
    }
    if (from.getTime() >= to.getTime()) return bad('from must be before to')

    const openHoursRaw = searchParams.get('openHours')
    const openHours = openHoursRaw != null ? Number(openHoursRaw) : 12
    if (!Number.isFinite(openHours) || openHours <= 0) {
      return bad('openHours must be a positive number of hours')
    }

    // "all" / empty = every outlet of the property (the Floor Plan UI sends
    // outletId=all for its "All outlets" scope)
    const outletIdRaw = searchParams.get('outletId')
    const outletId = outletIdRaw && outletIdRaw !== 'all' ? outletIdRaw : null
    const outletFilter = outletId ? { outletId } : {}

    const days = (to.getTime() - from.getTime()) / (24 * 60 * 60 * 1000)
    const capacityMins = openHours * 60 * days // service minutes per table

    const [orders, tables, outlets] = await Promise.all([
      db.posOrder.findMany({
        where: {
          propertyId,
          orderType: 'dine_in',
          tableNumber: { not: null },
          createdAt: { gte: from, lt: to },
          ...outletFilter,
        },
        select: {
          outletId: true,
          tableNumber: true,
          guestCount: true,
          totalAmount: true,
          status: true,
          settledAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
      }),
      db.posTable.findMany({
        where: { propertyId, ...outletFilter },
        include: {
          outlet: { select: { name: true } },
          floor: { select: { name: true } },
        },
        orderBy: [{ outletId: 'asc' }, { number: 'asc' }],
      }),
      db.outlet.findMany({
        where: { propertyId, ...(outletId ? { id: outletId } : {}) },
        select: { id: true, name: true },
      }),
    ])

    const outletNameById = new Map(outlets.map((o) => [o.id, o.name]))
    const now = Date.now()
    const toMs = to.getTime()

    interface TableAgg {
      outletKey: string
      tableNumber: number
      orders: number
      covers: number
      revenue: number
      occupancyMins: number
    }
    const byTable = new Map<string, TableAgg>()
    const byOutlet = new Map<string, { outletName: string; revenue: number; orders: number; covers: number }>()
    const hourly = Array.from({ length: 24 }, (_, h) => ({
      hour: `${String(h).padStart(2, '0')}:00`,
      orders: 0,
      revenue: 0,
    }))

    let totalOrders = 0
    let totalCovers = 0
    let totalRevenue = 0
    let totalOccupancyMins = 0

    for (const order of orders) {
      const outletKey = order.outletId ?? ''
      const tableNumber = order.tableNumber ?? 0
      const key = `${outletKey}:${tableNumber}`
      const closed = order.status === 'closed'

      // Occupancy: settled orders ran until settledAt; open ones still run,
      // but never past "now" or the end of the window.
      const endMs = order.settledAt ? order.settledAt.getTime() : Math.min(now, toMs)
      const mins = Math.max(0, (endMs - order.createdAt.getTime()) / 60000)

      let tableAgg = byTable.get(key)
      if (!tableAgg) {
        tableAgg = { outletKey, tableNumber, orders: 0, covers: 0, revenue: 0, occupancyMins: 0 }
        byTable.set(key, tableAgg)
      }
      tableAgg.orders++
      tableAgg.covers += order.guestCount
      if (closed) tableAgg.revenue += order.totalAmount
      tableAgg.occupancyMins += mins

      let outletAgg = byOutlet.get(outletKey)
      if (!outletAgg) {
        outletAgg = { outletName: outletNameById.get(outletKey) ?? '—', revenue: 0, orders: 0, covers: 0 }
        byOutlet.set(outletKey, outletAgg)
      }
      outletAgg.orders++
      outletAgg.covers += order.guestCount
      if (closed) outletAgg.revenue += order.totalAmount

      const hourBucket = order.createdAt.getHours()
      hourly[hourBucket].orders++
      if (closed) hourly[hourBucket].revenue += order.totalAmount

      totalOrders++
      totalCovers += order.guestCount
      if (closed) totalRevenue += order.totalAmount
      totalOccupancyMins += mins
    }

    // Per-table rows: every table in scope (idle tables at 0%) first, then
    // order groups whose table no longer exists (deleted / legacy numbers).
    const tableRows: TableReportsResponse['tables'] = []
    const seenKeys = new Set<string>()

    for (const table of tables) {
      const key = `${table.outletId}:${table.number}`
      seenKeys.add(key)
      const agg = byTable.get(key)
      const occupancy = agg?.occupancyMins ?? 0
      tableRows.push({
        tableId: table.id,
        label: `T${table.number} · ${table.outlet.name}`,
        seats: table.seats,
        outletName: table.outlet.name,
        floorName: table.floor?.name ?? null,
        orders: agg?.orders ?? 0,
        covers: agg?.covers ?? 0,
        revenue: round2(agg?.revenue ?? 0),
        occupancyMins: round1(occupancy),
        turnoverPerDay: round2((agg?.orders ?? 0) / days),
        utilizationPct: cap100(round1((occupancy / capacityMins) * 100)),
      })
    }

    for (const agg of byTable.values()) {
      if (seenKeys.has(`${agg.outletKey}:${agg.tableNumber}`)) continue
      const outletName = outletNameById.get(agg.outletKey) ?? '—'
      tableRows.push({
        tableId: '',
        label: `T${agg.tableNumber} · ${outletName}`,
        seats: 0,
        outletName,
        floorName: null,
        orders: agg.orders,
        covers: agg.covers,
        revenue: round2(agg.revenue),
        occupancyMins: round1(agg.occupancyMins),
        turnoverPerDay: round2(agg.orders / days),
        utilizationPct: cap100(round1((agg.occupancyMins / capacityMins) * 100)),
      })
    }

    const totalTables = tables.length
    const response: TableReportsResponse = {
      summary: {
        totalTables,
        orders: totalOrders,
        covers: totalCovers,
        revenue: round2(totalRevenue),
        avgOccupancyMins: totalOrders > 0 ? round1(totalOccupancyMins / totalOrders) : 0,
        utilizationPct: cap100(
          round1((totalOccupancyMins / (capacityMins * Math.max(1, totalTables))) * 100),
        ),
        // average table turns per day across all tables in scope
        avgTurnoverPerDay: round2(totalOrders / days / Math.max(1, totalTables)),
      },
      tables: tableRows,
      outlets: Array.from(byOutlet.entries())
        .map(([id, agg]) => ({
          outletId: id,
          outletName: agg.outletName,
          revenue: round2(agg.revenue),
          orders: agg.orders,
          covers: agg.covers,
        }))
        .sort((a, b) => b.revenue - a.revenue),
      timeline: hourly,
    }

    return NextResponse.json(response, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/tables/reports:GET]', err)
    const failure = apiErrorFrom('Could not load table reports', err)
    return bad(failure.message, failure.status)
  }
}
