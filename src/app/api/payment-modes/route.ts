import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// ── Payment modes — Cash / Credit / Bank / Wallet + dedicated ledgers ──
// Seeded with the standard modes on first use; users can add their own
// (e.g. "eSewa Wallet", "HBL Bank Ledger") from the "+" in the purchase form.

const SYSTEM_MODES = [
  { name: 'Cash', kind: 'cash' },
  { name: 'Credit', kind: 'credit' },
  { name: 'Bank', kind: 'bank' },
  { name: 'Wallet', kind: 'wallet' },
]

const KINDS = ['cash', 'credit', 'bank', 'wallet', 'ledger']

async function ensureSystemModes(propertyId: string) {
  const count = await db.paymentMode.count({ where: { propertyId } })
  if (count > 0) return
  for (const m of SYSTEM_MODES) {
    await db.paymentMode
      .upsert({
        where: { name_propertyId: { name: m.name, propertyId } },
        create: { ...m, isSystem: true, propertyId },
        update: {},
      })
      .catch(() => { /* non-fatal */ })
  }
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  try {
    const propertyId = await resolvePropertyId(request)
    await ensureSystemModes(propertyId)

    const modes = await db.paymentMode.findMany({
      where: { propertyId },
      orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }],
      select: { id: true, name: true, kind: true, isSystem: true },
    })

    return cachedJson({ modes }, request, { tier: 'medium' })
  } catch (error) {
    console.error('Payment modes GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch payment modes', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json()
    const { name, kind } = body as { name?: string; kind?: string }
    const trimmed = name?.trim()
    if (!trimmed) return cachedError('Payment mode name is required', 400)
    if (trimmed.length > 40) return cachedError('Payment mode name is too long', 400)

    const propertyId = await resolvePropertyId(request)

    const existing = await db.paymentMode.findUnique({
      where: { name_propertyId: { name: trimmed, propertyId } },
    })
    if (existing) return cachedError(`Payment mode "${trimmed}" already exists`, 409)

    const mode = await db.paymentMode.create({
      data: {
        name: trimmed,
        kind: kind && KINDS.includes(kind) ? kind : 'ledger',
        isSystem: false,
        propertyId,
      },
      select: { id: true, name: true, kind: true, isSystem: true },
    })

    afterMutation('inventory')
    return NextResponse.json({ mode }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Payment mode POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create payment mode', 500, msg.substring(0, 300))
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  try {
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return cachedError('id query parameter is required', 400)

    const propertyId = await resolvePropertyId(request)
    const mode = await db.paymentMode.findFirst({ where: { id, propertyId } })
    if (!mode) return cachedError('Payment mode not found', 404)
    if (mode.isSystem) return cachedError('Built-in payment modes cannot be deleted', 400)

    await db.paymentMode.delete({ where: { id } })
    afterMutation('inventory')
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Payment mode DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete payment mode', 500, msg.substring(0, 300))
  }
}
