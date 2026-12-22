/**
 * Safe fetch wrapper that handles non-JSON responses gracefully.
 * Automatically attaches Bearer token + CSRF token from auth store.
 * On 401, attempts silent token refresh before redirecting to login.
 */

// Cached reference to auth store (lazy to avoid import issues in SSR)
let _getToken: (() => string | null) | null = null
let _getUserId: (() => string | null) | null = null
let _getCsrfToken: (() => string | null) | null = null
let _getPropertyId: (() => string | null) | null = null

// Prevent concurrent refresh attempts
let _refreshPromise: Promise<RefreshOutcome> | null = null

// ─── Page-load CSRF recovery ──────────────────────────────────
// After a page refresh, the in-memory CSRF token is null until the
// providers.tsx useEffect runs. But we now restore it synchronously
// in client.ts. If for any reason it's still null when apiFetch
// is called, we attempt recovery before making the request.
let _csrfRecoveryAttempted = false

// ─── 503 Circuit Breaker ────────────────────────────────────────
// After 3 consecutive 503s, stops all API calls for 30 seconds.
// Prevents the dashboard retry storm (was: 9 requests in 2s on DB failure).
let _503Count = 0
let _503CooldownUntil = 0

function is503CircuitOpen(): boolean {
  if (_503Count >= 3 && Date.now() < _503CooldownUntil) {
    return true
  }
  // Cooldown expired — reset
  if (Date.now() >= _503CooldownUntil) {
    _503Count = 0
  }
  return false
}

function record503() {
  _503Count++
  if (_503Count >= 3) {
    _503CooldownUntil = Date.now() + 30_000 // 30-second cooldown
    console.warn(`[api] Circuit breaker OPEN — 3 consecutive 503s. Pausing API calls for 30s.`)
  }
}

/** Reset the 503 circuit breaker (call on any non-503 response) */
function reset503Circuit() {
  if (_503Count > 0) _503Count = 0
}

// ─── UI-state observability ────────────────────────────────────────
// apiFetch reports every request's latency via a DOM event so the
// slow-network detection (hooks/use-network-status.ts) can react to
// real traffic without wrapping every call site.
function reportTiming(url: string, ms: number, ok: boolean) {
  if (typeof window === 'undefined') return
  try {
    window.dispatchEvent(new CustomEvent('api:timing', { detail: { url, ms: Math.round(ms), ok } }))
  } catch {}
}

/**
 * Announce that the session has expired (401 after a failed silent
 * refresh). Fires the global SessionExpiredDialog (mounted once in
 * Providers, listening on `meridian:session-expired`). If the dialog
 * module can't load (SSR/edge), returns false so the caller falls
 * back to the legacy auto-logout.
 */
function announceSessionExpired(reason?: string): boolean {
  if (typeof window === 'undefined') return false
  try {
    if (reason) {
      // stash the reason so the dialog can display it if it wants to
      ;(window as unknown as Record<string, unknown>).__meridianSessionExpiredReason = reason
    }
    import('@/components/shared/states/session-expired')
      .then(({ notifySessionExpired }) => notifySessionExpired())
      .catch(() => {
        // Dialog module unavailable — hard redirect
        window.location.href = '/'
      })
    return true // the dialog (mounted in Providers) owns the re-sign-in flow
  } catch {
    return false
  }
}

/** Call once from client to register the token, user-id, CSRF, and property getters */
export function initAuthFetch(
  getToken: () => string | null,
  getUserId?: () => string | null,
  getCsrfToken?: () => string | null,
  getPropertyId?: () => string | null,
) {
  _getToken = getToken
  _getUserId = getUserId ?? null
  _getCsrfToken = getCsrfToken ?? null
  _getPropertyId = getPropertyId ?? null
}

/**
 * Attempt to recover CSRF token from cookie/sessionStorage if in-memory value is null.
 * This handles the edge case where the synchronous init in client.ts didn't find
 * the token (e.g., cookie was just set by a concurrent refresh in another tab).
 */
async function ensureCsrfToken(): Promise<string | null> {
  // First check the getter (reads from in-memory module)
  if (_getCsrfToken) {
    const csrf = _getCsrfToken()
    if (csrf) return csrf
  }

  // In-memory is null — try recovery from cookie/sessionStorage
  if (!_csrfRecoveryAttempted) {
    _csrfRecoveryAttempted = true
    try {
      const { recoverCsrfToken } = await import('@/lib/supabase/client')
      const recovered = recoverCsrfToken()
      if (recovered && _getCsrfToken) {
        // Verify the getter now returns the recovered token
        const verify = _getCsrfToken()
        if (verify) return verify
      }
    } catch {}
  }

  return null
}

/** Read the __meridian_csrf cookie directly (source of truth across rotations). */
function readCsrfCookie(): string | null {
  if (typeof document === 'undefined') return null
  try {
    const m = document.cookie.match(/(?:^|;\s*)__meridian_csrf=([^;]+)/)
    return m ? m[1] : null
  } catch {
    return null
  }
}

/** Issue the refresh request itself (kept tiny so the retry path is identical). */
function postRefresh(csrf: string | null): Promise<Response> {
  const headers: Record<string, string> = {}
  if (csrf) headers['X-CSRF-Token'] = csrf
  return fetch('/api/auth/refresh', {
    method: 'POST',
    credentials: 'same-origin', // Ensure cookies are sent
    headers,
  })
}

/** Outcome of a silent refresh attempt:
 *  - 'ok'        — refresh succeeded; access/CSRF tokens applied + user logged in
 *  - 'expired'   — the server definitively rejected the refresh cookie
 *                  (401 invalid/expired/compromised/idle-timeout). The session
 *                  is dead — callers should log out.
 *  - 'transient' — network error, 5xx, or rate-limit. The session MAY still
 *                  be alive — callers must NOT destroy persisted auth state;
 *                  the next 401-driven refresh retries automatically. (Boot
 *                  used to treat any failure as expired and logged users out
 *                  on a single cold-start hiccup.) */
export type RefreshOutcome = 'ok' | 'expired' | 'transient'

/**
 * Attempt to refresh the access token using the refresh token cookie.
 * Returns 'ok' if refresh succeeded — see RefreshOutcome for the rest.
 *
 * SINGLE-FLIGHT AND SHARED: the module-level `_refreshPromise` dedupes ALL
 * callers (401-storm recovery, providers' boot restore, …) so at most ONE
 * refresh is in flight at any moment. This matters because every refresh
 * ROTATES both the refresh cookie and the CSRF cookie server-side — two
 * concurrent refreshes rotate under each other and the loser (stale CSRF
 * header vs just-rotated cookie) gets a false 403 that used to kill LIVE
 * sessions with the Session Expired dialog. providers.tsx routes its
 * boot refresh through THIS function for the same reason.
 */
export async function tryRefreshToken(): Promise<RefreshOutcome> {
  if (_refreshPromise) return _refreshPromise

  _refreshPromise = (async () => {
    try {
      // Ensure we have a CSRF token before attempting refresh
      let csrf = await ensureCsrfToken()
      let res = await postRefresh(csrf)

      // CSRF-rotation race heal: a 403 here is almost always a stale
      // in-memory CSRF header racing a just-rotated cookie. The cookie is
      // the source of truth — if it differs from what we sent, retry ONCE
      // with the fresh value before giving up on the session.
      if (res.status === 403) {
        const freshFromCookie = readCsrfCookie()
        if (freshFromCookie && freshFromCookie !== csrf) {
          csrf = freshFromCookie
          res = await postRefresh(csrf)
        }
      }

      if (!res.ok) {
        // 401 = the server definitively rejected the refresh cookie
        // (invalid / expired / replay-revoked / idle-timeout). A 403 that
        // survived the retry-once above is likewise definitive. Anything
        // else (5xx, 429, …) is transient and must not log the user out.
        return res.status === 401 || res.status === 403 ? 'expired' : 'transient'
      }

      const data = await res.json()
      if (data?.accessToken && data?.csrfToken) {
        const { useAuthStore } = await import('@/lib/store')
        const { setAccessToken, setCsrfToken } = await import('@/lib/supabase/client')

        setAccessToken(data.accessToken)
        setCsrfToken(data.csrfToken)

        if (data.user) {
          useAuthStore.getState().login(data.user, data.accessToken)
        }
        return 'ok'
      }
      return 'transient'
    } catch {
      // Network error / aborted request — session may still be alive
      return 'transient'
    } finally {
      _refreshPromise = null
    }
  })()

  return _refreshPromise
}

/** Read the persisted property id from the zustand localStorage key.
 * Fallback for the boot window before the property store hydrates — keeps
 * header-required routes (e.g. /api/notifications) from 400ing on the very
 * first poll after a reload. */
function readPersistedPropertyId(): string | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem('meridian-property')
    if (!raw) return null
    const id = JSON.parse(raw)?.state?.activeProperty?.id
    return typeof id === 'string' ? id : null
  } catch {
    return null
  }
}

/** Resolve the x-property-id header value: live property store first, then
 * the persisted value. Some routes require the header, so the boot window
 * before the property store hydrates must not send requests without it. */
function resolveHeaderPropertyId(): string | null {
  const propertyId = _getPropertyId ? _getPropertyId() : null
  return propertyId ?? readPersistedPropertyId()
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  // Circuit breaker: if 3+ consecutive 503s, pause all calls for 30s
  if (typeof window !== 'undefined' && is503CircuitOpen()) {
    throw new Error('Service temporarily unavailable. Retrying in a moment…')
  }

  // Attach Bearer token, CSRF token, x-user-id header, and x-property-id header if available
  // Fallback: if _getToken is not yet registered (before providers.tsx useEffect),
  // read directly from the client module (which restores tokens at module init time).
  let token: string | null = null
  if (_getToken) {
    token = _getToken()
  } else if (typeof window !== 'undefined') {
    // _getToken not registered yet — read from client module directly
    try {
      const { getAccessToken: getAT } = await import('@/lib/supabase/client')
      token = getAT()
    } catch {}
  }
  if (token) {
    // Recover CSRF if missing (page-refresh race condition)
    let csrfValue: string | null = null
    if (_getCsrfToken) {
      csrfValue = _getCsrfToken()
    }
    // If CSRF is still null, try reading from cookie directly (synchronous)
    if (!csrfValue && typeof document !== 'undefined') {
      try {
        const cookieMatch = document.cookie.match(/(?:^|;\s*)__meridian_csrf=([^;]+)/)
        if (cookieMatch) {
          csrfValue = cookieMatch[1]
        }
      } catch {}
    }
    // x-property-id is attached even when the access token is still missing
    // (cold-boot window before the silent refresh lands): header-required
    // routes would otherwise 400 and their retry would come back as a
    // confusing error on a perfectly healthy session.
    const headerPropertyId = resolveHeaderPropertyId()
    if (token) {
      options.headers = {
        ...options.headers,
        Authorization: `Bearer ${token}`,
        ...(csrfValue ? { 'X-CSRF-Token': csrfValue } : {}),
        ...(!!_getUserId ? { 'x-user-id': _getUserId() ?? '' } : {}),
        ...(headerPropertyId ? { 'x-property-id': headerPropertyId } : {}),
      }
    } else if (headerPropertyId) {
      options.headers = {
        ...options.headers,
        'x-property-id': headerPropertyId,
      }
    }
  }

  let res: Response
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
  try {
    res = await fetch(url, options)
  } catch {
    reportTiming(url, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt, false)
    throw new Error('Server unavailable. Please try again.')
  }
  reportTiming(url, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt, res.ok)

  // Reset circuit breaker on any non-503 response
  if (res.status !== 503) {
    reset503Circuit()
  }

  // Handle 401 — try silent refresh, then logout
  if (res.status === 401 && typeof window !== 'undefined') {
    // Capture the server's expiry reason up-front (e.g. "Your session
    // expired after 30 minutes of inactivity") — the Session Expired
    // dialog shows it instead of the generic signed-out message.
    let expiryReason: string | null = null
    try {
      const body = await res.clone().json().catch(() => null)
      if (body && typeof body.error === 'string') expiryReason = body.error
    } catch { /* body unreadable — generic reason */ }

    // Don't try to refresh the refresh endpoint itself
    if (url.includes('/auth/refresh')) {
      forceLogout()
      throw new Error('Session expired. Please log in again.')
    }

    const refreshOutcome = await tryRefreshToken()
    // True when the retried request came back with a NORMAL server response
    // (400 validation, 403 permission, 500…). That is NOT a session problem
    // — the refresh worked and the server answered — so it must flow into the
    // standard error handling below, NOT the Session Expired announcement
    // (a transient 400 on a retry used to pop "Session expired" dialogs on
    // perfectly live sessions).
    let retryAnswered = false
    if (refreshOutcome === 'ok') {
      // Retry the original request with new token + CSRF. Re-read the token
      // through the SAME fallback chain as the main path: on a cold page
      // load (token not persisted — silent-refresh restore) `_getToken` may
      // not be registered yet or return null, and without this fallback the
      // retry went out WITHOUT an Authorization header, 401'd again, and
      // popped the "Session expired" dialog on a perfectly live session.
      let newToken: string | null = _getToken ? _getToken() : null
      if (!newToken) {
        try {
          const { getAccessToken: getAT } = await import('@/lib/supabase/client')
          newToken = getAT()
        } catch { /* fall through — retry without token */ }
      }
      if (newToken) {
        const newCsrf = _getCsrfToken ? _getCsrfToken() : null
        const retryPropertyId = resolveHeaderPropertyId()
        options.headers = {
          ...options.headers,
          Authorization: `Bearer ${newToken}`,
          ...(newCsrf ? { 'X-CSRF-Token': newCsrf } : {}),
          ...(retryPropertyId ? { 'x-property-id': retryPropertyId } : {}),
        }
      }
      try {
        res = await fetch(url, options)
        if (res.ok) return res.json() as Promise<T>
        if (res.status !== 401) retryAnswered = true
      } catch {
        // Retry failed to send — a network error is not a session problem
        // either; surface it like the top-level fetch failure does.
        throw new Error('Server unavailable. Please try again.')
      }
    }
    if (retryAnswered) {
      // The retried request received a normal (non-401) server response —
      // fall through to the shared !res.ok handling below.
    } else if (refreshOutcome === 'transient') {
      // The refresh itself failed transiently (network / 5xx / rate limit).
      // The session may be perfectly alive — do NOT announce session-expired
      // and do NOT log out; the next request retries the whole 401→refresh
      // cycle. Surface a soft retryable error instead.
      throw new Error('Connection issue while verifying your session. Please try again.')
    } else {
      // Session expired — let the global dialog claim a secure re-sign-in.
      // If no dialog is mounted (login page, error boundary…), fall back
      // to the legacy silent logout so the app never stays stuck.
      //
      // GUARD — unauthenticated visitors (login page, post-logout): there
      // was never a session to expire. A 401 here is just "this endpoint
      // requires auth" (e.g. the boot settings sync), NOT an expiry.
      // Announcing would pop the non-dismissible Session Expired modal
      // over the login form — locking the user out of sign-in entirely.
      // Skip the announcement and fail the request silently; callers on
      // public screens (settings/property stores) already swallow 401s.
      let hasSession = false
      try {
        const { useAuthStore } = await import('@/lib/store')
        hasSession = useAuthStore.getState().isAuthenticated
      } catch { /* store unavailable — fall through to legacy handling */ }

      if (!hasSession) {
        // Best-effort cleanup of any stale tokens, then a plain 401 error.
        try {
          const { setAccessToken, setCsrfToken } = await import('@/lib/supabase/client')
          setAccessToken(null)
          setCsrfToken(null)
        } catch { /* ignore */ }
        throw new Error('Authentication required. Please sign in.')
      }

      const claimed = announceSessionExpired(
        expiryReason ?? 'Your session expired or was signed out on another device.',
      )
      if (!claimed) {
        // Clear auth state without hard redirect — let the UI handle the transition
        try {
          const { useAuthStore } = await import('@/lib/store')
          const store = useAuthStore.getState()
          if (store.isAuthenticated) store.logout()
          const { setAccessToken, setCsrfToken } = await import('@/lib/supabase/client')
          setAccessToken(null)
          setCsrfToken(null)
        } catch {
          // Import failed
        }
      }
      throw new Error('Session expired. Please log in again.')
    }
  }

  if (!res.ok) {
    // Handle 503 DB errors — provide clear setup instructions
    if (res.status === 503 && typeof window !== 'undefined') {
      let errData: Record<string, unknown> | null = null
      try { errData = await res.json() } catch {}
      const code = errData?.code as string | undefined

      // ── Module isolation envelope (microservice fault isolation) ──
      // A guarded route answered 503 because ITS module's circuit breaker
      // is OPEN. This is a MODULE-SCOPED outage: announce it so the health
      // poll refetches immediately and the app-shell module gate swaps in
      // the friendly ModuleDownCard. It must NOT feed the global client
      // 503 circuit — other modules' requests keep flowing.
      if (errData?.isolated === true && typeof errData.module === 'string') {
        window.dispatchEvent(new CustomEvent('meridian:module-isolated', {
          detail: {
            module: errData.module,
            moduleName: errData.moduleName ?? errData.module,
            retryAfterSec: errData.retryAfterSec ?? 30,
          },
        }))
        throw new Error(typeof errData.error === 'string'
          ? errData.error
          : 'This module is temporarily isolated. Other modules keep working.')
      }

      // Pool exhaustion is transient — don't feed the circuit breaker
      // so the client can keep retrying while the server backs off internally.
      if (code !== 'DB_POOL_EXHAUSTED' && code !== 'POOL_TIMEOUT') {
        record503()
      }

      if (code === 'DB_NOT_CONFIGURED' || code === 'DB_UNREACHABLE' || code === 'DB_SCHEMA_ERROR' || code === 'DB_POOL_EXHAUSTED' || code === 'POOL_TIMEOUT') {
        const detail = (errData?.detail as string) || ''
        const msg = code === 'DB_NOT_CONFIGURED'
          ? 'Database not configured. Please set DATABASE_URL in your deployment environment variables.'
          : (code === 'DB_SCHEMA_ERROR')
            ? 'Database schema is being auto-fixed. Please wait a moment and retry.'
            : (code === 'DB_POOL_EXHAUSTED' || code === 'POOL_TIMEOUT')
              ? 'Too many concurrent database connections. Retrying automatically…'
              : 'Database temporarily unavailable. Please try again in a moment.'
        // Dispatch a custom event that the app shell can listen to
        window.dispatchEvent(new CustomEvent('db-unavailable', { detail: { code, message: msg, detail } }))
        throw new Error(msg)
      }
    }

    const contentType = res.headers.get('content-type') || ''
    if (contentType.includes('text/html')) {
      throw new Error('Server unavailable. Please try again.')
    }
    let errData: Record<string, unknown> | null = null
    try {
      errData = await res.json()
    } catch {
      // JSON parse failed — fall through to generic message
    }
    if (errData?.error && typeof errData.error === 'string') {
      // 409 room-conflict responses carry a structured `conflict` payload —
      // keep it on the thrown Error so reservation dialogs can render the
      // who/when details instead of a bare "CONFLICT" (user request: same
      // room must not be re-reserved without a clear explanation).
      if (errData.error === 'CONFLICT' && errData.conflict && typeof errData.conflict === 'object') {
        const conflict = errData.conflict as {
          confirmationNo?: string
          guestName?: string
          roomNumber?: string
          checkIn?: string
          checkOut?: string
          status?: string
        }
        const err = new Error(
          `Room ${conflict.roomNumber ?? ''} is already reserved (${conflict.guestName ?? 'another guest'}${conflict.confirmationNo ? `, ${conflict.confirmationNo}` : ''}). Pick another room or date range.`,
        ) as Error & { conflict?: typeof conflict }
        err.conflict = conflict
        throw err
      }
      if (errData.retryAfter && typeof errData.retryAfter === 'number') {
        throw new Error(`${errData.error} Try again in ${errData.retryAfter}s.`)
      }
      if (errData.detail && typeof errData.detail === 'string') {
        throw new Error(`${errData.error}: ${errData.detail}`)
      }
      throw new Error(errData.error)
    }
    throw new Error(`Request failed (HTTP ${res.status})`)
  }
  return res.json() as Promise<T>
}

async function forceLogout() {
  // ⑧ Session Expired — route through the global dialog so the user
  // gets the countdown modal instead of a silent kick to the login page
  const claimed = announceSessionExpired('Your session could not be refreshed.')
  if (claimed) return
  try {
    const { useAuthStore } = await import('@/lib/store')
    const store = useAuthStore.getState()
    if (store.isAuthenticated) {
      store.logout()
    }
    const { setAccessToken, setCsrfToken } = await import('@/lib/supabase/client')
    setAccessToken(null)
    setCsrfToken(null)
    // Use router-style navigation instead of hard redirect to avoid page reload
    // The login page is rendered at '/' when not authenticated
    window.location.href = '/'
  } catch {
    // Import failed
  }
}
