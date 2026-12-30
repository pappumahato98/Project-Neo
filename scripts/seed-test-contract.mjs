// Seed the "Tomato @ 85" MOU test contract (Session 72/73 dev sandbox)
import { PrismaClient } from '@prisma/client'
const p = new PrismaClient()
const prop = await p.property.findFirst()
const pid = prop?.id
const vendor = await p.vendor.findFirst({ where: { name: 'Himalayan Traders Pvt. Ltd.' } })
const tomato = await p.inventoryItem.findFirst({ where: { name: 'Tomato' } })
if (!vendor || !tomato) {
  console.error('Missing vendor or Tomato item — run seed-purchase-test.mjs first')
  process.exit(1)
}
const existing = await p.vendorContract.findFirst({ where: { title: 'Vegetables fixed-rate MOU' } })
if (existing) {
  console.log('Contract already exists:', existing.id)
} else {
  const c = await p.vendorContract.create({
    data: {
      title: 'Vegetables fixed-rate MOU',
      vendorId: vendor.id,
      vendorName: vendor.name,
      startDate: new Date(),
      status: 'active',
      notes: 'Dev test contract — Tomato @ 85',
      propertyId: pid,
    },
  })
  await p.vendorContractLine.create({
    data: {
      contractId: c.id,
      propertyId: pid,
      inventoryItemId: tomato.id,
      itemName: tomato.name,
      unit: tomato.unit ?? 'kg',
      rate: 85,
    },
  })
  console.log('Created contract:', c.id, '— Tomato @ 85')
}
await p.$disconnect()
