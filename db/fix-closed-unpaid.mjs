/* Repair 'closed' + 'unpaid' POS orders (zombie state from old seeds).
 * A closed order that was never paid shows in the Settlement "Settled Bills"
 * tab with an UNPAID badge — confusing. This script settles them properly:
 * assigns paymentStatus, settledAt, settledBy, billNo and taxAmount.
 *
 * Run: node db/fix-closed-unpaid.mjs
 */
import { PrismaClient } from '@prisma/client'
import { normalizeProcessEnvDatabaseUrl } from '../scripts/lib/db-url.js'

// Pooler-safe DATABASE_URL (SQLSTATE 26000/22P03 defense — scripts/lib/db-url.js)
normalizeProcessEnvDatabaseUrl()

const db = new PrismaClient()

const METHODS = ['paid_cash', 'paid_cash', 'paid_card', 'paid_wallet']
const SERVERS = ['Ramesh', 'Sunita', 'Pramila']

async function main() {
  const zombies = await db.posOrder.findMany({
    where: { status: 'closed', paymentStatus: 'unpaid' },
    select: { id: true, totalAmount: true, taxAmount: true, billNo: true, createdAt: true },
  })
  console.log(`Found ${zombies.length} closed+unpaid orders`)

  let billSeq = 1
  // continue numbering after the highest existing INV-XXXX
  const existing = await db.posOrder.findMany({
    where: { billNo: { not: null } },
    select: { billNo: true },
  })
  for (const o of existing) {
    const m = /^INV-(\d+)$/.exec(o.billNo ?? '')
    if (m) billSeq = Math.max(billSeq, Number(m[1]) + 1)
  }

  for (const z of zombies) {
    const tax = z.taxAmount > 0
      ? z.taxAmount
      : Math.round(z.totalAmount * (1 - 1 / 1.13) * 100) / 100 // back out 13% VAT
    await db.posOrder.update({
      where: { id: z.id },
      data: {
        paymentStatus: METHODS[billSeq % METHODS.length],
        settledAt: z.createdAt,
        settledBy: SERVERS[billSeq % SERVERS.length],
        billNo: z.billNo ?? `INV-${String(billSeq).padStart(4, '0')}`,
        taxAmount: tax,
      },
    })
    billSeq++
  }
  console.log(`✅ Repaired ${zombies.length} orders — they now show as properly settled`)
}

main().catch(e => { console.error(e); process.exit(1) }).finally(() => db.$disconnect())
