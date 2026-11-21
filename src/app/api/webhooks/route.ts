import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { generateSecret, WEBHOOK_EVENTS } from '@/lib/webhooks'
import { encryptIfNeeded } from '@/lib/security/encrypt'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET: List all webhook subscriptions ─────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const { searchParams } = new URL(request.url)
    const active = searchParams.get('active')

    // Property scoping for multi-tenant isolation
    const propertyId = await resolvePropertyId(request)

    const where: Record<string, unknown> = { propertyId }
    if (active === 'true') where.active = true
    else if (active === 'false') where.active = false

    const subscriptions = await db.webhookSubscription.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        _count: {
          select: { deliveries: true },
        },
      },
    })

    // SECURITY: never expose the stored signing secret in list responses —
    // legacy plaintext rows AND encrypted rows are both masked.
    const sanitized = subscriptions.map((sub: { secret?: string } & Record<string, unknown>) => ({
      ...sub,
      secret: sub.secret ? '••••••••' : null,
    }))

    return cachedJson({ subscriptions: sanitized }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Webhook list error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to list webhooks', 500, msg.substring(0, 300))
  }
}

// ─── POST: Create a new webhook subscription ─────────────────────
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json()
    const { name, url, events, secret, headers, propertyId } = body

    // Validate required fields
    if (!name || typeof name !== 'string') {
      return cachedError('Name is required', 400)
    }
    if (!url || typeof url !== 'string') {
      return cachedError('URL is required', 400)
    }

    // Validate URL is HTTPS
    if (!url.startsWith('https://')) {
      return cachedError('Webhook URL must use HTTPS', 400)
    }

    // Validate URL is a valid URL
    try {
      new URL(url)
    } catch {
      return cachedError('Invalid webhook URL', 400)
    }

    // Validate events
    if (!events || !Array.isArray(events) || events.length === 0) {
      return cachedError('At least one event type is required', 400)
    }

    const invalidEvents = events.filter(
      (e: string) => !WEBHOOK_EVENTS.includes(e as typeof WEBHOOK_EVENTS[number]),
    )
    if (invalidEvents.length > 0) {
      return cachedError(
        `Invalid event types: ${invalidEvents.join(', ')}`,
        400,
      )
    }

    // Validate custom headers if provided
    let headersJson: string | null = null
    if (headers) {
      if (typeof headers !== 'object' || Array.isArray(headers)) {
        return cachedError('Headers must be a JSON object', 400)
      }
      headersJson = JSON.stringify(headers)
    }

    // Generate secret if not provided
    const webhookSecret = secret || generateSecret()

    const subscription = await db.webhookSubscription.create({
      data: {
        name,
        url,
        secret: encryptIfNeeded(webhookSecret), // encrypted at rest (AES-256-GCM)
        events: events.join(','),
        active: true,
        headers: headersJson,
        propertyId: propertyId || null,
      },
    })

    // Return subscription with the plaintext secret ONLY on creation
    // (the DB row itself stores only the encrypted form; the client must
    // save it now because it can never be retrieved again afterwards).
    return NextResponse.json(
      {
        ...subscription,
        secret: webhookSecret,
      },
      { status: 201, headers: clearCacheHeaders() },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Webhook create error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create webhook', 500, msg.substring(0, 300))
  }
}
