import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { apiErrorFrom } from '@/lib/api-error-detail'
import { withModuleResilience } from '@/lib/resilience/guard'
import { broadcast } from '@/lib/realtime-broadcast'
import { afterMutation } from '@/lib/cache'
import {
  isStation,
  logMenuActivity,
  menuItemToDTO,
  parsePrice,
  postedByFromAuth,
  round2,
  validateComboItems,
  validateDietary,
  validateNutrition,
  validateScheduleWindows,
  validateSeasonalDate,
} from '@/lib/pos-menu-mappers'
import type { MenuItemDTOWithNames } from '@/lib/pos-menu-mappers'

/**
 * Menu manager API — CRUD for outlet menu items.
 *
 * GET    /api/pos/menu[?outletId=…]   → { items: MenuItemDTO[] } (menu link,
 *                                       category, modifier groups, price
 *                                       overrides and recipe cost included)
 * POST   /api/pos/menu                → create { outletId, name, category, price,
 *                                       taxRate, available, …menu-manager fields }
 *          { action: 'bulk', ids, patch }            → bulk field patch
 *          { action: 'copy_to_outlets', ids, outletIds } → clone items per outlet
 * PATCH  /api/pos/menu?id=…           → partial update
 * DELETE /api/pos/menu?id=…            → soft-delete when order history exists
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

/** Full include set for the MenuItemDTO wire shape (single source for the file). */
const FULL_ITEM_INCLUDE = {
  outlet: { select: { name: true } },
  menu: { select: { name: true } },
  categoryRef: { select: { name: true } },
  recipe: {
    select: {
      id: true,
      name: true,
      servings: true,
      isActive: true,
      ingredients: { select: { quantity: true, inventoryItem: { select: { unitCost: true } } } },
    },
  },
  modifierGroups: { include: { options: true } },
  priceOverrides: true,
} as const

/** id → name map for resolving price-override outlet names (bare column, no relation). */
async function outletNameLookupFor(propertyId: string): Promise<Record<string, string>> {
  const outlets = await db.outlet.findMany({ where: { propertyId }, select: { id: true, name: true } })
  const lookup: Record<string, string> = {}
  for (const o of outlets) lookup[o.id] = o.name
  return lookup
}

async function fetchMenuItemDTO(id: string): Promise<MenuItemDTOWithNames | null> {
  const row = await db.menuItem.findFirst({ where: { id }, include: FULL_ITEM_INCLUDE })
  if (!row) return null
  const lookup = await outletNameLookupFor(row.propertyId)
  return menuItemToDTO(row, lookup)
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const outletId = searchParams.get('outletId')

    const [rows, outlets] = await Promise.all([
      db.menuItem.findMany({
        where: { propertyId, ...(outletId ? { outletId } : {}) },
        orderBy: [{ outletId: 'asc' }, { category: 'asc' }, { name: 'asc' }],
        include: FULL_ITEM_INCLUDE,
      }),
      outletNameLookupFor(propertyId),
    ])
    const items = rows.map((row) => menuItemToDTO(row, outlets))
    return NextResponse.json({ items }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu:GET]', err)
    const failure = apiErrorFrom('Could not load menu', err)
    return bad(failure.message, failure.status)
  }
}

// ─── Shared optional-field validation (POST / PATCH / bulk patch) ───────────

type PatchResult =
  | { data: Record<string, unknown>; error?: undefined; errorStatus?: undefined }
  | { data?: undefined; error: string; errorStatus?: number }

/**
 * Collect and validate the optional menu-manager fields from a request body.
 * Returns the Prisma-ready data object, or a human error. Null/'' clears a
 * nullable link (menuId, categoryId, recipeId, station, …), arrays/objects
 * are validated then JSON-stringified into their DB columns.
 */
async function collectMenuPatchFields(
  body: Record<string, unknown>,
  propertyId: string,
): Promise<PatchResult> {
  const data: Record<string, unknown> = {}

  if (body.name != null) {
    const name = String(body.name).trim()
    if (!name) return { error: 'Item name cannot be empty' }
    data.name = name
  }
  if (body.category != null) {
    data.category = String(body.category).trim() || 'General'
  }
  if (body.price != null) {
    const price = parsePrice(body.price)
    if (!Number.isFinite(price) || price < 0) {
      return { error: 'A valid price is required — e.g. 450 or 1,200' }
    }
    data.price = round2(price)
  }
  if (body.taxRate != null) {
    const rate = parsePrice(body.taxRate)
    if (!Number.isFinite(rate) || rate < 0) return { error: 'A valid tax rate is required' }
    data.taxRate = rate
  }
  if (body.available != null) data.available = Boolean(body.available)
  if (body.sortOrder != null) {
    if (!Number.isFinite(Number(body.sortOrder))) return { error: 'sortOrder must be a number' }
    data.sortOrder = Number(body.sortOrder)
  }

  // Recipe link — '' or null unlinks; a real id must belong to this property.
  if (body.recipeId !== undefined) {
    const recipeId =
      typeof body.recipeId === 'string' && body.recipeId.trim() !== '' ? body.recipeId.trim() : null
    if (recipeId) {
      const recipe = await db.recipe.findFirst({ where: { id: recipeId, propertyId } })
      if (!recipe) return { error: 'Recipe not found', errorStatus: 404 }
    }
    data.recipeId = recipeId
  }

  // Menu link — '' or null detaches the item from any menu.
  if (body.menuId !== undefined) {
    if (body.menuId == null || body.menuId === '') {
      data.menuId = null
    } else {
      const menu = await db.menu.findFirst({ where: { id: String(body.menuId), propertyId } })
      if (!menu) return { error: 'Menu not found', errorStatus: 404 }
      data.menuId = menu.id
    }
  }

  // Category link (MenuCategory tree node) — must belong to the same property
  // (and, when both are in the same patch, the same menu).
  if (body.categoryId !== undefined) {
    if (body.categoryId == null || body.categoryId === '') {
      data.categoryId = null
    } else {
      const category = await db.menuCategory.findFirst({
        where: { id: String(body.categoryId), propertyId },
      })
      if (!category) return { error: 'Category not found', errorStatus: 404 }
      if (typeof data.menuId === 'string' && category.menuId !== data.menuId) {
        return { error: 'Category belongs to a different menu' }
      }
      data.categoryId = category.id
    }
  }

  // Plain nullable text fields.
  for (const field of ['sku', 'code', 'description', 'imageUrl', 'nameNp'] as const) {
    if (body[field] !== undefined) {
      data[field] =
        typeof body[field] === 'string' && (body[field] as string).trim() !== ''
          ? (body[field] as string).trim()
          : null
    }
  }

  if (body.spiceLevel != null) {
    const level = Number(body.spiceLevel)
    if (!Number.isInteger(level) || level < 0 || level > 3) {
      return { error: 'spiceLevel must be 0 (none), 1 (mild), 2 (medium) or 3 (hot)' }
    }
    data.spiceLevel = level
  }

  if (body.dietary !== undefined) {
    if (body.dietary == null) {
      data.dietary = null
    } else {
      const validated = validateDietary(body.dietary)
      if (!validated.ok) return { error: validated.error }
      data.dietary = JSON.stringify(validated.value)
    }
  }
  if (body.allergens !== undefined) {
    if (body.allergens == null) {
      data.allergens = null
    } else {
      const validated = validateDietary(body.allergens) // same shape: string array
      if (!validated.ok) return { error: 'allergens must be an array of strings' }
      data.allergens = JSON.stringify(validated.value)
    }
  }
  if (body.nutrition !== undefined) {
    if (body.nutrition == null) {
      data.nutrition = null
    } else {
      const validated = validateNutrition(body.nutrition)
      if (!validated.ok) return { error: validated.error }
      data.nutrition = JSON.stringify(validated.value)
    }
  }

  if (body.station !== undefined) {
    if (body.station == null || body.station === '') {
      data.station = null
    } else if (isStation(body.station)) {
      data.station = body.station
    } else {
      return { error: 'station must be one of: hot_kitchen, cold_kitchen, bar, grill, bakery' }
    }
  }

  if (body.prepMinutes !== undefined) {
    if (body.prepMinutes == null || body.prepMinutes === '') {
      data.prepMinutes = null
    } else {
      const mins = Number(body.prepMinutes)
      if (!Number.isInteger(mins) || mins < 0) {
        return { error: 'prepMinutes must be a non-negative integer' }
      }
      data.prepMinutes = mins
    }
  }

  if (body.isCombo != null) data.isCombo = Boolean(body.isCombo)

  if (body.comboItems !== undefined) {
    if (body.comboItems == null) {
      data.comboItems = null
    } else {
      const validated = validateComboItems(body.comboItems)
      if (!validated.ok) return { error: validated.error }
      const componentIds = [...new Set(validated.value.map((c) => c.menuItemId))]
      if (componentIds.length > 0) {
        const found = await db.menuItem.findMany({
          where: { id: { in: componentIds }, propertyId },
          select: { id: true },
        })
        if (found.length !== componentIds.length) {
          return { error: 'One or more combo component items were not found' }
        }
      }
      data.comboItems = JSON.stringify(validated.value)
    }
  }

  if (body.schedule !== undefined) {
    if (body.schedule == null) {
      data.schedule = null
    } else {
      const validated = validateScheduleWindows(body.schedule)
      if (!validated.ok) return { error: validated.error }
      data.schedule = JSON.stringify(validated.value)
    }
  }

  if (body.seasonalFrom !== undefined) {
    if (body.seasonalFrom == null || body.seasonalFrom === '') {
      data.seasonalFrom = null
    } else {
      const validated = validateSeasonalDate(body.seasonalFrom, 'seasonalFrom')
      if (!validated.ok) return { error: validated.error }
      data.seasonalFrom = validated.value
    }
  }
  if (body.seasonalTo !== undefined) {
    if (body.seasonalTo == null || body.seasonalTo === '') {
      data.seasonalTo = null
    } else {
      const validated = validateSeasonalDate(body.seasonalTo, 'seasonalTo')
      if (!validated.ok) return { error: validated.error }
      data.seasonalTo = validated.value
    }
  }

  if (body.isSoldOut != null) data.isSoldOut = Boolean(body.isSoldOut)
  if (body.stockTracked != null) data.stockTracked = Boolean(body.stockTracked)

  return { data }
}

// ─── POST — create item / bulk patch / copy to outlets ─────────────────────

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const postedBy = postedByFromAuth(auth.user)

    // ── Bulk field patch ──
    if (body?.action === 'bulk') {
      const ids = Array.isArray(body.ids) ? body.ids.map((v) => String(v)).filter((s) => s !== '') : []
      if (ids.length === 0) {
        return bad('ids must be a non-empty array of menu item ids')
      }
      const patch = (body.patch ?? {}) as Record<string, unknown>
      const collected = await collectMenuPatchFields(patch, propertyId)
      if (collected.error) return bad(collected.error, collected.errorStatus ?? 400)
      if (Object.keys(collected.data).length === 0) return bad('Nothing to update')

      const result = await db.menuItem.updateMany({
        where: { propertyId, id: { in: ids } },
        data: collected.data,
      })

      await logMenuActivity(
        propertyId,
        'menu_item_bulk_updated',
        `Bulk update applied to ${result.count} item(s): ${Object.keys(collected.data).join(', ')}`,
        postedBy,
      )
      void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
      afterMutation('pos')
      return NextResponse.json({ ok: true, updated: result.count }, { headers: NO_STORE })
    }

    // ── Copy items to other outlets ──
    if (body?.action === 'copy_to_outlets') {
      const ids = Array.isArray(body.ids) ? body.ids.map((v) => String(v)).filter((s) => s !== '') : []
      const outletIds = Array.isArray(body.outletIds)
        ? body.outletIds.map((v) => String(v)).filter((s) => s !== '')
        : []
      if (ids.length === 0) return bad('ids must be a non-empty array of menu item ids')
      if (outletIds.length === 0) return bad('outletIds must be a non-empty array of outlets')

      const outlets = await db.outlet.findMany({
        where: { id: { in: outletIds }, propertyId },
        select: { id: true, name: true },
      })
      if (outlets.length !== new Set(outletIds).size) return bad('Outlet not found', 404)

      const sources = await db.menuItem.findMany({
        where: { id: { in: ids }, propertyId },
        include: { menu: { select: { id: true, outletId: true } } },
      })
      if (sources.length === 0) return bad('Menu items not found', 404)

      let created = 0
      for (const outletId of new Set(outletIds)) {
        for (const src of sources) {
          // Same name is fine per-outlet — suffix only on a clash.
          let name = src.name
          if (await db.menuItem.findFirst({ where: { outletId, name, propertyId }, select: { id: true } })) {
            name = `${src.name} (copy)`
            let n = 2
            while (
              await db.menuItem.findFirst({ where: { outletId, name, propertyId }, select: { id: true } })
            ) {
              name = `${src.name} (copy ${n++})`
            }
          }
          // SKUs are property-scoped — de-duplicate with a -2, -3… suffix.
          let sku = src.sku
          if (sku) {
            let n = 2
            while (await db.menuItem.findFirst({ where: { sku, propertyId }, select: { id: true } })) {
              sku = `${src.sku}-${n++}`
            }
          }
          // Keep the menu/category links only when they stay valid for the
          // target outlet (property-wide menus, or the menu's own outlet).
          const keepMenuId =
            src.menuId && (src.menu?.outletId == null || src.menu.outletId === outletId)
              ? src.menuId
              : null

          await db.menuItem.create({
            data: {
              propertyId,
              outletId,
              name,
              category: src.category,
              price: src.price,
              taxRate: src.taxRate,
              available: src.available,
              allergens: src.allergens,
              sortOrder: src.sortOrder,
              recipeId: src.recipeId,
              menuId: keepMenuId,
              categoryId: keepMenuId ? src.categoryId : null,
              sku,
              code: src.code,
              description: src.description,
              imageUrl: src.imageUrl,
              nameNp: src.nameNp,
              spiceLevel: src.spiceLevel,
              dietary: src.dietary,
              nutrition: src.nutrition,
              station: src.station,
              prepMinutes: src.prepMinutes,
              isCombo: src.isCombo,
              comboItems: src.comboItems,
              schedule: src.schedule,
              seasonalFrom: src.seasonalFrom,
              seasonalTo: src.seasonalTo,
              isSoldOut: src.isSoldOut,
              stockTracked: src.stockTracked,
              // modifier groups + price overrides intentionally NOT copied
            },
          })
          created++
        }
      }

      await logMenuActivity(
        propertyId,
        'menu_item_copied',
        `Copied ${created} item(s) to ${new Set(outletIds).size} outlet(s)`,
        postedBy,
      )
      void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
      afterMutation('pos')
      return NextResponse.json({ ok: true, created }, { headers: NO_STORE })
    }

    // ── Regular single/multi-outlet create ──
    // `outletIds` (array) creates the SAME item in every selected outlet in one
    // request (user request: pick multiple branches when adding a menu item);
    // the legacy single `outletId` string still works and takes precedence.
    const rawOutletIds = Array.isArray(body?.outletIds)
      ? [...new Set(body.outletIds.map((v) => String(v)).filter((s) => s !== ''))]
      : []
    const outletIds = rawOutletIds.length > 0
      ? rawOutletIds
      : String(body?.outletId ?? '') !== ''
        ? [String(body?.outletId)]
        : []
    const name = String(body?.name ?? '').trim()
    const price = parsePrice(body?.price)
    if (outletIds.length === 0 || !name) {
      return bad('outletId and name are required')
    }
    if (!Number.isFinite(price) || price < 0) {
      return bad('A valid price is required — e.g. 450 or 1,200')
    }
    const outlets = await db.outlet.findMany({
      where: { id: { in: outletIds }, propertyId },
      select: { id: true, name: true },
    })
    if (outlets.length !== new Set(outletIds).size) {
      return bad('One or more outlets were not found', 404)
    }

    // ── Duplicate product block (user request): a menu item may not
    //    share its name with another item in the SAME outlet (compared
    //    case-insensitively — "Momo" === "momo"). Same name across
    //    different outlets stays allowed, as does the copy flow's
    //    explicit "(copy)" suffixing. ──
    const siblings = await db.menuItem.findMany({
      where: { propertyId },
      select: { id: true, name: true, outletId: true },
      take: 5000,
    })
    const nameK = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()
    for (const outlet of outlets) {
      const clash = siblings.find(
        (m) => m.outletId === outlet.id && nameK(m.name) === nameK(name),
      )
      if (clash) {
        return bad(
          `A menu item named "${clash.name}" already exists in ${outlet.name} — products cannot be duplicated by name`,
          409,
        )
      }
    }

    const collected = await collectMenuPatchFields(body, propertyId)
    if (collected.error) return bad(collected.error, collected.errorStatus ?? 400)

    const createData: Record<string, unknown> = {
      propertyId,
      ...collected.data,
    }
    createData.name = name // required — never silently dropped
    createData.price = round2(price)
    createData.category = (createData.category as string) ?? 'General'
    createData.taxRate = createData.taxRate ?? 0.13
    createData.available = createData.available ?? true

    // SKU is property-scoped — when the same body creates the item in several
    // outlets, suffix -2, -3… per extra outlet so the unique index holds.
    const sku = createData.sku as string | null | undefined
    const createdItems: { id: string }[] = []
    for (let i = 0; i < outlets.length; i++) {
      const outlet = outlets[i]
      const perOutlet = { ...createData, outletId: outlet.id }
      if (i > 0 && typeof sku === 'string' && sku !== '') {
        let n = i + 1
        let candidate = `${sku}-${n}`
        while (await db.menuItem.findFirst({ where: { sku: candidate, propertyId }, select: { id: true } })) {
          candidate = `${sku}-${++n}`
        }
        perOutlet.sku = candidate
      }
      const item = await db.menuItem.create({ data: perOutlet })
      createdItems.push({ id: item.id })
    }

    await logMenuActivity(
      propertyId,
      'menu_item_created',
      outlets.length === 1
        ? `Menu item "${name}" created for ${outlets[0].name} (Rs ${round2(price)})`
        : `Menu item "${name}" created for ${outlets.length} outlets (Rs ${round2(price)})`,
      postedBy,
    )
    void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
    afterMutation('pos')

    // single-outlet callers keep the legacy { item } shape; multi-outlet gets
    // { items } (plus `item` = the first, so legacy readers never break)
    const items = await Promise.all(createdItems.map((it) => fetchMenuItemDTO(it.id)))
    return NextResponse.json(
      {
        item: items[0] ?? null,
        items: items.filter((it): it is MenuItemDTOWithNames => it !== null),
        created: createdItems.length,
      },
      { headers: NO_STORE },
    )
  } catch (err) {
    console.error('[pos/menu:POST]', err)
    return bad('Could not create menu item', 500)
  }
}

// ─── PATCH — partial update ────────────────────────────────────────────────

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return bad('id query parameter is required')

    const existing = await db.menuItem.findFirst({ where: { id, propertyId } })
    if (!existing) return bad('Menu item not found', 404)

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const collected = await collectMenuPatchFields(body, propertyId)
    if (collected.error) return bad(collected.error, collected.errorStatus ?? 400)
    if (Object.keys(collected.data).length === 0) return bad('Nothing to update')

    // ── Duplicate product block (user request): renaming an item to
    //    another item's name within the SAME outlet is rejected. ──
    const newName = typeof collected.data.name === 'string' ? collected.data.name.trim() : ''
    if (newName) {
      const nameK = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()
      if (nameK(newName) !== nameK(existing.name)) {
        const siblings = await db.menuItem.findMany({
          where: { propertyId, outletId: existing.outletId },
          select: { id: true, name: true },
          take: 5000,
        })
        const clash = siblings.find(
          (m) => m.id !== id && nameK(m.name) === nameK(newName),
        )
        if (clash) {
          return bad(
            `A menu item named "${clash.name}" already exists in this outlet — products cannot be duplicated by name`,
            409,
          )
        }
      }
    }

    await db.menuItem.update({ where: { id }, data: collected.data })

    const postedBy = postedByFromAuth(auth.user)
    await logMenuActivity(
      propertyId,
      'menu_item_updated',
      `Menu item "${existing.name}" updated (${Object.keys(collected.data).join(', ')})`,
      postedBy,
    )
    void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
    afterMutation('pos')

    return NextResponse.json({ item: await fetchMenuItemDTO(id) }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu:PATCH]', err)
    return bad('Could not update menu item', 500)
  }
}

// ─── DELETE — hard delete, or soft-delete when order history exists ────────

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return bad('id query parameter is required')

    const existing = await db.menuItem.findFirst({ where: { id, propertyId } })
    if (!existing) return bad('Menu item not found', 404)

    // Detach from past orders by keeping history safe: block delete if referenced
    const usedCount = await db.orderItem.count({ where: { menuItemId: id, propertyId } })
    if (usedCount > 0) {
      // Keep history — just make it unavailable instead of hard delete
      await db.menuItem.update({ where: { id }, data: { available: false } })
      return NextResponse.json(
        { ok: true, softDeleted: true, message: 'Item has order history — marked unavailable instead' },
        { headers: NO_STORE },
      )
    }

    await db.menuItem.delete({ where: { id } })
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu:DELETE]', err)
    return bad('Could not delete menu item', 500)
  }
}
