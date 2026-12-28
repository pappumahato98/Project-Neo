import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'
import { findGuestDuplicate, guestLabel } from '@/lib/dedupe'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const category = searchParams.get('category')
    const status = searchParams.get('status')

    const where: Prisma.VendorWhereInput = { propertyId }

    if (category) where.category = category
    if (status) where.status = status

    const vendors = await db.vendor.findMany({ where, orderBy: { name: 'asc' } })

    const total = vendors.length
    const active = vendors.filter((v) => v.status === 'active').length
    const categories = [...new Set(vendors.map((v) => v.category))]

    return cachedJson({ vendors, total, active, categories }, request, { tier: 'long' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Vendors API error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch vendors', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)

    // ── Duplicate vendor block (user request — vendors are the
    //    CRM-linked entities of the purchase flow): same name AND
    //    (same phone, or nothing distinguishes the new one). ──
    if (body.name) {
      const siblings = await db.vendor.findMany({
        where: { propertyId },
        select: { id: true, name: true, phone: true },
        take: 5000,
      })
      const clash = findGuestDuplicate(
        siblings.map((v) => ({ id: v.id, firstName: v.name, lastName: '', phone: v.phone })),
        { firstName: String(body.name), lastName: '', phone: body.phone || null },
      )
      if (clash) {
        const phoneNote = clash.phone ? ` · ${clash.phone}` : ''
        return cachedError(
          `A vendor named "${guestLabel(clash)}" already exists${phoneNote} — vendors cannot be duplicated`,
          409,
        )
      }
    }

    const vendor = await db.vendor.create({
      data: {
        propertyId,
        name: body.name,
        contact: body.contact || null,
        phone: body.phone || null,
        email: body.email || null,
        category: body.category || '',
        rating: body.rating || 0,
        status: body.status || 'active',
        lastOrderDate: body.lastOrderDate ? new Date(body.lastOrderDate) : null,
        totalOrders: body.totalOrders || 0,
        address: body.address || null,
        notes: body.notes || null,
        crmGuestId: body.crmGuestId || null,
      },
    })

    broadcastEvent('vendor:created', vendor)
    return NextResponse.json(vendor, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Vendors POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create vendor', 500, msg.substring(0, 300))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const { id, ...data } = body

    if (!id) {
      return cachedError('ID is required', 400)
    }

    // ── Duplicate vendor block (user request): renaming a vendor to
    //    another vendor's name+phone is rejected. ──
    if (data.name) {
      const existingVendor = await db.vendor.findUnique({ where: { id }, select: { name: true, phone: true } })
      const sameName =
        String(data.name).toLowerCase().replace(/\s+/g, ' ').trim() ===
        String(existingVendor?.name ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
      if (!sameName) {
        const propertyId = await resolvePropertyId(request)
        const siblings = await db.vendor.findMany({
          where: { propertyId },
          select: { id: true, name: true, phone: true },
          take: 5000,
        })
        const clash = findGuestDuplicate(
          siblings.map((v) => ({ id: v.id, firstName: v.name, lastName: '', phone: v.phone })),
          { firstName: String(data.name), lastName: '', phone: data.phone || existingVendor?.phone || null },
          id,
        )
        if (clash) {
          const phoneNote = clash.phone ? ` · ${clash.phone}` : ''
          return cachedError(
            `A vendor named "${guestLabel(clash)}" already exists${phoneNote} — vendors cannot be duplicated`,
            409,
          )
        }
      }
    }

    const vendor = await db.vendor.update({
      where: { id },
      data: {
        name: data.name ?? undefined,
        contact: data.contact ?? undefined,
        phone: data.phone ?? undefined,
        email: data.email ?? undefined,
        category: data.category ?? undefined,
        rating: data.rating ?? undefined,
        status: data.status ?? undefined,
        lastOrderDate: data.lastOrderDate ? new Date(data.lastOrderDate) : undefined,
        totalOrders: data.totalOrders ?? undefined,
        address: data.address ?? undefined,
        notes: data.notes ?? undefined,
        // CRM profile link — null unlinks, string links a Guest/Company profile
        crmGuestId: 'crmGuestId' in data ? (data.crmGuestId || null) : undefined,
      },
    })

    broadcastEvent('vendor:updated', vendor)
    return NextResponse.json(vendor, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Vendors PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update vendor', 500, msg.substring(0, 300))
  }
}
