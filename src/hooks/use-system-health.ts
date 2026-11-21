'use client'

/**
 * useSystemHealth — the client-side heartbeat of the resilience layer.
 *
 * Polls GET /api/system/health every 30s (TanStack Query) and exposes:
 *   · useSystemHealth()        — full quick report (modules, db, services)
 *   · useModuleStatus(moduleId)— one module's live status for the gates
 *
 * Status transitions fire sonner toasts so users get a REASONABLE, plain
 * message the moment a module is isolated — and a recovery note when it
 * comes back ("microservices" behavior: partial outage, everything else
 * keeps working).
 *
 * Fail-open design: if the health poll itself fails (network, 401), the
 * status is 'unknown' and module gates render normally — a monitoring
 * hiccup must never take the UI down.
 */

import { useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { apiFetch } from '@/lib/api'
import { useAuthStore } from '@/lib/store'
import type { QuickHealthReport } from '@/lib/resilience/health'
import type { ModuleStatus } from '@/lib/resilience/registry'

export type { ModuleStatus }

export const SYSTEM_HEALTH_KEY = ['system', 'health'] as const

async function fetchSystemHealth(): Promise<QuickHealthReport> {
  return apiFetch<QuickHealthReport>('/api/system/health')
}

export function useSystemHealth() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)

  return useQuery({
    queryKey: SYSTEM_HEALTH_KEY,
    queryFn: fetchSystemHealth,
    enabled: isAuthenticated,
    refetchInterval: 30_000,
    staleTime: 15_000,
    retry: 1,
    // health polling must stay silent in the console — it runs forever
    meta: { silent: true },
  })
}

/** Live status of ONE module — for the app-shell module gate. */
export function useModuleStatus(moduleId: string | null | undefined): ModuleStatus | 'unknown' {
  const { data } = useSystemHealth()
  if (!data || !moduleId) return 'unknown'
  const mod = data.modules.find((m) => m.key === moduleId)
  return mod?.status ?? 'unknown'
}

/**
 * Toast on module status transitions. Mounted once inside the AppShell.
 * Tracks the previous snapshot and announces:
 *   healthy → isolated/down :  error toast (module isolated message)
 *   isolated/down → healthy:  success toast (recovered)
 *
 * EVENT-DRIVEN refresh: a guarded route returning the 503 isolation
 * envelope dispatches `meridian:module-isolated` (from apiFetch) — the
 * listener refetches health IMMEDIATELY so the app-shell module gate
 * swaps in the ModuleDownCard within ~1s, instead of waiting for the
 * next 30s poll (which could race the breaker's 30s open window).
 */
export function useSystemHealthAnnouncer() {
  const { data, isError } = useSystemHealth()
  const prevRef = useRef<Record<string, ModuleStatus> | null>(null)
  const announcedErrorRef = useRef(false)
  const queryClient = useQueryClient()
  const refreshInFlight = useRef(false)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onModuleIsolated = () => {
      if (refreshInFlight.current) return // one refetch per burst is enough
      refreshInFlight.current = true
      void queryClient
        .invalidateQueries({ queryKey: SYSTEM_HEALTH_KEY })
        .finally(() => { setTimeout(() => { refreshInFlight.current = false }, 2000) })
    }
    window.addEventListener('meridian:module-isolated', onModuleIsolated)
    return () => window.removeEventListener('meridian:module-isolated', onModuleIsolated)
  }, [queryClient])

  useEffect(() => {
    if (isError && !announcedErrorRef.current) {
      announcedErrorRef.current = true
      // only warn once per outage of the poll itself — fail-open, no spam
      toast.warning('System health monitoring paused', {
        description: 'Live module status is unavailable right now. All modules still load normally.',
        duration: 6000,
      })
      return
    }
    if (isError) return
    announcedErrorRef.current = false

    if (!data) return
    const next: Record<string, ModuleStatus> = {}
    for (const m of data.modules) next[m.key] = m.status
    const prev = prevRef.current
    prevRef.current = next
    if (!prev) return // first snapshot — no transitions

    for (const m of data.modules) {
      const before = prev[m.key]
      const after = next[m.key]
      if (before === after) continue

      if ((after === 'isolated' || after === 'down') && before !== 'isolated' && before !== 'down') {
        toast.error(`${m.name} is temporarily unavailable`, {
          description: m.degradedMessage || 'It has been isolated to protect the rest of the system. Other modules keep working.',
          duration: 10_000,
          action: {
            label: 'Retry',
            onClick: () => void queryClient.invalidateQueries({ queryKey: SYSTEM_HEALTH_KEY }),
          },
        })
      } else if ((before === 'isolated' || before === 'down') && (after === 'healthy' || after === 'degraded' || after === 'idle')) {
        toast.success(`${m.name} recovered`, {
          description: 'The module is back online and accepting requests.',
          duration: 5000,
        })
      }
    }
  }, [data, isError, queryClient])
}
