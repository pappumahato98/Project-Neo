/**
 * One-off seeder for Housekeeping minibar demo data — FolioTransaction rows
 * with transactionType 'minibar' plus a matching ActivityLog audit trail
 * (who posted, what and when). Also recomputes affected folio balances.
 * Safe to re-run — skips if minibar postings already exist.
 */
import { PrismaClient } from '@prisma/client'
import { normalizeProcessEnvDatabaseUrl } from '../scripts/lib/db-url.js'

// Pooler-safe DATABASE_URL (SQLSTATE 26000/22P03 defense — scripts/lib/db-url.js)
normalizeProcessEnvDatabaseUrl()

const db = new PrismaClient()

const MINIBAR_ITEMS = [
  { name: 'Mineral Water 0.5L', price: 90 },
  { name: 'Coca-Cola 330ml', price: 140 },
  { name: 'Sprite 330ml', price: 130 },
  { name: 'Carlsberg Beer 330ml', price: 380 },
  { name: 'Gorkha Beer 650ml', price: 520 },
  { name: 'Orange Juice 250ml', price: 220 },
  { name: 'Red Bull 250ml', price: 350 },
  { name: 'Pringles Small', price: 250 },
  { name: 'Snickers Bar', price: 120 },
  { name: 'KitKat Bar', price: 110 },
  { name: 'Cashew Nuts 50g', price: 290 },
  { name: 'Instant Coffee Sachet', price: 80 },
]

const VAT_RATE = 0.13

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)] }

async function main() {
  const existing = await db.folioTransaction.count({ where: { transactionType: 'minibar' } })
  if (existing > 0) {
    console.log(`Minibar postings already exist (${existing} rows) — skipping`)
    return
  }

  // Housekeeping staff — real users for the "Posted By" audit column
  const hkStaff = await db.authUser.findMany({
    where: { department: 'Housekeeping', active: true },
    select: { id: true, firstName: true, lastName: true },
  })
  const posters = hkStaff.length > 0
    ? hkStaff.map((u) => ({ id: u.id, name: `${u.firstName} ${u.lastName}`.trim() }))
    : [{ id: null, name: 'Sunita Ranjit' }, { id: null, name: 'Ram Kumar' }]
  console.log(`Posters: ${posters.map((p) => p.name).join(', ')}`)

  // Folios with a room + guest (open preferred)
  const folios = await db.folio.findMany({
    where: { status: 'open' },
    select: {
      id: true,
      guest: { select: { firstName: true, lastName: true } },
      reservation: { select: { room: { select: { number: true } } } },
    },
    take: 20,
  })
  const withRoom = folios.filter((f) => f.reservation?.room?.number)
  if (withRoom.length === 0) {
    console.log('No open folios with rooms found — run the main seeder first')
    return
  }

  const DAY = 24 * 60 * 60 * 1000
  const now = Date.now()
  const txns = []
  const acts = []
  for (let d = 0; d < 7; d++) {
    // 2–4 postings per day across the last week
    const count = 2 + Math.floor(Math.random() * 3)
    for (let i = 0; i < count; i++) {
      const folio = pick(withRoom)
      const item = pick(MINIBAR_ITEMS)
      const qty = 1 + Math.floor(Math.random() * 3)
      const amount = Math.round(item.price * qty * 100) / 100
      const taxAmount = Math.round(amount * VAT_RATE * 100) / 100
      const totalAmount = Math.round((amount + taxAmount) * 100) / 100
      const postedBy = pick(posters)
      const when = new Date(now - d * DAY - Math.floor(Math.random() * 14) * 3600 * 1000 - Math.floor(Math.random() * 60) * 60000)
      const ref = `MB-${folio.reservation.room.number}-${String(when.getHours()).padStart(2, '0')}${String(when.getMinutes()).padStart(2, '0')}`
      txns.push({
        folioId: folio.id,
        transactionType: 'minibar',
        description: `${item.name} × ${qty}`,
        amount,
        taxAmount,
        totalAmount,
        quantity: qty,
        reference: ref,
        outlet: 'Minibar',
        postedBy: postedBy.name,
        createdAt: when,
        propertyId: 'prop-001',
      })
      if (d < 6 && postedBy.id && Math.random() > 0.5) {
        acts.push({
          userId: postedBy.id,
          userName: postedBy.name,
          action: 'minibar_post',
          module: 'Housekeeping',
          details: `Posted minibar ${item.name} × ${qty} to Room ${folio.reservation.room.number} — Rs ${totalAmount.toLocaleString('en-IN')}`,
          ipAddress: '10.0.4.22',
          createdAt: when,
          propertyId: 'prop-001',
        })
      }
    }
  }
  await db.folioTransaction.createMany({ data: txns })
  if (acts.length > 0) await db.activityLog.createMany({ data: acts })
  console.log(`Inserted ${txns.length} minibar postings (+${acts.length} activity log rows)`)

  // Recompute affected folio balances: Σ non-voided txns − Σ payments
  const folioIds = [...new Set(txns.map((t) => t.folioId))]
  for (const folioId of folioIds) {
    const [txnSum, paySum] = await Promise.all([
      db.folioTransaction.aggregate({ where: { folioId, isVoided: false }, _sum: { totalAmount: true } }),
      db.folioPayment.aggregate({ where: { folioId }, _sum: { amount: true } }),
    ])
    const balance = (txnSum._sum.totalAmount ?? 0) - (paySum._sum.amount ?? 0)
    await db.folio.update({ where: { id: folioId }, data: { balance: Math.round(balance * 100) / 100 } })
  }
  console.log(`Recomputed balances for ${folioIds.length} folios`)
}

main()
  .catch((e) => { console.error(e); process.exit(1) })
  .finally(() => db.$disconnect())
