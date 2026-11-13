/**
 * Keyring — master key (KEK) registry and rotation.
 *
 * Bridges the EncryptionKey DB table with the active KeyProvider:
 *   • Chooses AWS KMS when configured (AWS_KMS_KEY_ARN + region), else local.
 *   • Auto-registers keyVersion 1 on first use (bootstrapping).
 *   • rotateMasterKey() creates a NEW key version and RE-WRAPS every active
 *     DEK: unwrap with the old KEK → wrap with the new KEK. Ciphertext rows
 *     are untouched (that's the point of envelope encryption).
 *   • retireKeyVersion() marks an old version retired — unwrap continues to
 *     work for stragglers until rewrap completes; compromised keys are
 *     REFUSED (canUnwrap=false) which makes their secrets undecryptable
 *     until re-encrypted.
 *
 * The provider is resolved lazily and cached; the DB is the source of truth
 * for which keyVersion is active.
 */

import { db } from '@/lib/db'
import { logSecurityEvent } from '@/lib/security/audit'
import type { KeyProvider } from './envelope'
import { LocalKeyProvider, localKeyFingerprint, resetLocalKeyringCache } from './providers/local'
import { AwsKmsProvider, getAwsVaultConfig, invalidateAwsUnwrapCache } from './providers/aws'

export type KeyringStatus = 'active' | 'retired' | 'compromised'

let _provider: KeyProvider | null = null
let _providerKeyVersion: number | null = null

/** Resolve the active KeyProvider (AWS KMS if configured, else local). */
export async function getActiveProvider(): Promise<KeyProvider> {
  const activeRow = await getActiveKeyRow()
  const activeVersion = activeRow?.keyVersion ?? 1
  if (_provider && _providerKeyVersion === activeVersion) return _provider

  const awsConfig = getAwsVaultConfig()
  let provider: KeyProvider
  if (awsConfig) {
    provider = new AwsKmsProvider(awsConfig, activeVersion)
  } else {
    provider = new LocalKeyProvider(activeVersion)
  }
  _provider = provider
  _providerKeyVersion = activeVersion
  return provider
}

/** The DB row for the active master key, bootstrapping/minting if needed. */
export async function getActiveKeyRow(): Promise<{
  id: string
  keyVersion: number
  provider: string
  masterKeyRef: string
  status: string
} | null> {
  const active = await db.encryptionKey.findFirst({
    where: { status: 'active' },
    orderBy: { keyVersion: 'desc' },
  })
  if (active) return active

  // No active key — mint the NEXT version (never reuse a retired/compromised
  // version number; recovering from "everything retired" states).
  const latest = await db.encryptionKey.findFirst({ orderBy: { keyVersion: 'desc' } })
  const nextVersion = (latest?.keyVersion ?? 0) + 1
  const awsConfig = getAwsVaultConfig()
  const provider = awsConfig ? 'aws-kms' : 'local'
  const masterKeyRef = awsConfig ? awsConfig.kmsKeyArn : localKeyFingerprint(nextVersion)
  try {
    return await db.encryptionKey.create({
      data: {
        keyVersion: nextVersion,
        provider,
        masterKeyRef,
        status: 'active',
        createdBy: 'system-bootstrap',
      },
    })
  } catch {
    // Race on concurrent bootstrap — read the winner
    return db.encryptionKey.findFirst({
      where: { status: 'active' },
      orderBy: { keyVersion: 'desc' },
    })
  }
}

/** All registered master keys (for the admin console — never material). */
export async function listKeyVersions(): Promise<
  Array<{ id: string; keyVersion: number; provider: string; masterKeyRef: string; status: KeyringStatus | string; activatedAt: Date; retiredAt: Date | null; createdBy: string; wrappedVersions: number }>
> {
  const rows = await db.encryptionKey.findMany({ orderBy: { keyVersion: 'desc' } })
  const counts = await db.managedSecretVersion.groupBy({
    by: ['keyVersion'],
    _count: { keyVersion: true },
  })
  const countMap = new Map(counts.map((c) => [c.keyVersion, c._count.keyVersion]))
  return rows.map((r) => ({
    id: r.id,
    keyVersion: r.keyVersion,
    provider: r.provider,
    masterKeyRef: r.provider === 'aws-kms' ? r.masterKeyRef : `local:fingerprint:${r.masterKeyRef.slice(0, 12)}…`,
    status: r.status as KeyringStatus,
    activatedAt: r.activatedAt,
    retiredAt: r.retiredAt,
    createdBy: r.createdBy,
    wrappedVersions: countMap.get(r.keyVersion) ?? 0,
  }))
}

/**
 * Rotate the master key: register a new keyVersion and re-wrap every
 * non-revoked DEK. Returns the new version and how many rows were re-wrapped.
 * Old version is RETIRED (still usable for any stragglers, then can be
 * compromised-blocked via revokeKeyVersion once counts hit zero).
 */
export async function rotateMasterKey(actor: { userId: string; email: string }): Promise<{
  newKeyVersion: number
  rewrapped: number
  provider: string
}> {
  const activeRow = await getActiveKeyRow()
  if (!activeRow) throw new Error('No active master key found')
  const oldVersion = activeRow.keyVersion
  const newVersion = oldVersion + 1

  // 1. Register the new key version
  await db.encryptionKey.create({
    data: {
      keyVersion: newVersion,
      provider: activeRow.provider,
      masterKeyRef: activeRow.provider === 'aws-kms' ? activeRow.masterKeyRef : localKeyFingerprint(newVersion),
      status: 'active',
      createdBy: actor.email,
    },
  })

  // 2. Point the active provider at the new version
  resetProviderCache()
  resetLocalKeyringCache()
  invalidateAwsUnwrapCache()
  const newProvider = await getActiveProvider()

  // 3. Re-wrap every active DEK
  const activeVersions = await db.managedSecretVersion.findMany({
    where: { keyVersion: oldVersion, revokedAt: null },
  })
  let rewrapped = 0
  for (const v of activeVersions) {
    try {
      const oldProvider: KeyProvider =
        activeRow.provider === 'aws-kms'
          ? new AwsKmsProvider(getAwsVaultConfig()!, oldVersion)
          : new LocalKeyProvider(oldVersion)
      const dek = await oldProvider.unwrapDek(v.wrappedDek, oldVersion)
      const { wrapped } = await newProvider.wrapDek(dek, newVersion)
      dek.fill(0)
      await db.managedSecretVersion.update({
        where: { id: v.id },
        data: { wrappedDek: wrapped, keyVersion: newVersion },
      })
      rewrapped++
    } catch (err) {
      // Individual failure must not abort the whole rotation
      console.error(`[vault] master-key rotation: failed to re-wrap version row ${v.id}:`, err instanceof Error ? err.message : err)
    }
  }

  // 4. Retire the old version
  await db.encryptionKey.update({
    where: { keyVersion: oldVersion },
    data: { status: 'retired', retiredAt: new Date() },
  })

  logSecurityEvent({
    type: 'master_key_rotated',
    level: 'critical',
    userId: actor.userId,
    email: actor.email,
    details: `Master key v${oldVersion} → v${newVersion}; ${rewrapped}/${activeVersions.length} DEKs re-wrapped`,
  })

  return { newKeyVersion: newVersion, rewrapped, provider: activeRow.provider }
}

/**
 * Mark a key version compromised: REFUSES future unwraps. Secrets still
 * wrapped with it become undecryptable — re-encrypt them first (rotate each
 * secret) before revoking, or accept the loss for emergency containment.
 */
export async function revokeKeyVersion(keyVersion: number, actor: { userId: string; email: string }): Promise<{ ok: boolean; message: string }> {
  const row = await db.encryptionKey.findUnique({ where: { keyVersion } })
  if (!row) return { ok: false, message: 'Key version not found' }
  if (row.status === 'active') return { ok: false, message: 'Cannot revoke the ACTIVE key — rotate to a new version first' }

  const stillWrapping = await db.managedSecretVersion.count({
    where: { keyVersion, revokedAt: null },
  })
  if (stillWrapping > 0) {
    return {
      ok: false,
      message: `${stillWrapping} active secret version(s) still use key v${keyVersion}. Rotate those secrets (or the master key) before revoking.`,
    }
  }

  await db.encryptionKey.update({
    where: { keyVersion },
    data: { status: 'compromised', retiredAt: row.retiredAt ?? new Date() },
  })
  resetProviderCache()
  invalidateAwsUnwrapCache()
  logSecurityEvent({
    type: 'master_key_revoked',
    level: 'critical',
    userId: actor.userId,
    email: actor.email,
    details: `Master key v${keyVersion} marked COMPROMISED — unwrap refused from now on`,
  })
  return { ok: true, message: `Key v${keyVersion} revoked — it can no longer decrypt anything` }
}

/** Invalidate the cached provider (called after rotation/status changes). */
export function resetProviderCache(): void {
  _provider = null
  _providerKeyVersion = null
}
