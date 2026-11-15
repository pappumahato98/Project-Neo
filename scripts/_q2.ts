import { db } from '../src/lib/db'
async function main() {
  const jes = await db.journalEntry.findMany({ orderBy: { createdAt: 'desc' }, take: 4, include: { lines: { include: { account: true } } } })
  for (const je of jes) {
    console.log('JE:', je.sourceModule, '|', je.description?.slice(0, 45), '|', je.createdAt?.toISOString())
    for (const l of je.lines) console.log('  LINE:', l.account?.code, l.account?.name?.slice(0, 20), 'D:', l.debit, 'C:', l.credit)
  }
  console.log('TOTAL JEs:', await db.journalEntry.count())
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
