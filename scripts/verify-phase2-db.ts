/**
 * Phase 2 verification — check the browser-created records persisted to DB.
 * Run: bunx tsx scripts/verify-phase2-db.ts
 */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

async function main() {
  const P = { propertyId: 'prop-001' }
  const out: string[] = []
  const add = (s: string) => out.push(s)

  // ── 1. FRONT DESK ────────────────────────────────────────────
  add('══ FRONT DESK ══')

  const guest = await db.guest.findFirst({
    where: { ...P, firstName: 'Verify' },
    include: { reservations: { orderBy: { createdAt: 'desc' }, take: 2 } },
  })
  add(`Guest "Verify Testguest": ${guest ? `FOUND id=${guest.id.slice(-6)} title=${guest.title} phone=${guest.phone} vatPan=${guest.vatPanNumber} category=${guest.category}` : 'MISSING!'}`)

  const res = guest?.reservations[0]
  if (res) {
    add(`Reservation: resNo=${res.reservationNumber} conf=${res.confirmationNo} status=${res.status} room=${res.roomId?.slice(-6) ?? '-'} in=${res.checkIn.toISOString().slice(0, 10)} out=${res.checkOut.toISOString().slice(0, 10)} rate=${res.roomRate} total=${res.totalAmount} paid=${res.paidAmount} payStatus=${res.paymentStatus}`)
  } else {
    add('Reservation: MISSING!')
  }

  if (res) {
    const folio = await db.folio.findFirst({
      where: { reservationId: res.id },
      include: { transactions: true, payments: true },
    })
    if (folio) {
      const sum = folio.transactions.reduce((s, t) => s + t.amount, 0)
      add(`Folio: id=${folio.id.slice(-6)} type=${folio.folioType} status=${folio.status} balance=${folio.balance} txns=${folio.transactions.length} sumCharges=${sum} payments=${folio.payments.length}`)
      for (const t of folio.transactions.slice(0, 6)) {
        add(`   txn: [${t.transactionType}] ${t.description.slice(0, 45)} amt=${t.amount} tax=${t.taxAmount} total=${t.totalAmount} ref=${t.reference?.slice(0, 24) ?? '-'}`)
      }
    } else add('Folio: MISSING!')
  }

  // ── 2. POS ───────────────────────────────────────────────────
  add('══ POS ══')
  const order = await db.posOrder.findFirst({
    where: { ...P, billNo: '82XQU8Q9' },
    include: { items: { include: { menuItem: true } }, payments: true },
  })
  if (order) {
    add(`PosOrder: bill=#${order.billNo} status=${order.status} payStatus=${order.paymentStatus} tax=${order.taxAmount} svc=${order.serviceCharge} total=${order.totalAmount} items=${order.items.length} table=T${order.tableNumber} settledAt=${order.settledAt?.toISOString().slice(11, 16) ?? '-'} settledBy=${order.settledBy}`)
    for (const it of order.items) add(`   item: ${it.menuItem?.name} x${it.quantity} = ${it.totalPrice}`)
    for (const p of order.payments) add(`   payment: ${p.method} ${p.amount} tendered=${p.tenderedAmount ?? '-'} change=${p.changeAmount ?? '-'} ref=${p.referenceNo ?? '-'}`)
  } else {
    const recent = await db.posOrder.findMany({ where: P, orderBy: { createdAt: 'desc' }, take: 3, include: { payments: true } })
    add('PosOrder bill 82XQU8Q9: NOT FOUND — recent orders:')
    for (const o of recent) add(`   recent: bill=#${o.billNo} status=${o.status} total=${o.totalAmount} pays=${o.payments.length} at=${o.createdAt.toISOString().slice(11, 16)}`)
  }

  // ── 3. ROOMS ─────────────────────────────────────────────────
  add('══ ROOMS ══')
  const room125 = await db.room.findFirst({ where: { ...P, number: '125' } })
  if (room125) {
    add(`Room 125: status=${room125.status} (expected vacant_clean) floor=${room125.floor} wing=${room125.wing}`)
  }

  const ratePostings = await db.roomRatePosting.findMany({
    where: { roomId: room125?.id },
    orderBy: { createdAt: 'desc' },
    take: 3,
  }).catch(() => [])
  if (ratePostings.length) {
    for (const rp of ratePostings) {
      add(`   ratePosting: date=${rp.postingDate?.toISOString().slice(0, 10) ?? '-'} rate=${rp.roomRate} tax=${rp.taxAmount} svc=${rp.serviceCharge} status=${rp.status ?? '-'} ref=${rp.reference?.slice(0, 24) ?? '-'}`)
    }
  } else add('   ratePostings: none found for room 125')

  // ── 4. HOUSEKEEPING ──────────────────────────────────────────
  add('══ HOUSEKEEPING ══')
  const task = await db.hkTask.findFirst({
    where: { ...P, roomId: room125?.id },
    orderBy: { createdAt: 'desc' },
  })
  if (task) {
    add(`HkTask room125: status=${task.status} priority=${task.priority} type=${task.taskType} scheduled=${task.scheduledTime?.toISOString().slice(11, 16) ?? '-'} completed=${task.completedTime?.toISOString().slice(11, 16) ?? '-'} assignedTo=${task.assignedTo ?? '-'}`)
  } else {
    add('HkTask room125: MISSING!')
  }

  console.log(out.join('\n'))
}

main().catch(e => { console.error('VERIFY FAILED:', e); process.exit(1) }).finally(() => db.$disconnect())
