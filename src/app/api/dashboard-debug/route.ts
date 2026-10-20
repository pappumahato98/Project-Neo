import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/security/auth-helpers'

// Debug endpoint — requires admin auth (JWT-based, NOT insecure x-user-id header)
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, ['admin'])
  if (auth instanceof NextResponse) return auth

  return NextResponse.json({ message: 'Debug endpoint is disabled. Use the admin dashboard instead.' })
}
