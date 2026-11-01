'use client'

import React from 'react'

/**
 * useNetworkStatus — single source of truth for connectivity state.
 *
 * Tracks:
 *  - `online`            browser online/offline events
 *  - `latencyMs`         round-trip measured against /api/health
 *                        (probed on mount, on reconnect, and every 45s
 *                        while the tab is visible)
 *  - `connectionType`    navigator.connection.effectiveType ("4g", "2g"…)
 *  - `saveData`          user has data-saver enabled
 *  - `isSlowNetwork`     advisory: 2g/slow-2g OR saveData OR latency ≥ 3000ms
 *  - `quality`           'good' (<1s) | 'degraded' (<3s) | 'slow' (≥3s) | 'offline'
 *
 * Multiple components can use this hook safely — the probe is shared via a
 * module-level singleton so we never fire parallel health checks.
 *
 * @example
 * const { online, isSlowNetwork, checkNow } = useNetworkStatus()
 */

const SLOW_LATENCY_MS = 3000
const PROBE_INTERVAL_MS = 45_000
const LATENCY_TIMEOUT_MS = 10_000

export type NetworkQuality = 'good' | 'degraded' | 'slow' | 'offline' | 'unknown'

/**
 * Boolean-safe navigator.onLine read.
 *
 * Node 21+ exposes a partial `navigator` stub during SSR where `onLine` is
 * `undefined`. Reading it directly made state.online `undefined` → `!online`
 * rendered the offline banner SERVER-SIDE, which caused a hydration mismatch
 * that leaked the banner node into the DOM. Coercing with `!== false` keeps
 * SSR "online" while preserving exact browser semantics.
 */
function isBrowserOnline(): boolean {
  if (typeof navigator === 'undefined') return true
  return navigator.onLine !== false
}

interface NetworkState {
  online: boolean
  latencyMs: number | null
  connectionType: string | null
  saveData: boolean
  isSlowNetwork: boolean
  quality: NetworkQuality
  /** human label like "2g · data saver" for banners */
  connectionLabel: string | null
}

// ─── Shared probe singleton (one interval for the whole app) ───────────────
let probePromise: Promise<number | null> | null = null
let lastLatency: number | null = null
let lastProbeAt = 0
const listeners = new Set<(latency: number | null) => void>()
let intervalStarted = false

async function probeOnce(): Promise<number | null> {
  if (typeof window === 'undefined') return null
  const started = performance.now()
  try {
    const controller = new AbortController()
    const t = window.setTimeout(() => controller.abort(), LATENCY_TIMEOUT_MS)
    const res = await fetch('/api/health', {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    })
    window.clearTimeout(t)
    if (!res.ok && res.status >= 500) return null
    return performance.now() - started
  } catch {
    return null
  }
}

function runProbe(force = false): Promise<number | null> {
  const now = Date.now()
  // Throttle: reuse result if probed within the last 5s (unless forced)
  if (!force && lastProbeAt && now - lastProbeAt < 5000 && probePromise) {
    return probePromise
  }
  lastProbeAt = now
  probePromise = probeOnce().then((latency) => {
    lastLatency = latency
    listeners.forEach((fn) => fn(latency))
    probePromise = null
    return latency
  })
  return probePromise
}

function ensureInterval() {
  if (typeof window === 'undefined' || intervalStarted) return
  intervalStarted = true
  window.setInterval(() => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
      runProbe(true)
    }
  }, PROBE_INTERVAL_MS)
}

export function useNetworkStatus() {
  const [state, setState] = React.useState<NetworkState>(() => ({
    online: isBrowserOnline(),
    latencyMs: lastLatency,
    connectionType: null,
    saveData: false,
    isSlowNetwork: false,
    quality: 'unknown',
    connectionLabel: null,
  }))

  React.useEffect(() => {
    ensureInterval()

    const compute = (latency: number | null): Partial<NetworkState> => {
      const conn =
        (navigator as Navigator & { connection?: { effectiveType?: string; saveData?: boolean } }).connection ?? undefined
      const connectionType = conn?.effectiveType ?? null
      const saveData = conn?.saveData ?? false
      const online = isBrowserOnline()
      const slowByType = connectionType === '2g' || connectionType === 'slow-2g'
      const slowByLatency = latency != null && latency >= SLOW_LATENCY_MS
      const isSlowNetwork = online && (slowByType || saveData || slowByLatency)
      const quality: NetworkQuality = !online
        ? 'offline'
        : latency == null
          ? 'unknown'
          : latency < 1000
            ? 'good'
            : latency < SLOW_LATENCY_MS
              ? 'degraded'
              : 'slow'
      const parts: string[] = []
      if (slowByType) parts.push(connectionType!)
      if (saveData) parts.push('data saver')
      return {
        online,
        latencyMs: latency,
        connectionType,
        saveData,
        isSlowNetwork,
        quality,
        connectionLabel: parts.length ? parts.join(' · ') : null,
      }
    }

    // initial compute + probe (only when online)
    setState((s) => ({ ...s, ...compute(lastLatency) }))
    if (navigator.onLine) runProbe()

    const onOnline = () => {
      setState((s) => ({ ...s, ...compute(lastLatency) }))
      runProbe(true)
    }
    const onOffline = () => setState((s) => ({ ...s, ...compute(lastLatency) }))
    const onLatency = (latency: number | null) => setState((s) => ({ ...s, ...compute(latency) }))
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) runProbe(true)
    }

    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    listeners.add(onLatency)
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      listeners.delete(onLatency)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  return {
    ...state,
    /** Force an immediate latency probe (Retry buttons). */
    checkNow: React.useCallback(async () => {
      const latency = await runProbe(true)
      setState((s) => {
        const conn =
          (navigator as Navigator & { connection?: { effectiveType?: string; saveData?: boolean } }).connection ?? undefined
        const connectionType = conn?.effectiveType ?? null
        const saveData = conn?.saveData ?? false
        const online = isBrowserOnline()
        const slowByType = connectionType === '2g' || connectionType === 'slow-2g'
        const quality: NetworkQuality = !online
          ? 'offline'
          : latency == null
            ? 'unknown'
            : latency < 1000
              ? 'good'
              : latency < SLOW_LATENCY_MS
                ? 'degraded'
                : 'slow'
        return {
          ...s,
          online,
          latencyMs: latency,
          connectionType,
          saveData,
          isSlowNetwork: online && (slowByType || saveData || (latency != null && latency >= SLOW_LATENCY_MS)),
          quality,
        }
      })
      return latency
    }, []),
  }
}
