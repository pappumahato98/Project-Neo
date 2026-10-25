import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { notifyPosChanged } from '@/lib/realtime-broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager', 'staff'])
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const outletId = searchParams.get('outletId')
    const appliesTo = searchParams.get('appliesTo')

    const where: Record<string, unknown> = { propertyId }
    if (outletId) where.outletId = outletId
    if (appliesTo) where.appliesTo = appliesTo

    const configs = await db.taxConfiguration.findMany({
      where,
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    })

    // noCache — tax edits (toggle/default/delete) must show up immediately
    return cachedJson(configs, request, { noCache: true })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Tax config GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch tax configurations', 500, msg.substring(0, 300))
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()

    if (!body.name || !body.type || body.rate === undefined) {
      return cachedError('name, type, and rate are required', 400)
    }

    // If setting as default, unset other defaults of same type
    if (body.isDefault) {
      await db.taxConfiguration.updateMany({
        where: { type: body.type, isDefault: true },
        data: { isDefault: false },
      })
    }

    const propertyId = await resolvePropertyId(request)
    const config = await db.taxConfiguration.create({
      data: {
        propertyId,
        name: body.name,
        type: body.type,
        rate: body.rate,
        isActive: body.isActive ?? true,
        isDefault: body.isDefault ?? false,
        appliesTo: body.appliesTo ?? 'all',
        outletId: body.outletId ?? null,
      },
    })

    afterMutation('pos')
    notifyPosChanged(propertyId, 'tax_config_created', { configId: config.id })
    return NextResponse.json(config, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Tax config POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create tax configuration', 500, msg.substring(0, 300))
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth
  try {
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return cachedError('id query parameter is required', 400)

    const propertyId = await resolvePropertyId(request)
    const body = await request.json()

    // If setting as default, unset other defaults of same type
    if (body.isDefault) {
      const existing = await db.taxConfiguration.findUnique({ where: { id } })
      if (existing) {
        await db.taxConfiguration.updateMany({
          where: { propertyId, type: existing.type, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        })
      }
    }

    const config = await db.taxConfiguration.update({
      where: { id },
      data: {
        name: body.name ?? undefined,
        type: body.type ?? undefined,
        rate: body.rate ?? undefined,
        isActive: body.isActive ?? undefined,
        isDefault: body.isDefault ?? undefined,
        appliesTo: body.appliesTo ?? undefined,
        outletId: body.outletId !== undefined ? body.outletId : undefined,
      },
    })

    afterMutation('pos')
    notifyPosChanged(propertyId, 'tax_config_updated', { configId: config.id })
    return NextResponse.json(config, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Tax config PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update tax configuration', 500, msg.substring(0, 300))
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return cachedError('id query parameter is required', 400)

    await db.taxConfiguration.delete({ where: { id } })

    afterMutation('pos')
    notifyPosChanged(propertyId, 'tax_config_deleted', { configId: id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Tax config DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete tax configuration', 500, msg.substring(0, 300))
  }
}
