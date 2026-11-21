/**
 * Admin Secret Management — collection endpoint.
 *
 *   GET  /api/admin/secrets         list secret METADATA (never values) + stats
 *   POST /api/admin/secrets         create a secret (value accepted once,
 *                                   never returned — not even on creation)
 *
 * Guard: requireAuth(['admin']) — hierarchical, so admin (level 5) only.
 * Tenant scoping: non-platform actors are pinned by the service layer on
 * top of requireAuth's validatePropertyAccess.
 */

import { NextRequest, NextResponse } from 'next/server'
import { awaitSchemaSync, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedError, clearCacheHeaders } from '@/lib/api-response'
import { createSecret, getSecretStats, listSecrets, SecretAccessError, SECRET_ENVIRONMENTS, type ActorContext, type SecretEnvironment } from '@/lib/secrets'
import { sanitizeErrorMessage } from '@/lib/secrets/masking'
import { withModuleResilience } from '@/lib/resilience/guard'

export const maxDuration = 60

function actorFrom(user: { userId: string; email: string; role: string }, req: NextRequest): ActorContext {
  return {
    userId: user.userId,
    email: user.email,
    role: user.role,
    ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || undefined,
    userAgent: req.headers.get('user-agent') || undefined,
  }
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth
  try {
    await awaitSchemaSync()
    const actor = actorFrom(auth.user, request)
    const url = new URL(request.url)
    const propertyId = await resolvePropertyId(request).catch(() => '')
    const [secrets, stats] = await Promise.all([
      listSecrets(actor, propertyId, {
        environment: url.searchParams.get('environment') || undefined,
        integrationType: url.searchParams.get('integrationType') || undefined,
        status: url.searchParams.get('status') || undefined,
        search: url.searchParams.get('search') || undefined,
      }),
      getSecretStats(actor, propertyId),
    ])
    return NextResponse.json({ secrets, stats })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    return cachedError('Failed to list secrets', 500, sanitizeErrorMessage(error))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth
  try {
    await awaitSchemaSync()
    const actor = actorFrom(auth.user, request)
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return cachedError('Invalid JSON body', 400)
    }

    // Tenant selection: explicit propertyId for hotel-scoped secrets,
    // explicit null (or "global") for platform secrets (admin-only).
    let propertyId: string | null = null
    if (body.propertyId && body.propertyId !== 'global') {
      propertyId = String(body.propertyId)
    }

    const environmentRaw = String(body.environment ?? 'development')
    if (!SECRET_ENVIRONMENTS.includes(environmentRaw as SecretEnvironment)) {
      return cachedError(`environment must be one of: ${SECRET_ENVIRONMENTS.join(', ')}`, 400)
    }

    const secret = await createSecret(actor, {
      name: String(body.name ?? ''),
      slug: String(body.slug ?? body.name ?? ''),
      integrationType: String(body.integrationType ?? 'other'),
      environment: environmentRaw as SecretEnvironment,
      propertyId,
      description: body.description ? String(body.description) : undefined,
      secretValue: String(body.secretValue ?? ''),
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
    })

    // SECURITY: the response NEVER includes the secret value — not even a
    // one-time reveal. The value was entered by the admin and is gone.
    return NextResponse.json({ secret }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    if (error instanceof SecretAccessError) {
      const status =
        error.code === 'VALIDATION' || error.code === 'CONFLICT' ? 400 :
        error.code === 'NOT_FOUND' ? 404 :
        error.code === 'FORBIDDEN_TENANT' || error.code === 'FORBIDDEN_ROLE' ? 403 : 400
      return cachedError(error.message, status)
    }
    return cachedError('Failed to create secret', 500, sanitizeErrorMessage(error))
  }
}
