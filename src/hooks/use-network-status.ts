'use client'

/**
 * Network status hooks — back the No-Internet and Slow-Network states.
 *
 *  useOnlineStatus()  → navigator.onLine + 'online'/'offline' events.
 *                       Drives the global NetworkStatusBanner and
 *                       OfflineChip / OfflineState components.
 *
 *  useNetworkSpeed()  → 'fast' | 'slow' with the last measured latency.
 *                       Listens to 'api:timing' events dispatched by
 *                       apiFetch on every request. Heuristics:
 *                         • any response  > 4 000 ms  → slow
 *                         • 2 responses   > 1 800 ms  → slow
 *                         • 2 responses   < 1 200 ms  → recovered
 *                       State is shared module-level so every mounted
 *                       component agrees without duplicated listeners.
 */

import * as React from 'react'

// ─── useOnlineStatus ──────────────────────────────────────────────

export function useOnlineStatus(): boolean {
  const [online, setOnline] = React.useState(true)

  React.useEffect(() => {
    setOnline(navigator.onLine)
    const goOnline = () => setOnline(true)
    const goOffline = () => setOnline(false)
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
    }
  }, [])

  return online
}

// ─── useNetworkSpeed (module-level shared store) ──────────────────

export type NetworkSpeed = 'fast' | 'slow'

interface ApiTimingEvent extends Event {
  detail: { url: string; ms: number; ok: boolean }
}

const SLOW_HARD_MS = 4_000    // one response above this → slow
const SLOW_SOFT_MS = 1_800    // two consecutive above this → slow
const FAST_MS = 1_200         // two consecutive below this → recovered

type SpeedListener = (speed: NetworkSpeed) => void

class NetworkSpeedStore {
  private speed: NetworkSpeed = 'fast'
  private lastLatencyMs: number | null = null
  private recent: number[] = []      // last few latencies, oldest first
  private listeners = new Set<SpeedListener>()
  private attached = false
  /** auto-recover when nothing has been measured for a while */
  private recoverTimer: ReturnType<typeof setTimeout> | null = null

  subscribe(listener: SpeedListener): () => void {
    this.listeners.add(listener)
    this.attach()
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): NetworkSpeed => this.speed
  getLatency = (): number | null => this.lastLatencyMs

  private attach() {
    if (this.attached || typeof window === 'undefined') return
    this.attached = true
    window.addEventListener('api:timing', this.onTiming as EventListener)
  }

  private onTiming = (evt: Event) => {
    const detail = (evt as ApiTimingEvent).detail
    if (!detail || !Number.isFinite(detail.ms)) return
    this.lastLatencyMs = Math.round(detail.ms)
    this.recent.push(Math.round(detail.ms))
    if (this.recent.length > 4) this.recent.shift()

    const [a, b] = this.recent.slice(-2)
    const wasSlow = this.speed === 'slow'
    let slow = wasSlow

    if (detail.ms >= SLOW_HARD_MS) slow = true
    else if (this.recent.slice(-2).every((ms) => ms >= SLOW_SOFT_MS)) slow = true
    else if (this.recent.slice(-2).every((ms) => ms <= FAST_MS)) slow = false
    // otherwise keep the previous verdict

    if (slow !== wasSlow) this.set(slow)

    // If nothing is measured for 90s while "slow", assume recovery —
    // keeps a stale slow badge from lingering on an idle screen.
    if (this.recoverTimer) clearTimeout(this.recoverTimer)
    this.recoverTimer = setTimeout(() => {
      if (this.speed === 'slow') this.set('fast')
    }, 90_000)
  }

  private set(speed: NetworkSpeed) {
    this.speed = speed
    for (const l of this.listeners) l(speed)
  }
}

const speedStore = new NetworkSpeedStore()

export interface NetworkSpeedInfo {
  speed: NetworkSpeed
  isSlow: boolean
}

export function useNetworkSpeed(): NetworkSpeedInfo {
  const speed = React.useSyncExternalStore(
    speedStore.subscribe.bind(speedStore),
    speedStore.getSnapshot,
    () => 'fast' as const,
  )
  return React.useMemo(() => ({ speed, isSlow: speed === 'slow' }), [speed])
}
