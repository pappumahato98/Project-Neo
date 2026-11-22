import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
try {
  await db.outlet.create({ data: { code: 'TEST', name: 'Test', type: 'restaurant', propertyId: 'bogus-id-123', description: 'x' } })
} catch (e) {
  console.log('CODE:', e.code)
  console.log('MSGJSON:')
  console.log(JSON.stringify(e.message))
}
await db.$disconnect()
