import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { postPurchaseOrder } from '@/lib/accounting/auto-post'
import { withModuleResilience } from '@/lib/resilience/guard'

// ── Helpers ──────────────────────────────────────────────────
async function generateGRNNumber(propertyId: string): Promise<string> {
  const year = new Date().getFullYear()
  const prefix = `GRN-${year}-`
  const last = await db.goodsReceivedNote.findFirst({
    where: { propertyId, grnNumber: { startsWith: prefix } },
    orderBy: { grnNumber: 'desc' },
    select: { grnNumber: true },
  })
  const nextNum = last
    ? parseInt(last.grnNumber.replace(prefix, ''), 10) + 1
    : 1
  return `${prefix}${String(nextNum).padStart(3, '0')}`
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const status = searchParams.get('status')
    const purchaseOrderId = searchParams.get('purchaseOrderId')

    const grns = await db.goodsReceivedNote.findMany({
      where: {
        propertyId,
        ...(status ? { status } : {}),
        ...(purchaseOrderId ? { purchaseOrderId } : {}),
      },
      include: {
        purchaseOrder: {
          select: { id: true, poNumber: true, vendor: true },
        },
        lines: {
          include: {
            inventoryItem: {
              select: { id: true, name: true, unit: true },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })

    const result = grns.map((grn) => ({
      id: grn.id,
      grnNumber: grn.grnNumber,
      purchaseOrderId: grn.purchaseOrderId,
      purchaseOrder: grn.purchaseOrder,
      receivedDate: grn.receivedDate.toISOString(),
      receivedBy: grn.receivedBy,
      notes: grn.notes,
      status: grn.status,
      createdAt: grn.createdAt.toISOString(),
      lines: grn.lines.map((line) => ({
        id: line.id,
        inventoryItemId: line.inventoryItemId,
        inventoryItem: line.inventoryItem,
        orderedQty: line.orderedQty,
        receivedQty: line.receivedQty,
        acceptedQty: line.acceptedQty,
        rejectedQty: line.rejectedQty,
        rejectionReason: line.rejectionReason,
        unitPrice: line.unitPrice,
      })),
    }))

    return cachedJson({ grns: result }, request, { tier: 'medium' })
  } catch (error) {
    console.error('GRN GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch GRNs', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json()
    const { purchaseOrderId, receivedBy, notes, lines } = body

    if (!purchaseOrderId) {
      return cachedError('purchaseOrderId is required', 400)
    }
    if (!lines || !Array.isArray(lines) || lines.length === 0) {
      return cachedError('At least one GRN line is required', 400)
    }

    // Validate PO exists and is in a receivable status
    const po = await db.purchaseOrder.findUnique({
      where: { id: purchaseOrderId },
    })
    if (!po) {
      return cachedError('Purchase order not found', 404)
    }
    if (!['ordered', 'approved', 'partial'].includes(po.status)) {
      return cachedError(`Cannot receive against PO with status "${po.status}". Must be "ordered", "approved", or "partial".`, 400)
    }

    const propertyId = await resolvePropertyId(request)
    const grnNumber = await generateGRNNumber(propertyId)

    // Create the GRN with lines in a transaction
    const grn = await db.$transaction(async (tx) => {
      const created = await tx.goodsReceivedNote.create({
        data: {
          propertyId,
          grnNumber,
          purchaseOrderId,
          receivedBy: receivedBy || null,
          notes: notes || null,
          status: 'draft',
          lines: {
            create: lines.map((line: {
              inventoryItemId: string
              orderedQty: number
              receivedQty: number
              acceptedQty: number
              rejectedQty?: number
              rejectionReason?: string
              unitPrice: number
            }) => ({
              propertyId,
              inventoryItemId: line.inventoryItemId,
              orderedQty: line.orderedQty,
              receivedQty: line.receivedQty,
              acceptedQty: line.acceptedQty,
              rejectedQty: line.rejectedQty ?? 0,
              rejectionReason: line.rejectionReason || null,
              unitPrice: line.unitPrice,
            })),
          },
        },
        include: {
          purchaseOrder: { select: { id: true, poNumber: true, vendor: true } },
          lines: { include: { inventoryItem: { select: { id: true, name: true, unit: true } } } },
        },
      })

      // Update inventory stock for each received line
      for (const line of lines) {
        const acceptedQty = line.acceptedQty ?? line.receivedQty
        if (acceptedQty > 0) {
          await tx.inventoryItem.update({
            where: { id: line.inventoryItemId },
            data: {
              currentStock: { increment: acceptedQty },
            },
          })
        }
      }

      // Determine new PO status
      const poItems: { name: string; quantity: number }[] = JSON.parse(po.items || '[]')
      const totalOrdered = poItems.reduce((sum: number, item: { quantity: number }) => sum + item.quantity, 0)
      const totalReceived = lines.reduce((sum: number, line: { receivedQty: number }) => sum + line.receivedQty, 0)

      let newPOStatus = po.status
      if (totalReceived >= totalOrdered) {
        newPOStatus = 'delivered'
      } else if (totalReceived > 0) {
        newPOStatus = 'partial'
      }

      await tx.purchaseOrder.update({
        where: { id: purchaseOrderId },
        data: { status: newPOStatus },
      })

      return created
    })

    afterMutation('inventory')
    broadcastEvent('grn:created', { id: grn.id, grnNumber: grn.grnNumber })

    // Auto-post to accounting: DR Inventory/COGS, CR Accounts Payable
    const grnTotalAmount = lines.reduce(
      (sum: number, line: { acceptedQty: number; receivedQty: number; unitPrice: number }) =>
        sum + (line.acceptedQty ?? line.receivedQty) * (line.unitPrice || 0),
      0,
    )
    postPurchaseOrder({
      poId: grn.id,
      poNumber: grn.grnNumber,
      vendorName: grn.purchaseOrder?.vendor || 'Unknown Vendor',
      totalAmount: grnTotalAmount,
      postedBy: receivedBy || 'System',
    }).catch(err => console.error('[auto-post] GRN posting failed:', err))

    return NextResponse.json(
      {
        id: grn.id,
        grnNumber: grn.grnNumber,
        purchaseOrderId: grn.purchaseOrderId,
        purchaseOrder: grn.purchaseOrder,
        receivedDate: grn.receivedDate.toISOString(),
        receivedBy: grn.receivedBy,
        notes: grn.notes,
        status: grn.status,
        createdAt: grn.createdAt.toISOString(),
        lines: grn.lines.map((line) => ({
          id: line.id,
          inventoryItemId: line.inventoryItemId,
          inventoryItem: line.inventoryItem,
          orderedQty: line.orderedQty,
          receivedQty: line.receivedQty,
          acceptedQty: line.acceptedQty,
          rejectedQty: line.rejectedQty,
          rejectionReason: line.rejectionReason,
          unitPrice: line.unitPrice,
        })),
      },
      { status: 201, headers: clearCacheHeaders() },
    )
  } catch (error) {
    console.error('GRN POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create GRN', 500, msg.substring(0, 300))
  }
}
