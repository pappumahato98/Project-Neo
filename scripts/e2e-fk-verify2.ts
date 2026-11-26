import { config } from 'dotenv'
config()
async function main() {
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient()
  const PROP = 'prop-e2e-fkfix2'

  // All folio transactions for the whole test property
  const folios = await db.folio.findMany({ where: { propertyId: PROP }, select: { id: true } })
  const folioIds = folios.map(f => f.id)
  const txns = await db.folioTransaction.findMany({
    where: { folioId: { in: folioIds } },
    select: { description: true, propertyId: true, transactionType: true, totalAmount: true },
    orderBy: { createdAt: 'asc' },
  })
  console.log(`FolioTransaction rows under ${PROP}: ${txns.length}`)
  for (const t of txns) console.log(`  [${t.propertyId}] ${t.transactionType}: ${t.description} (Rs.${t.totalAmount})`)

  const postings = await db.roomRatePosting.findMany({
    where: { folioId: { in: folioIds } },
    select: { propertyId: true, totalAmount: true },
  })
  console.log(`RoomRatePosting rows: ${postings.length} → propertyIds: ${[...new Set(postings.map(p => p.propertyId))].join(', ')}`)

  const badT = txns.filter(t => t.propertyId !== PROP)
  const badP = postings.filter(p => p.propertyId !== PROP)
  const anyWrong = [...new Set([...badT, ...badP].map(r => r.propertyId))]
  console.log(badT.length === 0 && badP.length === 0
    ? 'PASS — room posting, auto-post (check-in), and split all stamp the ACTIVE property'
    : `FAIL — rows on wrong property: ${JSON.stringify(anyWrong)}`)
  await db.$disconnect()
}
main()
