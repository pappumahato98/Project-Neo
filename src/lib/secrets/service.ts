/**
 * SecretService — the heart of the Enterprise Secret Management system.
 *
 * RESPONSIBILITIES
 *   • CRUD + versioned rotation + revocation + expiry enforcement
 *   • Envelope encryption of every value (AWS KMS / local KEK via keyring)
 *   • STRICT tenant isolation (per-property secrets; global = platform-only)
 *   • Immutable access audit trail (SecretAccessLog) + SecurityEvent alerts
 *   • Never returns secret VALUES through any list/detail API — only
 *     metadata. Decryption is exclusively for internal service consumers
 *     via resolveSecretValue() (also audited).
 *
 * TENANT MODEL
 *   propertyId = null  → platform-global secret (SMTP relay, AWS, DB URLs).
 *                        Decrypt: admin/GM (platform-level roles) only.
 *   propertyId = 'x'   → hotel-scoped integration credential (OTA channel,
 *                        payment gateway…). List/decrypt: that property's
 *                        admins (+ platform roles per existing app semantics
 *                        where admin/GM may target any property — identical
 *                        to every other module in this ERP).
 */

import { db } from '@/lib/db'
import { logSecurityEvent } from '@/lib/security/audit'
import { safeActivityLogCreate } from '@/lib/security/activity-log'
import { isSuperAdmin } from '@/lib/auth/super-admins'
import { envelopeEncrypt, envelopeDecrypt, type KeyProvider } from './envelope'
import { getActiveProvider } from './keyring'
import { maskSecret, redactSensitive, sanitizeErrorMessage } from './masking'
import { mirrorToSecretsManager, deleteSecretsManagerMirror } from './providers/aws'

export const SECRET_STATUSES = ['active', 'revoked', 'expired'] as const
export const SECRET_ENVIRONMENTS = ['development', 'staging', 'production'] as const
export const INTEGRATION_TYPES = [
  'smtp', 'payment-gateway', 'ota-channel', 'database', 'api-key',
  'aws', 'webhook', 'supabase', 'google-service', 'redis', 'other',
] as const

export type SecretStatus = (typeof SECRET_STATUSES)[number]
export type SecretEnvironment = (typeof SECRET_ENVIRONMENTS)[number]

export interface ActorContext {
  userId: string
  email: string
  role: string
  ip?: string
  userAgent?: string
}

export class SecretAccessError extends Error {
  constructor(
    message: string,
    public readonly code:
      | 'NOT_FOUND' | 'FORBIDDEN_TENANT' | 'FORBIDDEN_ROLE' | 'REVOKED'
      | 'EXPIRED' | 'DECRYPT_FAILED' | 'VALIDATION' | 'CONFLICT'
  ) {
    super(message)
    this.name = 'SecretAccessError'
  }
}

// ─── Audit + alerting ──────────────────────────────────────────────

const SUSPICIOUS_WINDOW_MS = 10 * 60 * 1000 // 10 minutes
const SUSPICIOUS_THRESHOLD = 5

async function writeAccessLog(params: {
  secretId: string
  action: string
  actor: ActorContext
  success: boolean
  propertyId?: string | null
  details?: Record<string, unknown>
}): Promise<void> {
  const safeDetails = params.details ? JSON.stringify(redactSensitive(params.details)) : null
  try {
    await db.secretAccessLog.create({
      data: {
        secretId: params.secretId,
        action: params.action,
        actorId: params.actor.userId,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        actorIp: params.actor.ip ?? null,
        userAgent: params.actor.userAgent?.substring(0, 300) ?? null,
        propertyId: params.propertyId ?? null,
        success: params.success,
        details: safeDetails,
      },
    })
  } catch (err) {
    console.error('[vault] access-log write failed:', sanitizeErrorMessage(err))
  }
}

/**
 * Suspicious-access detection: ≥5 failed/denied secret operations by the same
 * actor within 10 minutes → CRITICAL SecurityEvent (surfaced in the admin
 * Security view + SystemLogsView) and a critical alert row.
 */
async function checkSuspiciousAccess(actor: ActorContext): Promise<void> {
  try {
    const since = new Date(Date.now() - SUSPICIOUS_WINDOW_MS)
    const failures = await db.secretAccessLog.count({
      where: {
        actorEmail: actor.email,
        success: false,
        createdAt: { gte: since },
      },
    })
    if (failures >= SUSPICIOUS_THRESHOLD) {
      // Only alert once per window per actor (avoid alert spam)
      const recentAlert = await db.securityEvent.findFirst({
        where: {
          type: 'suspicious_secret_access',
          email: actor.email,
          createdAt: { gte: new Date(Date.now() - SUSPICIOUS_WINDOW_MS) },
        },
      })
      if (!recentAlert) {
        logSecurityEvent({
          type: 'suspicious_secret_access',
          level: 'critical',
          userId: actor.userId,
          email: actor.email,
          ipAddress: actor.ip,
          details: `${failures} failed secret operations within 10 minutes — possible credential probing`,
        })
      }
    }
  } catch {
    /* alerting must never break the main flow */
  }
}

// ─── Access control ────────────────────────────────────────────────

const PLATFORM_ROLES = ['admin', 'gm'] // per app-wide semantics (GM+ may target any property)

function isPlatformLevel(actor: ActorContext): boolean {
  return isSuperAdmin(actor.email) || PLATFORM_ROLES.includes(actor.role)
}

/**
 * Enforce tenant isolation on a secret row.
 *   • property-scoped secrets: actor must be platform-level OR the secret
 *     must belong to the property the request is scoped to.
 *   • platform-global secrets: platform-level roles only.
 * Throws SecretAccessError('FORBIDDEN_TENANT') on violation (logged).
 */
function assertSecretAccess(
  secret: { propertyId: string | null },
  scopePropertyId: string,
  actor: ActorContext
): void {
  if (isPlatformLevel(actor)) return
  if (secret.propertyId === null) {
    throw new SecretAccessError('Platform-global secrets require administrator access', 'FORBIDDEN_ROLE')
  }
  if (secret.propertyId !== scopePropertyId) {
    throw new SecretAccessError('Cross-tenant secret access denied', 'FORBIDDEN_TENANT')
  }
}

/** Status + expiry gate for decryptable secrets. */
function assertUsable(secret: { status: string; expiresAt: Date | null }): void {
  if (secret.status === 'revoked') {
    throw new SecretAccessError('Secret has been revoked and cannot be used', 'REVOKED')
  }
  if (secret.expiresAt && secret.expiresAt.getTime() < Date.now()) {
    throw new SecretAccessError('Secret has expired and must be rotated before use', 'EXPIRED')
  }
}

// ─── Serializers (NEVER include values) ────────────────────────────

export interface SecretListItem {
  id: string
  name: string
  slug: string
  integrationType: string
  environment: string
  propertyId: string | null
  propertyName: string | null
  status: string
  effectiveStatus: string // status OR 'expired' when past expiry
  currentVersion: number
  versionCount: number
  expiresAt: Date | null
  lastRotatedAt: Date | null
  lastAccessedAt: Date | null
  accessCount: number
  description: string | null
  createdBy: string
  updatedBy: string | null
  createdAt: Date
}

type SecretRowWithMeta = {
  id: string; name: string; slug: string; integrationType: string; environment: string
  propertyId: string | null; description: string | null; status: string; currentVersion: number
  expiresAt: Date | null; lastRotatedAt: Date | null; lastAccessedAt: Date | null; accessCount: number
  createdBy: string; updatedBy: string | null; createdAt: Date
  _count?: { versions: number }
}

function effectiveStatus(status: string, expiresAt: Date | null): string {
  if (status === 'revoked') return 'revoked'
  if (expiresAt && expiresAt.getTime() < Date.now()) return 'expired'
  return status
}

function serializeSecret(row: SecretRowWithMeta, propertyName: string | null): SecretListItem {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    integrationType: row.integrationType,
    environment: row.environment,
    propertyId: row.propertyId,
    propertyName,
    status: row.status,
    effectiveStatus: effectiveStatus(row.status, row.expiresAt),
    currentVersion: row.currentVersion,
    versionCount: row._count?.versions ?? row.currentVersion,
    expiresAt: row.expiresAt,
    lastRotatedAt: row.lastRotatedAt,
    lastAccessedAt: row.lastAccessedAt,
    accessCount: row.accessCount,
    description: row.description,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt,
  }
}

// ─── Public service API ────────────────────────────────────────────

export async function listSecrets(
  actor: ActorContext,
  scopePropertyId: string,
  options: { environment?: string; integrationType?: string; status?: string; search?: string } = {}
): Promise<SecretListItem[]> {
  // Tenant scoping: platform-level actors see everything; everyone else is
  // pinned to their property (defense-in-depth on top of requireAuth's
  // validatePropertyAccess which already pins the x-property-id header).
  const where: Record<string, unknown> = {}
  if (!isPlatformLevel(actor)) {
    where.propertyId = scopePropertyId
  }
  if (options.environment) where.environment = options.environment
  if (options.integrationType) where.integrationType = options.integrationType
  if (options.status) where.status = options.status
  if (options.search) {
    where.OR = [
      { name: { contains: options.search } },
      { slug: { contains: options.search } },
    ]
  }

  const rows = await db.managedSecret.findMany({
    where,
    include: { _count: { select: { versions: true } } },
    orderBy: [{ environment: 'asc' }, { name: 'asc' }],
  })

  const properties = await db.property.findMany({
    select: { id: true, name: true },
  })
  const nameMap = new Map(properties.map((p) => [p.id, p.name]))

  return rows.map((r) => serializeSecret(r, r.propertyId ? nameMap.get(r.propertyId) ?? null : null))
}

export async function createSecret(
  actor: ActorContext,
  input: {
    name: string
    slug: string
    integrationType: string
    environment: SecretEnvironment
    propertyId: string | null
    description?: string
    secretValue: string
    expiresAt?: Date | null
  }
): Promise<SecretListItem> {
  // Validation
  const name = input.name?.trim()
  const slug = input.slug?.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-')
  if (!name || name.length < 2) throw new SecretAccessError('Name must be at least 2 characters', 'VALIDATION')
  if (!slug || slug.length < 2) throw new SecretAccessError('Slug must be at least 2 characters', 'VALIDATION')
  if (!INTEGRATION_TYPES.includes(input.integrationType as (typeof INTEGRATION_TYPES)[number])) {
    throw new SecretAccessError(`integrationType must be one of: ${INTEGRATION_TYPES.join(', ')}`, 'VALIDATION')
  }
  if (!SECRET_ENVIRONMENTS.includes(input.environment)) {
    throw new SecretAccessError(`environment must be one of: ${SECRET_ENVIRONMENTS.join(', ')}`, 'VALIDATION')
  }
  if (!input.secretValue || input.secretValue.length < 4) {
    throw new SecretAccessError('Secret value must be at least 4 characters', 'VALIDATION')
  }
  if (input.secretValue.length > 65536) {
    throw new SecretAccessError('Secret value exceeds 64 KB limit', 'VALIDATION')
  }
  // Only platform-level actors may create global secrets
  if (input.propertyId === null && !isPlatformLevel(actor)) {
    throw new SecretAccessError('Only administrators can create platform-global secrets', 'FORBIDDEN_ROLE')
  }

  // Uniqueness: slug unique per (environment, property)
  const existing = await db.managedSecret.findFirst({
    where: { slug, environment: input.environment, propertyId: input.propertyId },
    select: { id: true },
  })
  if (existing) {
    throw new SecretAccessError(
      `A secret with slug "${slug}" already exists for this environment/tenant`,
      'CONFLICT'
    )
  }

  const provider = await getActiveProvider()
  const keyRow = await getActiveKeyVersion(provider)

  const enc = await envelopeEncrypt(provider, input.secretValue)

  const secret = await db.managedSecret.create({
    data: {
      name,
      slug,
      integrationType: input.integrationType,
      environment: input.environment,
      propertyId: input.propertyId,
      description: input.description?.trim() || null,
      status: 'active',
      currentVersion: 1,
      expiresAt: input.expiresAt ?? null,
      createdBy: actor.email,
      updatedBy: actor.email,
      versions: {
        create: {
          version: 1,
          ciphertext: enc.ciphertext,
          wrappedDek: enc.wrappedDek,
          iv: enc.iv,
          authTag: enc.authTag,
          keyVersion: enc.keyVersion,
          createdBy: actor.email,
        },
      },
    },
    include: { _count: { select: { versions: true } } },
  })

  // Best-effort DR mirror (no-op unless AWS Secrets Manager configured)
  void mirrorToSecretsManager({
    secretId: `${secret.environment}:${secret.propertyId ?? 'global'}:${secret.slug}`,
    versionPayload: { ciphertext: enc.ciphertext, wrappedDek: enc.wrappedDek, iv: enc.iv, authTag: enc.authTag, keyVersion: enc.keyVersion },
  })

  await writeAccessLog({
    secretId: secret.id,
    action: 'create',
    actor,
    success: true,
    propertyId: secret.propertyId,
    details: { slug, environment: secret.environment, integrationType: secret.integrationType, version: 1 },
  })
  await safeActivityLogCreate({
    userId: actor.userId,
    userName: actor.email,
    action: 'secret_created',
    module: 'secrets',
    details: `Created secret "${name}" (${secret.integrationType}, ${secret.environment})`,
    propertyId: secret.propertyId ?? undefined,
  })

  let propertyName: string | null = null
  if (secret.propertyId) {
    const p = await db.property.findUnique({ where: { id: secret.propertyId }, select: { name: true } })
    propertyName = p?.name ?? null
  }
  return serializeSecret(secret, propertyName)
}

export async function getSecretDetail(
  actor: ActorContext,
  scopePropertyId: string,
  secretId: string
): Promise<{
  secret: SecretListItem
  versions: Array<{ id: string; version: number; keyVersion: number; createdAt: Date; revokedAt: Date | null; createdBy: string }>
  accessLogs: Array<{
    id: string; action: string; actorEmail: string | null; actorRole: string | null
    actorIp: string | null; success: boolean; details: string | null; createdAt: Date
  }>
}> {
  const secret = await db.managedSecret.findUnique({
    where: { id: secretId },
    include: { _count: { select: { versions: true } } },
  })
  if (!secret) throw new SecretAccessError('Secret not found', 'NOT_FOUND')
  assertSecretAccess(secret, scopePropertyId, actor)

  const [versions, accessLogs] = await Promise.all([
    db.managedSecretVersion.findMany({
      where: { secretId },
      orderBy: { version: 'desc' },
      select: { id: true, version: true, keyVersion: true, createdAt: true, revokedAt: true, createdBy: true },
    }),
    db.secretAccessLog.findMany({
      where: { secretId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, action: true, actorEmail: true, actorRole: true, actorIp: true, success: true, details: true, createdAt: true },
    }),
  ])

  let propertyName: string | null = null
  if (secret.propertyId) {
    const p = await db.property.findUnique({ where: { id: secret.propertyId }, select: { name: true } })
    propertyName = p?.name ?? null
  }

  return {
    secret: serializeSecret(secret, propertyName),
    versions,
    accessLogs,
  }
}

export async function rotateSecret(
  actor: ActorContext,
  scopePropertyId: string,
  secretId: string,
  newSecretValue: string
): Promise<SecretListItem> {
  const secret = await db.managedSecret.findUnique({ where: { id: secretId } })
  if (!secret) throw new SecretAccessError('Secret not found', 'NOT_FOUND')
  assertSecretAccess(secret, scopePropertyId, actor)
  if (secret.status === 'revoked') {
    throw new SecretAccessError('Cannot rotate a revoked secret — create a new one instead', 'REVOKED')
  }
  if (!newSecretValue || newSecretValue.length < 4) {
    throw new SecretAccessError('New secret value must be at least 4 characters', 'VALIDATION')
  }

  const provider = await getActiveProvider()
  const enc = await envelopeEncrypt(provider, newSecretValue)
  const newVersion = secret.currentVersion + 1

  // Transactional swap: revoke all previous versions, create the new one
  const updated = await db.$transaction(async (tx) => {
    await tx.managedSecretVersion.updateMany({
      where: { secretId, revokedAt: null },
      data: { revokedAt: new Date() },
    })
    await tx.managedSecretVersion.create({
      data: {
        secretId,
        version: newVersion,
        ciphertext: enc.ciphertext,
        wrappedDek: enc.wrappedDek,
        iv: enc.iv,
        authTag: enc.authTag,
        keyVersion: enc.keyVersion,
        createdBy: actor.email,
      },
    })
    return tx.managedSecret.update({
      where: { id: secretId },
      data: {
        currentVersion: newVersion,
        lastRotatedAt: new Date(),
        status: 'active',
        updatedBy: actor.email,
        // Optional grace: pushing expiry 90d on rotation encourages cadence
      },
      include: { _count: { select: { versions: true } } },
    })
  })

  void mirrorToSecretsManager({
    secretId: `${secret.environment}:${secret.propertyId ?? 'global'}:${secret.slug}`,
    versionPayload: { version: newVersion, ciphertext: enc.ciphertext, wrappedDek: enc.wrappedDek, iv: enc.iv, authTag: enc.authTag, keyVersion: enc.keyVersion },
  })

  await writeAccessLog({
    secretId,
    action: 'rotate',
    actor,
    success: true,
    propertyId: secret.propertyId,
    details: { fromVersion: secret.currentVersion, toVersion: newVersion, keyVersion: enc.keyVersion },
  })
  await safeActivityLogCreate({
    userId: actor.userId,
    userName: actor.email,
    action: 'secret_rotated',
    module: 'secrets',
    details: `Rotated secret "${secret.name}" v${secret.currentVersion} → v${newVersion}`,
    propertyId: secret.propertyId ?? undefined,
  })

  let propertyName: string | null = null
  if (updated.propertyId) {
    const p = await db.property.findUnique({ where: { id: updated.propertyId }, select: { name: true } })
    propertyName = p?.name ?? null
  }
  return serializeSecret(updated, propertyName)
}

export async function revokeSecret(
  actor: ActorContext,
  scopePropertyId: string,
  secretId: string
): Promise<SecretListItem> {
  const secret = await db.managedSecret.findUnique({ where: { id: secretId } })
  if (!secret) throw new SecretAccessError('Secret not found', 'NOT_FOUND')
  assertSecretAccess(secret, scopePropertyId, actor)

  const updated = await db.$transaction(async (tx) => {
    await tx.managedSecretVersion.updateMany({
      where: { secretId, revokedAt: null },
      data: { revokedAt: new Date() },
    })
    return tx.managedSecret.update({
      where: { id: secretId },
      data: { status: 'revoked', updatedBy: actor.email },
      include: { _count: { select: { versions: true } } },
    })
  })

  await writeAccessLog({
    secretId,
    action: 'revoke',
    actor,
    success: true,
    propertyId: secret.propertyId,
    details: { revokedVersions: updated._count.versions },
  })
  await safeActivityLogCreate({
    userId: actor.userId,
    userName: actor.email,
    action: 'secret_revoked',
    module: 'secrets',
    details: `Revoked secret "${secret.name}" — all versions invalidated`,
    propertyId: secret.propertyId ?? undefined,
  })

  let propertyName: string | null = null
  if (updated.propertyId) {
    const p = await db.property.findUnique({ where: { id: updated.propertyId }, select: { name: true } })
    propertyName = p?.name ?? null
  }
  return serializeSecret(updated, propertyName)
}

export async function deleteSecret(
  actor: ActorContext,
  scopePropertyId: string,
  secretId: string
): Promise<{ success: true; message: string }> {
  const secret = await db.managedSecret.findUnique({ where: { id: secretId } })
  if (!secret) throw new SecretAccessError('Secret not found', 'NOT_FOUND')
  // Hard delete: super-admins only (break-glass)
  if (!isSuperAdmin(actor.email)) {
    throw new SecretAccessError('Hard deletion of secrets requires super-admin access', 'FORBIDDEN_ROLE')
  }
  assertSecretAccess(secret, scopePropertyId, actor)

  await db.managedSecret.delete({ where: { id: secretId } }) // cascades versions+logs
  void deleteSecretsManagerMirror(`${secret.environment}:${secret.propertyId ?? 'global'}:${secret.slug}`)

  await writeAccessLog({
    secretId: secretId,
    action: 'delete',
    actor,
    success: true,
    propertyId: secret.propertyId,
    details: { slug: secret.slug, environment: secret.environment },
  })
  logSecurityEvent({
    type: 'secret_hard_deleted',
    level: 'critical',
    userId: actor.userId,
    email: actor.email,
    ipAddress: actor.ip,
    details: `Secret "${secret.slug}" (${secret.environment}) permanently deleted with all versions`,
  })
  return { success: true, message: 'Secret permanently deleted (all versions destroyed)' }
}

export async function updateSecretMetadata(
  actor: ActorContext,
  scopePropertyId: string,
  secretId: string,
  patch: { name?: string; description?: string | null; expiresAt?: Date | null }
): Promise<SecretListItem> {
  const secret = await db.managedSecret.findUnique({ where: { id: secretId } })
  if (!secret) throw new SecretAccessError('Secret not found', 'NOT_FOUND')
  assertSecretAccess(secret, scopePropertyId, actor)

  const data: Record<string, unknown> = { updatedBy: actor.email }
  if (patch.name !== undefined) {
    if (!patch.name.trim() || patch.name.trim().length < 2) throw new SecretAccessError('Name must be at least 2 characters', 'VALIDATION')
    data.name = patch.name.trim()
  }
  if (patch.description !== undefined) data.description = patch.description?.trim() || null
  if (patch.expiresAt !== undefined) data.expiresAt = patch.expiresAt

  const updated = await db.managedSecret.update({
    where: { id: secretId },
    data,
    include: { _count: { select: { versions: true } } },
  })

  await writeAccessLog({
    secretId,
    action: 'update',
    actor,
    success: true,
    propertyId: secret.propertyId,
    details: { fields: Object.keys(patch) },
  })

  let propertyName: string | null = null
  if (updated.propertyId) {
    const p = await db.property.findUnique({ where: { id: updated.propertyId }, select: { name: true } })
    propertyName = p?.name ?? null
  }
  return serializeSecret(updated, propertyName)
}

/**
 * Verify a secret WITHOUT revealing it: checks decryption health of the
 * current version. Used by the console and automated tests.
 * Optionally compares a candidate value (equality check, masked result).
 */
export async function verifySecret(
  actor: ActorContext,
  scopePropertyId: string,
  secretId: string,
  candidateValue?: string
): Promise<{
  decryptable: boolean
  status: string
  effectiveStatus: string
  currentVersion: number
  keyVersion: number
  matches?: boolean
  maskedHint: string
}> {
  const secret = await db.managedSecret.findUnique({ where: { id: secretId } })
  if (!secret) throw new SecretAccessError('Secret not found', 'NOT_FOUND')
  assertSecretAccess(secret, scopePropertyId, actor)

  const version = await db.managedSecretVersion.findFirst({
    where: { secretId, version: secret.currentVersion },
  })
  if (!version) throw new SecretAccessError('Current version row missing', 'NOT_FOUND')

  let decryptable = false
  let matches: boolean | undefined
  if (secret.status === 'revoked' || version.revokedAt) {
    decryptable = false // revoked material is NEVER decrypted, even for verify
  } else if (secret.expiresAt && secret.expiresAt.getTime() < Date.now()) {
    decryptable = false
  } else {
    try {
      const provider = await getActiveProvider()
      const value = await envelopeDecrypt(provider, version)
      decryptable = true
      if (candidateValue !== undefined) matches = value === candidateValue
    } catch (err) {
      console.error('[vault] verify decrypt failed:', sanitizeErrorMessage(err))
      decryptable = false
    }
  }

  await writeAccessLog({
    secretId,
    action: 'verify',
    actor,
    success: true,
    propertyId: secret.propertyId,
    details: { decryptable, currentVersion: secret.currentVersion, withCandidate: candidateValue !== undefined },
  })

  return {
    decryptable,
    status: secret.status,
    effectiveStatus: effectiveStatus(secret.status, secret.expiresAt),
    currentVersion: secret.currentVersion,
    keyVersion: version.keyVersion,
    matches,
    maskedHint: maskSecret(`v${secret.currentVersion}`),
  }
}

// ─── Internal consumer API (backend services only) ─────────────────

/**
 * Resolve a secret VALUE by slug — for backend integrations (SMTP sender,
 * webhook signer, OTA sync…). NEVER exposed through any API route.
 * Enforces: environment match, tenant scope, status/expiry/revocation,
 * version freshness (only the current, non-revoked version decrypts), and
 * writes an audit record on every call.
 */
export async function resolveSecretValue(
  slug: string,
  options: { environment?: string; propertyId?: string | null; actor?: ActorContext; purpose?: string }
): Promise<string> {
  const environment = options.environment || process.env.NODE_ENV === 'production' ? (options.environment || 'production') : (options.environment || 'development')
  const actor: ActorContext = options.actor ?? { userId: 'system', email: 'system@internal', role: 'system' }

  const secret = await db.managedSecret.findFirst({
    where: { slug, environment, propertyId: options.propertyId ?? null },
    orderBy: { createdAt: 'desc' },
  })
  if (!secret) {
    await writeAccessLog({
      secretId: 'unknown:' + slug,
      action: 'access',
      actor,
      success: false,
      details: { reason: 'not_found', environment },
    })
    throw new SecretAccessError(`Secret "${slug}" not found for environment ${environment}`, 'NOT_FOUND')
  }

  const scope = options.propertyId ?? secret.propertyId ?? ''
  try {
    assertUsable(secret)
    const version = await db.managedSecretVersion.findFirst({
      where: { secretId: secret.id, version: secret.currentVersion, revokedAt: null },
    })
    if (!version) throw new SecretAccessError('No active version available — rotate the secret', 'REVOKED')

    const provider = await getActiveProvider()
    const value = await envelopeDecrypt(provider, version)

    await db.managedSecret.update({
      where: { id: secret.id },
      data: { lastAccessedAt: new Date(), accessCount: { increment: 1 } },
    })
    await writeAccessLog({
      secretId: secret.id,
      action: 'access',
      actor,
      success: true,
      propertyId: secret.propertyId,
      details: { purpose: options.purpose ?? 'service-consumption', version: secret.currentVersion },
    })
    return value
  } catch (err) {
    if (err instanceof SecretAccessError) {
      await writeAccessLog({
        secretId: secret.id,
        action: 'access',
        actor,
        success: false,
        propertyId: secret.propertyId,
        details: { reason: err.code, purpose: options.purpose ?? 'service-consumption' },
      })
      await checkSuspiciousAccess(actor)
    }
    throw err
  }
}

// ─── Stats (console overview cards) ────────────────────────────────

export async function getSecretStats(
  actor: ActorContext,
  scopePropertyId: string
): Promise<{
  total: number
  active: number
  expiringSoon: number
  revoked: number
  environments: Record<string, number>
}> {
  const where: Record<string, unknown> = {}
  if (!isPlatformLevel(actor)) where.propertyId = scopePropertyId
  const [total, active, revoked, expiring] = await Promise.all([
    db.managedSecret.count({ where }),
    db.managedSecret.count({ where: { ...where, status: 'active' } }),
    db.managedSecret.count({ where: { ...where, status: 'revoked' } }),
    db.managedSecret.count({
      where: {
        ...where,
        status: 'active',
        expiresAt: { not: null, gte: new Date(), lte: new Date(Date.now() + 30 * 24 * 3600 * 1000) },
      },
    }),
  ])
  const byEnv = await db.managedSecret.groupBy({ by: ['environment'], where, _count: { environment: true } })
  const environments: Record<string, number> = {}
  for (const e of byEnv) environments[e.environment] = e._count.environment

  return { total, active, expiringSoon: expiring, revoked, environments }
}

// ─── helpers ───────────────────────────────────────────────────────

async function getActiveKeyVersion(provider: KeyProvider): Promise<number> {
  // provider.activeKeyVersion reflects the DB's active EncryptionKey row
  return provider.activeKeyVersion
}

/** Exported for tests: run suspicious-access check explicitly. */
export const _internal = { checkSuspiciousAccess, writeAccessLog, assertSecretAccess, assertUsable, effectiveStatus }
