/* Re-point orphaned dev test data (vendors/items/stores/contracts/…) at the
 * actual property in db/custom.db, so the purchase form has data to work with. */
import { PrismaClient } from '@prisma/client'

process.env.DATABASE_URL = 'file:/home/z/my-project/db/custom.db'
const p = new PrismaClient()

const prop = await p.property.findFirst({ select: { id: true, name: true } })
if (!prop) throw new Error('No property found')
console.log('target property:', prop.id, prop.name)

const staleId = 'prop-001'
for (const [model, where] of [
  ['vendor', { propertyId: staleId }],
  ['inventoryItem', { propertyId: staleId }],
  ['store', { propertyId: staleId }],
  ['department', { propertyId: staleId }],
  ['vendorContract', { propertyId: staleId }],
  ['purchaseBill', { propertyId: staleId }],
  ['stockMovement', { propertyId: staleId }],
  ['consumptionEntry', { propertyId: staleId }],
]) {
  try {
    const n = await p[model].updateMany({ where, data: { propertyId: prop.id } })
    console.log(`${model}: re-pointed ${n.count}`)
  } catch (e) {
    console.log(`${model}: skipped (${e.message.split('\n')[0].slice(0, 60)})`)
  }
}

const counts = {
  vendors: await p.vendor.count({ where: { propertyId: prop.id } }),
  items: await p.inventoryItem.count({ where: { propertyId: prop.id } }),
  stores: await p.store.count({ where: { propertyId: prop.id } }),
  contracts: await p.vendorContract.count({ where: { propertyId: prop.id } }),
  bills: await p.purchaseBill.count({ where: { propertyId: prop.id } }),
}
console.log('after:', JSON.stringify(counts))
await p.$disconnect()
