'use client'

/**
 * Menu Manager — shared client helpers, constants and tiny hooks.
 *
 * Everything in src/components/modules/pos/menu-manager speaks the wire
 * contract from src/lib/pos-admin-types.ts. This module adds the glue the
 * views need: outlet derivation, category-tree walking, tolerant number
 * parsing, chip labels and the post-mutation cache invalidation helper
 * (menu-manager keys + the terminal's ['pos', pid] keys so the POS grid
 * refreshes too).
 */

import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  Beer, Cookie, Croissant, Flame, Folder, IceCreamCone, Leaf, Martini, Pizza,
  Salad, Soup, Utensils, Wine, Coffee, Circle, type LucideIcon,
} from 'lucide-react'
import { apiFetch } from '@/lib/api'
import type {
  MenuCategoryDTO, MenuDTO, MenuItemDTO, ServiceType, ScheduleWindow,
} from '@/lib/pos-admin-types'

// ─── Shared option shapes ──────────────────────────────────────

/** Outlet picker option derived from the items/menus payloads. */
export interface OutletOption {
  id: string
  name: string
}

/** Recipe picker row (subset of GET /api/inventory/recipes). */
export interface RecipeBrief {
  id: string
  name: string
  servings: number
  isActive: boolean
  outletId: string | null
  costPerServing: number
}

// ─── Labels & constants ────────────────────────────────────────

export const DAY_LABELS: Record<number, string> = {
  1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat', 7: 'Sun',
}

export const SPICE_LABELS = ['None', 'Mild', 'Medium', 'Hot'] as const

export const SERVICE_TYPE_LIST: ServiceType[] = [
  'dine_in', 'take_away', 'delivery', 'room_service', 'banquet',
]

export const STATION_LIST = ['hot_kitchen', 'cold_kitchen', 'bar', 'grill', 'bakery'] as const

export const MENU_TYPE_LIST = ['food', 'beverage', 'liquor', 'tobacco', 'special'] as const

const LABEL_MAP: Record<string, string> = {
  vegetarian: 'Vegetarian',
  vegan: 'Vegan',
  gluten_free: 'Gluten-free',
  dairy_free: 'Dairy-free',
  nut_free: 'Nut-free',
  halal: 'Halal',
  jain: 'Jain',
  keto: 'Keto',
  tree_nuts: 'Tree nuts',
  hot_kitchen: 'Hot Kitchen',
  cold_kitchen: 'Cold Kitchen',
  bar: 'Bar',
  grill: 'Grill',
  bakery: 'Bakery',
}

/** snake_case chip → display label ("gluten_free" → "Gluten-free"). */
export function prettyLabel(value: string): string {
  if (LABEL_MAP[value]) return LABEL_MAP[value]
  return value
    .split('_')
    .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : part))
    .join(' ')
}

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  utensils: Utensils,
  soup: Soup,
  circle: Circle,
  flame: Flame,
  'ice-cream': IceCreamCone,
  salad: Salad,
  martini: Martini,
  beer: Beer,
  wine: Wine,
  croissant: Croissant,
  coffee: Coffee,
  pizza: Pizza,
  cookie: Cookie,
  leaf: Leaf,
}

export const CATEGORY_ICON_KEYS = Object.keys(CATEGORY_ICONS)

/**
 * Render a category icon as an element (NOT a component reference — the
 * react-compiler lint rule flags component refs created during render).
 */
export function categoryIconElement(
  iconKey: string | null | undefined,
  className?: string,
): React.ReactElement {
  const Comp = iconKey && CATEGORY_ICONS[iconKey] ? CATEGORY_ICONS[iconKey] : Folder
  return React.createElement(Comp, { className, 'aria-hidden': true })
}

// ─── Numbers & money ───────────────────────────────────────────

/** Tolerant numeric parse — "1,200" / "450." / "Rs 800" all work. */
export function tolerantNumber(raw: string): number {
  const cleaned = raw.replace(/[,_\sRs]/gi, '')
  const n = Number(cleaned === '' ? Number.NaN : cleaned)
  return Number.isFinite(n) ? n : Number.NaN
}

/** Gross-margin percentage for one item (price vs recipe cost). */
export function marginPct(price: number, costPerServing: number | null): number | null {
  if (costPerServing == null || costPerServing <= 0 || price <= 0) return null
  return Math.round((1 - costPerServing / price) * 100)
}

/** Warm deterministic thumbnail tint per item name (no blue/indigo). */
export function thumbTint(seed: string): string {
  const tints = [
    'bg-amber-100 text-amber-800',
    'bg-rose-100 text-rose-800',
    'bg-emerald-100 text-emerald-800',
    'bg-orange-100 text-orange-800',
    'bg-teal-100 text-teal-800',
    'bg-lime-100 text-lime-800',
    'bg-stone-200 text-stone-800',
    'bg-red-100 text-red-800',
  ]
  let hash = 0
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0
  return tints[hash % tints.length]
}

// ─── Category tree walking ─────────────────────────────────────

export interface FlatCategory {
  node: MenuCategoryDTO
  depth: number
  /** Full path of names from the root, e.g. ["Starters", "Momo & Bao"]. */
  path: string[]
}

export function flattenCategoryTree(roots: MenuCategoryDTO[]): FlatCategory[] {
  const out: FlatCategory[] = []
  function walk(nodes: MenuCategoryDTO[], depth: number, ancestors: string[]) {
    for (const node of nodes) {
      const path = [...ancestors, node.name]
      out.push({ node, depth, path })
      if (node.children.length > 0) walk(node.children, depth + 1, path)
    }
  }
  walk(roots, 0, [])
  return out
}

/** The node + every descendant id (inclusive subtree). */
export function subtreeIds(node: MenuCategoryDTO): Set<string> {
  const ids = new Set<string>()
  const queue = [node]
  while (queue.length > 0) {
    const current = queue.shift()!
    ids.add(current.id)
    for (const child of current.children) queue.push(child)
  }
  return ids
}

/** Every category id in the tree (roots + descendants). */
export function allCategoryIds(roots: MenuCategoryDTO[]): Set<string> {
  const ids = new Set<string>()
  for (const flat of flattenCategoryTree(roots)) ids.add(flat.node.id)
  return ids
}

// ─── Menu scoping ──────────────────────────────────────────────

/**
 * Items that belong to the given menu: explicitly linked (menuId) or
 * pointing at one of the menu's categories, and inside the menu's outlet
 * scope (any outlet when the menu is property-wide).
 */
export function itemsInMenu(
  items: MenuItemDTO[],
  menu: MenuDTO | null,
  categoryIds: Set<string>,
): MenuItemDTO[] {
  if (!menu) return []
  return items.filter((it) => {
    const linked = it.menuId === menu.id || (it.categoryId != null && categoryIds.has(it.categoryId))
    if (!linked) return false
    return menu.outletId ? it.outletId === menu.outletId : true
  })
}

/** Sentinel scope id — the virtual "All Items" view (every item in every
 * outlet) shown above the menu cards. Used as the DEFAULT selection so the
 * manager never hides items that exist but are not linked to any menu. */
export const ALL_ITEMS_SCOPE = '__all__'

/** Unique outlets from the items payload (+ any menu-scoped outlets). */
export function deriveOutlets(items: MenuItemDTO[], menus: MenuDTO[]): OutletOption[] {
  const map = new Map<string, string>()
  for (const it of items) map.set(it.outletId, it.outletName || map.get(it.outletId) || 'Outlet')
  for (const m of menus) if (m.outletId) map.set(m.outletId, m.outletName || map.get(m.outletId) || 'Outlet')
  return [...map.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** Text search across name / Nepali name / sku / code. */
export function itemMatchesSearch(item: MenuItemDTO, term: string): boolean {
  if (!term) return true
  const q = term.trim().toLowerCase()
  if (!q) return true
  return (
    item.name.toLowerCase().includes(q) ||
    (item.nameNp ?? '').includes(term.trim()) ||
    (item.sku ?? '').toLowerCase().includes(q) ||
    (item.code ?? '').toLowerCase().includes(q)
  )
}

// ─── Schedule helpers ──────────────────────────────────────────

export function scheduleSummary(windows: ScheduleWindow[] | null | undefined): string {
  if (!windows || windows.length === 0) return ''
  return windows
    .map((w) => {
      const days =
        w.days.length === 7 ? 'Daily' : w.days.slice().sort((a, b) => a - b).map((d) => DAY_LABELS[d]).join(' ')
      return `${days} ${w.from}–${w.to}`
    })
    .join(' · ')
}

export function emptyWindow(): ScheduleWindow {
  return { days: [1, 2, 3, 4, 5, 6, 7], from: '09:00', to: '22:00' }
}

// ─── API glue ──────────────────────────────────────────────────

/** JSON apiFetch helper (method + optional body, JSON headers). */
export async function mmFetch<T>(url: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown): Promise<T> {
  return apiFetch<T>(url, {
    method,
    ...(body !== undefined
      ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  })
}

export function toastApiError(e: unknown, fallback: string): void {
  toast.error(e instanceof Error && e.message ? e.message : fallback)
}

/**
 * Post-write cache invalidation: refresh every menu-manager query AND the
 * broad ['pos', pid] family so the terminal menu grid picks up changes.
 */
export function useMenuInvalidation(pid: string | undefined): () => void {
  const queryClient = useQueryClient()
  return React.useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['pos', pid, 'menu-manager'] })
    void queryClient.invalidateQueries({ queryKey: ['pos', pid] })
  }, [queryClient, pid])
}
