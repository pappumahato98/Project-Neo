import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

/** GET: Return shift assignments for a given date range (week) */
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const startDateStr = searchParams.get('startDate')
    const endDateStr = searchParams.get('endDate')
    const department = searchParams.get('department')

    if (!startDateStr || !endDateStr) {
      return cachedError('startDate and endDate query params are required', 400)
    }

    const startDate = new Date(startDateStr)
    const endDate = new Date(endDateStr)

    // Ensure dates are set to start of day
    const dayStart = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate())
    const dayEnd = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate() + 1)

    const where: Record<string, unknown> = {
      propertyId,
      date: { gte: dayStart, lt: dayEnd },
    }

    if (department) {
      // Filter by employee department
      where.employee = { department }
    }

    const assignments = await db.shiftAssignment.findMany({
      where,
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, department: true, position: true },
        },
      },
      orderBy: [{ date: 'asc' }, { employee: { lastName: 'asc' } }],
    })

    return cachedJson({ assignments }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Schedules GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch shift assignments', 500, msg.substring(0, 300))
  }
}

/** POST: Create or update shift assignment for an employee on a day (upsert) */
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const body = await request.json()
    const { assignments } = body

    // Batch upsert: accept an array of { employeeId, date, shiftType }
    if (Array.isArray(assignments)) {
      const results = []
      for (const assignment of assignments) {
        const { employeeId, date, shiftType } = assignment
        if (!employeeId || !date || !shiftType) continue

        const dateObj = new Date(date)
        const dayStart = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate())

        // Use findFirst + update/create instead of upsert to avoid
        // PostgreSQL ON CONFLICT errors with compound unique constraints.
        const existing = await db.shiftAssignment.findFirst({
          where: { employeeId, date: dayStart },
        })
        const record = existing
          ? await db.shiftAssignment.update({ where: { id: existing.id }, data: { shiftType } })
          : await db.shiftAssignment.create({ data: { propertyId, employeeId, date: dayStart, shiftType } })
        results.push(record)
      }

      afterMutation('schedules')
      broadcastEvent('schedules:updated', results)
      return NextResponse.json({ assignments: results }, { status: 201, headers: clearCacheHeaders() })
    }

    // Single assignment upsert
    const { employeeId, date, shiftType } = body
    if (!employeeId || !date || !shiftType) {
      return cachedError('employeeId, date, and shiftType are required', 400)
    }

    const dateObj = new Date(date)
    const dayStart = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate())

    // Use findFirst + update/create instead of upsert to avoid
    // PostgreSQL ON CONFLICT errors with compound unique constraints.
    const existing = await db.shiftAssignment.findFirst({
      where: { employeeId, date: dayStart },
    })
    const record = existing
      ? await db.shiftAssignment.update({ where: { id: existing.id }, data: { shiftType } })
      : await db.shiftAssignment.create({ data: { propertyId, employeeId, date: dayStart, shiftType } })

    afterMutation('schedules')
    broadcastEvent('schedules:updated', record)
    return NextResponse.json(record, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Schedules POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to save shift assignment', 500, msg.substring(0, 300))
  }
}

/** DELETE: Remove a shift assignment by ID or by employeeId+date */
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    const employeeId = searchParams.get('employeeId')
    const dateStr = searchParams.get('date')

    if (id) {
      const record = await db.shiftAssignment.delete({ where: { id } })
      afterMutation('schedules')
      broadcastEvent('schedules:deleted', record)
      return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
    }

    if (employeeId && dateStr) {
      const dateObj = new Date(dateStr)
      const dayStart = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate())

      const record = await db.shiftAssignment.delete({
        where: { employeeId_date: { employeeId, date: dayStart } },
      })
      afterMutation('schedules')
      broadcastEvent('schedules:deleted', record)
      return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
    }

    return cachedError('Provide either id or employeeId+date', 400)
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Schedules DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete shift assignment', 500, msg.substring(0, 300))
  }
}
