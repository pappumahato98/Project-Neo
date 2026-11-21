import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

type RouteContext = { params: Promise<{ id: string }> }

// ─── GET: List delivery history for a webhook (paginated) ────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const { id } = await context.params
    const { searchParams } = new URL(request.url)

    // Check subscription exists
    const subscription = await db.webhookSubscription.findUnique({
      where: { id },
      select: { id: true },
    })
    if (!subscription) {
      return cachedError('Webhook not found', 404)
    }

    // Pagination
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10))
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '25', 10)))
    const skip = (page - 1) * limit

    // Optional filters
    const event = searchParams.get('event')
    const success = searchParams.get('success')

    const where: Record<string, unknown> = { subscriptionId: id }
    if (event) where.event = event
    if (success === 'true') where.success = true
    else if (success === 'false') where.success = false

    const [deliveries, total] = await Promise.all([
      db.webhookDelivery.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        select: {
          id: true,
          event: true,
          statusCode: true,
          duration: true,
          success: true,
          error: true,
          createdAt: true,
          // Don't select full payload/response by default (can be large)
        },
      }),
      db.webhookDelivery.count({ where }),
    ])

    return cachedJson(
      {
        deliveries,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      },
      request,
      { tier: 'short' },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Webhook deliveries error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to list deliveries', 500, msg.substring(0, 300))
  }
}
