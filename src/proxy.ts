/**
 * Next.js 16 Proxy — replaces the deprecated middleware.ts convention.
 *
 * Two responsibilities:
 * 1. Page routes: no-op pass-through (JWT auth handled by API routes directly)
 * 2. API GET routes: add Cache-Control / CDN-Cache-Control headers for edge caching
 *
 * With self-contained JWT auth, the proxy does NOT need to refresh
 * any external session. The access token is stored in memory on the client and
 * sent via Authorization header.
 */
import { type NextRequest, NextResponse } from 'next/server'

// ── Cache rules for API GET responses ─────────────────────────────────────

const CACHE_RULES: Array<{
  pattern: RegExp
  maxAge: number
  swr: number
}> = [
  // Dashboard — highest change rate
  { pattern: /\/api\/dashboard\//, maxAge: 15, swr: 60 },
  // POS — NEVER browser-cache. POS data (floor plan, open tickets, kitchen
  // board) must reflect mutations instantly; an HTTP-cached response would
  // serve stale data and make the UI look "not live".
  { pattern: /\/api\/pos(\/|$)/, maxAge: 0, swr: 0 },
  // Inventory — NEVER browser-cache (same rationale as POS). Inventory views
  // (recipes/BOM, stock, adjustments, POs, requisitions) are interactive CRUD
  // lists that invalidate + refetch after every mutation; a browser-cached
  // GET served the PRE-mutation copy for up to 30s, so edits and recipe↔menu
  // links appeared not to apply until a hard reload.
  { pattern: /\/api\/inventory(\/|$)/, maxAge: 0, swr: 0 },
  // Operations — cashier, shifts
  { pattern: /\/api\/operations\//, maxAge: 15, swr: 60 },
  // Real-time endpoints — no cache
  { pattern: /\/api\/config\/realtime/, maxAge: 0, swr: 0 },
  // Properties — NEVER browser-cache. The response carries the
  // welcome_property_switcher feature flag (admin toggle), so a cached copy
  // would keep showing/dismissing the first-login property switcher for up
  // to 30s after an admin flips the flag.
  { pattern: /\/api\/properties(\/|$)/, maxAge: 0, swr: 0 },
  // Reports — change rarely
  { pattern: /\/api\/reports\//, maxAge: 60, swr: 300 },
  // Settings — very stable
  { pattern: /\/api\/settings/, maxAge: 60, swr: 300 },
  // Health — Render health checks every 15-30s
  { pattern: /\/api\/health/, maxAge: 30, swr: 60 },
  // Revenue, channels — moderate
  { pattern: /\/api\/revenue\//, maxAge: 30, swr: 120 },
  { pattern: /\/api\/channels\//, maxAge: 30, swr: 120 },
  // Accounting — moderate
  { pattern: /\/api\/accounting\//, maxAge: 30, swr: 120 },
  { pattern: /\/api\/trial-balance\//, maxAge: 30, swr: 120 },
  { pattern: /\/api\/budget\//, maxAge: 30, swr: 120 },
  { pattern: /\/api\/cash-flow\//, maxAge: 30, swr: 120 },
  { pattern: /\/api\/invoices\//, maxAge: 30, swr: 120 },
]

const DEFAULT_API_CACHE = { maxAge: 30, swr: 120 }

function getCacheRule(pathname: string): { maxAge: number; swr: number } {
  for (const rule of CACHE_RULES) {
    if (rule.pattern.test(pathname)) return rule
  }
  return DEFAULT_API_CACHE
}

// ── Public API routes that don't require auth ─────────────────────────────
const PUBLIC_API_ROUTES = [
  '/api/auth/login',
  '/api/auth/signup',
  '/api/auth/refresh',
  '/api/auth/forgot-password',
  '/api/auth/reset-password',
  '/api/auth/verify-2fa',
  '/api/ping',
  '/api/health',
  '/api/config/realtime',
  // Session policy descriptor (timeout minutes) — needed by the client
  // idle-countdown UI. Public by design: it exposes only the numeric
  // policy, and the server enforces it regardless of what clients know.
  '/api/config/session-policy',
  // Seed carries its own auth: internal-secret for boot-time ?seed=true and
  // an empty-DB bootstrap check (admin token required once users exist).
  // Listing it here is REQUIRED for first-boot — otherwise the edge gate
  // 401s the request before the route's own bootstrap logic can run (the
  // instrumentation auto-seed was hitting exactly that).
  '/api/seed',
  // Microservices dataset endpoint — called server-to-server by the
  // mini-services (report-service API composition) with the internal
  // shared secret, never with a user token. The route itself is guarded
  // by requireInternalSecret (timing-safe + security-event logged); the
  // edge Bearer gate must not block it.
  '/api/microservices/data',
  // Digital (QR) menu — PUBLIC by design: guests scan the printed QR on
  // their phones with NO token. Only the ?slug= mode is anonymous (it
  // returns published menu content only, no auth context is read); the
  // manager ?menuId= mode still runs full requireAuth() inside the
  // route handler, which is the real token verification layer.
  '/api/pos/menu/qr',
]

function isPublicApiRoute(pathname: string): boolean {
  return PUBLIC_API_ROUTES.some(route => pathname === route || pathname.startsWith(route + '/'))
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  // ── Security Headers ──────────────────────────────────────
  // Applied to ALL responses (pages + API)
  const response = NextResponse.next()

  response.headers.set('X-Content-Type-Options', 'nosniff')
  response.headers.set('X-Frame-Options', 'SAMEORIGIN')
  response.headers.set('X-XSS-Protection', '1; mode=block')
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  response.headers.set(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(self), payment=()'
  )

  // ── Content-Security-Policy (XSS mitigation) ────────────────────
  // Layered defense: even if an injection point slips through, CSP blocks
  // inline/external script execution, plugin content, and exfiltration via
  // restricted connect origins.
  //   • script-src 'unsafe-inline' is required by Next.js bootstrap scripts
  //     (theme pre-hydration + stale-bundle recovery in layout.tsx).
  //   • 'unsafe-eval' is only added in development (Turbopack HMR / React
  //     Refresh require it; production builds do not).
  //   • connect-src allows ws/wss for the realtime WebSocket service.
  const isDev = process.env.NODE_ENV !== 'production'
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; ')
  response.headers.set('Content-Security-Policy', csp)

  // HSTS — only in production (must have HTTPS)
  if (process.env.NODE_ENV === 'production') {
    response.headers.set(
      'Strict-Transport-Security',
      'max-age=63072000; includeSubDomains; preload'
    )
  }

  // ── Auth gate: protect all non-public API routes ─────────────────────────
  // Ensures a Bearer token is present at the edge before reaching the handler.
  // Individual routes still do their own requireAuth() for payload verification.
  if (pathname.startsWith('/api/') && !isPublicApiRoute(pathname)) {
    const authHeader = request.headers.get('authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }
  }

  // For API GET requests, add Cache-Control headers
  if (pathname.startsWith('/api/') && request.method === 'GET') {
    const rule = getCacheRule(pathname)

    if (rule.maxAge === 0) {
      response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate')
      return response
    }

    response.headers.set(
      'Cache-Control',
      `public, max-age=${rule.maxAge}, stale-while-revalidate=${rule.swr}`,
    )
    response.headers.set(
      'CDN-Cache-Control',
      `public, max-age=${rule.maxAge}, stale-while-revalidate=${rule.swr}`,
    )
    response.headers.set('Vary', 'Authorization')

    return response
  }

  // Page routes: return response with security headers
  return response
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public assets (images, fonts, etc.)
     *
     * NOTE: API routes ARE included so we can add Cache-Control headers.
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map)$).*)',
  ],
}
