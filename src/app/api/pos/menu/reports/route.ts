import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'
import { recipeCostPerServing, round2 } from '@/lib/pos-menu-mappers'
import type { MenuReportsResponse } from '@/lib/pos-admin-types'

/**
 * Menu Manager — menu sales & profitability report.
 *
 * GET /api/pos/menu/reports?from=<ISO>&to=<ISO>[&outletId=…]
 *
 * Aggregates OrderItems created in the range whose own status is not voided
 * and whose parent order is not voided/cancelled. Food cost comes from the
 * linked recipe's ingredients (sum(quantity × unitCost) / servings).
 * A date-only `to` (YYYY-MM-DD) is inclusive — the whole target day counts.
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const from = searchParams.get('from')
    const to = searchParams.get('to')
    const outletId = searchParams.get('outletId')

    if (!from || !to) return bad('from and to query parameters are required')
    const fromDate = new Date(from)
    const toDate = new Date(to)
    if (Number.isNaN(fromDate.getTime())) return bad('from must be a valid date')
    if (Number.isNaN(toDate.getTime())) return bad('to must be a valid date')
    // "to=2026-12-14" means the whole day, not midnight-sharp.
    const toEnd = DATE_ONLY_RE.test(to) ? new Date(toDate.getTime() + 86_399_999) : toDate
    if (fromDate > toEnd) return bad('from must be before (or equal to) to')

    if (outletId) {
      const outlet = await db.outlet.findFirst({ where: { id: outletId, propertyId } })
      if (!outlet) return bad('Outlet not found', 404)
    }

    const rows = await db.orderItem.findMany({
      where: {
        propertyId,
        status: { notIn: ['voided', 'cancelled'] },
        createdAt: { gte: fromDate, lte: toEnd },
        order: {
          status: { notIn: ['voided', 'cancelled'] },
          ...(outletId ? { outletId } : {}),
        },
      },
      orderBy: { createdAt: 'asc' },
      include: {
        order: { select: { id: true } },
        menuItem: {
          select: {
            id: true,
            name: true,
            category: true,
            isCombo: true,
            outlet: { select: { name: true } },
            recipe: {
              select: {
                name: true,
                servings: true,
                isActive: true,
                ingredients: { select: { quantity: true, inventoryItem: { select: { unitCost: true } } } },
              },
            },
          },
        },
      },
    })

    interface ItemAgg {
      id: string
      name: string
      category: string
      outletName: string
      isCombo: boolean
      qtySold: number
      revenue: number
      unitPrice: number // rows stream in createdAt asc — last write wins = latest
      costPerServing: number
      foodCost: number
      orders: Set<string>
    }
    const byItem = new Map<string, ItemAgg>()
    for (const row of rows) {
      const item = row.menuItem
      let agg = byItem.get(item.id)
      if (!agg) {
        agg = {
          id: item.id,
          name: item.name,
          category: item.category,
          outletName: item.outlet?.name ?? '',
          isCombo: item.isCombo,
          qtySold: 0,
          revenue: 0,
          unitPrice: row.unitPrice,
          costPerServing: recipeCostPerServing(item.recipe) ?? 0,
          foodCost: 0,
          orders: new Set<string>(),
        }
        byItem.set(item.id, agg)
      }
      agg.qtySold += row.quantity
      agg.revenue += row.totalPrice
      agg.unitPrice = row.unitPrice
      agg.orders.add(row.order.id)
    }

    const items: MenuReportsResponse['items'] = []
    const catAgg = new Map<string, { qtySold: number; revenue: number; grossProfit: number }>()
    let totalQty = 0
    let totalRevenue = 0
    let totalFoodCost = 0

    for (const agg of byItem.values()) {
      const foodCost = round2(agg.qtySold * agg.costPerServing)
      const revenue = round2(agg.revenue)
      const grossProfit = round2(revenue - foodCost)
      items.push({
        id: agg.id,
        name: agg.name,
        category: agg.category,
        outletName: agg.outletName,
        qtySold: agg.qtySold,
        revenue,
        unitPrice: agg.unitPrice,
        foodCost,
        grossProfit,
        marginPct: revenue > 0 ? round2((grossProfit / revenue) * 100) : 0,
        orderCount: agg.orders.size,
      })

      const cat = catAgg.get(agg.category) ?? { qtySold: 0, revenue: 0, grossProfit: 0 }
      cat.qtySold += agg.qtySold
      cat.revenue += revenue
      cat.grossProfit = round2(cat.grossProfit + grossProfit)
      catAgg.set(agg.category, cat)

      totalQty += agg.qtySold
      totalRevenue += revenue
      totalFoodCost += foodCost
    }

    items.sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name))
    const categories = [...catAgg.entries()]
      .map(([category, v]) => ({
        category,
        qtySold: v.qtySold,
        revenue: round2(v.revenue),
        grossProfit: round2(v.grossProfit),
      }))
      .sort((a, b) => b.revenue - a.revenue || a.category.localeCompare(b.category))

    const revenueRounded = round2(totalRevenue)
    const foodCostRounded = round2(totalFoodCost)
    const grossProfitRounded = round2(revenueRounded - foodCostRounded)

    const response: MenuReportsResponse = {
      summary: {
        itemsSold: totalQty,
        revenue: revenueRounded,
        foodCost: foodCostRounded,
        grossProfit: grossProfitRounded,
        avgMarginPct: revenueRounded > 0 ? round2((grossProfitRounded / revenueRounded) * 100) : 0,
        itemCount: items.length,
      },
      items,
      categories,
      comboShare: items
        .filter((i) => byItem.get(i.id)?.isCombo)
        .map((i) => ({ name: i.name, qtySold: i.qtySold, revenue: i.revenue })),
    }

    return NextResponse.json(response, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu/reports:GET]', err)
    return bad('Could not load menu report', 500)
  }
}
