import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/api-auth'

// Debug endpoint — requires admin auth
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, ['admin'])
  if (!auth) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })

  return NextResponse.json({ message: 'Debug endpoint is disabled. Use the admin dashboard instead.' })
}
