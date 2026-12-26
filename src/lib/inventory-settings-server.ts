import { db } from '@/lib/db'
import {
  INVENTORY_SETTINGS_DEFAULTS,
  mergeInventorySettings,
  type InventorySettings,
} from '@/lib/inventory-settings'

/*
 * Server-side helpers for the inventory settings — read from (and consume
 * overrides on) the SystemSetting table directly, so the purchase-bill API
 * does not need an HTTP round-trip to apply the numbering rules.
 */

/** Read the inventory settings (with defaults for anything missing).
 *  Never throws — worst case the defaults apply. */
export async function getInventorySettings(propertyId: string): Promise<InventorySettings> {
  try {
    const rows = await db.systemSetting.findMany({
      where: { propertyId, key: { in: Object.keys(INVENTORY_SETTINGS_DEFAULTS) } },
      select: { key: true, value: true, type: true },
    })
    const raw: Record<string, unknown> = {}
    for (const r of rows) {
      raw[r.key] =
        r.type === 'number' ? parseFloat(r.value)
        : r.type === 'boolean' ? r.value === 'true'
        : r.value
    }
    return mergeInventorySettings(raw)
  } catch {
    return { ...INVENTORY_SETTINGS_DEFAULTS }
  }
}

/** Consume the manual "next number" override after a bill used it. */
export async function consumePurchaseNumberOverride(propertyId: string): Promise<void> {
  try {
    const row = await db.systemSetting.findFirst({
      where: { propertyId, key: 'purchaseNumberNext' },
      select: { id: true, value: true },
    })
    if (row && parseFloat(row.value) > 0) {
      await db.systemSetting.update({
        where: { id: row.id },
        data: { value: '0', updatedAt: new Date() },
      })
    }
  } catch {
    /* non-fatal — the counter fallback (max existing + 1) still works */
  }
}
