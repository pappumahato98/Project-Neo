import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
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
    const status = searchParams.get('status')
    const department = searchParams.get('department')
    const reviewPeriod = searchParams.get('reviewPeriod')

    const data = await getOrSet(
      propertyCacheKey(`performance:reviews:${status || ''}:${department || ''}:${reviewPeriod || ''}`, propertyId),
      async () => {
        const where: Prisma.PerformanceReviewWhereInput = { propertyId }

        if (status) where.status = status
        if (department) where.department = department
        if (reviewPeriod) where.reviewPeriod = reviewPeriod

        const reviews = await db.performanceReview.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          take: 100,
        })

        // Compute summary stats
        const allReviews = await db.performanceReview.findMany({ where: { propertyId }, take: 1000 })
        const totalReviews = allReviews.length
        const avgScore =
          totalReviews > 0
            ? allReviews.reduce((sum, r) => sum + r.overallScore, 0) / totalReviews
            : 0

        const byDepartment: Record<string, { count: number; avgScore: number }> = {}
        for (const r of allReviews) {
          if (!byDepartment[r.department]) {
            byDepartment[r.department] = { count: 0, avgScore: 0 }
          }
          byDepartment[r.department].count++
          byDepartment[r.department].avgScore += r.overallScore
        }
        for (const dept of Object.keys(byDepartment)) {
          byDepartment[dept].avgScore =
            Math.round((byDepartment[dept].avgScore / byDepartment[dept].count) * 100) / 100
        }

        return {
          reviews,
          stats: { totalReviews, avgScore: Math.round(avgScore * 100) / 100, byDepartment },
        }
      },
      60000,
    ) // Cache for 60s

    return cachedJson(data, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Performance API GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch performance reviews', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const {
      employeeId,
      employeeName,
      department,
      position,
      reviewPeriod,
      reviewDate,
      reviewerName,
      reviewerId,
      attendanceScore,
      taskScore,
      guestSatScore,
      punctualityScore,
      overallScore,
      strengths,
      improvements,
      goals,
      status,
      notes,
    } = body
    const propertyId = await resolvePropertyId(request)

    if (
      !employeeId ||
      !employeeName ||
      !department ||
      !position ||
      !reviewPeriod ||
      !reviewerName
    ) {
      return cachedError(
        'Missing required fields: employeeId, employeeName, department, position, reviewPeriod, reviewerName',
        400,
      )
    }

    const computedOverall =
      overallScore ??
      (attendanceScore + taskScore + guestSatScore + punctualityScore) / 4

    const record = await db.performanceReview.create({
      data: {
        employeeId,
        employeeName,
        department,
        position,
        reviewPeriod,
        reviewDate: reviewDate ? new Date(reviewDate) : undefined,
        reviewerName,
        reviewerId: reviewerId || null,
        attendanceScore: attendanceScore ?? 0,
        taskScore: taskScore ?? 0,
        guestSatScore: guestSatScore ?? 0,
        punctualityScore: punctualityScore ?? 0,
        overallScore: computedOverall,
        strengths: strengths || null,
        improvements: improvements || null,
        goals: goals || null,
        status: status || 'Draft',
        notes: notes || null,
        propertyId,
      },
    })

    afterMutation('hr')
    broadcastEvent('performance:created', record)
    return NextResponse.json(record, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Performance API POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create performance review', 500, msg.substring(0, 300))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const { id, status, attendanceScore, taskScore, guestSatScore, punctualityScore, overallScore, notes, strengths, improvements, goals } = body

    if (!id) {
      return cachedError('ID is required', 400)
    }

    const updateData: Prisma.PerformanceReviewUpdateInput = {}

    if (status) {
      if (!['Draft', 'Submitted', 'Approved'].includes(status)) {
        return cachedError('Invalid status. Must be Draft, Submitted, or Approved', 400)
      }
      updateData.status = status
      if (status === 'Approved') {
        ;(updateData as Record<string, unknown>).approvedAt = new Date()
      }
    }

    if (attendanceScore !== undefined) updateData.attendanceScore = attendanceScore
    if (taskScore !== undefined) updateData.taskScore = taskScore
    if (guestSatScore !== undefined) updateData.guestSatScore = guestSatScore
    if (punctualityScore !== undefined) updateData.punctualityScore = punctualityScore
    if (overallScore !== undefined) updateData.overallScore = overallScore
    if (notes !== undefined) updateData.notes = notes || null
    if (strengths !== undefined) updateData.strengths = strengths || null
    if (improvements !== undefined) updateData.improvements = improvements || null
    if (goals !== undefined) updateData.goals = goals || null

    const record = await db.performanceReview.update({
      where: { id },
      data: updateData,
    })

    afterMutation('hr')
    broadcastEvent('performance:updated', record)
    return NextResponse.json(record, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Performance API PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update performance review', 500, msg.substring(0, 300))
  }
}
