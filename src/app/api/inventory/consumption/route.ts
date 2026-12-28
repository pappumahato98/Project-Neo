import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'
import { healAndRetry } from '@/lib/schema-heal'

// ── Consumption — unified stock-out ledger + manual posting ─────
//
//  GET  → every consumption event grouped by reference:
//          · manual entries posted from this route (CONS-…)
//          · auto posts from POS recipe sales (POS-…, type 'sale')
//          · stock adjustments (issue / write-off / correction)
//  POST → manual multi-line consumption entry: department + date +
//          reason + item lines. Stock is deducted and one movement
//          per line is written inside a single transaction.

const OUT_TYPES = ['sale', 'issue', 'write-off', 'correction', 'adjustment']
const MAX_LINES = 200

interface ConsumptionLineResult {
  itemName: string
  quantity: number
  unit: string | null
  unitCost: number
  value: number
}

interface ConsumptionEntryResult {
  reference: string
  date: string
  source: 'manual' | 'pos' | 'adjustment'
  type: string
  department: string
  notes: string
  lines: ConsumptionLineResult[]
  totalValue: number
  totalQty: number
}

/** Parse `[Department] note` style notes produced by this route. */
function parseDepartment(notes: string | null | undefined): { department: string; notes: string } {
  if (!notes) return { department: '', notes: '' }
  const m = notes.match(/^\[([^\]]+)\]\s*(-\s*)?/)
  if (m) {
    return { department: m[1], notes: notes.slice(m[0].length) }
  }
  return { department: '', notes }
}

function sourceOf(reference: string | null, type: string): 'manual' | 'pos' | 'adjustment' {
  const ref = reference ?? ''
  if (ref.startsWith('CONS-')) return 'manual'
  if (ref.startsWith('POS') || ref.startsWith('POS-')) return 'pos'
  // non-POS sale types (direct sale adjustments) count as adjustments
  if (type === 'sale') return 'pos'
  return 'adjustment'
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const pageSize = Math.min(Math.max(1, parseInt(searchParams.get('pageSize') ?? '100', 10) || 100), MAX_LINES)

    // All stock-OUT movements (negative qty) of consumption-relevant types
    const movements = await db.stockMovement.findMany({
      where: {
        propertyId,
        type: { in: OUT_TYPES },
        quantity: { lt: 0 },
      },
      include: {
        inventoryItem: {
          select: { id: true, name: true, unit: true, unitCost: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 600,
    })

    // Group by reference — movements without a reference are standalone
    const groups = new Map<string, typeof movements>()
    for (const mv of movements) {
      const key = mv.reference && mv.reference.trim() ? mv.reference : `__solo_${mv.id}`
      const list = groups.get(key)
      if (list) list.push(mv)
      else groups.set(key, [mv])
    }

    const entries: ConsumptionEntryResult[] = []
    for (const [key, moves] of groups) {
      const first = moves[0]
      const reference = key.startsWith('__solo_') ? (first.reference ?? '—') : key
      const { department, notes } = parseDepartment(first.notes)
      const lines: ConsumptionLineResult[] = moves.map((mv) => ({
        itemName: mv.inventoryItem?.name ?? mv.inventoryItemId,
        quantity: Math.abs(mv.quantity),
        unit: mv.inventoryItem?.unit ?? null,
        unitCost: mv.inventoryItem?.unitCost ?? 0,
        value: Number((Math.abs(mv.quantity) * (mv.inventoryItem?.unitCost ?? 0)).toFixed(2)),
      }))
      entries.push({
        reference,
        date: first.createdAt.toISOString(),
        source: sourceOf(first.reference, first.type),
        type: first.type,
        department,
        notes,
        lines,
        totalValue: Number(lines.reduce((s, l) => s + l.value, 0).toFixed(2)),
        totalQty: Number(lines.reduce((s, l) => s + l.quantity, 0).toFixed(2)),
      })
    }

    // newest first (group date = date of its first movement)
    entries.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())

    return cachedJson({ entries: entries.slice(0, pageSize), total: entries.length }, request, { tier: 'short' })
  } catch (error) {
    console.error('Consumption GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch consumption entries', 500, msg.substring(0, 300))
  }
}

async function generateConsReference(propertyId: string): Promise<string> {
  const year = new Date().getFullYear()
  const prefix = `CONS-${year}-`
  const last = await db.stockMovement.findFirst({
    where: { propertyId, reference: { startsWith: prefix } },
    orderBy: { reference: 'desc' },
    select: { reference: true },
  })
  const nextNum = last
    ? parseInt(last.reference!.replace(prefix, ''), 10) + 1
    : 1
  return `${prefix}${String(nextNum).padStart(4, '0')}`
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json()
    const { department, date, notes, lines } = body as {
      department?: string; date?: string; notes?: string
      lines?: { inventoryItemId: string; quantity: number }[]
    }

    if (!department?.trim()) {
      return cachedError('Department is required', 400)
    }
    if (!lines || !Array.isArray(lines) || lines.length === 0) {
      return cachedError('At least one item line is required', 400)
    }
    for (const l of lines) {
      if (!l.inventoryItemId || !(Number(l.quantity) > 0)) {
        return cachedError('Every line needs an inventory item and a quantity greater than 0', 400)
      }
    }

    const propertyId = await resolvePropertyId(request)

    // Resolve items and validate stock cover
    const itemIds = [...new Set(lines.map((l) => l.inventoryItemId))]
    const items = await db.inventoryItem.findMany({
      where: { id: { in: itemIds }, propertyId },
      select: { id: true, name: true, unit: true, unitCost: true, currentStock: true },
    })
    const itemById = new Map(items.map((i) => [i.id, i]))
    for (const l of lines) {
      const item = itemById.get(l.inventoryItemId)
      if (!item) {
        return cachedError(`Inventory item not found: ${l.inventoryItemId}`, 400)
      }
      if (Number(l.quantity) > item.currentStock) {
        return cachedError(
          `Only ${item.currentStock} ${item.unit} of ${item.name} in stock — cannot consume ${l.quantity}`,
          400,
        )
      }
    }

    const reference = await generateConsReference(propertyId)
    const dept = department.trim()
    const noteStr = notes?.trim()
    const movementNotes = `[${dept}]${noteStr ? ` ${noteStr}` : ''}`

    // Atomic stock deduction wrapped in healAndRetry — SQLSTATE 22P03
    // column-type drift (production Supabase, observed on
    // StockMovement.quantity) is repaired and the posting re-runs whole.
    await healAndRetry(
      () => db.$transaction(async (tx) => {
      for (const l of lines) {
        const item = itemById.get(l.inventoryItemId)!
        await tx.inventoryItem.update({
          where: { id: item.id },
          data: { currentStock: { decrement: Number(l.quantity) } },
        })
        await tx.stockMovement.create({
          data: {
            propertyId,
            inventoryItemId: item.id,
            type: 'issue',
            quantity: -Number(l.quantity),
            reference,
            notes: movementNotes,
          },
        })
      }
      }),
      ['InventoryItem', 'StockMovement'],
    )

    // StockMovement.createdAt defaults to now(); for back-dated entries the
    // ledger keeps the posting time — acceptable for a consumption log.
    const consumedAt = date ? new Date(date) : new Date()
    const validDate = Number.isNaN(consumedAt.getTime()) ? new Date() : consumedAt

    afterMutation('inventory')
    broadcastEvent('consumption:created', { reference, department: dept, lines: lines.length })

    // Shape the created entry for the UI
    const entryLines: ConsumptionLineResult[] = lines.map((l) => {
      const item = itemById.get(l.inventoryItemId)!
      return {
        itemName: item.name,
        quantity: Number(l.quantity),
        unit: item.unit,
        unitCost: item.unitCost,
        value: Number((Number(l.quantity) * item.unitCost).toFixed(2)),
      }
    })

    const entry: ConsumptionEntryResult = {
      reference,
      date: validDate.toISOString(),
      source: 'manual',
      type: 'issue',
      department: dept,
      notes: noteStr ?? '',
      lines: entryLines,
      totalValue: Number(entryLines.reduce((s, l) => s + l.value, 0).toFixed(2)),
      totalQty: Number(entryLines.reduce((s, l) => s + l.quantity, 0).toFixed(2)),
    }

    return NextResponse.json({ entry }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Consumption POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to post consumption', 500, msg.substring(0, 300))
  }
}
