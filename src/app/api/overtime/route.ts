import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, requireDb, resolvePropertyId } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'

/** Calculate OT hours from HH:mm start/end strings */
function calculateOtHours(startTime: string, endTime: string): number {
  const [sh, sm] = startTime.split(':').map(Number)
  const [eh, em] = endTime.split(':').map(Number)
  const startMin = sh * 60 + sm
  let endMin = eh * 60 + em
  // Handle overnight OT (e.g. 22:00 → 02:00)
  if (endMin <= startMin) endMin += 24 * 60
  return (endMin - startMin) / 60
}

/** Map otType to multiplier */
function getOtMultiplier(otType: string): number {
  switch (otType) {
    case 'double': return 2.0
    case 'holiday': return 2.5
    default: return 1.5 // 'regular'
  }
}

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const month = searchParams.get('month')       // YYYY-MM
    const department = searchParams.get('department')
    const status = searchParams.get('status')

    const cacheKey = propertyCacheKey(`overtime:list:${month || ''}:${department || ''}:${status || ''}`, propertyId)
    const data = await getOrSet(cacheKey, async () => {
      const where: Prisma.OvertimeEntryWhereInput = { propertyId }

      if (month) where.date = { startsWith: month }
      if (status) where.status = status

      const entries = await db.overtimeEntry.findMany({
        where,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        take: 200,
      })

      // Enrich with employee data (no FK relation in schema — manual lookup)
      const employeeIds = [...new Set(entries.map((e) => e.employeeId))]
      const employees = await db.employee.findMany({
        where: { id: { in: employeeIds }, propertyId },
        select: { id: true, firstName: true, lastName: true, department: true, salary: true },
      })
      const employeeMap = new Map(employees.map((e) => [e.id, e]))

      // Filter by department if specified
      const filtered = department
        ? entries.filter((e) => employeeMap.get(e.employeeId)?.department === department)
        : entries

      const enriched = filtered.map((entry) => ({
        ...entry,
        employee: employeeMap.get(entry.employeeId) || null,
      }))

      // Summary
      const totalOtHours = enriched.reduce((s, e) => s + e.overtimeHours, 0)
      const pendingCount = enriched.filter((e) => e.status === 'pending').length
      const approvedOtCost = enriched
        .filter((e) => e.status === 'approved')
        .reduce((s, e) => s + e.otAmount, 0)

      // Budget utilization — total OT cost vs total salary budget
      const totalSalaryBudget = employees.reduce((s, e) => s + (e.salary || 0), 0)
      const budgetUtilization = totalSalaryBudget > 0
        ? (approvedOtCost / totalSalaryBudget) * 100
        : 0

      return {
        entries: enriched,
        summary: {
          totalOtHours: Math.round(totalOtHours * 100) / 100,
          pendingCount,
          approvedOtCost: Math.round(approvedOtCost * 100) / 100,
          budgetUtilization: Math.round(budgetUtilization * 100) / 100,
        },
      }
    }, 120000)

    return cachedJson(data, request, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Overtime API GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    if (msg.includes('does not exist') || msg.includes('relation') || msg.includes('column')) {
      return cachedError('Database schema is out of date. A column or table is missing.', 503, msg.substring(0, 300))
    }
    return cachedError('Failed to fetch overtime entries', 500, msg.substring(0, 300))
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager', 'supervisor'])
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr
  try {
    const body = await request.json()
    const { employeeId, date, startTime, endTime, otType, reason } = body
    const propertyId = await resolvePropertyId(request)

    if (!employeeId || !date || !startTime || !endTime || !otType) {
      return cachedError('Missing required fields: employeeId, date, startTime, endTime, otType', 400)
    }

    // Validate otType
    if (!['regular', 'double', 'holiday'].includes(otType)) {
      return cachedError('Invalid otType. Must be regular, double, or holiday', 400)
    }

    // Calculate OT hours
    const overtimeHours = calculateOtHours(startTime, endTime)
    if (overtimeHours <= 0 || overtimeHours > 24) {
      return cachedError('Invalid time range: overtime hours must be between 0 and 24', 400)
    }

    const otMultiplier = getOtMultiplier(otType)

    // Get hourly rate from employee's salary structure or base salary
    const salaryStructure = await db.salaryStructure.findUnique({
      where: { employeeId },
      select: { baseSalary: true },
    })
    const employee = await db.employee.findUnique({
      where: { id: employeeId },
      select: { salary: true },
    })

    const baseSalary = salaryStructure?.baseSalary || employee?.salary || 0
    const hourlyRate = baseSalary > 0 ? baseSalary / 30 / 8 : 0  // daily = salary/30, hourly = daily/8
    const otAmount = hourlyRate * overtimeHours * otMultiplier

    const entry = await withRetry(() =>
      db.overtimeEntry.create({
        data: {
          employeeId,
          date,
          startTime,
          endTime,
          regularHours: 0,
          overtimeHours: Math.round(overtimeHours * 100) / 100,
          otType,
          otMultiplier,
          hourlyRate: Math.round(hourlyRate * 100) / 100,
          otAmount: Math.round(otAmount * 100) / 100,
          reason: reason || null,
          status: 'pending',
          propertyId,
        },
      }),
    )

    afterMutation('hr')
    broadcastEvent('overtime:created', entry)
    return NextResponse.json({ entry }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Overtime API POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create overtime entry', 500, msg.substring(0, 300))
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr
  try {
    const body = await request.json()
    const { id, status, approvedBy } = body

    if (!id || !status) {
      return cachedError('Missing required fields: id, status', 400)
    }

    if (!['approved', 'rejected'].includes(status)) {
      return cachedError('Invalid status. Must be approved or rejected', 400)
    }

    const entry = await withRetry(() =>
      db.overtimeEntry.update({
        where: { id },
        data: {
          status,
          approvedBy: approvedBy || null,
          approvedAt: new Date(),
        },
      }),
    )

    afterMutation('hr')
    broadcastEvent('overtime:updated', entry)
    return NextResponse.json({ entry }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Overtime API PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update overtime entry', 500, msg.substring(0, 300))
  }
}
