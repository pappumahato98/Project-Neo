/**
 * AES-256-GCM encryption for sensitive data at rest (e.g., CBMS credentials, API keys).
 *
 * Uses ENCRYPTION_KEY env var (must be 64-char hex = 32 bytes).
 * In production, this MUST be set. In dev, a derived key from JWT_SECRET is used as fallback.
 *
 * Format of encrypted values: `enc:v1:<iv_hex>:<ciphertext_hex>:<authTag_hex>`
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'

const ALGORITHM = 'aes-256-gcm'
const IV_LENGTH = 12   // 96-bit IV for GCM
const TAG_LENGTH = 16  // 128-bit auth tag
const PREFIX = 'enc:v1:'

/**
 * Lazily resolved encryption key (32 bytes). Cached after first access.
 */
let _cachedKey: Buffer | null = null

/**
 * Get or derive the encryption key (32 bytes).
 * Priority: ENCRYPTION_KEY env var → derived from JWT_SECRET → throw in production.
 */
function getEncryptionKey(): Buffer {
  if (_cachedKey) return _cachedKey

  const envKey = process.env.ENCRYPTION_KEY
  if (envKey) {
    if (envKey.length !== 64 || !/^[0-9a-f]{64}$/.test(envKey)) {
      throw new Error('ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes)')
    }
    _cachedKey = Buffer.from(envKey, 'hex')
    return _cachedKey
  }

  // Derive from JWT_SECRET (not ideal but better than nothing in dev)
  const jwtSecret = process.env.JWT_SECRET
  if (jwtSecret && process.env.NODE_ENV !== 'production') {
    // Simple HKDF-like derivation: SHA-256 of "meridian-enc:" + jwtSecret
    _cachedKey = createHash('sha256').update('meridian-enc:' + jwtSecret).digest()
    return _cachedKey
  }

  throw new Error(
    'ENCRYPTION_KEY is not set. Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'
  )
}

/**
 * Encrypt a plaintext string using AES-256-GCM.
 * Returns a string in format: `enc:v1:<iv>:<ciphertext>:<authTag>` (all hex).
 */
export function encrypt(plaintext: string): string {
  const key = getEncryptionKey()
  const iv = randomBytes(IV_LENGTH)
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH })

  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ])
  const authTag = cipher.getAuthTag()

  return `${PREFIX}${iv.toString('hex')}:${encrypted.toString('hex')}:${authTag.toString('hex')}`
}

/**
 * Decrypt a value encrypted by `encrypt()`.
 * If the value doesn't start with the encryption prefix, returns it as-is (plaintext passthrough).
 * This allows gradual migration of existing plaintext values.
 */
export function decrypt(encryptedValue: string): string {
  // Passthrough for non-encrypted values (migration support)
  if (!encryptedValue.startsWith(PREFIX)) {
    return encryptedValue
  }

  const key = getEncryptionKey()
  const parts = encryptedValue.slice(PREFIX.length).split(':')
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted value format')
  }

  const [ivHex, ciphertextHex, authTagHex] = parts
  const iv = Buffer.from(ivHex, 'hex')
  const ciphertext = Buffer.from(ciphertextHex, 'hex')
  const authTag = Buffer.from(authTagHex, 'hex')

  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH })
  decipher.setAuthTag(authTag)

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ])

  return decrypted.toString('utf8')
}

/**
 * Check if a value is encrypted (starts with our prefix).
 */
export function isEncrypted(value: string): boolean {
  return value.startsWith(PREFIX)
}

/**
 * Encrypt a value only if it's not already encrypted.
 * Useful for saving settings — encrypts plaintext, leaves already-encrypted values alone.
 */
export function encryptIfNeeded(value: string): string {
  return isEncrypted(value) ? value : encrypt(value)
}
