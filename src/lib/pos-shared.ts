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

    const rows: { number: number; seats: number; zone: string | null }[] = []
    if (outlet.type === 'restaurant') {
      for (let n = 1; n <= 12; n++) rows.push({ number: n, seats: 4, zone: n <= 8 ? 'Main Hall' : 'Terrace' })
    } else if (outlet.type === 'bar') {
      for (let n = 1; n <= 8; n++) rows.push({ number: n, seats: 4, zone: 'Lounge' })
    } else if (outlet.type === 'spa') {
      for (let n = 1; n <= 5; n++) rows.push({ number: n, seats: 1, zone: 'Treatment Room' })
    } else if (outlet.type === 'business_center') {
      for (let n = 1; n <= 4; n++) rows.push({ number: n, seats: 2, zone: 'Meeting' })
    } else {
      for (let n = 1; n <= 6; n++) rows.push({ number: n, seats: 4, zone: null })
    }
    if (rows.length > 0) {
      try {
        await db.posTable.createMany({
          data: rows.map((r) => ({ ...r, outletId: outlet.id, propertyId })),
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
