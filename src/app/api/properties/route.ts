import { NextRequest, NextResponse } from 'next/server'
import { db, requireDb, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET /api/properties ─────────────────────────────────────────
// Returns all active properties + the resolved active propertyId.
// Used by the client store to sync from the database.
export const GET = withModuleResilience(GETHandler)

// Feature flag that gates the first-login property switcher welcome flow.
// Kept in sync with DEFAULT_FLAGS in /api/admin/feature-flags.
const WELCOME_PROPERTY_SWITCHER_FLAG = {
  key: 'welcome_property_switcher',
  name: 'First-Login Property Switcher',
  description: 'Show the property selection welcome screen after first login on each device',
  category: 'general',
  defaultValue: true,
}

/** Read the welcome_property_switcher flag, seeding its default (enabled)
 * on first access — same pattern as ensureDefaultFlags in the admin
 * feature-flags route, so this works even when the flags table is empty. */
async function getWelcomePropertySwitcherEnabled(): Promise<boolean> {
  const existing = await db.featureFlag.findFirst({
    where: { key: WELCOME_PROPERTY_SWITCHER_FLAG.key },
    select: { enabled: true },
  })
  if (existing) return existing.enabled

  try {
    // FeatureFlag.propertyId has a Property FK — stamp a real property row
    // and skip seeding entirely when no property exists yet (default: on).
    const prop = await db.property.findFirst({ select: { id: true } })
    if (prop) {
      // Ignore unique-violation races from concurrent first-time requests
      await db.featureFlag.create({
        data: { ...WELCOME_PROPERTY_SWITCHER_FLAG, enabled: true, propertyId: prop.id },
      }).catch(() => {})
    }
  } catch (err) {
    console.warn('[api/properties] Failed to seed welcome_property_switcher flag:', err)
  }

  const seeded = await db.featureFlag.findFirst({
    where: { key: WELCOME_PROPERTY_SWITCHER_FLAG.key },
    select: { enabled: true },
  })
  return seeded?.enabled ?? true
}

async function GETHandler(req: NextRequest) {
  const dbErr = await requireDb(req)
  if (dbErr) return dbErr

  // Wait for schema sync before querying (prevents cold-start errors)
  await awaitSchemaSync()

  try {
    // Auth is optional here — unauthenticated users still need the property
    // list for the login/property-selector screen, but we only return
    // minimal info. Full details require auth.
    const authResult = await requireAuth(req)
    const isAuthenticated = !(authResult instanceof NextResponse)

    // Fetch all active properties
    const properties = await db.property.findMany({
      where: { active: true },
      select: {
        id: true,
        name: true,
        code: true,
        city: true,
        country: true,
        starRating: true,
        active: true,
        ...(isAuthenticated ? {
          address: true,
          phone: true,
          email: true,
          currency: true,
          timezone: true,
          totalRooms: true,
          taxRate: true,
          serviceCharge: true,
        } : {}),
      },
      orderBy: { name: 'asc' },
    })

    // Resolve the active propertyId (from header or first active)
    let activePropertyId: string | undefined
    try {
      activePropertyId = await resolvePropertyId(req)
    } catch {
      // No properties exist yet — that's OK
    }

    // Feature flag: controls the first-login property switcher welcome flow.
    // Read live from the DB (no cache) so admin toggles apply immediately.
    const welcomePropertySwitcherEnabled = await getWelcomePropertySwitcherEnabled()

    return NextResponse.json({
      properties,
      activePropertyId,
      welcomePropertySwitcherEnabled,
    })
  } catch (err) {
    console.error('[api/properties] GET error:', err)
    return NextResponse.json(
      { error: 'Failed to fetch properties' },
      { status: 500 },
    )
  }
}

// ─── POST /api/properties ────────────────────────────────────────
// Create a new property (admin only).
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  const dbErr = await requireDb(req)
  if (dbErr) return dbErr

  const authResult = await requireAuth(req, ['admin'])
  if (authResult instanceof NextResponse) return authResult

  try {
    const body = await req.json()
    const { name, code, address, city, country, currency, timezone, phone, email, starRating, totalRooms, taxRate, serviceCharge } = body

    if (!name || !code) {
      return NextResponse.json(
        { error: 'Property name and code are required' },
        { status: 400 },
      )
    }

    // Check for duplicate code
    const existing = await db.property.findUnique({ where: { code } })
    if (existing) {
      return NextResponse.json(
        { error: `Property code "${code}" already exists` },
        { status: 409 },
      )
    }

    const property = await db.property.create({
      data: {
        name,
        code,
        address: address || null,
        city: city || null,
        country: country || 'Nepal',
        currency: currency || 'NPR',
        timezone: timezone || 'Asia/Katmandu',
        phone: phone || null,
        email: email || null,
        starRating: starRating ?? 3,
        totalRooms: totalRooms ?? 0,
        taxRate: taxRate ?? 13.0,
        serviceCharge: serviceCharge ?? 10.0,
        active: true,
      },
    })

    return NextResponse.json({ property }, { status: 201 })
  } catch (err) {
    console.error('[api/properties] POST error:', err)
    return NextResponse.json(
      { error: 'Failed to create property' },
      { status: 500 },
    )
  }
}

// ─── PUT /api/properties ─────────────────────────────────────────
// Update an existing property (admin/gm only).
export const PUT = withModuleResilience(PUTHandler)

async function PUTHandler(req: NextRequest) {
  const dbErr = await requireDb(req)
  if (dbErr) return dbErr

  const authResult = await requireAuth(req, ['admin', 'gm'])
  if (authResult instanceof NextResponse) return authResult

  try {
    const body = await req.json()
    const { id, ...updates } = body

    if (!id) {
      return NextResponse.json(
        { error: 'Property ID is required' },
        { status: 400 },
      )
    }

    // Remove undefined/empty fields
    const cleanUpdates: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(updates)) {
      if (value !== undefined) cleanUpdates[key] = value
    }

    const property = await db.property.update({
      where: { id },
      data: cleanUpdates,
    })

    return NextResponse.json({ property })
  } catch (err) {
    console.error('[api/properties] PUT error:', err)
    return NextResponse.json(
      { error: 'Failed to update property' },
      { status: 500 },
    )
  }
}
