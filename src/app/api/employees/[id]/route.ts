import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const employee = await db.employee.findUnique({
      where: { id },
      // propertyId filter applied after fetch for findUnique by id
      include: {
        property: { select: { id: true, name: true, code: true } },
      },
    })

    if (!employee || employee.propertyId !== propertyId) {
      return cachedError('Employee not found', 404)
    }

    return cachedJson({ employee }, request, { tier: 'medium' })
  } catch (error) {
    console.error('Employee GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch employee', 500, msg.substring(0, 300))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const body = await request.json()

    // Verify employee belongs to this property
    const existing = await db.employee.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Employee not found', 404)
    }

    const data: Record<string, unknown> = {}
    if (body.firstName) data.firstName = body.firstName
    if (body.lastName) data.lastName = body.lastName
    if (body.email !== undefined) data.email = body.email
    if (body.phone !== undefined) data.phone = body.phone
    if (body.department) data.department = body.department
    if (body.position) data.position = body.position
    if (body.role) data.role = body.role
    if (body.hireDate) data.hireDate = new Date(body.hireDate)
    if (body.salary !== undefined) data.salary = body.salary
    if (body.status) data.status = body.status
    if (body.avatarUrl !== undefined) data.avatarUrl = body.avatarUrl

    const employee = await withRetry(() =>
      db.employee.update({
        where: { id },
        data,
        include: {
          property: { select: { id: true, name: true, code: true } },
        },
      }),
    )

    afterMutation('employees')
    broadcastEvent('employee:updated', employee)
    return NextResponse.json({ employee }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Employee PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update employee', 500, msg.substring(0, 300))
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    // Verify employee belongs to this property
    const existing = await db.employee.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Employee not found', 404)
    }
    await withRetry(() => db.employee.delete({ where: { id } }))
    afterMutation('employees')
    broadcastEvent('employee:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Employee DELETE error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete employee', 500, msg.substring(0, 300))
  }
}
