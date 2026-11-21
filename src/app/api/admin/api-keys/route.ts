import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { afterMutation, getOrSet, invalidateCache } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import crypto from 'crypto'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET /api/admin/api-keys ──────────────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const data = await getOrSet('admin:api-keys:list', async () => {
      const keys = await db.apiKey.findMany({
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, name: true, keyPrefix: true, permissions: true, rateLimit: true,
          ipWhitelist: true, lastUsedAt: true, expiresAt: true, active: true,
          createdBy: true, createdAt: true, updatedAt: true,
        },
      })
      const active = keys.filter(k => k.active).length
      const total = keys.length
      return { keys, total, active }
    }, 15000)

    return cachedJson(data, request, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch API keys', 500, msg.substring(0, 300))
  }
}

// ─── POST /api/admin/api-keys ─────────────────────────────────
// Create a new API key
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json()
    const { name, permissions, rateLimit, ipWhitelist, expiresAt } = body

    if (!name || typeof name !== 'string') {
      return cachedError('name is required', 400)
    }

    // Generate a random API key
    const rawKey = `mk_${crypto.randomBytes(24).toString('hex')}`
    const keyPrefix = rawKey.substring(0, 8)
    const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex')

    const apiKey = await db.apiKey.create({
      data: {
        name,
        keyPrefix,
        keyHash,
        permissions: JSON.stringify(permissions || ['read']),
        rateLimit: rateLimit || 100,
        ipWhitelist: ipWhitelist ? JSON.stringify(ipWhitelist) : null,
        expiresAt: expiresAt ? new Date(expiresAt) : null,
        active: true,
        createdBy: auth.user.email,
      },
    })

    await db.activityLog.create({
      data: {
        userId: auth.user.userId,
        userName: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
        action: 'api_key_created',
        module: 'Admin',
        details: `API key "${name}" created (prefix: ${keyPrefix})`,
      },
    }).catch(() => {})

    invalidateCache('admin:api-keys:list')
    afterMutation()

    // Return the raw key only on creation — never again
    return NextResponse.json({
      success: true,
      apiKey: { ...apiKey, rawKey },
      warning: 'Save this key now. It will not be shown again.',
    }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create API key', 500, msg.substring(0, 300))
  }
}

// ─── DELETE /api/admin/api-keys ───────────────────────────────
// Revoke an API key
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return cachedError('id query parameter is required', 400)

    const existing = await db.apiKey.findUnique({ where: { id } })
    if (!existing) return cachedError('API key not found', 404)

    await db.apiKey.update({ where: { id }, data: { active: false } })

    await db.activityLog.create({
      data: {
        userId: auth.user.userId,
        userName: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
        action: 'api_key_revoked',
        module: 'Admin',
        details: `API key "${existing.name}" (prefix: ${existing.keyPrefix}) revoked`,
      },
    }).catch(() => {})

    invalidateCache('admin:api-keys:list')
    afterMutation()

    return NextResponse.json({ success: true, message: `API key "${existing.name}" revoked` }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to revoke API key', 500, msg.substring(0, 300))
  }
}
