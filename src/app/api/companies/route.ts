import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedError } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

const NO_STORE = { 'Cache-Control': 'no-store' }

/**
 * Companies (corporate / city-ledger accounts) — the POS terminal's
 * Customer Info tab is the primary consumer: the company combobox lists
 * these, and the "+" quick-create posts new ones here.
 *
 *  GET  /api/companies?search= → { companies: [...] }   (name ▲, take 100)
 *  POST /api/companies         → 201 { company }        (name required, unique per property)
 */
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const { searchParams } = new URL(request.url)
    const search = (searchParams.get('search') ?? '').trim()
    const propertyId = await resolvePropertyId(request)

    const companies = await withRetry(() => db.company.findMany({
      where: {
        propertyId,
        ...(search ? { name: { contains: search } } : {}),
      },
      select: {
        id: true, name: true, address: true, panVatNo: true,
        phone: true, email: true, contactPerson: true, active: true,
      },
      orderBy: { name: 'asc' },
      take: 100,
    }))

    return NextResponse.json({ companies }, { headers: NO_STORE })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Companies API error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch companies', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const body = await request.json()
    const name = String(body.name ?? '').trim()
    if (!name) return cachedError('Company name is required', 400)

    const propertyId = await resolvePropertyId(request)

    const exists = await db.company.findFirst({
      where: { propertyId, name },
      select: { id: true, name: true, address: true, panVatNo: true, phone: true, email: true, contactPerson: true, active: true },
    })
    if (exists) {
      return NextResponse.json({ company: exists, existed: true }, { headers: NO_STORE })
    }

    const company = await withRetry(() => db.company.create({
      data: {
        propertyId,
        name,
        address: body.address ? String(body.address) : null,
        panVatNo: body.panVatNo ? String(body.panVatNo) : null,
        phone: body.phone ? String(body.phone) : null,
        email: body.email ? String(body.email) : null,
        contactPerson: body.contactPerson ? String(body.contactPerson) : null,
      },
      select: {
        id: true, name: true, address: true, panVatNo: true,
        phone: true, email: true, contactPerson: true, active: true,
      },
    }))

    return NextResponse.json({ company }, { status: 201, headers: NO_STORE })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Create company error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create company', 500, msg.substring(0, 300))
  }
}
