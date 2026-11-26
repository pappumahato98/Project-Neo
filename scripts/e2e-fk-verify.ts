import { config } from 'dotenv'
config()
async function main() {
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient()
  const FOLIO = 'cmwxb4hsj0009va47gn9t1z0x'
  const txns = await db.folioTransaction.findMany({
    where: { folioId: FOLIO },
    select: { id: true, transactionType: true, description: true, propertyId: true, totalAmount: true, reference: true },
  })
  console.log('FolioTransaction rows for E2E folio:')
  for (const t of txns) console.log(`  ${t.transactionType} | ${t.description} | Rs.${t.totalAmount} | propertyId=${t.propertyId}`)
  const postings = await db.roomRatePosting.findMany({
    where: { folioId: FOLIO },
    select: { propertyId: true, postingDate: true },
  })
  console.log('RoomRatePosting rows:', postings.map(p => `${p.postingDate.toISOString().slice(0,10)} → ${p.propertyId}`))
  const bad = txns.filter(t => t.propertyId !== 'prop-e2e-fkfix2')
  const badP = postings.filter(p => p.propertyId !== 'prop-e2e-fkfix2')
  console.log(bad.length === 0 && badP.length === 0 ? 'PASS: every row carries the ACTIVE property id' : `FAIL: ${bad.length + badP.length} row(s) on wrong property`)
  await db.$disconnect()
}
main()
