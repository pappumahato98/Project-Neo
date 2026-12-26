import { NextRequest, NextResponse } from 'next/server'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET: Departments List ─────────────────────────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const active = searchParams.get('active')

    const data = await getOrSet(
      propertyCacheKey(`departments:list:${active || ''}`, propertyId),
      async () => {
        const where: Prisma.DepartmentWhereInput = { propertyId }
        if (active !== null && active !== '') where.active = active === 'true'

        const departments = await db.department.findMany({
          where,
          orderBy: [{ code: 'asc' }],
          take: 200,
        })

        // Resolve head employee names for departments with headId
        const headIds = departments
          .map(d => d.headId)
          .filter((id): id is string => id !== null)
        const headEmployees = headIds.length > 0
          ? await db.employee.findMany({
              where: { id: { in: headIds } },
              select: { id: true, firstName: true, lastName: true },
            })
          : []
        const headMap = new Map(headEmployees.map(e => [e.id, `${e.firstName} ${e.lastName}`]))

        // Resolve parent department names
        const parentIds = departments
          .map(d => d.parentId)
          .filter((id): id is string => id !== null)
        const parentDepts = parentIds.length > 0
          ? await db.department.findMany({
              where: { id: { in: parentIds } },
              select: { id: true, name: true },
            })
          : []
        const parentMap = new Map(parentDepts.map(d => [d.id, d.name]))

        const activeCount = departments.filter(d => d.active).length
        const totalBudget = departments.reduce((s, d) => s + d.budget, 0)

        return {
          departments: departments.map(d => ({
            ...d,
            headName: d.headId ? headMap.get(d.headId) ?? null : null,
            parentName: d.parentId ? parentMap.get(d.parentId) ?? null : null,
          })),
          stats: {
            total: departments.length,
            active: activeCount,
            totalBudget: Math.round(totalBudget * 100) / 100,
          },
        }
      },
      120,
    )

    return cachedJson(data, request, { tier: 'long' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Departments API GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch departments', 500, msg.substring(0, 300))
  }
}

// ─── POST: Create Department ──────────────────────────────────────────
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const { name, code, headId, parentId, budget, active } = body
    const propertyId = await resolvePropertyId(request)

    if (!name || !code) {
      return cachedError('Missing required fields: name, code', 400)
    }

    // Check for duplicate name (name is unique per property)
    const existingName = await db.department.findFirst({ where: { name, propertyId } })
    if (existingName) {
      return cachedError('Department name already exists', 400)
    }

    // Check for duplicate code (code is unique per property)
    const existingCode = await db.department.findFirst({ where: { code, propertyId } })
    if (existingCode) {
      return cachedError('Department code already exists', 400)
    }

    const record = await db.department.create({
      data: {
        name,
        code,
        headId: headId || null,
        parentId: parentId || null,
        budget: parseFloat(budget) || 0,
        active: active !== undefined ? active : true,
        propertyId,
      },
    })

    afterMutation('hr')
    broadcastEvent('department:created', record)
    return NextResponse.json(record, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Departments API POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create department', 500, msg.substring(0, 300))
  }
}

// ─── PATCH: Update Department ─────────────────────────────────────────
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const { id, ...fields } = body

    if (!id) return cachedError('ID is required', 400)

    const existing = await db.department.findUnique({ where: { id } })
    if (!existing) return cachedError('Department not found', 404)

    const data: Prisma.DepartmentUpdateInput = {}

    if (fields.name !== undefined) {
      const dupe = await db.department.findFirst({ where: { name: fields.name, id: { not: id } } })
      if (dupe) return cachedError('Department name already exists', 400)
      data.name = fields.name
    }
    if (fields.code !== undefined) {
      const dupe = await db.department.findFirst({ where: { code: fields.code, id: { not: id } } })
      if (dupe) return cachedError('Department code already exists', 400)
      data.code = fields.code
    }
    if (fields.headId !== undefined) data.headId = fields.headId || null
    if (fields.parentId !== undefined) data.parentId = fields.parentId || null
    if (fields.budget !== undefined) data.budget = parseFloat(fields.budget) || 0
    if (fields.active !== undefined) data.active = fields.active

    const record = await db.department.update({ where: { id }, data })

    afterMutation('hr')
    broadcastEvent('department:updated', record)
    return NextResponse.json(record, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Departments API PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update department', 500, msg.substring(0, 300))
  }
}

// ─── DELETE: Delete Department ────────────────────────────────────────
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return cachedError('ID is required', 400)

    const existing = await db.department.findUnique({ where: { id } })
    if (!existing) return cachedError('Department not found', 404)

    await db.department.delete({ where: { id } })
    afterMutation('hr')
    broadcastEvent('department:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Departments API DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete department', 500, msg.substring(0, 300))
  }
}
