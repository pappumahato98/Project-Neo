import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// ── Vendor Contracts (MOU) — fixed supply rates per inventory item.
// When a purchase is entered "With Contract", the item rates are pulled
// automatically from the selected vendor contract's lines.
//
// Lifecycle: contracts are NEVER deleted (delete coding removed) —
// they are held / suspended (with a mandatory solid reason) and can
// always be resumed. Statuses: active · held · suspended · expired ·
// cancelled.

// statuses a contract may be set to via PATCH
const CONTRACT_STATUSES = ['active', 'held', 'suspended', 'expired', 'cancelled'] as const
// statuses that REQUIRE a solid written reason
const REASON_REQUIRED = new Set(['held', 'suspended'])
// minimum reason length — forces a meaningful "solid reason"
const MIN_REASON = 10

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const vendorId = searchParams.get('vendorId')

    const contracts = await db.vendorContract.findMany({
      where: {
        propertyId,
        ...(vendorId ? { vendorId } : {}),
      },
      include: { lines: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    })

    const result = contracts.map((c) => ({
      id: c.id,
      title: c.title,
      vendorId: c.vendorId,
      vendorName: c.vendorName,
      startDate: c.startDate?.toISOString() ?? null,
      endDate: c.endDate?.toISOString() ?? null,
      status: c.status,
      statusReason: c.statusReason,
      statusUpdatedAt: c.statusUpdatedAt?.toISOString() ?? null,
      notes: c.notes,
      createdAt: c.createdAt.toISOString(),
      lines: c.lines.map((l) => ({
        id: l.id,
        inventoryItemId: l.inventoryItemId,
        itemName: l.itemName,
        unit: l.unit,
        rate: l.rate,
      })),
    }))

    return cachedJson({ contracts: result }, request, { tier: 'medium' })
  } catch (error) {
    console.error('Vendor contracts GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch vendor contracts', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json()
    const {
      title, vendorId, startDate, endDate, notes, status, lines,
    } = body as {
      title?: string
      vendorId?: string
      startDate?: string
      endDate?: string
      notes?: string
      status?: string
      lines?: { inventoryItemId: string; rate: number }[]
    }

    const trimmedTitle = title?.trim()
    if (!trimmedTitle) return cachedError('Contract title is required', 400)
    if (!vendorId) return cachedError('Vendor is required', 400)
    if (!lines || !Array.isArray(lines) || lines.length === 0) {
      return cachedError('At least one contract rate line is required', 400)
    }
    for (const l of lines) {
      if (!l.inventoryItemId || !(Number(l.rate) > 0)) {
        return cachedError('Every contract line needs an item and a rate greater than 0', 400)
      }
    }

    const propertyId = await resolvePropertyId(request)

    const vendor = await db.vendor.findFirst({ where: { id: vendorId, propertyId } })
    if (!vendor) return cachedError('Vendor not found', 404)

    const itemIds = [...new Set(lines.map((l) => l.inventoryItemId))]
    const items = await db.inventoryItem.findMany({
      where: { id: { in: itemIds }, propertyId },
      select: { id: true, name: true, unit: true },
    })
    const itemById = new Map(items.map((i) => [i.id, i]))
    for (const l of lines) {
      if (!itemById.has(l.inventoryItemId)) {
        return cachedError('One of the contract items was not found in inventory', 400)
      }
    }

    const contract = await db.vendorContract.create({
      data: {
        propertyId,
        title: trimmedTitle,
        vendorId,
        vendorName: vendor.name,
        startDate: startDate ? new Date(startDate) : null,
        endDate: endDate ? new Date(endDate) : null,
        notes: notes?.trim() || null,
        status: ['active', 'expired', 'cancelled'].includes(status ?? '') ? status! : 'active',
        lines: {
          create: lines.map((l) => ({
            propertyId,
            inventoryItemId: l.inventoryItemId,
            itemName: itemById.get(l.inventoryItemId)!.name,
            unit: itemById.get(l.inventoryItemId)!.unit,
            rate: Number(l.rate),
          })),
        },
      },
      include: { lines: true },
    })

    afterMutation('inventory')
    broadcastEvent('vendor-contract:created', { id: contract.id, title: contract.title })
    return NextResponse.json(
      { contract: { ...contract, createdAt: contract.createdAt.toISOString() } },
      { status: 201, headers: clearCacheHeaders() },
    )
  } catch (error) {
    console.error('Vendor contract POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create vendor contract', 500, msg.substring(0, 300))
  }
}

// ── PATCH — status change (hold / suspend / resume / expire…).
// Held & suspended REQUIRE a solid reason (≥ MIN_REASON chars), which is
// stored on the contract together with the change timestamp.
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json()
    const { id, status, reason } = body as { id?: string; status?: string; reason?: string }
    if (!id) return cachedError('Contract id is required', 400)
    if (!status || !CONTRACT_STATUSES.includes(status as (typeof CONTRACT_STATUSES)[number])) {
      return cachedError('Invalid status', 400)
    }
    const trimmedReason = (reason ?? '').trim()
    if (REASON_REQUIRED.has(status) && trimmedReason.length < MIN_REASON) {
      return cachedError(
        `A solid reason (at least ${MIN_REASON} characters) is required to ${status === 'held' ? 'hold' : 'suspend'} a contract`,
        400,
      )
    }

    const propertyId = await resolvePropertyId(request)
    const contract = await db.vendorContract.findFirst({ where: { id, propertyId } })
    if (!contract) return cachedError('Contract not found', 404)
    if (contract.status === status) return cachedError('Contract is already in that status', 400)

    await db.vendorContract.update({
      where: { id },
      data: {
        status,
        // the reason lives on the contract (audit trail); resuming clears
        // it unless a new note was given
        statusReason: trimmedReason || null,
        statusUpdatedAt: new Date(),
      },
    })
    afterMutation('inventory')
    broadcastEvent('vendor-contract:status', { id, status })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Vendor contract PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update contract status', 500, msg.substring(0, 300))
  }
}

// ── PUT — edit an existing contract (title, vendor, validity, notes,
// rate lines). Rate lines are replaced wholesale; status is untouched.
export const PUT = withModuleResilience(PUTHandler)

async function PUTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json()
    const {
      id, title, vendorId, startDate, endDate, notes, lines,
    } = body as {
      id?: string
      title?: string
      vendorId?: string
      startDate?: string | null
      endDate?: string | null
      notes?: string
      lines?: { inventoryItemId: string; rate: number }[]
    }

    if (!id) return cachedError('Contract id is required', 400)
    const trimmedTitle = title?.trim()
    if (!trimmedTitle) return cachedError('Contract title is required', 400)
    if (!vendorId) return cachedError('Vendor is required', 400)
    if (!lines || !Array.isArray(lines) || lines.length === 0) {
      return cachedError('At least one contract rate line is required', 400)
    }
    for (const l of lines) {
      if (!l.inventoryItemId || !(Number(l.rate) > 0)) {
        return cachedError('Every contract line needs an item and a rate greater than 0', 400)
      }
    }

    const propertyId = await resolvePropertyId(request)
    const contract = await db.vendorContract.findFirst({ where: { id, propertyId } })
    if (!contract) return cachedError('Contract not found', 404)

    const vendor = await db.vendor.findFirst({ where: { id: vendorId, propertyId } })
    if (!vendor) return cachedError('Vendor not found', 404)

    const itemIds = [...new Set(lines.map((l) => l.inventoryItemId))]
    const items = await db.inventoryItem.findMany({
      where: { id: { in: itemIds }, propertyId },
      select: { id: true, name: true, unit: true },
    })
    const itemById = new Map(items.map((i) => [i.id, i]))
    for (const l of lines) {
      if (!itemById.has(l.inventoryItemId)) {
        return cachedError('One of the contract items was not found in inventory', 400)
      }
    }

    // replace all rate lines with the submitted set
    await db.vendorContractLine.deleteMany({ where: { contractId: id } })
    const updated = await db.vendorContract.update({
      where: { id },
      data: {
        title: trimmedTitle,
        vendorId,
        vendorName: vendor.name,
        startDate: startDate ? new Date(startDate) : null,
        endDate: endDate ? new Date(endDate) : null,
        notes: notes?.trim() || null,
        lines: {
          create: lines.map((l) => ({
            propertyId,
            inventoryItemId: l.inventoryItemId,
            itemName: itemById.get(l.inventoryItemId)!.name,
            unit: itemById.get(l.inventoryItemId)!.unit,
            rate: Number(l.rate),
          })),
        },
      },
      include: { lines: true },
    })

    afterMutation('inventory')
    broadcastEvent('vendor-contract:updated', { id, title: updated.title })
    return NextResponse.json(
      { contract: { ...updated, createdAt: updated.createdAt.toISOString() } },
      { headers: clearCacheHeaders() },
    )
  } catch (error) {
    console.error('Vendor contract PUT error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update contract', 500, msg.substring(0, 300))
  }
}

// NOTE: there is deliberately NO DELETE handler — contracts are never
// deleted. Hold or suspend them (with a recorded solid reason) instead;
// the full contract history is kept for audit purposes.
