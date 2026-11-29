/**
 * Enrich POS activity trail — writes a realistic PosActivity audit timeline for
 * every PosOrder created in the LAST 14 DAYS (the enrich-pos-history set) so
 * the new "Activity Log" report (who did what, and when) has history to show.
 *
 *   • only INSERTs PosActivity rows — orders, items and payments are untouched
 *   • scope guard: orders with createdAt >= now - 14 days, ALL statuses; live
 *     tickets (open | in_progress | ready | served) get the early lifecycle
 *     events only (order_opened + kot_issued + item events), never settlement
 *     events
 *   • every order gets order_opened (at createdAt) + one kot_issued row per KOT
 *     round (rounds = max(1, kotSeq), capped at 3, each 2–8 min after the
 *     previous); every voided item line gets item_cancelled, every comped line
 *     comp_applied (mid-life)
 *   • settled orders (closed | refunded) add discount_applied (when discounted),
 *     bill_printed, settled (+ bill_reprinted ×reprintCount) along the
 *     settlement chain; cancelled / voided / refunded orders add their terminal
 *     event exactly on cancelledAt / voidedAt / refundedAt
 *   • ~12% of orders get guest_updated; ~6% of dine-in table orders get
 *     table_transferred; +10 terminal-wide rows (orderId null): 3 waiters,
 *     3 companies, 2 reservations created + seated, spread across the 14 days
 *     at service-hour times
 *   • details strings match the live POS terminal's logActivity calls so
 *     seeded and live rows look identical
 *   • timeline sanity: every event >= order.createdAt; settlement / terminal
 *     events land exactly on their anchor (settledAt ?? createdAt+45,
 *     cancelledAt ?? +30, voidedAt ?? +25, refundedAt ?? settledAt ?? +60);
 *     mid-life events stay between createdAt and the order's first terminal
 *     event (or now, for live tickets) — dates are built from the order's own
 *     UTC Date fields, never shifted, never NaN
 *   • idempotent: prints "already enriched" and exits when > 50 PosActivity
 *     rows exist, unless run with --force (--force DUPLICATES the timeline —
 *     PosActivity has no unique key)
 *
 * Run: bun scripts/enrich-pos-activity.ts [--force]
 */
import { PrismaClient, Prisma } from '@prisma/client'
const db = new PrismaClient()

// ── helpers (same style as scripts/enrich-pos-history.ts) ──
const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)]
const rand = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min
const chance = (p: number) => Math.random() < p
const round2 = (n: number) => Math.round(n * 100) / 100
const plusMin = (d: Date, min: number) => new Date(d.getTime() + min * 60_000)
const shuffle = <T,>(arr: T[]): T[] => {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// ── pools (match the enrich-pos-history roster) ──
const SERVERS = ['Ramesh', 'Sunita', 'Pramila', 'Hari', 'Gita', 'Bikash']
const WAITER_NAMES = ['Dipesh', 'Sabina', 'Kiran']
const COMPANY_NAMES = ['Shangri-la Tours', 'Nepal Trekking Assoc', 'Himalayan Ventures']
const RES_GUESTS = [
  'Anish Gurung', 'Sara Thompson', 'Bikash Shrestha', 'Emma Wilson', 'Rajesh Hamal',
  'Priya Sharma', 'Karma Sherpa', 'Lisa Anderson', 'David Miller', 'Nisha Rai',
]
const LUNCH_START = 11 * 60 + 30 // 11:30 Nepal wall-clock (stored as-is, like the orders)
const LUNCH_END = 14 * 60 // 14:00
const DINNER_START = 18 * 60 + 30 // 18:30
const DINNER_END = 21 * 60 + 30 // 21:30

// ── types ──
type EnrichedOrder = Prisma.PosOrderGetPayload<{
  include: { outlet: true; items: { include: { menuItem: true } }; payments: true }
}>
interface ActivityRow {
  orderId: string | null
  action: string
  details: string | null
  userName: string | null
  createdAt: Date
  propertyId: string
}

// plausible split of the order's item lines across its KOT rounds — round 1
// carries the bulk, later rounds are small top-ups (each round still >= 1)
function splitKotLines(totalLines: number, rounds: number): number[] {
  const alloc = Array.from({ length: rounds }, () => 1)
  let extra = Math.max(0, totalLines - rounds)
  while (extra > 0) {
    alloc[extra >= 2 && chance(0.75) ? 0 : rand(0, rounds - 1)] += 1
    extra -= 1
  }
  return alloc
}

// one order → its full activity timeline (chronological by construction)
function buildOrderRows(order: EnrichedOrder, now: Date): ActivityRow[] {
  const rows: ActivityRow[] = []
  const created = order.createdAt
  const server = order.serverName
  const outletName = order.outlet?.name ?? 'POS'
  const add = (action: string, details: string | null, userName: string | null, at: Date) => {
    rows.push({ orderId: order.id, action, details, userName, createdAt: at, propertyId: order.propertyId })
  }
  // timeline sanity: never before the order existed
  const ge = (d: Date) => (d.getTime() < created.getTime() ? created : d)

  const isSettled = order.status === 'closed' || order.status === 'refunded'
  const isLive = order.status === 'open' || order.status === 'in_progress' || order.status === 'ready' || order.status === 'served'

  // ── terminal anchors (documented fallbacks, always >= createdAt) ──
  const settleAt = isSettled ? ge(order.settledAt ?? plusMin(created, 45)) : null
  const cancelAt = order.status === 'cancelled' ? ge(order.cancelledAt ?? plusMin(created, 30)) : null
  const voidAt = order.status === 'voided' ? ge(order.voidedAt ?? plusMin(created, 25)) : null
  const refundAt = order.status === 'refunded'
    ? ge(new Date(Math.max((order.refundedAt ?? settleAt ?? plusMin(created, 60)).getTime(), settleAt?.getTime() ?? 0)))
    : null

  // mid-life events stay between createdAt and the FIRST terminal event
  // (or now, for live tickets that have not reached a terminal state yet)
  const anchors = [settleAt, cancelAt, voidAt].filter((d): d is Date => d !== null)
  const endAtRaw = isLive || anchors.length === 0 ? now : anchors.reduce((m, d) => (d.getTime() < m.getTime() ? d : m), now)
  const endAt = endAtRaw.getTime() < created.getTime() ? created : endAtRaw
  const midAt = (loMin: number, hiMin: number): Date => {
    const lo = Math.min(created.getTime() + loMin * 60_000, endAt.getTime())
    const hi = Math.min(created.getTime() + hiMin * 60_000, endAt.getTime())
    return new Date(rand(lo, hi))
  }

  // 1 · order_opened — at createdAt
  add(
    'order_opened',
    `${outletName}${order.tableNumber != null ? ` · T${order.tableNumber}` : ''}${order.guestName ? ` · ${order.guestName}` : ''}`,
    server,
    created,
  )

  // 2 · kot_issued — one row per KOT round (max(1, kotSeq), capped at 3),
  //     each 2–8 min after the previous, always before the terminal event
  const rounds = Math.min(3, Math.max(1, order.kotSeq))
  const linesPerRound = splitKotLines(Math.max(1, order.items.length), rounds)
  const kotCap = Math.max(created.getTime(), endAt.getTime() - 60_000)
  let kotMs = created.getTime()
  for (let r = 0; r < rounds; r++) {
    kotMs = Math.min(kotCap, kotMs + rand(2, 8) * 60_000)
    const n = linesPerRound[r] ?? 1
    add(
      'kot_issued',
      `KOT #${r + 1} · ${n} item${n === 1 ? '' : 's'}${server ? ` · Waiter: ${server}` : ''}`,
      server,
      new Date(kotMs),
    )
  }

  // 3 · item events — every voided line and every comped line (mid-life)
  for (const item of order.items) {
    if (item.status === 'voided') {
      const reason = item.voidReason ?? order.voidReason ?? order.cancelReason ?? 'Item removed from ticket'
      add('item_cancelled', `${item.menuItem.name} ×${item.quantity} — ${reason}`, chance(0.3) ? (server ?? 'Manager') : 'Manager', midAt(5, 25))
    }
    if (item.isComplimentary) {
      const reason = item.compReason ?? order.compReason ?? 'Complimentary'
      add('comp_applied', `Comped by ${order.compBy ?? 'Manager'} — ${reason}`, order.compBy ?? 'Manager', midAt(5, 25))
    }
  }

  // 4 · guest_updated (~12%) · table_transferred (~6% of dine-in tables) — mid-life
  if (chance(0.12)) {
    add('guest_updated', 'Updated guestName, guestPhone', server, midAt(3, 30))
  }
  if (order.orderType === 'dine_in' && order.tableNumber != null && chance(0.06)) {
    let other = rand(1, 20)
    if (other === order.tableNumber) other = other === 20 ? 19 : other + 1
    add('table_transferred', `Table T${order.tableNumber} → T${other}`, server, midAt(5, 30))
  }

  // 5 · settlement chain — closed | refunded only
  if (isSettled && settleAt != null) {
    const billNo = order.billNo ?? '—'
    const billAt = ge(new Date(settleAt.getTime() - rand(1, 4) * 60_000))
    if (order.discountAmount > 0) {
      add('discount_applied', `Discount Rs ${round2(order.discountAmount)} applied`, 'Manager', ge(new Date(billAt.getTime() - rand(2, 6) * 60_000)))
    }
    add('bill_printed', `Bill ${billNo} printed`, server, billAt)
    const methods = [...new Set(order.payments.filter(p => p.status === 'completed').map(p => p.method))]
    add(
      'settled',
      `Settled ${methods.length > 0 ? methods.join(' + ') : 'unpaid marker'} — Rs ${round2(order.totalAmount)}`,
      order.settledBy ?? server,
      settleAt,
    )
    let reprintMs = settleAt.getTime()
    for (let i = 1; i <= order.reprintCount; i++) {
      reprintMs = Math.min(now.getTime(), reprintMs + rand(1, 10) * 60_000)
      add('bill_reprinted', `Bill ${billNo} reprinted (×${i})`, server, new Date(Math.max(reprintMs, settleAt.getTime())))
    }
  }

  // 6 · terminal events — cancelled / voided / refunded land exactly on their anchor
  if (order.status === 'cancelled' && cancelAt != null) {
    add('order_cancelled', order.cancelReason ?? 'Order cancelled', 'Manager', cancelAt)
  }
  if (order.status === 'voided' && voidAt != null) {
    add('order_voided', order.voidReason ?? 'Order voided', 'Manager', voidAt)
  }
  if (order.status === 'refunded' && refundAt != null) {
    add('order_refunded', order.refundReason ?? 'Refund issued', 'Manager', refundAt)
  }

  return rows
}

// terminal-wide rows (orderId null) — roster / company / reservation actions
// spread across the 14 days at lunch / dinner service times
function buildTerminalRows(propertyId: string, now: Date): ActivityRow[] {
  const rows: ActivityRow[] = []
  const add = (action: string, details: string, userName: string, at: Date) => {
    rows.push({ orderId: null, action, details, userName, createdAt: at, propertyId })
  }
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const dayPool = shuffle([...Array(14).keys()]) // 0 = today … 13 days back
  const nextDay = () => dayPool.pop() ?? rand(0, 13)
  const serviceAt = (daysAgo: number): Date => {
    const minute = chance(0.5) ? rand(LUNCH_START, LUNCH_END) : rand(DINNER_START, DINNER_END)
    let t = plusMin(new Date(todayStart.getTime() - daysAgo * 86_400_000), minute)
    if (t.getTime() > now.getTime()) t = new Date(t.getTime() - 86_400_000) // today's slot not reached yet → same slot yesterday
    return t
  }

  for (const name of WAITER_NAMES) {
    add('waiter_added', `${name} added to the terminal roster`, 'Admin', serviceAt(nextDay()))
  }
  for (const name of COMPANY_NAMES) {
    add('company_created', `Company "${name}" created`, 'Admin', serviceAt(nextDay()))
  }
  for (const guest of shuffle(RES_GUESTS).slice(0, 2)) {
    // reservations stay on an earlier day so "seated" (+20–60 min) is safely in the past
    const at = serviceAt(Math.max(1, nextDay()))
    add('reservation_created', `Reservation for ${guest} · ${rand(2, 8)} pax`, chance(0.5) ? 'Admin' : pick(SERVERS), at)
    add('reservation_seated', `${guest} → seated`, chance(0.5) ? 'Admin' : pick(SERVERS), plusMin(at, rand(20, 60)))
  }
  return rows
}

async function main() {
  const force = process.argv.includes('--force')

  // ── idempotency guard ──
  const existing = await db.posActivity.count()
  if (existing > 50 && !force) {
    console.log(`already enriched — ${existing} activity rows exist (use --force to re-seed)`)
    return
  }

  // ── scope: only orders created in the last 14 days (the enriched set) ──
  const since = new Date(Date.now() - 14 * 86_400_000)
  const [orders, totalOrders] = await Promise.all([
    db.posOrder.findMany({
      where: { createdAt: { gte: since } },
      include: { outlet: true, items: { include: { menuItem: true } }, payments: true },
      orderBy: { createdAt: 'asc' },
    }),
    db.posOrder.count(),
  ])
  if (orders.length === 0) {
    console.log('no orders created in the last 14 days — run scripts/enrich-pos-history.ts first')
    return
  }
  const property = (await db.property.findFirst({ where: { active: true } })) ?? (await db.property.findFirst())
  const propertyId = property?.id ?? orders[0].propertyId
  const now = new Date()

  // ── build the timeline ──
  const rows: ActivityRow[] = []
  const rowsPerOrder = new Map<string, number>()
  for (const order of orders) {
    const built = buildOrderRows(order, now)
    rowsPerOrder.set(order.id, built.length)
    rows.push(...built)
  }
  rows.push(...buildTerminalRows(propertyId, now))
  rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())

  // ── insert in chunks of 200 (id default cuid, createdAt = the timeline timestamp) ──
  const CHUNK = 200
  let inserted = 0
  let batches = 0
  for (let i = 0; i < rows.length; i += CHUNK) {
    const res = await db.posActivity.createMany({ data: rows.slice(i, i + CHUNK) })
    inserted += res.count
    batches++
  }

  // ── verification summary ──
  const byAction: Record<string, number> = {}
  const ordersByStatus: Record<string, number> = {}
  const rowsByStatus: Record<string, number> = {}
  const statusOf = new Map(orders.map(o => [o.id, o.status] as const))
  for (const o of orders) ordersByStatus[o.status] = (ordersByStatus[o.status] ?? 0) + 1
  for (const r of rows) {
    byAction[r.action] = (byAction[r.action] ?? 0) + 1
    const st = r.orderId != null ? statusOf.get(r.orderId) : undefined
    if (st != null) rowsByStatus[st] = (rowsByStatus[st] ?? 0) + 1
  }
  const counts = orders.map(o => rowsPerOrder.get(o.id) ?? 0)
  const orderRows = counts.reduce((s, n) => s + n, 0)
  const avgAll = round2(orderRows / orders.length)
  const perStatus = Object.keys(ordersByStatus)
    .map(k => {
      const n = ordersByStatus[k] ?? 0
      const m = rowsByStatus[k] ?? 0
      return `${k} ${n > 0 ? round2(m / n) : 0}`
    })
    .join(' | ')

  console.log('── POS activity enrichment complete ──')
  console.log(`scope: ${orders.length} of ${totalOrders} orders (created in the last 14 days; ${totalOrders - orders.length} older orders skipped)`)
  console.log(`  orders by status : ${Object.entries(ordersByStatus).map(([k, v]) => `${k} ${v}`).join(' | ')}`)
  console.log(`  rows per order   : ${perStatus} (all: min ${Math.min(...counts)} · avg ${avgAll} · max ${Math.max(...counts)})`)
  console.log(`  by action (desc) : ${Object.entries(byAction).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' | ')}`)
  console.log(`  terminal-wide    : ${rows.length - orderRows} rows (orderId null) · ${inserted} rows inserted in ${batches} batches (chunk ${CHUNK})`)
  console.log(`Done — ${inserted} activity rows across ${orders.length} orders`)
}

main().catch(e => { console.error('ENRICH FAILED:', e); process.exit(1) }).finally(() => db.$disconnect())
