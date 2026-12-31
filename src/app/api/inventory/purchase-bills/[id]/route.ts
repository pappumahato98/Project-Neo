import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'
import { postPurchaseOrder } from '@/lib/accounting/auto-post'
import { healAndRetry } from '@/lib/schema-heal'

// ── Single purchase bill — view + edit (stock recalc) + delete ─

const VAT_RATE = 0.13
const MAX_ATTACHMENT_BYTES = 1024 * 1024 // 1 MB

interface BillLineInput {
  inventoryItemId: string
  quantity: number
  unitCost: number
  vatEnabled?: boolean
  discountType?: 'amount' | 'percent'
  discountValue?: number
  // per-line unit override (defaults to the item's unit) and the
  // vendor scheme / promotional deal flag from the purchase form
  unit?: string
  scheme?: boolean
}

interface AttachmentInput {
  name?: string
  type?: string
  size?: number
  data?: string // base64 data URL
}

const round2 = (n: number) => Number(n.toFixed(2))

export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)

    const bill = await db.purchaseBill.findFirst({
      where: { id, propertyId },
      include: { lines: true },
    })
    if (!bill) {
      return cachedError('Purchase bill not found', 404)
    }

    // vendor snapshot incl. VAT/PAN from the linked CRM profile
    let vendor: Record<string, string | null> | null = null
    if (bill.vendorId) {
      const v = await db.vendor.findFirst({
        where: { id: bill.vendorId, propertyId },
        select: { id: true, name: true, phone: true, email: true, address: true, crmGuestId: true },
      })
      if (v) {
        let vatPan: string | null = null
        if (v.crmGuestId) {
          const guest = await db.guest.findUnique({
            where: { id: v.crmGuestId },
            select: { vatPanNumber: true },
          }).catch(() => null)
          vatPan = guest?.vatPanNumber ?? null
        }
        vendor = { name: v.name, phone: v.phone, email: v.email, address: v.address, vatPan }
      }
    }

    return cachedJson({
      bill: {
        id: bill.id,
        billNumber: bill.billNumber,
        invoiceNumber: bill.invoiceNumber,
        vendorId: bill.vendorId,
        vendorName: bill.vendorName,
        billDate: bill.billDate.toISOString(),
        purchaseDate: bill.purchaseDate ? bill.purchaseDate.toISOString() : bill.billDate.toISOString(),
        purchaseMitiBS: bill.purchaseMitiBS,
        fiscalYear: bill.fiscalYear,
        mitiBS: bill.mitiBS,
        subtotal: bill.subtotal,
        discountAmount: bill.discountAmount,
        discountType: bill.discountType,
        discountValue: bill.discountValue,
        nonTaxableAmount: bill.nonTaxableAmount,
        taxableAmount: bill.taxableAmount,
        taxAmount: bill.taxAmount,
        totalAmount: bill.totalAmount,
        paymentStatus: bill.paymentStatus,
        paymentMethod: bill.paymentMethod,
        receivedBy: bill.receivedBy,
        store: bill.store,
        department: bill.department,
        notes: bill.notes,
        status: bill.status,
        withContract: bill.withContract,
        contractId: bill.contractId,
        attachment: bill.attachmentName
          ? {
              name: bill.attachmentName,
              type: bill.attachmentType,
              size: bill.attachmentSize,
              // data URL included here so the edit form / view can preview it
              data: bill.attachmentData ?? undefined,
            }
          : null,
        createdAt: bill.createdAt.toISOString(),
        lines: bill.lines.map((l) => ({
          id: l.id,
          inventoryItemId: l.inventoryItemId,
          itemName: l.itemName,
          quantity: l.quantity,
          unit: l.unit,
          unitCost: l.unitCost,
          amount: l.amount,
          vatEnabled: l.vatEnabled,
          discountType: l.discountType,
          discountValue: l.discountValue,
          scheme: !!l.scheme,
        })),
        ...(vendor ? { vendor } : {}),
      },
    }, request, { tier: 'medium' })
  } catch (error) {
    console.error('Purchase bill GET one error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch purchase bill', 500, msg.substring(0, 300))
  }
}

export const PUT = withModuleResilience(PUTHandler)

/**
 * Edit a purchase bill. The bill number stays the same; stock, ledger
 * movements and vendor stats are recalculated: the old lines are reverted
 * (stock −, void movement) and the new lines applied (stock +, purchase
 * movement). The previous auto-posted voucher (if any) is replaced.
 */
async function PUTHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)

    const existing = await db.purchaseBill.findFirst({
      where: { id, propertyId },
      include: { lines: true },
    })
    if (!existing) {
      return cachedError('Purchase bill not found', 404)
    }

    const body = await request.json()
    const {
      vendorId, invoiceNumber, billDate, mitiBS, fiscalYear,
      purchaseDate, purchaseMitiBS,
      paymentStatus, paymentMethod, paymentMode,
      store, department,
      contractId,
      overallDiscountType, overallDiscountValue,
      notes, lines, attachment,
    } = body as {
      vendorId?: string; invoiceNumber?: string; billDate?: string
      mitiBS?: string; fiscalYear?: string
      purchaseDate?: string; purchaseMitiBS?: string
      paymentStatus?: string; paymentMethod?: string; paymentMode?: string
      store?: string; department?: string
      contractId?: string | null
      overallDiscountType?: 'amount' | 'percent'; overallDiscountValue?: number
      notes?: string
      lines?: BillLineInput[]
      attachment?: AttachmentInput | null | undefined
    }

    if (!vendorId) return cachedError('vendorId is required', 400)
    if (!invoiceNumber || !invoiceNumber.trim()) {
      return cachedError('Vendor invoice / bill no. is required', 400)
    }
    if (!fiscalYear || !fiscalYear.trim()) {
      return cachedError('Fiscal year is required', 400)
    }
    const filledLines = (lines ?? []).filter((l) => l && l.inventoryItemId)
    if (filledLines.length === 0) {
      return cachedError('At least one item line is required', 400)
    }
    for (const l of filledLines) {
      if (!(Number(l.quantity) > 0) || Number(l.unitCost) < 0) {
        return cachedError('Every line needs a quantity greater than 0', 400)
      }
    }

    // Vendor must exist in this property
    const vendor = await db.vendor.findFirst({ where: { id: vendorId, propertyId } })
    if (!vendor) return cachedError('Vendor not found', 404)

    // Contract (MOU) — must belong to the same vendor when used
    if (contractId) {
      const contract = await db.vendorContract.findFirst({
        where: { id: contractId, propertyId, vendorId },
      })
      if (!contract) {
        return cachedError('Selected contract was not found for this vendor', 400)
      }
    }

    // Resolve items
    const itemIds = [...new Set(filledLines.map((l) => l.inventoryItemId))]
    const items = await db.inventoryItem.findMany({
      where: { id: { in: itemIds }, propertyId },
      select: { id: true, name: true, unit: true },
    })
    const itemById = new Map(items.map((i) => [i.id, i]))
    for (const l of filledLines) {
      if (!itemById.has(l.inventoryItemId)) {
        return cachedError(`Inventory item "${l.inventoryItemId}" not found`, 400)
      }
    }

    // Attachment — only applied when the client sends the field
    // (undefined = keep existing, null = remove, object = replace)
    let attachmentApply: { name: string; type: string; size: number; data: string } | null = null
    let attachmentClear = false
    if (attachment !== undefined) {
      if (attachment && attachment.data) {
        const data = String(attachment.data)
        if (!data.startsWith('data:')) {
          return cachedError('Attachment must be a base64 data URL', 400)
        }
        const base64 = data.slice(data.indexOf(',') + 1)
        const approxBytes = Math.floor(base64.length * 3 / 4)
        if (approxBytes > MAX_ATTACHMENT_BYTES) {
          return cachedError('Attachment exceeds the 1 MB limit', 400)
        }
        attachmentApply = {
          name: (attachment.name ?? 'attachment').slice(0, 120),
          type: attachment.type ?? 'application/octet-stream',
          size: attachment.size ?? approxBytes,
          data,
        }
      } else {
        attachmentClear = true
      }
    }

    // ── Authoritative server-side totals (VAT 13% model) ──
    const computedLines = filledLines.map((l) => {
      const item = itemById.get(l.inventoryItemId)!
      const qty = Number(l.quantity)
      const cost = Number(l.unitCost)
      const gross = qty * cost
      const dType = l.discountType === 'percent' ? 'percent' : 'amount'
      const dVal = Math.max(0, Number(l.discountValue) || 0)
      const lineDiscount = Math.min(gross, dType === 'percent' ? (gross * dVal) / 100 : dVal)
      return {
        item, qty, cost, gross,
        discountType: dType,
        discountValue: dVal,
        net: round2(gross - lineDiscount),
        vatEnabled: !!l.vatEnabled,
        // scheme flag + unit override (falls back to the item's unit)
        scheme: !!l.scheme,
        unitOverride: l.unit?.trim() || '',
      }
    })

    const subtotal = round2(computedLines.reduce((s, l) => s + l.net, 0))
    const nonTaxable = round2(computedLines.filter((l) => !l.vatEnabled).reduce((s, l) => s + l.net, 0))
    const taxable = round2(computedLines.filter((l) => l.vatEnabled).reduce((s, l) => s + l.net, 0))
    const vatAmount = round2(taxable * VAT_RATE)

    const odType = overallDiscountType === 'percent' ? 'percent' : 'amount'
    const odVal = Math.max(0, Number(overallDiscountValue) || 0)
    const overallDiscount = Math.min(subtotal + vatAmount, round2(odType === 'percent' ? (subtotal * odVal) / 100 : odVal))
    const totalAmount = Math.max(0, round2(nonTaxable + taxable + vatAmount - overallDiscount))

    const resolvedPaymentMode = (paymentMode ?? paymentMethod)?.trim() || null

    // Atomic transaction wrapped in healAndRetry — a drifted column type
    // on the production Supabase DB (SQLSTATE 22P03 binary bind, observed
    // on StockMovement.quantity) is repaired and the edit re-runs whole.
    // Safe: $transaction is atomic, so the failed attempt persisted
    // nothing and the stock revert + re-post starts clean.
    const updated = await healAndRetry(
      () => db.$transaction(async (tx) => {
      // 1. Revert the OLD lines: stock back out + void movement
      for (const line of existing.lines) {
        if (line.inventoryItemId) {
          await tx.inventoryItem.update({
            where: { id: line.inventoryItemId },
            data: { currentStock: { decrement: line.quantity } },
          }).catch(() => { /* item may have been deleted — non-fatal */ })
          await tx.stockMovement.create({
            data: {
              propertyId,
              inventoryItemId: line.inventoryItemId,
              type: 'void',
              quantity: -line.quantity,
              reference: existing.billNumber,
              notes: `Purchase bill ${existing.billNumber} edited — old quantity reverted`,
            },
          }).catch(() => { /* non-fatal */ })
        }
      }

      // 2. Replace the lines
      await tx.purchaseBillLine.deleteMany({ where: { billId: existing.id } })

      // 3. Apply the NEW lines: stock in + purchase movement
      for (const l of computedLines) {
        await tx.inventoryItem.update({
          where: { id: l.item.id },
          data: { currentStock: { increment: l.qty } },
        })
        await tx.stockMovement.create({
          data: {
            propertyId,
            inventoryItemId: l.item.id,
            type: 'purchase',
            quantity: l.qty,
            reference: existing.billNumber,
            notes: `Direct purchase ${existing.billNumber} edited from ${vendor.name}`,
          },
        })
        if (l.cost > 0) {
          await tx.inventoryItem.update({
            where: { id: l.item.id },
            data: { unitCost: l.cost },
          }).catch(() => { /* non-fatal */ })
        }
      }

      // 4. Vendor stats when the vendor changed
      if (existing.vendorId !== vendorId) {
        const oldVendor = await tx.vendor.findUnique({ where: { id: existing.vendorId } })
        if (oldVendor && oldVendor.totalOrders > 0) {
          await tx.vendor.update({
            where: { id: existing.vendorId },
            data: { totalOrders: { decrement: 1 } },
          })
        }
        await tx.vendor.update({
          where: { id: vendorId },
          data: { lastOrderDate: new Date(), totalOrders: { increment: 1 } },
        }).catch(() => { /* non-fatal */ })
      }

      // 5. Update the bill (bill number is kept)
      const bill = await tx.purchaseBill.update({
        where: { id: existing.id },
        data: {
          invoiceNumber: invoiceNumber?.trim() || null,
          vendorId,
          vendorName: vendor.name,
          billDate: billDate ? new Date(billDate) : existing.billDate,
          purchaseDate: purchaseDate
            ? new Date(purchaseDate)
            : billDate
              ? new Date(billDate)
              : existing.purchaseDate ?? existing.billDate,
          purchaseMitiBS: purchaseMitiBS !== undefined
            ? (purchaseMitiBS?.trim() || null)
            : (existing.purchaseMitiBS ?? existing.mitiBS),
          fiscalYear: fiscalYear?.trim() || existing.fiscalYear,
          mitiBS: mitiBS?.trim() || null,
          subtotal,
          discountAmount: overallDiscount,
          discountType: odType,
          discountValue: odVal,
          nonTaxableAmount: nonTaxable,
          taxableAmount: taxable,
          taxAmount: vatAmount,
          totalAmount,
          paymentStatus: ['paid', 'unpaid', 'partial'].includes(paymentStatus ?? '')
            ? paymentStatus
            : existing.paymentStatus,
          paymentMethod: resolvedPaymentMode,
          store: store?.trim() || null,
          department: department?.trim() || null,
          notes: notes?.trim() || null,
          withContract: !!contractId,
          contractId: contractId || null,
          ...(attachmentApply
            ? {
                attachmentName: attachmentApply.name,
                attachmentType: attachmentApply.type,
                attachmentSize: attachmentApply.size,
                attachmentData: attachmentApply.data,
              }
            : {}),
          ...(attachmentClear
            ? {
                attachmentName: null,
                attachmentType: null,
                attachmentSize: null,
                attachmentData: null,
              }
            : {}),
          lines: {
            create: computedLines.map((l) => ({
              propertyId,
              inventoryItemId: l.item.id,
              itemName: l.item.name,
              quantity: l.qty,
              unit: l.unitOverride || l.item.unit,
              unitCost: l.cost,
              amount: l.net,
              vatEnabled: l.vatEnabled,
              discountType: l.discountType,
              discountValue: l.discountValue,
              scheme: l.scheme,
            })),
          },
        },
        include: { lines: true },
      })

      return bill
      }),
      ['PurchaseBill', 'PurchaseBillLine', 'InventoryItem', 'StockMovement', 'JournalEntry'],
    )

    // 6. Replace the previous auto-posted voucher: remove the old journal
    //    entry (inventory-sourced for this bill — its lines cascade), then
    //    re-post when a department / branch is filled
    try {
      await db.journalEntry.deleteMany({
        where: { sourceModule: 'inventory', sourceId: existing.id },
      })
    } catch { /* non-fatal */ }
    if (department && department.trim()) {
      postPurchaseOrder({
        poId: updated.id,
        poNumber: updated.billNumber,
        vendorName: vendor.name,
        totalAmount,
        vatAmount,
        docLabel: 'Purchase Bill',
        refPrefix: 'PB',
        postedBy: updated.receivedBy || 'System',
        department: department.trim(),
        propertyId,
      }).catch(err => console.error('[auto-post] purchase bill re-posting failed:', err))
    }

    afterMutation('inventory')
    broadcastEvent('purchase-bill:updated', { id: updated.id, billNumber: updated.billNumber, totalAmount })

    return NextResponse.json(
      { bill: { ...updated, billDate: updated.billDate.toISOString(), createdAt: updated.createdAt.toISOString() } },
      { status: 200, headers: clearCacheHeaders() },
    )
  } catch (error) {
    console.error('Purchase bill PUT error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update purchase bill', 500, msg.substring(0, 300))
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)

    const bill = await db.purchaseBill.findFirst({
      where: { id, propertyId },
      include: { lines: true },
    })
    if (!bill) {
      return cachedError('Purchase bill not found', 404)
    }

    // Revert stock + ledger movements for every line, then remove the bill.
    // Movements of type 'void' keep the audit trail intact. Wrapped in
    // healAndRetry: SQLSTATE 22P03 column-type drift (Supabase, observed on
    // StockMovement.quantity) is repaired and the delete re-runs whole.
    await healAndRetry(
      () => db.$transaction(async (tx) => {
      for (const line of bill.lines) {
        if (line.inventoryItemId) {
          await tx.inventoryItem.update({
            where: { id: line.inventoryItemId },
            data: { currentStock: { decrement: line.quantity } },
          }).catch(() => { /* item may have been deleted — non-fatal */ })
          await tx.stockMovement.create({
            data: {
              propertyId,
              inventoryItemId: line.inventoryItemId,
              type: 'void',
              quantity: -line.quantity,
              reference: bill.billNumber,
              notes: `Purchase bill ${bill.billNumber} deleted — stock reverted`,
            },
          }).catch(() => { /* non-fatal */ })
        }
      }

      // remove auto-posted voucher for this bill (best effort — lines cascade)
      try {
        await tx.journalEntry.deleteMany({
          where: { sourceModule: 'inventory', sourceId: bill.id },
        })
      } catch { /* non-fatal */ }

      await tx.purchaseBill.delete({ where: { id: bill.id } })

      // roll the vendor order counter back (floor at 0)
      if (bill.vendorId) {
        const vendor = await tx.vendor.findUnique({ where: { id: bill.vendorId } })
        if (vendor && vendor.totalOrders > 0) {
          await tx.vendor.update({
            where: { id: bill.vendorId },
            data: { totalOrders: { decrement: 1 } },
          })
        }
      }
      }),
      ['InventoryItem', 'StockMovement', 'JournalEntry', 'PurchaseBill', 'Vendor'],
    )

    afterMutation('inventory')
    broadcastEvent('purchase-bill:deleted', { id: bill.id, billNumber: bill.billNumber })

    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Purchase bill DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete purchase bill', 500, msg.substring(0, 300))
  }
}
