/**
 * Envelope Encryption — AES-256-GCM with per-version Data Encryption Keys.
 *
 * ─── Architecture ─────────────────────────────────────────────────────
 *   plaintext ──AES-256-GCM(DEK)──► ciphertext + iv + authTag
 *   DEK (32B)  ──KEK wrap─────────► wrappedDek          (KEK = master key)
 *
 * The KEK ("master key") NEVER lives in the database:
 *   • production  → AWS KMS key (material never leaves KMS; wrap/unwrap via
 *                   KMS Encrypt/Decrypt API calls, IAM-role authenticated)
 *   • development → SECRETS_MASTER_KEY env var (64 hex chars)
 *
 * Each ManagedSecretVersion row stores: ciphertext, iv, authTag, wrappedDek,
 * and the keyVersion of the KEK that wrapped its DEK. Rotating the master key
 * re-wraps DEKs WITHOUT touching the ciphertext (O(versions) KMS ops).
 *
 * SECURITY PROPERTIES
 *   • AES-256-GCM: authenticated encryption — tampering breaks the tag.
 *   • Unique 96-bit random IV per encryption (NIST SP 800-38D).
 *   • Unique DEK per secret version — compromise of one version's DEK never
 *     exposes another version or another secret.
 *   • Key material and encrypted data are stored separately (KEK in
 *     KMS/env, DEK wrapped, ciphertext in DB).
 */

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'crypto'

const GCM_IV_LENGTH = 12 // 96-bit IV (NIST recommendation for GCM)
const GCM_TAG_LENGTH = 16 // 128-bit auth tag
const DEK_LENGTH = 32 // 256-bit data encryption key

/** A wrapped data-encryption-key plus the KEK version that wrapped it. */
export interface WrappedDek {
  wrapped: string // hex (local) or base64 (aws-kms)
  keyVersion: number
}

/** Result of encrypting one secret value with a freshly generated DEK. */
export interface EnvelopeEncryptionResult {
  ciphertext: string // hex
  iv: string // hex
  authTag: string // hex
  wrappedDek: string
  keyVersion: number
}

/** Interface implemented by master-key providers (local env / AWS KMS). */
export interface KeyProvider {
  readonly name: 'local' | 'aws-kms'
  /** Active key version managed by the provider (used for new wraps). */
  readonly activeKeyVersion: number
  /** Wrap a raw DEK with the KEK of the given version. */
  wrapDek(dek: Buffer, keyVersion: number): Promise<WrappedDek>
  /** Unwrap a DEK previously wrapped with the KEK of the given version. */
  unwrapDek(wrapped: string, keyVersion: number): Promise<Buffer>
  /** True when the provider can serve the given key version. */
  canUnwrap(keyVersion: number): boolean
}

// ─── DEK generation ────────────────────────────────────────────────

/** Generate a cryptographically random 256-bit data encryption key. */
export function generateDek(): Buffer {
  return randomBytes(DEK_LENGTH)
}

// ─── Payload encryption (DEK as the key) ───────────────────────────

/** Encrypt plaintext with a DEK using AES-256-GCM. */
export function encryptWithDek(
  dek: Buffer,
  plaintext: string
): { ciphertext: string; iv: string; authTag: string } {
  if (dek.length !== DEK_LENGTH) {
    throw new Error(`Invalid DEK length: expected ${DEK_LENGTH} bytes, got ${dek.length}`)
  }
  const iv = randomBytes(GCM_IV_LENGTH)
  const cipher = createCipheriv('aes-256-gcm', dek, iv, { authTagLength: GCM_TAG_LENGTH })
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return {
    ciphertext: encrypted.toString('hex'),
    iv: iv.toString('hex'),
    authTag: cipher.getAuthTag().toString('hex'),
  }
}

/** Decrypt AES-256-GCM payload with a DEK. Throws if the tag fails (tampered). */
export function decryptWithDek(
  dek: Buffer,
  ciphertextHex: string,
  ivHex: string,
  authTagHex: string
): string {
  if (dek.length !== DEK_LENGTH) {
    throw new Error(`Invalid DEK length: expected ${DEK_LENGTH} bytes, got ${dek.length}`)
  }
  const iv = Buffer.from(ivHex, 'hex')
  const authTag = Buffer.from(authTagHex, 'hex')
  const ciphertext = Buffer.from(ciphertextHex, 'hex')
  if (iv.length !== GCM_IV_LENGTH) throw new Error('Invalid IV length')
  if (authTag.length !== GCM_TAG_LENGTH) throw new Error('Invalid auth tag length')

  const decipher = createDecipheriv('aes-256-gcm', dek, iv, { authTagLength: GCM_TAG_LENGTH })
  decipher.setAuthTag(authTag)
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()])
  return decrypted.toString('utf8')
}

// ─── Full envelope operations ──────────────────────────────────────

/** Encrypt a secret value under a master-key provider (envelope encryption). */
export async function envelopeEncrypt(
  provider: KeyProvider,
  plaintext: string
): Promise<EnvelopeEncryptionResult> {
  const dek = generateDek()
  const { ciphertext, iv, authTag } = encryptWithDek(dek, plaintext)
  const { wrapped, keyVersion } = await provider.wrapDek(dek, provider.activeKeyVersion)
  // Zero out is best-effort — reduces exposure in heap dumps.
  dek.fill(0)
  return { ciphertext, iv, authTag, wrappedDek: wrapped, keyVersion }
}

/** Decrypt an envelope-encrypted secret value. Throws on tamper/unwrap failure. */
export async function envelopeDecrypt(
  provider: KeyProvider,
  version: {
    ciphertext: string
    iv: string
    authTag: string
    wrappedDek: string
    keyVersion: number
  }
): Promise<string> {
  const dek = await provider.unwrapDek(version.wrappedDek, version.keyVersion)
  try {
    return decryptWithDek(dek, version.ciphertext, version.iv, version.authTag)
  } finally {
    dek.fill(0)
  }
}

// ─── Integrity / non-secret utilities ──────────────────────────────

/** SHA-256 fingerprint of key material — safe to store (not reversible to key use). */
export function keyFingerprint(material: Buffer): string {
  return createHash('sha256').update('meridian-keyring-fp:').update(material).digest('hex').slice(0, 32)
}

/** Timing-safe comparison of two hex strings (key ref validation). */
export function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  if (ba.length !== bb.length) return false
  return timingSafeEqual(ba, bb)
}
