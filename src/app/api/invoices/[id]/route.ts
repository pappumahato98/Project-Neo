import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth, getClientIp } from '@/lib/security/auth-helpers'
import { cancelInvoice } from '@/lib/nepal-compliance/invoice-rules'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET: Single invoice with line items ──────────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

    const propertyId = await resolvePropertyId(request)

    try {
    const { id } = await params

    const invoice = await db.invoice.findFirst({ where: { id, propertyId },
      include: {
        lineItems: {
          orderBy: { createdAt: 'asc' },
        },
      },
    })

    if (!invoice) {
      return cachedError('Invoice not found', 404)
    }

    return cachedJson(invoice, request, { tier: 'long' })
  } catch (error) {
    console.error('Invoice GET by ID error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch invoice', 500, msg.substring(0, 300))
  }
}

// ─── PATCH: Update single invoice ──────────────────────────────────────
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

    const propertyId = await resolvePropertyId(request)

    try {
    const { id } = await params
    const body = await request.json()
    const { status, paidAmount, notes, dueDate, vendorName, customerName, lineItems } = body

    const validStatuses = ['Draft', 'Sent', 'Paid', 'Partially Paid', 'Overdue', 'Cancelled']
    if (status && !validStatuses.includes(status)) {
      return cachedError(`Invalid status. Must be one of: ${validStatuses.join(', ')}`, 400)
    }

    // IRD compliance: cancellation must go through the compliant route so a
    // mandatory reason is captured and the cancellation is audit-logged.
    if (status === 'Cancelled') {
      return cachedError(
        'Direct cancellation is blocked per IRD compliance rules. Use POST /api/nepal-compliance/invoice-cancel with a mandatory reason.',
        400,
      )
    }

    const current = await db.invoice.findFirst({ where: { id, propertyId },
      include: { lineItems: true },
    })
    if (!current) {
      return cachedError('Invoice not found', 404)
    }

    if (current.status === 'Cancelled') {
      return cachedError('Cannot update a cancelled invoice', 400)
    }

    const data: Prisma.InvoiceUpdateInput = {}
    if (notes !== undefined) data.notes = notes || null
    if (dueDate !== undefined) data.dueDate = dueDate ? new Date(dueDate) : null
    if (vendorName !== undefined) data.vendorName = vendorName || null
    if (customerName !== undefined) data.customerName = customerName || null

    // Handle line items replacement
    if (lineItems && Array.isArray(lineItems) && lineItems.length > 0) {
      const processedLines = lineItems.map((item: { description: string; quantity: number; unitPrice: number; taxRate?: number }) => {
        const qty = parseFloat(String(item.quantity))
        const price = parseFloat(String(item.unitPrice))
        const taxRate = parseFloat(String(item.taxRate || 0))
        const lineSubtotal = qty * price
        const lineTax = lineSubtotal * taxRate / 100
        return {
          // Stamp explicitly — InvoiceLineItem's schema default ('prop-001')
          // violates the Property FK in production (prod 23503). Critical
          // here: old lines are deleted below BEFORE this create runs.
          propertyId,
          description: item.description,
          quantity: qty,
          unitPrice: price,
          taxRate,
          totalAmount: Math.round((lineSubtotal + lineTax) * 100) / 100,
        }
      })

      const newSubtotal = processedLines.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0)
      const newTaxAmount = processedLines.reduce(
        (sum, item) => sum + item.quantity * item.unitPrice * item.taxRate / 100,
        0,
      )
      data.subtotal = Math.round(newSubtotal * 100) / 100
      data.taxAmount = Math.round(newTaxAmount * 100) / 100
      data.totalAmount = Math.round((newSubtotal + newTaxAmount) * 100) / 100

      await db.invoiceLineItem.deleteMany({ where: { invoiceId: id } })
      data.lineItems = { create: processedLines }
    }

    // Handle status transitions
    if (status !== undefined) {
      data.status = status

      if (status === 'Paid') {
        data.paidAmount = current.totalAmount
        await createPaymentJournalEntry(current, `${auth.user.firstName} ${auth.user.lastName}`.trim() || 'System', propertyId)
      } else if (status === 'Partially Paid' && paidAmount !== undefined) {
        data.paidAmount = parseFloat(paidAmount)
      } else if (status === 'Sent' && current.status !== 'Draft') {
        return cachedError('Only Draft invoices can be sent', 400)
      }
    }

    const record = await db.invoice.update({
      where: { id },
      data,
      include: { lineItems: true },
    })

    afterMutation('accounting')
    broadcastEvent('invoice:updated', record)
    return NextResponse.json(record, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Invoice PATCH by ID error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update invoice', 500, msg.substring(0, 300))
  }
}

// ─── DELETE: Cancel invoice (IRD-compliant — reason required)─────────────────────────────────────────────
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  // Cancellation is a sensitive compliance action — same role gate as the
  // dedicated /api/nepal-compliance/invoice-cancel route.
  const auth = await requireAuth(request, ['admin', 'manager', 'gm'])
  if (auth instanceof NextResponse) return auth

    const propertyId = await resolvePropertyId(request)

    try {
    const { id } = await params

    const current = await db.invoice.findFirst({ where: { id, propertyId } })
    if (!current) {
      return cachedError('Invoice not found', 404)
    }

    if (current.status === 'Cancelled') {
      return cachedError('Invoice is already cancelled', 400)
    }

    if (current.status === 'Paid') {
      return cachedError('Cannot cancel a paid invoice. Create a credit note instead.', 400)
    }

    // IRD compliance: a cancellation reason is mandatory. Accept it from the
    // JSON body or the ?reason= query parameter.
    let reason = ''
    try {
      const body = await request.json()
      if (body && typeof body.reason === 'string') reason = body.reason
    } catch {
      // No JSON body — fall through to the query parameter.
    }
    if (!reason) {
      reason = new URL(request.url).searchParams.get('reason') ?? ''
    }
    if (!reason.trim()) {
      return cachedError(
        'A cancellation reason is mandatory per IRD compliance rules. Send { "reason": "…" } in the request body or ?reason=… — or use POST /api/nepal-compliance/invoice-cancel.',
        400,
      )
    }

    // Delegate to the IRD-compliant engine: stamps the [CANCELLED] note and
    // writes the compliance audit-trail entry (never a hard delete).
    const userName = `${auth.user.firstName} ${auth.user.lastName}`.trim() || 'System'
    const result = await cancelInvoice(
      id,
      reason.trim(),
      auth.user.userId,
      userName,
      getClientIp(request),
    )
    if (!result.success) {
      return cachedError(result.message, 400)
    }

    const record = await db.invoice.findFirst({
      where: { id, propertyId },
      include: { lineItems: true },
    })

    afterMutation('accounting')
    broadcastEvent('invoice:cancelled', record ?? { id, propertyId, status: 'Cancelled' })
    return NextResponse.json(record ?? current, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Invoice DELETE by ID error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to cancel invoice', 500, msg.substring(0, 300))
  }
}

// ─── Helper: Auto-create journal entry for invoice payment ─────────────
async function createPaymentJournalEntry(
  invoice: { id: string; type: string; totalAmount: number; invoiceNumber: string },
  userName: string,
  propertyId: string,
) {
  try {
    const isSales = invoice.type === 'sales' || invoice.type === 'debit_note'
    const cashAccount = await db.ledgerAccount.findFirst({
      where: { propertyId, code: '1100', active: true },
    })
    const cashFallback = cashAccount || (await db.ledgerAccount.findFirst({
      where: { propertyId, code: '1000', active: true },
    }))

    let drAccountId: string | null = null
    let crAccountId: string | null = null
    let drNarration = ''
    let crNarration = ''

    if (isSales) {
      drAccountId = cashFallback?.id || null
      const arAccount = await db.ledgerAccount.findFirst({
        where: { propertyId, code: '1200', active: true },
      })
      crAccountId = arAccount?.id || null
      drNarration = `Payment received for ${invoice.invoiceNumber}`
      crNarration = `AR settled for ${invoice.invoiceNumber}`
    } else {
      const apAccount = await db.ledgerAccount.findFirst({
        where: { propertyId, code: '2000', active: true },
      })
      drAccountId = apAccount?.id || null
      crAccountId = cashFallback?.id || null
      drNarration = `AP settled for ${invoice.invoiceNumber}`
      crNarration = `Payment made for ${invoice.invoiceNumber}`
    }

    if (!drAccountId || !crAccountId) {
      console.warn('Could not find accounts for auto journal entry on invoice payment')
      return
    }

    const amount = Math.round(invoice.totalAmount * 100) / 100

    await db.journalEntry.create({
      data: {
        propertyId,
        date: new Date(),
        description: `Invoice payment — ${invoice.invoiceNumber}`,
        reference: `JE-INV-PAY-${invoice.invoiceNumber}`,
        status: 'posted',
        sourceModule: 'invoice_payment',
        sourceId: invoice.id,
        createdBy: userName,
        postedBy: userName,
        postedAt: new Date(),
        lines: {
          // Explicit propertyId per line — the 'prop-001' schema default
          // breaks the FK on deployments with a different property id.
          create: [
            { propertyId, accountId: drAccountId, debit: amount, credit: 0, narration: drNarration },
            { propertyId, accountId: crAccountId, debit: 0, credit: amount, narration: crNarration },
          ],
        },
      },
    })
  } catch (err) {
    console.error('Failed to auto-create payment journal entry:', err)
  }
}
