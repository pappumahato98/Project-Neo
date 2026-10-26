/**
 * Realtime broadcast — server → socket.io mini-service (port 3004).
 *
 * API routes can fire arbitrary events through the realtime mini-service.
 * Every connected browser client subscribed to the property receives the
 * event instantly and can invalidate its React Query caches — giving true
 * cross-tab / cross-user realtime updates.
 *
 * Fire-and-forget: never blocks or fails the mutation response. When the
 * mini-service is not reachable (e.g. single-service deployments like
 * Render) this silently no-ops and clients fall back to polling.
 */

const REALTIME_SERVICE_URL =
  process.env.REALTIME_SERVICE_URL || 'http://localhost:3004'

/** Broadcast an arbitrary event through the realtime mini-service. */
export function broadcast(event: string, data: Record<string, unknown>): Promise<void> {
  // Guard against server-side rendering / edge runtimes without fetch
  if (typeof fetch === 'undefined') return Promise.resolve()

  return fetch(`${REALTIME_SERVICE_URL}/broadcast`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event, data }),
    // Never let a slow broadcast delay a mutation response
    signal: AbortSignal.timeout(2000),
    cache: 'no-store',
  })
    .then(() => {
      // delivered — nothing else to do
    })
    .catch(() => {
      // Realtime service unavailable (e.g. deployments without the
      // mini-service) — polling fallback keeps the UI correct.
    })
}
