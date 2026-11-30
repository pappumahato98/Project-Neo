import { NextResponse } from 'next/server'
import {
  getSessionTimeoutMinutes,
  DEFAULT_SESSION_TIMEOUT_MINUTES,
} from '@/lib/security/session-timeout'

// ─── GET /api/config/session-policy ─────────────────────────────
// Public, cache-light policy descriptor for the client idle timer:
// the SERVER is the source of truth (every authenticated request is
// checked against this policy), the client value only mirrors it for
// the "session will expire in N minutes" warning countdown.

export async function GET() {
  const minutes = await getSessionTimeoutMinutes().catch(
    () => DEFAULT_SESSION_TIMEOUT_MINUTES,
  )
  return NextResponse.json(
    {
      /** minutes of inactivity before the session is revoked; 0 = never */
      timeoutMinutes: minutes,
      /** how many minutes before expiry the client shows the warning */
      warningMinutes: minutes > 0 ? Math.min(2, Math.max(1, Math.floor(minutes / 10))) : 0,
      /** the server enforces this policy on every authenticated request */
      enforcedBy: 'server',
      defaultMinutes: DEFAULT_SESSION_TIMEOUT_MINUTES,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
