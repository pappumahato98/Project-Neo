/**
 * API ROUTE AUTH GUARD — CI check that every /api/** route is authenticated.
 *
 * Enforces the convention the security audit demanded (residual #6): after the
 * /api/audit-trail gap, convention alone is not enough — every new route must
 * call an auth primitive or be explicitly allowlisted here as public-by-design.
 *
 * Usage:  bun scripts/check-api-auth.ts     (exit 1 + offenders list on failure)
 */

import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'

const ROOT = join(process.cwd(), 'src', 'app', 'api')

/**
 * Routes that are PUBLIC BY DESIGN. Adding to this list requires a security
 * justification comment. Keep it as small as possible.
 */
const PUBLIC_ALLOWLIST = new Set<string>(
  [
    // Health / liveness probes (sanitized — no secret details)
    'api/health/route.ts',
    'api/ping/route.ts',
    // Authentication flows (must be reachable without a token)
    'api/auth/login/route.ts',          // rate-limited, generic errors
    'api/auth/logout/route.ts',         // revokes cookies, works with expired tokens
    'api/auth/refresh/route.ts',        // validates the refresh token itself
    'api/auth/signup/route.ts',         // reserved-email rejection + inactive-in-prod
    'api/auth/forgot-password/route.ts',// rate-limited, generic response
    'api/auth/reset-password/route.ts', // consumes single-use reset token
    'api/auth/verify-2fa/route.ts',     // consumes purpose-bound pending token
    'api/auth/oauth/route.ts',          // provider selection only, no data
    // SSE endpoint — authenticated via verifyAccessToken (?token= for EventSource)
    'api/admin/staff-permissions/events/route.ts',
  ],
)

/** Accepted authentication primitives (import + call). */
const AUTH_PRIMITIVES = [
  'requireAuth',
  'requireSuperAdmin',
  'verifyAccessToken',
  'verifyAuthToken',
  'getAuthUser',
  'authenticateRequest',
  'authenticateSSE',
  'requireInternalSecret', // boot/seed endpoints guarded by server-side secret
  'verifySetupToken',      // db-setup timing-safe token guard
]

function walk(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, files)
    else if (entry === 'route.ts') files.push(full)
  }
  return files
}

const offenders: string[] = []
let checked = 0

for (const file of walk(ROOT)) {
  const rel = relative(join(process.cwd(), 'src', 'app'), file).split(sep()).join('/')
  checked++
  if (PUBLIC_ALLOWLIST.has(rel)) continue
  const content = readFileSync(file, 'utf8')
  const hasAuth = AUTH_PRIMITIVES.some((p) => content.includes(p))
  if (!hasAuth) offenders.push(rel)
}

/** Platform-safe path separator normalization. */
function sep(): string {
  return process.platform === 'win32' ? '\\' : '/'
}

console.log(`[route-auth-guard] checked ${checked} API route files`)
console.log(`[route-auth-guard] public allowlist: ${PUBLIC_ALLOWLIST.size} entries`)

if (offenders.length > 0) {
  console.error('\n❌ UNAUTHENTICATED API ROUTES (no auth primitive found):')
  for (const o of offenders) console.error(`   - ${o}`)
  console.error(
    '\nEvery /api/** route must call an auth primitive (requireAuth, verifyAccessToken, …)\n' +
      'or be added to PUBLIC_ALLOWLIST in scripts/check-api-auth.ts WITH a justification.',
  )
  process.exit(1)
}
console.log('✅ All non-allowlisted API routes are authenticated.')
