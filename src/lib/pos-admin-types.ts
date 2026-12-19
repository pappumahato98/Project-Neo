/**
 * POS admin-console shared types — the single source of truth for the
 * wire contracts between the Floor Plan / Menu Manager APIs and their UIs.
 *
 * BACKEND: /api/pos/floors · /api/pos/tables · /api/pos/tables/reports ·
 *          /api/pos/menus · /api/pos/menu/categories · /api/pos/menu/modifiers ·
 *          /api/pos/menu/pricing · /api/pos/menu/qr · /api/pos/menu/reports
 * FRONTEND: components/modules/pos/floor-manager/* · menu-manager/*
 *
 * All money values are NPR floats; dates are ISO strings on the wire.
 */

// ─────────────────────────────────────────────────────────────────
// TABLE MANAGEMENT & FLOOR PLAN
// ─────────────────────────────────────────────────────────────────

export type TableStatus =
  | 'available' // Open
  | 'occupied' // Occupied (has an open dine-in ticket)
  | 'reserved' // Reserved (booking tonight)
  | 'blocked' // Blocked (held for event / VIP / private)
  | 'dirty' // Needs cleaning
  | 'out_of_order' // Maintenance

export type TableShape = 'square' | 'round' | 'rect'

/**
 * Outlet summary carried by the floor-plan payload so the Floor Plan UI can
 * list every POS outlet — even ones that have no tables/floors yet. Without
 * it the designer derived outlets from existing tables and a fresh property
 * hit a dead-end empty state (user report: "only one table showing").
 */
export interface PosOutletSummaryDTO {
  id: string
  name: string
  type: string
}

export interface PosFloorDTO {
  id: string
  outletId: string
  outletName: string
  name: string
  sortOrder: number
  notes: string | null
  tableCount: number
  createdAt: string
}

/** Live open-ticket summary attached to a table (null when free). */
export interface TableOpenOrderDTO {
  id: string
  tableNumber: number
  guestName: string | null
  guestCount: number
  totalAmount: number
  openedAt: string
  itemsCount: number
  orderType: string
}

export interface PosTableDTO {
  id: string
  outletId: string
  outletName: string
  outletType: string
  floorId: string | null
  floorName: string | null
  number: number
  name: string | null
  seats: number
  shape: TableShape
  x: number
  y: number
  width: number
  height: number
  rotation: number
  zone: string | null
  status: TableStatus
  features: string | null
  notes: string | null
  openOrder: TableOpenOrderDTO | null
}

/** Bulk layout save row (designer "Save layout"). */
export interface TableLayoutPatch {
  id: string
  x: number
  y: number
  width: number
  height: number
  rotation: number
  floorId?: string | null
}

export interface TableReportsResponse {
  summary: {
    totalTables: number
    orders: number
    covers: number
    revenue: number
    avgOccupancyMins: number
    utilizationPct: number
    avgTurnoverPerDay: number
  }
  tables: {
    tableId: string
    label: string
    seats: number
    outletName: string
    floorName: string | null
    orders: number
    covers: number
    revenue: number
    occupancyMins: number
    turnoverPerDay: number
    utilizationPct: number
  }[]
  outlets: { outletId: string; outletName: string; revenue: number; orders: number; covers: number }[]
  timeline: { hour: string; orders: number; revenue: number }[]
}

// ─────────────────────────────────────────────────────────────────
// MENU MANAGER
// ─────────────────────────────────────────────────────────────────

export type MenuType = 'food' | 'beverage' | 'liquor' | 'tobacco' | 'special'
export type ServiceType = 'dine_in' | 'take_away' | 'delivery' | 'room_service' | 'banquet'
export type KitchenStation = 'hot_kitchen' | 'cold_kitchen' | 'bar' | 'grill' | 'bakery' | null

export const SERVICE_TYPE_LABEL: Record<ServiceType, string> = {
  dine_in: 'Dine-in',
  take_away: 'Takeaway',
  delivery: 'Delivery',
  room_service: 'Room Service',
  banquet: 'Banquet',
}

export interface ScheduleWindow {
  days: number[] // 1=Mon … 7=Sun
  from: string // "HH:MM"
  to: string // "HH:MM"
}

export interface MenuDTO {
  id: string
  outletId: string | null
  outletName: string | null
  name: string
  type: MenuType
  description: string | null
  version: number
  isActive: boolean
  publishedAt: string | null
  effectiveFrom: string | null
  effectiveTo: string | null
  schedule: ScheduleWindow[] | null
  qrSlug: string | null
  sortOrder: number
  categoryCount: number
  itemCount: number
}

export interface MenuCategoryDTO {
  id: string
  menuId: string
  parentId: string | null
  name: string
  nameNp: string | null
  iconKey: string | null
  sortOrder: number
  isActive: boolean
  itemCount: number
  children: MenuCategoryDTO[]
}

export interface ModifierOptionDTO {
  id: string
  groupId: string
  name: string
  nameNp: string | null
  priceDelta: number
  isDefault: boolean
  sortOrder: number
  isActive: boolean
}

export interface ModifierGroupDTO {
  id: string
  menuItemId: string | null
  name: string
  nameNp: string | null
  minSelection: number
  maxSelection: number
  isRequired: boolean
  sortOrder: number
  isActive: boolean
  options: ModifierOptionDTO[]
}

export interface PriceOverrideDTO {
  id: string
  menuItemId: string
  menuItemName?: string
  outletId: string | null
  outletName: string | null
  serviceType: ServiceType | null
  price: number
  isActive: boolean
}

export interface MenuItemDTO {
  id: string
  outletId: string
  outletName: string
  menuId: string | null
  categoryId: string | null
  name: string
  nameNp: string | null
  category: string
  price: number
  taxRate: number
  available: boolean
  isSoldOut: boolean
  stockTracked: boolean
  sku: string | null
  code: string | null
  description: string | null
  imageUrl: string | null
  spiceLevel: number
  dietary: string[]
  allergens: string[]
  nutrition: { calories?: number; protein?: number; carbs?: number; fat?: number } | null
  station: KitchenStation
  prepMinutes: number | null
  isCombo: boolean
  comboItems: { menuItemId: string; name?: string; qty: number }[] | null
  schedule: ScheduleWindow[] | null
  seasonalFrom: string | null
  seasonalTo: string | null
  sortOrder: number
  recipeId: string | null
  recipeName: string | null
  recipeServings: number | null
  recipeActive: boolean | null
  recipeCostPerServing: number | null
  modifierGroups: ModifierGroupDTO[]
  priceOverrides: PriceOverrideDTO[]
}

export interface MenuReportsResponse {
  summary: {
    itemsSold: number
    revenue: number
    foodCost: number
    grossProfit: number
    avgMarginPct: number
    itemCount: number
  }
  items: {
    id: string
    name: string
    category: string
    outletName: string
    qtySold: number
    revenue: number
    unitPrice: number
    foodCost: number
    grossProfit: number
    marginPct: number
    orderCount: number
  }[]
  categories: { category: string; qtySold: number; revenue: number; grossProfit: number }[]
  comboShare: { name: string; qtySold: number; revenue: number }[]
}

/** Public (unauthenticated) digital-menu payload for QR scans. */
export interface DigitalMenuItemDTO {
  id: string
  name: string
  nameNp: string | null
  category: string
  price: number
  description: string | null
  imageUrl: string | null
  spiceLevel: number
  dietary: string[]
  allergens: string[]
  available: boolean
  isSoldOut: boolean
  isCombo: boolean
}

export interface DigitalMenuResponse {
  menu: { name: string; type: string; description: string | null }
  outletName: string | null
  currency: string
  categories: { name: string; items: DigitalMenuItemDTO[] }[]
}

// ─────────────────────────────────────────────────────────────────
// TERMINAL EXTENSIONS (order items with modifiers / effective price)
// ─────────────────────────────────────────────────────────────────

/** Chosen modifiers on an order line — charge already in unitPrice. */
export interface OrderItemModifierDTO {
  name: string
  priceDelta: number
}

/** Effective unit price for an item in a given context (client-side helper).
 *  Accepts the minimal override row shape — both the Menu Manager's full
 *  PriceOverrideDTO (isActive always present) and the terminal's lean wire
 *  rows ({id, outletId, serviceType, price}; the API pre-filters active
 *  ones, so a missing isActive counts as active). */
export function effectivePrice(
  base: number,
  overrides: { outletId: string | null; serviceType: string | null; price: number; isActive?: boolean }[] | undefined,
  outletId: string,
  serviceType: ServiceType | null,
): number {
  if (!overrides || overrides.length === 0) return base
  // Most specific match wins: outlet+service > service > outlet > base
  const active = overrides.filter((o) => o.isActive !== false)
  const byOutletService = active.find((o) => o.outletId === outletId && o.serviceType === serviceType)
  if (byOutletService) return byOutletService.price
  const byService = active.find((o) => o.outletId == null && o.serviceType === serviceType)
  if (byService) return byService.price
  const byOutlet = active.find((o) => o.outletId === outletId && o.serviceType == null)
  if (byOutlet) return byOutlet.price
  return base
}

/** Is the item orderable right now (sold out / stock / schedule aware)?
 *  The enrichment fields are optional so both the Menu Manager DTO (always
 *  present) and the terminal's PosMenuItem (optional wire fields) fit. */
export function isItemOrderable(item: {
  available: boolean
  isSoldOut?: boolean
  stockTracked?: boolean
  stockAvailable?: number | null
}): { ok: boolean; reason?: 'unavailable' | 'sold_out' | 'out_of_stock' } {
  if (!item.available) return { ok: false, reason: 'unavailable' }
  if (item.isSoldOut) return { ok: false, reason: 'sold_out' }
  if (item.stockTracked && (item.stockAvailable ?? 1) <= 0) return { ok: false, reason: 'out_of_stock' }
  return { ok: true }
}

/** Table status → display label + tailwind-safe status color token. */
export const TABLE_STATUS_META: Record<TableStatus, { label: string; color: string; dot: string; description: string }> = {
  available: { label: 'Open', color: 'emerald', dot: 'bg-emerald-500', description: 'Free and clean — ready for guests' },
  occupied: { label: 'Occupied', color: 'amber', dot: 'bg-amber-500', description: 'Party seated — open ticket running' },
  reserved: { label: 'Reserved', color: 'violet', dot: 'bg-violet-500', description: 'Booked for an upcoming party' },
  blocked: { label: 'Blocked', color: 'rose', dot: 'bg-rose-500', description: 'Held — private event / VIP / staff use' },
  dirty: { label: 'Dirty', color: 'slate', dot: 'bg-slate-400', description: 'Needs cleaning before seating' },
  out_of_order: { label: 'Maintenance', color: 'sky', dot: 'bg-sky-500', description: 'Under repair — not serviceable' },
}

export const STATION_LABEL: Record<string, string> = {
  hot_kitchen: 'Hot Kitchen',
  cold_kitchen: 'Cold Kitchen',
  bar: 'Bar',
  grill: 'Grill',
  bakery: 'Bakery',
}

export const DIETARY_OPTIONS = [
  'vegetarian', 'vegan', 'gluten_free', 'dairy_free', 'nut_free', 'halal', 'jain', 'keto',
] as const

export const ALLERGEN_OPTIONS = [
  'gluten', 'peanuts', 'tree_nuts', 'dairy', 'eggs', 'fish', 'shellfish', 'soy', 'sesame', 'mustard',
] as const

export const MENU_TYPE_LABEL: Record<MenuType, string> = {
  food: 'Food',
  beverage: 'Beverage',
  liquor: 'Liquor',
  tobacco: 'Tobacco',
  special: 'Special',
}
