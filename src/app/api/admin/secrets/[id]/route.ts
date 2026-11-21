/**
 * Admin Secret Management — item endpoint.
 *
 *   GET    /api/admin/secrets/[id]   detail: metadata + version history +
 *                                    last 50 audit records (never values)
 *   PATCH  /api/admin/secrets/[id]   action router:
 *                                    { action: 'rotate', secretValue }
 *                                    { action: 'update', name?, description?, expiresAt? }
 *   DELETE /api/admin/secrets/[id]   hard delete (super-admin only)
 */

import { NextRequest, NextResponse } from 'next/server'
import { awaitSchemaSync, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedError, clearCacheHeaders } from '@/lib/api-response'
import {
  deleteSecret,
  getSecretDetail,
  rotateSecret,
  updateSecretMetadata,
  SecretAccessError,
  type ActorContext,
} from '@/lib/secrets'
import { sanitizeErrorMessage } from '@/lib/secrets/masking'
import { withModuleResilience } from '@/lib/resilience/guard'

export const maxDuration = 60

type RouteContext = { params: Promise<{ id: string }> }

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

async function GETHandler(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth
  try {
    await awaitSchemaSync()
    const { id } = await context.params
    const actor = actorFrom(auth.user, request)
    const propertyId = await resolvePropertyId(request).catch(() => '')
    const detail = await getSecretDetail(actor, propertyId, id)
    return NextResponse.json(detail)
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    if (error instanceof SecretAccessError) {
      const status =
        error.code === 'NOT_FOUND' ? 404 :
        error.code === 'FORBIDDEN_TENANT' || error.code === 'FORBIDDEN_ROLE' ? 403 : 400
      return cachedError(error.message, status)
    }
    return cachedError('Failed to fetch secret detail', 500, sanitizeErrorMessage(error))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth
  try {
    await awaitSchemaSync()
    const { id } = await context.params
    const actor = actorFrom(auth.user, request)
    const propertyId = await resolvePropertyId(request).catch(() => '')
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return cachedError('Invalid JSON body', 400)

    const action = String(body.action ?? 'update')

    if (action === 'rotate') {
      if (!body.secretValue) return cachedError('secretValue is required for rotation', 400)
      const secret = await rotateSecret(actor, propertyId, id, String(body.secretValue))
      // Rotation response carries metadata ONLY — never the new value
      return NextResponse.json({ secret }, { headers: clearCacheHeaders() })
    }

    if (action === 'update') {
      const secret = await updateSecretMetadata(actor, propertyId, id, {
        name: body.name !== undefined ? String(body.name) : undefined,
        description: body.description !== undefined ? (body.description === null ? null : String(body.description)) : undefined,
        expiresAt: body.expiresAt !== undefined ? (body.expiresAt ? new Date(body.expiresAt) : null) : undefined,
      })
      return NextResponse.json({ secret }, { headers: clearCacheHeaders() })
    }

    return cachedError(`Unknown action "${action}" — use "rotate" or "update"`, 400)
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    if (error instanceof SecretAccessError) {
      const status =
        error.code === 'VALIDATION' || error.code === 'CONFLICT' ? 400 :
        error.code === 'NOT_FOUND' ? 404 :
        error.code === 'FORBIDDEN_TENANT' || error.code === 'FORBIDDEN_ROLE' ? 403 : 400
      return cachedError(error.message, status)
    }
    return cachedError('Failed to update secret', 500, sanitizeErrorMessage(error))
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth
  try {
    await awaitSchemaSync()
    const { id } = await context.params
    const actor = actorFrom(auth.user, request)
    const propertyId = await resolvePropertyId(request).catch(() => '')
    const result = await deleteSecret(actor, propertyId, id)
    return NextResponse.json(result, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    if (error instanceof SecretAccessError) {
      const status =
        error.code === 'NOT_FOUND' ? 404 :
        error.code === 'FORBIDDEN_TENANT' || error.code === 'FORBIDDEN_ROLE' ? 403 : 400
      return cachedError(error.message, status)
    }
    return cachedError('Failed to delete secret', 500, sanitizeErrorMessage(error))
  }
}
