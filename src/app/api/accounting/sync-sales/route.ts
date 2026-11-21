import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { postPosSettlement, postRoomRevenue, postFolioCharge } from '@/lib/accounting/auto-post'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * /api/accounting/sync-sales
 *
 * GET  — "Sales — POS + Front Desk" aggregates for the financial dashboard.
 *        Computed DIRECTLY from posOrder / folioTransaction rows so the card
 *        never depends on the accounting journals being initialized.
 *
 * POST — Idempotent backfill: re-posts historical POS settlements and folio
 *        charges into the general ledger for the active property. Safe to run
 *        repeatedly — every source row is checked for an existing journal
 *        entry before posting.
 */

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

// ─────────────────────────────────────────────────────────────────────────────
// GET — today + month-to-date sales aggregates (journal-independent)
// ─────────────────────────────────────────────────────────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

  try {
    const propertyId = await resolvePropertyId(req)

    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1)

    const posWhere = (from: Date, to: Date) => ({
      propertyId,
      status: 'closed' as const,
      // complimentary orders are gifts — not sales
      paymentStatus: { not: 'complimentary' },
      settledAt: { gte: from, lt: to },
    })

    const [posToday, posMonth, fdToday, fdMonth] = await Promise.all([
      db.posOrder.findMany({
        where: posWhere(startOfToday, endOfToday),
        select: { totalAmount: true, paymentStatus: true },
      }),
      db.posOrder.findMany({
        where: posWhere(startOfMonth, endOfMonth),
        select: { totalAmount: true, paymentStatus: true },
      }),
      db.folioTransaction.aggregate({
        _sum: { totalAmount: true },
        where: { propertyId, isVoided: false, createdAt: { gte: startOfToday, lt: endOfToday } },
      }),
      db.folioTransaction.aggregate({
        _sum: { totalAmount: true },
        where: { propertyId, isVoided: false, createdAt: { gte: startOfMonth, lt: endOfMonth } },
      }),
    ])

    const posSplit = (orders: Array<{ totalAmount: number; paymentStatus: string }>) => {
      let direct = 0
      let toRoom = 0
      for (const o of orders) {
        // room-charge orders were posted to a guest folio — they are counted
        // in the front-desk folio figure below instead of POS direct.
        if (o.paymentStatus === 'room_charge') toRoom += o.totalAmount
        else direct += o.totalAmount
      }
      return { direct: round2(direct), toRoom: round2(toRoom) }
    }

    const todayPos = posSplit(posToday)
    const monthPos = posSplit(posMonth)
    const todayFrontDesk = round2(fdToday._sum.totalAmount ?? 0)
    const monthFrontDesk = round2(fdMonth._sum.totalAmount ?? 0)

    // Total = POS direct + folio charges (folio charges already include
    // room-charged POS orders, so posToRoom is informational only — adding
    // it would double count).
    return cachedJson(
      {
        today: {
          posDirect: todayPos.direct,
          posToRoom: todayPos.toRoom,
          frontDesk: todayFrontDesk,
          total: round2(todayPos.direct + todayFrontDesk),
        },
        month: {
          posDirect: monthPos.direct,
          posToRoom: monthPos.toRoom,
          frontDesk: monthFrontDesk,
          total: round2(monthPos.direct + monthFrontDesk),
        },
      },
      req,
      { tier: 'short' },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    const msg = error instanceof Error ? error.message : String(error)
    console.error('Sync-sales GET error:', msg)
    return cachedError('Failed to fetch sales aggregates', 500, msg.substring(0, 200))
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// POST — idempotent backfill of POS + front desk sales into journals
// ─────────────────────────────────────────────────────────────────────────────
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  const auth = await requireAuth(req, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

  try {
    const propertyId = await resolvePropertyId(req)

    // The posting engine resolves accounts by code — without a chart of
    // accounts every post silently no-ops, so fail fast with a clear hint.
    const accountCount = await db.ledgerAccount.count({ where: { propertyId } })
    if (accountCount === 0) {
      return cachedError('Chart of accounts not initialized — run "Initialize" on the dashboard first', 400)
    }

    const postedBy = `Backfill (${auth.user.firstName} ${auth.user.lastName})`.trim()

    let posOrdersPosted = 0
    let folioTransactionsPosted = 0
    let skipped = 0

    // ── 1. Backfill POS orders (status closed, non-complimentary) ──
    const closedOrders = await db.posOrder.findMany({
      where: {
        propertyId,
        status: 'closed',
        paymentStatus: { not: 'complimentary' },
      },
      include: {
        outlet: { select: { name: true, code: true } },
        payments: { where: { status: 'completed' } },
      },
      orderBy: { settledAt: 'asc' },
      take: 1000,
    })

    // Dedupe: skip orders that already have a 'pos' journal (sourceId = orderId)
    const existingPosJournals = await db.journalEntry.findMany({
      where: {
        propertyId,
        sourceModule: 'pos',
        sourceId: { in: closedOrders.map((o) => o.id) },
      },
      select: { sourceId: true },
    })
    const alreadyPostedOrderIds = new Set(existingPosJournals.map((j) => j.sourceId))

    for (const order of closedOrders) {
      if (alreadyPostedOrderIds.has(order.id)) {
        skipped++
        continue
      }

      const outletName = order.outlet?.name ?? 'Outlet'
      const outletCode = order.outlet?.code ?? undefined

      // Direct (non-room-charge) payments only — room charges are posted
      // through the folio flow (their folioTransaction is backfilled below).
      let payments = order.payments
        .filter((p) => p.method !== 'room_charge')
        .map((p) => ({
          method: p.method,
          amount: p.amount,
          reference:
            p.method === 'card' ? [p.cardType, p.cardLast4].filter(Boolean).join(' • ')
            : p.method === 'wallet_bank' ? p.provider
            : p.method === 'credit' ? p.customerName
            : undefined,
        }))

      // Legacy/seeded orders have no PosPayment rows — synthesize one line
      // from the order's paymentStatus so the sale still reaches the ledger.
      if (payments.length === 0 && order.paymentStatus && order.paymentStatus !== 'room_charge') {
        const methodByStatus: Record<string, string> = {
          paid_cash: 'cash',
          paid_card: 'card',
          paid_wallet: 'wallet_bank',
          paid_credit: 'credit',
          paid_split: 'cash',
        }
        payments = [{ method: methodByStatus[order.paymentStatus] ?? 'cash', amount: order.totalAmount }]
      }

      const directTotal = round2(payments.reduce((s, p) => s + p.amount, 0))
      if (directTotal <= 0) {
        skipped++ // room-charge-only order — covered by the folio backfill
        continue
      }

      // Split net/VAT proportionally when only part of the order was paid
      // directly (rest charged to the room) so the entry stays balanced.
      const grand = round2(order.totalAmount)
      const ratio = grand > 0 ? directTotal / grand : 1
      const tax = round2(order.taxAmount * ratio)
      const net = round2(directTotal - tax)

      const result = await postPosSettlement({
        orderId: order.id,
        outletName,
        outletCode,
        payments,
        amount: net,
        taxAmount: tax,
        postedBy,
        propertyId,
      })
      if (result.success && result.entryId) posOrdersPosted++
      else skipped++
    }

    // ── 2. Backfill folio transactions (not voided, never linked) ──
    const pendingTxns = await db.folioTransaction.findMany({
      where: { propertyId, isVoided: false, journalEntryId: null },
      include: {
        folio: { select: { reservationId: true, guest: { select: { firstName: true, lastName: true } } } },
      },
      orderBy: { createdAt: 'asc' },
      take: 1000,
    })

    for (const txn of pendingTxns) {
      // POS room charges: if the POS side already posted a journal for this
      // order (postPosRoomCharge at settle time), link it instead of posting
      // a duplicate entry.
      if (txn.reference && txn.reference.startsWith('POS-')) {
        // The folio txn reference is `POS-<orderIdPrefix>` while the
        // settle-time journal reference is `POS-ROOM-<orderIdPrefix>` —
        // match BOTH spellings (exact match alone silently double-posted
        // every room-charged POS order).
        const suffix = txn.reference.slice(4) // after 'POS-'
        const existingPosEntry = await db.journalEntry.findFirst({
          where: {
            propertyId,
            sourceModule: 'pos',
            OR: [
              { reference: txn.reference },
              { reference: `POS-ROOM-${suffix}` },
            ],
          },
          select: { id: true },
        })
        if (existingPosEntry) {
          await db.folioTransaction.update({
            where: { id: txn.id },
            data: { journalEntryId: existingPosEntry.id },
          }).catch(() => {})
          skipped++
          continue
        }
      }

      const guestName = txn.folio?.guest
        ? `${txn.folio.guest.firstName} ${txn.folio.guest.lastName}`.trim()
        : 'Guest'
      const postedByTxn = txn.postedBy || 'System'

      const result = txn.transactionType === 'room'
        ? await postRoomRevenue({
            folioId: txn.folioId,
            reservationId: txn.folio?.reservationId ?? undefined,
            guestName,
            amount: txn.amount,
            taxAmount: txn.taxAmount,
            description: txn.description,
            postedBy: postedByTxn,
            propertyId,
          })
        : await postFolioCharge({
            folioId: txn.folioId,
            guestName,
            transactionType: txn.transactionType,
            amount: txn.amount,
            taxAmount: txn.taxAmount,
            description: txn.description,
            outlet: txn.outlet,
            postedBy: postedByTxn,
            propertyId,
          })

      if (result.success && result.entryId) {
        // Link the transaction to its journal entry for reversal tracking
        await db.folioTransaction.update({
          where: { id: txn.id },
          data: { journalEntryId: result.entryId },
        }).catch(() => {})
        folioTransactionsPosted++
      } else {
        skipped++
      }
    }

    if (posOrdersPosted > 0 || folioTransactionsPosted > 0) {
      afterMutation('accounting')
    }

    return NextResponse.json(
      { ok: true, posOrdersPosted, folioTransactionsPosted, skipped },
      { headers: clearCacheHeaders() },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    const msg = error instanceof Error ? error.message : String(error)
    console.error('Sync-sales POST error:', msg)
    return cachedError('Failed to backfill sales to journals', 500, msg.substring(0, 200))
  }
}
