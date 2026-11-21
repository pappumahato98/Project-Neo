import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * GET /api/config/realtime
 *
 * Returns the Supabase Realtime configuration needed by the client.
 * REQUIRES AUTHENTICATION — Supabase credentials must not be exposed publicly.
 * Supports 3 discovery methods (in priority order):
 *   1. NEXT_PUBLIC_SUPABASE_URL + NEXT_PUBLIC_SUPABASE_ANON_KEY (zero-hop)
 *   2. Meta tags injected by layout.tsx (zero-hop, secure — not in NEXT_PUBLIC_)
 *   3. This API fallback (one HTTP round-trip)
 */
export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  // Require authentication to prevent credential exposure
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  // If NEXT_PUBLIC vars are set, use them directly
  if (supabaseUrl && supabaseAnonKey) {
    return NextResponse.json({ url: supabaseUrl, anonKey: supabaseAnonKey, configured: true })
  }

  // Derive from DATABASE_URL (extract project ref)
  const dbUrl = process.env.DATABASE_URL
  if (!dbUrl) {
    return NextResponse.json(
      { error: 'No database configured', configured: false },
      { status: 503 }
    )
  }

  // Extract project ref from: postgresql://postgres.<REF>:...@...pooler.supabase.com/...
  const refMatch = dbUrl.match(/postgres\.([a-z0-9]+)@/)
  const projectRef = refMatch?.[1]

  if (!projectRef) {
    return NextResponse.json(
      { error: 'Could not extract Supabase project ref', configured: false },
      { status: 503 }
    )
  }

  const anonKey = process.env.SUPABASE_ANON_KEY
  if (!anonKey) {
    return NextResponse.json(
      {
        error: 'SUPABASE_ANON_KEY not set',
        configured: false,
        hint: 'Add SUPABASE_ANON_KEY to your environment variables. Find it in Supabase Dashboard → Settings → API → Project API keys → anon public',
      },
      { status: 503 }
    )
  }

  const url = `https://${projectRef}.supabase.co`
  return NextResponse.json({ url, anonKey, configured: true })
}
