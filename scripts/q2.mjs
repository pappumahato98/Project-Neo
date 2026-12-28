import { PrismaClient } from '@prisma/client'
const p = new PrismaClient()
const item = await p.inventoryItem.findFirst({ where: { name: 'Tomato' }, select: { name: true, currentStock: true } })
console.log('TOMATO STOCK:', JSON.stringify(item))
const moves = await p.stockMovement.findMany({ take: 5, orderBy: { createdAt: 'desc' }, select: { id: true, type: true, quantity: true, reference: true, notes: true } })
console.log('MOVES:', JSON.stringify(moves, null, 1))
await p.$disconnect()
