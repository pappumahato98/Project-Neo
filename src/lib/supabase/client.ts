/**
 * Supabase Client — Dynamic Configuration
 *
 * Auth is self-contained JWT. This client is ONLY used for:
 *   - Supabase Realtime (postgres_changes, broadcast, presence)
 *
 * The client is initialized lazily when realtime config is fetched from the server.
 * Falls back to null if Supabase is not configured.
 */

import { createClient as createSupabaseClient, type SupabaseClient } from '@supabase/supabase-js'

let _supabase: SupabaseClient | null = null
let _supabaseUrl: string | null = null
let _supabaseAnonKey: string | null = null
let _initPromise: Promise<SupabaseClient | null> | null = null

// ─── Auth token management (JWT self-contained auth) ────────

let _accessToken: string | null = null
let _csrfToken: string | null = null

// ─── Synchronous token restoration on module init ────────────
// On page refresh, React renders before providers.tsx useEffect runs.
// Child components may fire API calls via useQuery during that window.
// We must restore tokens from storage SYNCHRONOUSLY so they're
// available by the time any apiFetch() call is made.
//
// Strategy:
//   - Access token: read from Zustand's localStorage key
//   - CSRF token:   read from __meridian_csrf cookie (non-httpOnly, SameSite=Lax)
//                    and fall back to sessionStorage

const CSRF_SESSION_KEY = '__meridian_csrf_st'

if (typeof window !== 'undefined') {
  // SECURITY FIX (F-02): the access token is NO LONGER persisted to
  // localStorage (see store.ts partialize). On a cold page load the token
  // is restored by providers.tsx via the silent refresh flow (httpOnly
  // refresh cookie → /api/auth/refresh → setAccessToken). The legacy
  // restore below only reads a token that may still exist from an OLDER
  // session's storage — and removes it so it can't linger.
  try {
    const raw = localStorage.getItem('meridian-auth')
    if (raw) {
      const parsed = JSON.parse(raw)
      // Zustand persist format: { state: {...}, version: 0 }
      const token = parsed?.state?.token ?? parsed?.token
      if (token && typeof token === 'string') {
        _accessToken = token
        // Scrub the legacy persisted token so it stops surviving reloads
        try {
          const state = { ...(parsed?.state ?? {}), token: undefined }
          localStorage.setItem('meridian-auth', JSON.stringify({ ...parsed, state }))
        } catch { /* best-effort scrub */ }
      }
    }
  } catch {
    // localStorage unavailable or corrupt — will be restored by providers.tsx
  }

  // Restore CSRF token from cookie first (most reliable), then sessionStorage
  try {
    const cookieMatch = document.cookie.match(/(?:^|;\s*)__meridian_csrf=([^;]+)/)
    if (cookieMatch) {
      _csrfToken = cookieMatch[1]
    } else {
      const stored = sessionStorage.getItem(CSRF_SESSION_KEY)
      if (stored) {
        _csrfToken = stored
      }
    }
  } catch {
    // document.cookie or sessionStorage unavailable
  }

  // ─── Eagerly register auth fetch helpers ────────────────────
  // This ensures apiFetch() can attach auth headers even if it's called
  // before the providers.tsx useEffect runs (e.g., during first render
  // when useQuery fires). providers.tsx will call initAuthFetch again
  // with the full set of getters (userId, propertyId) — that's fine,
  // it just overwrites these.
  try {
    // Use dynamic import to avoid circular dependency at module level
    // (api.ts → client.ts is fine, but we want the import to resolve lazily)
    import('@/lib/api').then(({ initAuthFetch }) => {
      initAuthFetch(
        () => getAccessToken(),
        undefined,  // userId getter — will be registered by providers.tsx
        () => getCsrfToken(),
        undefined,  // propertyId getter — will be registered by providers.tsx
      )
    })
  } catch {
    // Import failed — providers.tsx will handle registration
  }
}

export function setAccessToken(token: string | null) {
  _accessToken = token
}

export function getAccessToken(): string | null {
  return _accessToken
}

export function setCsrfToken(token: string | null) {
  _csrfToken = token
  // Persist to sessionStorage so it survives page refresh within the same tab
  // (the cookie __meridian_csrf also survives, but this is a defense-in-depth fallback)
  try {
    if (typeof window !== 'undefined') {
      if (token) {
        sessionStorage.setItem(CSRF_SESSION_KEY, token)
      } else {
        sessionStorage.removeItem(CSRF_SESSION_KEY)
      }
    }
  } catch {
    // sessionStorage unavailable
  }
}

export function getCsrfToken(): string | null {
  return _csrfToken
}

/**
 * Try to recover CSRF token from cookie if in-memory value is null.
 * Called by api.ts before making auth requests when CSRF is missing.
 * Returns the recovered token or null.
 */
export function recoverCsrfToken(): string | null {
  if (_csrfToken) return _csrfToken
  try {
    if (typeof window !== 'undefined') {
      const cookieMatch = document.cookie.match(/(?:^|;\s*)__meridian_csrf=([^;]+)/)
      if (cookieMatch) {
        _csrfToken = cookieMatch[1]
        sessionStorage.setItem(CSRF_SESSION_KEY, _csrfToken)
        return _csrfToken
      }
      const stored = sessionStorage.getItem(CSRF_SESSION_KEY)
      if (stored) {
        _csrfToken = stored
        return _csrfToken
      }
    }
  } catch {}
  return null
}

// ─── Supabase Realtime Client ───────────────────────────────

/**
 * Initialize the Supabase client with the given config.
 * Called once when the realtime config is fetched from the server.
 */
export function initSupabaseClient(url: string, anonKey: string): SupabaseClient {
  if (_supabase && _supabaseUrl === url && _supabaseAnonKey === anonKey) {
    return _supabase
  }
  _supabaseUrl = url
  _supabaseAnonKey = anonKey
  _supabase = createSupabaseClient(url, anonKey, {
    realtime: {
      params: {
        eventsPerSecond: 100,
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  })
  return _supabase
}

/**
 * Fetch realtime config from the server and initialize the client.
 * Returns the Supabase client or null if not configured.
 * Deduplicates concurrent calls.
 */
export async function ensureSupabaseClient(): Promise<SupabaseClient | null> {
  // Already initialized
  if (_supabase) return _supabase

  // Deduplicate concurrent calls
  if (_initPromise) return _initPromise

  _initPromise = (async () => {
    try {
      // FAST PATH: Use NEXT_PUBLIC_ env vars if available (zero HTTP hop)
      // Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in Vercel/Render env.
      // This saves ~100-200ms by eliminating the /api/config/realtime round-trip.
      if (typeof window !== 'undefined') {
        const publicUrl = (window as unknown as Record<string, string | undefined>).__NEXT_PUBLIC_SUPABASE_URL__
          ?? process.env.NEXT_PUBLIC_SUPABASE_URL
        const publicAnonKey = (window as unknown as Record<string, string | undefined>).__NEXT_PUBLIC_SUPABASE_ANON_KEY__
          ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

        // Read from meta tags injected by layout.tsx (works even without NEXT_PUBLIC_ vars)
        const metaUrl = document.querySelector<HTMLMetaElement>('meta[name="supabase-url"]')?.content
        const metaAnonKey = document.querySelector<HTMLMetaElement>('meta[name="supabase-anon-key"]')?.content

        const url = publicUrl || metaUrl
        const anonKey = publicAnonKey || metaAnonKey

        if (url && anonKey) {
          console.info('[Realtime] Initialized from embedded config (zero-hop)')
          return initSupabaseClient(url, anonKey)
        }
      }

      // FALLBACK: Fetch config from server API
      const res = await fetch('/api/config/realtime')
      if (!res.ok) {
        console.warn('[Realtime] Config endpoint returned', res.status)
        return null
      }
      const data = await res.json()
      if (!data.url || !data.anonKey || !data.configured) {
        console.warn('[Realtime] Not configured:', data.error || 'missing url or anonKey')
        return null
      }
      return initSupabaseClient(data.url, data.anonKey)
    } catch (err) {
      console.warn('[Realtime] Failed to fetch config:', err)
      return null
    } finally {
      _initPromise = null
    }
  })()

  return _initPromise
}

/**
 * Get the current Supabase client (may be null if not yet initialized).
 * For use in synchronous contexts where async initialization is handled elsewhere.
 */
export function getSupabaseClient(): SupabaseClient | null {
  return _supabase
}

/**
 * Backward-compatible createClient.
 * Returns the Supabase client if initialized, or null.
 *
 * NOTE: For new code, prefer ensureSupabaseClient() (async) or
 * useRealtimeProvider() which handles initialization.
 */
export function createClient(): SupabaseClient | null {
  return _supabase
}

export function isDemoMode(): boolean {
  return false
}
