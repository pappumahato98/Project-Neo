import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { broadcastEvent } from '@/lib/broadcast'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/salary-structures — List salary structures for the active property
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const employeeId = searchParams.get('employeeId')
    const payFrequency = searchParams.get('payFrequency')

    const where: Record<string, unknown> = { propertyId }
    if (employeeId) where.employeeId = employeeId
    if (payFrequency) where.payFrequency = payFrequency

    const items = await db.salaryStructure.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    })

    return cachedJson({ items, total: items.length }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('SalaryStructures GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch salary structures', 500, msg.substring(0, 300))
  }
}

// POST /api/salary-structures — Create a salary structure
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)
    const { employeeId, baseSalary, hra, da, transport, medical, specialAllow, payFrequency, effectiveDate, endDate } = body

    if (!employeeId || !effectiveDate) {
      return cachedError('employeeId and effectiveDate are required', 400)
    }

    const item = await db.salaryStructure.create({
      data: {
        propertyId,
        employeeId,
        baseSalary: baseSalary ?? 0,
        hra: hra ?? 0,
        da: da ?? 0,
        transport: transport ?? 0,
        medical: medical ?? 0,
        specialAllow: specialAllow ?? 0,
        payFrequency: payFrequency || 'monthly',
        effectiveDate,
        endDate: endDate || null,
      },
    })

    broadcastEvent('salaryStructure:created', item)
    return NextResponse.json(item, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('SalaryStructures POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create salary structure', 500, msg.substring(0, 300))
  }
}
