'use client'

/**
 * User-wise POS terminal preferences — stored per AUTH USER in localStorage
 * (each cashier on a shared terminal keeps their own defaults).
 *
 *  · defaultOutletId — the outlet the POS terminal opens with
 *  · collapseSidebar — collapse the app sidebar whenever the POS module
 *    opens, so the terminal gets the full screen width
 *  · iconStyle — 'touch' (menu category/item icons on), 'standard' (icons
 *    off, compact mouse layout) or 'auto' (follow the device's touchscreen)
 *  · tableView — how the Table tab shows the dine-in floor: 'cards' (the
 *    classic occupancy card grid) or 'map' (the visual floor-plan canvas)
 *  · menuCategoriesHidden — collapse the Menu List category rail (the
 *    hamburger in front of the search box toggles it)
 *  · tableColumnHidden — collapse the POS terminal's LEFT column (Table /
 *    Customer Info) so the Menu List + Order Details get the full width —
 *    the hamburger in front of the menu search box toggles it; a wide
 *    "pick a table" popup covers table selection while collapsed
 *
 * These are device-local by design: they describe how THIS user likes the
 * terminal to behave on THIS machine (a shared front-desk PC vs a tablet).
 */

export type PosIconStyle = 'auto' | 'touch' | 'standard'
export type PosTableView = 'cards' | 'map'

export interface PosUserPrefs {
  /** outlet id the terminal should open with ('' = property default) */
  defaultOutletId: string
  /** collapse the sidebar when the POS module opens */
  collapseSidebar: boolean
  /** menu icon density — 'touch' shows category/item icons (touch screens),
   * 'standard' hides them for a compact mouse-driven layout, 'auto' follows
   * the device's touch capability */
  iconStyle: PosIconStyle
  /** Table tab floor presentation — occupancy cards vs the visual map */
  tableView: PosTableView
  /** Menu List — hide the category rail/chips (hamburger toggle) */
  menuCategoriesHidden: boolean
  /** Terminal — hide the left Table/Customer column (full-width ordering;
   * the wide table picker popup + right-column guest details cover it) */
  tableColumnHidden: boolean
}

const DEFAULTS: PosUserPrefs = {
  defaultOutletId: '',
  collapseSidebar: true,
  iconStyle: 'auto',
  tableView: 'cards',
  menuCategoriesHidden: false,
  tableColumnHidden: false,
}

const key = (userId: string) => `meridian-pos-prefs:${userId}`

export function getPosPrefs(userId?: string | null): PosUserPrefs {
  if (!userId || typeof window === 'undefined') return { ...DEFAULTS }
  try {
    const raw = window.localStorage.getItem(key(userId))
    if (!raw) return { ...DEFAULTS }
    const parsed = JSON.parse(raw) as Partial<PosUserPrefs>
    return {
      defaultOutletId: typeof parsed.defaultOutletId === 'string' ? parsed.defaultOutletId : '',
      collapseSidebar:
        typeof parsed.collapseSidebar === 'boolean' ? parsed.collapseSidebar : DEFAULTS.collapseSidebar,
      iconStyle:
        parsed.iconStyle === 'touch' || parsed.iconStyle === 'standard' ? parsed.iconStyle : 'auto',
      tableView: parsed.tableView === 'map' ? 'map' : 'cards',
      menuCategoriesHidden:
        typeof parsed.menuCategoriesHidden === 'boolean' ? parsed.menuCategoriesHidden : false,
      tableColumnHidden:
        typeof parsed.tableColumnHidden === 'boolean' ? parsed.tableColumnHidden : false,
    }
  } catch {
    return { ...DEFAULTS }
  }
}

/** True when the current browser reports a touch-capable screen. */
export function detectTouchScreen(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.matchMedia?.('(pointer: coarse)').matches
      || (navigator.maxTouchPoints ?? 0) > 0
      || 'ontouchstart' in window
  } catch {
    return false
  }
}

/** Resolve the effective icon visibility for a saved preference. */
export function resolveShowIcons(style: PosIconStyle): boolean {
  if (style === 'touch') return true
  if (style === 'standard') return false
  return detectTouchScreen()
}

export function setPosPrefs(userId: string | null | undefined, patch: Partial<PosUserPrefs>): PosUserPrefs {
  const next = { ...getPosPrefs(userId), ...patch }
  if (!userId || typeof window === 'undefined') return next
  try {
    window.localStorage.setItem(key(userId), JSON.stringify(next))
    // live-apply — the mounted POS terminal (and the app shell) listen for
    // this and re-read the preferences without a remount
    window.dispatchEvent(new CustomEvent('pos-prefs-changed'))
  } catch {
    // quota exceeded / private mode — preferences stay in memory for this session
  }
  return next
}
