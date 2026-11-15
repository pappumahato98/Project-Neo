import { db } from '../src/lib/db'

async function main() {
  const r = await db.reservation.findUnique({
    where: { id: 'cmwhn3v8c000uqhhfzazfyrag' },
    include: { folios: true, room: true },
  })
  console.log('RES status:', r?.status, '| actualCheckIn:', r?.actualCheckIn, '| roomId:', r?.roomId)
  console.log('ROOM:', r?.room?.roomNumber, 'status:', r?.room?.status, 'hk:', r?.room?.housekeepingStatus)
  const folio = r?.folios?.[0]
  console.log('FOLIO:', folio?.id, folio?.status, 'balance:', folio?.balance, 'charges:', folio?.totalCharges, 'payments:', folio?.totalPayments)
  const txns = await db.folioTransaction.findMany({ where: { folioId: folio?.id }, orderBy: { createdAt: 'asc' } })
  for (const t of txns) console.log('TXN:', t.type, '|', (t.description ?? '').slice(0, 45), '| debit:', t.debit, 'credit:', t.credit, '|', t.status)
  const pays = await db.folioPayment.findMany({ where: { folioId: folio?.id } })
  for (const p of pays) console.log('PAY:', p.method, p.amount, p.status)
  console.log('COUNTS: folioTxns =', await db.folioTransaction.count(), '| folioPayments =', await db.folioPayment.count())
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
