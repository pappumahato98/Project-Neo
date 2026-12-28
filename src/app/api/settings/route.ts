import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, requireDb, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { afterMutation, getOrSet, propertyCacheKey } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { NEPAL_VAT_RATE } from '@/lib/nepal-standards'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { encryptIfNeeded, decrypt, isEncrypted } from '@/lib/security/encrypt'
import { logSecurityEvent } from '@/lib/security/audit'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── Sensitive Setting Keys ────────────────────────────────────────
// Keys matching these patterns are encrypted at rest using AES-256-GCM.
// SECURITY FIX (H-3 follow-up): matching is now case-insensitive and
// underscore-agnostic — the previous case-sensitive /_password$/ pattern
// never matched camelCase keys like `smtpPassword`, so SMTP passwords were
// silently stored (and once returned) in PLAINTEXT.
const SENSITIVE_KEY_PATTERNS: Array<string | RegExp> = [
  'cbms_password',
  'cbms_username',
  /password$/,
  /secret$/,
  /api[-_]?key$/,
  /token$/,
]

function isSensitiveKey(key: string): boolean {
  const k = key.toLowerCase()
  return SENSITIVE_KEY_PATTERNS.some(p =>
    typeof p === 'string' ? k === p : (p as RegExp).test(k)
  )
}

// SECURITY FIX (H-3/F-04): placeholder returned to clients in place of any
// sensitive value. Real secrets are NEVER sent to the browser anymore —
// previously GET decrypted smtpPassword / cbms_username / cbms_password /
// *_secret / *_apiKey / *_token and returned them in plaintext to ANY
// authenticated staff user (and the client persisted them to
// localStorage). A non-empty stored value now renders as this mask for
// admins and is omitted entirely for non-admins. PUT ignores entries that
// come back unchanged as the mask.
const SECRET_MASK = '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022'

// ─── Default Settings ───────────────────────────────────────────
const DEFAULT_SETTINGS: Record<string, unknown> = {
  // Tax & Fees
  taxRate: NEPAL_VAT_RATE,
  serviceCharge: 10.0,
  tourismTax: 0,
  gstEnabled: false,

  // Booking Policies
  cancellationPolicy: 'moderate',
  cancellationHours: 24,
  noShowCharge: 100,
  depositRequired: false,
  depositPercent: 20,
  earlyCheckInCharge: 500,
  lateCheckoutCharge: 500,
  guaranteeRequired: true,

  // Payment Methods
  acceptCash: true,
  acceptCard: true,
  acceptBankTransfer: true,
  acceptDigitalWallet: true,
  acceptCheque: false,
  cardTypes: ['visa', 'mastercard'],

  // General / Business Hours / Property
  defaultCheckIn: '14:00',
  defaultCheckOut: '11:00',
  nightAuditTime: '23:00',
  hotelName: 'Meridian Hotel',
  hotelCode: 'MH',
  city: 'Kathmandu',
  country: 'Nepal',
  phone: '+977-1-4567890',
  email: 'info@meridianhotel.com',
  starRating: 5,
  address: 'Thamel, Kathmandu 44600',
  website: 'www.meridianhotel.com',

  // Room Defaults
  defaultMaxOccupancy: 2,
  defaultFloor: 1,
  autoAssignRoom: false,
  autoRoomStatusUpdate: true,
  minNightsDefault: 1,
  maxNightsDefault: 30,

  // Email & Communication
  smtpHost: 'smtp.meridianhotel.com',
  smtpPort: 587,
  smtpUser: 'noreply@meridianhotel.com',
  smtpPassword: '',
  smtpEncryption: 'tls',
  emailFromName: 'Meridian Hotel',
  emailSignature: 'Best regards,\nMeridian Hotel Front Desk',
  sendBookingConfirmation: true,
  sendCheckoutReminder: true,
  sendPromoEmails: false,

  // Printing & Documents
  autoPrintReceipt: false,
  autoPrintFolio: false,
  printHeader: 'MERIDIAN HOTEL — Thamel, Kathmandu',
  printFooter: 'Thank you for staying with us!',
  showLogoOnPrint: true,
  invoiceFormat: 'detailed',
  receiptCopies: 1,

  // Integrations
  apiKey: 'mrk_api_xxxxxxxxxxxxxxxxxxxx',
  apiEnabled: false,
  channelSyncInterval: 15,
  webhooksEnabled: false,
  webhookUrl: '',
  posIntegration: false,
  crmIntegration: true,

  // Inventory (Inventory Settings page — numbering, print layout, defaults)
  purchaseNumberPrefix: 'PU',
  purchaseNumberPad: 2,
  purchaseNumberResetPerFY: true,
  purchaseNumberNext: 0,
  purchasePrintDefault: 'detailed',
  purchasePrintPaper: 'a4',
  purchaseAutoPrint: false,
  purchasePrintAmountWords: true,
  purchasePrintSignature: true,
  purchasePrintVatBreakdown: true,
  purchaseDefaultStore: '',
  inventoryLowStockAlerts: true,

  // Security
  autoLogout: '30min',  // 15min, 30min, 1hr, 2hr, never

  // Backup & Data
  autoBackup: true,
  autoBackupInterval: 'daily',
  lastBackupDate: new Date().toISOString(),
  dataRetentionDays: 365,

  // Notifications
  notifCheckInReminders: true,
  notifCheckOutReminders: true,
  notifOverbookingAlerts: true,
  notifLowStockAlerts: true,
  notifPaymentReceived: true,
  notifNightAuditAlert: false,
  notifNewReservations: true,
  notifMaintenanceAlerts: true,
  notifShiftHandover: true,
  notifHkTaskCompleted: false,

  // Display (admin visual feature toggles — Admin Panel → Display)
  displayPosFloorMapView: true,
  displayPosItemIcons: true,
  displayDashboardCharts: true,
  displayDashboardActivity: true,
  displayDashboardQuickActions: true,
  displayBsDates: true,
  displayFloorLegend: true,
  displayTableGuestNames: true,

  // Display — toast notification console (position per device + timer)
  displayToastDesktopPosition: 'top-center',
  displayToastMobilePosition: 'top-right',
  displayToastDuration: 4000,
  displayToastMaxVisible: 3,
  displayUiAnimations: true,
}

// ─── Category Mapping ───────────────────────────────────────────
const KEY_CATEGORY_MAP: Record<string, string> = {
  // Tax
  taxRate: 'tax',
  serviceCharge: 'tax',
  tourismTax: 'tax',
  gstEnabled: 'tax',

  // Policies
  cancellationPolicy: 'policies',
  cancellationHours: 'policies',
  noShowCharge: 'policies',
  depositRequired: 'policies',
  depositPercent: 'policies',
  earlyCheckInCharge: 'policies',
  lateCheckoutCharge: 'policies',
  guaranteeRequired: 'policies',

  // Payment
  acceptCash: 'payment',
  acceptCard: 'payment',
  acceptBankTransfer: 'payment',
  acceptDigitalWallet: 'payment',
  acceptCheque: 'payment',
  cardTypes: 'payment',

  // General (business hours + property details)
  defaultCheckIn: 'general',
  defaultCheckOut: 'general',
  nightAuditTime: 'general',
  hotelName: 'general',
  hotelCode: 'general',
  city: 'general',
  country: 'general',
  phone: 'general',
  email: 'general',
  starRating: 'general',
  address: 'general',
  website: 'general',

  // Room Defaults
  defaultMaxOccupancy: 'room_defaults',
  defaultFloor: 'room_defaults',
  autoAssignRoom: 'room_defaults',
  autoRoomStatusUpdate: 'room_defaults',
  minNightsDefault: 'room_defaults',
  maxNightsDefault: 'room_defaults',

  // Email
  smtpHost: 'email',
  smtpPort: 'email',
  smtpUser: 'email',
  smtpPassword: 'email',
  smtpEncryption: 'email',
  emailFromName: 'email',
  emailSignature: 'email',
  sendBookingConfirmation: 'email',
  sendCheckoutReminder: 'email',
  sendPromoEmails: 'email',

  // Printing
  autoPrintReceipt: 'printing',
  autoPrintFolio: 'printing',
  printHeader: 'printing',
  printFooter: 'printing',
  showLogoOnPrint: 'printing',
  invoiceFormat: 'printing',
  receiptCopies: 'printing',

  // Integrations
  apiKey: 'integrations',
  apiEnabled: 'integrations',
  channelSyncInterval: 'integrations',
  webhooksEnabled: 'integrations',
  webhookUrl: 'integrations',
  posIntegration: 'integrations',
  crmIntegration: 'integrations',

  // Inventory
  purchaseNumberPrefix: 'inventory',
  purchaseNumberPad: 'inventory',
  purchaseNumberResetPerFY: 'inventory',
  purchaseNumberNext: 'inventory',
  purchasePrintDefault: 'inventory',
  purchasePrintPaper: 'inventory',
  purchaseAutoPrint: 'inventory',
  purchasePrintAmountWords: 'inventory',
  purchasePrintSignature: 'inventory',
  purchasePrintVatBreakdown: 'inventory',
  purchaseDefaultStore: 'inventory',
  inventoryLowStockAlerts: 'inventory',

  // Security
  autoLogout: 'security',

  // Backup
  autoBackup: 'backup',
  autoBackupInterval: 'backup',
  lastBackupDate: 'backup',
  dataRetentionDays: 'backup',

  // Notifications
  notifCheckInReminders: 'notifications',
  notifCheckOutReminders: 'notifications',
  notifOverbookingAlerts: 'notifications',
  notifLowStockAlerts: 'notifications',
  notifPaymentReceived: 'notifications',
  notifNightAuditAlert: 'notifications',
  notifNewReservations: 'notifications',
  notifMaintenanceAlerts: 'notifications',
  notifShiftHandover: 'notifications',
  notifHkTaskCompleted: 'notifications',

  // Display
  displayPosFloorMapView: 'display',
  displayPosItemIcons: 'display',
  displayDashboardCharts: 'display',
  displayDashboardActivity: 'display',
  displayDashboardQuickActions: 'display',
  displayBsDates: 'display',
  displayFloorLegend: 'display',
  displayTableGuestNames: 'display',
  displayToastDesktopPosition: 'display',
  displayToastMobilePosition: 'display',
  displayToastDuration: 'display',
  displayToastMaxVisible: 'display',
  displayUiAnimations: 'display',
}

// ─── Type Detection ─────────────────────────────────────────────
function detectType(value: unknown): string {
  if (typeof value === 'number') return 'number'
  if (typeof value === 'boolean') return 'boolean'
  if (Array.isArray(value)) return 'json'
  return 'string'
}

// ─── Value Serialization ──────────────────────────────────────────
function serializeValue(value: unknown): string {
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return JSON.stringify(value)
  return String(value)
}

// ─── Value Parsing ──────────────────────────────────────────────
function parseValue(raw: string, type: string): unknown {
  switch (type) {
    case 'number':
      return parseFloat(raw)
    case 'boolean':
      return raw === 'true'
    case 'json':
      try {
        return JSON.parse(raw)
      } catch {
        return raw
      }
    default:
      return raw
  }
}

// ─── Seed Default Settings ──────────────────────────────────────
async function seedDefaults(propertyId: string) {
  const existing = await db.systemSetting.findMany({ where: { propertyId }, select: { key: true } })
  const existingKeys = new Set(existing.map(s => s.key))

  const data = Object.entries(DEFAULT_SETTINGS)
    .filter(([key]) => !existingKeys.has(key))
    .map(([key, value]) => ({
      propertyId,
      category: KEY_CATEGORY_MAP[key] || 'general',
      key,
      value: serializeValue(value),
      type: detectType(value),
    }))

  if (data.length > 0) {
    await db.systemSetting.createMany({ data })
  }
}

// ─── GET: Fetch all settings as flat key → parsed value (cached 5 min) ────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  const dbErr = await requireDb(req)
  if (dbErr) return dbErr

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    // ── Property isolation: scope settings to the active property ──
    const propertyId = await resolvePropertyId(req)
    // SECURITY FIX (H-3/F-04): sensitive values are no longer decrypted for
    // the response. The cached map stores sensitive keys as `null`
    // ("exists, hidden"); the per-request post-processing below decides what
    // the caller actually sees (mask for admin/gm, omission for everyone else).
    const result = await getOrSet(propertyCacheKey('settings:all', propertyId), async () => {
      const count = await db.systemSetting.count({ where: { propertyId } })
      if (count === 0) await seedDefaults(propertyId)
      const settings = await db.systemSetting.findMany({ where: { propertyId } })
      const map: Record<string, unknown> = {}
      for (const s of settings) {
        if (isSensitiveKey(s.key)) {
          // Never decrypt for transport — presence flag only
          map[s.key] = s.value ? null : ''
          continue
        }
        map[s.key] = parseValue(s.value, s.type)
      }
      return map
    }, 5 * 60 * 1000)

    // Per-role post-processing (cache stores the safe intermediate form)
    const userLevel = { admin: 5, gm: 4, manager: 3, supervisor: 2, staff: 1 }[auth.user.role] ?? 0
    const isPrivileged = userLevel >= 4
    const safeResult: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(result)) {
      if (isSensitiveKey(key)) {
        if (!isPrivileged) continue // omit entirely for non-admin/gm
        safeResult[key] = value === null ? SECRET_MASK : ''
      } else {
        safeResult[key] = value
      }
    }

    return cachedJson(safeResult, req, { tier: 'long' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Settings GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch settings', 500, msg.substring(0, 300))
  }
}

// ─── PUT: Upsert settings and return full settings object ───────
export const PUT = withModuleResilience(PUTHandler)

async function PUTHandler(request: NextRequest) {
  // SECURITY FIX (H-3): settings mutations (tax rates, SMTP/webhook/tax-portal
  // credentials, payment-acceptance flags) are admin/gm-only. Previously any
  // authenticated staff user could overwrite them — e.g. repoint smtpHost to
  // intercept password-reset emails.
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    // ── Property isolation ──
    const propertyId = await resolvePropertyId(request)

    const body: Record<string, unknown> = await request.json()

    // Purchase form layout — STRICTLY admin-only (Inventory Settings →
    // Purchase Form Layout). A non-admin trying to CHANGE the key gets a
    // 403; an unchanged echo of the current value (e.g. the settings page
    // saving the whole draft) is silently skipped so unrelated settings
    // can still be saved.
    if ('purchaseFormLayout' in body) {
      const incoming = String(body.purchaseFormLayout)
      if (auth.user.role !== 'admin') {
        const current = await db.systemSetting.findFirst({
          where: { key: 'purchaseFormLayout', propertyId },
          select: { value: true, type: true },
        })
        const currentValue = current ? parseValue(current.value, current.type) : undefined
        if (incoming !== String(currentValue ?? 'sidebar')) {
          return cachedError('Only admins can change the purchase form layout', 403, 'forbidden:purchaseFormLayout')
        }
        delete body.purchaseFormLayout
      }
    }

    const entries = Object.entries(body).filter(([key, value]) => {
      // SECURITY FIX (H-3): a sensitive value echoing the read-time mask back
      // means "unchanged" — skip it instead of overwriting the stored secret
      // with mask characters.
      if (isSensitiveKey(key) && value === SECRET_MASK) return false
      return true
    })

    await Promise.all(
      entries.map(([key, value]) => {
        const type = detectType(value)
        let serialized = serializeValue(value)
        const category = KEY_CATEGORY_MAP[key] || 'general'

        // Encrypt sensitive settings at write time
        if (isSensitiveKey(key) && serialized) {
          try {
            serialized = encryptIfNeeded(serialized)
          } catch (encErr) {
            // SECURITY FIX (H-3): fail CLOSED. Previously fell back to storing
            // the secret in PLAINTEXT "better than failing the save" — a silent
            // at-rest protection downgrade triggered by any crypto error.
            console.error(`[settings] Refusing to store sensitive key "${key}" unencrypted:`, encErr)
            return Promise.reject(new Error(`Failed to encrypt sensitive setting "${key}" — not saved.`))
          }
        }

        // Use findFirst + update/create instead of upsert to avoid
        // PostgreSQL ON CONFLICT errors when the @@unique constraint
        // hasn't been created in the database yet (common after prisma db push
        // without full migrations on Supabase/Render).
        return withRetry(async () => {
          const existing = await db.systemSetting.findFirst({
            where: { key, propertyId },
          })
          if (existing) {
            await db.systemSetting.update({
              where: { id: existing.id },
              data: {
                value: serialized,
                type,
                category,
                updatedAt: new Date(),
              },
            })
          } else {
            await db.systemSetting.create({
              data: {
                propertyId,
                category,
                key,
                value: serialized,
                type,
              },
            })
          }
        })
      })
    )

    afterMutation('settings')

    // Audit log for settings modification
    logSecurityEvent({
      type: 'settings_modified', level: 'info',
      userId: auth.user.id, email: auth.user.email,
      details: `Settings updated: ${entries.map(([k]) => k).join(', ')}`,
    })

    // Return full settings after update
    // SECURITY FIX (H-3): never decrypt secrets for transport — mask them.
    const settings = await db.systemSetting.findMany({ where: { propertyId } })

    const result: Record<string, unknown> = {}
    for (const s of settings) {
      if (isSensitiveKey(s.key)) {
        result[s.key] = s.value ? SECRET_MASK : ''
        continue
      }
      result[s.key] = parseValue(s.value, s.type)
    }

    return NextResponse.json(result, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Settings PUT error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update settings', 500, msg.substring(0, 300))
  }
}
