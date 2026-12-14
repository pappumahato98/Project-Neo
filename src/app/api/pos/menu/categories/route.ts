import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'
import { broadcast } from '@/lib/realtime-broadcast'
import { afterMutation } from '@/lib/cache'
import { logMenuActivity, postedByFromAuth } from '@/lib/pos-menu-mappers'
import type { MenuCategoryDTO } from '@/lib/pos-admin-types'

/**
 * Menu Manager — category tree (MenuCategory with self-nesting parentId).
 *
 * GET    /api/pos/menu/categories?menuId=…   → { categories: MenuCategoryDTO[] } (nested)
 * POST   /api/pos/menu/categories            → { category } — { menuId, parentId?, name, … }
 * PATCH  /api/pos/menu/categories?id=…       → { category } — partial (cycle-safe re-parenting)
 * DELETE /api/pos/menu/categories?id=…       → { ok: true } — items unlinked, subtree removed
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
    const { searchParams } = new URL(request.url)
    const menuId = searchParams.get('menuId')
    if (!menuId) return bad('menuId query parameter is required')

    const menu = await db.menu.findFirst({ where: { id: menuId, propertyId } })
    if (!menu) return bad('Menu not found', 404)

    const rows = await db.menuCategory.findMany({
      where: { menuId, propertyId },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { items: true } } },
    })

    // Build the nested tree from the flat rows (rows are already sorted, so
    // children append in sortOrder; orphans surface as roots instead of
    // silently disappearing).
    const nodes = new Map<string, MenuCategoryDTO>()
    for (const row of rows) {
      nodes.set(row.id, {
        id: row.id,
        menuId: row.menuId,
        parentId: row.parentId,
        name: row.name,
        nameNp: row.nameNp,
        iconKey: row.iconKey,
        sortOrder: row.sortOrder,
        isActive: row.isActive,
        itemCount: row._count.items,
        children: [],
      })
    }
    const roots: MenuCategoryDTO[] = []
    for (const node of nodes.values()) {
      if (node.parentId && nodes.has(node.parentId)) {
        nodes.get(node.parentId)!.children.push(node)
      } else {
        roots.push(node)
      }
    }

    return NextResponse.json({ categories: roots }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu/categories:GET]', err)
    return bad('Could not load categories', 500)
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

    const menuId = String(body?.menuId ?? '')
    if (!menuId) return bad('menuId is required')
    const menu = await db.menu.findFirst({ where: { id: menuId, propertyId } })
    if (!menu) return bad('Menu not found', 404)

    const name = String(body?.name ?? '').trim()
    if (!name) return bad('Category name is required')

    let parentId: string | null = null
    if (typeof body?.parentId === 'string' && body.parentId.trim() !== '') {
      const parent = await db.menuCategory.findFirst({ where: { id: body.parentId, propertyId } })
      if (!parent) return bad('Parent category not found', 404)
      if (parent.menuId !== menuId) {
        return bad('Parent category belongs to a different menu')
      }
      parentId = parent.id
    }

    const sortOrder = Number.isFinite(Number(body?.sortOrder)) ? Number(body.sortOrder) : 0

    const category = await db.menuCategory.create({
      data: {
        propertyId,
        menuId,
        parentId,
        name,
        nameNp: typeof body?.nameNp === 'string' && body.nameNp.trim() !== '' ? body.nameNp.trim() : null,
        iconKey: typeof body?.iconKey === 'string' && body.iconKey.trim() !== '' ? body.iconKey.trim() : null,
        sortOrder,
      },
    })

    const postedBy = postedByFromAuth(auth.user)
    await logMenuActivity(
      propertyId,
      'category_created',
      `Category "${name}" created in menu "${menu.name}"${parentId ? ' (subcategory)' : ''}`,
      postedBy,
    )
    void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
    afterMutation('pos')

    return NextResponse.json(
      {
        category: {
          id: category.id,
          menuId: category.menuId,
          parentId: category.parentId,
          name: category.name,
          nameNp: category.nameNp,
          iconKey: category.iconKey,
          sortOrder: category.sortOrder,
          isActive: category.isActive,
          itemCount: 0,
          children: [],
        } satisfies MenuCategoryDTO,
      },
      { headers: NO_STORE },
    )
  } catch (err) {
    console.error('[pos/menu/categories:POST]', err)
    return bad('Could not create category', 500)
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return bad('id query parameter is required')

    const existing = await db.menuCategory.findFirst({ where: { id, propertyId } })
    if (!existing) return bad('Category not found', 404)

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const data: Record<string, unknown> = {}

    if (body?.name != null) {
      const name = String(body.name).trim()
      if (!name) return bad('Category name cannot be empty')
      data.name = name
    }
    if (body?.nameNp !== undefined) {
      data.nameNp = typeof body.nameNp === 'string' && body.nameNp.trim() !== '' ? body.nameNp.trim() : null
    }
    if (body?.iconKey !== undefined) {
      data.iconKey = typeof body.iconKey === 'string' && body.iconKey.trim() !== '' ? body.iconKey.trim() : null
    }
    if (body?.sortOrder != null) {
      if (!Number.isFinite(Number(body.sortOrder))) return bad('sortOrder must be a number')
      data.sortOrder = Number(body.sortOrder)
    }
    if (body?.isActive != null) data.isActive = Boolean(body.isActive)

    if (body?.parentId !== undefined) {
      if (body.parentId == null || body.parentId === '') {
        data.parentId = null
      } else {
        const parentId = String(body.parentId)
        if (parentId === id) return bad('A category cannot be its own parent')
        const parent = await db.menuCategory.findFirst({ where: { id: parentId, propertyId } })
        if (!parent) return bad('Parent category not found', 404)
        if (parent.menuId !== existing.menuId) {
          return bad('Parent category belongs to a different menu')
        }
        // Cycle guard: walk up from the candidate parent — if we ever reach
        // this category, the re-parent would create a loop.
        let cursor: string | null = parentId
        let guard = 0
        while (cursor && guard++ < 100) {
          if (cursor === id) {
            return bad('Cannot move a category under one of its own descendants')
          }
          const node = await db.menuCategory.findFirst({
            where: { id: cursor, propertyId },
            select: { parentId: true },
          })
          cursor = node?.parentId ?? null
        }
        data.parentId = parentId
      }
    }

    if (Object.keys(data).length === 0) return bad('Nothing to update')

    const category = await db.menuCategory.update({ where: { id }, data })
    const itemCount = await db.menuItem.count({ where: { categoryId: id, propertyId } })

    const postedBy = postedByFromAuth(auth.user)
    await logMenuActivity(
      propertyId,
      'category_updated',
      `Category "${category.name}" updated (${Object.keys(data).join(', ')})`,
      postedBy,
    )
    void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
    afterMutation('pos')

    return NextResponse.json(
      {
        category: {
          id: category.id,
          menuId: category.menuId,
          parentId: category.parentId,
          name: category.name,
          nameNp: category.nameNp,
          iconKey: category.iconKey,
          sortOrder: category.sortOrder,
          isActive: category.isActive,
          itemCount,
          children: [],
        } satisfies MenuCategoryDTO,
      },
      { headers: NO_STORE },
    )
  } catch (err) {
    console.error('[pos/menu/categories:PATCH]', err)
    return bad('Could not update category', 500)
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return bad('id query parameter is required')

    const existing = await db.menuCategory.findFirst({ where: { id, propertyId } })
    if (!existing) return bad('Category not found', 404)

    // Collect the whole subtree (BFS), unlink items, then delete deepest-first
    // so the self-referencing parentId FK never trips.
    const subtree: string[] = []
    const queue = [id]
    const seen = new Set<string>([id])
    while (queue.length > 0) {
      const current = queue.shift()!
      subtree.push(current)
      const children = await db.menuCategory.findMany({
        where: { parentId: current, propertyId },
        select: { id: true },
      })
      for (const child of children) {
        if (!seen.has(child.id)) {
          seen.add(child.id)
          queue.push(child.id)
        }
      }
    }

    await db.menuItem.updateMany({
      where: { categoryId: { in: subtree }, propertyId },
      data: { categoryId: null },
    })
    for (let i = subtree.length - 1; i >= 0; i--) {
      await db.menuCategory.delete({ where: { id: subtree[i] } })
    }

    const postedBy = postedByFromAuth(auth.user)
    await logMenuActivity(
      propertyId,
      'category_deleted',
      `Category "${existing.name}" deleted${subtree.length > 1 ? ` (with ${subtree.length - 1} subcategories)` : ''}`,
      postedBy,
    )
    void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
    afterMutation('pos')

    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu/categories:DELETE]', err)
    return bad('Could not delete category', 500)
  }
}
