import { db } from '@/lib/db'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, getClientIp } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/auth/device-tracking — Check if current device/IP has completed property selection
// Returns { deviceKnown: boolean, lastPropertyId: string | null }
export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

  try {
    const clientIp = getClientIp(req)
    const userId = auth.user.userId

    // Check if this user has logged in from this IP before
    // We use ActivityLog entries with action='login' or 'property_selected' to detect known devices
    const knownLogin = await db.activityLog.findFirst({
      where: {
        userId,
        ipAddress: clientIp,
        action: { in: ['Login', 'PropertySelected'] },
      },
      orderBy: { createdAt: 'desc' },
    })

    // Also check RefreshToken (active sessions from this IP)
    const activeSession = await db.refreshToken.findFirst({
      where: {
        userId,
        ipAddress: clientIp,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    })

    const deviceKnown = !!(knownLogin || activeSession)

    // Get the last property this user used from this device
    const lastActivity = await db.activityLog.findFirst({
      where: {
        userId,
        ipAddress: clientIp,
        propertyId: { not: null },
      },
      orderBy: { createdAt: 'desc' },
      select: { propertyId: true },
    })

    return NextResponse.json({
      deviceKnown,
      lastPropertyId: lastActivity?.propertyId ?? null,
      ipAddress: clientIp,
    })
  } catch (error) {
    console.error('Device tracking check error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

// POST /api/auth/device-tracking — Record that property selection was completed from this device
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

  try {
    const clientIp = getClientIp(req)
    const body = await req.json().catch(() => ({}))
    const { propertyId } = body

    // Log the property selection as an activity
    if (propertyId) {
      // Verify the property exists before using it as FK
      const existingProperty = await db.property.findUnique({
        where: { id: propertyId },
        select: { id: true },
      })
      await db.activityLog.create({
        data: {
          userId: auth.user.userId || 'system',
          userName: `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email,
          action: 'PropertySelected',
          module: 'Auth',
          details: `Property selected from device IP: ${clientIp || 'unknown'}`,
          ipAddress: clientIp,
          ...(existingProperty ? { propertyId: existingProperty.id } : {}),
        },
      })
    }

    return NextResponse.json({ recorded: true, ipAddress: clientIp })
  } catch (error) {
    console.error('Device tracking record error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
