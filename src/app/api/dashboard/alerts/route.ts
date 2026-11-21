import { NextRequest } from 'next/server'
import { requireAuth } from '@/lib/security/auth-helpers'
import { requireDb, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { fetchAlerts } from '../_data'
import { cachedJson, cachedError } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

export const maxDuration = 30

export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof globalThis.Response) return auth

  const dbErr = await requireDb(req)
  if (dbErr) return dbErr

  try {
    const data = await fetchAlerts(req)
    return cachedJson(data, req, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('[dashboard/alerts] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch alerts', 500, msg)
  }
}
