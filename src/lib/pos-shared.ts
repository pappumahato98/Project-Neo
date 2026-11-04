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

/** Default floor plan per outlet type — seeded once per property. */
export async function ensurePosTables(propertyId: string): Promise<void> {
  const count = await db.posTable.count({ where: { propertyId } })
  if (count > 0) return

  const outlets = await db.outlet.findMany({ where: { propertyId }, orderBy: { createdAt: 'asc' } })
  for (const outlet of outlets) {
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
      await db.posTable.createMany({
        data: rows.map((r) => ({ ...r, outletId: outlet.id, propertyId })),
      })
    }
  }
}
