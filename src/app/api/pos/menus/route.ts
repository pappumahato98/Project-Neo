import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { apiErrorFrom } from '@/lib/api-error-detail'
import { withModuleResilience } from '@/lib/resilience/guard'
import { broadcast } from '@/lib/realtime-broadcast'
import { afterMutation } from '@/lib/cache'
import {
  generateQrSlug,
  isMenuType,
  logMenuActivity,
  menuToDTO,
  postedByFromAuth,
  validateScheduleWindows,
} from '@/lib/pos-menu-mappers'

/**
 * Menu Manager — menu collection.
 *
 * GET  /api/pos/menus            → { menus: MenuDTO[] } (with outletName,
 *                                  categoryCount, itemCount)
 * POST /api/pos/menus            → create a menu (qrSlug auto-generated)
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)

    const rows = await db.menu.findMany({
      where: { propertyId },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        outlet: { select: { name: true } },
        _count: { select: { categories: true, items: true } },
      },
    })

    const menus = rows.map((row) => menuToDTO(row, row._count.categories, row._count.items))
    return NextResponse.json({ menus }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menus:GET]', err)
    const failure = apiErrorFrom('Could not load menus', err)
    return bad(failure.message, failure.status)
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>

    const name = String(body?.name ?? '').trim()
    if (!name) return bad('Menu name is required')
    if (!isMenuType(body?.type)) {
      return bad('Menu type must be one of: food, beverage, liquor, tobacco, special')
    }
    const type = body.type

    // Outlet ownership — a menu may be property-wide (outletId null).
    let outletId: string | null = null
    if (typeof body?.outletId === 'string' && body.outletId.trim() !== '') {
      const outlet = await db.outlet.findFirst({ where: { id: body.outletId, propertyId } })
      if (!outlet) return bad('Outlet not found', 404)
      outletId = outlet.id
    }

    const description =
      typeof body?.description === 'string' && body.description.trim() !== ''
        ? body.description.trim()
        : null

    const effectiveFrom =
      body?.effectiveFrom != null && body.effectiveFrom !== '' ? new Date(String(body.effectiveFrom)) : null
    if (effectiveFrom && Number.isNaN(effectiveFrom.getTime())) {
      return bad('effectiveFrom must be a valid date')
    }
    const effectiveTo =
      body?.effectiveTo != null && body.effectiveTo !== '' ? new Date(String(body.effectiveTo)) : null
    if (effectiveTo && Number.isNaN(effectiveTo.getTime())) {
      return bad('effectiveTo must be a valid date')
    }

    let schedule: string | null = null
    if (body?.schedule != null) {
      const validated = validateScheduleWindows(body.schedule)
      if (!validated.ok) return bad(validated.error)
      schedule = JSON.stringify(validated.value)
    }

    const sortOrder = Number.isFinite(Number(body?.sortOrder)) ? Number(body.sortOrder) : 0

    const qrSlug = await generateQrSlug(name)

    const menu = await db.menu.create({
      data: {
        propertyId,
        name,
        type,
        description,
        outletId,
        schedule,
        qrSlug,
        sortOrder,
        ...(effectiveFrom ? { effectiveFrom } : {}),
        ...(effectiveTo ? { effectiveTo } : {}),
      },
      include: {
        outlet: { select: { name: true } },
        _count: { select: { categories: true, items: true } },
      },
    })

    const postedBy = postedByFromAuth(auth.user)
    const outletNote = menu.outlet ? ` for ${menu.outlet.name}` : ' (property-wide)'
    await logMenuActivity(
      propertyId,
      'menu_created',
      `Menu "${name}" (${type}) created${outletNote} · QR slug ${qrSlug}`,
      postedBy,
    )
    void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
    afterMutation('pos')

    return NextResponse.json(
      { menu: menuToDTO(menu, menu._count.categories, menu._count.items) },
      { headers: NO_STORE },
    )
  } catch (err) {
    console.error('[pos/menus:POST]', err)
    return bad('Could not create menu', 500)
  }
}
