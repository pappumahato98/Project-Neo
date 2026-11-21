import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/staff/shifts - Get shift assignments
export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    const { searchParams } = new URL(req.url)
    const department = searchParams.get('department')
    const date = searchParams.get('date')
    const shiftType = searchParams.get('shiftType')

    const where: Record<string, unknown> = { propertyId }
    if (date) where.date = date
    if (shiftType) where.shiftType = shiftType

    const shifts = await db.shiftAssignment.findMany({
      where,
      orderBy: { date: 'asc' },
    })

    // Filter by department if needed (requires join with employee)
    let result = shifts
    if (department) {
      const deptEmployees = await db.employee.findMany({
        where: { propertyId, department },
        select: { id: true },
      })
      const deptIds = new Set(deptEmployees.map((e) => e.id))
      result = shifts.filter((s) => deptIds.has(s.employeeId))
    }

    return NextResponse.json({ shifts: result })
  } catch (error) {
    console.error('[staff/shifts] GET Error:', error)
    return NextResponse.json({ error: 'Failed to fetch shifts' }, { status: 500 })
  }
}

// POST /api/staff/shifts - Create shift assignment
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    const body = await req.json()
    const { employeeId, date, shiftType, startTime, endTime } = body

    if (!employeeId || !date || !shiftType) {
      return NextResponse.json(
        { error: 'Missing required fields: employeeId, date, shiftType' },
        { status: 400 }
      )
    }

    // Check for conflicts (same employee, same date)
    const existing = await db.shiftAssignment.findFirst({
      where: { propertyId, employeeId, date },
    })

    if (existing) {
      return NextResponse.json(
        { error: 'Employee already has a shift assigned for this date', conflict: existing },
        { status: 409 }
      )
    }

    const shift = await db.shiftAssignment.create({
      data: {
        propertyId,
        employeeId,
        date,
        shiftType,
      },
    })

    return NextResponse.json({ shift }, { status: 201 })
  } catch (error) {
    console.error('[staff/shifts] POST Error:', error)
    return NextResponse.json({ error: 'Failed to create shift' }, { status: 500 })
  }
}

// PUT /api/staff/shifts - Update shift assignment
export const PUT = withModuleResilience(PUTHandler)

async function PUTHandler(req: NextRequest) {
  // SECURITY FIX (H-5): this handler previously had NO auth call (GET/POST/
  // DELETE all did) — any caller with a garbage Bearer header could rewrite
  // any employee's roster, cross-property included.
  const auth = await requireAuth(req, ['admin', 'gm', 'manager', 'supervisor'])
  if (auth instanceof NextResponse) return auth

  try {
    const propertyId = await resolvePropertyId(req)
    const body = await req.json()
    const { id, shiftType, startTime, endTime, status, employeeId } = body

    if (!id) {
      return NextResponse.json({ error: 'Missing shift ID' }, { status: 400 })
    }

    // Verify shift belongs to property
    const existing = await db.shiftAssignment.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return NextResponse.json({ error: 'Shift not found' }, { status: 404 })
    }

    const updateData: Record<string, unknown> = {}
    if (shiftType) updateData.shiftType = shiftType
    if (startTime) updateData.startTime = startTime
    if (endTime) updateData.endTime = endTime
    if (status) updateData.status = status
    if (employeeId) updateData.employeeId = employeeId

    const shift = await db.shiftAssignment.update({
      where: { id },
      data: updateData,
    })

    return NextResponse.json({ shift })
  } catch (error) {
    console.error('[staff/shifts] PUT Error:', error)
    return NextResponse.json({ error: 'Failed to update shift' }, { status: 500 })
  }
}

// DELETE /api/staff/shifts - Remove shift assignment
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    const { searchParams } = new URL(req.url)
    const id = searchParams.get('id')

    if (!id) {
      return NextResponse.json({ error: 'Missing shift ID' }, { status: 400 })
    }

    const existing = await db.shiftAssignment.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return NextResponse.json({ error: 'Shift not found' }, { status: 404 })
    }
    await db.shiftAssignment.delete({ where: { id } })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[staff/shifts] DELETE Error:', error)
    return NextResponse.json({ error: 'Failed to delete shift' }, { status: 500 })
  }
}
