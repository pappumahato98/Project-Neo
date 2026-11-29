import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth, getClientIp } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * POS wastage log — /api/pos/wastage
 *
 * GET  ?from=YYYY-MM-DD&to=YYYY-MM-DD&outletId=…
 *      → { wastage: WastageLog[] } newest first (capped at 2000), the raw
 *      sheet behind the wastage report. 'to' is inclusive (queries up to the
 *      next midnight); outletId 'all' (default) = every outlet + store-level
 *      (outlet-less) entries. The aggregated REPORT lives at
 *      /api/pos/reports?type=wastage — this endpoint is the raw list.
 *
 * POST { outletId?, itemName, category, quantity, unit, unitCost, reason, approvedBy?, notes? }
 *      → 201 { wastage }. value = round2(quantity × unitCost); the
 *      authenticated user becomes recordedBy; an ActivityLog row
 *      (module 'POS', action 'wastage_logged') records the write-off for the
 *      audit trail.
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// vocabulary mirrors the WastageLog schema comments — anything else is a 400
const WASTAGE_CATEGORIES = ['food', 'beverage', 'bakery', 'produce', 'dairy', 'meat', 'other'] as const
const WASTAGE_UNITS = ['kg', 'litre', 'piece', 'pack', 'gram'] as const
const WASTAGE_REASONS = [
  'spoilage', 'expired', 'over_production', 'preparation_error',
  'guest_complaint', 'dropped', 'equipment_failure', 'portion_control',
] as const

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)

    const today = ymd(new Date())
    const fromStr = searchParams.get('from') ?? today
    const toStr = searchParams.get('to') ?? today
    const outletId = searchParams.get('outletId') ?? 'all'

    const fromDate = new Date(`${fromStr}T00:00:00`)
    const toDate = new Date(`${toStr}T00:00:00`)
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
      return bad('Invalid from/to date (expected YYYY-MM-DD)')
    }
    if (fromDate.getTime() > toDate.getTime()) return bad('"from" must be on or before "to"')

    const fromStart = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate())
    // "to" is inclusive — query up to (and excluding) the next midnight
    const toEnd = new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate() + 1)

    const wastage = await db.wastageLog.findMany({
      where: {
        propertyId,
        createdAt: { gte: fromStart, lt: toEnd },
        ...(outletId !== 'all' ? { outletId } : {}),
      },
      include: { outlet: { select: { id: true, name: true, code: true } } },
      orderBy: { createdAt: 'desc' },
      take: 2000,
    })
    return NextResponse.json({ wastage }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos-wastage:GET]', err)
    return bad('Could not load wastage log', 500)
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const body = await request.json()

    const itemName = String(body?.itemName ?? '').trim()
    if (!itemName) return bad('itemName is required')

    const category = String(body?.category ?? '')
    if (!(WASTAGE_CATEGORIES as readonly string[]).includes(category)) {
      return bad(`category must be one of: ${WASTAGE_CATEGORIES.join(', ')}`)
    }
    const unit = String(body?.unit ?? '')
    if (!(WASTAGE_UNITS as readonly string[]).includes(unit)) {
      return bad(`unit must be one of: ${WASTAGE_UNITS.join(', ')}`)
    }
    const reason = String(body?.reason ?? '')
    if (!(WASTAGE_REASONS as readonly string[]).includes(reason)) {
      return bad(`reason must be one of: ${WASTAGE_REASONS.join(', ')}`)
    }

    const quantity = Number(body?.quantity)
    const unitCost = Number(body?.unitCost)
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return bad('quantity must be a number greater than zero')
    }
    if (!Number.isFinite(unitCost) || unitCost < 0) {
      return bad('unitCost must be a non-negative number')
    }

    // optional outlet — must belong to this property when supplied
    let outletId: string | null = null
    if (typeof body?.outletId === 'string' && body.outletId.trim()) {
      const targetOutletId = body.outletId.trim()
      const outlet = await db.outlet.findFirst({
        where: { id: targetOutletId, propertyId },
        select: { id: true },
      })
      if (!outlet) return bad('Unknown outlet for this property', 404)
      outletId = targetOutletId
    }

    const value = round2(quantity * unitCost)
    const recordedBy = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email

    const wastage = await db.wastageLog.create({
      data: {
        propertyId,
        outletId,
        itemName,
        category,
        quantity,
        unit,
        unitCost,
        value,
        reason,
        recordedBy,
        approvedBy:
          typeof body?.approvedBy === 'string' && body.approvedBy.trim() ? body.approvedBy.trim() : null,
        notes: typeof body?.notes === 'string' && body.notes.trim() ? body.notes.trim() : null,
      },
    })

    // audit trail — every write-off is traceable to the user who logged it
    await db.activityLog.create({
      data: {
        userId: auth.user.userId,
        userName: recordedBy,
        action: 'wastage_logged',
        module: 'POS',
        details: `Logged ${quantity}${unit} ${itemName} (Rs ${value}) — ${reason}`,
        ipAddress: getClientIp(request),
        propertyId,
      },
    }).catch(() => {})

    return NextResponse.json({ wastage }, { status: 201, headers: NO_STORE })
  } catch (err) {
    console.error('[pos-wastage:POST]', err)
    return bad('Could not log wastage', 500)
  }
}
