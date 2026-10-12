import { NextRequest } from 'next/server'
import { requireAuth } from '@/lib/api-auth'
import { apiUnauthorized } from '@/lib/api-response'

// Debug endpoint — requires admin auth
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, 'admin')
  if (auth instanceof Response) return auth
  if (!auth) return apiUnauthorized()

  return Response.json({ message: 'Debug endpoint is disabled. Use the admin dashboard instead.' })
}
