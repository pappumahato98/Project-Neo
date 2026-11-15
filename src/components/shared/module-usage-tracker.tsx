'use client'

/**
 * ModuleUsageTracker — records WHICH user uses WHICH module.
 *
 * Fires a lightweight, fire-and-forget POST to /api/auth/activity-log
 * ("module_view") whenever the signed-in user opens a module (Front
 * Desk, POS, Revenue, Operations, …). Combined with the server-side
 * mutation tracker this answers both halves of the tracking
 * requirement:
 *
 *   - who is logged in and using the Revenue module (and every other)
 *   - user-wise records without starting a cashier shift
 *
 * Throttled to one entry per user+module per 10 minutes so navigating
 * back and forth doesn't spam the log. Never blocks navigation —
 * failures are swallowed silently.
 */

import { useEffect } from 'react'
import { useNavigationStore, useAuthStore } from '@/lib/store'
import { NAV_ITEMS } from '@/lib/navigation'
import { apiFetch } from '@/lib/api'

// module label cache: moduleId → label
const MODULE_LABELS = new Map<string, string>()
for (const item of NAV_ITEMS) {
  MODULE_LABELS.set(item.id, item.label ?? item.id)
}

// Canonical module names — MUST match the server-side mutation tracker's
// module buckets (src/lib/security/mutation-tracker.ts) so view entries
// and mutation entries aggregate into the SAME per-user module counts
// (e.g. "user opened Revenue module" + "user created rate plan" both
// count under 'Revenue', not 'Revenue' + 'Revenue Mgmt').
const CANONICAL_MODULE: Record<string, string> = {
  revenue: 'Revenue',
  pos: 'POS',
  'front-desk': 'Front Desk',
  rooms: 'Front Desk',
  crm: 'Front Desk',
  operations: 'Operations',
  housekeeping: 'Housekeeping',
  maintenance: 'Maintenance',
  accounting: 'Accounting',
  inventory: 'Inventory',
  hr: 'HR',
  staff: 'HR',
  'channel-manager': 'Front Desk',
}

// Throttle: one module_view entry per user+module per 10 minutes
const THROTTLE_MS = 10 * 60 * 1000
const _lastLogged = new Map<string, number>()

export function ModuleUsageTracker() {
  const activeModule = useNavigationStore((s) => s.activeModule)
  const activeSubModule = useNavigationStore((s) => s.activeSubModule)
  const userId = useAuthStore((s) => s.user?.id)
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)

  useEffect(() => {
    if (!isAuthenticated || !userId || !activeModule) return

    const moduleLabel = CANONICAL_MODULE[activeModule]
      ?? MODULE_LABELS.get(activeModule)
      ?? activeModule
    const navItem = NAV_ITEMS.find((i) => i.id === activeModule)
    const subLabel = navItem?.children?.find((c) => c.id === activeSubModule)?.label ?? activeSubModule ?? null

    // Throttle per user+module
    const key = `${userId}:${activeModule}`
    const now = Date.now()
    const last = _lastLogged.get(key)
    if (last && now - last < THROTTLE_MS) return
    _lastLogged.set(key, now)

    // Opportunistic cleanup (unbounded map guard)
    if (_lastLogged.size > 300) {
      for (const [k, ts] of _lastLogged) {
        if (now - ts > THROTTLE_MS) _lastLogged.delete(k)
      }
    }

    // Fire-and-forget — never blocks or fails navigation
    void apiFetch('/api/auth/activity-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'module_view',
        module: moduleLabel,
        details: subLabel ? `Opened ${moduleLabel} → ${subLabel}` : `Opened ${moduleLabel} module`,
      }),
    }).catch(() => {
      // Swallow — usage tracking must never break the app
    })
  }, [activeModule, activeSubModule, userId, isAuthenticated])

  return null
}
