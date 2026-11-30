'use client'

import { useEffect, useRef } from 'react'
import { useNavigationStore } from '@/lib/store'
import { NAV_ITEMS } from '@/lib/navigation'

/**
 * useUrlPathSync — every module / sub-module visit gets its own URL path.
 *
 *   /front-desk/reports  /inventory/reports  /admin/data-management  …
 *
 * Three behaviors:
 *  1. NAVIGATE  — sidebar clicks, tab picks, search palette… all funnel
 *     through the navigation store; this hook mirrors every change into
 *     the address bar with history.pushState (no reload, no re-mount).
 *  2. DEEP LINK — opening /pos/reports directly restores the module+tab
 *     from the path (next.config rewrites any non-filesystem path to the
 *     "/" SPA shell, so deep links never 404).
 *  3. BACK / FORWARD — popstate restores the module from the URL; the
 *     hook replaces (never pushes) for popstate-driven changes so the
 *     history stack stays clean.
 *
 * Also keeps document.title in sync with the active module view.
 */

const VALID_MODULES = new Set(NAV_ITEMS.map((n) => n.id))

/** App brand suffix for the document title (mirrors layout.tsx). */
const TITLE_SUFFIX = 'Fixoria'

/** Parse a URL path into { module, sub } — null for root/unknown paths. */
function parseAppPath(pathname: string): { module: string; sub: string | null } | null {
  const parts = pathname.split('/').filter(Boolean)
  if (parts.length === 0 || parts.length > 2) return null
  if (!VALID_MODULES.has(parts[0])) return null
  return { module: parts[0], sub: parts.length === 2 ? parts[1] : null }
}

/** Canonical path for a navigation state. */
function pathFor(module: string, sub: string | null): string {
  return `/${module}${sub ? `/${sub}` : ''}`
}

export function useUrlPathSync(): void {
  const activeModule = useNavigationStore((s) => s.activeModule)
  const activeSubModule = useNavigationStore((s) => s.activeSubModule)
  const navigateTo = useNavigationStore((s) => s.navigateTo)

  /** true while a store change originates from popstate → replace, don't push */
  const suppressPushRef = useRef(false)
  /** first URL write uses replaceState (no stray entry on load) */
  const firstRunRef = useRef(true)

  // 1 + 3. Restore from the URL on mount and on back/forward.
  useEffect(() => {
    const apply = () => {
      const parsed = parseAppPath(window.location.pathname)
      if (parsed) {
        // popstate-driven restore — mirror without adding history entries
        suppressPushRef.current = true
        navigateTo(parsed.module, parsed.sub)
      } else {
        // Back to the initial entry (root "/" or an unknown path) —
        // settle on the default view instead of re-pushing the current
        // one (which would jam the back button in place).
        const { activeModule: m, activeSubModule: s } = useNavigationStore.getState()
        if (m !== 'dashboard') {
          suppressPushRef.current = true
          navigateTo('dashboard', null)
        }
      }
    }
    apply()
    window.addEventListener('popstate', apply)
    return () => window.removeEventListener('popstate', apply)
  }, [navigateTo])

  // 2. Mirror navigation-state changes into the address bar + title.
  useEffect(() => {
    const target = pathFor(activeModule, activeSubModule)
    if (window.location.pathname !== target) {
      if (suppressPushRef.current || firstRunRef.current) {
        window.history.replaceState(null, '', target)
      } else {
        window.history.pushState(null, '', target)
      }
    }
    suppressPushRef.current = false
    firstRunRef.current = false

    const item = NAV_ITEMS.find((n) => n.id === activeModule)
    const child = item?.children?.find((c) => c.id === activeSubModule)
    document.title = child
      ? `${child.label} · ${item?.label ?? ''} — ${TITLE_SUFFIX}`
      : `${item?.label ?? TITLE_SUFFIX} — ${TITLE_SUFFIX}`
  }, [activeModule, activeSubModule])
}
