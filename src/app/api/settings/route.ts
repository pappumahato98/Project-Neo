import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, requireDb, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { afterMutation, getOrSet, propertyCacheKey } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { NEPAL_VAT_RATE } from '@/lib/nepal-standards'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { encryptIfNeeded, decrypt, isEncrypted } from '@/lib/security/encrypt'
import { logSecurityEvent } from '@/lib/security/audit'

// ─── Sensitive Setting Keys ────────────────────────────────────────
// Keys matching these patterns are encrypted at rest using AES-256-GCM.
const SENSITIVE_KEY_PATTERNS = [
  'cbms_password',
  'cbms_username',
  /_secret$/,
  /_apiKey$/,
  /_password$/,
  /_token$/,
]

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERNS.some(p =>
    typeof p === 'string' ? key === p : (p as RegExp).test(key)
  )
}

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
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  const dbErr = await requireDb(req)
  if (dbErr) return dbErr

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    // ── Property isolation: scope settings to the active property ──
    const propertyId = await resolvePropertyId(req)
    const result = await getOrSet(propertyCacheKey('settings:all', propertyId), async () => {
      const count = await db.systemSetting.count({ where: { propertyId } })
      if (count === 0) await seedDefaults(propertyId)
      const settings = await db.systemSetting.findMany({ where: { propertyId } })
      const map: Record<string, unknown> = {}
      for (const s of settings) {
        // Decrypt sensitive settings at read time
        const rawValue = isSensitiveKey(s.key) && isEncrypted(s.value) ? decrypt(s.value) : s.value
        map[s.key] = parseValue(rawValue, s.type)
      }
      return map
    }, 5 * 60 * 1000)
    return cachedJson(result, req, { tier: 'long' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Settings GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch settings', 500, msg.substring(0, 300))
  }
}

// ─── PUT: Upsert settings and return full settings object ───────
export async function PUT(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    // ── Property isolation ──
    const propertyId = await resolvePropertyId(request)

    const body: Record<string, unknown> = await request.json()

    const entries = Object.entries(body)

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
            console.error(`[settings] Failed to encrypt sensitive key "${key}":`, encErr)
            // Continue with plaintext — better than failing the save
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
    }).catch(() => {})

    // Return full settings after update (decrypt sensitive values)
    const settings = await db.systemSetting.findMany({ where: { propertyId } })

    const result: Record<string, unknown> = {}
    for (const s of settings) {
      const rawValue = isSensitiveKey(s.key) && isEncrypted(s.value) ? decrypt(s.value) : s.value
      result[s.key] = parseValue(rawValue, s.type)
    }

    return NextResponse.json(result, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Settings PUT error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update settings', 500, msg.substring(0, 300))
  }
}
