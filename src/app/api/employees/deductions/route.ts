import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/employees/deductions?employeeId=xxx
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const employeeId = searchParams.get('employeeId')

    const where = employeeId ? { propertyId, employeeId } : { propertyId }

    const deductions = await withRetry(() =>
      db.employeeDeduction.findMany({
        where,
        include: { employee: { select: { id: true, firstName: true, lastName: true } } },
        orderBy: { createdAt: 'desc' },
      }),
    )

    return cachedJson({ deductions }, request, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Deductions GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch deductions', 500, msg.substring(0, 300))
  }
}

// POST /api/employees/deductions  { employeeId, name, type, amount, frequency, isActive }
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const { employeeId, name, type, amount, frequency, isActive } = body

    if (!employeeId || !name || !type || amount === undefined) {
      return cachedError('employeeId, name, type, and amount are required', 400)
    }

    const propertyId = await resolvePropertyId(request)

    const deduction = await withRetry(() =>
      db.employeeDeduction.create({
        data: {
          employeeId,
          propertyId,
          name: String(name),
          type: String(type),
          amount: Number(amount),
          frequency: frequency ? String(frequency) : 'monthly',
          isActive: isActive !== undefined ? Boolean(isActive) : true,
        },
      }),
    )

    afterMutation('employees')
    return NextResponse.json({ deduction })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Deductions POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create deduction', 500, msg.substring(0, 300))
  }
}

// PATCH /api/employees/deductions?id=xxx  { name, type, amount, frequency, isActive }
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth
  try {
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return cachedError('id query param is required for PATCH', 400)

    const body = await request.json()
    const data: Record<string, unknown> = {}
    if (body.name !== undefined) data.name = String(body.name)
    if (body.type !== undefined) data.type = String(body.type)
    if (body.amount !== undefined) data.amount = Number(body.amount)
    if (body.frequency !== undefined) data.frequency = String(body.frequency)
    if (body.isActive !== undefined) data.isActive = Boolean(body.isActive)

    const deduction = await withRetry(() =>
      db.employeeDeduction.update({ where: { id }, data }),
    )

    afterMutation('employees')
    return NextResponse.json({ deduction })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Deductions PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update deduction', 500, msg.substring(0, 300))
  }
}

// DELETE /api/employees/deductions?id=xxx
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth
  try {
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return cachedError('id query param is required for DELETE', 400)

    await withRetry(() => db.employeeDeduction.delete({ where: { id } }))

    afterMutation('employees')
    return NextResponse.json({ success: true })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Deductions DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete deduction', 500, msg.substring(0, 300))
  }
}
