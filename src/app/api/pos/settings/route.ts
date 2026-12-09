import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { apiErrorFrom } from '@/lib/api-error-detail'
import { getOrCreatePosSetting, ensurePosTables, dedupeTables, normPrefix } from '@/lib/pos-shared'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * POS settings + floor-plan + outlet management — /api/pos/settings
 *
 * GET → { settings: PosSetting, tables: PosTable[], outlets: PosOutlet[] }
 *   (creates the settings row and seeds the default floor plan on first use;
 *    returns ALL outlets incl. inactive so Settings can re-activate them)
 *
 * POST { action: … }:
 *   save_settings { billPrefix?, kotPrefix?, enableServiceCharge?,
 *                   serviceChargeRate?, roundTo?, printHeader?, printFooter? }
 *       — billNextNo is NOT editable here (use reset_counter)
 *   reset_counter     { billNextNo }        — min 1
 *   add_table         { outletId, number, seats?, zone? }
 *   update_table      { tableId, seats?, zone?, status?, notes? }
 *                       status ∈ available | occupied | reserved | dirty
 *   delete_table      { tableId }
 *   save_outlet       { outletId?, name, code, type, description?, location?, active? }
 *                       — creates when outletId is omitted, updates otherwise
 *   toggle_outlet     { outletId, active }  — quick activate/deactivate
 *   delete_outlet     { outletId }          — blocked while orders or tables exist
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

const TABLE_STATUSES = ['available', 'occupied', 'reserved', 'dirty', 'out_of_order']

const OUTLET_TYPES = ['restaurant', 'bar', 'cafe', 'spa', 'laundry', 'business_center', 'gift_shop', 'other']

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    await ensurePosTables(propertyId)

    const [settings, tables, outlets] = await Promise.all([
      getOrCreatePosSetting(propertyId),
      db.posTable.findMany({
        where: { propertyId },
        orderBy: [{ outletId: 'asc' }, { number: 'asc' }],
      }),
      db.outlet.findMany({
        where: { propertyId },
        select: { id: true, name: true, code: true, type: true, description: true, location: true, active: true },
        orderBy: { createdAt: 'asc' },
      }),
    ])

    return NextResponse.json(
      { settings, tables: dedupeTables(tables), outlets },
      { headers: NO_STORE },
    )
  } catch (err) {
    console.error('[pos-settings:GET]', err)
    const failure = apiErrorFrom('Could not load POS settings', err)
    return bad(failure.message, failure.status)
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const action = String(body.action ?? '')

    // ── save_settings ──
    if (action === 'save_settings') {
      const data: Record<string, unknown> = {}
      if (body.billPrefix !== undefined) {
        // normalize: "POS-83/84- " → "POS-83/84" (never a double dash in bill numbers)
        data.billPrefix = normPrefix(String(body.billPrefix ?? ''), 'INV')
      }
      if (body.kotPrefix !== undefined) {
        data.kotPrefix = normPrefix(String(body.kotPrefix ?? ''), 'KOT')
      }
      if (body.enableServiceCharge !== undefined) {
        data.enableServiceCharge = Boolean(body.enableServiceCharge)
      }
      if (body.serviceChargeRate !== undefined) {
        const rate = Number(body.serviceChargeRate)
        if (!Number.isFinite(rate) || rate < 0 || rate > 100) return bad('serviceChargeRate must be between 0 and 100')
        data.serviceChargeRate = round2(rate)
      }
      if (body.roundTo !== undefined) {
        const v = Number(body.roundTo)
        if (!Number.isFinite(v) || v < 0) return bad('roundTo must be 0 or a positive number')
        data.roundTo = round2(v)
      }
      if (body.printHeader !== undefined) {
        const v = body.printHeader == null ? '' : String(body.printHeader)
        data.printHeader = v === '' ? null : v.slice(0, 300)
      }
      if (body.printFooter !== undefined) {
        const v = body.printFooter == null ? '' : String(body.printFooter)
        data.printFooter = v === '' ? null : v.slice(0, 300)
      }
      if (Object.keys(data).length === 0) {
        return bad('Nothing to save — provide billPrefix, kotPrefix, enableServiceCharge, serviceChargeRate, roundTo, printHeader or printFooter')
      }
      await getOrCreatePosSetting(propertyId) // ensure the row exists
      await db.posSetting.update({
        where: { propertyId },
        data: data as Parameters<typeof db.posSetting.update>[0]['data'],
      })
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // ── reset_counter ──
    if (action === 'reset_counter') {
      const billNextNo = Math.floor(Number(body.billNextNo ?? 0))
      if (!Number.isFinite(billNextNo) || billNextNo < 1) return bad('billNextNo must be at least 1')
      await getOrCreatePosSetting(propertyId)
      await db.posSetting.update({ where: { propertyId }, data: { billNextNo } })
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // ── add_table ──
    if (action === 'add_table') {
      const outletId = String(body.outletId ?? '')
      const number = Math.floor(Number(body.number ?? 0))
      if (!outletId) return bad('outletId is required')
      if (!Number.isFinite(number) || number <= 0) return bad('A positive table number is required')

      const outlet = await db.outlet.findFirst({ where: { id: outletId, propertyId } })
      if (!outlet) return bad('Outlet not found', 404)

      const clash = await db.posTable.findFirst({ where: { outletId, number } })
      if (clash) return bad(`Table ${number} already exists in ${outlet.name}`)

      const seats = Math.max(1, Math.floor(Number(body.seats ?? 4)) || 4)
      await db.posTable.create({
        data: {
          propertyId,
          outletId,
          number,
          seats,
          zone: body.zone ? String(body.zone).trim() : null,
        },
      })
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // ── update_table ──
    if (action === 'update_table') {
      const tableId = String(body.tableId ?? '')
      if (!tableId) return bad('tableId is required')
      const table = await db.posTable.findFirst({ where: { id: tableId, propertyId } })
      if (!table) return bad('Table not found', 404)

      const data: Record<string, unknown> = {}
      if (body.seats !== undefined) {
        const seats = Math.floor(Number(body.seats))
        if (!Number.isFinite(seats) || seats < 1) return bad('seats must be at least 1')
        data.seats = seats
      }
      if (body.zone !== undefined) {
        const v = body.zone == null ? '' : String(body.zone).trim()
        data.zone = v === '' ? null : v
      }
      if (body.status !== undefined) {
        const status = String(body.status)
        if (!TABLE_STATUSES.includes(status)) {
          return bad('Invalid table status — use available | occupied | reserved | dirty | out_of_order')
        }
        data.status = status
      }
      if (body.notes !== undefined) {
        const v = body.notes == null ? '' : String(body.notes).trim()
        data.notes = v === '' ? null : v
      }
      if (Object.keys(data).length === 0) return bad('Nothing to update — provide seats, zone, status or notes')

      await db.posTable.update({
        where: { id: tableId },
        data: data as Parameters<typeof db.posTable.update>[0]['data'],
      })
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // ── delete_table ──
    if (action === 'delete_table') {
      const tableId = String(body.tableId ?? '')
      if (!tableId) return bad('tableId is required')
      const table = await db.posTable.findFirst({ where: { id: tableId, propertyId } })
      if (!table) return bad('Table not found', 404)
      await db.posTable.delete({ where: { id: tableId } })
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // ── save_outlet (create or update) ──
    if (action === 'save_outlet') {
      const name = String(body.name ?? '').trim()
      const code = String(body.code ?? '').trim().toUpperCase()
      const type = String(body.type ?? '').trim()
      if (!name) return bad('Outlet name is required')
      if (!code) return bad('Outlet code is required')
      if (!OUTLET_TYPES.includes(type)) {
        return bad(`type must be one of: ${OUTLET_TYPES.join(', ')}`)
      }

      const data: Record<string, unknown> = {
        name,
        code,
        type,
        description: body.description ? String(body.description).trim().slice(0, 200) : null,
        location: body.location ? String(body.location).trim().slice(0, 120) : null,
      }
      if (body.active !== undefined) data.active = Boolean(body.active)

      const outletId = body.outletId ? String(body.outletId) : null
      if (outletId) {
        const existing = await db.outlet.findFirst({ where: { id: outletId, propertyId } })
        if (!existing) return bad('Outlet not found', 404)
        await db.outlet.update({
          where: { id: outletId },
          data: data as Parameters<typeof db.outlet.update>[0]['data'],
        })
        return NextResponse.json({ ok: true }, { headers: NO_STORE })
      }

      const clash = await db.outlet.findFirst({ where: { propertyId, code } })
      if (clash) return bad(`An outlet with code ${code} already exists`)
      await db.outlet.create({
        data: {
          propertyId,
          ...(data as Parameters<typeof db.outlet.create>[0]['data']),
        },
      })
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // ── toggle_outlet ──
    if (action === 'toggle_outlet') {
      const outletId = String(body.outletId ?? '')
      if (!outletId) return bad('outletId is required')
      const outlet = await db.outlet.findFirst({ where: { id: outletId, propertyId } })
      if (!outlet) return bad('Outlet not found', 404)
      if (typeof body.active !== 'boolean') return bad('active (boolean) is required')
      await db.outlet.update({ where: { id: outletId }, data: { active: body.active } })
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // ── delete_outlet ──
    if (action === 'delete_outlet') {
      const outletId = String(body.outletId ?? '')
      if (!outletId) return bad('outletId is required')
      const outlet = await db.outlet.findFirst({ where: { id: outletId, propertyId } })
      if (!outlet) return bad('Outlet not found', 404)

      const [orderCount, tableCount, menuCount] = await Promise.all([
        db.posOrder.count({ where: { outletId } }),
        db.posTable.count({ where: { outletId } }),
        db.menuItem.count({ where: { outletId } }),
      ])
      if (orderCount > 0) {
        return bad(`Cannot delete — ${orderCount} order(s) reference this outlet. Deactivate it instead.`)
      }
      if (tableCount > 0 || menuCount > 0) {
        await db.posTable.deleteMany({ where: { outletId } })
        await db.menuItem.deleteMany({ where: { outletId } })
      }
      await db.outlet.delete({ where: { id: outletId } })
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    return bad('Unknown action. Use save_settings | reset_counter | add_table | update_table | delete_table | save_outlet | toggle_outlet | delete_outlet')
  } catch (err) {
    console.error('[pos-settings:POST]', err)
    return bad('POS settings action failed', 500)
  }
}
