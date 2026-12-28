/*
 * Inventory module settings — a typed layer over the generic SystemSetting
 * store (Inventory Settings page → key/value pairs under the "inventory"
 * category).
 *
 * This module is CLIENT-SAFE (no server imports): the purchase form and the
 * settings page merge the raw GET /api/settings map through
 * mergeInventorySettings, while the server-side helpers (reading
 * SystemSetting straight from the database) live in
 * inventory-settings-server.ts.
 */

export interface InventorySettings {
  /** bill number prefix, e.g. "PU" → PU-83/84-01 */
  purchaseNumberPrefix: string
  /** sequence zero-padding (2 → 01, 02…) */
  purchaseNumberPad: number
  /** restart the sequence at 01 every fiscal year (83/84 → 84/85) */
  purchaseNumberResetPerFY: boolean
  /** manual override for the NEXT bill number (consumed once, then 0) */
  purchaseNumberNext: number
  /** default print format offered after saving a purchase */
  purchasePrintDefault: 'normal' | 'detailed'
  /** default paper size for the detailed print */
  purchasePrintPaper: 'a4' | 'a5'
  /** print immediately with the defaults after save instead of showing the popup */
  purchaseAutoPrint: boolean
  /** show the amount-in-words block on purchase prints */
  purchasePrintAmountWords: boolean
  /** show the signature lines on the detailed purchase print */
  purchasePrintSignature: boolean
  /** show the non-taxable / vatable split on purchase prints */
  purchasePrintVatBreakdown: boolean
  /** store pre-selected on every new purchase entry */
  purchaseDefaultStore: string
  /** low-stock alert notifications */
  inventoryLowStockAlerts: boolean
  /** "Add New Purchase" form layout — 'sidebar' = the wireframe layout
   *  (left Vendor Details column + right items column), 'classic' = the
   *  previous stacked rows. ADMIN-ONLY: changeable through Inventory
   *  Settings (PUT /api/settings rejects the key for non-admins). */
  purchaseFormLayout: 'classic' | 'sidebar'
}

export const INVENTORY_SETTINGS_DEFAULTS: InventorySettings = {
  purchaseNumberPrefix: 'PU',
  purchaseNumberPad: 2,
  purchaseNumberResetPerFY: true,
  purchaseNumberNext: 0,
  purchasePrintDefault: 'detailed',
  purchasePrintPaper: 'a4',
  purchaseAutoPrint: false,
  purchasePrintAmountWords: true,
  purchasePrintSignature: true,
  purchasePrintVatBreakdown: true,
  purchaseDefaultStore: '',
  inventoryLowStockAlerts: true,
  purchaseFormLayout: 'sidebar',
}

/** Client-side merge: raw settings map (GET /api/settings) → typed + defaults. */
export function mergeInventorySettings(raw: Record<string, unknown> | undefined): InventorySettings {
  const d = INVENTORY_SETTINGS_DEFAULTS
  if (!raw) return { ...d }
  const bool = (k: keyof InventorySettings) =>
    typeof raw[k] === 'boolean' ? (raw[k] as boolean) : (d[k] as boolean)
  const num = (k: keyof InventorySettings) => {
    const v = Number(raw[k])
    return Number.isFinite(v) ? v : (d[k] as number)
  }
  const str = (k: keyof InventorySettings, fallback: string) => {
    const v = raw[k]
    return typeof v === 'string' && v.trim() !== '' ? v : fallback
  }
  return {
    purchaseNumberPrefix: str('purchaseNumberPrefix', d.purchaseNumberPrefix).slice(0, 8),
    purchaseNumberPad: Math.max(1, Math.min(6, Math.round(num('purchaseNumberPad')))),
    purchaseNumberResetPerFY: bool('purchaseNumberResetPerFY'),
    purchaseNumberNext: Math.max(0, Math.round(num('purchaseNumberNext'))),
    purchasePrintDefault: raw.purchasePrintDefault === 'normal' ? 'normal' : 'detailed',
    purchasePrintPaper: raw.purchasePrintPaper === 'a5' ? 'a5' : 'a4',
    purchaseAutoPrint: bool('purchaseAutoPrint'),
    purchasePrintAmountWords: bool('purchasePrintAmountWords'),
    purchasePrintSignature: bool('purchasePrintSignature'),
    purchasePrintVatBreakdown: bool('purchasePrintVatBreakdown'),
    purchaseDefaultStore: typeof raw.purchaseDefaultStore === 'string' ? raw.purchaseDefaultStore : '',
    inventoryLowStockAlerts: bool('inventoryLowStockAlerts'),
    purchaseFormLayout: raw.purchaseFormLayout === 'classic' ? 'classic' : 'sidebar',
  }
}
