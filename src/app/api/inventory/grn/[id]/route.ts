import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const grn = await db.goodsReceivedNote.findUnique({
      where: { id },
      include: {
        purchaseOrder: {
          select: { id: true, poNumber: true, vendor: true, vendorId: true },
        },
        lines: {
          include: {
            inventoryItem: {
              select: { id: true, name: true, unit: true, currentStock: true },
            },
          },
        },
      },
    })

    if (!grn) {
      return cachedError('GRN not found', 404)
    }
    if (grn.propertyId !== propertyId) {
      return cachedError('GRN not found', 404)
    }

    return cachedJson(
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
        updatedAt: grn.updatedAt.toISOString(),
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
      request,
      { tier: 'medium' },
    )
  } catch (error) {
    console.error('GRN detail GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch GRN', 500, msg.substring(0, 300))
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const body = await request.json()
    const { status } = body

    if (!status) {
      return cachedError('status is required', 400)
    }

    const existing = await db.goodsReceivedNote.findUnique({ where: { id } })
    if (!existing) {
      return cachedError('GRN not found', 404)
    }
    if (existing.propertyId !== propertyId) {
      return cachedError('GRN not found', 404)
    }

    // Validate status transition
    const validTransitions: Record<string, string[]> = {
      draft: ['verified', 'approved'],
      verified: ['approved'],
      approved: [],
    }

    if (!validTransitions[existing.status]?.includes(status)) {
      return cachedError(
        `Cannot transition GRN from "${existing.status}" to "${status}"`,
        400,
      )
    }

    const updated = await db.goodsReceivedNote.update({
      where: { id },
      data: { status },
      include: {
        purchaseOrder: { select: { id: true, poNumber: true, vendor: true } },
        lines: {
          include: {
            inventoryItem: { select: { id: true, name: true, unit: true } },
          },
        },
      },
    })

    afterMutation('inventory')
    broadcastEvent('grn:updated', { id: updated.id, grnNumber: updated.grnNumber, status })

    return NextResponse.json(
      {
        id: updated.id,
        grnNumber: updated.grnNumber,
        status: updated.status,
        message: `GRN ${updated.grnNumber} updated to ${status}`,
      },
      { headers: clearCacheHeaders() },
    )
  } catch (error) {
    console.error('GRN detail PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update GRN', 500, msg.substring(0, 300))
  }
}
