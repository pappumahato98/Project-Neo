import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/staff/announcements - Get announcements
export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    const { searchParams } = new URL(req.url)
    const department = searchParams.get('department')
    const activeOnly = searchParams.get('active') !== 'false'
    const category = searchParams.get('category')

    const where: Record<string, unknown> = { propertyId }
    if (activeOnly) where.active = true
    if (department) where.department = department
    if (category) where.category = category

    const announcements = await db.staffAnnouncement.findMany({
      where,
      orderBy: [
        { pinned: 'desc' },
        { createdAt: 'desc' },
      ],
    })

    return NextResponse.json({ announcements })
  } catch (error) {
    console.error('[staff/announcements] GET Error:', error)
    return NextResponse.json({ error: 'Failed to fetch announcements' }, { status: 500 })
  }
}

// POST /api/staff/announcements - Create announcement
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    const body = await req.json()
    const { title, message, category, department, pinned, expiresAt, createdBy } = body

    if (!title || !message) {
      return NextResponse.json(
        { error: 'Missing required fields: title, message' },
        { status: 400 }
      )
    }

    const announcement = await db.staffAnnouncement.create({
      data: {
        propertyId,
        title,
        message,
        category: category ?? 'general',
        department: department ?? null,
        pinned: pinned ?? false,
        active: true,
        expiresAt: expiresAt ? new Date(expiresAt) : null,
        createdBy: createdBy ?? 'system',
      },
    })

    return NextResponse.json({ announcement }, { status: 201 })
  } catch (error) {
    console.error('[staff/announcements] POST Error:', error)
    return NextResponse.json({ error: 'Failed to create announcement' }, { status: 500 })
  }
}

// PUT /api/staff/announcements - Update announcement (pin, expire, etc.)
export const PUT = withModuleResilience(PUTHandler)

async function PUTHandler(req: NextRequest) {
  // SECURITY FIX (H-5): this handler previously had NO auth call — any caller
  // with a garbage Bearer header could edit pinned staff-wide announcements
  // (a ready-made internal phishing vector).
  const auth = await requireAuth(req, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  try {
    const propertyId = await resolvePropertyId(req)
    const body = await req.json()
    const { id, title, message, category, department, pinned, active, expiresAt } = body

    if (!id) {
      return NextResponse.json({ error: 'Missing announcement ID' }, { status: 400 })
    }

    // Verify announcement belongs to property
    const existing = await db.staffAnnouncement.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return NextResponse.json({ error: 'Announcement not found' }, { status: 404 })
    }

    const updateData: Record<string, unknown> = {}
    if (title !== undefined) updateData.title = title
    if (message !== undefined) updateData.message = message
    if (category !== undefined) updateData.category = category
    if (department !== undefined) updateData.department = department
    if (pinned !== undefined) updateData.pinned = pinned
    if (active !== undefined) updateData.active = active
    if (expiresAt !== undefined) updateData.expiresAt = expiresAt ? new Date(expiresAt) : null

    const announcement = await db.staffAnnouncement.update({
      where: { id },
      data: updateData,
    })

    return NextResponse.json({ announcement })
  } catch (error) {
    console.error('[staff/announcements] PUT Error:', error)
    return NextResponse.json({ error: 'Failed to update announcement' }, { status: 500 })
  }
}
