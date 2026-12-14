import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'
import { broadcast } from '@/lib/realtime-broadcast'
import { afterMutation } from '@/lib/cache'
import {
  logMenuActivity,
  modifierGroupToDTO,
  modifierOptionToDTO,
  parsePrice,
  postedByFromAuth,
} from '@/lib/pos-menu-mappers'

/**
 * Menu Manager — modifier groups (item-scoped or shared library) and their
 * options. One file, `kind=group|option` selects the entity.
 *
 * GET    /api/pos/menu/modifiers?menuItemId=…  → { groups } for that item
 *        /api/pos/menu/modifiers?shared=1      → { groups } shared library (menuItemId null)
 *        /api/pos/menu/modifiers               → { groups } all groups for the property
 * POST   { kind: 'group',  menuItemId?, name, nameNp?, minSelection?, maxSelection?, isRequired?, sortOrder? }
 *        { kind: 'option', groupId, name, nameNp?, priceDelta?, isDefault?, sortOrder? }
 * PATCH  ?kind=&id=  — same fields optional
 * DELETE ?kind=&id=  — group delete cascades its options (schema-level)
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
    const menuItemId = searchParams.get('menuItemId')
    const shared = searchParams.get('shared')

    const where: Record<string, unknown> = { propertyId }
    if (menuItemId) {
      const item = await db.menuItem.findFirst({ where: { id: menuItemId, propertyId } })
      if (!item) return bad('Menu item not found', 404)
      where.menuItemId = menuItemId
    } else if (shared) {
      where.menuItemId = null
    }

    const groups = await db.modifierGroup.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { options: true },
    })

    return NextResponse.json({ groups: groups.map(modifierGroupToDTO) }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu/modifiers:GET]', err)
    return bad('Could not load modifier groups', 500)
  }
}

function parseIntField(value: unknown, field: string, min: number): number | 'invalid' {
  const n = Number(value)
  if (!Number.isInteger(n) || n < min) return 'invalid'
  return n
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const kind = String(body?.kind ?? '')
    const postedBy = postedByFromAuth(auth.user)

    if (kind === 'group') {
      const name = String(body?.name ?? '').trim()
      if (!name) return bad('Modifier group name is required')

      let menuItemId: string | null = null
      if (typeof body?.menuItemId === 'string' && body.menuItemId.trim() !== '') {
        const item = await db.menuItem.findFirst({
          where: { id: body.menuItemId, propertyId },
        })
        if (!item) return bad('Menu item not found', 404)
        menuItemId = item.id
      }

      const minSelection = body?.minSelection != null ? parseIntField(body.minSelection, 'minSelection', 0) : 0
      if (minSelection === 'invalid') return bad('minSelection must be an integer of at least 0')
      const maxSelection = body?.maxSelection != null ? parseIntField(body.maxSelection, 'maxSelection', 1) : 1
      if (maxSelection === 'invalid') return bad('maxSelection must be an integer of at least 1')
      if (maxSelection < minSelection) {
        return bad('maxSelection must be greater than or equal to minSelection')
      }

      const group = await db.modifierGroup.create({
        data: {
          propertyId,
          menuItemId,
          name,
          nameNp: typeof body?.nameNp === 'string' && body.nameNp.trim() !== '' ? body.nameNp.trim() : null,
          minSelection,
          maxSelection,
          isRequired: body?.isRequired === true,
          sortOrder: Number.isFinite(Number(body?.sortOrder)) ? Number(body.sortOrder) : 0,
        },
      })

      await logMenuActivity(
        propertyId,
        'modifier_group_created',
        `Modifier group "${name}" created${menuItemId ? ' for a menu item' : ' (shared library)'}`,
        postedBy,
      )
      void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
      afterMutation('pos')
      return NextResponse.json({ group: modifierGroupToDTO(group) }, { headers: NO_STORE })
    }

    if (kind === 'option') {
      const groupId = String(body?.groupId ?? '')
      if (!groupId) return bad('groupId is required')
      const group = await db.modifierGroup.findFirst({ where: { id: groupId, propertyId } })
      if (!group) return bad('Modifier group not found', 404)

      const name = String(body?.name ?? '').trim()
      if (!name) return bad('Modifier option name is required')

      const priceDelta = body?.priceDelta != null ? parsePrice(body.priceDelta) : 0
      if (!Number.isFinite(priceDelta)) return bad('priceDelta must be a number')

      const option = await db.modifierOption.create({
        data: {
          propertyId,
          groupId,
          name,
          nameNp: typeof body?.nameNp === 'string' && body.nameNp.trim() !== '' ? body.nameNp.trim() : null,
          priceDelta,
          isDefault: body?.isDefault === true,
          sortOrder: Number.isFinite(Number(body?.sortOrder)) ? Number(body.sortOrder) : 0,
        },
      })

      await logMenuActivity(
        propertyId,
        'modifier_option_created',
        `Modifier option "${name}" added to group "${group.name}" (Rs ${priceDelta})`,
        postedBy,
      )
      void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
      afterMutation('pos')
      return NextResponse.json({ option: modifierOptionToDTO(option) }, { headers: NO_STORE })
    }

    return bad('kind must be "group" or "option"')
  } catch (err) {
    console.error('[pos/menu/modifiers:POST]', err)
    return bad('Could not create modifier', 500)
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
    const kind = searchParams.get('kind')
    const id = searchParams.get('id')
    if (!id) return bad('id query parameter is required')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const postedBy = postedByFromAuth(auth.user)

    if (kind === 'group') {
      const existing = await db.modifierGroup.findFirst({
        where: { id, propertyId },
        include: { options: true },
      })
      if (!existing) return bad('Modifier group not found', 404)

      const data: Record<string, unknown> = {}
      if (body?.name != null) {
        const name = String(body.name).trim()
        if (!name) return bad('Modifier group name cannot be empty')
        data.name = name
      }
      if (body?.nameNp !== undefined) {
        data.nameNp = typeof body.nameNp === 'string' && body.nameNp.trim() !== '' ? body.nameNp.trim() : null
      }
      if (body?.isRequired != null) data.isRequired = Boolean(body.isRequired)
      if (body?.sortOrder != null) {
        if (!Number.isFinite(Number(body.sortOrder))) return bad('sortOrder must be a number')
        data.sortOrder = Number(body.sortOrder)
      }
      if (body?.isActive != null) data.isActive = Boolean(body.isActive)
      if (body?.menuItemId !== undefined) {
        if (body.menuItemId == null || body.menuItemId === '') {
          data.menuItemId = null // move to the shared library
        } else {
          const item = await db.menuItem.findFirst({ where: { id: String(body.menuItemId), propertyId } })
          if (!item) return bad('Menu item not found', 404)
          data.menuItemId = item.id
        }
      }
      if (body?.minSelection != null || body?.maxSelection != null) {
        const minSelection =
          body?.minSelection != null ? parseIntField(body.minSelection, 'minSelection', 0) : existing.minSelection
        if (minSelection === 'invalid') return bad('minSelection must be an integer of at least 0')
        const maxSelection =
          body?.maxSelection != null ? parseIntField(body.maxSelection, 'maxSelection', 1) : existing.maxSelection
        if (maxSelection === 'invalid') return bad('maxSelection must be an integer of at least 1')
        if (maxSelection < minSelection) {
          return bad('maxSelection must be greater than or equal to minSelection')
        }
        data.minSelection = minSelection
        data.maxSelection = maxSelection
      }
      if (Object.keys(data).length === 0) return bad('Nothing to update')

      const group = await db.modifierGroup.update({
        where: { id },
        data,
        include: { options: true },
      })

      await logMenuActivity(
        propertyId,
        'modifier_group_updated',
        `Modifier group "${group.name}" updated (${Object.keys(data).join(', ')})`,
        postedBy,
      )
      void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
      afterMutation('pos')
      return NextResponse.json({ group: modifierGroupToDTO(group) }, { headers: NO_STORE })
    }

    if (kind === 'option') {
      const existing = await db.modifierOption.findFirst({ where: { id, propertyId } })
      if (!existing) return bad('Modifier option not found', 404)

      const data: Record<string, unknown> = {}
      if (body?.name != null) {
        const name = String(body.name).trim()
        if (!name) return bad('Modifier option name cannot be empty')
        data.name = name
      }
      if (body?.nameNp !== undefined) {
        data.nameNp = typeof body.nameNp === 'string' && body.nameNp.trim() !== '' ? body.nameNp.trim() : null
      }
      if (body?.priceDelta != null) {
        const priceDelta = parsePrice(body.priceDelta)
        if (!Number.isFinite(priceDelta)) return bad('priceDelta must be a number')
        data.priceDelta = priceDelta
      }
      if (body?.isDefault != null) data.isDefault = Boolean(body.isDefault)
      if (body?.sortOrder != null) {
        if (!Number.isFinite(Number(body.sortOrder))) return bad('sortOrder must be a number')
        data.sortOrder = Number(body.sortOrder)
      }
      if (body?.isActive != null) data.isActive = Boolean(body.isActive)
      if (Object.keys(data).length === 0) return bad('Nothing to update')

      const option = await db.modifierOption.update({ where: { id }, data })

      await logMenuActivity(
        propertyId,
        'modifier_option_updated',
        `Modifier option "${option.name}" updated (${Object.keys(data).join(', ')})`,
        postedBy,
      )
      void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
      afterMutation('pos')
      return NextResponse.json({ option: modifierOptionToDTO(option) }, { headers: NO_STORE })
    }

    return bad('kind must be "group" or "option"')
  } catch (err) {
    console.error('[pos/menu/modifiers:PATCH]', err)
    return bad('Could not update modifier', 500)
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
    const kind = searchParams.get('kind')
    const id = searchParams.get('id')
    if (!id) return bad('id query parameter is required')
    const postedBy = postedByFromAuth(auth.user)

    if (kind === 'group') {
      const existing = await db.modifierGroup.findFirst({
        where: { id, propertyId },
        include: { options: { select: { name: true } } },
      })
      if (!existing) return bad('Modifier group not found', 404)
      await db.modifierGroup.delete({ where: { id } }) // options cascade via schema
      await logMenuActivity(
        propertyId,
        'modifier_group_deleted',
        `Modifier group "${existing.name}" deleted with ${existing.options.length} option(s)`,
        postedBy,
      )
    } else if (kind === 'option') {
      const existing = await db.modifierOption.findFirst({ where: { id, propertyId } })
      if (!existing) return bad('Modifier option not found', 404)
      await db.modifierOption.delete({ where: { id } })
      await logMenuActivity(
        propertyId,
        'modifier_option_deleted',
        `Modifier option "${existing.name}" deleted`,
        postedBy,
      )
    } else {
      return bad('kind must be "group" or "option"')
    }

    void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
    afterMutation('pos')
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu/modifiers:DELETE]', err)
    return bad('Could not delete modifier', 500)
  }
}
