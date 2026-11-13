/**
 * SECURITY TEST SUITE — Secret Management & Credential Protection
 * ================================================================
 * Run:  bun test tests/security/
 *
 * Covers the mandated security requirements:
 *   1. Envelope encryption roundtrip + tamper detection (AES-256-GCM)
 *   2. Master key rotation (re-wrap preserves decryptability)
 *   3. Secret versioning: old versions inaccessible after rotation
 *   4. Revocation & expiry: compromised/expired credentials unusable
 *   5. Tenant isolation: cross-tenant access denied, list scoping
 *   6. API response hygiene: serialized secrets never contain values
 *   7. Log masking: secrets redacted from logs/errors
 *   8. Frontend bundle scan: no privileged secrets in client code
 *
 * Tests run against the local SQLite dev database (DATABASE_URL from .env).
 * They create and clean up their own fixtures (slug prefix: test-vault-).
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { db } from '@/lib/db'
import {
  envelopeEncrypt,
  envelopeDecrypt,
  encryptWithDek,
  decryptWithDek,
  generateDek,
} from '@/lib/secrets/envelope'
import { LocalKeyProvider } from '@/lib/secrets/providers/local'
import {
  maskSecret,
  redactSensitive,
  sanitizeErrorMessage,
  isSensitiveKey,
} from '@/lib/secrets/masking'
import {
  createSecret,
  rotateSecret,
  revokeSecret,
  verifySecret,
  resolveSecretValue,
  listSecrets,
  getSecretDetail,
  deleteSecret,
  SecretAccessError,
  type ActorContext,
} from '@/lib/secrets/service'
import { rotateMasterKey, listKeyVersions } from '@/lib/secrets/keyring'

// ─── Fixtures ──────────────────────────────────────────────────────

const ADMIN: ActorContext = { userId: 'test-admin', email: 'test-vault-admin@meridian.test', role: 'admin' }
const OTHER_PROPERTY_MANAGER: ActorContext = { userId: 'test-other', email: 'test-vault-other@meridian.test', role: 'manager' }
const PROP_A = 'prop-001'
const PROP_B = 'prop-002'

const createdIds: string[] = []

beforeAll(async () => {
  // Ensure properties exist for tenant isolation tests
  for (const [id, name, code] of [[PROP_A, 'Test Property A', 'tpa'], [PROP_B, 'Test Property B', 'tpb']] as const) {
    await db.property.upsert({
      where: { code },
      create: { id, name, code, currency: 'USD', timezone: 'UTC' },
      update: { name },
    }).catch(() => { /* may already exist */ })
  }
})

afterAll(async () => {
  for (const id of createdIds) {
    await db.managedSecret.deleteMany({ where: { id } }).catch(() => {})
  }
  await db.managedSecret.deleteMany({ where: { slug: { startsWith: 'test-vault-' } } }).catch(() => {})
  // Restore the key registry: drop test-minted versions and reactivate v1
  await db.encryptionKey.deleteMany({ where: { createdBy: { in: [ADMIN.email, 'system-bootstrap'] }, keyVersion: { gt: 1 } } }).catch(() => {})
  await db.encryptionKey.updateMany({ where: { keyVersion: 1 }, data: { status: 'active', retiredAt: null } }).catch(() => {})
  await db.securityEvent.deleteMany({ where: { email: ADMIN.email } }).catch(() => {})
})

async function mkSecret(slug: string, value: string, propertyId: string | null = PROP_A) {
  const s = await createSecret(ADMIN, {
    name: `Test ${slug}`,
    slug,
    integrationType: 'api-key',
    environment: 'development',
    propertyId,
    description: 'test fixture',
    secretValue: value,
  })
  createdIds.push(s.id)
  return s
}

// ─── 1. Envelope encryption ────────────────────────────────────────

describe('Envelope encryption (AES-256-GCM)', () => {
  test('roundtrip: encrypt → decrypt returns the original value', async () => {
    const provider = new LocalKeyProvider(1)
    const result = await envelopeEncrypt(provider, 'super-secret-api-key-123')
    expect(result.ciphertext).not.toContain('super-secret-api-key-123')
    expect(result.wrappedDek).not.toBe('')
    const decrypted = await envelopeDecrypt(provider, result)
    expect(decrypted).toBe('super-secret-api-key-123')
  })

  test('tamper detection: modified ciphertext fails the GCM auth tag', async () => {
    const provider = new LocalKeyProvider(1)
    const result = await envelopeEncrypt(provider, 'integrity-check-value')
    const tampered = result.ciphertext.slice(0, -1) + (result.ciphertext.endsWith('0') ? '1' : '0')
    expect(
      envelopeDecrypt(provider, { ...result, ciphertext: tampered })
    ).rejects.toThrow()
  })

  test('unique DEK per call: two encryptions of the same value differ', async () => {
    const provider = new LocalKeyProvider(1)
    const a = await envelopeEncrypt(provider, 'same-value')
    const b = await envelopeEncrypt(provider, 'same-value')
    expect(a.ciphertext).not.toBe(b.ciphertext)
    expect(a.wrappedDek).not.toBe(b.wrappedDek)
    expect(a.iv).not.toBe(b.iv)
  })

  test('raw DEK layer: encryptWithDek/decryptWithDek roundtrip + wrong DEK fails', () => {
    const dek1 = generateDek()
    const dek2 = generateDek()
    const { ciphertext, iv, authTag } = encryptWithDek(dek1, 'payload-under-dek')
    expect(decryptWithDek(dek1, ciphertext, iv, authTag)).toBe('payload-under-dek')
    expect(() => decryptWithDek(dek2, ciphertext, iv, authTag)).toThrow()
  })
})

// ─── 2. Master key rotation ────────────────────────────────────────

describe('Master key rotation and revocation', () => {
  test('rotating the master key re-wraps DEKs and preserves decryption', async () => {
    const secret = await mkSecret('test-vault-rotate-kek', 'value-before-kek-rotation')
    const before = await resolveSecretValue('test-vault-rotate-kek', { propertyId: PROP_A, environment: 'development' })
    expect(before).toBe('value-before-kek-rotation')

    const result = await rotateMasterKey({ userId: ADMIN.userId, email: ADMIN.email })
    expect(result.newKeyVersion).toBeGreaterThan(1)
    expect(result.rewrapped).toBeGreaterThan(0)

    const after = await resolveSecretValue('test-vault-rotate-kek', { propertyId: PROP_A, environment: 'development' })
    expect(after).toBe('value-before-kek-rotation')

    const keys = await listKeyVersions()
    expect(keys.some(k => k.keyVersion === result.newKeyVersion && k.status === 'active')).toBe(true)
    expect(keys.find(k => k.keyVersion === 1)?.status).toBe('retired')
  })
})

// ─── 3. Secret versioning / rotation / revocation / expiry ─────────

describe('Secret lifecycle: rotation, revocation, expiry', () => {
  test('rotation: old value becomes unusable, new value resolves', async () => {
    const s = await mkSecret('test-vault-rotate-value', 'old-credential-value')
    await rotateSecret(ADMIN, PROP_A, s.id, 'new-credential-value')

    const current = await resolveSecretValue('test-vault-rotate-value', { propertyId: PROP_A, environment: 'development' })
    expect(current).toBe('new-credential-value')
    const oldVersion = await db.managedSecretVersion.findFirst({
      where: { secretId: s.id, version: 1 },
    })
    expect(oldVersion?.revokedAt).not.toBeNull()
  })

  test('revocation: revoked secret can never be resolved again', async () => {
    const s = await mkSecret('test-vault-revoked', 'credential-to-revoke')
    await revokeSecret(ADMIN, PROP_A, s.id)

    await expect(
      resolveSecretValue('test-vault-revoked', { propertyId: PROP_A, environment: 'development' })
    ).rejects.toThrow(SecretAccessError)
    const v = await verifySecret(ADMIN, PROP_A, s.id)
    expect(v.decryptable).toBe(false)
  })

  test('expiry: expired credentials are refused at resolve time', async () => {
    const s = await mkSecret('test-vault-expired', 'credential-that-expires')
    await db.managedSecret.update({
      where: { id: s.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    })
    await expect(
      resolveSecretValue('test-vault-expired', { propertyId: PROP_A, environment: 'development' })
    ).rejects.toThrow(/expired/i)
  })
})

// ─── 4. Tenant isolation ───────────────────────────────────────────

describe('Multi-tenant isolation', () => {
  test("non-platform actor cannot list another property's secrets", async () => {
    await mkSecret('test-vault-prop-a-secret', 'prop-a-credential', PROP_A)
    const visible = await listSecrets(OTHER_PROPERTY_MANAGER, PROP_B)
    expect(visible.some(s => s.slug.startsWith('test-vault-'))).toBe(false)
  })

  test("non-platform actor cannot read another property's secret detail", async () => {
    const s = await mkSecret('test-vault-cross-tenant', 'prop-a-value', PROP_A)
    let deniedCode = ''
    try {
      await getSecretDetail(OTHER_PROPERTY_MANAGER, PROP_B, s.id)
    } catch (err) {
      deniedCode = err instanceof SecretAccessError ? err.code : 'other'
    }
    expect(deniedCode).toBe('FORBIDDEN_TENANT')
  })

  test('platform-global secrets are metadata-only for non-platform actors on decrypt paths', async () => {
    const s = await mkSecret('test-vault-global-secret', 'global-credential-value', null)
    let deniedCode = ''
    try {
      await getSecretDetail(OTHER_PROPERTY_MANAGER, PROP_B, s.id)
    } catch (err) {
      deniedCode = err instanceof SecretAccessError ? err.code : 'other'
    }
    expect(deniedCode).toBe('FORBIDDEN_ROLE')
  })
})

// ─── 5. Response hygiene ───────────────────────────────────────────

describe('API response hygiene', () => {
  test('serialized secrets NEVER include ciphertext, DEK, or value fields', async () => {
    const s = await mkSecret('test-vault-hygiene', 'never-leak-this-value')
    const list = await listSecrets(ADMIN, PROP_A)
    const item = list.find(x => x.id === s.id)!
    const serialized = JSON.stringify(item)
    expect(serialized).not.toContain('never-leak-this-value')
    expect(serialized).not.toContain('ciphertext')
    expect(serialized).not.toContain('wrappedDek')
    expect(serialized).not.toContain('secretValue')
    const forbidden = ['ciphertext', 'wrappedDek', 'iv', 'authTag', 'secretValue', 'value', 'dek']
    for (const key of Object.keys(item)) {
      expect(forbidden).not.toContain(key)
    }
  })

  test('verify result exposes booleans only — no value material', async () => {
    const s = await mkSecret('test-vault-verify-hygiene', 'verify-hygiene-value')
    const result = await verifySecret(ADMIN, PROP_A, s.id, 'verify-hygiene-value')
    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain('verify-hygiene-value')
    expect(result.matches).toBe(true)
    expect(typeof result.decryptable).toBe('boolean')
  })
})

// ─── 6. Masking / log hygiene ──────────────────────────────────────

describe('Log masking and redaction', () => {
  test('maskSecret never reveals more than 3+2 chars', () => {
    expect(maskSecret('abcdefghijkl')).toBe('abc••••••••kl') // 12 chars → 3+2
    expect(maskSecret('abcdefghij')).toBe('abc••••••••')    // 10 chars → head only
    expect(maskSecret('short')).toBe('••••••')              // ≤6 chars → fully masked
    expect(maskSecret('')).toBe('')
    expect(maskSecret(null)).toBe('')
  })

  test('isSensitiveKey flags credential-bearing keys', () => {
    expect(isSensitiveKey('password')).toBe(true)
    expect(isSensitiveKey('apiKey')).toBe(true)
    expect(isSensitiveKey('api_key')).toBe(true)
    expect(isSensitiveKey('secretValue')).toBe(true)
    expect(isSensitiveKey('wrappedDek')).toBe(true)
    expect(isSensitiveKey('ciphertext')).toBe(true)
    expect(isSensitiveKey('name')).toBe(false)
    expect(isSensitiveKey('environment')).toBe(false)
  })

  test('redactSensitive masks values under sensitive keys (deep)', () => {
    const input = {
      user: 'admin',
      password: 'hunter2-secret',
      nested: { apiKey: 'ak-1234567890', meta: { token: 'tok-abcdef123456', safe: 42 } },
    }
    const out = redactSensitive(input)
    expect(JSON.stringify(out)).not.toContain('hunter2-secret')
    expect(JSON.stringify(out)).not.toContain('ak-1234567890')
    expect(JSON.stringify(out)).not.toContain('tok-abcdef123456')
    expect(out.nested.meta.safe).toBe(42)
    expect(out.user).toBe('admin')
  })

  test('sanitizeErrorMessage strips connection strings, keys and tokens', () => {
    const dirty = 'connect failed: postgresql://postgres:p4ss@db.host.com:5432/db token=ghp_AAAABBBBCCCCDDDD1234 AKIAIOSFODNN7EXAMPLE'
    const clean = sanitizeErrorMessage(dirty)
    expect(clean).not.toContain('p4ss')
    expect(clean).not.toContain('ghp_')
    expect(clean).not.toContain('AKIAIOSFODNN7EXAMPLE')
    expect(clean).toContain('[REDACTED]')
  })

  test('sanitizeErrorMessage clamps length', () => {
    expect(sanitizeErrorMessage('x'.repeat(2000)).length).toBeLessThanOrEqual(501)
  })
})

// ─── 7. Frontend bundle exposure scan ──────────────────────────────

describe('Frontend bundle exposure scan', () => {
  test('client source tree contains no privileged secret values', async () => {
    const secretsInEnv = [
      process.env.JWT_SECRET,
      process.env.ENCRYPTION_KEY,
      process.env.SECRETS_MASTER_KEY,
      process.env.DATABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY,
    ].filter((v): v is string => Boolean(v && v.length > 8))

    const { readdir, readFile, statSync } = await import('fs/promises').then(m => ({ ...m, statSync: null })) as never as typeof import('fs/promises') & object
    const { join } = await import('path')
    const fs = await import('fs')

    const clientPaths = [
      join(process.cwd(), 'src', 'components'),
      join(process.cwd(), 'src', 'app', 'layout.tsx'),
      join(process.cwd(), 'src', 'app', 'page.tsx'),
    ]
    const clientFiles = [join(process.cwd(), 'src', 'lib', 'api.ts'), join(process.cwd(), 'src', 'lib', 'store.ts')]

    async function walk(dir: string) {
      if (fs.statSync(dir).isFile()) { clientFiles.push(dir); return }
      for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
        await walk(join(dir, entry.name))
      }
    }
    for (const p of clientPaths) await walk(p).catch(() => {})

    let scanned = 0
    for (const file of clientFiles) {
      if (!/\.(tsx?|js|jsx)$/.test(file)) continue
      const content = await readFile(file, 'utf8').catch(() => '')
      scanned++
      for (const secret of secretsInEnv) {
        expect(
          content.includes(secret),
          `LEAK: ${file} contains a configured secret value`
        ).toBe(false)
      }
    }
    expect(scanned).toBeGreaterThan(50)
  })

  test('the vault library is never imported from a client component', async () => {
    const { readdir, readFile } = await import('fs/promises')
    const { join } = await import('path')
    const offenders: string[] = []
    async function walk(dir: string) {
      for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
        const full = join(dir, entry.name)
        if (entry.isDirectory()) { await walk(full); continue }
        if (!/\.(tsx?|jsx?)$/.test(entry.name)) continue
        const content = await readFile(full, 'utf8').catch(() => '')
        if (content.includes("'use client'") && content.includes('@/lib/secrets')) {
          offenders.push(full)
        }
      }
    }
    await walk(join(process.cwd(), 'src'))
    expect(offenders).toEqual([])
  })
})

// ─── 8. Privilege boundaries ───────────────────────────────────────

describe('Privilege boundaries', () => {
  test('hard delete requires super-admin — plain admins are refused', async () => {
    const s = await mkSecret('test-vault-del-guard', 'delete-guard-value')
    let refused = false
    try {
      await deleteSecret(ADMIN, PROP_A, s.id)
    } catch (err) {
      refused = err instanceof SecretAccessError && err.code === 'FORBIDDEN_ROLE'
    }
    expect(refused).toBe(true)
    const still = await db.managedSecret.findUnique({ where: { id: s.id } })
    expect(still).not.toBeNull()
  })

  test('resolveSecretValue audits every service consumption', async () => {
    await mkSecret('test-vault-audit-access', 'audited-consumption-value')
    await resolveSecretValue('test-vault-audit-access', { propertyId: PROP_A, environment: 'development' })
    const row = await db.managedSecret.findFirst({ where: { slug: 'test-vault-audit-access' } })
    expect(row?.accessCount).toBeGreaterThanOrEqual(1)
    expect(row?.lastAccessedAt).not.toBeNull()
    const logs = await db.secretAccessLog.findMany({
      where: { action: 'access', success: true },
      orderBy: { createdAt: 'desc' },
      take: 5,
    })
    expect(logs.length).toBeGreaterThan(0)
  })
})
