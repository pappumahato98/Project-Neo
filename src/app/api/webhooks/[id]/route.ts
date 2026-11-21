import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { triggerWebhook, generateSecret, WEBHOOK_EVENTS } from '@/lib/webhooks'
import { encryptIfNeeded } from '@/lib/security/encrypt'
import { withModuleResilience } from '@/lib/resilience/guard'

type RouteContext = { params: Promise<{ id: string }> }

// ─── GET: Get webhook details + recent deliveries ────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const { id } = await context.params
    const subscription = await db.webhookSubscription.findUnique({
      where: { id },
      include: {
        deliveries: {
          orderBy: { createdAt: 'desc' },
          take: 20,
        },
      },
    })

    if (!subscription) {
      return cachedError('Webhook not found', 404)
    }

    // SECURITY: mask the signing secret in detail responses
    const sanitized = { ...subscription, secret: subscription.secret ? '••••••••' : null }
    return cachedJson({ subscription: sanitized }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Webhook GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to get webhook', 500, msg.substring(0, 300))
  }
}

// ─── PUT: Update webhook ─────────────────────────────────────────
export const PUT = withModuleResilience(PUTHandler)

async function PUTHandler(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const { id } = await context.params
    const body = await request.json()

    // Check subscription exists
    const existing = await db.webhookSubscription.findUnique({ where: { id } })
    if (!existing) {
      return cachedError('Webhook not found', 404)
    }

    const updateData: Record<string, unknown> = {}

    // Validate URL if provided
    if (body.url !== undefined) {
      if (typeof body.url !== 'string') {
        return cachedError('URL must be a string', 400)
      }
      if (!body.url.startsWith('https://')) {
        return cachedError('Webhook URL must use HTTPS', 400)
      }
      try {
        new URL(body.url)
      } catch {
        return cachedError('Invalid webhook URL', 400)
      }
      updateData.url = body.url
    }

    // Validate events if provided
    if (body.events !== undefined) {
      if (!Array.isArray(body.events) || body.events.length === 0) {
        return cachedError('At least one event type is required', 400)
      }
      const invalidEvents = body.events.filter(
        (e: string) => !WEBHOOK_EVENTS.includes(e as typeof WEBHOOK_EVENTS[number]),
      )
      if (invalidEvents.length > 0) {
        return cachedError(
          `Invalid event types: ${invalidEvents.join(', ')}`,
          400,
        )
      }
      updateData.events = body.events.join(',')
    }

    // Update name if provided
    if (body.name !== undefined) {
      if (typeof body.name !== 'string' || !body.name.trim()) {
        return cachedError('Name must be a non-empty string', 400)
      }
      updateData.name = body.name
    }

    // Update active status if provided
    if (body.active !== undefined) {
      updateData.active = Boolean(body.active)
      // Reset fail count when reactivating
      if (body.active === true) {
        updateData.failCount = 0
      }
    }

    // Update headers if provided
    if (body.headers !== undefined) {
      if (body.headers === null) {
        updateData.headers = null
      } else if (typeof body.headers === 'object' && !Array.isArray(body.headers)) {
        updateData.headers = JSON.stringify(body.headers)
      } else {
        return cachedError('Headers must be a JSON object or null', 400)
      }
    }

    // Update secret if provided
    if (body.secret !== undefined) {
      if (typeof body.secret !== 'string' || body.secret.length < 16) {
        return cachedError('Secret must be at least 16 characters', 400)
      }
      // SECURITY: encrypt at rest (idempotent — already-encrypted values pass through)
      updateData.secret = encryptIfNeeded(body.secret)
    }

    // Update propertyId if provided
    if (body.propertyId !== undefined) {
      updateData.propertyId = body.propertyId || null
    }

    const subscription = await db.webhookSubscription.update({
      where: { id },
      data: updateData,
    })

    return NextResponse.json(subscription, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Webhook PUT error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update webhook', 500, msg.substring(0, 300))
  }
}

// ─── DELETE: Delete webhook ──────────────────────────────────────
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const { id } = await context.params

    const existing = await db.webhookSubscription.findUnique({ where: { id } })
    if (!existing) {
      return cachedError('Webhook not found', 404)
    }

    await db.webhookSubscription.delete({ where: { id } })

    return NextResponse.json(
      { success: true, message: 'Webhook deleted' },
      { headers: clearCacheHeaders() },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Webhook DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete webhook', 500, msg.substring(0, 300))
  }
}

// ─── POST: Test webhook (send a test event) ──────────────────────
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const { id } = await context.params
    const body = await request.json().catch(() => ({}))

    const subscription = await db.webhookSubscription.findUnique({
      where: { id },
    })

    if (!subscription) {
      return cachedError('Webhook not found', 404)
    }

    // Determine which event to test with
    const testEvent = body.event || subscription.events.split(',')[0] || 'reservation_created'

    // Construct test payload
    const testData = {
      test: true,
      message: 'This is a test event from the PMS webhook system',
      triggeredBy: auth.user.email,
      ...(body.data || {}),
    }

    // Trigger the webhook (fire-and-forget)
    await triggerWebhook(testEvent, testData, subscription.propertyId || undefined)

    return NextResponse.json(
      {
        success: true,
        message: `Test event '${testEvent}' triggered`,
        event: testEvent,
        subscriptionId: id,
      },
      { headers: clearCacheHeaders() },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Webhook test error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to test webhook', 500, msg.substring(0, 300))
  }
}

// ─── PATCH: Regenerate secret ────────────────────────────────────
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const { id } = await context.params

    const existing = await db.webhookSubscription.findUnique({ where: { id } })
    if (!existing) {
      return cachedError('Webhook not found', 404)
    }

    const newSecret = generateSecret()

    const subscription = await db.webhookSubscription.update({
      where: { id },
      data: { secret: encryptIfNeeded(newSecret) }, // encrypted at rest
    })

    return NextResponse.json(
      {
        ...subscription,
        secret: newSecret, // Show new secret only on regeneration
      },
      { headers: clearCacheHeaders() },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Webhook PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to regenerate secret', 500, msg.substring(0, 300))
  }
}
