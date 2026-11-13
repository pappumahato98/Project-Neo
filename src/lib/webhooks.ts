/**
 * Webhook Engine — Fire-and-forget event delivery system.
 *
 * Features:
 *   - HMAC-SHA256 payload signing for secure verification
 *   - Retry with exponential backoff (3 retries)
 *   - Automatic deactivation after 10 consecutive failures
 *   - Delivery logging with status codes, timing, and error details
 *   - Fire-and-forget: does not block the caller
 *
 * Usage:
 *   import { triggerWebhook } from '@/lib/webhooks'
 *   await triggerWebhook('check_in', { reservationId: '...' }, 'prop-1')
 */

import { createHmac, timingSafeEqual } from 'crypto'
import { db } from '@/lib/db'
import { decrypt } from '@/lib/security/encrypt'

// ─── Constants ────────────────────────────────────────────────────
const MAX_RETRIES = 3
const BASE_DELAY_MS = 1000
const TIMEOUT_MS = 10_000
const MAX_FAIL_COUNT = 10
const MAX_RESPONSE_LENGTH = 2048

// ─── Valid Event Types ────────────────────────────────────────────
export const WEBHOOK_EVENTS = [
  'check_in',
  'check_out',
  'reservation_created',
  'reservation_cancelled',
  'reservation_modified',
  'payment_received',
  'payment_refunded',
  'room_status_change',
  'housekeeping_completed',
  'folio_closed',
  'guest_created',
  'guest_updated',
  'invoice_created',
  'night_audit_completed',
  'shift_opened',
  'shift_closed',
] as const

export type WebhookEventType = typeof WEBHOOK_EVENTS[number]

// ─── Payload Format ───────────────────────────────────────────────
export interface WebhookPayload {
  id: string          // evt_xxx — unique event ID
  type: string        // event type
  timestamp: string   // ISO 8601
  propertyId?: string // property scope
  data: unknown       // event-specific data
}

// ─── Signing ──────────────────────────────────────────────────────

/**
 * Sign a payload string using HMAC-SHA256.
 * Returns the hex-encoded signature.
 */
export function signPayload(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('hex')
}

/**
 * Verify a HMAC-SHA256 signature using timing-safe comparison.
 * Returns true if the signature is valid.
 */
export function verifySignature(
  payload: string,
  signature: string,
  secret: string,
): boolean {
  const expected = signPayload(payload, secret)
  if (signature.length !== expected.length) return false
  try {
    return timingSafeEqual(
      Buffer.from(signature, 'utf8'),
      Buffer.from(expected, 'utf8'),
    )
  } catch {
    return false
  }
}

// ─── Event ID Generation ──────────────────────────────────────────
function generateEventId(): string {
  const ts = Date.now().toString(36)
  const rand = Math.random().toString(36).substring(2, 10)
  return `evt_${ts}_${rand}`
}

// ─── Secret Generation ────────────────────────────────────────────
export function generateSecret(): string {
  const bytes = new Uint8Array(32)
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes)
  } else {
    // Node 15+ always has crypto.getRandomValues; if unavailable, throw rather than use insecure RNG
    throw new Error('crypto.getRandomValues is not available — cannot generate secure webhook secret')
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

// ─── Delivery with Retry ──────────────────────────────────────────

interface DeliveryResult {
  statusCode: number | null
  response: string | null
  duration: number
  success: boolean
  error: string | null
}

/**
 * Deliver a webhook payload to a URL with retry logic.
 * Uses exponential backoff: 1s, 2s, 4s.
 */
async function deliverWithRetry(
  url: string,
  payloadStr: string,
  signature: string,
  customHeaders: Record<string, string> | null,
): Promise<DeliveryResult> {
  let lastResult: DeliveryResult = {
    statusCode: null,
    response: null,
    duration: 0,
    success: false,
    error: 'No attempts made',
  }

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      const delay = BASE_DELAY_MS * Math.pow(2, attempt - 1)
      await new Promise((r) => setTimeout(r, delay))
    }

    const start = Date.now()
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Webhook-Signature': signature,
        'X-Webhook-ID': signature.substring(0, 16), // partial ID for dedup
        'User-Agent': 'PMS-Webhook/1.0',
        ...customHeaders,
      }

      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS)

      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: payloadStr,
        signal: controller.signal,
      })

      clearTimeout(timeoutId)

      const body = await res.text()
      const duration = Date.now() - start
      const truncated =
        body.length > MAX_RESPONSE_LENGTH
          ? body.substring(0, MAX_RESPONSE_LENGTH) + '...[truncated]'
          : body

      const success = res.status >= 200 && res.status < 300

      lastResult = {
        statusCode: res.status,
        response: truncated,
        duration,
        success,
        error: success ? null : `HTTP ${res.status}`,
      }

      // Success or client error (4xx) — don't retry
      if (success || res.status < 500) break
    } catch (err) {
      const duration = Date.now() - start
      const isTimeout =
        err instanceof DOMException && err.name === 'AbortError'

      lastResult = {
        statusCode: null,
        response: null,
        duration,
        success: false,
        error: isTimeout ? 'Request timed out' : (err instanceof Error ? err.message : String(err)),
      }

      // Timeout is retryable; other errors may not be
      if (!isTimeout) break
    }
  }

  return lastResult
}

// ─── Main Trigger Function ────────────────────────────────────────

/**
 * Trigger a webhook event.
 *
 * This function is fire-and-forget: it finds all active subscriptions
 * for the given event, delivers the payload to each, and records
 * delivery results. It does NOT block the caller — errors are logged
 * but never thrown.
 *
 * @param event   - The event type (e.g., 'check_in')
 * @param data    - Event-specific data payload
 * @param propertyId - Optional property scope for filtering subscriptions
 */
export async function triggerWebhook(
  event: string,
  data: unknown,
  propertyId?: string,
): Promise<void> {
  // Fire-and-forget: run delivery asynchronously, never block the caller
  _deliverWebhooks(event, data, propertyId).catch((err) => {
    console.error(`[webhooks] Unhandled error in triggerWebhook(${event}):`, err)
  })
}

/**
 * Internal implementation — finds subscriptions and delivers.
 */
async function _deliverWebhooks(
  event: string,
  data: unknown,
  propertyId?: string,
): Promise<void> {
  // Find all active subscriptions that listen for this event
  const subscriptions = await db.webhookSubscription.findMany({
    where: {
      active: true,
      events: { contains: event },
      // Property-scoped: match subscriptions with same propertyId or global (null)
      ...(propertyId ? { OR: [{ propertyId }, { propertyId: null }] } : {}),
    },
  })

  if (subscriptions.length === 0) return

  // Construct the canonical payload
  const payload: WebhookPayload = {
    id: generateEventId(),
    type: event,
    timestamp: new Date().toISOString(),
    propertyId: propertyId ?? undefined,
    data,
  }

  const payloadStr = JSON.stringify(payload)

  // Deliver to each subscription in parallel
  await Promise.allSettled(
    subscriptions.map((sub) => _deliverToSubscription(sub, payloadStr, event)),
  )
}

/**
 * Deliver payload to a single subscription, record result, and handle failures.
 */
async function _deliverToSubscription(
  sub: {
    id: string
    url: string
    secret: string
    headers: string | null
    failCount: number
  },
  payloadStr: string,
  event: string,
): Promise<void> {
  // Sign the payload
  // SECURITY: secret may be encrypted at rest (enc:v1:) — decrypt transparently
  // (plain passthrough for legacy rows not yet migrated)
  const signature = signPayload(payloadStr, decrypt(sub.secret))

  // Parse custom headers
  let customHeaders: Record<string, string> | null = null
  if (sub.headers) {
    try {
      customHeaders = JSON.parse(sub.headers)
    } catch {
      customHeaders = null
    }
  }

  // Deliver with retry
  const result = await deliverWithRetry(sub.url, payloadStr, signature, customHeaders)

  // Determine lastStatus
  const lastStatus = result.success
    ? 'success'
    : result.error === 'Request timed out'
      ? 'timeout'
      : 'failed'

  // Record delivery in database
  try {
    await db.webhookDelivery.create({
      data: {
        subscriptionId: sub.id,
        event,
        payload: payloadStr,
        statusCode: result.statusCode,
        response: result.response,
        duration: result.duration,
        success: result.success,
        error: result.error,
      },
    })
  } catch (dbErr) {
    console.error(`[webhooks] Failed to record delivery for sub ${sub.id}:`, dbErr)
  }

  // Update subscription stats
  try {
    const newFailCount = result.success ? 0 : sub.failCount + 1
    const shouldDeactivate = newFailCount >= MAX_FAIL_COUNT

    await db.webhookSubscription.update({
      where: { id: sub.id },
      data: {
        lastSentAt: new Date(),
        lastStatus,
        failCount: newFailCount,
        ...(shouldDeactivate ? { active: false } : {}),
      },
    })

    if (shouldDeactivate) {
      console.warn(
        `[webhooks] Subscription ${sub.id} (${sub.url}) deactivated after ${MAX_FAIL_COUNT} consecutive failures`,
      )
    }
  } catch (dbErr) {
    console.error(`[webhooks] Failed to update subscription ${sub.id}:`, dbErr)
  }
}
