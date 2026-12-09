/**
 * Notify Hub — fire-and-forget domain notifications to the
 * notification-service mini-service (port 3005).
 *
 * API routes call notifyHub() right where business events happen (POS
 * settlements, KOT rounds, check-ins, housekeeping assignments, work
 * orders, staff announcements). The service routes them by audience,
 * persists the feed and fans out LIVE to every subscribed browser's
 * notification bell (`notification:new` on the realtime bus).
 *
 * Same resilience contract as broadcast(): NEVER blocks or fails the
 * mutation response — when the service is down the call silently
 * no-ops and the feature degrades to "no live bell updates".
 */

import type { NotificationCategory } from '@/lib/realtime-notifications'
import { getSigningSecret } from '@/lib/auth/token'

const NOTIFICATION_SERVICE_URL =
  process.env.NOTIFICATION_SERVICE_URL || 'http://localhost:3005'

export interface NotifyHubPayload {
  propertyId: string
  /** all (default) | role | user */
  audience?: 'all' | 'role' | 'user'
  /** role name (audience=role) or userId (audience=user) */
  audienceValue?: string
  category: NotificationCategory
  severity?: 'info' | 'success' | 'warning' | 'error'
  title: string
  message?: string
  /** bell click deep-link */
  action?: { module: string; subModule?: string; contextId?: string }
  /** suppress duplicate bursts (same key inside 45s is dropped by the service) */
  dedupeKey?: string
  createdBy?: string
  /** show a toast on delivery (default true) */
  showToast?: boolean
}

export function notifyHub(payload: NotifyHubPayload): Promise<void> {
  // Guard against server-side rendering / edge runtimes without fetch
  if (typeof fetch === 'undefined') return Promise.resolve()

  // Same resolution chain as the notification-service (mini-services/_shared/env.ts):
  // explicit internal secret → the app's effective JWT signing secret.
  const internalSecret = process.env.REALTIME_INTERNAL_SECRET || getSigningSecret()

  return fetch(`${NOTIFICATION_SERVICE_URL}/notify`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(internalSecret ? { 'X-Internal-Secret': internalSecret } : {}),
    },
    body: JSON.stringify(payload),
    // Never let a slow notification delay a mutation response
    signal: AbortSignal.timeout(2000),
    cache: 'no-store',
  })
    .then(() => {
      /* delivered — the service handles routing + fanout */
    })
    .catch(() => {
      /* notification service unavailable — non-critical, degrade silently */
    })
}

/**
 * LIFECYCLE RESOLUTION — tell the notification hub the WORK behind one or
 * more notifications is complete (POS order delivered / settled). The hub
 * marks every notification whose action.contextId matches as resolved:
 * it reads as READ for every user instantly and the live
 * `notification:resolved` event updates every connected bell.
 *
 * Same resilience contract as notifyHub(): fire-and-forget, never blocks
 * or fails the mutation response.
 */
export function resolveHubNotifications(propertyId: string, contextIds: string[]): Promise<void> {
  if (typeof fetch === 'undefined') return Promise.resolve()
  const ids = contextIds.filter(Boolean)
  if (ids.length === 0) return Promise.resolve()

  const internalSecret = process.env.REALTIME_INTERNAL_SECRET || getSigningSecret()

  return fetch(`${NOTIFICATION_SERVICE_URL}/resolve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(internalSecret ? { 'X-Internal-Secret': internalSecret } : {}),
    },
    body: JSON.stringify({ propertyId, contextIds: ids }),
    signal: AbortSignal.timeout(2000),
    cache: 'no-store',
  })
    .then(() => {
      /* resolved — the hub fans the read-state out live */
    })
    .catch(() => {
      /* notification service unavailable — non-critical, degrade silently */
    })
}
