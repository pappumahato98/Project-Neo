/**
 * Menu Manager shared helpers — DTO mapping, JSON-column parsing/validation,
 * qrSlug generation, digital-menu assembly and audit logging.
 *
 * Used by /api/pos/menus · /api/pos/menu/{categories,modifiers,pricing,qr,reports}
 * and /api/pos/menu so every endpoint speaks the exact wire contract defined
 * in src/lib/pos-admin-types.ts (JSON string columns are parsed to arrays /
 * objects, dates become ISO strings).
 */

import { db } from '@/lib/db'
import type {
  DigitalMenuItemDTO,
  DigitalMenuResponse,
  KitchenStation,
  MenuCategoryDTO,
  MenuDTO,
  MenuItemDTO,
  ModifierGroupDTO,
  ModifierOptionDTO,
  PriceOverrideDTO,
  ScheduleWindow,
} from '@/lib/pos-admin-types'

// ─── Money ─────────────────────────────────────────────────────

export function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** Tolerant price parsing ("1,200", "450.", " 800 " → numbers). */
export function parsePrice(raw: unknown): number {
  if (typeof raw === 'number') return raw
  if (typeof raw !== 'string') return Number.NaN
  const cleaned = raw.replace(/[,\s_]/g, '').replace(/^Rs\.?/i, '').trim()
  return cleaned === '' ? Number.NaN : Number(cleaned)
}

// ─── JSON column parsing (DB → wire) ───────────────────────────

function safeJsonParse(raw: string | null | undefined): unknown {
  if (raw == null || raw === '') return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/** Parse a JSON string column into a string array (never throws). */
export function parseStringArray(raw: string | null | undefined): string[] {
  const parsed = safeJsonParse(raw)
  if (!Array.isArray(parsed)) return []
  return parsed.filter((v): v is string => typeof v === 'string')
}

export function parseScheduleWindows(raw: string | null | undefined): ScheduleWindow[] | null {
  const parsed = safeJsonParse(raw)
  if (!Array.isArray(parsed)) return null
  const windows: ScheduleWindow[] = []
  for (const w of parsed) {
    if (w == null || typeof w !== 'object') continue
    const o = w as Record<string, unknown>
    if (Array.isArray(o.days) && typeof o.from === 'string' && typeof o.to === 'string') {
      windows.push({ days: o.days, from: o.from, to: o.to })
    }
  }
  return windows
}

export type NutritionDTO = { calories?: number; protein?: number; carbs?: number; fat?: number }

export function parseNutrition(raw: string | null | undefined): NutritionDTO | null {
  const parsed = safeJsonParse(raw)
  if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const o = parsed as Record<string, unknown>
  const out: NutritionDTO = {}
  if (typeof o.calories === 'number') out.calories = o.calories
  if (typeof o.protein === 'number') out.protein = o.protein
  if (typeof o.carbs === 'number') out.carbs = o.carbs
  if (typeof o.fat === 'number') out.fat = o.fat
  return Object.keys(out).length > 0 ? out : null
}

export type ComboItemDTO = { menuItemId: string; name?: string; qty: number }

export function parseComboItems(raw: string | null | undefined): ComboItemDTO[] | null {
  const parsed = safeJsonParse(raw)
  if (!Array.isArray(parsed)) return null
  const out: ComboItemDTO[] = []
  for (const c of parsed) {
    if (c == null || typeof c !== 'object') continue
    const o = c as Record<string, unknown>
    if (typeof o.menuItemId === 'string' && typeof o.qty === 'number') {
      out.push({
        menuItemId: o.menuItemId,
        ...(typeof o.name === 'string' ? { name: o.name } : {}),
        qty: o.qty,
      })
    }
  }
  return out
}

// ─── JSON column validation (wire → DB) ────────────────────────

export type Validated<T> = { ok: true; value: T } | { ok: false; error: string }

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const MMDD_RE = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

export function validateScheduleWindows(input: unknown): Validated<ScheduleWindow[]> {
  if (!Array.isArray(input)) return { ok: false, error: 'schedule must be an array of { days, from, to } windows' }
  for (const w of input) {
    if (w == null || typeof w !== 'object') {
      return { ok: false, error: 'Each schedule window must be an object with days, from and to' }
    }
    const o = w as Record<string, unknown>
    if (!Array.isArray(o.days) || o.days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) {
      return { ok: false, error: 'Schedule window days must be integers 1 (Mon) through 7 (Sun)' }
    }
    if (typeof o.from !== 'string' || typeof o.to !== 'string' || !TIME_RE.test(o.from) || !TIME_RE.test(o.to)) {
      return { ok: false, error: 'Schedule window from/to must be "HH:MM" times (e.g. 08:00)' }
    }
  }
  return { ok: true, value: input as ScheduleWindow[] }
}

export function validateSeasonalDate(input: unknown, field: string): Validated<string> {
  if (typeof input !== 'string' || !MMDD_RE.test(input)) {
    return { ok: false, error: `${field} must be an MM-DD date (e.g. 03-01)` }
  }
  return { ok: true, value: input }
}

export function validateDietary(input: unknown): Validated<string[]> {
  if (!Array.isArray(input) || input.some((v) => typeof v !== 'string' || v.trim() === '')) {
    return { ok: false, error: 'dietary must be an array of strings' }
  }
  return { ok: true, value: input.map((v) => (v as string).trim()) }
}

export function validateNutrition(input: unknown): Validated<NutritionDTO> {
  if (input == null) return { ok: true, value: {} }
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'nutrition must be an object like { calories, protein, carbs, fat }' }
  }
  const o = input as Record<string, unknown>
  const out: NutritionDTO = {}
  for (const key of ['calories', 'protein', 'carbs', 'fat'] as const) {
    const v = o[key]
    if (v === undefined || v === null) continue
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
      return { ok: false, error: `nutrition.${key} must be a non-negative number` }
    }
    out[key] = v
  }
  return { ok: true, value: out }
}

export function validateComboItems(input: unknown): Validated<ComboItemDTO[]> {
  if (!Array.isArray(input)) {
    return { ok: false, error: 'comboItems must be an array of { menuItemId, qty }' }
  }
  const out: ComboItemDTO[] = []
  for (const c of input) {
    if (c == null || typeof c !== 'object') {
      return { ok: false, error: 'Each combo item must be an object with menuItemId and qty' }
    }
    const o = c as Record<string, unknown>
    if (typeof o.menuItemId !== 'string' || o.menuItemId.trim() === '') {
      return { ok: false, error: 'Each combo item needs a menuItemId' }
    }
    const qty = Number(o.qty)
    if (!Number.isFinite(qty) || qty <= 0) {
      return { ok: false, error: 'Each combo item needs a positive qty' }
    }
    out.push({
      menuItemId: o.menuItemId,
      ...(typeof o.name === 'string' ? { name: o.name } : {}),
      qty,
    })
  }
  return { ok: true, value: out }
}

// ─── Enums ─────────────────────────────────────────────────────

export const MENU_TYPES = ['food', 'beverage', 'liquor', 'tobacco', 'special'] as const
export const SERVICE_TYPES = ['dine_in', 'take_away', 'delivery', 'room_service', 'banquet'] as const
export const STATIONS = ['hot_kitchen', 'cold_kitchen', 'bar', 'grill', 'bakery'] as const

export function isMenuType(v: unknown): v is (typeof MENU_TYPES)[number] {
  return typeof v === 'string' && (MENU_TYPES as readonly string[]).includes(v)
}

export function isServiceType(v: unknown): v is (typeof SERVICE_TYPES)[number] {
  return typeof v === 'string' && (SERVICE_TYPES as readonly string[]).includes(v)
}

export function isStation(v: unknown): v is (typeof STATIONS)[number] {
  return typeof v === 'string' && (STATIONS as readonly string[]).includes(v)
}

// ─── qrSlug ────────────────────────────────────────────────────

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'menu'
  )
}

function randomSuffix(len = 3): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789'
  let out = ''
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)]
  return out
}

/**
 * Unique qrSlug = slugified name + 3-char random suffix (e.g.
 * "a-la-carte-terrace-x3f"). qrSlug is globally unique — the collision check
 * runs across all properties, retried with fresh suffixes.
 */
export async function generateQrSlug(name: string): Promise<string> {
  const base = slugify(name)
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = `${base}-${randomSuffix(3)}`
    const clash = await db.menu.findFirst({ where: { qrSlug: candidate }, select: { id: true } })
    if (!clash) return candidate
  }
  // practically unreachable — fall back to a longer suffix
  return `${base}-${randomSuffix(8)}`
}

// ─── DTO mappers ───────────────────────────────────────────────

export type MenuRowInput = {
  id: string
  name: string
  type: string
  description: string | null
  outletId: string | null
  version: number
  isActive: boolean
  publishedAt: Date | null
  effectiveFrom: Date | null
  effectiveTo: Date | null
  schedule: string | null
  qrSlug: string | null
  sortOrder: number
  outlet?: { name: string } | null
}

export function menuToDTO(row: MenuRowInput, categoryCount: number, itemCount: number): MenuDTO {
  return {
    id: row.id,
    outletId: row.outletId,
    outletName: row.outlet?.name ?? null,
    name: row.name,
    type: row.type as MenuDTO['type'],
    description: row.description,
    version: row.version,
    isActive: row.isActive,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    effectiveFrom: row.effectiveFrom ? row.effectiveFrom.toISOString() : null,
    effectiveTo: row.effectiveTo ? row.effectiveTo.toISOString() : null,
    schedule: parseScheduleWindows(row.schedule),
    qrSlug: row.qrSlug,
    sortOrder: row.sortOrder,
    categoryCount,
    itemCount,
  }
}

export type ModifierOptionRowInput = {
  id: string
  groupId: string
  name: string
  nameNp: string | null
  priceDelta: number
  isDefault: boolean
  sortOrder: number
  isActive: boolean
}

export function modifierOptionToDTO(row: ModifierOptionRowInput): ModifierOptionDTO {
  return {
    id: row.id,
    groupId: row.groupId,
    name: row.name,
    nameNp: row.nameNp,
    priceDelta: row.priceDelta,
    isDefault: row.isDefault,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
  }
}

export type ModifierGroupRowInput = {
  id: string
  menuItemId: string | null
  name: string
  nameNp: string | null
  minSelection: number
  maxSelection: number
  isRequired: boolean
  sortOrder: number
  isActive: boolean
  options?: ModifierOptionRowInput[]
}

export function modifierGroupToDTO(row: ModifierGroupRowInput): ModifierGroupDTO {
  const options = [...(row.options ?? [])].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
  )
  return {
    id: row.id,
    menuItemId: row.menuItemId,
    name: row.name,
    nameNp: row.nameNp,
    minSelection: row.minSelection,
    maxSelection: row.maxSelection,
    isRequired: row.isRequired,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    options: options.map(modifierOptionToDTO),
  }
}

export type PriceOverrideRowInput = {
  id: string
  menuItemId: string
  outletId: string | null
  serviceType: string | null
  price: number
  isActive: boolean
  outlet?: { name: string } | null
}

export function priceOverrideToDTO(
  row: PriceOverrideRowInput,
  menuItemName?: string,
  outletName?: string | null,
): PriceOverrideDTO {
  const dto: PriceOverrideDTO = {
    id: row.id,
    menuItemId: row.menuItemId,
    ...(menuItemName != null ? { menuItemName } : {}),
    outletId: row.outletId,
    outletName: outletName !== undefined ? outletName : row.outlet?.name ?? null,
    serviceType: (row.serviceType as PriceOverrideDTO['serviceType']) ?? null,
    price: row.price,
    isActive: row.isActive,
  }
  return dto
}

export type RecipeLiteInput = {
  name: string
  servings: number
  isActive: boolean
  ingredients: { quantity: number; inventoryItem: { unitCost: number } }[]
} | null

export type MenuItemRowInput = {
  id: string
  outletId: string
  name: string
  category: string
  price: number
  taxRate: number
  available: boolean
  allergens: string | null
  sortOrder: number
  recipeId: string | null
  menuId: string | null
  categoryId: string | null
  sku: string | null
  code: string | null
  description: string | null
  imageUrl: string | null
  nameNp: string | null
  spiceLevel: number
  dietary: string | null
  nutrition: string | null
  station: string | null
  prepMinutes: number | null
  isCombo: boolean
  comboItems: string | null
  schedule: string | null
  seasonalFrom: string | null
  seasonalTo: string | null
  isSoldOut: boolean
  stockTracked: boolean
  outlet?: { name: string } | null
  menu?: { name: string } | null
  categoryRef?: { name: string } | null
  recipe?: RecipeLiteInput
  modifierGroups?: ModifierGroupRowInput[]
  priceOverrides?: PriceOverrideRowInput[]
}

export type MenuItemDTOWithNames = MenuItemDTO & { menuName: string | null; categoryName: string | null }

export function recipeCostPerServing(recipe: RecipeLiteInput): number | null {
  if (!recipe) return null
  return round2(
    recipe.ingredients.reduce((s, i) => s + i.quantity * (i.inventoryItem.unitCost ?? 0), 0) /
      Math.max(1, recipe.servings),
  )
}

/**
 * Map a full menu-item row to its wire DTO. `outletNameLookup` resolves
 * price-override outlet names (ItemPriceOverride.outletId is a bare column,
 * not a Prisma relation, so names come from a pre-fetched id → name map).
 */
export function menuItemToDTO(
  row: MenuItemRowInput,
  outletNameLookup?: Record<string, string>,
): MenuItemDTOWithNames {
  return {
    id: row.id,
    outletId: row.outletId,
    outletName: row.outlet?.name ?? '',
    menuId: row.menuId,
    categoryId: row.categoryId,
    name: row.name,
    nameNp: row.nameNp,
    category: row.category,
    price: row.price,
    taxRate: row.taxRate,
    available: row.available,
    isSoldOut: row.isSoldOut,
    stockTracked: row.stockTracked,
    sku: row.sku,
    code: row.code,
    description: row.description,
    imageUrl: row.imageUrl,
    spiceLevel: row.spiceLevel,
    dietary: parseStringArray(row.dietary),
    allergens: parseStringArray(row.allergens),
    nutrition: parseNutrition(row.nutrition),
    station: (row.station as KitchenStation) ?? null,
    prepMinutes: row.prepMinutes,
    isCombo: row.isCombo,
    comboItems: parseComboItems(row.comboItems),
    schedule: parseScheduleWindows(row.schedule),
    seasonalFrom: row.seasonalFrom,
    seasonalTo: row.seasonalTo,
    sortOrder: row.sortOrder,
    recipeId: row.recipeId,
    recipeName: row.recipe?.name ?? null,
    recipeServings: row.recipe?.servings ?? null,
    recipeActive: row.recipe?.isActive ?? null,
    recipeCostPerServing: recipeCostPerServing(row.recipe),
    modifierGroups: [...(row.modifierGroups ?? [])]
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map(modifierGroupToDTO),
    priceOverrides: (row.priceOverrides ?? []).map((o) =>
      priceOverrideToDTO(
        o,
        row.name,
        o.outletId
          ? (outletNameLookup ? outletNameLookup[o.outletId] ?? null : undefined)
          : null,
      ),
    ),
    menuName: row.menu?.name ?? null,
    categoryName: row.categoryRef?.name ?? null,
  }
}

// ─── Digital (QR) menu assembly ────────────────────────────────

type DigitalCategoryRow = { id: string; name: string; sortOrder: number; isActive: boolean }
type DigitalItemRow = {
  id: string
  name: string
  nameNp: string | null
  category: string
  price: number
  description: string | null
  imageUrl: string | null
  spiceLevel: number
  dietary: string | null
  allergens: string | null
  available: boolean
  isSoldOut: boolean
  isCombo: boolean
  categoryId: string | null
  sortOrder: number
}

function digitalItemDTO(row: DigitalItemRow): DigitalMenuItemDTO {
  return {
    id: row.id,
    name: row.name,
    nameNp: row.nameNp,
    category: row.category,
    price: row.price,
    description: row.description,
    imageUrl: row.imageUrl,
    spiceLevel: row.spiceLevel,
    dietary: parseStringArray(row.dietary),
    allergens: parseStringArray(row.allergens),
    available: row.available,
    isSoldOut: row.isSoldOut,
    isCombo: row.isCombo,
  }
}

/**
 * Build the public DigitalMenuResponse for a menu id: defined categories with
 * their items, leftover (uncategorized) items synthesized into sections by
 * their category string. Guests only see orderable items (available, not
 * sold out, matching the menu's outlet when the menu is outlet-scoped).
 */
export async function buildDigitalMenuResponse(menuId: string): Promise<DigitalMenuResponse | null> {
  const menu = await db.menu.findFirst({
    where: { id: menuId },
    include: { outlet: { select: { name: true } } },
  })
  if (!menu) return null

  const [categories, items] = await Promise.all([
    db.menuCategory.findMany({
      where: { menuId: menu.id, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, sortOrder: true, isActive: true },
    }),
    db.menuItem.findMany({
      where: {
        propertyId: menu.propertyId,
        menuId: menu.id,
        available: true,
        isSoldOut: false,
        ...(menu.outletId ? { outletId: menu.outletId } : {}),
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: {
        id: true, name: true, nameNp: true, category: true, price: true, description: true,
        imageUrl: true, spiceLevel: true, dietary: true, allergens: true, available: true,
        isSoldOut: true, isCombo: true, categoryId: true, sortOrder: true,
      },
    }),
  ])

  const sections: { name: string; items: DigitalMenuItemDTO[] }[] = []
  if (categories.length > 0) {
    const knownIds = new Set(categories.map((c) => c.id))
    for (const cat of categories) {
      const catItems = items.filter((i) => i.categoryId === cat.id)
      if (catItems.length > 0) sections.push({ name: cat.name, items: catItems.map(digitalItemDTO) })
    }
    // Leftovers (uncategorized or pointing at inactive categories) become
    // synthesized sections named after their plain category string.
    const leftovers = items.filter(
      (i) => i.categoryId == null || !knownIds.has(i.categoryId),
    )
    const grouped = new Map<string, DigitalItemRow[]>()
    for (const item of leftovers) {
      const list = grouped.get(item.category) ?? []
      list.push(item)
      grouped.set(item.category, list)
    }
    for (const [name, list] of grouped) sections.push({ name, items: list.map(digitalItemDTO) })
  } else {
    const grouped = new Map<string, DigitalItemRow[]>()
    for (const item of items) {
      const list = grouped.get(item.category) ?? []
      list.push(item)
      grouped.set(item.category, list)
    }
    for (const [name, list] of grouped) sections.push({ name, items: list.map(digitalItemDTO) })
  }

  return {
    menu: { name: menu.name, type: menu.type, description: menu.description },
    outletName: menu.outlet?.name ?? null,
    currency: 'NPR',
    categories: sections,
  }
}

// ─── Audit trail ───────────────────────────────────────────────

/** Write one PosActivity audit row — must never block the business action. */
export async function logMenuActivity(
  propertyId: string,
  action: string,
  details: string,
  userName: string,
): Promise<void> {
  try {
    await db.posActivity.create({ data: { propertyId, orderId: null, action, details, userName } })
  } catch (err) {
    console.warn('[menu] activity log skipped:', err instanceof Error ? err.message : String(err))
  }
}

/** Same postedBy derivation as /api/pos/route.ts. */
export function postedByFromAuth(user: {
  firstName: string
  lastName: string
  email: string
}): string {
  return `${user.firstName} ${user.lastName}`.trim() || user.email
}
