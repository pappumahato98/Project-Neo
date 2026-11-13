/**
 * AWS KMS master-key provider + AWS Secrets Manager mirror.
 *
 * PRODUCTION MODE — activated when these env vars are present:
 *   AWS_KMS_KEY_ARN          KMS key ARN used to wrap/unwrap DEKs
 *   AWS_REGION               (or AWS_DEFAULT_REGION)
 *   AWS_SECRETS_MANAGER_PREFIX  optional — when set, every secret version is
 *                             also mirrored (as the envelope-encrypted blob)
 *                             to AWS Secrets Manager for disaster recovery.
 *
 * CREDENTIALS (never permanent access keys in env when avoidable):
 *   The AWS SDK default credential chain is used, which prefers:
 *     1. ECS/EC2 instance IAM roles / EKS IRSA (temporary credentials)
 *     2. Web identity / SSO tokens
 *     3. Shared config / env keys — LAST RESORT for local testing only
 *   Production deployments should attach an IAM role (see
 *   docs/SECRETS_MANAGEMENT.md for the least-privilege policy).
 *
 * COST NOTE (free-tier friendly):
 *   • KMS: 20,000 requests/month free (always-free tier) — re-wrap only on
 *     rotation; unwraps are cached in-memory with a short TTL.
 *   • Secrets Manager is OPTIONAL ($0.40/secret/mo after 30-day trial) —
 *     enabled only when AWS_SECRETS_MANAGER_PREFIX is set.
 *
 * The KMS provider implements envelope encryption natively: the DEK is
 * encrypted by KMS (Encrypt) and decrypted by KMS (Decrypt). Key material
 * never leaves KMS.
 */

import type { KeyProvider, WrappedDek } from '../envelope'

// ─── Configuration detection ───────────────────────────────────────

export interface AwsVaultConfig {
  kmsKeyArn: string
  region: string
  secretsManagerPrefix?: string
}

export function getAwsVaultConfig(): AwsVaultConfig | null {
  const kmsKeyArn = process.env.AWS_KMS_KEY_ARN
  const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION
  if (!kmsKeyArn || !region) return null
  return {
    kmsKeyArn,
    region,
    secretsManagerPrefix: process.env.AWS_SECRETS_MANAGER_PREFIX || undefined,
  }
}

/** True when AWS KMS mode is configured (env vars present). */
export function isAwsKmsConfigured(): boolean {
  return getAwsVaultConfig() !== null
}

// ─── Lazy SDK loading ──────────────────────────────────────────────
// The SDK is imported dynamically so that:
//   1. Cold-start cost is paid only when AWS mode is actually used.
//   2. A missing/broken SDK install degrades gracefully to local mode.

type KMSClient = import('@aws-sdk/client-kms').KMSClient
type SMClient = import('@aws-sdk/client-secrets-manager').SecretsManagerClient

let _kms: KMSClient | null = null
let _sm: SMClient | null = null

async function getKmsClient(region: string): Promise<KMSClient> {
  if (_kms) return _kms
  const { KMSClient } = await import('@aws-sdk/client-kms')
  _kms = new KMSClient({ region })
  return _kms
}

async function getSmClient(region: string): Promise<SMClient> {
  if (_sm) return _sm
  const { SecretsManagerClient } = await import('@aws-sdk/client-secrets-manager')
  _sm = new SecretsManagerClient({ region })
  return _sm
}

// ─── DEK unwrap cache (bounded, short TTL) ─────────────────────────
// Avoids a KMS Decrypt call per access; 5-minute TTL balances cost
// against revocation propagation delay.

const UNWRAP_CACHE_TTL_MS = 5 * 60 * 1000
const UNWRAP_CACHE_MAX = 128
const _unwrapCache = new Map<string, { dek: Buffer; expiresAt: number }>()

function cacheKey(wrapped: string, keyVersion: number): string {
  return `${keyVersion}:${wrapped}`
}

function cacheGet(wrapped: string, keyVersion: number): Buffer | null {
  const hit = _unwrapCache.get(cacheKey(wrapped, keyVersion))
  if (!hit) return null
  if (Date.now() > hit.expiresAt) {
    _unwrapCache.delete(cacheKey(wrapped, keyVersion))
    return null
  }
  return hit.dek
}

function cachePut(wrapped: string, keyVersion: number, dek: Buffer): void {
  if (_unwrapCache.size >= UNWRAP_CACHE_MAX) {
    // Evict the oldest entry (Map preserves insertion order)
    const oldest = _unwrapCache.keys().next().value
    if (oldest !== undefined) _unwrapCache.delete(oldest)
  }
  _unwrapCache.set(cacheKey(wrapped, keyVersion), { dek, expiresAt: Date.now() + UNWRAP_CACHE_TTL_MS })
}

/** Invalidate cached unwrapped DEKs (called on revoke/rotate for defense in depth). */
export function invalidateAwsUnwrapCache(): void {
  _unwrapCache.clear()
}

// ─── KMS provider ──────────────────────────────────────────────────

export class AwsKmsProvider implements KeyProvider {
  readonly name = 'aws-kms' as const
  constructor(
    private readonly config: AwsVaultConfig,
    private readonly _activeVersion: number
  ) {}

  get activeKeyVersion(): number {
    return this._activeVersion
  }

  async wrapDek(dek: Buffer, _keyVersion: number): Promise<WrappedDek> {
    const { EncryptCommand } = await import('@aws-sdk/client-kms')
    const client = await getKmsClient(this.config.region)
    const result = await client.send(
      new EncryptCommand({
        KeyId: this.config.kmsKeyArn,
        Plaintext: dek,
        // EncryptionContext binds the wrap to THIS vault — a blob wrapped for
        // another purpose cannot be decrypted here (confused-deputy defense).
        EncryptionContext: { app: 'meridian-pms-vault', use: 'dek-wrap' },
      })
    )
    if (!result.CiphertextBlob) throw new Error('KMS Encrypt returned no ciphertext')
    return {
      wrapped: Buffer.from(result.CiphertextBlob).toString('base64'),
      keyVersion: this._activeVersion,
    }
  }

  async unwrapDek(wrapped: string, keyVersion: number): Promise<Buffer> {
    const cached = cacheGet(wrapped, keyVersion)
    if (cached) return cached

    const { DecryptCommand } = await import('@aws-sdk/client-kms')
    const client = await getKmsClient(this.config.region)
    const result = await client.send(
      new DecryptCommand({
        CiphertextBlob: Buffer.from(wrapped, 'base64'),
        // KeyId omitted — KMS infers from the blob; EncryptionContext must match
        EncryptionContext: { app: 'meridian-pms-vault', use: 'dek-wrap' },
      })
    )
    if (!result.Plaintext) throw new Error('KMS Decrypt returned no plaintext')
    const dek = Buffer.from(result.Plaintext)
    if (dek.length !== 32) throw new Error('KMS-decrypted DEK has wrong length')
    cachePut(wrapped, keyVersion, dek)
    return dek
  }

  canUnwrap(_keyVersion: number): boolean {
    return true
  }
}

// ─── AWS Secrets Manager mirror (optional DR layer) ────────────────

/**
 * Mirror an envelope-encrypted secret version to AWS Secrets Manager.
 * The stored value is OUR ciphertext blob (not plaintext) — AWS never sees
 * the secret value, preserving our envelope encryption + tenant isolation.
 * Restores are possible via the KMS-encrypted blob in DR scenarios.
 */
export async function mirrorToSecretsManager(params: {
  secretId: string
  versionPayload: Record<string, unknown>
}): Promise<boolean> {
  const config = getAwsVaultConfig()
  if (!config?.secretsManagerPrefix) return false
  try {
    const { PutSecretValueCommand, CreateSecretCommand, UpdateSecretCommand } =
      await import('@aws-sdk/client-secrets-manager')
    const client = await getSmClient(config.region)
    const name = `${config.secretsManagerPrefix}/${params.secretId}`
    const payload = JSON.stringify(params.versionPayload)
    try {
      await client.send(new PutSecretValueCommand({ SecretId: name, SecretString: payload }))
    } catch (err: unknown) {
      const code = (err as { name?: string })?.name
      if (code === 'ResourceNotFoundException') {
        await client.send(
          new CreateSecretCommand({
            Name: name,
            SecretString: payload,
            Description: 'Meridian PMS vault mirror (envelope-encrypted blob — value is not plaintext)',
            Tags: [{ Key: 'app', Value: 'meridian-pms' }, { Key: 'purpose', Value: 'vault-mirror' }],
          })
        )
      } else if (code === 'InvalidRequestException') {
        // Secret exists in a weird state — try updating then putting
        await client.send(new UpdateSecretCommand({ SecretId: name, SecretString: payload }))
      } else {
        throw err
      }
    }
    return true
  } catch (err) {
    console.error('[vault] AWS Secrets Manager mirror failed:', err instanceof Error ? err.message : err)
    return false
  }
}

/** Delete the mirror of a secret from AWS Secrets Manager (called on hard delete). */
export async function deleteSecretsManagerMirror(secretId: string): Promise<boolean> {
  const config = getAwsVaultConfig()
  if (!config?.secretsManagerPrefix) return false
  try {
    const { DeleteSecretCommand } = await import('@aws-sdk/client-secrets-manager')
    const client = await getSmClient(config.region)
    await client.send(
      new DeleteSecretCommand({
        SecretId: `${config.secretsManagerPrefix}/${secretId}`,
        ForceDeleteWithoutRecovery: false, // 30-day recovery window
      })
    )
    return true
  } catch (err: unknown) {
    if ((err as { name?: string })?.name === 'ResourceNotFoundException') return true
    console.error('[vault] AWS Secrets Manager mirror delete failed:', err instanceof Error ? err.message : err)
    return false
  }
}
