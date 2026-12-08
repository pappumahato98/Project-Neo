import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { healAndRetry } from '@/lib/schema-heal'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

/** Default Guest/Company Profile categories (user request). Seeded per
 *  property on first list so every hotel starts with the standard set.
 *  'Delivery Person' rides along (user request): riders raised from the
 *  POS terminal carry that category on their CRM profile. */
const DEFAULT_CATEGORIES = ['Individual', 'Company', 'Staff', 'Delivery Person', 'Bank', 'Wallet']

// GET /api/guest-categories — list categories for the active property
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    // 42703 guard: the GuestCategory table may still be self-healing on a
    // cold production start — wait for the startup sync before querying.
    await awaitSchemaSync()
    const propertyId = await resolvePropertyId(request)

    // Seed the standard set per property, then self-heal any missing
    // default (e.g. 'Delivery Person' added later — existing properties
    // already carry rows, so a plain count===0 gate would never seed it).
    // Individual creates (NOT createMany+skipDuplicates — unsupported on
    // SQLite) keep it idempotent: the @@unique([name, propertyId])
    // constraint makes dupes impossible.
    const existing = await healAndRetry(
      () => db.guestCategory.findMany({ where: { propertyId }, select: { name: true } }),
      ['GuestCategory'],
    )
    const have = new Set(existing.map((c) => c.name))
    for (const name of DEFAULT_CATEGORIES) {
      if (have.has(name)) continue
      await db.guestCategory
        .create({ data: { name, propertyId } })
        .catch(() => {}) // already exists (race) — fine
    }

    const categories = await withRetry(() => db.guestCategory.findMany({
      where: { propertyId },
      orderBy: { name: 'asc' },
    }))

    return cachedJson({ categories }, request, { tier: 'medium' })
  } catch (error) {
    console.error('Guest categories GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch categories', 500, msg.substring(0, 300))
  }
}

// POST /api/guest-categories — create a custom category ("+" button)
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    // 42703 guard: the GuestCategory table may still be self-healing on a
    // cold production start — wait for the startup sync before querying.
    await awaitSchemaSync()
    const propertyId = await resolvePropertyId(request)
    const body = await request.json()
    const name = String(body.name ?? '').trim()
    const color = body.color ? String(body.color) : null

    if (!name) return cachedError('Category name is required', 400)
    if (name.length > 40) return cachedError('Category name is too long (max 40 characters)', 400)

    const existing = await healAndRetry(() => db.guestCategory.findFirst({ where: { name, propertyId } }), ['GuestCategory'])
    if (existing) {
      return cachedError(`Category "${name}" already exists`, 409)
    }

    const category = await withRetry(() => db.guestCategory.create({
      data: { name, color, propertyId },
    }))

    afterMutation('guests')
    return NextResponse.json({ category }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Guest categories POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create category', 500, msg.substring(0, 300))
  }
}
