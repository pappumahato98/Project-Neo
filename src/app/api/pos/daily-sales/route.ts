import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * Daily sales report — GET /api/pos/daily-sales?date=YYYY-MM-DD
 *
 * Aggregates closed + refunded orders for the business day and feeds the
 * Daily Sales tab (also mirrors what Dashboard revenue / Night Audit read).
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const dateParam = searchParams.get('date') ?? new Date().toISOString().slice(0, 10)
    const date = new Date(`${dateParam}T00:00:00`)
    if (Number.isNaN(date.getTime())) {
      return NextResponse.json({ error: 'Invalid date' }, { status: 400, headers: NO_STORE })
    }
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate())
    const end = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1)

    const orders = await db.posOrder.findMany({
      where: {
        propertyId,
        status: { in: ['closed', 'refunded'] },
        updatedAt: { gte: start, lt: end },
      },
      include: {
        outlet: { select: { name: true } },
        items: { where: { status: { not: 'voided' } }, include: { menuItem: { select: { name: true } } } },
        payments: true,
      },
    })

    // ── KPIs ──
    const sign = (status: string) => (status === 'refunded' ? -1 : 1)
    const grossSales = round2(orders.reduce((s, o) => s + sign(o.status) * o.totalAmount, 0))
    const vatCollected = round2(orders.reduce((s, o) => s + sign(o.status) * o.taxAmount, 0))
    const discounts = round2(orders.reduce((s, o) => s + o.discountAmount, 0))
    const netRevenue = round2(grossSales - vatCollected)
    const orderCount = orders.length
    const averageTicket = orderCount > 0 ? round2(grossSales / orderCount) : 0

    // ── By outlet ──
    const outletMap = new Map<string, { orders: number; revenue: number }>()
    for (const o of orders) {
      const key = o.outlet?.name ?? 'Outlet'
      const cur = outletMap.get(key) ?? { orders: 0, revenue: 0 }
      cur.orders += 1
      cur.revenue += sign(o.status) * o.totalAmount
      outletMap.set(key, cur)
    }

    // ── By payment method (PosPayment ledger; legacy paymentStatus fallback) ──
    const LEGACY_METHOD: Record<string, string> = {
      paid_cash: 'cash',
      paid_card: 'card',
      paid_wallet: 'wallet_bank',
      paid_credit: 'credit',
      room_charge: 'room_charge',
    }
    const payMap = new Map<string, { count: number; amount: number }>()
    for (const o of orders) {
      const dir = o.status === 'refunded' ? -1 : 1
      if (o.payments.length > 0) {
        for (const p of o.payments) {
          const cur = payMap.get(p.method) ?? { count: 0, amount: 0 }
          cur.count += 1
          cur.amount += dir * p.amount
          payMap.set(p.method, cur)
        }
      } else {
        // orders settled before the PosPayment ledger existed
        const key = LEGACY_METHOD[o.paymentStatus] ?? 'other'
        const cur = payMap.get(key) ?? { count: 0, amount: 0 }
        cur.count += 1
        cur.amount += dir * o.totalAmount
        payMap.set(key, cur)
      }
    }

    // ── Top items ──
    const itemMap = new Map<string, { quantity: number; revenue: number }>()
    for (const o of orders) {
      for (const i of o.items) {
        const name = i.menuItem?.name ?? 'Item'
        const cur = itemMap.get(name) ?? { quantity: 0, revenue: 0 }
        cur.quantity += i.quantity
        cur.revenue += sign(o.status) * i.totalPrice
        itemMap.set(name, cur)
      }
    }

    // ── Hourly (by settlement hour) ──
    const hourMap = new Map<number, { revenue: number; orders: number }>()
    for (const o of orders) {
      const h = new Date(o.updatedAt).getHours()
      const cur = hourMap.get(h) ?? { revenue: 0, orders: 0 }
      cur.revenue += sign(o.status) * o.totalAmount
      cur.orders += 1
      hourMap.set(h, cur)
    }

    return NextResponse.json(
      {
        date: dateParam,
        kpis: { grossSales, netRevenue, vatCollected, discounts, orderCount, averageTicket },
        byOutlet: Array.from(outletMap.entries())
          .map(([outletName, v]) => ({ outletName, orders: v.orders, revenue: round2(v.revenue) }))
          .sort((a, b) => b.revenue - a.revenue),
        byPayment: Array.from(payMap.entries())
          .map(([method, v]) => ({ method, count: v.count, amount: round2(v.amount) }))
          .sort((a, b) => b.amount - a.amount),
        topItems: Array.from(itemMap.entries())
          .map(([name, v]) => ({ name, quantity: v.quantity, revenue: round2(v.revenue) }))
          .sort((a, b) => b.revenue - a.revenue)
          .slice(0, 5),
        hourly: Array.from({ length: 24 }, (_, hour) => {
          const v = hourMap.get(hour)
          return { hour, revenue: round2(v?.revenue ?? 0), orders: v?.orders ?? 0 }
        }),
      },
      { headers: NO_STORE },
    )
  } catch (err) {
    console.error('[pos/daily-sales:GET]', err)
    return NextResponse.json({ error: 'Could not build daily sales report' }, { status: 500, headers: NO_STORE })
  }
}
