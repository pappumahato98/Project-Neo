/**
 * Cleanup — remove the browser-verification test data (3 test guests,
 * 3 test reservations + folios, 5 test JEs, 2 test POS orders, recipe +
 * inventory item + stock movements, test hk tasks) and restore rooms.
 * Run: bunx tsx scripts/cleanup-verify-data.ts
 */
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()

async function main() {
  const P = { propertyId: 'prop-001' }
  const t0 = new Date('2026-11-15T11:30:00.000Z') // session start

  // 1. Test reservations + folios
  const resNums = ['Res-83/84-001', 'Res-83/84-002', 'Res-83/84-003']
  const reservations = await db.reservation.findMany({ where: { reservationNumber: { in: resNums } }, include: { folios: true } })
  const folioIds = reservations.flatMap(r => r.folios.map(f => f.id))
  const resIds = reservations.map(r => r.id)

  // 2. Test JEs (sourceId in folioIds OR pos orders below)
  const testPosOrders = await db.posOrder.findMany({ where: { ...P, createdAt: { gte: t0 } } })
  const posIds = testPosOrders.map(o => o.id)
  const jes = await db.journalEntry.findMany({
    where: { ...P, createdAt: { gte: t0 }, OR: [{ sourceId: { in: [...folioIds, ...posIds] } }] },
    include: { lines: true },
  })
  const jeIds = jes.map(j => j.id)

  // 3. Test guests
  const guests = await db.guest.findMany({ where: { ...P, firstName: { in: ['Verify', 'Sync', 'Final'] } } })
  const guestIds = guests.map(g => g.id)

  // 4. Recipe + inventory
  const recipe = await db.recipe.findFirst({ where: { ...P, name: 'Chicken Momo Recipe' } })
  const invItem = await db.inventoryItem.findFirst({ where: { ...P, name: 'Chicken Breast' } })

  // 5. Test hk tasks (rooms of test reservations)
  const roomIds = reservations.map(r => r.roomId).filter(Boolean) as string[]

  const counts: Record<string, number> = {}

  // ── delete in child-first order ──
  counts.folioTxns = await db.folioTransaction.deleteMany({ where: { folioId: { in: folioIds } } }).then(r => r.count)
  counts.folioPayments = await db.folioPayment.deleteMany({ where: { folioId: { in: folioIds } } }).then(r => r.count)
  counts.ratePostings = await db.roomRatePosting.deleteMany({ where: { reservationId: { in: resIds } } }).then(r => r.count)
  counts.jeLines = await db.journalEntryLine.deleteMany({ where: { entryId: { in: jeIds } } }).then(r => r.count)
  counts.journalEntries = await db.journalEntry.deleteMany({ where: { id: { in: jeIds } } }).then(r => r.count)
  counts.posPayments = await db.posPayment.deleteMany({ where: { orderId: { in: posIds } } }).then(r => r.count)
  counts.orderItems = await db.orderItem.deleteMany({ where: { orderId: { in: posIds } } }).then(r => r.count)
  counts.posOrders = await db.posOrder.deleteMany({ where: { id: { in: posIds } } }).then(r => r.count)
  counts.folios = await db.folio.deleteMany({ where: { id: { in: folioIds } } }).then(r => r.count)
  counts.hkTasks = await db.hkTask.deleteMany({ where: { roomId: { in: roomIds }, createdAt: { gte: t0 } } }).then(r => r.count)
  counts.reservations = await db.reservation.deleteMany({ where: { id: { in: resIds } } }).then(r => r.count)

  // guests — unlink guest-documents etc.
  counts.guestDocs = await db.guestDocument.deleteMany({ where: { guestId: { in: guestIds } } }).then(r => r.count).catch(() => 0)
  counts.guests = await db.guest.deleteMany({ where: { id: { in: guestIds } } }).then(r => r.count)

  // recipe / inventory
  if (invItem) {
    counts.stockMovements = await db.stockMovement.deleteMany({ where: { inventoryItemId: invItem.id } }).then(r => r.count)
  }
  if (recipe) {
    await db.menuItem.updateMany({ where: { recipeId: recipe.id }, data: { recipeId: null } })
    counts.recipeIngredients = await db.recipeIngredient.deleteMany({ where: { recipeId: recipe.id } }).then(r => r.count)
    counts.recipes = await db.recipe.deleteMany({ where: { id: recipe.id } }).then(r => r.count)
  }
  if (invItem) counts.inventoryItems = await db.inventoryItem.deleteMany({ where: { id: invItem.id } }).then(r => r.count)

  // rooms back to clean vacant
  counts.roomsReset = await db.room.updateMany({ where: { id: { in: roomIds } }, data: { status: 'vacant_clean' } }).then(r => r.count)

  console.log('cleanup done:', JSON.stringify(counts, null, 1))
}

main().catch(e => { console.error('CLEANUP FAILED:', e); process.exit(1) }).finally(() => db.$disconnect())
