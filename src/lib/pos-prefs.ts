'use client'

/**
 * User-wise POS terminal preferences — stored per AUTH USER in localStorage
 * (each cashier on a shared terminal keeps their own defaults).
 *
 *  · defaultOutletId — the outlet the POS terminal opens with
 *  · collapseSidebar — collapse the app sidebar whenever the POS module
 *    opens, so the terminal gets the full screen width
 *
 * These are device-local by design: they describe how THIS user likes the
 * terminal to behave on THIS machine (a shared front-desk PC vs a tablet).
 */

export interface PosUserPrefs {
  /** outlet id the terminal should open with ('' = property default) */
  defaultOutletId: string
  /** collapse the sidebar when the POS module opens */
  collapseSidebar: boolean
}

const DEFAULTS: PosUserPrefs = {
  defaultOutletId: '',
  collapseSidebar: true,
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
    }
  } catch {
    return { ...DEFAULTS }
  }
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
