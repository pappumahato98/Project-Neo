/**
 * Server-side broadcast utility.
 *
 * REALTIME FIX (Thread B): this used to be a no-op stub on the assumption
 * that Supabase Realtime `postgres_changes` would cover every table change.
 * That assumption only holds where Supabase Realtime is configured —
 * standalone/SQLite deployments and any table without a client-side
 * postgres_changes subscription got NOTHING (100+ API routes were calling
 * broadcastEvent() into the void).
 *
 * It now fans every broadcastEvent(...) call out through the socket.io
 * realtime bus (mini-service :3004, `realtime-broadcast.ts`) — the exact
 * same fire-and-forget pipe POS / revenue / notification-hub emitters use.
 *
 * Where Supabase Realtime IS active the two mechanisms stay orthogonal:
 *   · bus events carry granular event names clients explicitly listen for
 *     (see use-module-sync-realtime.ts / use-pos-realtime.ts);
 *   · postgres_changes drives the generic table→queryKey invalidation in
 *     use-realtime.ts.
 * No event-name collisions exist between the two paths, so enabling the
 * bus never double-refreshes a view.
 *
 * Fire-and-forget: never blocks or fails the mutation response. When the
 * bus is unreachable (single-service deployments) this silently no-ops and
 * clients fall back to polling.
 */

import { broadcast } from '@/lib/realtime-broadcast'

export function broadcastEvent(event: string, data: unknown): void {
  // Normalize the payload: the bus routes by `data.propertyId` (property
  // room) when present, otherwise emits globally. Non-object payloads are
  // wrapped so JSON transport stays predictable.
  const payload: Record<string, unknown> =
    data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : { value: data }

  void broadcast(event, payload)
}
