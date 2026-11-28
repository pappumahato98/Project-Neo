/**
 * Enrich POS history — ADDS ~150 realistic multi-day orders + payments so the
 * detailed POS reports (bill-wise, settlement, day-book, staff-sales,
 * complementary, discounted, cancel, void, sales-register) have history to show.
 *
 *   • only INSERTs — existing rows are never updated or deleted
 *   • spread over the LAST 14 DAYS (8–16 orders/day) with lunch (11:30–14:00)
 *     and dinner (18:30–21:30) clustering, Nepal wall-clock stored as-is
 *     (the dev server runs UTC, prisma persists Date objects as UTC)
 *   • statuses: ~85% closed, ~5% voided, ~4% cancelled, ~3% refunded,
 *     plus a few live open/served orders today (no payments)
 *   • every closed order gets PosPayment rows (single ~85% / split ~15%);
 *     refunded orders keep the completed payment AND get an extra
 *     positive-amount status='refunded' row — the settlement report negates
 *     those rows itself (signed = status==='refunded' ? -amount : amount)
 *   • bill numbers use INV-<yyyymmdd>-<seq> so they never collide with the
 *     existing INV-00xx demo bills
 *   • idempotent: prints "already enriched" and exits when > 50 PosPayment
 *     rows exist, unless run with --force
 *
 * Run: bun scripts/enrich-pos-history.ts [--force]
 */
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()

// ── helpers (same style as scripts/restore-pos-seed.ts) ──
const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)]
const rand = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min
const chance = (p: number) => Math.random() < p
const round2 = (n: number) => Math.round(n * 100) / 100
const pad = (n: number, len = 2) => String(n).padStart(len, '0')
const plusMin = (d: Date, min: number) => new Date(d.getTime() + min * 60_000)
const plusDays = (d: Date, days: number) => new Date(d.getTime() + days * 86_400_000)
const minutesOfDay = (d: Date) => d.getUTCHours() * 60 + d.getUTCMinutes()
const shuffle = <T,>(arr: T[]): T[] => {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}
const weighted = <T,>(entries: [T, number][]): T => {
  const total = entries.reduce((s, [, w]) => s + w, 0)
  let r = Math.random() * total
  for (const [v, w] of entries) {
    r -= w
    if (r <= 0) return v
  }
  return entries[entries.length - 1][0]
}
const randCode = (len: number) =>
  Array.from({ length: len }, () => pick('ABCDEFGHJKLMNPQRSTUVWXYZ23456789'.split(''))).join('')

// ── pools ──
// Ramesh/Sunita/Pramila dominate (they already serve the existing 20 orders)
const SERVERS: [string, number][] = [
  ['Ramesh', 24], ['Sunita', 22], ['Pramila', 18], ['Hari', 14], ['Gita', 12], ['Bikash', 10],
]
const GUEST_NAMES = [
  'Anish Gurung', 'Sara Thompson', 'Bikash Shrestha', 'Emma Wilson', 'Rajesh Hamal',
  'Priya Sharma', 'David Miller', 'Nisha Rai', 'Karma Sherpa', 'Lisa Anderson',
  'Deepak Thapa', 'Megan Brown', 'Sujan Magar', 'James Carter', 'Anita Karki',
  'Chen Wei', 'Sophie Martin', 'Nabin Adhikari',
]
const CREDIT_CUSTOMERS = [
  'Himalayan Trails Pvt Ltd', 'Everest Expeditions', 'Kathmandu Ventures',
  'Annapurna Travel & Tours', 'Lumbini Builders', 'Yeti Airlines Crew', 'Thamel Trekking Co.',
]
const ORDER_NOTES = [
  'Extra spicy', 'No onions please', 'Birthday celebration', 'Window seat preferred',
  'Allergic to nuts', 'In a hurry', 'Cutlery for 4', 'Pack extra sauce',
]
const VOID_REASONS = ['Wrong entry', 'Customer left', 'Duplicate order']
const CANCEL_REASONS = ['Guest cancelled', 'Kitchen delay']
const REFUND_REASONS = ['Wrong charge', 'Service complaint']
const COMP_REASONS = ['Hotel VIP', 'Guest birthday', 'Management apology']
const CARD_TYPES = ['Visa', 'Visa', 'Mastercard', 'Mastercard', 'AMEX']
const WALLET_PROVIDERS = ['eSewa', 'eSewa', 'Khalti', 'IME Pay']
const ITEM_COUNTS = [1, 2, 2, 3, 3, 3, 4, 4, 5, 6] // 1–6 distinct items, mid-heavy
const QTY_POOL = [1, 1, 1, 2, 2, 3, 4] // qty 1–4, small quantities dominate
const DINE_GUEST_COUNTS = [1, 2, 2, 2, 3, 3, 4, 4, 5, 6]

const LUNCH_START = 11 * 60 + 30 // 11:30 Nepal
const LUNCH_END = 14 * 60 // 14:00
const DINNER_START = 18 * 60 + 30 // 18:30
const DINNER_END = 21 * 60 + 30 // 21:30

// ── types ──
interface MenuItemRow { id: string; name: string; price: number; taxRate: number }
interface EligibleOutlet {
  outlet: { id: string; name: string; type: string }
  items: MenuItemRow[]
  tableNumbers: number[]
}
interface PlannedItem {
  menuItemId: string
  taxRate: number
  unitPrice: number
  qty: number
  status: string
  voidReason: string | null
  isComplimentary: boolean
  compReason: string | null
  cancelKotNo: number | null
}
interface PlannedPayment {
  method: string
  amount: number
  tenderedAmount: number | null
  changeAmount: number | null
  cardType: string | null
  cardLast4: string | null
  authCode: string | null
  provider: string | null
  referenceNo: string | null
  customerName: string | null
  customerPhone: string | null
  dueDate: Date | null
  status: string
  receivedBy: string
  notes: string | null
  createdAt: Date
}
interface Spec {
  dayIdx: number
  status: string // open | served | closed | voided | cancelled | refunded
  reservedOutlet: EligibleOutlet | null
  outlet: EligibleOutlet
  orderType: string // dine_in | take_away | room_service | appointment
  serverName: string
  guestCount: number
  tableNumber: number | null
  guestName: string | null
  guestPhone: string | null
  notes: string | null
  items: PlannedItem[]
  isComp: boolean
  compReason: string | null
  hasVoidedItem: boolean
  discountKind: 'none' | 'pct5' | 'pct10' | 'flat'
  discountFlat: number
  discountAmount: number
  serviceChargePct: number
  serviceCharge: number
  taxRate: number
  taxAmount: number
  totalAmount: number
  paymentStatus: string
  billNo: string | null
  createdAt: Date
  settledAt: Date | null
  settledBy: string | null
  kotSeq: number
  kotPrintedAt: Date | null
  billPrintedAt: Date | null
  voidedAt: Date | null
  voidReason: string | null
  cancelledAt: Date | null
  cancelReason: string | null
  cancelKotNo: number | null
  refundedAt: Date | null
  refundReason: string | null
  payments: PlannedPayment[]
}

// outlet buckets by type (spa → appointments, anything else → room-service kitchen)
const bucketOf = (type: string): 'restaurant' | 'bar' | 'spa' | 'other' =>
  type === 'restaurant' ? 'restaurant' : type === 'bar' ? 'bar' : type === 'spa' ? 'spa' : 'other'

function pickOutletByType(eligible: EligibleOutlet[], orderType: string): EligibleOutlet {
  const bucket = (b: string) => eligible.filter(e => bucketOf(e.outlet.type) === b)
  const from = (entries: [string, number][]): EligibleOutlet[] => {
    const name = weighted(entries)
    const list = bucket(name)
    return list.length > 0 ? list : eligible
  }
  const pool =
    orderType === 'dine_in' ? from([['restaurant', 65], ['bar', 35]])
    : orderType === 'take_away' ? from([['restaurant', 70], ['other', 15], ['bar', 15]])
    : orderType === 'room_service' ? from([['other', 75], ['bar', 15], ['spa', 10]])
    : from([['spa', 90], ['other', 10]]) // appointment
  return pick(pool)
}

function pickTypeForOutlet(outlet: EligibleOutlet): string {
  switch (bucketOf(outlet.outlet.type)) {
    case 'restaurant': return weighted([['dine_in', 80], ['take_away', 20]])
    case 'bar': return weighted([['dine_in', 75], ['room_service', 15], ['take_away', 10]])
    case 'spa': return weighted([['appointment', 85], ['room_service', 15]])
    default: return weighted([['room_service', 85], ['take_away', 15]])
  }
}

function pickItems(outlet: EligibleOutlet, count: number): PlannedItem[] {
  const chosen = shuffle(outlet.items).slice(0, Math.min(count, outlet.items.length))
  return chosen.map(m => ({
    menuItemId: m.id,
    taxRate: m.taxRate,
    unitPrice: m.price,
    qty: pick(QTY_POOL),
    status: 'served',
    voidReason: null,
    isComplimentary: false,
    compReason: null,
    cancelKotNo: null,
  }))
}

function cashPayment(amount: number, at: Date, receivedBy: string): PlannedPayment {
  const tendered = Math.ceil(amount / 100) * 100 // rounded up to nearest Rs 100
  return {
    method: 'cash', amount: round2(amount),
    tenderedAmount: round2(tendered), changeAmount: round2(tendered - amount),
    cardType: null, cardLast4: null, authCode: null,
    provider: null, referenceNo: null,
    customerName: null, customerPhone: null, dueDate: null,
    status: 'completed', receivedBy, notes: null, createdAt: at,
  }
}

function cardPayment(amount: number, at: Date, receivedBy: string): PlannedPayment {
  return {
    method: 'card', amount: round2(amount),
    tenderedAmount: null, changeAmount: null,
    cardType: pick(CARD_TYPES), cardLast4: pad(rand(0, 9999), 4), authCode: randCode(6),
    provider: null, referenceNo: null,
    customerName: null, customerPhone: null, dueDate: null,
    status: 'completed', receivedBy, notes: null, createdAt: at,
  }
}

function walletPayment(amount: number, at: Date, receivedBy: string): PlannedPayment {
  const provider = pick(WALLET_PROVIDERS)
  return {
    method: 'wallet_bank', amount: round2(amount),
    tenderedAmount: null, changeAmount: null,
    cardType: null, cardLast4: null, authCode: null,
    provider, referenceNo: `${provider.slice(0, 3).toUpperCase()}-${pad(rand(0, 99999999), 8)}`,
    customerName: null, customerPhone: null, dueDate: null,
    status: 'completed', receivedBy, notes: null, createdAt: at,
  }
}

function creditPayment(amount: number, at: Date, receivedBy: string): PlannedPayment {
  const name = chance(0.7) ? pick(CREDIT_CUSTOMERS) : pick(GUEST_NAMES) // city ledger mostly corporate
  return {
    method: 'credit', amount: round2(amount),
    tenderedAmount: null, changeAmount: null,
    cardType: null, cardLast4: null, authCode: null,
    provider: null, referenceNo: null,
    customerName: name, customerPhone: chance(0.5) ? `+977-98${pad(rand(0, 99999999), 8)}` : null,
    dueDate: plusDays(at, 7), // +7 days
    status: 'completed', receivedBy, notes: null, createdAt: at,
  }
}

function roomChargePayment(amount: number, at: Date, receivedBy: string): PlannedPayment {
  // reservationId / folioId are optional plain strings on PosPayment — left null
  return {
    method: 'room_charge', amount: round2(amount),
    tenderedAmount: null, changeAmount: null,
    cardType: null, cardLast4: null, authCode: null,
    provider: null, referenceNo: null,
    customerName: `Room ${rand(101, 320)} — ${pick(GUEST_NAMES)}`,
    customerPhone: null, dueDate: null,
    status: 'completed', receivedBy, notes: null, createdAt: at,
  }
}

const singlePayment = (method: string, amount: number, at: Date, by: string): PlannedPayment =>
  method === 'cash' ? cashPayment(amount, at, by)
  : method === 'card' ? cardPayment(amount, at, by)
  : method === 'wallet_bank' ? walletPayment(amount, at, by)
  : method === 'credit' ? creditPayment(amount, at, by)
  : roomChargePayment(amount, at, by)

const paymentStatusFor = (payments: PlannedPayment[]): string =>
  payments.length > 1 ? 'paid_split'
  : payments[0].method === 'cash' ? 'paid_cash'
  : payments[0].method === 'card' ? 'paid_card'
  : payments[0].method === 'wallet_bank' ? 'paid_wallet'
  : payments[0].method === 'credit' ? 'paid_credit'
  : 'room_charge'

async function main() {
  const force = process.argv.includes('--force')

  // ── idempotency guard ──
  const existingPayments = await db.posPayment.count()
  if (existingPayments > 50 && !force) {
    console.log(`already enriched — ${existingPayments} PosPayment rows exist (re-run with --force to add more)`)
    return
  }

  // ── runtime data (never assume ids) ──
  const property = (await db.property.findFirst({ where: { active: true } })) ?? (await db.property.findFirst())
  if (!property) throw new Error('no property found')
  const [outlets, menuItems, tables] = await Promise.all([
    db.outlet.findMany({ where: { propertyId: property.id } }),
    db.menuItem.findMany({ where: { propertyId: property.id } }),
    db.posTable.findMany({ where: { propertyId: property.id } }),
  ])
  const eligible: EligibleOutlet[] = outlets
    .map(o => ({
      outlet: { id: o.id, name: o.name, type: o.type },
      items: menuItems.filter(m => m.outletId === o.id).map(m => ({ id: m.id, name: m.name, price: m.price, taxRate: m.taxRate })),
      tableNumbers: tables.filter(t => t.outletId === o.id).map(t => t.number),
    }))
    .filter(e => e.items.length > 0) // outlets without menu items are skipped
  if (eligible.length === 0) throw new Error('no outlet has menu items — nothing to enrich with')

  // ── calendar: last 14 days ending today (server runs UTC; Nepal wall-clock
  //    is stored as-is in UTC so report day-grouping matches the Nepali date) ──
  const now = new Date()
  const nowMin = minutesOfDay(now)
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const days: Date[] = []
  for (let i = 13; i >= 0; i--) days.push(new Date(todayStart.getTime() - i * 86_400_000))
  const todayIdx = days.length - 1
  const ymdOf = (d: Date) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`

  // ── per-day order counts → ~150 total, 8–16 per day ──
  const raw = days.map(() => rand(8, 16))
  const rawTotal = raw.reduce((s, n) => s + n, 0)
  const perDay = raw.map(n => Math.min(16, Math.max(8, Math.round((150 * n) / rawTotal))))
  for (let i = 0; i < 500; i++) {
    const total = perDay.reduce((s, n) => s + n, 0)
    if (total < 148) {
      const d = rand(0, days.length - 1)
      if (perDay[d] < 16) perDay[d]++
    } else if (total > 154) {
      const d = rand(0, days.length - 1)
      if (perDay[d] > 8) perDay[d]--
    } else break
  }
  // today must fit the live (open/served) orders plus a few settled ones
  const openToday = rand(3, 4)
  perDay[todayIdx] = Math.min(16, Math.max(perDay[todayIdx], openToday + 4))
  const totalOrders = perDay.reduce((s, n) => s + n, 0)

  // ── status mix (~85% closed, ~5% voided, ~4% cancelled, ~3% refunded + live) ──
  const refundedCount = Math.max(3, Math.round(totalOrders * 0.03))
  const voidedCount = Math.max(4, Math.round(totalOrders * 0.05))
  const cancelledCount = Math.max(3, Math.round(totalOrders * 0.04))

  // settled-pool slots (today's quota already includes the live orders)
  const settledSlots: { dayIdx: number; status: string }[] = []
  days.forEach((_, d) => {
    const count = d === todayIdx ? perDay[d] - openToday : perDay[d]
    for (let i = 0; i < count; i++) settledSlots.push({ dayIdx: d, status: 'closed' })
  })
  const tbd = shuffle(settledSlots)
  let k = 0
  for (let i = 0; i < voidedCount; i++) tbd[k++].status = 'voided'
  for (let i = 0; i < cancelledCount; i++) tbd[k++].status = 'cancelled'
  for (let i = 0; i < refundedCount; i++) tbd[k++].status = 'refunded'
  // the rest stay 'closed'
  const liveSlots: { dayIdx: number; status: string }[] = []
  for (let i = 0; i < openToday; i++) {
    liveSlots.push({ dayIdx: todayIdx, status: i < Math.ceil(openToday / 2) ? 'open' : 'served' })
  }

  // ── outlet coverage: guarantee every eligible outlet gets at least one order ──
  const closedSlots = settledSlots.filter(s => s.status === 'closed')
  const reserved = new Map<{ dayIdx: number; status: string }, EligibleOutlet>()
  for (const e of eligible) {
    const slot = closedSlots.find(s => !reserved.has(s))
    if (slot) reserved.set(slot, e)
  }

  // ── build specs ──
  const allSlots = [...settledSlots, ...liveSlots]
  const specs: Spec[] = allSlots.map(slot => {
    const reservedOutlet = reserved.get(slot) ?? null
    // order type first (60/20/15/5 mix), then an outlet that serves that type —
    // reserved outlets instead derive a fitting type from their bucket
    const orderType = reservedOutlet
      ? pickTypeForOutlet(reservedOutlet)
      : weighted([['dine_in', 60], ['take_away', 20], ['room_service', 15], ['appointment', 5]])
    const outlet = reservedOutlet ?? pickOutletByType(eligible, orderType)
    const isLive = slot.status === 'open' || slot.status === 'served'
    const guestName =
      orderType === 'dine_in'
        ? chance(0.4) ? pick(GUEST_NAMES) : null // ~40% named, rest walk-ins
        : pick(GUEST_NAMES) // take_away / room_service / appointment always named
    const spec: Spec = {
      dayIdx: slot.dayIdx,
      status: slot.status,
      reservedOutlet,
      outlet,
      orderType,
      serverName: weighted(SERVERS),
      guestCount: orderType === 'dine_in' ? pick(DINE_GUEST_COUNTS) : orderType === 'room_service' ? rand(1, 3) : 1,
      tableNumber: orderType === 'dine_in' && outlet.tableNumbers.length > 0 ? pick(outlet.tableNumbers) : null,
      guestName,
      guestPhone: guestName && chance(0.5) ? `+977-98${pad(rand(0, 99999999), 8)}` : null,
      notes: chance(0.2) ? pick(ORDER_NOTES) : null,
      items: pickItems(outlet, pick(ITEM_COUNTS)),
      isComp: false,
      compReason: null,
      hasVoidedItem: false,
      discountKind: 'none',
      discountFlat: 0,
      discountAmount: 0,
      serviceChargePct: 0,
      serviceCharge: 0,
      taxRate: 0.13,
      taxAmount: 0,
      totalAmount: 0,
      paymentStatus: 'unpaid',
      billNo: null,
      createdAt: now,
      settledAt: null,
      settledBy: null,
      kotSeq: isLive ? rand(1, 2) : 1,
      kotPrintedAt: null,
      billPrintedAt: null,
      voidedAt: null,
      voidReason: slot.status === 'voided' ? pick(VOID_REASONS) : null,
      cancelledAt: null,
      cancelReason: slot.status === 'cancelled' ? pick(CANCEL_REASONS) : null,
      cancelKotNo: null,
      refundedAt: null,
      refundReason: slot.status === 'refunded' ? pick(REFUND_REASONS) : null,
      payments: [],
    }
    // item statuses by order status (mirrors the terminal's flows)
    if (spec.status === 'voided') {
      for (const it of spec.items) it.status = 'voided'
    } else if (spec.status === 'cancelled') {
      spec.cancelKotNo = 1
      for (const it of spec.items) { it.status = 'voided'; it.cancelKotNo = 1 }
    } else if (spec.status === 'open') {
      for (const it of spec.items) it.status = pick(['pending', 'pending', 'preparing', 'ready'])
    } // 'served' and settled orders keep item status 'served'
    return spec
  })

  // ── sprinkle: 3 complimentary bills + 2 closed bills with one voided item ──
  const closedSpecs = specs.filter(s => s.status === 'closed')
  for (const s of shuffle(closedSpecs).slice(0, 3)) {
    s.isComp = true
    s.compReason = pick(COMP_REASONS)
    for (const it of s.items) { it.isComplimentary = true; it.compReason = s.compReason }
  }
  for (const s of shuffle(closedSpecs.filter(s => !s.isComp && s.items.length >= 2)).slice(0, 2)) {
    s.hasVoidedItem = true
    s.kotSeq = 2
    const victim = pick(s.items)
    victim.status = 'voided'
    victim.voidReason = 'Kitchen mistake'
    victim.cancelKotNo = 2
  }

  // ── discounts (~15% of orders) + service charge (~25% of dine-in) ──
  const discountEligible = specs.filter(s => (s.status === 'closed' || s.status === 'refunded') && !s.isComp)
  const discountChance = 0.15 * totalOrders / Math.max(1, discountEligible.length)
  for (const s of discountEligible) {
    if (chance(discountChance)) {
      s.discountKind = weighted<'pct5' | 'pct10' | 'flat'>([['pct5', 50], ['pct10', 30], ['flat', 20]])
      if (s.discountKind === 'flat') s.discountFlat = pick([50, 75, 100, 150, 200])
    }
    if (s.orderType === 'dine_in' && chance(0.25)) s.serviceChargePct = 0.10 // 10% after discount
  }

  // ── money ──
  for (const s of specs) {
    // settled orders recompute from non-voided items (mirrors recomputeOrder);
    // voided/cancelled orders keep the pre-void snapshot of ALL sent items
    const active =
      s.status === 'voided' || s.status === 'cancelled'
        ? s.items
        : s.items.filter(i => i.status !== 'voided')
    const subtotal = round2(active.reduce((sum, i) => sum + i.unitPrice * i.qty, 0))
    s.taxRate = active[0]?.taxRate ?? s.items[0]?.taxRate ?? 0.13
    if (s.isComp) {
      // fully comped bill — zero revenue, no discount line (the complementary
      // report values it from the items), no payment rows
      s.discountAmount = 0
      s.serviceCharge = 0
      s.taxAmount = 0
      s.totalAmount = 0
    } else if (s.status === 'closed' || s.status === 'refunded') {
      s.discountAmount =
        s.discountKind === 'pct5' ? round2(subtotal * 0.05)
        : s.discountKind === 'pct10' ? round2(subtotal * 0.10)
        : s.discountKind === 'flat' ? round2(Math.min(s.discountFlat, subtotal))
        : 0
      const base = round2(subtotal - s.discountAmount)
      s.serviceCharge = s.serviceChargePct > 0 ? round2(base * s.serviceChargePct) : 0
      s.taxAmount = round2(s.taxRate * round2(base + s.serviceCharge))
      s.totalAmount = round2(base + s.serviceCharge + s.taxAmount)
    } else {
      // live / voided / cancelled — running snapshot of the unsettled bill
      s.taxAmount = round2(s.taxRate * subtotal)
      s.totalAmount = round2(subtotal + s.taxAmount)
    }
  }

  // ── timestamps (lunch / dinner windows, Nepal wall-clock) ──
  for (const s of specs) {
    const dayStart = days[s.dayIdx]
    const isToday = s.dayIdx === todayIdx
    const isLive = s.status === 'open' || s.status === 'served'
    let winStart = chance(0.5) ? LUNCH_START : DINNER_START
    let winEnd = winStart === LUNCH_START ? LUNCH_END : DINNER_END
    if (isToday) {
      winStart = LUNCH_START // dinner has not happened yet today
      winEnd = Math.max(LUNCH_START + 45, Math.min(LUNCH_END, nowMin - 10))
    }
    let createMin: number
    if (isLive) {
      createMin = Math.max(winStart, nowMin - rand(15, 75)) // recently opened tables
    } else {
      createMin = winStart + rand(0, Math.max(0, Math.min(45, winEnd - winStart - 60)))
    }
    s.createdAt = plusMin(dayStart, createMin)
    s.kotPrintedAt = plusMin(s.createdAt, rand(1, 5))

    if (s.status === 'closed' || s.status === 'refunded') {
      let settleEnd = winEnd
      if (isToday) settleEnd = Math.min(settleEnd, nowMin - (s.status === 'refunded' ? 70 : 10))
      const settleMin = Math.max(createMin + 15, Math.min(settleEnd, createMin + rand(25, 75)))
      s.settledAt = plusMin(dayStart, settleMin)
      s.settledBy = 'Admin'
      s.billPrintedAt = s.settledAt
      if (s.status === 'refunded') {
        const settledMin = minutesOfDay(s.settledAt)
        let refundMin = settledMin + rand(60, 240) // same-day refund
        refundMin = Math.min(refundMin, 23 * 60 + 59)
        if (isToday) refundMin = Math.min(refundMin, nowMin - 5)
        s.refundedAt = plusMin(dayStart, Math.max(settledMin + 20, refundMin))
      }
    } else if (s.status === 'voided') {
      const cap = isToday ? nowMin - 10 : winEnd
      s.voidedAt = plusMin(dayStart, Math.min(cap, createMin + rand(5, 40)))
    } else if (s.status === 'cancelled') {
      const cap = isToday ? nowMin - 10 : winEnd
      s.cancelledAt = plusMin(dayStart, Math.min(cap, createMin + rand(10, 50)))
    }
  }

  // ── bill numbers: unique per day INV-<yyyymmdd>-<seq> for settled bills ──
  const seqByDay = new Map<number, number>()
  for (const s of specs.filter(x => x.settledAt).sort((a, b) => a.settledAt!.getTime() - b.settledAt!.getTime())) {
    const seq = (seqByDay.get(s.dayIdx) ?? 0) + 1
    seqByDay.set(s.dayIdx, seq)
    s.billNo = `INV-${ymdOf(days[s.dayIdx])}-${pad(seq, 3)}`
  }

  // ── payments (closed non-comp: single ~85% / split ~15%; refunded: original + refund row) ──
  for (const s of specs) {
    if (s.status === 'refunded') {
      const method = pick(['cash', 'cash', 'card', 'card', 'wallet_bank'])
      const original = singlePayment(method, s.totalAmount, s.settledAt!, s.serverName)
      s.payments.push(original)
      s.payments.push({
        ...original,
        status: 'refunded', // settlement report negates positive 'refunded' rows
        createdAt: s.refundedAt!,
        receivedBy: 'Admin',
        notes: `Refund — ${s.refundReason}`,
      })
      s.paymentStatus = 'refunded'
    } else if (s.status === 'closed' && !s.isComp) {
      if (chance(0.15)) {
        // split: cash + card / cash + wallet
        const second = chance(0.5) ? 'card' : 'wallet_bank'
        const cashAmt = round2(Math.min(s.totalAmount - 1, Math.max(1, s.totalAmount * rand(35, 65) / 100)))
        const rest = round2(s.totalAmount - cashAmt)
        s.payments.push(cashPayment(cashAmt, s.settledAt!, s.serverName))
        s.payments.push(second === 'card' ? cardPayment(rest, s.settledAt!, s.serverName) : walletPayment(rest, s.settledAt!, s.serverName))
      } else {
        const method = weighted([['cash', 45], ['card', 30], ['wallet_bank', 12], ['credit', 8], ['room_charge', 5]])
        s.payments.push(singlePayment(method, s.totalAmount, s.settledAt!, s.serverName))
      }
      s.paymentStatus = paymentStatusFor(s.payments)
    } else if (s.isComp) {
      s.paymentStatus = 'complimentary' // comped bills carry no payment rows
    }
    // live / voided / cancelled stay 'unpaid' with no payments
  }

  // ── insert (creates only — existing rows untouched) ──
  let created = 0
  for (const s of specs) {
    const order = await db.posOrder.create({
      data: {
        outletId: s.outlet.outlet.id,
        orderType: s.orderType,
        tableNumber: s.tableNumber,
        guestName: s.guestName,
        guestPhone: s.guestPhone,
        notes: s.notes,
        status: s.status,
        serverName: s.serverName,
        guestCount: s.guestCount,
        totalAmount: s.totalAmount,
        taxAmount: s.taxAmount,
        discountAmount: s.discountAmount,
        serviceCharge: s.serviceCharge,
        paymentStatus: s.paymentStatus,
        billNo: s.billNo,
        settledAt: s.settledAt,
        settledBy: s.settledBy,
        kotSeq: s.kotSeq,
        kotPrintedAt: s.kotPrintedAt,
        billPrintedAt: s.billPrintedAt,
        isComplimentary: s.isComp,
        compReason: s.isComp ? s.compReason : null,
        compBy: s.isComp ? 'Admin' : null,
        cancelledAt: s.cancelledAt,
        cancelReason: s.cancelReason,
        cancelKotNo: s.cancelKotNo,
        voidedAt: s.voidedAt,
        voidReason: s.voidReason,
        refundedAt: s.refundedAt,
        refundReason: s.refundReason,
        createdAt: s.createdAt,
        propertyId: property.id,
      },
    })
    if (s.items.length > 0) {
      await db.orderItem.createMany({
        data: s.items.map(it => ({
          orderId: order.id,
          menuItemId: it.menuItemId,
          quantity: it.qty,
          unitPrice: it.unitPrice,
          totalPrice: round2(it.unitPrice * it.qty),
          status: it.status,
          voidReason: it.voidReason,
          isComplimentary: it.isComplimentary,
          compReason: it.compReason,
          cancelKotNo: it.cancelKotNo,
          createdAt: plusMin(s.createdAt, rand(1, 8)),
          propertyId: property.id,
        })),
      })
    }
    if (s.payments.length > 0) {
      await db.posPayment.createMany({
        data: s.payments.map(p => ({
          orderId: order.id,
          method: p.method,
          amount: p.amount,
          tenderedAmount: p.tenderedAmount,
          changeAmount: p.changeAmount,
          cardType: p.cardType,
          cardLast4: p.cardLast4,
          authCode: p.authCode,
          provider: p.provider,
          referenceNo: p.referenceNo,
          customerName: p.customerName,
          customerPhone: p.customerPhone,
          dueDate: p.dueDate,
          status: p.status,
          receivedBy: p.receivedBy,
          notes: p.notes,
          createdAt: p.createdAt,
          propertyId: property.id,
        })),
      })
    }
    created++
  }

  // ── verification summary ──
  const byStatus: Record<string, number> = {}
  const byType: Record<string, number> = {}
  const byServer: Record<string, number> = {}
  const byOutlet: Record<string, number> = {}
  const itemsUsed = new Set<string>()
  for (const s of specs) {
    byStatus[s.status] = (byStatus[s.status] ?? 0) + 1
    byType[s.orderType] = (byType[s.orderType] ?? 0) + 1
    byServer[s.serverName] = (byServer[s.serverName] ?? 0) + 1
    byOutlet[s.outlet.outlet.name] = (byOutlet[s.outlet.outlet.name] ?? 0) + 1
    for (const it of s.items) itemsUsed.add(it.menuItemId)
  }
  const payByMethod: Record<string, number> = {}
  let refundRows = 0
  for (const s of specs) for (const p of s.payments) {
    payByMethod[p.method] = (payByMethod[p.method] ?? 0) + 1
    if (p.status === 'refunded') refundRows++
  }
  const settledAtTimes = specs.filter(s => s.settledAt).map(s => s.settledAt!)
  const minSettled = settledAtTimes.reduce((m, d) => (d < m ? d : m), settledAtTimes[0])
  const maxSettled = settledAtTimes.reduce((m, d) => (d > m ? d : m), settledAtTimes[0])
  const grandClosed = round2(specs.filter(s => s.status === 'closed').reduce((s, x) => s + x.totalAmount, 0))
  const grandWithRefunded = round2(specs.filter(s => s.status === 'closed' || s.status === 'refunded').reduce((s, x) => s + x.totalAmount, 0))
  const eligibleItemCount = eligible.reduce((s, e) => s + e.items.length, 0)

  console.log('── POS history enrichment complete ──')
  console.log(`orders created: ${created} (existing rows untouched, ${existingPayments} payments existed before)`)
  console.log(`  by status : ${Object.entries(byStatus).map(([k, v]) => `${k} ${v}`).join(' | ')}`)
  console.log(`  by type   : ${Object.entries(byType).map(([k, v]) => `${k} ${v}`).join(' | ')}`)
  console.log(`  by server : ${Object.entries(byServer).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' | ')}`)
  console.log(`  by outlet : ${Object.entries(byOutlet).map(([k, v]) => `${k} ${v}`).join(' | ')}`)
  console.log(`  distinct menu items used: ${itemsUsed.size} of ${eligibleItemCount}`)
  console.log(`payments created: ${specs.reduce((s, x) => s + x.payments.length, 0)}` +
    ` (${Object.entries(payByMethod).map(([k, v]) => `${k} ${v}`).join(' | ')}; refund rows ${refundRows})`)
  console.log(`settledAt range: ${minSettled.toISOString()} .. ${maxSettled.toISOString()} (14 days, lunch/dinner windows)`)
  console.log(`discounted: ${specs.filter(s => s.discountAmount > 0).length}` +
    ` | complimentary: ${specs.filter(s => s.isComp).length}` +
    ` | voided: ${byStatus.voided ?? 0}` +
    ` | cancelled: ${byStatus.cancelled ?? 0}` +
    ` | refunded: ${byStatus.refunded ?? 0}` +
    ` | live open/served: ${(byStatus.open ?? 0) + (byStatus.served ?? 0)}`)
  console.log(`orders with a voided item (closed bill): ${specs.filter(s => s.hasVoidedItem).length}`)
  console.log(`grand total closed orders (incl. Rs 0 comps): Rs ${grandClosed.toLocaleString('en-IN')}`)
  console.log(`grand total closed + refunded orders:        Rs ${grandWithRefunded.toLocaleString('en-IN')}`)
}

main().catch(e => { console.error('ENRICH FAILED:', e); process.exit(1) }).finally(() => db.$disconnect())
