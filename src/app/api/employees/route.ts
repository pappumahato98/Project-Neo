import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { healAndRetry } from '@/lib/schema-heal'
import { afterMutation, getOrSet, propertyCacheKey } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const department = searchParams.get('department')
    const status = searchParams.get('status')

    const cacheKey = propertyCacheKey(`employees:list:${department || ''}:${status || ''}`, propertyId)
    const data = await getOrSet(cacheKey, async () => {
      const where: Prisma.EmployeeWhereInput = { propertyId }

      if (department) where.department = department
      if (status) where.status = status

      const [employees, deptBreakdown] = await Promise.all([
        db.employee.findMany({
          where,
          include: {
            property: { select: { id: true, name: true, code: true } },
          },
          orderBy: [{ department: 'asc' }, { lastName: 'asc' }],
        }),
        db.employee.groupBy({
          by: ['department'],
          where: { propertyId },
          _count: { department: true },
        }),
      ])

      const total = employees.length

      const deptMap: Record<string, number> = {}
      for (const item of deptBreakdown) {
        deptMap[item.department] = item._count.department
      }

      return { employees, total, departmentBreakdown: deptMap }
    }, 120000)

    return cachedJson(data, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Employees API error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch employees', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)

    const employee = await withRetry(() =>
      db.employee.create({
        data: {
          firstName: body.firstName,
          lastName: body.lastName,
          email: body.email || null,
          phone: body.phone || null,
          department: body.department || '',
          position: body.position || '',
          role: body.role || 'staff',
          propertyId,
          hireDate: body.hireDate ? new Date(body.hireDate) : null,
          salary: body.salary || null,
          status: body.status || 'active',
        },
      }),
    )

    afterMutation('employees')
    broadcastEvent('employee:created', employee)

    // ── HR & Payroll ↔ Guest/Company Profile link (user request): every
    //    employee also gets a CRM profile with category "Staff" so staff can
    //    be booked / billed / picked in the linked modules (POS customer
    //    info, front-desk, banquet organizer). Idempotent — an existing
    //    profile with the same name is reused, not duplicated. ──
    try {
      const existing = await healAndRetry(() => db.guest.findFirst({
        where: {
          propertyId,
          firstName: body.firstName,
          lastName: body.lastName,
        },
      }), ['Guest'])
      if (!existing) {
        await db.guest.create({
          data: {
            propertyId,
            firstName: body.firstName,
            lastName: body.lastName,
            category: 'Staff',
            title: body.gender === 'female' ? 'Mrs' : body.gender === 'male' ? 'Mr' : null,
            email: body.email || null,
            phone: body.phone || null,
            notes: `Staff profile — ${body.position || 'employee'} (${body.department || 'department'}), linked from HR & Payroll`,
          },
        })
        afterMutation('guests')
      }
    } catch {
      // The CRM link is best-effort — employee creation must never fail on it
    }

    return NextResponse.json({ employee }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Employees POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create employee', 500, msg.substring(0, 300))
  }
}
