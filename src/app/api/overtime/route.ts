import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, requireDb, resolvePropertyId } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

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

/** Normalize otType: accept 'Regular'/'REGULAR'/'regular' → 'regular' */
function normalizeOtType(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const t = raw.toLowerCase()
  return ['regular', 'double', 'holiday'].includes(t) ? t : null
}

/** Normalize status: accept 'Approved'/'APPROVED'/'approved' → 'approved' */
function normalizeStatus(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.toLowerCase()
  return ['approved', 'rejected'].includes(s) ? s : null
}

/** DB stores lowercase; UI expects Capitalized display values */
const OT_TYPE_DISPLAY: Record<string, string> = {
  regular: 'Regular', double: 'Double', holiday: 'Holiday',
}
const STATUS_DISPLAY: Record<string, string> = {
  pending: 'Pending', approved: 'Approved', rejected: 'Rejected',
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const month = searchParams.get('month')       // YYYY-MM
    const department = searchParams.get('department')
    const status = searchParams.get('status')?.toLowerCase() || null // accept any casing

    const cacheKey = propertyCacheKey(`overtime:list:${month || ''}:${department || ''}:${status || ''}`, propertyId)
    const data = await getOrSet(cacheKey, async () => {
      const where: Prisma.OvertimeEntryWhereInput = { propertyId }

      if (month) where.date = { startsWith: month }
      if (status) where.status = status

      const entries = await db.overtimeEntry.findMany({
        where,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        take: 500,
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

      // Map to the view contract: Capitalized enums + joined employee fields
      const enriched = filtered.map((entry) => {
        const emp = employeeMap.get(entry.employeeId)
        return {
          ...entry,
          otType: OT_TYPE_DISPLAY[entry.otType] ?? entry.otType,
          status: STATUS_DISPLAY[entry.status] ?? entry.status,
          employeeName: emp ? `${emp.firstName} ${emp.lastName}` : 'Unknown',
          department: emp?.department || 'Unassigned',
          otHours: entry.overtimeHours,
          otRate: entry.hourlyRate,
          baseSalary: emp?.salary || 0,
        }
      })

      // Summary
      const totalOtHours = enriched.reduce((s, e) => s + e.otHours, 0)
      const pendingCount = enriched.filter((e) => e.status === 'Pending').length
      const approvedOtCost = enriched
        .filter((e) => e.status === 'Approved')
        .reduce((s, e) => s + e.otAmount, 0)
      const totalOtCost = enriched.reduce((s, e) => s + e.otAmount, 0)

      // OT budget = monthly salary base of all employees (OT policy: OT should
      // stay a small fraction of base payroll). Used for the utilization KPI.
      const otBudget = employees.reduce((s, e) => s + (e.salary || 0), 0)
      const budgetUtilization = otBudget > 0 ? (totalOtCost / otBudget) * 100 : 0

      // Department totals (view contract)
      const deptMap = new Map<string, { totalOtHours: number; totalOtCost: number; entryCount: number }>()
      for (const e of enriched) {
        const cur = deptMap.get(e.department) ?? { totalOtHours: 0, totalOtCost: 0, entryCount: 0 }
        cur.totalOtHours += e.otHours
        cur.totalOtCost += e.otAmount
        cur.entryCount += 1
        deptMap.set(e.department, cur)
      }
      const departmentTotals = [...deptMap.entries()]
        .map(([dept, t]) => ({
          department: dept,
          totalOtHours: Math.round(t.totalOtHours * 100) / 100,
          totalOtCost: Math.round(t.totalOtCost * 100) / 100,
          entryCount: t.entryCount,
        }))
        .sort((a, b) => b.totalOtCost - a.totalOtCost)

      return {
        entries: enriched,
        departmentTotals,
        summary: {
          totalOtHours: Math.round(totalOtHours * 100) / 100,
          pendingCount,
          approvedOtCost: Math.round(approvedOtCost * 100) / 100,
          budgetUtilization: Math.round(budgetUtilization * 100) / 100,
          otBudget: Math.round(otBudget * 100) / 100,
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

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager', 'supervisor'])
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr
  try {
    const body = await request.json()
    const { employeeId, date, startTime, endTime, reason } = body
    const otType = normalizeOtType(body.otType)
    const propertyId = await resolvePropertyId(request)

    if (!employeeId || !date || !startTime || !endTime || !otType) {
      return cachedError('Missing required fields: employeeId, date, startTime, endTime, otType', 400)
    }

    // Calculate OT hours
    const overtimeHours = calculateOtHours(startTime, endTime)
    if (overtimeHours <= 0 || overtimeHours > 24) {
      return cachedError('Invalid time range: overtime hours must be between 0 and 24', 400)
    }

    const otMultiplier = getOtMultiplier(otType)

    // Employee must belong to this property (tenant scoping)
    const employee = await db.employee.findFirst({
      where: { id: employeeId, propertyId },
      select: { id: true, salary: true },
    })
    if (!employee) {
      return cachedError('Employee not found for this property', 404)
    }

    // Hourly rate from the employee's salary structure, falling back to base salary.
    // NOTE: SalaryStructure has a compound unique [employeeId, propertyId] —
    // findUnique({ where: { employeeId } }) is invalid and throws at runtime.
    const salaryStructure = await db.salaryStructure.findFirst({
      where: { employeeId, propertyId },
      select: { baseSalary: true },
    })

    const baseSalary = salaryStructure?.baseSalary || employee.salary || 0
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

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr
  try {
    const body = await request.json()
    const { id } = body
    const status = normalizeStatus(body.status)
    const propertyId = await resolvePropertyId(request)

    if (!id || !status) {
      return cachedError('Missing or invalid fields: id, status (approved|rejected)', 400)
    }

    // Tenant scoping + existence check before update
    const existing = await db.overtimeEntry.findFirst({
      where: { id, propertyId },
      select: { id: true, status: true },
    })
    if (!existing) {
      return cachedError('Overtime entry not found for this property', 404)
    }
    if (existing.status !== 'pending') {
      return cachedError(`Entry already ${existing.status} — only pending entries can be actioned`, 409)
    }

    // Approver identity comes from the authenticated session, not the client
    const approver = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email

    const entry = await withRetry(() =>
      db.overtimeEntry.update({
        where: { id },
        data: {
          status,
          approvedBy: approver,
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
