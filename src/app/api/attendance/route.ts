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
    const dateStr = searchParams.get('date')

    const where: Prisma.AttendanceWhereInput = { propertyId }

    if (department) where.department = department
    if (status) where.status = status
    if (dateStr) {
      const d = new Date(dateStr)
      where.date = { gte: new Date(d.getFullYear(), d.getMonth(), d.getDate()), lt: new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1) }
    }

    const attendance = await db.attendance.findMany({ where, orderBy: { employeeName: 'asc' }, take: 200 })
    const departments = [...new Set(attendance.map((a) => a.department))]
    const present = attendance.filter((a) => a.status === 'present').length
    const absent = attendance.filter((a) => a.status === 'absent').length
    const onLeave = attendance.filter((a) => a.status === 'on_leave').length
    const late = attendance.filter((a) => a.late).length

    const departmentSummary = departments.map((dept) => {
      const deptEmployees = attendance.filter((a) => a.department === dept)
      return {
        department: dept,
        total: deptEmployees.length,
        present: deptEmployees.filter((e) => e.status === 'present').length,
        absent: deptEmployees.filter((e) => e.status === 'absent').length,
        onLeave: deptEmployees.filter((e) => e.status === 'on_leave').length,
        late: deptEmployees.filter((e) => e.late).length,
      }
    })

    // Also fetch active employees for clock-in dropdown
    const activeEmployees = await db.employee.findMany({
      where: { propertyId, status: 'active' },
      select: { id: true, firstName: true, lastName: true, department: true, position: true },
      orderBy: [{ department: 'asc' }, { lastName: 'asc' }],
    })

    return cachedJson({
      date: new Date().toISOString().split('T')[0],
      attendance,
      summary: { present, absent, onLeave, late, total: attendance.length },
      departmentSummary,
      employees: activeEmployees,
    }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Attendance API error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch attendance', 500, msg.substring(0, 300))
  }
}

/** Clock In: Create a new attendance record with checkInTime */
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const { action } = body
    const propertyId = await resolvePropertyId(request)

    // SECURITY FIX (M-4): buddy-punching prevention. Previously ANY staff
    // token could clock in/out as ANY employeeId from the request body.
    // Non-privileged users may now only record attendance for the Employee
    // record linked to their own email; supervisor+ can record on behalf
    // of others (legitimate managerial practice).
    const requestedEmployeeId = body.employeeId != null ? String(body.employeeId) : ''
    if (requestedEmployeeId) {
      const isPrivileged = ['supervisor', 'manager', 'gm', 'admin'].includes(auth.user.role)
      if (!isPrivileged) {
        const own = await db.employee.findFirst({
          where: { email: auth.user.email },
          select: { id: true },
        })
        if (!own || own.id !== requestedEmployeeId) {
          return cachedError('You can only record attendance for yourself.', 403)
        }
      }
    }

    // Clock-in action
    if (action === 'clock-in') {
      const { employeeId, employeeName, department, position, date } = body
      if (!employeeId || !employeeName) {
        return cachedError('employeeId and employeeName are required for clock-in', 400)
      }

      const today = date ? new Date(date) : new Date()
      const dayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate())
      const dayEnd = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)

      // Check if already clocked in today
      const existing = await db.attendance.findFirst({
        where: {
          employeeId,
          date: { gte: dayStart, lt: dayEnd },
        },
      })

      if (existing) {
        return cachedError('Employee is already clocked in for today', 400)
      }

      const now = new Date()
      const checkInTime = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })

      // Check if late (after 9:00 AM)
      const isLate = now.getHours() >= 9 && now.getMinutes() > 0

      const record = await db.attendance.create({
        data: {
          employeeId,
          employeeName,
          department: department || '',
          position: position || '',
          checkIn: checkInTime,
          checkOut: null,
          status: 'present',
          late: isLate,
          date: today,
          propertyId,
        },
      })

      afterMutation('attendance')
      broadcastEvent('attendance:clock-in', record)
      return NextResponse.json(record, { status: 201, headers: clearCacheHeaders() })
    }

    // Default: generic create (backward compatible)
    const { employeeId, employeeName, department, position, checkIn, checkOut, status, late, notes, date } = body

    const record = await db.attendance.create({
      data: {
        employeeId: employeeId || '',
        employeeName,
        department: department || '',
        position: position || '',
        checkIn: checkIn || null,
        checkOut: checkOut || null,
        status: status || 'present',
        late: late || false,
        notes: notes || null,
        date: date ? new Date(date) : new Date(),
        propertyId,
      },
    })

    afterMutation('attendance')
    broadcastEvent('attendance:created', record)
    return NextResponse.json(record, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Attendance POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create attendance record', 500, msg.substring(0, 300))
  }
}

/** Clock Out: Update existing attendance record with checkOutTime */
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const { action } = body

    // Clock-out action
    if (action === 'clock-out') {
      const { employeeId, date } = body
      if (!employeeId) {
        return cachedError('employeeId is required for clock-out', 400)
      }

      const today = date ? new Date(date) : new Date()
      const dayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate())
      const dayEnd = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)

      // Find today's attendance record for this employee
      const existing = await db.attendance.findFirst({
        where: {
          employeeId,
          date: { gte: dayStart, lt: dayEnd },
        },
      })

      if (!existing) {
        return cachedError('No clock-in record found for today', 400)
      }

      if (existing.checkOut) {
        return cachedError('Employee has already clocked out', 400)
      }

      const now = new Date()
      const checkOutTime = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })

      const record = await db.attendance.update({
        where: { id: existing.id },
        data: { checkOut: checkOutTime },
      })

      afterMutation('attendance')
      broadcastEvent('attendance:clock-out', record)
      return NextResponse.json(record, { headers: clearCacheHeaders() })
    }

    // Default: generic update (backward compatible)
    const { id, ...data } = body

    if (!id) {
      return cachedError('ID is required', 400)
    }

    const record = await db.attendance.update({
      where: { id },
      data: {
        checkIn: data.checkIn ?? undefined,
        checkOut: data.checkOut ?? undefined,
        status: data.status ?? undefined,
        late: data.late ?? undefined,
        notes: data.notes ?? undefined,
      },
    })

    afterMutation('attendance')
    broadcastEvent('attendance:updated', record)
    return NextResponse.json(record, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Attendance PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update attendance record', 500, msg.substring(0, 300))
  }
}
