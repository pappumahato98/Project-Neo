/**
 * Supplemental seed for reporting demo data:
 *  • POS settlements (PosPayment rows + order close-out)
 *  • CashierShift history (morning/evening/night with floats & variance)
 *  • StockMovement history (purchases / sales / adjustments over 30 days)
 *  • Extra FolioPayments spread across cashiers & methods
 * Safe to re-run — skips sections that already have data.
 */
import { PrismaClient } from '@prisma/client'
import { normalizeProcessEnvDatabaseUrl } from '../scripts/lib/db-url.js'

// Pooler-safe DATABASE_URL (SQLSTATE 26000/22P03 defense — scripts/lib/db-url.js).
// A bare PrismaClient uses the extended protocol and binds Float values as
// binary float8; if a live column type has drifted from the Prisma schema
// (e.g. legacy NUMERIC vs schema Float → the 22P03 "incorrect binary data
// format in bind parameter N" failure on StockMovement.quantity), every
// such INSERT dies. pgbouncer=true removes stale NAMED statements (26000)
// but binary binds STILL occur on Prisma 6.x — the drift itself must be
// repaired: scripts/audit-column-types.cjs --fix, or the boot-time schema
// heal (src/lib/schema-heal.ts → repairColumnTypes) does it automatically.
normalizeProcessEnvDatabaseUrl()

const db = new PrismaClient()

const DAY = 24 * 60 * 60 * 1000
const pick = (a) => a[Math.floor(Math.random() * a.length)]
const rand = (min, max) => Math.round((min + Math.random() * (max - min)) * 100) / 100

const CASHIERS = ['Aashish Gurung', 'Prakash Shrestha', 'Sunita Tamang', 'Ramesh Bhandari']
const METHODS = ['cash', 'card', 'wallet_bank', 'credit', 'room_charge']

async function seedPosSettlements() {
  const existing = await db.posPayment.count()
  if (existing > 0) { console.log(`posPayments already ${existing} — skip`); return }
  const orders = await db.posOrder.findMany({
    where: { status: { in: ['open', 'in_progress', 'ready', 'served'] } },
    take: 14,
  })
  let n = 0
  let billSeq = 1001
  for (const o of orders) {
    const when = new Date(o.createdAt.getTime() + 30 * 60000) // settle ~30min after creation
    const cashier = pick(CASHIERS)
    const method = pick(METHODS)
    const amount = Math.max(100, o.totalAmount || rand(400, 3200))
    // ~30% split into two methods
    const split = Math.random() < 0.3 && amount > 600
    const parts = split
      ? [{ method, amount: Math.round(amount * 0.6 * 100) / 100 }, { method: method === 'cash' ? 'card' : 'cash', amount: Math.round(amount * 0.4 * 100) / 100 }]
      : [{ method, amount }]
    for (const p of parts) {
      await db.posPayment.create({
        data: {
          orderId: o.id,
          method: p.method,
          amount: p.amount,
          tenderedAmount: p.method === 'cash' ? Math.ceil(p.amount / 100) * 100 : null,
          changeAmount: p.method === 'cash' ? Math.ceil(p.amount / 100) * 100 - p.amount : null,
          cardType: p.method === 'card' ? pick(['visa', 'mastercard', 'unionpay']) : null,
          cardLast4: p.method === 'card' ? String(1000 + Math.floor(Math.random() * 9000)) : null,
          provider: p.method === 'wallet_bank' ? pick(['eSewa', 'Khalti', 'ConnectIPS']) : null,
          referenceNo: p.method === 'wallet_bank' ? `TXN${Date.now() % 1000000}${n}` : null,
          status: 'completed',
          receivedBy: cashier,
          createdAt: when,
          propertyId: 'prop-001',
        },
      })
    }
    await db.posOrder.update({
      where: { id: o.id },
      data: {
        status: 'closed',
        paymentStatus: 'paid',
        billNo: `R-BILL-${billSeq++}`,
        settledAt: when,
        settledBy: cashier,
        kotSeq: Math.max(1, o.kotSeq || 1),
        kotPrintedAt: o.kotPrintedAt ?? new Date(o.createdAt.getTime() + 5 * 60000),
      },
    })
    n++
  }
  console.log(`Settled ${n} POS orders with payments`)
}

async function seedCashierShifts() {
  const existing = await db.cashierShift.count()
  if (existing > 0) { console.log(`cashierShifts already ${existing} — skip`); return }
  let sessionNo = 1
  const now = Date.now()
  for (let d = 6; d >= 0; d--) {
    const shifts = [
      { type: 'morning', startH: 7, endH: 15 },
      { type: 'evening', startH: 15, endH: 23 },
      ...(d > 0 ? [{ type: 'night', startH: 23, endH: 7 }] : []),
    ]
    for (const s of shifts) {
      const start = new Date(now - d * DAY)
      start.setHours(s.startH, 0, 0, 0)
      const end = new Date(start.getTime() + 8 * 3600 * 1000)
      const total = rand(12000, 85000)
      const variance = Math.random() < 0.25 ? rand(-450, 300) : 0
      await db.cashierShift.create({
        data: {
          sessionNo: sessionNo++,
          cashierName: pick(CASHIERS),
          shiftType: s.type,
          startDate: start,
          endDate: end,
          openingFloat: pick([3000, 5000, 7000]),
          closingFloat: Math.round((pick([3000, 5000, 7000]) + variance) * 100) / 100,
          totalPayments: total,
          totalRefunds: Math.random() < 0.2 ? rand(200, 1800) : 0,
          variance,
          transactionCount: Math.floor(rand(18, 95)),
          status: 'closed',
          createdAt: start,
          propertyId: 'prop-001',
        },
      })
    }
  }
  console.log(`Created ${sessionNo - 1} cashier shifts`)
}

async function seedStockMovements() {
  const existing = await db.stockMovement.count()
  if (existing > 0) { console.log(`stockMovements already ${existing} — skip`); return }
  const items = await db.inventoryItem.findMany({ take: 15 })
  if (items.length === 0) { console.log('No inventory items — skip'); return }
  const now = Date.now()
  let n = 0
  for (let d = 29; d >= 0; d--) {
    // a purchase every ~3 days, several sales/consumption entries daily
    if (d % 3 === 0) {
      const item = pick(items)
      const qty = rand(8, 40)
      await db.stockMovement.create({
        data: {
          inventoryItemId: item.id, type: 'purchase', quantity: qty,
          reference: `PO-${2000 + d}`, notes: 'GRN received — main store',
          createdAt: new Date(now - d * DAY + 9 * 3600 * 1000), propertyId: 'prop-001',
        },
      })
      n++
    }
    const consumptions = Math.floor(rand(1, 4))
    for (let i = 0; i < consumptions; i++) {
      const item = pick(items)
      const qty = -rand(0.5, 6)
      await db.stockMovement.create({
        data: {
          inventoryItemId: item.id, type: 'sale', quantity: qty,
          reference: 'KOT-issue', notes: 'Issued to Kitchen',
          createdAt: new Date(now - d * DAY + Math.floor(rand(8, 20)) * 3600 * 1000), propertyId: 'prop-001',
        },
      })
      n++
    }
    if (Math.random() < 0.2) {
      const item = pick(items)
      await db.stockMovement.create({
        data: {
          inventoryItemId: item.id, type: 'adjustment', quantity: pick([-1, 1]) * rand(0.5, 3),
          reference: 'stock-take', notes: 'Monthly count correction',
          createdAt: new Date(now - d * DAY + 17 * 3600 * 1000), propertyId: 'prop-001',
        },
      })
      n++
    }
  }
  console.log(`Created ${n} stock movements`)
}

async function seedFolioPayments() {
  const existing = await db.folioPayment.count()
  if (existing >= 12) { console.log(`folioPayments already ${existing} — skip`); return }
  const folios = await db.folio.findMany({ take: 8, include: { reservation: true } })
  const now = Date.now()
  let n = 0
  for (const f of folios) {
    const times = Math.floor(rand(1, 3))
    for (let i = 0; i < times; i++) {
      const method = pick(['cash', 'card', 'bank_transfer', 'city_ledger', 'cheque'])
      const when = new Date(now - Math.floor(rand(0, 12)) * DAY - Math.floor(rand(8, 20)) * 3600 * 1000)
      await db.folioPayment.create({
        data: {
          folioId: f.id,
          paymentMethod: method,
          amount: rand(2000, 26000),
          reference: method === 'bank_transfer' ? `BKWR-${Math.floor(rand(10000, 99999))}` : null,
          cardType: method === 'card' ? pick(['visa', 'mastercard', 'amex']) : null,
          receivedBy: pick(CASHIERS),
          status: 'completed',
          createdAt: when,
          propertyId: 'prop-001',
        },
      })
      n++
    }
  }
  console.log(`Created ${n} extra folio payments`)
}

async function main() {
  await seedPosSettlements()
  await seedCashierShifts()
  await seedStockMovements()
  await seedFolioPayments()
}

main()
  .catch((e) => { console.error(e); process.exit(1) })
  .finally(() => db.$disconnect())
