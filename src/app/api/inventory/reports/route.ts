import { NextRequest, NextResponse } from 'next/server'
import NepaliDate from 'nepali-date-converter'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import type {
  IVReportMeta,
  IVMaterialRow,
  IVMaterialTotals,
} from '@/components/modules/inventory/reports-data'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * Inventory reports — GET /api/inventory/reports?type=…&from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * The Inventory "Reports" tab. Uniform response (mirrors the front-desk /
 * POS / night-audit report contract):
 *   { type, meta: { from, to, bsFrom, bsTo, generatedAt }, rows: […], totals: { … } }
 *
 * Report types:
 *   material — Material Report (relocated here from the Front Desk report
 *              center — user request): every inventory item moved in range —
 *              opening / purchased / consumed / returned / adjusted / closing
 *              stock, unit cost, consumption value, low-stock flags and the
 *              last movement date & time (AD + BS).
 *   valuation — Stock Valuation (point-in-time snapshot): every item with
 *              current stock, unit cost, line value and stock status —
 *              totals for total stock value and low-stock exposure.
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

const REPORT_TYPES = ['material', 'valuation']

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

    const today = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`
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

    const meta: IVReportMeta = {
      from: fromStr,
      to: toStr,
      bsFrom: toBs(fromStart),
      bsTo: toBs(toDate),
      generatedAt: new Date().toISOString(),
    }

    // ══════════════════════════════════════════════════════════════
    // MATERIAL — inventory items with in-range stock movement
    // ══════════════════════════════════════════════════════════════
    if (type === 'material') {
      const [movements, items] = await Promise.all([
        db.stockMovement.findMany({
          where: { propertyId, createdAt: { gte: fromStart, lt: toEnd } },
          select: { inventoryItemId: true, type: true, quantity: true, createdAt: true },
          take: 4000,
        }),
        db.inventoryItem.findMany({
          where: { propertyId },
          select: { id: true, name: true, category: true, unit: true, currentStock: true, unitCost: true, reorderPoint: true },
        }),
      ])
      const itemById = new Map(items.map((i) => [i.id, i]))
      // Adjustment family — subtypes written by the Stock Adjustments view.
      // All of them roll up into the "Adjusted" column; negative ones are
      // consumption (they feed the "Consumed" column like negative sales).
      const ADJ_FAMILY = ['adjustment', 'receive', 'issue', 'write-off', 'correction', 'transfer']
      const byItem = new Map<string, {
        net: number; purchased: number; consumed: number
        returned: number; adjusted: number; lastAt: Date | null
      }>()
      for (const m of movements) {
        let e = byItem.get(m.inventoryItemId)
        if (!e) {
          e = { net: 0, purchased: 0, consumed: 0, returned: 0, adjusted: 0, lastAt: null }
          byItem.set(m.inventoryItemId, e)
        }
        e.net += m.quantity
        if (m.type === 'purchase') e.purchased += m.quantity
        // consumed = negative sales + negative adjustments (stock that went out)
        if ((m.type === 'sale' || ADJ_FAMILY.includes(m.type)) && m.quantity < 0) e.consumed += Math.abs(m.quantity)
        if (m.type === 'return') e.returned += m.quantity
        if (ADJ_FAMILY.includes(m.type)) e.adjusted += m.quantity
        if (!e.lastAt || m.createdAt > e.lastAt) e.lastAt = m.createdAt
      }
      const rows: IVMaterialRow[] = Array.from(byItem.entries())
        .map(([itemId, v]) => {
          const item = itemById.get(itemId)
          const closing = item?.currentStock ?? 0
          const unitCost = item?.unitCost ?? 0
          return {
            id: itemId,
            item: item?.name ?? 'Unknown item',
            category: item?.category ?? '—',
            unit: item?.unit ?? '—',
            opening: round2(closing - v.net),
            purchased: round2(v.purchased),
            consumed: round2(v.consumed),
            returned: round2(v.returned),
            adjusted: round2(v.adjusted),
            closing: round2(closing),
            unitCost: round2(unitCost),
            consumptionValue: round2(v.consumed * unitCost),
            lastMovementAt: v.lastAt ? v.lastAt.toISOString() : null,
            bsDate: v.lastAt ? toBs(v.lastAt) : null,
            lowStock: closing < (item?.reorderPoint ?? 0),
          }
        })
        .sort((a, b) => b.consumptionValue - a.consumptionValue)
      const totals: IVMaterialTotals = {
        items: rows.length,
        consumptionValue: round2(rows.reduce((s, r) => s + r.consumptionValue, 0)),
        lowStock: rows.filter((r) => r.lowStock).length,
      }
      return NextResponse.json({ type, meta, rows, totals }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // VALUATION — point-in-time stock valuation snapshot
    // ══════════════════════════════════════════════════════════════
    if (type === 'valuation') {
      const items = await db.inventoryItem.findMany({
        where: { propertyId },
        select: {
          id: true, name: true, category: true, unit: true,
          currentStock: true, unitCost: true, reorderPoint: true,
          minStock: true, maxStock: true, supplier: true, location: true,
        },
        orderBy: [{ category: 'asc' }, { name: 'asc' }],
        take: 500,
      })
      const rows = items.map((i) => {
        const status =
          i.currentStock <= i.reorderPoint ? 'low' : i.currentStock <= i.minStock * 1.5 ? 'warning' : 'good'
        return {
          id: i.id,
          item: i.name,
          category: i.category,
          unit: i.unit,
          closing: round2(i.currentStock),
          reorderPoint: round2(i.reorderPoint),
          unitCost: round2(i.unitCost),
          stockValue: round2(i.currentStock * i.unitCost),
          status,
          supplier: i.supplier ?? '',
          location: i.location ?? '',
          lowStock: i.currentStock <= i.reorderPoint,
        }
      })
      const totals = {
        items: rows.length,
        totalValue: round2(rows.reduce((s, r) => s + r.stockValue, 0)),
        lowStock: rows.filter((r) => r.lowStock).length,
        lowStockValue: round2(rows.filter((r) => r.lowStock).reduce((s, r) => s + r.stockValue, 0)),
      }
      return NextResponse.json({ type, meta, rows, totals }, { headers: NO_STORE })
    }

    return bad('Unknown report type')
  } catch (error) {
    console.error('[inventory-reports:GET]', error)
    return bad('Could not generate report', 500)
  }
}
