import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// ── Single purchase bill — view + delete (with stock reversal) ─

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
        notes: bill.notes,
        status: bill.status,
        withContract: bill.withContract,
        contractId: bill.contractId,
        attachment: bill.attachmentName
          ? {
              name: bill.attachmentName,
              type: bill.attachmentType,
              size: bill.attachmentSize,
              // data URL included here so the View dialog can preview it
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
    // Movements of type 'void' keep the audit trail intact.
    await db.$transaction(async (tx) => {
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
    })

    afterMutation('inventory')
    broadcastEvent('purchase-bill:deleted', { id: bill.id, billNumber: bill.billNumber })

    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Purchase bill DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete purchase bill', 500, msg.substring(0, 300))
  }
}
