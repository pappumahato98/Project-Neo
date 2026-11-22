import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { apiErrorFrom } from '@/lib/api-error-detail'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * Tax configuration API.
 *
 * GET    /api/pos/tax-config        → list (seeds VAT 13% + service charge on first use)
 * POST   /api/pos/tax-config        → create
 * PATCH  /api/pos/tax-config?id=…   → update
 * DELETE /api/pos/tax-config?id=…
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

async function ensureDefaults(propertyId: string) {
  const count = await db.taxConfiguration.count({ where: { propertyId } })
  if (count > 0) return
  await db.taxConfiguration.createMany({
    data: [
      { propertyId, name: 'VAT 13%', type: 'vat', rate: 13, isActive: true, isDefault: true, appliesTo: 'all' },
      { propertyId, name: 'Service Charge 10%', type: 'service_charge', rate: 10, isActive: false, isDefault: false, appliesTo: 'food' },
    ],
  })
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    await ensureDefaults(propertyId)

    const configs = await db.taxConfiguration.findMany({
      where: { propertyId },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    })
    return NextResponse.json({ configs }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/tax-config:GET]', err)
    const failure = apiErrorFrom('Could not load tax configuration', err)
    return bad(failure.message, failure.status)
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const body = await request.json()

    const name = String(body?.name ?? '').trim()
    const rate = Number(body?.rate)
    if (!name || !Number.isFinite(rate) || rate < 0) return bad('name and a valid rate are required')

    const config = await db.taxConfiguration.create({
      data: {
        propertyId,
        name,
        type: String(body?.type ?? 'other'),
        rate,
        isActive: body?.isActive !== false,
        isDefault: Boolean(body?.isDefault),
        appliesTo: body?.appliesTo ? String(body.appliesTo) : null,
      },
    })
    return NextResponse.json({ config }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/tax-config:POST]', err)
    return bad('Could not create tax', 500)
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return bad('id query parameter is required')

    const existing = await db.taxConfiguration.findFirst({ where: { id, propertyId } })
    if (!existing) return bad('Tax configuration not found', 404)

    const body = await request.json()
    const data: Record<string, unknown> = {}
    if (body?.name != null) data.name = String(body.name).trim()
    if (body?.type != null) data.type = String(body.type)
    if (body?.rate != null && Number.isFinite(Number(body.rate))) data.rate = Number(body.rate)
    if (body?.isActive != null) data.isActive = Boolean(body.isActive)
    if (body?.isDefault != null) data.isDefault = Boolean(body.isDefault)
    if (body?.appliesTo !== undefined) data.appliesTo = body.appliesTo ? String(body.appliesTo) : null
    if (Object.keys(data).length === 0) return bad('Nothing to update')

    const config = await db.taxConfiguration.update({ where: { id }, data })
    return NextResponse.json({ config }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/tax-config:PATCH]', err)
    return bad('Could not update tax', 500)
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return bad('id query parameter is required')

    const existing = await db.taxConfiguration.findFirst({ where: { id, propertyId } })
    if (!existing) return bad('Tax configuration not found', 404)

    await db.taxConfiguration.delete({ where: { id } })
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/tax-config:DELETE]', err)
    return bad('Could not delete tax', 500)
  }
}
