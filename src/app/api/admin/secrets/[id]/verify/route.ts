/**
 * Admin Secret Management — verification endpoint.
 *   POST /api/admin/secrets/[id]/verify   { candidateValue?: string }
 * Checks the current version's decryption health WITHOUT revealing the
 * stored value. Optionally checks whether a candidate value matches
 * (rotation verification workflow). Returns only booleans + version info.
 */

import { NextRequest, NextResponse } from 'next/server'
import { awaitSchemaSync, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedError } from '@/lib/api-response'
import { verifySecret, SecretAccessError, type ActorContext } from '@/lib/secrets'
import { sanitizeErrorMessage } from '@/lib/secrets/masking'
import { withModuleResilience } from '@/lib/resilience/guard'

export const maxDuration = 60

type RouteContext = { params: Promise<{ id: string }> }

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth
  try {
    await awaitSchemaSync()
    const { id } = await context.params
    const actor: ActorContext = {
      userId: auth.user.userId,
      email: auth.user.email,
      role: auth.user.role,
      ip: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || undefined,
      userAgent: request.headers.get('user-agent') || undefined,
    }
    const propertyId = await resolvePropertyId(request).catch(() => '')
    const body = await request.json().catch(() => ({}))
    const result = await verifySecret(
      actor,
      propertyId,
      id,
      body && typeof body === 'object' && body.candidateValue !== undefined
        ? String(body.candidateValue)
        : undefined
    )
    return NextResponse.json(result)
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    if (error instanceof SecretAccessError) {
      const status =
        error.code === 'NOT_FOUND' ? 404 :
        error.code === 'FORBIDDEN_TENANT' || error.code === 'FORBIDDEN_ROLE' ? 403 : 400
      return cachedError(error.message, status)
    }
    return cachedError('Failed to verify secret', 500, sanitizeErrorMessage(error))
  }
}
