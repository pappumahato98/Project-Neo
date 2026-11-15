/**
 * Restore — recreates the 20 random demo POS orders exactly the way
 * prisma/seed.js §14 does (used after an over-eager cleanup).
 * Run: bunx tsx scripts/restore-pos-seed.ts
 */
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()

const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)]
const rand = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min

async function main() {
  const prop1 = await db.property.findFirst({ where: { id: 'prop-001' } })
  if (!prop1) throw new Error('property not found')
  const outlets = await db.outlet.findMany({ where: { propertyId: prop1.id } })
  const allMenuItems = await db.menuItem.findMany({ where: { propertyId: prop1.id } })

  let created = 0
  for (let i = 0; i < 20; i++) {
    const outlet = pick(outlets)
    const outletItems = allMenuItems.filter(m => m.outletId === outlet.id)
    if (outletItems.length === 0) continue
    const status = pick(['closed','closed','closed','served','ready','in_progress','open','voided'])
    const isClosed = status === 'closed'
    const serverName = pick(['Ramesh','Sunita','Pramila'])
    const order = await db.posOrder.create({
      data: {
        outletId: outlet.id,
        status,
        paymentStatus: isClosed ? pick(['paid_cash','paid_cash','paid_card','paid_wallet']) : 'unpaid',
        settledAt: isClosed ? new Date(Date.now() - rand(0, 6) * 3600_000) : null,
        settledBy: isClosed ? serverName : null,
        tableNumber: Math.random() > 0.5 ? rand(1, 15) : null,
        serverName,
        guestCount: rand(1, 4),
        totalAmount: 0,
        propertyId: prop1.id,
      },
    })
    let total = 0
    for (let j = 0; j < rand(1, 4); j++) {
      const item = pick(outletItems)
      const qty = rand(1, 3)
      total += item.price * qty
      await db.orderItem.create({ data: { orderId: order.id, menuItemId: item.id, quantity: qty, unitPrice: item.price, totalPrice: item.price * qty, status: pick(['served','ready','in_progress']), propertyId: prop1.id }})
    }
    const taxAmount = Math.round(total * 0.13 * 100) / 100
    await db.posOrder.update({
      where: { id: order.id },
      data: { totalAmount: total + taxAmount, taxAmount, ...(isClosed ? { billNo: `INV-${String(1000 + i).slice(1)}` } : {}) },
    })
    created++
  }
  console.log(`restored ${created} demo POS orders`)
}

main().catch(e => { console.error('RESTORE FAILED:', e); process.exit(1) }).finally(() => db.$disconnect())
