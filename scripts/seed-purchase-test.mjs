import { PrismaClient } from '@prisma/client'
const p = new PrismaClient()
const propertyId = 'meridian-hotel' // check actual
const prop = await p.property.findFirst()
console.log('PROPERTY:', prop?.id, prop?.name)
const pid = prop?.id

// Stores
let store = await p.store.findFirst()
if (!store) {
  store = await p.store.create({ data: { name: 'Main Store', code: 'MS', propertyId: pid } })
  console.log('Created store:', store.id)
}
// Vendors
let vendor = await p.vendor.findFirst()
if (!vendor) {
  vendor = await p.vendor.create({ data: { name: 'Himalayan Traders Pvt. Ltd.', category: 'Grocery', phone: '01-445566', email: 'sales@himalayantraders.com', address: 'Kathmandu', propertyId: pid } })
  console.log('Created vendor:', vendor.id)
  const v2 = await p.vendor.create({ data: { name: 'Gorkha Suppliers', category: 'Vegetables', phone: '01-778899', email: 'info@gorkhasup.com', address: 'Lalitpur', propertyId: pid } })
  console.log('Created vendor2:', v2.id)
}
// Items
const items = await p.inventoryItem.count()
if (items === 0) {
  for (const it of [
    { name: "Tomato", unit: "kg", unitCost: 80, category: "Vegetables" },
    { name: "Onion", unit: "kg", unitCost: 65, category: "Vegetables" },
    { name: 'Rice (Basmati)', unit: 'kg', unitCost: 145, category: 'Grocery' },
    { name: "Cooking Oil", unit: "L", unitCost: 240, category: "Grocery" },
    { name: "Chicken", unit: "kg", unitCost: 380, category: "Meat" },
    { name: "Flour", unit: "kg", unitCost: 55, category: "Grocery" },
  ]) {
    const created = await p.inventoryItem.create({ data: { ...it, propertyId: pid, currentStock: 0, reorderPoint: 10 } })
    console.log('Created item:', created.name, created.id)
  }
}
// Departments
const depCount = await p.department.count()
if (depCount === 0) {
  const d = await p.department.create({ data: { name: 'Kitchen', code: 'KTC', propertyId: pid } })
  console.log('Created department:', d.id)
}
await p.$disconnect()
