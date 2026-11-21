import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError } from '@/lib/api-response'
import { db, resolvePropertyId } from '@/lib/db'
import { withModuleResilience } from '@/lib/resilience/guard'

// Payment method labels for display
const METHOD_LABELS: Record<string, string> = {
  cash: 'Cash',
  card: 'Card Pay',
  bank_transfer: 'Bank Transfer',
  cheque: 'Cheque',
  city_ledger: 'City Ledger',
  voucher: 'Voucher',
  gift_card: 'Gift Card',
  foreign_currency: 'Foreign Currency',
}

// Card type labels
const CARD_TYPE_LABELS: Record<string, string> = {
  visa: 'Visa',
  mastercard: 'MasterCard',
  amex: 'American Express',
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params

    // Get the shift to know the time window
    const shift = await db.cashierShift.findUnique({ where: { id } })
    if (!shift) return cachedError('Shift not found', 404)
    if (shift.propertyId !== propertyId) return cachedError('Shift not found', 404)

    const startDate = shift.startDate
    const endDate = shift.endDate ?? new Date()

    // Fetch all payments in this shift's time window (property-scoped —
    // the missing propertyId filter previously leaked payments across
    // tenants into this breakdown)
    const payments = await db.folioPayment.findMany({
      where: {
        propertyId,
        createdAt: { gte: startDate, lte: endDate },
        status: 'completed',
      },
      select: {
        paymentMethod: true,
        amount: true,
        cardType: true,
        reference: true,
      },
    })

    // POS outlet payments in the same window (cash / card / wallet /
    // credit — room_charge excluded: it is a folio charge, not a payment)
    const posPayments = await db.posPayment.findMany({
      where: {
        propertyId,
        createdAt: { gte: startDate, lte: endDate },
        status: 'completed',
        method: { not: 'room_charge' },
      },
      select: {
        method: true,
        amount: true,
        cardType: true,
        provider: true,
      },
    })

    // Fetch all transactions in this shift's time window
    const transactions = await db.folioTransaction.findMany({
      where: {
        propertyId,
        createdAt: { gte: startDate, lte: endDate },
      },
      select: {
        transactionType: true,
        amount: true,
        totalAmount: true,
        description: true,
        outlet: true,
      },
    })

    // ── Build payment breakdown ──────────────────────────────

    // Unified payment rows: front-desk folio payments + POS outlet payments
    // (cash / card / wallet / credit) mapped onto the same method buckets
    // the breakdown UI renders, so POS money shows in the cashier shift.
    interface UnifiedPayment {
      method: string
      amount: number
      label: string
    }
    const allPayments: UnifiedPayment[] = [
      ...payments.map((p) => ({
        method: p.paymentMethod,
        amount: p.amount,
        label: p.paymentMethod === 'card'
          ? (CARD_TYPE_LABELS[p.cardType || ''] || p.cardType || '')
          : (p.reference || ''),
      })),
      ...posPayments.map((p) => ({
        method:
          p.method === 'wallet_bank' ? 'bank_transfer'
          : p.method === 'credit' ? 'city_ledger'
          : p.method,
        amount: p.amount,
        label: p.provider || (p.method === 'card' ? (CARD_TYPE_LABELS[p.cardType || ''] || p.cardType || '') : ''),
      })),
    ]

    // Cash
    const cashPayments = allPayments.filter((p) => p.method === 'cash')
    const cashTotal = cashPayments.reduce((s, p) => s + p.amount, 0)

    // Cheque
    const chequePayments = allPayments.filter((p) => p.method === 'cheque')
    const chequeTotal = chequePayments.reduce((s, p) => s + p.amount, 0)

    // Bank Transfer - group by reference (bank name)
    const bankPayments = allPayments.filter((p) => p.method === 'bank_transfer')
    const bankMap = new Map<string, { count: number; amount: number }>()
    for (const p of bankPayments) {
      const bankName = p.label || 'Other Bank'
      const existing = bankMap.get(bankName) ?? { count: 0, amount: 0 }
      existing.count += 1
      existing.amount += p.amount
      bankMap.set(bankName, existing)
    }
    const bankTotal = bankPayments.reduce((s, p) => s + p.amount, 0)

    // Wallet - group by reference (wallet name)
    const walletPayments = allPayments.filter((p) =>
      ['voucher', 'gift_card'].includes(p.method)
    )
    const walletMap = new Map<string, { count: number; amount: number }>()
    for (const p of walletPayments) {
      const walletName = p.label || METHOD_LABELS[p.method] || p.method
      const existing = walletMap.get(walletName) ?? { count: 0, amount: 0 }
      existing.count += 1
      existing.amount += p.amount
      walletMap.set(walletName, existing)
    }
    const walletTotal = walletPayments.reduce((s, p) => s + p.amount, 0)

    // Card Pay - group by cardType (bank/network)
    const cardPayments = allPayments.filter((p) => p.method === 'card')
    const cardMap = new Map<string, { count: number; amount: number }>()
    for (const p of cardPayments) {
      const cardName = p.label || 'Other Card'
      const existing = cardMap.get(cardName) ?? { count: 0, amount: 0 }
      existing.count += 1
      existing.amount += p.amount
      cardMap.set(cardName, existing)
    }
    const cardTotal = cardPayments.reduce((s, p) => s + p.amount, 0)

    // Others (city_ledger, foreign_currency)
    const otherMethods = new Set(['cash', 'card', 'bank_transfer', 'cheque', 'voucher', 'gift_card'])
    const otherPayments = allPayments.filter((p) => !otherMethods.has(p.method))
    const otherMap = new Map<string, { count: number; amount: number }>()
    for (const p of otherPayments) {
      const label = METHOD_LABELS[p.method] || p.method
      const existing = otherMap.get(label) ?? { count: 0, amount: 0 }
      existing.count += 1
      existing.amount += p.amount
      otherMap.set(label, existing)
    }
    const otherTotal = otherPayments.reduce((s, p) => s + p.amount, 0)

    // Transaction breakdown by type
    const txnTypeMap = new Map<string, { count: number; amount: number; total: number }>()
    for (const t of transactions) {
      const existing = txnTypeMap.get(t.transactionType) ?? { count: 0, amount: 0, total: 0 }
      existing.count += 1
      existing.amount += t.amount
      existing.total += t.totalAmount
      txnTypeMap.set(t.transactionType, existing)
    }

    const breakdown = {
      cash: { count: cashPayments.length, amount: cashTotal },
      cheque: { count: chequePayments.length, amount: chequeTotal },
      bank: {
        total: bankTotal,
        count: bankPayments.length,
        details: Array.from(bankMap.entries()).map(([name, data]) => ({
          name,
          count: data.count,
          amount: data.amount,
        })),
      },
      wallet: {
        total: walletTotal,
        count: walletPayments.length,
        details: Array.from(walletMap.entries()).map(([name, data]) => ({
          name,
          count: data.count,
          amount: data.amount,
        })),
      },
      card: {
        total: cardTotal,
        count: cardPayments.length,
        details: Array.from(cardMap.entries()).map(([name, data]) => ({
          name,
          count: data.count,
          amount: data.amount,
        })),
      },
      others: {
        total: otherTotal,
        count: otherPayments.length,
        details: Array.from(otherMap.entries()).map(([name, data]) => ({
          name,
          count: data.count,
          amount: data.amount,
        })),
      },
      transactions: Array.from(txnTypeMap.entries()).map(([type, data]) => ({
        type,
        count: data.count,
        amount: data.amount,
        total: data.total,
      })),
      grandTotal: allPayments.reduce((s, p) => s + p.amount, 0),
      totalTxnCount: transactions.length,
      totalPayCount: allPayments.length,
    }

    return cachedJson({ breakdown }, request, { tier: 'short' })
  } catch (error) {
    console.error('Cashier breakdown error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch breakdown', 500, msg.substring(0, 300))
  }
}
