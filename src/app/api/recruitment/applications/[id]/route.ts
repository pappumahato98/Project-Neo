import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET — Fetch single job application ───────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const application = await db.jobApplication.findUnique({
      where: { id },
      include: { posting: true },
    })
    if (!application) return cachedError('Application not found', 404)
    return cachedJson(application, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Recruitment Applications [id] GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch application', 500, msg.substring(0, 300))
  }
}

// ─── PATCH — Update job application ────────────────────────────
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
    const { status, notes, applicantName, applicantEmail, applicantPhone, resumeUrl } = body

    // Verify application exists and belongs to property
    const existing = await db.jobApplication.findFirst({ where: { id, propertyId } })
    if (!existing) return cachedError('Application not found', 404)

    const updateData: Prisma.JobApplicationUpdateInput = {}

    if (applicantName !== undefined) updateData.applicantName = applicantName
    if (applicantEmail !== undefined) updateData.applicantEmail = applicantEmail || null
    if (applicantPhone !== undefined) updateData.applicantPhone = applicantPhone || null
    if (resumeUrl !== undefined) updateData.resumeUrl = resumeUrl || null
    if (notes !== undefined) updateData.notes = notes || null

    if (status !== undefined) {
      if (!['Applied', 'Screening', 'Interview', 'Offer', 'Rejected', 'Hired'].includes(status)) {
        return cachedError('Invalid status. Must be Applied, Screening, Interview, Offer, Rejected, or Hired', 400)
      }
      updateData.status = status

      // Update posting counters based on new status
      const postingUpdateData: Prisma.JobPostingUpdateInput = {}

      if (status === 'Screening') {
        postingUpdateData.screeningCount = { increment: 1 }
      } else if (status === 'Interview') {
        postingUpdateData.interviewCount = { increment: 1 }
      } else if (status === 'Offer') {
        postingUpdateData.offerCount = { increment: 1 }
      } else if (status === 'Hired') {
        postingUpdateData.offerCount = { increment: 1 }

        // Check if all offers are hired for this posting
        const posting = await db.jobPosting.findUnique({
          where: { id: existing.postingId },
          include: { applications: true },
        })

        if (posting) {
          const offersCount = posting.applications.filter((a) => a.status === 'Offer').length
          const hiredCount = posting.applications.filter((a) => a.status === 'Hired').length

          if (hiredCount === offersCount && offersCount > 0) {
            postingUpdateData.status = 'Closed'
          }
        }
      }

      // Only update posting if there's something to update
      if (Object.keys(postingUpdateData).length > 0) {
        await db.jobPosting.update({
          where: { id: existing.postingId },
          data: postingUpdateData,
        })
      }
    }

    const record = await db.jobApplication.update({
      where: { id },
      data: updateData,
    })

    afterMutation('hr')
    broadcastEvent('recruitment:application_updated', record)
    return NextResponse.json(record, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Recruitment Applications [id] PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update application', 500, msg.substring(0, 300))
  }
}

// ─── DELETE — Delete job application ───────────────────────────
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

    const existing = await db.jobApplication.findFirst({ where: { id, propertyId } })
    if (!existing) return cachedError('Application not found', 404)

    await db.jobApplication.delete({ where: { id } })

    afterMutation('hr')
    broadcastEvent('recruitment:application_deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Recruitment Applications [id] DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete application', 500, msg.substring(0, 300))
  }
}
