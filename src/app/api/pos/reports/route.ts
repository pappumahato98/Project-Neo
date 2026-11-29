import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import NepaliDate from 'nepali-date-converter'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { normBillNo } from '@/lib/pos-shared'
import type {
  ActivityLogRow,
  BillWiseRow,
  CancelRow,
  CategoryWiseRow,
  ComplementaryRow,
  DayBookRow,
  DiscountedRow,
  ItemWiseRow,
  KitchenRow,
  OrderTypeRow,
  ReasonRow,
  ReportMeta,
  SalesRegisterRow,
  SettlementRow,
  StaffSalesRow,
  VoidRow,
  WastageRow,
  ZReadingRow,
} from '@/components/modules/pos/pos-data'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * POS reports — GET /api/pos/reports?type=…&from=YYYY-MM-DD&to=YYYY-MM-DD&outletId=…
 *
 * Uniform response (matches ReportResponse in pos-data.ts):
 *   { type, meta: { from, to, outletId, bsFrom, bsTo, generatedAt },
 *     rows: […], totals: { … } }
 *
 * Report types:
 *   overview        — chart dashboard over the range (trend, order-type
 *                     mix, hourly curve, payment mix, categories, top items)
 *   bill-wise       — one row per settled bill (time asc)
 *   item-wise       — per menu item + outlet (net revenue desc)
 *   category-wise   — per category + outlet (revenue desc)
 *   order-type      — dine-in / take-away / room-service… mix with covers
 *   settlement      — every PosPayment record with references (time asc)
 *   complementary   — comped bills / items with approval trail (date desc)
 *   discounted      — bills with discounts (date desc)
 *   cancel          — cancelled items + cancelled orders (date desc)
 *   void            — voided tickets (date desc)
 *   kitchen         — KOT analysis: every order that hit the kitchen
 *                     (kotSeq > 0 or closed/served/ready) with items fired,
 *                     value, cancelled KOTs and top production (date desc)
 *   wastage         — kitchen & bar wastage sheet (WastageLog rows, date
 *                     desc) with by-category / by-reason / by-outlet losses;
 *                     entries are written via POST /api/pos/wastage
 *   reasons         — discount / comp / cancel / void / refund aggregated
 *                     by reason (the "why did we lose money" report)
 *   staff-sales     — server performance (gross desc)
 *   day-book        — per-day totals with payment break-up (date desc)
 *   z-reading       — server × day close (X/Z reading equivalent with the
 *                     cash/card/wallet/credit/room drawer per shift)
 *   sales-register  — VAT register with Bikram Sambat dates (time asc)
 *   activity-log    — audit trail: every PosActivity row with WHO did WHAT
 *                     and WHEN (user + AD/BS date-time), filterable by user
 *                     and action; carries an action-count summary
 *
 * Detail filters (optional, apply to every type):
 *   &server=…         exact serverName ('all' = no filter)
 *   &orderType=…      dine_in | take_away | room_service | appointment | banquet
 *   &paymentMethod=…  cash | card | wallet_bank | credit | room_charge —
 *                     keeps settled orders holding ≥1 completed payment of
 *                     that method; slices the payment-ledger reports directly
 *   &user=…           activity-log only — exact PosActivity.userName
 *   &action=…         activity-log only — exact PosActivity.action
 *   meta.servers carries the distinct server roster for the dropdown
 *   (scoped to outlet+date only, so options never collapse while filtering);
 *   meta.users / meta.actions do the same for the activity-log filters.
 *
 * Shared definitions:
 *   • "settled orders" = status IN (closed, refunded) AND settledAt
 *     (fallback createdAt) within [from 00:00, to+1day 00:00).
 *   • Nepali (Bikram Sambat) dates via nepali-date-converter, wrapped so a
 *     calendar edge case can never crash a report.
 *   • 'daily' is rejected here — use /api/pos/daily-sales.
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

const REPORT_TYPES = [
  'overview', 'bill-wise', 'item-wise', 'category-wise', 'order-type',
  'settlement', 'complementary', 'discounted', 'cancel', 'void', 'kitchen',
  'wastage', 'reasons',
  'staff-sales', 'day-book', 'z-reading', 'sales-register', 'activity-log',
]

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

type ReportOrder = Prisma.PosOrderGetPayload<{
  include: {
    outlet: { select: { name: true } }
    items: { include: { menuItem: { select: { name: true; category: true } } } }
  }
}>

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

/** Σ unitPrice × quantity over non-voided items (optionally excluding comps). */
function itemsValue(order: ReportOrder, excludeComp = false): number {
  return order.items
    .filter((i) => i.status !== 'voided' && (!excludeComp || !i.isComplimentary))
    .reduce((s, i) => s + i.unitPrice * i.quantity, 0)
}

const settleTime = (o: ReportOrder): number => (o.settledAt ?? o.createdAt).getTime()

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const type = searchParams.get('type') ?? ''
    if (!type) return bad('A report type is required')
    if (type === 'daily') return bad('Use /api/pos/daily-sales for the daily summary')
    if (!REPORT_TYPES.includes(type)) return bad('Unknown report type')

    const today = ymd(new Date())
    const fromStr = searchParams.get('from') ?? today
    const toStr = searchParams.get('to') ?? today
    const outletId = searchParams.get('outletId') ?? 'all'

    const fromDate = new Date(`${fromStr}T00:00:00`)
    const toDate = new Date(`${toStr}T00:00:00`)
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
      return bad('Invalid from/to date (expected YYYY-MM-DD)')
    }
    if (fromDate.getTime() > toDate.getTime()) return bad('"from" must be on or before "to"')

    const fromStart = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate())
    // "to" is inclusive — query up to (and excluding) the next midnight
    const toEnd = new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate() + 1)

    const meta: ReportMeta = {
      from: fromStr,
      to: toStr,
      outletId,
      bsFrom: toBs(fromStart),
      bsTo: toBs(toDate),
      generatedAt: new Date().toISOString(),
    }

    const outletFilter = outletId !== 'all' ? { outletId } : {}

    // ── detail filters (user request — richer POS reports): server, order
    //    type and payment method slice EVERY report type. 'all' = no filter.
    //    user/action are the activity-log's own slices (audit dimension).
    const serverFilter = searchParams.get('server') ?? 'all'
    const orderTypeFilter = searchParams.get('orderType') ?? 'all'
    const paymentMethodFilter = searchParams.get('paymentMethod') ?? 'all'
    const activityUserFilter = searchParams.get('user') ?? 'all'
    const activityActionFilter = searchParams.get('action') ?? 'all'

    // settled-order scope shared by every order-based report — outlet + date
    // range + (optionally) server / order-type
    const settledWhere: Record<string, unknown> = {
      propertyId,
      status: { in: ['closed', 'refunded'] },
      OR: [
        { settledAt: { gte: fromStart, lt: toEnd } },
        { settledAt: null, createdAt: { gte: fromStart, lt: toEnd } },
      ],
      ...outletFilter,
      ...(serverFilter !== 'all' ? { serverName: serverFilter } : {}),
      ...(orderTypeFilter !== 'all' ? { orderType: orderTypeFilter } : {}),
    }

    // server roster for the filter dropdown — scoped to outlet + date only
    // (NOT the server/orderType/payment filters themselves) so the options
    // never collapse while a filter is active
    meta.servers = Array.from(new Set(
      (await db.posOrder.findMany({
        where: {
          propertyId,
          OR: [
            { settledAt: { gte: fromStart, lt: toEnd } },
            { settledAt: null, createdAt: { gte: fromStart, lt: toEnd } },
          ],
          ...outletFilter,
        } as Parameters<typeof db.posOrder.findMany>[0]['where'],
        select: { serverName: true },
      }))
        .map((o) => o.serverName)
        .filter((s): s is string => !!s),
    )).sort((a, b) => a.localeCompare(b))

    // payment-method filter — the set of order ids holding at least one
    // completed payment of that method; order lists are post-filtered on it
    const orderIdsWithMethod = async (): Promise<Set<string> | null> => {
      if (paymentMethodFilter === 'all') return null
      const pays = await db.posPayment.findMany({
        where: {
          propertyId,
          method: paymentMethodFilter,
          status: 'completed',
          createdAt: { gte: fromStart, lt: toEnd },
          ...(outletId !== 'all' ? { order: { outletId } } : {}),
        } as Parameters<typeof db.posPayment.findMany>[0]['where'],
        select: { orderId: true },
      })
      return new Set(pays.map((p) => p.orderId))
    }

    const fetchSettled = async (): Promise<ReportOrder[]> => {
      const orders = await db.posOrder.findMany({
        where: settledWhere as Parameters<typeof db.posOrder.findMany>[0]['where'],
        include: {
          outlet: { select: { name: true } },
          items: { include: { menuItem: { select: { name: true, category: true } } } },
        },
      })
      const methodIds = await orderIdsWithMethod()
      return methodIds ? orders.filter((o) => methodIds.has(o.id)) : orders
    }

    // payments in range carrying the SAME outlet/server/orderType/method
    // filters — powers settlement / day-book / overview / z-reading slices.
    // (Refund rows stay visible; each consumer applies its own sign logic.)
    const orderRelationFilter: Record<string, unknown> = {
      ...(outletId !== 'all' ? { outletId } : {}),
      ...(serverFilter !== 'all' ? { serverName: serverFilter } : {}),
      ...(orderTypeFilter !== 'all' ? { orderType: orderTypeFilter } : {}),
    }
    const paymentsWhere: Record<string, unknown> = {
      propertyId,
      createdAt: { gte: fromStart, lt: toEnd },
      ...(paymentMethodFilter !== 'all' ? { method: paymentMethodFilter } : {}),
      ...(Object.keys(orderRelationFilter).length > 0 ? { order: orderRelationFilter } : {}),
    }

    // ── bill-wise ──
    if (type === 'bill-wise') {
      const orders = (await fetchSettled()).sort((a, b) => settleTime(a) - settleTime(b))
      // completed payments per order — powers the Payment column (split
      // settlements show every method, e.g. "cash + card")
      const paysByOrder = new Map<string, string[]>()
      if (orders.length > 0) {
        const pays = await db.posPayment.findMany({
          where: { propertyId, orderId: { in: orders.map((o) => o.id) }, status: 'completed' },
          select: { orderId: true, method: true },
        })
        for (const p of pays) {
          const list = paysByOrder.get(p.orderId) ?? []
          if (!list.includes(p.method)) list.push(p.method)
          paysByOrder.set(p.orderId, list)
        }
      }
      const rows: BillWiseRow[] = orders.map((o) => ({
        id: o.id,
        billNo: normBillNo(o.billNo),
        createdAt: o.createdAt.toISOString(),
        settledAt: o.settledAt?.toISOString() ?? null,
        outletName: o.outlet?.name ?? null,
        orderType: o.orderType as BillWiseRow['orderType'],
        tableNumber: o.tableNumber,
        guestName: o.guestName,
        serverName: o.serverName,
        status: o.status,
        paymentStatus: o.paymentStatus,
        subtotal: round2(itemsValue(o, true)),
        discount: o.discountAmount,
        serviceCharge: o.serviceCharge,
        tax: o.taxAmount,
        total: o.totalAmount,
        itemCount: o.items.filter((i) => i.status !== 'voided').reduce((s, i) => s + i.quantity, 0),
        paymentMethods: paysByOrder.get(o.id) ?? [],
        settledBy: o.settledBy,
        durationMin: o.settledAt
          ? Math.max(0, Math.round((o.settledAt.getTime() - o.createdAt.getTime()) / 60_000))
          : null,
      }))
      const durations = rows.map((r) => r.durationMin).filter((d): d is number => d != null)
      return NextResponse.json(
        {
          type, meta, rows,
          totals: {
            bills: rows.length,
            items: rows.reduce((s, r) => s + r.itemCount, 0),
            gross: round2(rows.reduce((s, r) => s + r.subtotal, 0)),
            discount: round2(rows.reduce((s, r) => s + r.discount, 0)),
            serviceCharge: round2(rows.reduce((s, r) => s + r.serviceCharge, 0)),
            tax: round2(rows.reduce((s, r) => s + r.tax, 0)),
            net: round2(rows.reduce((s, r) => s + r.total - r.tax, 0)),
            total: round2(rows.reduce((s, r) => s + r.total, 0)),
            avgDuration: durations.length > 0 ? Math.round(durations.reduce((s, d) => s + d, 0) / durations.length) : 0,
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── item-wise ──
    if (type === 'item-wise') {
      const orders = await fetchSettled()
      const map = new Map<string, {
        name: string; outletName: string | null; category: string
        quantity: number; compQuantity: number; cancelledQuantity: number
        gross: number; netRevenue: number
      }>()
      for (const o of orders) {
        for (const it of o.items) {
          const key = `${it.menuItemId}|${o.outletId ?? ''}`
          const cur = map.get(key) ?? {
            name: it.menuItem.name,
            outletName: o.outlet?.name ?? null,
            category: it.menuItem.category,
            quantity: 0, compQuantity: 0, cancelledQuantity: 0, gross: 0, netRevenue: 0,
          }
          if (it.status === 'voided') {
            cur.cancelledQuantity += it.quantity
          } else {
            cur.quantity += it.quantity
            cur.gross += it.unitPrice * it.quantity
            if (it.isComplimentary) cur.compQuantity += it.quantity
            else cur.netRevenue += it.unitPrice * it.quantity
          }
          map.set(key, cur)
        }
      }
      const rows: ItemWiseRow[] = Array.from(map.values())
        .map((v) => ({
          name: v.name,
          outletName: v.outletName,
          category: v.category,
          quantity: v.quantity,
          compQuantity: v.compQuantity,
          cancelledQuantity: v.cancelledQuantity,
          gross: round2(v.gross),
          netRevenue: round2(v.netRevenue),
        }))
        .sort((a, b) => b.netRevenue - a.netRevenue)
      return NextResponse.json(
        {
          type, meta, rows,
          totals: {
            items: rows.length,
            quantity: round2(rows.reduce((s, r) => s + r.quantity, 0)),
            compQuantity: round2(rows.reduce((s, r) => s + r.compQuantity, 0)),
            gross: round2(rows.reduce((s, r) => s + r.gross, 0)),
            netRevenue: round2(rows.reduce((s, r) => s + r.netRevenue, 0)),
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── category-wise ──
    if (type === 'category-wise') {
      const orders = await fetchSettled()
      const map = new Map<string, { outletName: string | null; category: string; quantity: number; revenue: number }>()
      for (const o of orders) {
        for (const it of o.items) {
          if (it.status === 'voided' || it.isComplimentary) continue
          const key = `${o.outlet?.name ?? 'Outlet'}|${it.menuItem.category}`
          const cur = map.get(key) ?? {
            outletName: o.outlet?.name ?? null,
            category: it.menuItem.category,
            quantity: 0,
            revenue: 0,
          }
          cur.quantity += it.quantity
          cur.revenue += it.unitPrice * it.quantity
          map.set(key, cur)
        }
      }
      const rows: CategoryWiseRow[] = Array.from(map.values())
        .map((v) => ({ ...v, revenue: round2(v.revenue) }))
        .sort((a, b) => b.revenue - a.revenue)
      return NextResponse.json(
        {
          type, meta, rows,
          totals: {
            categories: rows.length,
            quantity: round2(rows.reduce((s, r) => s + r.quantity, 0)),
            revenue: round2(rows.reduce((s, r) => s + r.revenue, 0)),
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── settlement ──
    if (type === 'settlement') {
      const payments = await db.posPayment.findMany({
        where: paymentsWhere as Parameters<typeof db.posPayment.findMany>[0]['where'],
        include: { order: { select: { billNo: true, outlet: { select: { name: true } } } } },
        orderBy: { createdAt: 'asc' },
        take: 1000,
      })
      const rows: SettlementRow[] = payments.map((p) => ({
        id: p.id,
        createdAt: p.createdAt.toISOString(),
        billNo: normBillNo(p.order?.billNo ?? null),
        outletName: p.order?.outlet?.name ?? null,
        method: p.method as SettlementRow['method'],
        amount: p.amount,
        tenderedAmount: p.tenderedAmount,
        changeAmount: p.changeAmount,
        reference:
          p.method === 'card'
            ? [p.cardType, p.cardLast4 ? `•• ${p.cardLast4}` : null].filter(Boolean).join(' ') || null
            : p.method === 'wallet_bank'
              ? [p.provider, p.referenceNo].filter(Boolean).join(' · ') || null
              : p.method === 'credit'
                ? p.customerName
                : null,
        customerName: p.customerName,
        receivedBy: p.receivedBy,
        status: p.status,
      }))
      const methodTotals: Record<string, number> = { cash: 0, card: 0, wallet_bank: 0, credit: 0, room_charge: 0 }
      let amount = 0
      for (const p of payments) {
        if (p.status === 'unsettled') continue // excluded from money totals entirely
        const signed = p.status === 'refunded' ? -p.amount : p.amount
        amount += signed
        methodTotals[p.method] = round2((methodTotals[p.method] ?? 0) + signed)
      }
      return NextResponse.json(
        {
          type, meta, rows,
          totals: {
            count: payments.length,
            amount: round2(amount),
            cash: methodTotals.cash ?? 0,
            card: methodTotals.card ?? 0,
            wallet_bank: methodTotals.wallet_bank ?? 0,
            credit: methodTotals.credit ?? 0,
            room_charge: methodTotals.room_charge ?? 0,
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── complementary ──
    if (type === 'complementary') {
      const orders = await fetchSettled()
      const rows: ComplementaryRow[] = orders
        .filter((o) => o.isComplimentary || o.items.some((it) => it.isComplimentary && it.status !== 'voided'))
        .map((o) => {
          const active = o.items.filter((i) => i.status !== 'voided')
          const value = o.isComplimentary
            ? active.reduce((s, i) => s + i.unitPrice * i.quantity, 0)
            : active.filter((i) => i.isComplimentary).reduce((s, i) => s + i.unitPrice * i.quantity, 0)
          return {
            id: o.id,
            billNo: normBillNo(o.billNo),
            createdAt: o.createdAt.toISOString(),
            outletName: o.outlet?.name ?? null,
            guestName: o.guestName,
            compBy: o.compBy,
            reason: o.compReason ?? active.find((i) => i.isComplimentary)?.compReason ?? null,
            value: round2(value),
          }
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      return NextResponse.json(
        {
          type, meta, rows,
          totals: {
            count: rows.length,
            value: round2(rows.reduce((s, r) => s + r.value, 0)),
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── discounted ──
    if (type === 'discounted') {
      const orders = await fetchSettled()
      const rows: DiscountedRow[] = orders
        .filter((o) => o.discountAmount > 0)
        .map((o) => {
          const subtotal = round2(itemsValue(o, true))
          return {
            id: o.id,
            billNo: normBillNo(o.billNo),
            createdAt: o.createdAt.toISOString(),
            outletName: o.outlet?.name ?? null,
            guestName: o.guestName,
            serverName: o.serverName,
            subtotal,
            discount: o.discountAmount,
            afterDiscount: round2(subtotal - o.discountAmount),
          }
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      return NextResponse.json(
        {
          type, meta, rows,
          totals: {
            bills: rows.length,
            discount: round2(rows.reduce((s, r) => s + r.discount, 0)),
            afterDiscount: round2(rows.reduce((s, r) => s + r.afterDiscount, 0)),
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── cancel (cancelled items + cancelled orders) ──
    if (type === 'cancel') {
      const [voidedItems, cancelledOrders] = await Promise.all([
        db.orderItem.findMany({
          where: {
            propertyId,
            status: 'voided',
            voidReason: { not: null },
            order: {
              propertyId,
              createdAt: { gte: fromStart, lt: toEnd },
              ...outletFilter,
              ...(serverFilter !== 'all' ? { serverName: serverFilter } : {}),
              ...(orderTypeFilter !== 'all' ? { orderType: orderTypeFilter } : {}),
            },
          } as Parameters<typeof db.orderItem.findMany>[0]['where'],
          include: {
            menuItem: { select: { name: true } },
            order: { select: { id: true, tableNumber: true, billNo: true, serverName: true, outlet: { select: { name: true } } } },
          },
        }),
        db.posOrder.findMany({
          where: {
            propertyId,
            status: 'cancelled',
            cancelledAt: { gte: fromStart, lt: toEnd },
            ...outletFilter,
            ...(serverFilter !== 'all' ? { serverName: serverFilter } : {}),
            ...(orderTypeFilter !== 'all' ? { orderType: orderTypeFilter } : {}),
          } as Parameters<typeof db.posOrder.findMany>[0]['where'],
          include: {
            outlet: { select: { name: true } },
            items: { include: { menuItem: { select: { name: true, category: true } } } },
          },
        }),
      ])

      const itemRows: CancelRow[] = voidedItems.map((it) => ({
        type: 'item',
        id: it.id,
        createdAt: it.createdAt.toISOString(),
        outletName: it.order?.outlet?.name ?? null,
        tableNumber: it.order?.tableNumber ?? null,
        billNo: it.order?.billNo ?? null,
        // cancellation ticket issued to the kitchen/bar (user request:
        // cancel → KOT/BOT with reason, tracked here)
        kotNo: it.cancelKotNo != null && it.order
          ? `KOT-${it.order.id.slice(-6).toUpperCase()}-${it.cancelKotNo}`
          : null,
        name: it.menuItem?.name ?? 'Item',
        quantity: it.quantity,
        value: round2(it.unitPrice * it.quantity),
        reason: it.voidReason,
        userName: it.order?.serverName ?? null,
      }))
      const orderRows: CancelRow[] = cancelledOrders.map((o) => ({
        type: 'order',
        id: o.id,
        createdAt: (o.cancelledAt ?? o.createdAt).toISOString(),
        outletName: o.outlet?.name ?? null,
        tableNumber: o.tableNumber,
        billNo: normBillNo(o.billNo),
        kotNo: o.cancelKotNo != null ? `KOT-${o.id.slice(-6).toUpperCase()}-${o.cancelKotNo}` : null,
        name: `Table ${o.tableNumber ?? '—'} — ${o.guestName ?? 'Guest'}`,
        quantity: o.items.reduce((s, i) => s + i.quantity, 0),
        value: round2(o.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0)),
        reason: o.cancelReason,
        userName: o.serverName,
      }))
      const rows = [...itemRows, ...orderRows].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      return NextResponse.json(
        {
          type, meta, rows,
          totals: {
            items: itemRows.length,
            orders: orderRows.length,
            value: round2(rows.reduce((s, r) => s + r.value, 0)),
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── void ──
    if (type === 'void') {
      const orders = await db.posOrder.findMany({
        where: {
          propertyId,
          status: 'voided',
          voidedAt: { gte: fromStart, lt: toEnd },
          ...outletFilter,
          ...(serverFilter !== 'all' ? { serverName: serverFilter } : {}),
          ...(orderTypeFilter !== 'all' ? { orderType: orderTypeFilter } : {}),
        } as Parameters<typeof db.posOrder.findMany>[0]['where'],
        include: {
          outlet: { select: { name: true } },
          items: { include: { menuItem: { select: { name: true, category: true } } } },
        },
      })
      const rows: VoidRow[] = orders
        .map((o) => ({
          id: o.id,
          createdAt: o.createdAt.toISOString(),
          voidedAt: o.voidedAt?.toISOString() ?? null,
          outletName: o.outlet?.name ?? null,
          tableNumber: o.tableNumber,
          billNo: normBillNo(o.billNo),
          value: round2(o.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0)),
          reason: o.voidReason,
          serverName: o.serverName,
        }))
        .sort((a, b) => (b.voidedAt ?? b.createdAt).localeCompare(a.voidedAt ?? a.createdAt))
      return NextResponse.json(
        {
          type, meta, rows,
          totals: {
            count: rows.length,
            value: round2(rows.reduce((s, r) => s + r.value, 0)),
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── kitchen (KOT analysis — every order that hit the kitchen) ──
    if (type === 'kitchen') {
      // Scope: orders created in range that fired at least one KOT round
      // (kotSeq > 0) OR reached a post-kitchen status — effectively every
      // ticket the kitchen/bar actually handled. Voided tickets with a fired
      // KOT stay visible (the kitchen still produced them).
      const orders = await db.posOrder.findMany({
        where: {
          propertyId,
          createdAt: { gte: fromStart, lt: toEnd },
          OR: [
            { kotSeq: { gt: 0 } },
            { status: { in: ['closed', 'served', 'ready'] } },
          ],
          ...outletFilter,
          ...(serverFilter !== 'all' ? { serverName: serverFilter } : {}),
          ...(orderTypeFilter !== 'all' ? { orderType: orderTypeFilter } : {}),
        },
        include: {
          outlet: { select: { name: true } },
          items: { include: { menuItem: { select: { name: true, category: true } } } },
        },
        orderBy: { createdAt: 'desc' },
        take: 1000,
      })
      const rows: KitchenRow[] = orders.map((o) => {
        const active = o.items.filter((i) => i.status !== 'voided')
        const names = active.map((i) => i.menuItem.name)
        const firedAt = o.kotPrintedAt ?? o.createdAt
        return {
          id: o.id,
          kotRef: o.kotSeq > 0 ? `KOT-${o.id.slice(-5).toUpperCase()}-${o.kotSeq}` : null,
          billNo: normBillNo(o.billNo),
          outletName: o.outlet?.name ?? null,
          orderType: o.orderType as KitchenRow['orderType'],
          tableNumber: o.tableNumber,
          serverName: o.serverName,
          itemCount: active.reduce((s, i) => s + i.quantity, 0),
          itemsPreview: `${names.slice(0, 3).join('…')}${names.length > 3 ? '…' : ''}`,
          value: round2(active.reduce((s, i) => s + i.unitPrice * i.quantity, 0)),
          firedAt: firedAt.toISOString(),
          firedBs: toBs(firedAt),
          settledAt: o.settledAt?.toISOString() ?? null,
          status: o.status,
          isCancelledKot: o.cancelKotNo != null,
          cancelKotNo: o.cancelKotNo,
        }
      })
      // top produced items across every ticket (the "Top Kitchen Production"
      // list under the table)
      const itemMap = new Map<string, { item: string; quantity: number; value: number }>()
      for (const o of orders) {
        for (const it of o.items) {
          if (it.status === 'voided') continue
          const cur = itemMap.get(it.menuItem.name) ?? { item: it.menuItem.name, quantity: 0, value: 0 }
          cur.quantity += it.quantity
          cur.value = round2(cur.value + it.unitPrice * it.quantity)
          itemMap.set(it.menuItem.name, cur)
        }
      }
      const totalItems = rows.reduce((s, r) => s + r.itemCount, 0)
      return NextResponse.json(
        {
          type, meta, rows,
          totals: {
            orders: rows.length,
            kots: orders.reduce((s, o) => s + o.kotSeq, 0),
            totalItems,
            totalValue: round2(rows.reduce((s, r) => s + r.value, 0)),
            cancelledKots: rows.filter((r) => r.isCancelledKot).length,
            voidedOrders: rows.filter((r) => r.status === 'voided').length,
            avgItemsPerOrder: rows.length > 0 ? round2(totalItems / rows.length) : 0,
            byItem: Array.from(itemMap.values())
              .sort((a, b) => b.quantity - a.quantity || b.value - a.value)
              .slice(0, 8),
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── wastage (kitchen & bar wastage sheet) ──
    if (type === 'wastage') {
      const logs = await db.wastageLog.findMany({
        where: {
          propertyId,
          createdAt: { gte: fromStart, lt: toEnd },
          ...outletFilter,
        },
        include: { outlet: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 2000,
      })
      const rows: WastageRow[] = logs.map((w) => ({
        id: w.id,
        createdAt: w.createdAt.toISOString(),
        bsDate: toBs(w.createdAt, 'YYYY MMMM DD'),
        outletName: w.outlet?.name ?? 'Main Store',
        itemName: w.itemName,
        category: w.category,
        quantity: w.quantity,
        unit: w.unit,
        unitCost: w.unitCost,
        value: round2(w.value),
        reason: w.reason,
        recordedBy: w.recordedBy,
        approvedBy: w.approvedBy,
        notes: w.notes,
      }))
      const byCategory = new Map<string, { category: string; count: number; value: number }>()
      const byReason = new Map<string, { reason: string; count: number; value: number }>()
      const byOutlet = new Map<string, { outlet: string; count: number; value: number }>()
      for (const r of rows) {
        const cat = byCategory.get(r.category) ?? { category: r.category, count: 0, value: 0 }
        cat.count += 1; cat.value = round2(cat.value + r.value)
        byCategory.set(r.category, cat)
        const rea = byReason.get(r.reason) ?? { reason: r.reason, count: 0, value: 0 }
        rea.count += 1; rea.value = round2(rea.value + r.value)
        byReason.set(r.reason, rea)
        const out = byOutlet.get(r.outletName) ?? { outlet: r.outletName, count: 0, value: 0 }
        out.count += 1; out.value = round2(out.value + r.value)
        byOutlet.set(r.outletName, out)
      }
      return NextResponse.json(
        {
          type, meta, rows,
          totals: {
            entries: rows.length,
            totalValue: round2(rows.reduce((s, r) => s + r.value, 0)),
            byCategory: Array.from(byCategory.values()).sort((a, b) => b.value - a.value),
            byReason: Array.from(byReason.values()).sort((a, b) => b.value - a.value),
            byOutlet: Array.from(byOutlet.values()).sort((a, b) => b.value - a.value),
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── staff-sales ──
    if (type === 'staff-sales') {
      const orders = await fetchSettled()
      const map = new Map<string, { orders: number; guests: number; gross: number; discount: number; net: number; total: number }>()
      for (const o of orders) {
        const key = o.serverName ?? 'Unassigned'
        const cur = map.get(key) ?? { orders: 0, guests: 0, gross: 0, discount: 0, net: 0, total: 0 }
        cur.orders += 1
        cur.guests += o.guestCount
        cur.gross += itemsValue(o, true)
        cur.discount += o.discountAmount
        cur.net += o.totalAmount - o.taxAmount
        cur.total += o.totalAmount
        map.set(key, cur)
      }
      const rows: StaffSalesRow[] = Array.from(map.entries())
        .map(([serverName, v]) => ({
          serverName,
          orders: v.orders,
          guests: v.guests,
          gross: round2(v.gross),
          discount: round2(v.discount),
          net: round2(v.net),
          avgTicket: v.orders > 0 ? round2(v.total / v.orders) : 0,
        }))
        .sort((a, b) => b.gross - a.gross)
      return NextResponse.json(
        {
          type, meta, rows,
          totals: {
            staff: rows.length,
            orders: rows.reduce((s, r) => s + r.orders, 0),
            guests: rows.reduce((s, r) => s + r.guests, 0),
            gross: round2(rows.reduce((s, r) => s + r.gross, 0)),
            discount: round2(rows.reduce((s, r) => s + r.discount, 0)),
            net: round2(rows.reduce((s, r) => s + r.net, 0)),
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── day-book ──
    if (type === 'day-book') {
      const [orders, payments] = await Promise.all([
        fetchSettled(),
        db.posPayment.findMany({
          where: paymentsWhere as Parameters<typeof db.posPayment.findMany>[0]['where'],
          select: { method: true, amount: true, status: true, createdAt: true },
        }),
      ])

      const ordersByDay = new Map<string, ReportOrder[]>()
      for (const o of orders) {
        const key = ymd(o.settledAt ?? o.createdAt)
        const cur = ordersByDay.get(key) ?? []
        cur.push(o)
        ordersByDay.set(key, cur)
      }
      const paysByDay = new Map<string, Record<string, number>>()
      for (const p of payments) {
        const key = ymd(p.createdAt)
        const cur = paysByDay.get(key) ?? { cash: 0, card: 0, wallet_bank: 0, credit: 0, room_charge: 0 }
        if (p.status !== 'unsettled') {
          const signed = p.status === 'refunded' ? -p.amount : p.amount
          cur[p.method] = round2((cur[p.method] ?? 0) + signed)
        }
        paysByDay.set(key, cur)
      }

      const rows: DayBookRow[] = []
      for (let d = new Date(fromStart); d.getTime() < toEnd.getTime(); d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
        const dateStr = ymd(d)
        const dayOrders = ordersByDay.get(dateStr) ?? []
        const pays = paysByDay.get(dateStr) ?? { cash: 0, card: 0, wallet_bank: 0, credit: 0, room_charge: 0 }
        rows.push({
          date: dateStr,
          bsDate: toBs(d),
          orders: dayOrders.length,
          gross: round2(dayOrders.reduce((s, o) => s + itemsValue(o, true), 0)),
          discount: round2(dayOrders.reduce((s, o) => s + o.discountAmount, 0)),
          serviceCharge: round2(dayOrders.reduce((s, o) => s + o.serviceCharge, 0)),
          tax: round2(dayOrders.reduce((s, o) => s + o.taxAmount, 0)),
          net: round2(dayOrders.reduce((s, o) => s + (o.totalAmount - o.taxAmount), 0)),
          cash: round2(pays.cash ?? 0),
          card: round2(pays.card ?? 0),
          wallet_bank: round2(pays.wallet_bank ?? 0),
          credit: round2(pays.credit ?? 0),
          room_charge: round2(pays.room_charge ?? 0),
        })
      }
      rows.sort((a, b) => b.date.localeCompare(a.date))
      return NextResponse.json(
        {
          type, meta, rows,
          totals: {
            orders: rows.reduce((s, r) => s + r.orders, 0),
            gross: round2(rows.reduce((s, r) => s + r.gross, 0)),
            discount: round2(rows.reduce((s, r) => s + r.discount, 0)),
            serviceCharge: round2(rows.reduce((s, r) => s + r.serviceCharge, 0)),
            tax: round2(rows.reduce((s, r) => s + r.tax, 0)),
            net: round2(rows.reduce((s, r) => s + r.net, 0)),
            cash: round2(rows.reduce((s, r) => s + r.cash, 0)),
            card: round2(rows.reduce((s, r) => s + r.card, 0)),
            wallet_bank: round2(rows.reduce((s, r) => s + r.wallet_bank, 0)),
            credit: round2(rows.reduce((s, r) => s + r.credit, 0)),
            room_charge: round2(rows.reduce((s, r) => s + r.room_charge, 0)),
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── overview (chart dashboard over the range) ──
    if (type === 'overview') {
      const [orders, payments] = await Promise.all([
        fetchSettled(),
        db.posPayment.findMany({
          where: paymentsWhere as Parameters<typeof db.posPayment.findMany>[0]['where'],
          select: { method: true, amount: true, status: true, createdAt: true },
        }),
      ])

      const kpis = {
        grossSales: 0, discounts: 0, serviceCharge: 0, vat: 0,
        netRevenue: 0, totalCollected: 0, covers: 0, itemsSold: 0,
      }
      const trendMap = new Map<string, { revenue: number; orders: number; net: number }>()
      const typeMap = new Map<string, { orders: number; revenue: number; covers: number }>()
      const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, revenue: 0, orders: 0 }))
      const catMap = new Map<string, { quantity: number; revenue: number }>()
      const outletMap = new Map<string, { orders: number; revenue: number }>()
      const itemMap = new Map<string, { quantity: number; revenue: number }>()

      for (const o of orders) {
        const t = o.settledAt ?? o.createdAt
        kpis.grossSales += itemsValue(o, true)
        kpis.discounts += o.discountAmount
        kpis.serviceCharge += o.serviceCharge
        kpis.vat += o.taxAmount
        kpis.totalCollected += o.totalAmount
        kpis.covers += o.guestCount

        const dayKey = ymd(t)
        const tr = trendMap.get(dayKey) ?? { revenue: 0, orders: 0, net: 0 }
        tr.revenue += o.totalAmount; tr.orders += 1; tr.net += o.totalAmount - o.taxAmount
        trendMap.set(dayKey, tr)

        const ot = typeMap.get(o.orderType) ?? { orders: 0, revenue: 0, covers: 0 }
        ot.orders += 1; ot.revenue += o.totalAmount; ot.covers += o.guestCount
        typeMap.set(o.orderType, ot)

        hourly[t.getHours()].revenue += o.totalAmount
        hourly[t.getHours()].orders += 1

        const outKey = o.outlet?.name ?? 'Outlet'
        const om = outletMap.get(outKey) ?? { orders: 0, revenue: 0 }
        om.orders += 1; om.revenue += o.totalAmount
        outletMap.set(outKey, om)

        for (const it of o.items) {
          if (it.status === 'voided') continue
          kpis.itemsSold += it.quantity
          if (it.isComplimentary) continue
          const cat = catMap.get(it.menuItem.category) ?? { quantity: 0, revenue: 0 }
          cat.quantity += it.quantity; cat.revenue += it.unitPrice * it.quantity
          catMap.set(it.menuItem.category, cat)
          const im = itemMap.get(it.menuItem.name) ?? { quantity: 0, revenue: 0 }
          im.quantity += it.quantity; im.revenue += it.unitPrice * it.quantity
          itemMap.set(it.menuItem.name, im)
        }
      }

      // zero-filled daily trend across the WHOLE range
      const trend: { date: string; bsDate: string; revenue: number; orders: number; net: number }[] = []
      for (let d = new Date(fromStart); d.getTime() < toEnd.getTime(); d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
        const key = ymd(d)
        const tr = trendMap.get(key)
        trend.push({
          date: key,
          bsDate: toBs(d),
          revenue: round2(tr?.revenue ?? 0),
          orders: tr?.orders ?? 0,
          net: round2(tr?.net ?? 0),
        })
      }

      const payMap = new Map<string, { count: number; amount: number }>()
      for (const p of payments) {
        if (p.status === 'unsettled') continue
        const signed = p.status === 'refunded' ? -p.amount : p.amount
        const cur = payMap.get(p.method) ?? { count: 0, amount: 0 }
        cur.count += 1
        cur.amount = round2(cur.amount + signed)
        payMap.set(p.method, cur)
      }

      return NextResponse.json(
        {
          type, meta, rows: [],
          totals: {
            kpis: {
              grossSales: round2(kpis.grossSales),
              discounts: round2(kpis.discounts),
              serviceCharge: round2(kpis.serviceCharge),
              vat: round2(kpis.vat),
              netRevenue: round2(kpis.totalCollected - kpis.vat),
              totalCollected: round2(kpis.totalCollected),
              orders: orders.length,
              avgTicket: orders.length > 0 ? round2(kpis.totalCollected / orders.length) : 0,
              covers: kpis.covers,
              itemsSold: kpis.itemsSold,
            },
            trend,
            byOrderType: Array.from(typeMap.entries())
              .map(([orderType, v]) => ({
                orderType,
                orders: v.orders,
                revenue: round2(v.revenue),
                covers: v.covers,
                avgTicket: v.orders > 0 ? round2(v.revenue / v.orders) : 0,
              }))
              .sort((a, b) => b.revenue - a.revenue),
            hourly: hourly.map((h) => ({ ...h, revenue: round2(h.revenue) })),
            byPayment: Array.from(payMap.entries())
              .map(([method, v]) => ({ method, count: v.count, amount: round2(v.amount) }))
              .sort((a, b) => b.amount - a.amount),
            byCategory: Array.from(catMap.entries())
              .map(([category, v]) => ({ category, quantity: v.quantity, revenue: round2(v.revenue) }))
              .sort((a, b) => b.revenue - a.revenue),
            byOutlet: Array.from(outletMap.entries())
              .map(([outletName, v]) => ({ outletName, orders: v.orders, revenue: round2(v.revenue) }))
              .sort((a, b) => b.revenue - a.revenue),
            topItems: Array.from(itemMap.entries())
              .map(([name, v]) => ({ name, quantity: v.quantity, revenue: round2(v.revenue) }))
              .sort((a, b) => b.revenue - a.revenue)
              .slice(0, 10),
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── order-type (dine-in / take-away / room-service mix) ──
    if (type === 'order-type') {
      const orders = await fetchSettled()
      const map = new Map<string, {
        orders: number; covers: number; items: number
        gross: number; discount: number; serviceCharge: number; tax: number; total: number
      }>()
      for (const o of orders) {
        const cur = map.get(o.orderType) ?? {
          orders: 0, covers: 0, items: 0, gross: 0, discount: 0, serviceCharge: 0, tax: 0, total: 0,
        }
        cur.orders += 1
        cur.covers += o.guestCount
        cur.items += o.items.filter((i) => i.status !== 'voided').reduce((s, i) => s + i.quantity, 0)
        cur.gross += itemsValue(o, true)
        cur.discount += o.discountAmount
        cur.serviceCharge += o.serviceCharge
        cur.tax += o.taxAmount
        cur.total += o.totalAmount
        map.set(o.orderType, cur)
      }
      const grand = orders.reduce((s, o) => s + o.totalAmount, 0)
      const rows: OrderTypeRow[] = Array.from(map.entries())
        .map(([orderType, v]) => ({
          orderType,
          orders: v.orders,
          covers: v.covers,
          items: v.items,
          gross: round2(v.gross),
          discount: round2(v.discount),
          serviceCharge: round2(v.serviceCharge),
          tax: round2(v.tax),
          net: round2(v.total - v.tax),
          total: round2(v.total),
          avgTicket: v.orders > 0 ? round2(v.total / v.orders) : 0,
          pctOfRevenue: grand > 0 ? round2((v.total / grand) * 100) : 0,
        }))
        .sort((a, b) => b.total - a.total)
      return NextResponse.json(
        {
          type, meta, rows,
          totals: {
            types: rows.length,
            orders: rows.reduce((s, r) => s + r.orders, 0),
            covers: rows.reduce((s, r) => s + r.covers, 0),
            gross: round2(rows.reduce((s, r) => s + r.gross, 0)),
            discount: round2(rows.reduce((s, r) => s + r.discount, 0)),
            serviceCharge: round2(rows.reduce((s, r) => s + r.serviceCharge, 0)),
            tax: round2(rows.reduce((s, r) => s + r.tax, 0)),
            net: round2(rows.reduce((s, r) => s + r.net, 0)),
            total: round2(rows.reduce((s, r) => s + r.total, 0)),
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── reasons (discount / comp / cancel / void / refund by reason) ──
    if (type === 'reasons') {
      const [settled, cancelledOrders, voidedOrders, voidedItems] = await Promise.all([
        fetchSettled(),
        db.posOrder.findMany({
          where: {
            propertyId,
            status: 'cancelled',
            cancelledAt: { gte: fromStart, lt: toEnd },
            ...outletFilter,
            ...(serverFilter !== 'all' ? { serverName: serverFilter } : {}),
            ...(orderTypeFilter !== 'all' ? { orderType: orderTypeFilter } : {}),
          } as Parameters<typeof db.posOrder.findMany>[0]['where'],
          include: { items: true },
        }),
        db.posOrder.findMany({
          where: {
            propertyId,
            status: 'voided',
            voidedAt: { gte: fromStart, lt: toEnd },
            ...outletFilter,
            ...(serverFilter !== 'all' ? { serverName: serverFilter } : {}),
            ...(orderTypeFilter !== 'all' ? { orderType: orderTypeFilter } : {}),
          } as Parameters<typeof db.posOrder.findMany>[0]['where'],
          include: { items: true },
        }),
        db.orderItem.findMany({
          where: {
            propertyId,
            status: 'voided',
            voidReason: { not: null },
            order: {
              propertyId,
              createdAt: { gte: fromStart, lt: toEnd },
              ...outletFilter,
              ...(serverFilter !== 'all' ? { serverName: serverFilter } : {}),
              ...(orderTypeFilter !== 'all' ? { orderType: orderTypeFilter } : {}),
            },
          } as Parameters<typeof db.orderItem.findMany>[0]['where'],
        }),
      ])

      const agg = new Map<string, { kind: string; reason: string; count: number; amount: number }>()
      const bump = (kind: string, reason: string | null | undefined, amount: number) => {
        const r = reason?.trim() || '—'
        const key = `${kind}|${r}`
        const cur = agg.get(key) ?? { kind, reason: r, count: 0, amount: 0 }
        cur.count += 1
        cur.amount = round2(cur.amount + amount)
        agg.set(key, cur)
      }
      for (const o of settled) {
        // discounts carry no reason field — aggregated under a single bucket
        if (o.discountAmount > 0) bump('Discount', null, o.discountAmount)
        if (o.isComplimentary || o.items.some((i) => i.isComplimentary)) {
          const value = o.isComplimentary
            ? o.items.filter((i) => i.status !== 'voided').reduce((s, i) => s + i.unitPrice * i.quantity, 0)
            : o.items.filter((i) => i.isComplimentary && i.status !== 'voided').reduce((s, i) => s + i.unitPrice * i.quantity, 0)
          bump('Complimentary', o.compReason ?? o.items.find((i) => i.isComplimentary)?.compReason ?? null, value)
        }
        if (o.status === 'refunded') bump('Refund', o.refundReason, o.totalAmount)
      }
      for (const it of voidedItems) bump('Item Cancel', it.voidReason, round2(it.unitPrice * it.quantity))
      for (const o of cancelledOrders) {
        bump('Order Cancel', o.cancelReason, round2(o.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0)))
      }
      for (const o of voidedOrders) {
        bump('Void', o.voidReason, round2(o.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0)))
      }
      const kindOrder = ['Discount', 'Complimentary', 'Item Cancel', 'Order Cancel', 'Void', 'Refund']
      const rows: ReasonRow[] = Array.from(agg.values())
        .sort((a, b) => kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) || b.amount - a.amount)
      return NextResponse.json(
        {
          type, meta, rows,
          totals: {
            entries: rows.length,
            count: rows.reduce((s, r) => s + r.count, 0),
            amount: round2(rows.reduce((s, r) => s + r.amount, 0)),
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── z-reading (server × day close — the X/Z reading equivalent) ──
    if (type === 'z-reading') {
      const [orders, payments] = await Promise.all([
        fetchSettled(),
        db.posPayment.findMany({
          where: paymentsWhere as Parameters<typeof db.posPayment.findMany>[0]['where'],
          select: { method: true, amount: true, status: true, createdAt: true, receivedBy: true },
        }),
      ])

      // orders grouped by day × server
      const ordMap = new Map<string, {
        date: string; server: string; orders: number; covers: number
        gross: number; discount: number; tax: number; total: number
      }>()
      for (const o of orders) {
        const date = ymd(o.settledAt ?? o.createdAt)
        const server = o.serverName ?? 'Unassigned'
        const key = `${date}|${server}`
        const cur = ordMap.get(key) ?? { date, server, orders: 0, covers: 0, gross: 0, discount: 0, tax: 0, total: 0 }
        cur.orders += 1
        cur.covers += o.guestCount
        cur.gross += itemsValue(o, true)
        cur.discount += o.discountAmount
        cur.tax += o.taxAmount
        cur.total += o.totalAmount
        ordMap.set(key, cur)
      }
      // signed payments grouped by day × receiver (the drawer the cashier closed)
      const payMap = new Map<string, { methods: Record<string, number>; refunds: number }>()
      for (const p of payments) {
        if (p.status === 'unsettled') continue
        const key = `${ymd(p.createdAt)}|${p.receivedBy ?? 'Unassigned'}`
        const cur = payMap.get(key) ?? { methods: { cash: 0, card: 0, wallet_bank: 0, credit: 0, room_charge: 0 }, refunds: 0 }
        if (p.status === 'refunded') {
          cur.refunds = round2(cur.refunds + p.amount)
        } else {
          cur.methods[p.method] = round2((cur.methods[p.method] ?? 0) + p.amount)
        }
        payMap.set(key, cur)
      }
      // union of both key spaces — a receiver with payments but no settled
      // order rows still gets their drawer line
      const rows: ZReadingRow[] = Array.from(new Set([...ordMap.keys(), ...payMap.keys()])).map((k) => {
        const ord = ordMap.get(k)
        const pays = payMap.get(k) ?? { methods: { cash: 0, card: 0, wallet_bank: 0, credit: 0, room_charge: 0 }, refunds: 0 }
        const [date, server] = k.split('|')
        return {
          date,
          bsDate: toBs(new Date(`${date}T00:00:00`)),
          server: ord?.server ?? server,
          orders: ord?.orders ?? 0,
          covers: ord?.covers ?? 0,
          gross: round2(ord?.gross ?? 0),
          discount: round2(ord?.discount ?? 0),
          tax: round2(ord?.tax ?? 0),
          net: round2((ord?.total ?? 0) - (ord?.tax ?? 0)),
          total: round2(ord?.total ?? 0),
          cash: pays.methods.cash ?? 0,
          card: pays.methods.card ?? 0,
          wallet_bank: pays.methods.wallet_bank ?? 0,
          credit: pays.methods.credit ?? 0,
          room_charge: pays.methods.room_charge ?? 0,
          refunds: pays.refunds,
        }
      }).sort((a, b) => b.date.localeCompare(a.date) || a.server.localeCompare(b.server))
      return NextResponse.json(
        {
          type, meta, rows,
          totals: {
            shifts: rows.length,
            orders: rows.reduce((s, r) => s + r.orders, 0),
            covers: rows.reduce((s, r) => s + r.covers, 0),
            gross: round2(rows.reduce((s, r) => s + r.gross, 0)),
            discount: round2(rows.reduce((s, r) => s + r.discount, 0)),
            tax: round2(rows.reduce((s, r) => s + r.tax, 0)),
            net: round2(rows.reduce((s, r) => s + r.net, 0)),
            total: round2(rows.reduce((s, r) => s + r.total, 0)),
            cash: round2(rows.reduce((s, r) => s + r.cash, 0)),
            card: round2(rows.reduce((s, r) => s + r.card, 0)),
            wallet_bank: round2(rows.reduce((s, r) => s + r.wallet_bank, 0)),
            credit: round2(rows.reduce((s, r) => s + r.credit, 0)),
            room_charge: round2(rows.reduce((s, r) => s + r.room_charge, 0)),
            refunds: round2(rows.reduce((s, r) => s + r.refunds, 0)),
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── activity-log (audit trail — user, action, date & time) ──
    if (type === 'activity-log') {
      // PosActivity.orderId is a PLAIN STRING (no Prisma relation), so the
      // order/bill/outlet context is resolved with a second query over the
      // referenced ids — same pattern as orderIdsWithMethod. Outlet scoping
      // = the set of that outlet's order ids; terminal-wide rows (orderId
      // null — waiter/company/reservation admin actions) only appear with
      // the outlet filter off, keeping semantics predictable.
      let outletOrderIds: Set<string> | null = null
      if (outletId !== 'all') {
        const outletOrders = await db.posOrder.findMany({
          where: { propertyId, outletId },
          select: { id: true },
        })
        outletOrderIds = new Set(outletOrders.map((o) => o.id))
      }
      const inOutletScope = (orderId: string | null): boolean =>
        outletOrderIds == null ? true : orderId != null && outletOrderIds.has(orderId)

      const fetchActivities = (withDetailFilters: boolean) =>
        db.posActivity.findMany({
          where: {
            propertyId,
            createdAt: { gte: fromStart, lt: toEnd },
            ...(withDetailFilters && activityUserFilter !== 'all' ? { userName: activityUserFilter } : {}),
            ...(withDetailFilters && activityActionFilter !== 'all' ? { action: activityActionFilter } : {}),
          },
          orderBy: { createdAt: 'desc' },
        })
      // two reads: the FILTERED rows (the report) + the outlet+date scope
      // (rosters + byAction chips — never the user/action filters, so the
      // dropdown options never collapse while filtering)
      const [filteredRaw, scopeRaw] = await Promise.all([fetchActivities(true), fetchActivities(false)])
      const activities = filteredRaw.filter((a) => inOutletScope(a.orderId)).slice(0, 2000)
      const scoped = scopeRaw.filter((a) => inOutletScope(a.orderId))

      // order context (bill no / table / outlet) for every referenced order
      const orderIds = Array.from(new Set(
        scoped.map((a) => a.orderId).filter((id): id is string => !!id),
      ))
      const orderCtx = new Map<string, { billNo: string | null; tableNumber: number | null; orderType: string; outletName: string | null }>()
      if (orderIds.length > 0) {
        const ctxOrders = await db.posOrder.findMany({
          where: { id: { in: orderIds } },
          select: {
            id: true, billNo: true, tableNumber: true, orderType: true,
            outlet: { select: { name: true } },
          },
        })
        for (const o of ctxOrders) {
          orderCtx.set(o.id, {
            billNo: o.billNo, tableNumber: o.tableNumber, orderType: o.orderType,
            outletName: o.outlet?.name ?? null,
          })
        }
      }

      meta.users = Array.from(new Set(
        scoped.map((a) => a.userName).filter((u): u is string => !!u),
      )).sort((a, b) => a.localeCompare(b))
      meta.actions = Array.from(new Set(scoped.map((a) => a.action))).sort((a, b) => a.localeCompare(b))
      const rows: ActivityLogRow[] = activities.map((a) => {
        const ctx = a.orderId != null ? orderCtx.get(a.orderId) : undefined
        return {
          id: a.id,
          createdAt: a.createdAt.toISOString(),
          bsDate: toBs(a.createdAt, 'YYYY MMMM DD'),
          userName: a.userName,
          action: a.action,
          details: a.details,
          billNo: ctx?.billNo ? normBillNo(ctx.billNo) : null,
          tableNumber: ctx?.tableNumber ?? null,
          orderType: ctx?.orderType ?? null,
          outletName: ctx?.outletName ?? null,
        }
      })
      const byAction: Record<string, number> = {}
      for (const a of scoped) byAction[a.action] = (byAction[a.action] ?? 0) + 1
      const times = activities.map((a) => a.createdAt.getTime())
      return NextResponse.json(
        {
          type, meta, rows,
          totals: {
            total: rows.length,
            users: meta.users.length,
            firstAt: times.length > 0 ? new Date(Math.min(...times)).toISOString() : null,
            lastAt: times.length > 0 ? new Date(Math.max(...times)).toISOString() : null,
            byAction,
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── sales-register (Nepali VAT standard) ──
    const orders = (await fetchSettled()).sort((a, b) => settleTime(a) - settleTime(b))
    const rows: SalesRegisterRow[] = orders.map((o, i) => ({
      sn: i + 1,
      bsDate: toBs(o.settledAt ?? o.createdAt),
      billNo: normBillNo(o.billNo),
      outletName: o.outlet?.name ?? null,
      party: o.guestName ?? 'Walk-in',
      taxableAmount: round2(o.totalAmount - o.taxAmount),
      tax: o.taxAmount,
      total: o.totalAmount,
      method: o.paymentStatus,
    }))
    return NextResponse.json(
      {
        type, meta, rows,
        totals: {
          bills: rows.length,
          taxable: round2(rows.reduce((s, r) => s + r.taxableAmount, 0)),
          tax: round2(rows.reduce((s, r) => s + r.tax, 0)),
          total: round2(rows.reduce((s, r) => s + r.total, 0)),
        },
      },
      { headers: NO_STORE },
    )
  } catch (err) {
    console.error('[pos-reports:GET]', err)
    return bad('Could not generate report', 500)
  }
}
