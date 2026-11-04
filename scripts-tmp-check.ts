import { db } from './src/lib/db'
async function main() {
  const openOrders = await db.posOrder.findMany({
    where: { status: { notIn: ['closed', 'voided', 'cancelled', 'refunded'] } },
    select: { id: true, orderType: true, tableNumber: true, status: true, guestName: true, billNo: true, splitFromId: true, outletId: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
    take: 40,
  })
  console.log('=== OPEN ORDERS (' + openOrders.length + ') ===')
  for (const o of openOrders) {
    console.log(`${o.billNo ?? '——'} | ${o.orderType} | T${o.tableNumber ?? 'NULL'} | ${o.status} | ${(o.guestName ?? '').slice(0, 18)} | split=${o.splitFromId ? 'Y' : 'N'} | ${new Date(o.createdAt).toISOString().slice(5, 16)}`)
  }
  const noTable = openOrders.filter((o) => o.orderType === 'dine_in' && o.tableNumber == null)
  console.log(`\nDine-in WITHOUT table: ${noTable.length}`)
  const byTable = new Map<number, number>()
  for (const o of openOrders) {
    if (o.orderType === 'dine_in' && o.tableNumber != null) byTable.set(o.tableNumber, (byTable.get(o.tableNumber) ?? 0) + 1)
  }
  console.log('Duplicate tables among open orders:', JSON.stringify([...byTable.entries()].filter(([, c]) => c > 1)))
  const tables = await db.posTable.findMany({ select: { number: true, outletId: true, status: true }, orderBy: [{ outletId: "asc" }, { number: "asc" }] })
  console.log(`\n=== TABLES (${tables.length}) ===`)
  const byOutlet = new Map<string, { number: number; status: string }[]>()
  for (const t of tables) {
    if (!byOutlet.has(t.outletId)) byOutlet.set(t.outletId, [])
    byOutlet.get(t.outletId)!.push({ number: t.number, status: t.status })
  }
  for (const [outletId, ts] of byOutlet) {
    console.log(`outlet ..${outletId.slice(-6)}: ${ts.map((t) => `T${t.number}(${t.status.slice(0, 3)})`).join(' ')}`)
  }
}
main().catch((e) => { console.error(e); process.exit(1) }).finally(() => db.$disconnect())
