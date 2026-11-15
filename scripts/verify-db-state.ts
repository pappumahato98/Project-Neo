import { db } from '../src/lib/db'

async function main() {
  const p = await db.property.findFirst()
  console.log('PROPERTY:', p?.id, p?.name)
  const counts = {
    rooms: await db.room.count(),
    roomTypes: await db.roomType.count(),
    reservations: await db.reservation.count(),
    guests: await db.guest.count(),
    folios: await db.folio.count(),
    folioTxns: await db.folioTransaction.count(),
    posOrders: await db.posOrder.count(),
    posPayments: await db.posPayment.count(),
    posOrderItems: await db.orderItem.count(),
    hkTasks: await db.hkTask.count(),
    hkAudits: await db.hkInspectionAudit.count(),
    lostFound: await db.lostFound.count(),
    journalEntries: await db.journalEntry.count(),
    journalLines: await db.journalEntryLine.count(),
    stockMovements: await db.stockMovement.count(),
    inventoryItems: await db.inventoryItem.count(),
    nightAudits: await db.nightAudit.count(),
    cashierShifts: await db.cashierShift.count(),
  }
  console.log(JSON.stringify(counts, null, 2))
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
