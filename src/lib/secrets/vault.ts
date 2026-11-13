/**
 * Vault — internal consumer API for backend services.
 *
 * USAGE (server-side only — NEVER import from client components):
 *   import { vault } from '@/lib/secrets'
 *   const smtpPassword = await vault.get('smtp-password', { purpose: 'email-service' })
 *   const otaKey = await vault.get('ota-channel-api-key', { propertyId, purpose: 'channel-sync' })
 *
 * Every call is:
 *   • envelope-decrypted (AWS KMS / local KEK)
 *   • gated on status (revoked/expired secrets THROW)
 *   • audited (SecretAccessLog + suspicious-access alerting)
 *
 * FALLBACK: when a slug is NOT in the vault, an env var fallback can be
 * configured per call site (opt-in) so legacy deployments keep working
 * during incremental migration to the vault.
 */

import { resolveSecretValue, SecretAccessError, type ActorContext } from './service'

export interface VaultGetOptions {
  environment?: string
  /** Tenant scope — must match the secret's propertyId (null for global). */
  propertyId?: string | null
  /** What this value is used for (appears in the audit trail). */
  purpose?: string
  /** Identifies the calling service in audit logs. */
  actor?: ActorContext
  /** Env var name checked when the slug is missing from the vault. */
  envFallback?: string
}

export const vault = {
  /** Retrieve and decrypt a secret value by slug. Audited. Server-only. */
  async get(slug: string, options: VaultGetOptions = {}): Promise<string> {
    try {
      return await resolveSecretValue(slug, options)
    } catch (err) {
      if (err instanceof SecretAccessError && err.code === 'NOT_FOUND' && options.envFallback) {
        const envVal = process.env[options.envFallback]
        if (envVal) return envVal
      }
      throw err
    }
  },

  /** Like get(), but returns null instead of throwing for optional integrations. */
  async tryGet(slug: string, options: VaultGetOptions = {}): Promise<string | null> {
    try {
      return await resolveSecretValue(slug, options)
    } catch {
      if (options.envFallback && process.env[options.envFallback]) {
        return process.env[options.envFallback]!
      }
      return null
    }
  },
}

export { SecretAccessError } from './service'
export type { ActorContext } from './service'
