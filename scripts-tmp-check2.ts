import { db } from './src/lib/db'
async function main() {
  const o = await db.posOrder.findFirst({
    where: { status: { notIn: ['closed', 'voided', 'cancelled', 'refunded'] } },
    include: { outlet: true },
  })
  if (o) {
    console.log('OPEN ORDER:', o.billNo, '| outlet:', o.outlet?.name, o.outletId?.slice(-6), '| T' + o.tableNumber, '| guest:', o.guestName, '| items:', (await db.orderItem.count({ where: { orderId: o.id } })))
  }
  const outlets = await db.posOutlet.findMany({ select: { id: true, name: true, type: true } })
  console.log('\nOUTLETS:')
  for (const x of outlets) console.log(`..${x.id.slice(-6)} ${x.name} (${x.type})`)
  const t7 = await db.posTable.findMany({ where: { number: 7 }, select: { id: true, outletId: true, number: true, status: true } })
  console.log('\nT7 rows:', JSON.stringify(t7.map((t) => ({ outlet: t.outletId?.slice(-6), status: t.status }))))
}
main().catch((e) => { console.error(e); process.exit(1) }).finally(() => db.$disconnect())
