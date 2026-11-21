/**
 * Admin Secret Management — master key (KEK) endpoint.
 *
 *   GET  /api/admin/secrets/keys    list key versions (fingerprints only)
 *   POST /api/admin/secrets/keys    { action: 'rotate' } — rotate master key
 *                                   { action: 'revoke', keyVersion } — mark compromised
 *                                   { action: 'status' } — provider/health info
 *
 * Rotating re-wraps every active DEK under a new key version (ciphertext
 * untouched). Revoking a key version makes anything still wrapped with it
 * PERMANENTLY undecryptable — the service refuses while active versions
 * still depend on it.
 */

import { NextRequest, NextResponse } from 'next/server'
import { awaitSchemaSync, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedError, clearCacheHeaders } from '@/lib/api-response'
import { isSuperAdmin } from '@/lib/auth/super-admins'
import { listKeyVersions, rotateMasterKey, revokeKeyVersion } from '@/lib/secrets/keyring'
import { isAwsKmsConfigured, getAwsVaultConfig } from '@/lib/secrets/providers/aws'
import { sanitizeErrorMessage } from '@/lib/secrets/masking'
import { withModuleResilience } from '@/lib/resilience/guard'

export const maxDuration = 120 // master-key rotation re-wraps many DEKs

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth
  try {
    await awaitSchemaSync()
    const keys = await listKeyVersions()
    const aws = getAwsVaultConfig()
    return NextResponse.json({
      keys,
      provider: isAwsKmsConfigured() ? 'aws-kms' : 'local',
      providerDetail: isAwsKmsConfigured()
        ? { keyArn: aws!.kmsKeyArn, region: aws!.region, secretsManagerMirror: Boolean(aws!.secretsManagerPrefix) }
        : { source: 'SECRETS_MASTER_KEY env var (development mode)' },
    })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    return cachedError('Failed to list master keys', 500, sanitizeErrorMessage(error))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth
  try {
    await awaitSchemaSync()
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return cachedError('Invalid JSON body', 400)
    const action = String(body.action ?? '')

    if (action === 'rotate') {
      if (!isSuperAdmin(auth.user.email)) {
        return cachedError('Master key rotation requires super-admin access', 403)
      }
      const result = await rotateMasterKey({ userId: auth.user.userId, email: auth.user.email })
      return NextResponse.json({
        success: true,
        message: `Master key rotated to v${result.newKeyVersion} — ${result.rewrapped} data keys re-wrapped`,
        ...result,
      }, { headers: clearCacheHeaders() })
    }

    if (action === 'revoke') {
      if (!isSuperAdmin(auth.user.email)) {
        return cachedError('Master key revocation requires super-admin access', 403)
      }
      const keyVersion = Number(body.keyVersion)
      if (!Number.isInteger(keyVersion) || keyVersion < 1) {
        return cachedError('keyVersion must be a positive integer', 400)
      }
      const result = await revokeKeyVersion(keyVersion, { userId: auth.user.userId, email: auth.user.email })
      return NextResponse.json(result, {
        status: result.ok ? 200 : 409,
        headers: clearCacheHeaders(),
      })
    }

    return cachedError('Unknown action — use "rotate" or "revoke"', 400)
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    return cachedError('Failed to manage master keys', 500, sanitizeErrorMessage(error))
  }
}
