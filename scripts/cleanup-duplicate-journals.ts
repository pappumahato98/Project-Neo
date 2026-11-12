/**
 * One-off cleanup: remove duplicate journal entries created when the
 * sync-sales backfill re-posted folio transactions that were ALREADY
 * journaled by the rate-posting batch journal and the POS settle-time
 * room-charge journal (before the journalEntryId linking fix).
 *
 * What it does:
 *   1. Finds rate-posting folio transactions (reference 'tmp-…') whose
 *      backfill journals duplicate the batch "Room charges for N night(s)"
 *      journal — deletes the duplicates and links the txns to the batch.
 *   2. Finds POS room-charge folio transactions (reference 'POS-…') with a
 *      matching POS-ROOM journal — deletes the duplicate front_desk journal
 *      and links the txn to the POS-ROOM journal.
 *   3. Reports anything left unlinked for manual review.
 *
 * Usage: bun scripts/cleanup-duplicate-journals.ts
 */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

async function main() {
  let deleted = 0
  let linked = 0

  // ── 1. POS room-charge folio txns: link to POS-ROOM journal ──
  const posTxns = await db.folioTransaction.findMany({
    where: { reference: { startsWith: 'POS-' }, isVoided: false },
    select: { id: true, reference: true, folioId: true, journalEntryId: true },
  })
  for (const txn of posTxns) {
    const suffix = txn.reference!.slice(4)
    const posJournal = await db.journalEntry.findFirst({
      where: {
        sourceModule: 'pos',
        OR: [{ reference: txn.reference! }, { reference: `POS-ROOM-${suffix}` }],
      },
      select: { id: true },
    })
    if (!posJournal) continue // no settle-time journal — backfill post is legit
    if (txn.journalEntryId === posJournal.id) continue // already linked

    // delete the duplicate front_desk journal the backfill created for it
    if (txn.journalEntryId) {
      const dup = await db.journalEntry.findUnique({
        where: { id: txn.journalEntryId },
        select: { id: true, sourceModule: true },
      })
      if (dup && dup.sourceModule === 'front_desk') {
        // lines cascade-delete with the entry (onDelete: Cascade)
        await db.journalEntry.delete({ where: { id: dup.id } })
        deleted++
        console.log(`deleted duplicate journal ${dup.id} for ${txn.reference}`)
      }
    }
    await db.folioTransaction.update({
      where: { id: txn.id },
      data: { journalEntryId: posJournal.id },
    })
    linked++
    console.log(`linked ${txn.reference} → POS journal ${posJournal.id}`)
  }

  // ── 2. Rate-posting txns (reference 'tmp-…'): dedupe against the batch ──
  // The rate-posting route creates ONE batch journal per posting action
  // (revenue-line narration contains 'night(s)') covering the room-charge
  // txns. The backfill re-posted those room txns individually (narration =
  // 'Room Charge - …') — those per-txn journals are duplicates: delete them
  // and link the txns to the batch journal. Service-charge / tourism-fee
  // txns are NOT covered by the old batch journal — their backfill journals
  // are their only journals, so they stay as they are.
  const tmpTxns = await db.folioTransaction.findMany({
    where: { reference: { startsWith: 'tmp-' }, isVoided: false },
    select: { id: true, reference: true, folioId: true, journalEntryId: true, description: true },
    orderBy: { createdAt: 'asc' },
  })
  const folioIds = [...new Set(tmpTxns.map((t) => t.folioId))]
  for (const fid of folioIds) {
    // batch journal for this folio (posted by the rate-posting route)
    const candidates = await db.journalEntry.findMany({
      where: { sourceModule: 'front_desk', sourceId: fid },
      include: { lines: { select: { id: true, narration: true } } },
      orderBy: { createdAt: 'asc' },
    })
    const batch = candidates.find((j) =>
      j.lines.some((l) => (l.narration || '').includes('night(s)')),
    )
    if (!batch) continue // no batch journal — per-txn journals are the only ones

    const perTxnDupes = candidates.filter((j) =>
      j.id !== batch.id &&
      j.lines.some((l) => (l.narration || '').startsWith('Room Charge -')),
    )
    for (const dup of perTxnDupes) {
      // move any linked room txns to the batch journal, then delete the dup
      await db.folioTransaction.updateMany({
        where: { journalEntryId: dup.id },
        data: { journalEntryId: batch.id },
      })
      await db.journalEntry.delete({ where: { id: dup.id } })
      deleted++
      linked++
      console.log(`deleted rate-posting duplicate journal ${dup.id} (folio ${fid})`)
    }
  }

  // ── 3. Report remaining unlinked txns (they keep their backfill journals) ──
  const unlinked = await db.folioTransaction.count({
    where: { journalEntryId: null, isVoided: false },
  })
  const totalJournals = await db.journalEntry.count()
  console.log(`\nDone. deleted: ${deleted}, linked: ${linked}`)
  console.log(`unlinked txns (legit — awaiting backfill): ${unlinked}`)
  console.log(`total journals now: ${totalJournals}`)
}

main()
  .catch((e) => { console.error(e); process.exit(1) })
  .finally(() => db.$disconnect())
