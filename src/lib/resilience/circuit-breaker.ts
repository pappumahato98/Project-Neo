/**
 * Per-module circuit breaker — the fault-isolation primitive.
 *
 * CLOSED   → normal traffic. Consecutive failures stack up; after
 *            FAILURE_THRESHOLD the breaker OPENS.
 * OPEN     → the module is isolated: guarded routes return an immediate
 *            503 envelope (friendly message + fix points) WITHOUT
 *            executing the handler — a crashed subsystem can no longer
 *            drag the whole app down with it.
 * HALF_OPEN→ after OPEN_MS the next request is a probe: success closes
 *            the breaker, failure re-opens it for another window.
 *
 * One breaker per module, stored on globalThis so Next.js dev HMR and
 * route-level module instances share the same state.
 */

export type BreakerState = 'closed' | 'open' | 'half-open'

export interface BreakerSnapshot {
  state: BreakerState
  consecutiveFailures: number
  totalTrips: number
  openedAt: number | null
  retryAt: number | null
  /** ms until a half-open probe is allowed (0 when already probeable) */
  msUntilProbe: number
  lastFailureAt: number | null
  lastFailureReason: string | null
}

export const BREAKER_CONFIG = {
  /** consecutive 5xx/throws before the breaker opens */
  failureThreshold: 5,
  /** how long the module stays isolated */
  openMs: 30_000,
} as const

export class CircuitBreaker {
  private state: BreakerState = 'closed'
  private consecutiveFailures = 0
  private totalTrips = 0
  private openedAt: number | null = null
  private lastFailureAt: number | null = null
  private lastFailureReason: string | null = null

  /** true when a request may execute; false while firmly OPEN */
  canExecute(now = Date.now()): boolean {
    if (this.state === 'open') {
      if (this.openedAt !== null && now - this.openedAt >= BREAKER_CONFIG.openMs) {
        this.state = 'half-open' // allow ONE probe request
        return true
      }
      return false
    }
    return true // closed or half-open
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0
    if (this.state !== 'closed') {
      this.state = 'closed'
      this.openedAt = null
    }
  }

  recordFailure(reason: string, now = Date.now()): { tripped: boolean } {
    this.consecutiveFailures += 1
    this.lastFailureAt = now
    this.lastFailureReason = reason.slice(0, 200)
    const tripped =
      (this.state === 'half-open' || this.consecutiveFailures >= BREAKER_CONFIG.failureThreshold)
    if (tripped && this.state !== 'open') {
      this.state = 'open'
      this.openedAt = now
      this.totalTrips += 1
    }
    return { tripped }
  }

  /** Admin "Restart module" — clears the breaker to a clean closed state. */
  reset(): void {
    this.state = 'closed'
    this.consecutiveFailures = 0
    this.openedAt = null
    this.lastFailureReason = null
  }

  get currentState(): BreakerState {
    // reflect time-based half-open transition for snapshots too
    if (this.state === 'open' && this.openedAt !== null) {
      if (Date.now() - this.openedAt >= BREAKER_CONFIG.openMs) return 'half-open'
    }
    return this.state
  }

  snapshot(): BreakerSnapshot {
    const state = this.currentState
    const retryAt = this.openedAt !== null ? this.openedAt + BREAKER_CONFIG.openMs : null
    return {
      state,
      consecutiveFailures: this.consecutiveFailures,
      totalTrips: this.totalTrips,
      openedAt: this.openedAt,
      retryAt,
      msUntilProbe: state === 'open' && retryAt ? Math.max(0, retryAt - Date.now()) : 0,
      lastFailureAt: this.lastFailureAt,
      lastFailureReason: this.lastFailureReason,
    }
  }
}

// ─── Registry (globalThis — survives HMR & shared across routes) ───────

const G = globalThis as unknown as { __meridianBreakers?: Map<string, CircuitBreaker> }
const BREAKERS: Map<string, CircuitBreaker> = G.__meridianBreakers ?? new Map()
G.__meridianBreakers = BREAKERS

export function getBreaker(moduleKey: string): CircuitBreaker {
  let b = BREAKERS.get(moduleKey)
  if (!b) {
    b = new CircuitBreaker()
    BREAKERS.set(moduleKey, b)
  }
  return b
}
