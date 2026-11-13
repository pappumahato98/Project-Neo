/**
 * Secret Management library — barrel.
 *
 * SERVER-ONLY. This module (and everything it re-exports) uses Prisma and
 * raw crypto — importing it from a client component will fail the build.
 * Internal consumers should use `vault` (see vault.ts).
 */

export { vault, type VaultGetOptions } from './vault'
export {
  SecretAccessError,
  listSecrets,
  createSecret,
  getSecretDetail,
  rotateSecret,
  revokeSecret,
  deleteSecret,
  updateSecretMetadata,
  verifySecret,
  resolveSecretValue,
  getSecretStats,
  SECRET_STATUSES,
  SECRET_ENVIRONMENTS,
  INTEGRATION_TYPES,
  type ActorContext,
  type SecretListItem,
  type SecretEnvironment,
  type SecretStatus,
} from './service'
export {
  getActiveProvider,
  listKeyVersions,
  rotateMasterKey,
  revokeKeyVersion,
  resetProviderCache,
} from './keyring'
export {
  maskSecret,
  maskConnectionString,
  redactSensitive,
  sanitizeErrorMessage,
  isSensitiveKey,
  secureLog,
} from './masking'
export { isAwsKmsConfigured, getAwsVaultConfig } from './providers/aws'
export { envelopeEncrypt, envelopeDecrypt, encryptWithDek, decryptWithDek, generateDek } from './envelope'
