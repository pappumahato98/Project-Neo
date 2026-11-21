import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireAuth, getClientIp } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET /api/auth/property-preference ─────────────────────────
// Returns the last selected propertyId for the current user based on
// their IP address. Used to auto-select a property on re-login from
// the same device/network.

export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const authResult = await requireAuth(req)
  if (authResult instanceof NextResponse) return authResult
  const { user } = authResult

  const clientIp = getClientIp(req)

  try {
    // Find the most recent ActivityLog entry for this user + IP with action 'PropertySelected'
    const lastPreference = await db.activityLog.findFirst({
      where: {
        userId: user.userId,
        ipAddress: clientIp,
        action: 'PropertySelected',
      },
      orderBy: { createdAt: 'desc' },
      select: { propertyId: true, createdAt: true },
    })

    // If no PropertySelected entry, fall back to the most recent Login entry for this IP
    if (!lastPreference) {
      const lastLogin = await db.activityLog.findFirst({
        where: {
          userId: user.userId,
          ipAddress: clientIp,
          action: 'Login',
        },
        orderBy: { createdAt: 'desc' },
        select: { propertyId: true, createdAt: true },
      })

      return NextResponse.json({
        propertyId: lastLogin?.propertyId ?? null,
        source: lastLogin ? 'login' : null,
        lastSelectedAt: lastLogin?.createdAt ?? null,
      })
    }

    return NextResponse.json({
      propertyId: lastPreference.propertyId,
      source: 'preference',
      lastSelectedAt: lastPreference.createdAt,
    })
  } catch (err) {
    console.error('Failed to get property preference:', err)
    return NextResponse.json({ propertyId: null, source: null, lastSelectedAt: null })
  }
}

// ─── POST /api/auth/property-preference ────────────────────────
// Saves the user's property selection preference, associated with
// their current IP address. Called when the user selects a property
// in the PropertySelectorDialog.

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  const authResult = await requireAuth(req)
  if (authResult instanceof NextResponse) return authResult
  const { user } = authResult

  const clientIp = getClientIp(req)

  try {
    const body = await req.json()
    const { propertyId } = body as { propertyId?: string }

    if (!propertyId) {
      return NextResponse.json({ error: 'propertyId is required' }, { status: 400 })
    }

    // Verify the property exists
    const property = await db.property.findUnique({
      where: { id: propertyId },
      select: { id: true, name: true },
    })

    if (!property) {
      return NextResponse.json({ error: 'Property not found' }, { status: 404 })
    }

    // Store as an ActivityLog entry with action 'PropertySelected'
    await db.activityLog.create({
      data: {
        userId: user.userId,
        userName: `${user.firstName} ${user.lastName}`.trim() || user.email,
        action: 'PropertySelected',
        module: 'Auth',
        details: `Selected property: ${property.name}`,
        ipAddress: clientIp,
        propertyId: property.id,
      },
    })

    return NextResponse.json({ success: true, propertyId: property.id })
  } catch (err) {
    console.error('Failed to save property preference:', err)
    return NextResponse.json({ error: 'Failed to save preference' }, { status: 500 })
  }
}
