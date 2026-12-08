import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { afterMutation, getOrSet, invalidateCache } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// Default feature flags seeded on first access
const DEFAULT_FLAGS = [
  { key: 'night_audit_auto', name: 'Auto Night Audit', description: 'Automatically run night audit at scheduled time', category: 'operations', defaultValue: true },
  { key: 'cbms_enabled', name: 'CBMS Integration', description: 'Enable Central Booking Management System', category: 'integrations', defaultValue: false },
  { key: 'online_checkin', name: 'Online Check-In', description: 'Allow guests to check in online before arrival', category: 'front_desk', defaultValue: false },
  { key: 'digital_folio', name: 'Digital Folio', description: 'Enable digital guest folio with email delivery', category: 'front_desk', defaultValue: true },
  { key: 'multi_currency', name: 'Multi Currency', description: 'Support multiple currencies for billing', category: 'accounting', defaultValue: false },
  { key: 'channel_manager_sync', name: 'Channel Manager Sync', description: 'Enable two-way sync with OTA channels', category: 'integrations', defaultValue: true },
  { key: 'ai_pricing', name: 'AI Dynamic Pricing', description: 'Use AI for dynamic room rate optimization', category: 'revenue', defaultValue: false },
  { key: 'guest_mobile_app', name: 'Guest Mobile App', description: 'Enable guest-facing mobile app features', category: 'general', defaultValue: false },
  { key: 'auto_room_assignment', name: 'Auto Room Assignment', description: 'Automatically assign rooms at check-in', category: 'front_desk', defaultValue: true },
  { key: 'housekeeping_smart_dispatch', name: 'Smart HK Dispatch', description: 'AI-based housekeeping task dispatch', category: 'general', defaultValue: false },
  { key: 'inventory_auto_reorder', name: 'Auto Reorder', description: 'Automatic purchase order generation at reorder level', category: 'inventory', defaultValue: false },
  { key: 'loyalty_points', name: 'Loyalty Points', description: 'Enable loyalty points earning and redemption', category: 'crm', defaultValue: true },
  { key: 'email_notifications', name: 'Email Notifications', description: 'Send email notifications for key events', category: 'general', defaultValue: true },
  { key: 'sms_notifications', name: 'SMS Notifications', description: 'Send SMS notifications for key events', category: 'general', defaultValue: false },
  { key: 'welcome_property_switcher', name: 'First-Login Property Switcher', description: 'Show the property selection welcome screen after first login on each device', category: 'general', defaultValue: true },
]

async function ensureDefaultFlags() {
  const existing = await db.featureFlag.findMany({ select: { key: true } })
  const existingKeys = new Set(existing.map(f => f.key))
  const missing = DEFAULT_FLAGS.filter(f => !existingKeys.has(f.key))
  if (missing.length > 0) {
    // FeatureFlag.propertyId has a 'prop-001' client-side default that violates
    // the Property FK outside local dev (prod 23503 class). Stamp a real
    // property row; skip flag creation entirely when no property exists yet.
    const prop = await db.property.findFirst({ select: { id: true } })
    if (!prop) {
      console.warn('[feature-flags] No Property row exists — skipping default flag seeding')
      return
    }
    await db.featureFlag.createMany({ data: missing.map(f => ({ ...f, enabled: f.defaultValue, propertyId: prop.id })) })
  }
}

// ─── GET /api/admin/feature-flags ─────────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    await ensureDefaultFlags()

    const data = await getOrSet('admin:feature-flags:all', async () => {
      const flags = await db.featureFlag.findMany({ orderBy: [{ category: 'asc' }, { name: 'asc' }] })
      const categories = [...new Set(flags.map(f => f.category))]
      return { flags, categories, total: flags.length, enabled: flags.filter(f => f.enabled).length }
    }, 30000)

    return cachedJson(data, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch feature flags', 500, msg.substring(0, 300))
  }
}

// ─── PUT /api/admin/feature-flags ─────────────────────────────
// Update a single feature flag
export const PUT = withModuleResilience(PUTHandler)

async function PUTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json()
    const { key, enabled } = body
    if (!key || typeof enabled !== 'boolean') {
      return cachedError('key and enabled (boolean) are required', 400)
    }

    // FeatureFlag's only unique inputs are `id` and the compound
    // `key_propertyId` — `findUnique({ where: { key } })` is rejected by the
    // generated client, so look the flag up with findFirst and update every
    // row carrying this key (one row per property in multi-tenant setups).
    const flag = await db.featureFlag.findFirst({ where: { key } })
    if (!flag) return cachedError(`Feature flag "${key}" not found`, 404)

    await db.featureFlag.updateMany({
      where: { key },
      data: { enabled },
    })

    const updated = await db.featureFlag.findFirst({ where: { key } })

    await db.activityLog.create({
      data: {
        userId: auth.user.userId,
        userName: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
        action: 'feature_flag_updated',
        module: 'Admin',
        details: `Flag "${key}" ${enabled ? 'enabled' : 'disabled'}`,
      },
    }).catch(() => {})

    invalidateCache('admin:feature-flags:all')
    afterMutation()

    return NextResponse.json({ success: true, flag: updated }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update feature flag', 500, msg.substring(0, 300))
  }
}
