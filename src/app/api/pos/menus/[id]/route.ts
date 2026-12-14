import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'
import { broadcast } from '@/lib/realtime-broadcast'
import { afterMutation } from '@/lib/cache'
import {
  isMenuType,
  logMenuActivity,
  menuToDTO,
  postedByFromAuth,
  validateScheduleWindows,
} from '@/lib/pos-menu-mappers'

/**
 * Menu Manager — single menu.
 *
 * PATCH  /api/pos/menus/:id  → partial update; { action: 'publish' } bumps
 *                              version +1 and stamps publishedAt.
 * DELETE /api/pos/menus/:id  → detach items, remove categories, delete menu.
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const existing = await db.menu.findFirst({ where: { id, propertyId } })
    if (!existing) return bad('Menu not found', 404)

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const data: Record<string, unknown> = {}

    if (body?.name != null) {
      const name = String(body.name).trim()
      if (!name) return bad('Menu name cannot be empty')
      data.name = name
    }
    if (body?.type != null) {
      if (!isMenuType(body.type)) {
        return bad('Menu type must be one of: food, beverage, liquor, tobacco, special')
      }
      data.type = body.type
    }
    if (body?.description !== undefined) {
      data.description =
        typeof body.description === 'string' && body.description.trim() !== ''
          ? body.description.trim()
          : null
    }
    if (body?.isActive != null) data.isActive = Boolean(body.isActive)
    if (body?.sortOrder != null) {
      if (!Number.isFinite(Number(body.sortOrder))) return bad('sortOrder must be a number')
      data.sortOrder = Number(body.sortOrder)
    }

    // Effective window — ISO string sets, null clears.
    if (body?.effectiveFrom !== undefined) {
      if (body.effectiveFrom == null || body.effectiveFrom === '') {
        data.effectiveFrom = null
      } else if (typeof body.effectiveFrom === 'string') {
        const d = new Date(body.effectiveFrom)
        if (Number.isNaN(d.getTime())) return bad('effectiveFrom must be a valid date')
        data.effectiveFrom = d
      } else {
        return bad('effectiveFrom must be a valid date')
      }
    }
    if (body?.effectiveTo !== undefined) {
      if (body.effectiveTo == null || body.effectiveTo === '') {
        data.effectiveTo = null
      } else if (typeof body.effectiveTo === 'string') {
        const d = new Date(body.effectiveTo)
        if (Number.isNaN(d.getTime())) return bad('effectiveTo must be a valid date')
        data.effectiveTo = d
      } else {
        return bad('effectiveTo must be a valid date')
      }
    }

    // Weekly schedule windows — array sets, null clears.
    if (body?.schedule !== undefined) {
      if (body.schedule == null) {
        data.schedule = null
      } else {
        const validated = validateScheduleWindows(body.schedule)
        if (!validated.ok) return bad(validated.error)
        data.schedule = JSON.stringify(validated.value)
      }
    }

    // Publish action — bump version and stamp the publish time.
    const publishing = body?.action === 'publish'
    if (publishing) {
      data.version = existing.version + 1
      data.publishedAt = new Date()
    }

    if (Object.keys(data).length === 0) return bad('Nothing to update')

    const menu = await db.menu.update({
      where: { id },
      data,
      include: {
        outlet: { select: { name: true } },
        _count: { select: { categories: true, items: true } },
      },
    })

    const postedBy = postedByFromAuth(auth.user)
    if (publishing) {
      await logMenuActivity(
        propertyId,
        'menu_published',
        `Menu "${menu.name}" published as v${menu.version}`,
        postedBy,
      )
    } else {
      await logMenuActivity(
        propertyId,
        'menu_updated',
        `Menu "${menu.name}" updated (${Object.keys(data).join(', ')})`,
        postedBy,
      )
    }
    void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
    afterMutation('pos')

    return NextResponse.json(
      { menu: menuToDTO(menu, menu._count.categories, menu._count.items) },
      { headers: NO_STORE },
    )
  } catch (err) {
    console.error('[pos/menus:PATCH]', err)
    return bad('Could not update menu', 500)
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const existing = await db.menu.findFirst({
      where: { id, propertyId },
      include: { outlet: { select: { name: true } } },
    })
    if (!existing) return bad('Menu not found', 404)

    // Items keep living — they just lose their menu/category links. Categories
    // must go first (they FK to the menu); items reference categories via a
    // nullable categoryId, so null those links before deleting the tree.
    await db.menuItem.updateMany({
      where: { menuId: id, propertyId },
      data: { menuId: null },
    })
    const categories = await db.menuCategory.findMany({
      where: { menuId: id, propertyId },
      select: { id: true },
    })
    const categoryIds = categories.map((c) => c.id)
    if (categoryIds.length > 0) {
      await db.menuItem.updateMany({
        where: { categoryId: { in: categoryIds }, propertyId },
        data: { categoryId: null },
      })
      await db.menuCategory.deleteMany({ where: { id: { in: categoryIds }, propertyId } })
    }
    await db.menu.delete({ where: { id } })

    const postedBy = postedByFromAuth(auth.user)
    await logMenuActivity(
      propertyId,
      'menu_deleted',
      `Menu "${existing.name}" deleted (${categoryIds.length} categories detached, items unlinked)`,
      postedBy,
    )
    void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
    afterMutation('pos')

    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menus:DELETE]', err)
    return bad('Could not delete menu', 500)
  }
}
