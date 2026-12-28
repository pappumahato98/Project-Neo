import { PrismaClient } from '@prisma/client'
const p = new PrismaClient()
const potatoes = await p.inventoryItem.findMany({ where: { name: { contains: 'Potato' } }, select: { id: true, name: true, unit: true } })
console.log('POTATO ITEMS:', JSON.stringify(potatoes))
const count = await p.inventoryItem.count()
console.log('TOTAL ITEMS:', count)
await p.$disconnect()
