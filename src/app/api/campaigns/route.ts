import { NextRequest, NextResponse } from 'next/server'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET: Campaigns List ─────────────────────────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const status = searchParams.get('status')
    const type = searchParams.get('type')

    const data = await getOrSet(
      propertyCacheKey(`campaigns:list:${status || ''}:${type || ''}`, propertyId),
      async () => {
        const where: Prisma.CampaignWhereInput = { propertyId }
        if (status) where.status = status
        if (type) where.type = type

        const campaigns = await db.campaign.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }],
          take: 200,
        })

        const totalSent = campaigns.reduce((s, c) => s + c.sentCount, 0)
        const totalOpen = campaigns.reduce((s, c) => s + c.openCount, 0)
        const totalClick = campaigns.reduce((s, c) => s + c.clickCount, 0)
        const totalConversion = campaigns.reduce((s, c) => s + c.conversionCount, 0)
        const totalBudget = campaigns.reduce((s, c) => s + c.budget, 0)
        const totalCost = campaigns.reduce((s, c) => s + c.cost, 0)
        const activeCount = campaigns.filter(c => c.status === 'active').length

        return {
          campaigns: campaigns.map(c => {
            const openRate = c.sentCount > 0
              ? Math.round((c.openCount / c.sentCount) * 100 * 100) / 100
              : 0
            const clickRate = c.sentCount > 0
              ? Math.round((c.clickCount / c.sentCount) * 100 * 100) / 100
              : 0
            const conversionRate = c.sentCount > 0
              ? Math.round((c.conversionCount / c.sentCount) * 100 * 100) / 100
              : 0
            const budgetUtilization = c.budget > 0
              ? Math.round((c.cost / c.budget) * 100 * 100) / 100
              : 0
            return { ...c, openRate, clickRate, conversionRate, budgetUtilization }
          }),
          stats: {
            totalCampaigns: campaigns.length,
            activeCount,
            totalSent,
            totalOpen,
            totalClick,
            totalConversion,
            totalBudget: Math.round(totalBudget * 100) / 100,
            totalCost: Math.round(totalCost * 100) / 100,
          },
        }
      },
      120,
    )

    return cachedJson(data, request, { tier: 'long' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Campaigns API GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch campaigns', 500, msg.substring(0, 300))
  }
}

// ─── POST: Create Campaign ───────────────────────────────────────────
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)
    const {
      name, type, status, segment, subject, content,
      startDate, endDate, sentCount, openCount, clickCount,
      conversionCount, budget, cost, createdBy,
    } = body

    if (!name) {
      return cachedError('Missing required field: name', 400)
    }

    const validTypes = ['email', 'sms', 'push', 'promo']
    if (type && !validTypes.includes(type)) {
      return cachedError('Invalid type. Must be email, sms, push, or promo', 400)
    }

    const validStatuses = ['draft', 'active', 'paused', 'completed', 'cancelled']
    if (status && !validStatuses.includes(status)) {
      return cachedError('Invalid status. Must be draft, active, paused, completed, or cancelled', 400)
    }

    const record = await db.campaign.create({
      data: {
        propertyId,
        name,
        type: type || 'email',
        status: status || 'draft',
        segment: segment || null,
        subject: subject || null,
        content: content || null,
        startDate: startDate || null,
        endDate: endDate || null,
        sentCount: parseInt(sentCount) || 0,
        openCount: parseInt(openCount) || 0,
        clickCount: parseInt(clickCount) || 0,
        conversionCount: parseInt(conversionCount) || 0,
        budget: parseFloat(budget) || 0,
        cost: parseFloat(cost) || 0,
        createdBy: createdBy || null,
      },
    })

    afterMutation('campaigns')
    broadcastEvent('campaign:created', record)
    return NextResponse.json(record, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Campaigns API POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create campaign', 500, msg.substring(0, 300))
  }
}

// ─── PATCH: Update Campaign ──────────────────────────────────────────
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const { id, ...fields } = body

    if (!id) return cachedError('ID is required', 400)

    const existing = await db.campaign.findUnique({ where: { id } })
    if (!existing) return cachedError('Campaign not found', 404)

    const propertyId = await resolvePropertyId(request)
    if (existing.propertyId !== propertyId) return cachedError('Campaign not found', 404)

    const data: Prisma.CampaignUpdateInput = {}

    if (fields.name !== undefined) data.name = fields.name
    if (fields.type !== undefined) {
      const validTypes = ['email', 'sms', 'push', 'promo']
      if (!validTypes.includes(fields.type)) {
        return cachedError('Invalid type. Must be email, sms, push, or promo', 400)
      }
      data.type = fields.type
    }
    if (fields.status !== undefined) {
      const validStatuses = ['draft', 'active', 'paused', 'completed', 'cancelled']
      if (!validStatuses.includes(fields.status)) {
        return cachedError('Invalid status. Must be draft, active, paused, completed, or cancelled', 400)
      }
      data.status = fields.status
    }
    if (fields.segment !== undefined) data.segment = fields.segment || null
    if (fields.subject !== undefined) data.subject = fields.subject || null
    if (fields.content !== undefined) data.content = fields.content || null
    if (fields.startDate !== undefined) data.startDate = fields.startDate || null
    if (fields.endDate !== undefined) data.endDate = fields.endDate || null
    if (fields.sentCount !== undefined) data.sentCount = parseInt(fields.sentCount) || 0
    if (fields.openCount !== undefined) data.openCount = parseInt(fields.openCount) || 0
    if (fields.clickCount !== undefined) data.clickCount = parseInt(fields.clickCount) || 0
    if (fields.conversionCount !== undefined) data.conversionCount = parseInt(fields.conversionCount) || 0
    if (fields.budget !== undefined) data.budget = parseFloat(fields.budget) || 0
    if (fields.cost !== undefined) data.cost = parseFloat(fields.cost) || 0
    if (fields.createdBy !== undefined) data.createdBy = fields.createdBy || null

    const record = await db.campaign.update({ where: { id }, data })

    afterMutation('campaigns')
    broadcastEvent('campaign:updated', record)
    return NextResponse.json(record, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Campaigns API PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update campaign', 500, msg.substring(0, 300))
  }
}

// ─── DELETE: Delete Campaign ─────────────────────────────────────────
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return cachedError('ID is required', 400)

    const propertyId = await resolvePropertyId(request)
    const existing = await db.campaign.findUnique({ where: { id } })
    if (!existing) return cachedError('Campaign not found', 404)
    if (existing.propertyId !== propertyId) return cachedError('Campaign not found', 404)

    await db.campaign.delete({ where: { id } })
    afterMutation('campaigns')
    broadcastEvent('campaign:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Campaigns API DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete campaign', 500, msg.substring(0, 300))
  }
}
