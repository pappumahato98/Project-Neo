import { NextRequest, NextResponse } from 'next/server'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET: List invoices with filters and stats ─────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

    const propertyId = await resolvePropertyId(request)

    try {
    const { searchParams } = new URL(request.url)
    const status = searchParams.get('status')
    const type = searchParams.get('type')
    const search = searchParams.get('search')?.trim()
    const startDate = searchParams.get('startDate')
    const endDate = searchParams.get('endDate')
    const wantDashboard = searchParams.get('dashboard') === 'true'

    // `dashboard` changes the response shape (aggregates vs list) — it must
    // be part of the cache key or the dashboard request could be served a
    // cached plain list (same class of bug as the reservations date filters)
    const cacheKey = `invoices:list:${status || ''}:${type || ''}:${search || ''}:${startDate || ''}:${endDate || ''}:${wantDashboard ? 'dash' : ''}`

    const data = await getOrSet(propertyCacheKey(cacheKey, propertyId), async () => {
      const where: Prisma.InvoiceWhereInput = { propertyId }
      if (status) where.status = status
      if (type) where.type = type
      if (search) {
        where.OR = [
          { invoiceNumber: { contains: search } },
          { customerName: { contains: search } },
          { vendorName: { contains: search } },
        ]
      }
      if (startDate || endDate) {
        where.date = {}
        if (startDate) where.date.gte = new Date(startDate)
        if (endDate) where.date.lte = new Date(endDate)
      }

      const invoices = await db.invoice.findMany({
        where,
        include: {
          lineItems: {
            orderBy: { createdAt: 'asc' },
          },
        },
        orderBy: { date: 'desc' },
        take: 200,
      })

      // Compute stats from all invoices matching the filter
      const allInvoices = await db.invoice.findMany({ where, take: 200 })
      const totalInvoices = allInvoices.length
      const totalAmount = allInvoices.reduce((sum, inv) => sum + inv.totalAmount, 0)
      const totalPaid = allInvoices.reduce((sum, inv) => sum + inv.paidAmount, 0)
      const totalOutstanding = totalAmount - totalPaid

      // Total overdue: invoices past due date and not paid
      const now = new Date()
      const overdueInvoices = allInvoices.filter(
        (inv) => inv.dueDate && new Date(inv.dueDate) < now && inv.status !== 'Paid' && inv.status !== 'Cancelled',
      )
      const totalOverdue = overdueInvoices.reduce((sum, inv) => sum + (inv.totalAmount - inv.paidAmount), 0)
      const overdueCount = overdueInvoices.length

      // Counts by type
      const countsByType: Record<string, number> = {}
      const byType: Record<string, { count: number; amount: number; paid: number }> = {}
      for (const inv of allInvoices) {
        countsByType[inv.type] = (countsByType[inv.type] || 0) + 1
        if (!byType[inv.type]) byType[inv.type] = { count: 0, amount: 0, paid: 0 }
        byType[inv.type].count++
        byType[inv.type].amount += inv.totalAmount
        byType[inv.type].paid += inv.paidAmount
      }
      // Round byType amounts
      for (const bt of Object.values(byType)) {
        bt.amount = Math.round(bt.amount * 100) / 100
        bt.paid = Math.round(bt.paid * 100) / 100
      }

      // Counts by status
      const countsByStatus: Record<string, number> = {}
      for (const inv of allInvoices) {
        countsByStatus[inv.status] = (countsByStatus[inv.status] || 0) + 1
      }

      return {
        invoices,
        stats: {
          totalInvoices,
          totalAmount,
          totalPaid,
          totalOutstanding,
          totalOverdue,
          overdueCount,
          countsByType,
          countsByStatus,
          byType,
        },
      }
    }, 120) // Cache for 120s

    // ── dashboard=true support ───────────────────────────────────
    if (wantDashboard) {
      const now = new Date()
      const allInvoices = await db.invoice.findMany({
        where: { propertyId, status: { notIn: ['Cancelled'] } },
        select: { type: true, dueDate: true, totalAmount: true, paidAmount: true, status: true },
        take: 200,
      })

      const DAY = 24 * 60 * 60 * 1000
      const pendingCount = allInvoices.filter((inv) => inv.status !== 'Paid').length
      const overdueInvoices = allInvoices.filter((inv) => inv.dueDate && new Date(inv.dueDate) < now && inv.status !== 'Paid')
      const overdueCount = overdueInvoices.length

      // AR Aging (sales invoices)
      const salesInvoices = allInvoices.filter((inv) => inv.type === 'sales' || inv.type === 'debit_note')
      const arAging = { current: 0, days31to60: 0, days61to90: 0, daysOver90: 0, total: 0 }
      for (const inv of salesInvoices) {
        const outstanding = inv.totalAmount - inv.paidAmount
        if (outstanding <= 0) continue
        arAging.total += outstanding
        if (!inv.dueDate) { arAging.current += outstanding; continue }
        const daysPastDue = Math.floor((now.getTime() - new Date(inv.dueDate).getTime()) / DAY)
        if (daysPastDue <= 0) arAging.current += outstanding
        else if (daysPastDue <= 30) arAging.current += outstanding // 1-30 days is still "current" for AR
        else if (daysPastDue <= 60) arAging.days31to60 += outstanding
        else if (daysPastDue <= 90) arAging.days61to90 += outstanding
        else arAging.daysOver90 += outstanding
      }

      // AP Aging (purchase invoices)
      const purchaseInvoices = allInvoices.filter((inv) => inv.type === 'purchase' || inv.type === 'credit_note')
      const apAging = { current: 0, days31to60: 0, days61to90: 0, daysOver90: 0, total: 0 }
      for (const inv of purchaseInvoices) {
        const outstanding = inv.totalAmount - inv.paidAmount
        if (outstanding <= 0) continue
        apAging.total += outstanding
        if (!inv.dueDate) { apAging.current += outstanding; continue }
        const daysPastDue = Math.floor((now.getTime() - new Date(inv.dueDate).getTime()) / DAY)
        if (daysPastDue <= 0) apAging.current += outstanding
        else if (daysPastDue <= 30) apAging.current += outstanding
        else if (daysPastDue <= 60) apAging.days31to60 += outstanding
        else if (daysPastDue <= 90) apAging.days61to90 += outstanding
        else apAging.daysOver90 += outstanding
      }

      // Round all aging values
      const roundAging = (aging: typeof arAging) => ({
        current: Math.round(aging.current * 100) / 100,
        days31to60: Math.round(aging.days31to60 * 100) / 100,
        days61to90: Math.round(aging.days61to90 * 100) / 100,
        daysOver90: Math.round(aging.daysOver90 * 100) / 100,
        total: Math.round(aging.total * 100) / 100,
      })

      return cachedJson({
        arAging: roundAging(arAging),
        apAging: roundAging(apAging),
        pendingCount,
        overdueCount,
      }, request, { tier: 'long' })
    }

    return cachedJson(data, request, { tier: 'long' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Invoices API GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch invoices', 500, msg.substring(0, 300))
  }
}

// ─── POST: Create invoice with line items ──────────────────────────────
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

    const propertyId = await resolvePropertyId(request)

    try {
    const body = await request.json()
    const { invoiceNumber, type, vendorName, customerName, date, dueDate, lineItems, notes, createdBy } = body

    // Validate required fields
    if (!type || !lineItems || !Array.isArray(lineItems) || lineItems.length === 0) {
      return cachedError('Missing required fields: type, lineItems (non-empty array)', 400)
    }

    if (!['sales', 'purchase', 'credit_note', 'debit_note'].includes(type)) {
      return cachedError('Invalid type. Must be sales, purchase, credit_note, or debit_note', 400)
    }

    // Validate line items
    for (const item of lineItems) {
      if (!item.description || item.quantity === undefined || item.unitPrice === undefined) {
        return cachedError('Each line item requires: description, quantity, unitPrice', 400)
      }
      if (item.quantity <= 0 || item.unitPrice < 0) {
        return cachedError('Line item quantity must be > 0 and unitPrice must be >= 0', 400)
      }
    }

    // Auto-generate invoice number if not provided: INV-YYYYMMDD-NNN
    let finalInvoiceNumber = invoiceNumber
    if (!finalInvoiceNumber) {
      const today = new Date()
      const dateStr = today.toISOString().slice(0, 10).replace(/-/g, '')
      const todayStart = new Date(today)
      todayStart.setHours(0, 0, 0, 0)
      const todayCount = await db.invoice.count({
        where: {
          propertyId,
          createdAt: { gte: todayStart },
        },
      })
      finalInvoiceNumber = `INV-${dateStr}-${String(todayCount + 1).padStart(3, '0')}`

      // Check uniqueness
      const exists = await db.invoice.findFirst({ where: { invoiceNumber: finalInvoiceNumber, propertyId } })
      if (exists) {
        finalInvoiceNumber = `INV-${dateStr}-${String(todayCount + 2).padStart(3, '0')}`
      }
    } else {
      // Verify uniqueness of provided number
      const exists = await db.invoice.findFirst({ where: { invoiceNumber: finalInvoiceNumber, propertyId } })
      if (exists) {
        return cachedError('Invoice number already exists', 409)
      }
    }

    // Calculate subtotal, tax, total from line items
    const processedLines = lineItems.map((item: { description: string; quantity: number; unitPrice: number; taxRate?: number }) => {
      const qty = parseFloat(String(item.quantity))
      const price = parseFloat(String(item.unitPrice))
      const taxRate = parseFloat(String(item.taxRate || 0))
      const lineSubtotal = qty * price
      const lineTax = lineSubtotal * taxRate / 100
      const lineTotal = lineSubtotal + lineTax
      return {
        // Stamp explicitly — InvoiceLineItem's schema default ('prop-001')
        // violates the Property FK in production (prod 23503).
        propertyId,
        description: item.description,
        quantity: qty,
        unitPrice: price,
        taxRate,
        totalAmount: Math.round(lineTotal * 100) / 100,
      }
    })

    const subtotal = processedLines.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0)
    const taxAmount = processedLines.reduce(
      (sum, item) => sum + item.quantity * item.unitPrice * item.taxRate / 100,
      0,
    )
    const totalAmount = subtotal + taxAmount

    const record = await db.invoice.create({
      data: {
        propertyId,
        invoiceNumber: finalInvoiceNumber,
        type,
        vendorName: vendorName || null,
        customerName: customerName || null,
        date: date ? new Date(date) : new Date(),
        dueDate: dueDate ? new Date(dueDate) : null,
        subtotal: Math.round(subtotal * 100) / 100,
        taxAmount: Math.round(taxAmount * 100) / 100,
        totalAmount: Math.round(totalAmount * 100) / 100,
        paidAmount: 0,
        status: 'Draft',
        notes: notes || null,
        createdBy: createdBy || null,
        lineItems: {
          create: processedLines,
        },
      },
      include: { lineItems: true },
    })

    afterMutation('accounting')
    broadcastEvent('invoice:created', record)
    return NextResponse.json(record, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Invoices API POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create invoice', 500, msg.substring(0, 300))
  }
}

// ─── PATCH: Update invoice with status transitions ─────────────────────
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

    const propertyId = await resolvePropertyId(request)

    try {
    const body = await request.json()
    const { id, status, paidAmount, notes, dueDate, vendorName, customerName, lineItems } = body

    if (!id) {
      return cachedError('ID is required', 400)
    }

    const validStatuses = ['Draft', 'Sent', 'Paid', 'Partially Paid', 'Overdue', 'Cancelled']
    if (status && !validStatuses.includes(status)) {
      return cachedError(`Invalid status. Must be one of: ${validStatuses.join(', ')}`, 400)
    }

    // Fetch current invoice
    const current = await db.invoice.findFirst({ where: { id, propertyId },
      include: { lineItems: true },
    })
    if (!current) {
      return cachedError('Invoice not found', 404)
    }

    // Block updates on cancelled invoices
    if (current.status === 'Cancelled') {
      return cachedError('Cannot update a cancelled invoice', 400)
    }

    const data: Prisma.InvoiceUpdateInput = {}
    if (notes !== undefined) data.notes = notes || null
    if (dueDate !== undefined) data.dueDate = dueDate ? new Date(dueDate) : null
    if (vendorName !== undefined) data.vendorName = vendorName || null
    if (customerName !== undefined) data.customerName = customerName || null

    // Handle line items update: replace all line items
    if (lineItems && Array.isArray(lineItems) && lineItems.length > 0) {
      const processedLines = lineItems.map((item: { description: string; quantity: number; unitPrice: number; taxRate?: number }) => {
        const qty = parseFloat(String(item.quantity))
        const price = parseFloat(String(item.unitPrice))
        const taxRate = parseFloat(String(item.taxRate || 0))
        const lineSubtotal = qty * price
        const lineTax = lineSubtotal * taxRate / 100
        return {
          // Stamp explicitly — InvoiceLineItem's schema default ('prop-001')
          // violates the Property FK in production (prod 23503). Stamping
          // here is critical: the old lines are deleted below BEFORE this
          // create runs, so a default-triggered failure loses all line items.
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

      // Delete existing and create new
      await db.invoiceLineItem.deleteMany({ where: { invoiceId: id } })
      data.lineItems = { create: processedLines }
    }

    // Handle status transitions
    if (status !== undefined) {
      data.status = status

      if (status === 'Paid') {
        data.paidAmount = current.totalAmount
        // Auto-create journal entry for payment
        await createPaymentJournalEntry(current, auth as { name?: string }, propertyId)
      } else if (status === 'Partially Paid' && paidAmount !== undefined) {
        data.paidAmount = parseFloat(paidAmount)
      } else if (status === 'Sent') {
        // Transition from Draft to Sent
        if (current.status !== 'Draft') {
          return cachedError('Only Draft invoices can be sent', 400)
        }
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
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Invoices API PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update invoice', 500, msg.substring(0, 300))
  }
}

// ─── DELETE: Cancel invoice (soft delete) ──────────────────────────────
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

    const propertyId = await resolvePropertyId(request)

    try {
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')

    if (!id) {
      return cachedError('Invoice ID is required (query param)', 400)
    }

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

    const record = await db.invoice.update({
      where: { id },
      data: { status: 'Cancelled' },
      include: { lineItems: true },
    })

    afterMutation('accounting')
    broadcastEvent('invoice:cancelled', record)
    return NextResponse.json(record, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Invoices API DELETE error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to cancel invoice', 500, msg.substring(0, 300))
  }
}

// ─── Helper: Auto-create journal entry for invoice payment ─────────────
async function createPaymentJournalEntry(
  invoice: { id: string; type: string; totalAmount: number; invoiceNumber: string },
  user: { name?: string } | NextResponse,
  propertyId: string,
) {
  try {
    // Find the appropriate accounts
    const isSales = invoice.type === 'sales' || invoice.type === 'debit_note'
    const cashAccount = await db.ledgerAccount.findFirst({
      where: { propertyId, code: '1100', active: true }, // Bank Account Nabil
    })
    const cashFallback = cashAccount || (await db.ledgerAccount.findFirst({
      where: { propertyId, code: '1000', active: true }, // Cash on Hand
    }))

    let drAccountId: string | null = null
    let crAccountId: string | null = null
    let drNarration = ''
    let crNarration = ''

    if (isSales) {
      // Sales invoice payment: DR Cash/Bank, CR Accounts Receivable
      drAccountId = cashFallback?.id || null
      const arAccount = await db.ledgerAccount.findFirst({
        where: { propertyId, code: '1200', active: true },
      })
      crAccountId = arAccount?.id || null
      drNarration = `Payment received for ${invoice.invoiceNumber}`
      crNarration = `AR settled for ${invoice.invoiceNumber}`
    } else {
      // Purchase invoice payment: DR Accounts Payable, CR Cash/Bank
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
        createdBy: user && 'name' in user ? user.name : null,
        postedBy: user && 'name' in user ? user.name : null,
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
    // Don't fail the invoice update if journal entry creation fails
  }
}
