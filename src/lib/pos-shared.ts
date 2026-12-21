import { db } from '@/lib/db'

/**
 * Shared POS helpers — used by /api/pos and /api/pos/settings.
 *
 *  getOrCreatePosSetting — per-property PosSetting row (bill numbering,
 *      service charge, rounding, receipt printer text). Created with
 *      defaults on first use; safe under concurrent first requests.
 *  ensurePosTables — seeds a default floor plan per outlet the first time
 *      the property has no PosTable rows at all.
 *  normPrefix / normBillNo — bill-number hygiene: a prefix saved with a
 *      trailing dash ("POS-83/84-") must never produce "POS-83/84--0004"
 *      when the number is appended ("prefix" + "-" + "0004").
 */

/**
 * Normalize a bill/KOT prefix — trim, cap the length, then strip trailing
 * dashes/spaces so `prefix + '-' + number` can never contain a double dash.
 */
export function normPrefix(prefix: string | null | undefined, fallback: string, maxLen = 12): string {
  const v = String(prefix ?? '').trim().slice(0, maxLen).replace(/[\s-]+$/, '')
  return v || fallback
}

/**
 * Normalize a stored bill number for display/return — collapses repeated
 * dashes ("POS-83/84--0004" → "POS-83/84-0004") so historical rows saved
 * before the prefix fix still render clean on receipts and tables.
 * (string in → clean string out; null/undefined passes through as null)
 */
export function normBillNo(no: string | null | undefined): string | null {
  if (!no) return no ?? null
  return no.replace(/-{2,}/g, '-')
}

export async function getOrCreatePosSetting(propertyId: string) {
  let settings = await db.posSetting.findUnique({ where: { propertyId } })
  if (!settings) {
    try {
      settings = await db.posSetting.create({
        data: {
          propertyId,
          billPrefix: 'INV',
          billNextNo: 1,
          kotPrefix: 'KOT',
          enableServiceCharge: false,
          serviceChargeRate: 10,
          roundTo: 0,
          printHeader: null,
          printFooter: null,
        },
      })
    } catch {
      // unique(propertyId) race with a concurrent request — re-read the winner
      settings = await db.posSetting.findUnique({ where: { propertyId } })
    }
  }
  if (!settings) throw new Error('Could not create POS settings')
  return settings
}

/**
 * Default floor plan per outlet type — seeded once per property.
 *
 * Each outlet gets a default PosFloor (named after its main area) and its
 * tables laid out on a grid with real canvas coordinates (x/y/shape) so the
 * visual floor-plan designer has a working map on first load.
 *
 * Race-safe: the property-level count is only a fast path; inside the
 * seeding pass each outlet is re-checked individually (heals partial seeds)
 * and its createMany tolerates P2002 — when two concurrent first-load
 * requests (terminal + settings + kitchen views all call this) race, the
 * loser's batch is rejected by the PosTable [outletId, number] unique index
 * instead of silently double-inserting the floor plan.
 */
export async function ensurePosTables(propertyId: string): Promise<void> {
  const count = await db.posTable.count({ where: { propertyId } })
  if (count > 0) return

  const outlets = await db.outlet.findMany({ where: { propertyId }, orderBy: { createdAt: 'asc' } })
  for (const outlet of outlets) {
    // Re-check per outlet: another concurrent request may have just seeded
    // it, or a previous pass was interrupted mid-way (partial seed).
    const already = await db.posTable.count({ where: { outletId: outlet.id } })
    if (already > 0) continue

    // ── default floors: restaurants/bars get 2 floors, others 1 ──
    const floorDefs: { name: string; sortOrder: number }[] =
      outlet.type === 'restaurant'
        ? [{ name: 'Main Hall', sortOrder: 0 }, { name: 'Terrace', sortOrder: 1 }]
        : outlet.type === 'bar'
          ? [{ name: 'Lounge', sortOrder: 0 }, { name: 'Rooftop', sortOrder: 1 }]
          : [{ name: 'Ground Floor', sortOrder: 0 }]
    const floors: { id: string; name: string }[] = []
    for (const f of floorDefs) {
      const floor = await db.posFloor.create({
        data: { outletId: outlet.id, name: f.name, sortOrder: f.sortOrder, propertyId },
      })
      floors.push({ id: floor.id, name: floor.name })
    }

    // ── tables with real canvas positions (6-column grid, 130px pitch) ──
    type Row = { number: number; seats: number; zone: string | null; shape: string; w: number; h: number; floor: number }
    const rows: Row[] = []
    if (outlet.type === 'restaurant') {
      for (let n = 1; n <= 12; n++)
        rows.push({ number: n, seats: 4, zone: n <= 8 ? 'Main Hall' : 'Terrace', shape: n % 3 === 0 ? 'round' : 'square', w: 90, h: 90, floor: n <= 8 ? 0 : 1 })
    } else if (outlet.type === 'bar') {
      for (let n = 1; n <= 8; n++)
        rows.push({ number: n, seats: 4, zone: 'Lounge', shape: 'round', w: 90, h: 90, floor: n <= 5 ? 0 : 1 })
    } else if (outlet.type === 'spa') {
      for (let n = 1; n <= 5; n++) rows.push({ number: n, seats: 1, zone: 'Treatment Room', shape: 'square', w: 70, h: 70, floor: 0 })
    } else if (outlet.type === 'business_center') {
      for (let n = 1; n <= 4; n++) rows.push({ number: n, seats: 2, zone: 'Meeting', shape: 'rect', w: 120, h: 80, floor: 0 })
    } else {
      for (let n = 1; n <= 6; n++) rows.push({ number: n, seats: 4, zone: null, shape: 'square', w: 90, h: 90, floor: 0 })
    }
    if (rows.length > 0) {
      try {
        await db.posTable.createMany({
          data: rows.map((r, i) => {
            const col = i % 6
            const row = Math.floor(i / 6)
            return {
              outletId: outlet.id,
              propertyId,
              number: r.number,
              seats: r.seats,
              zone: r.zone,
              shape: r.shape,
              x: 40 + col * 130,
              y: 60 + row * 130,
              width: r.w,
              height: r.h,
              rotation: 0,
              floorId: floors[r.floor]?.id ?? null,
            }
          }),
        })
      } catch (err) {
        // P2002 = another request seeded this outlet first (unique index
        // rejected the duplicate batch) — the floor plan is in place.
        if ((err as { code?: string }).code !== 'P2002') throw err
      }
    }
  }
}

/**
 * Terminal ↔ floor-plan sync guarantee: a ticket can only sit on a table
 * that EXISTS as a PosTable row (quick-add table numbers, pre-orders and
 * legacy orders can reference numbers with no row — the terminal renders
 * them as derived cards, but the floor designer/live views only render
 * geometric rows, so the two views disagreed). This helper creates the
 * missing row: default 4-seat square placed on the outlet's first floor
 * at the first free grid spot (or the unassigned pool when the outlet has
 * no floors). Race-safe — the [outletId, number] unique index (P2002)
 * means a concurrent creator wins and this call becomes a no-op.
 */
export async function ensureTableRow(
  propertyId: string,
  outletId: string,
  number: number,
  seats = 4,
): Promise<void> {
  if (!Number.isFinite(number) || number <= 0) return
  const exists = await db.posTable.findFirst({
    where: { propertyId, outletId, number },
    select: { id: true },
  })
  if (exists) return

  const floor = await db.posFloor.findFirst({
    where: { outletId },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  })
  let x = 40
  let y = 60
  if (floor) {
    const placed = await db.posTable.findMany({
      where: { outletId, floorId: floor.id },
      select: { x: true, y: true, width: true, height: true },
    })
    // first free 20px-grid spot for a 90×90 table (same geometry contract
    // as the designer's findFreeSpot)
    let found = false
    for (let yy = 20; !found && yy + 90 <= 800 - 20; yy += 20) {
      for (let xx = 20; xx + 90 <= 1200 - 20; xx += 20) {
        const clear = !placed.some(
          (t) => xx < t.x + t.width && xx + 90 > t.x && yy < t.y + t.height && yy + 90 > t.y,
        )
        if (clear) {
          x = xx
          y = yy
          found = true
          break
        }
      }
    }
    if (!found) {
      const bottom = placed.reduce((m, t) => Math.max(m, t.y + t.height), 0)
      x = 40
      y = Math.round((bottom + 40) / 10) * 10
    }
  }
  try {
    await db.posTable.create({
      data: {
        propertyId,
        outletId,
        number,
        seats,
        shape: 'square',
        x,
        y,
        width: 90,
        height: 90,
        rotation: 0,
        floorId: floor?.id ?? null,
        status: 'available',
      },
    })
  } catch (err) {
    if ((err as { code?: string }).code !== 'P2002') throw err
  }
}

/**
 * Keep one row per (outletId, number) — the terminal's table picker feeds
 * Radix Select, which requires unique option values. Deployments that were
 * double-seeded before the boot-time unique-index healing ran (or that
 * haven't restarted through it yet) still return duplicate floor-plan rows;
 * this guards every API response against them.
 */
export function dedupeTables<T extends { id: string; outletId: string; number: number }>(rows: T[]): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const t of rows) {
    const key = `${t.outletId}::${t.number}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(t)
  }
  return out
}
