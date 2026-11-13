/**
 * Local development master-key provider.
 *
 * Key material source: SECRETS_MASTER_KEY env var (64 hex chars = 32 bytes).
 * Falls back to a derivation from ENCRYPTION_KEY / JWT_SECRET in development
 * ONLY (with a loud warning); production always throws when unset — there the
 * AWS KMS provider is expected instead.
 *
 * The DB-side EncryptionKey registry tracks keyVersion + a fingerprint of the
 * material; the material itself stays in the environment (keys and data are
 * stored separately).
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'
import { keyFingerprint, type KeyProvider, type WrappedDek } from '../envelope'

const LOCAL_KEY_VERSIONS: Record<number, string | undefined> = {}
let _materialCache: Map<number, Buffer> | null = null

function deriveMaterial(version: number): Buffer {
  const primary = process.env.SECRETS_MASTER_KEY
  if (primary && /^[0-9a-f]{64}$/i.test(primary)) {
    if (version === 1) return Buffer.from(primary, 'hex')
    // Deterministic per-version derivation for locally rotated dev keys
    return createHash('sha256')
      .update('meridian-local-kek:v')
      .update(String(version))
      .update(':')
      .update(primary)
      .digest()
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'SECRETS_MASTER_KEY is not set. In production, configure AWS KMS ' +
      '(AWS_KMS_KEY_ARN) or set SECRETS_MASTER_KEY from your secret manager. ' +
      'Refusing to run the vault with a derived/fallback key.'
    )
  }

  // Dev-only fallback chain (never production)
  const base = process.env.ENCRYPTION_KEY || process.env.JWT_SECRET
  if (!base) {
    // Ephemeral random key — vault data won't survive restart, which is
    // acceptable for a cold dev sandbox but loudly flagged.
    console.warn('[vault] ⚠️  SECRETS_MASTER_KEY not set — using EPHEMERAL random key (dev). Secrets will not decrypt after restart!')
    return randomBytes(32)
  }
  console.warn('[vault] ⚠️  SECRETS_MASTER_KEY not set — deriving dev key from ENCRYPTION_KEY/JWT_SECRET. Set SECRETS_MASTER_KEY for stable dev encryption.')
  return createHash('sha256').update(`meridian-dev-kek:v${version}:`).update(base).digest()
}

function materialFor(version: number): Buffer {
  if (!_materialCache) _materialCache = new Map()
  const cached = _materialCache.get(version)
  if (cached) return cached
  const material = deriveMaterial(version)
  _materialCache.set(version, material)
  return material
}

/** Fingerprint of the local KEK material for a version (safe to persist). */
export function localKeyFingerprint(version: number): string {
  return keyFingerprint(materialFor(version))
}

/** Reset caches (used by tests when rotating env material). */
export function resetLocalKeyringCache(): void {
  _materialCache = null
}

export class LocalKeyProvider implements KeyProvider {
  readonly name = 'local' as const

  constructor(private readonly _activeVersion: number = 1) {}

  get activeKeyVersion(): number {
    return this._activeVersion
  }

  async wrapDek(dek: Buffer, keyVersion: number): Promise<WrappedDek> {
    const kek = materialFor(keyVersion)
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', kek, iv, { authTagLength: 16 })
    const wrapped = Buffer.concat([cipher.update(dek), cipher.final()])
    const tag = cipher.getAuthTag()
    // Format: iv:tag:ciphertext (hex) — self-describing for unwrap
    return {
      wrapped: `${iv.toString('hex')}:${tag.toString('hex')}:${wrapped.toString('hex')}`,
      keyVersion,
    }
  }

  async unwrapDek(wrapped: string, keyVersion: number): Promise<Buffer> {
    const parts = wrapped.split(':')
    if (parts.length !== 3) throw new Error('Corrupt wrapped DEK (local format)')
    const [ivHex, tagHex, ctHex] = parts
    const kek = materialFor(keyVersion)
    const decipher = createDecipheriv('aes-256-gcm', kek, Buffer.from(ivHex, 'hex'), { authTagLength: 16 })
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'))
    const dek = Buffer.concat([decipher.update(Buffer.from(ctHex, 'hex')), decipher.final()])
    if (dek.length !== 32) throw new Error('Unwrapped DEK has wrong length')
    return dek
  }

  canUnwrap(_keyVersion: number): boolean {
    return true
  }
}
