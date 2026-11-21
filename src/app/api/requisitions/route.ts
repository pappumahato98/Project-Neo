import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const department = searchParams.get('department')
    const status = searchParams.get('status')

    const where: Prisma.RequisitionWhereInput = { propertyId }

    if (department) where.department = department
    if (status) where.status = status

    const requisitions = await db.requisition.findMany({ where, orderBy: { requestDate: 'desc' }, take: 200 })

    // Parse JSON string fields so the client receives proper arrays, not raw JSON strings
    const parsedRequisitions = requisitions.map((r) => ({
      ...r,
      items: typeof r.items === 'string' ? (JSON.parse(r.items || '[]') as unknown[]) : (r.items || []),
    }))

    const total = parsedRequisitions.length
    const pending = parsedRequisitions.filter((r) => r.status === 'pending').length
    const approved = parsedRequisitions.filter((r) => r.status === 'approved').length
    const received = parsedRequisitions.filter((r) => r.status === 'received').length

    return cachedJson({ requisitions: parsedRequisitions, total, summary: { pending, approved, received } }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Requisitions API error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch requisitions', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)
    const requisition = await db.requisition.create({
      data: {
        propertyId,
        department: body.department || '',
        requestor: body.requestor || '',
        items: typeof body.items === 'string' ? body.items : JSON.stringify(body.items || []),
        status: body.status || 'pending',
        priority: body.priority || 'normal',
        totalItems: body.totalItems || 0,
        notes: body.notes || null,
        approvedBy: body.approvedBy || null,
        approvedAt: body.approvedAt ? new Date(body.approvedAt) : null,
      },
    })

    broadcastEvent('requisition:created', requisition)
    return NextResponse.json(requisition, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Requisitions POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create requisition', 500, msg.substring(0, 300))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const { id, ...data } = body

    if (!id) {
      return cachedError('ID is required', 400)
    }

    const requisition = await db.requisition.update({
      where: { id },
      data: {
        status: data.status ?? undefined,
        priority: data.priority ?? undefined,
        items: typeof data.items === 'string' ? data.items : data.items ? JSON.stringify(data.items) : undefined,
        notes: data.notes ?? undefined,
        approvedBy: data.approvedBy ?? undefined,
        approvedAt: data.approvedAt ? new Date(data.approvedAt) : undefined,
      },
    })

    broadcastEvent('requisition:updated', requisition)
    return NextResponse.json(requisition, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Requisitions PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update requisition', 500, msg.substring(0, 300))
  }
}
