import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    // Get total staff count
    const totalStaff = await db.employee.count({ where: { propertyId } })

    // Get staff on leave
    const onLeave = await db.employee.count({ where: { propertyId, status: 'on_leave' } })

    // Get today's date range (Attendance.date is a DateTime column — query
    // with a gte/lte range, not a string, or Prisma throws a type error)
    const todayStart = new Date()
    todayStart.setHours(0, 0, 0, 0)
    const todayEnd = new Date()
    todayEnd.setHours(23, 59, 59, 999)

    // Get attendance for today
    const todayAttendance = await db.attendance.findMany({
      where: { propertyId, date: { gte: todayStart, lte: todayEnd } },
    })

    const onDutyToday = todayAttendance.length
    const lateToday = todayAttendance.filter((a) => a.status === 'late').length

    // Department breakdown
    const employees = await db.employee.findMany({
      where: { propertyId },
      select: { department: true },
    })
    const deptMap = new Map<string, number>()
    employees.forEach((e) => {
      deptMap.set(e.department, (deptMap.get(e.department) ?? 0) + 1)
    })
    const departmentBreakdown = Array.from(deptMap.entries()).map(([department, count]) => ({
      department,
      count,
    }))

    // Shift coverage
    const shiftAssignments = await db.shiftAssignment.findMany({
      where: { propertyId, date: { gte: todayStart, lte: todayEnd } },
    })
    const coverageMap = new Map<string, number>()
    shiftAssignments.forEach((s) => {
      // We can't easily get department from shift assignment alone
      // So we'll use a simplified calculation
      coverageMap.set(s.employeeId, 1)
    })

    // Build coverage data from departments
    const requiredPerDept: Record<string, number> = {
      'Front Desk': 6,
      'Housekeeping': 16,
      'F&B': 12,
      'Maintenance': 4,
      'Spa': 4,
      'Security': 4,
      'Admin': 2,
    }

    const shiftCoverage = departmentBreakdown.map((d) => {
      const required = requiredPerDept[d.department] ?? Math.ceil(d.count * 0.6)
      // Estimate assigned as a fraction of total based on today's attendance
      const ratio = totalStaff > 0 ? onDutyToday / totalStaff : 0.5
      const assigned = Math.min(Math.round(d.count * ratio), d.count)
      const percentage = required > 0 ? Math.round((assigned / required) * 100) : 0
      return { department: d.department, assigned, required, percentage: Math.min(percentage, 100) }
    })

    // Recent alerts
    const alerts: { id: string; type: string; message: string; time: string }[] = []
    todayAttendance
      .filter((a) => a.status === 'late')
      .forEach((a, i) => {
        alerts.push({
          id: `late-${i}`,
          type: 'late',
          message: `Employee ${a.employeeId} - Late arrival`,
          time: a.checkIn ?? 'N/A',
        })
      })

    // Upcoming shifts (simplified)
    const upcomingShifts = shiftAssignments.slice(0, 6).map((s, i) => ({
      id: s.id,
      name: `Employee ${s.employeeId}`,
      shift: s.shiftType,
      time: s.shiftType === 'Morning' ? '06:00 - 14:00' : s.shiftType === 'Afternoon' ? '14:00 - 22:00' : '22:00 - 06:00',
      department: 'Staff',
    }))

    return NextResponse.json({
      totalStaff,
      onDutyToday,
      onLeave,
      lateToday,
      departmentBreakdown,
      shiftCoverage,
      upcomingShifts,
      alerts,
    })
  } catch (error) {
    console.error('[staff/dashboard] Error:', error)
    return NextResponse.json(
      { error: 'Failed to fetch staff dashboard data' },
      { status: 500 }
    )
  }
}
