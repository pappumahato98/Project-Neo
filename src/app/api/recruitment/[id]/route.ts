import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET — Fetch single job posting ───────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const posting = await db.jobPosting.findUnique({
      where: { id },
      include: { applications: true },
    })
    if (!posting) return cachedError('Job posting not found', 404)
    return cachedJson(posting, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Recruitment [id] GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch job posting', 500, msg.substring(0, 300))
  }
}

// ─── PATCH — Update job posting ────────────────────────────────
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const body = await request.json()

    // Verify posting exists and belongs to property
    const existing = await db.jobPosting.findFirst({ where: { id, propertyId } })
    if (!existing) return cachedError('Job posting not found', 404)

    const updateData: Prisma.JobPostingUpdateInput = {}
    const { status, position, department, employmentType, description, requirements, salaryMin, salaryMax, deadline } = body

    if (position !== undefined) updateData.position = position
    if (department !== undefined) updateData.department = department
    if (employmentType !== undefined) updateData.employmentType = employmentType
    if (description !== undefined) updateData.description = description || null
    if (requirements !== undefined) updateData.requirements = requirements || null
    if (salaryMin !== undefined) updateData.salaryMin = salaryMin ?? null
    if (salaryMax !== undefined) updateData.salaryMax = salaryMax ?? null
    if (deadline !== undefined) updateData.deadline = deadline ? new Date(deadline) : null

    if (status !== undefined) {
      if (!['Draft', 'Open', 'Closed', 'Filled'].includes(status)) {
        return cachedError('Invalid status. Must be Draft, Open, Closed, or Filled', 400)
      }

      if (status === 'Open') {
        ;(updateData as Record<string, unknown>).postedAt = new Date()
        updateData.status = 'Open'
      } else if (status === 'Filled') {
        updateData.status = 'Closed'
      } else {
        updateData.status = status
      }
    }

    const record = await db.jobPosting.update({
      where: { id },
      data: updateData,
    })

    afterMutation('hr')
    broadcastEvent('recruitment:updated', record)
    return NextResponse.json(record, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Recruitment [id] PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update job posting', 500, msg.substring(0, 300))
  }
}

// ─── DELETE — Delete job posting ───────────────────────────────
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params

    const existing = await db.jobPosting.findFirst({ where: { id, propertyId } })
    if (!existing) return cachedError('Job posting not found', 404)

    await db.jobPosting.delete({ where: { id } })

    afterMutation('hr')
    broadcastEvent('recruitment:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Recruitment [id] DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete job posting', 500, msg.substring(0, 300))
  }
}
