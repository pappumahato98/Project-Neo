/**
 * Realtime broadcast — server → socket.io mini-service (port 3004).
 *
 * When a POS mutation succeeds (add item, open/close order, table status
 * change, tax edit, …) the Next.js API route fires a `pos:changed` event
 * through the realtime mini-service. Every connected browser client that
 * subscribed to the property (see `use-pos-realtime.ts`) receives the
 * event instantly and invalidates its React Query caches — giving true
 * cross-tab / cross-user realtime updates (e.g. Kitchen Display refreshes
 * the moment a waiter adds an item).
 *
 * Fire-and-forget: never blocks or fails the mutation response. When the
 * mini-service is not reachable (e.g. single-service deployments like
 * Render) this silently no-ops and clients fall back to polling.
 */

const REALTIME_SERVICE_URL =
  process.env.REALTIME_SERVICE_URL || 'http://localhost:3004'

/** Broadcast a POS data change to all clients watching a property. */
export function notifyPosChanged(
  propertyId: string,
  action: string,
  extra: Record<string, unknown> = {},
): void {
  if (!propertyId) return
  void broadcast('pos:changed', { propertyId, action, ...extra })
}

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
