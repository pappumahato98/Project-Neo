'use client'

import { useEffect, useRef, useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { apiFetch } from '@/lib/api'
import { useAuthStore, useSettingsStore } from '@/lib/store'

/** System-wide session policy served by the backend (source of truth). */
interface SessionPolicy {
  /** minutes of inactivity before the server revokes the session; 0 = never */
  timeoutMinutes: number
  /** minutes before expiry the client shows its warning */
  warningMinutes: number
  enforcedBy: 'server'
}

/**
 * Maps the per-user (Settings → session) autoLogout preference to ms —
 * used as a FALLBACK when the system policy can't be fetched.
 */
function autoLogoutToMs(setting: string): number | null {
  switch (setting) {
    case '15min': return 15 * 60 * 1000
    case '30min': return 30 * 60 * 1000
    case '1hr':   return 60 * 60 * 1000
    case '2hr':   return 120 * 60 * 1000
    case 'never':  return null
    default:       return 30 * 60 * 1000 // fallback: 30min
  }
}

/** Minimum warning window regardless of policy size (5s for tiny timeouts). */
const MIN_WARNING_MS = 5_000

/** Activity events that reset the idle timer */
const ACTIVITY_EVENTS = [
  'mousedown',
  'mousemove',
  'keypress',
  'keydown',
  'scroll',
  'touchstart',
  'click',
] as const

/**
 * useAutoLogout — system-wide idle session handling.
 *
 * The SERVER is the source of truth: every authenticated request is checked
 * against the admin-configured inactivity policy (Admin Panel → Security →
 * Session Timeout) and stale sessions are revoked + rejected there. This
 * client timer mirrors the policy so the user SEES it coming:
 *
 *  - warning toast N minutes before expiry ("Session will expire in N
 *    minutes due to inactivity — stay active to keep working")
 *  - on timeout: calls /api/auth/logout, clears auth store and raises the
 *    global Session Expired dialog
 *  - any 401 SESSION_EXPIRED_INACTIVITY from the server drives the same
 *    dialog through lib/api.ts — backend-enforced either way
 */
export function useAutoLogout() {
  const { isAuthenticated, logout } = useAuthStore()
  const { settings } = useSettingsStore()

  // System-wide policy (server-configured by the admin) — wins over the
  // local user preference whenever it can be read.
  const { data: policy } = useQuery({
    queryKey: ['session-policy'],
    queryFn: () => apiFetch<SessionPolicy>('/api/config/session-policy'),
    enabled: isAuthenticated,
    staleTime: 60_000,
    retry: 1,
  })

  // Effective timeout: system policy (0 = never) → user preference → 30min
  const systemMs = policy && policy.timeoutMinutes > 0
    ? policy.timeoutMinutes * 60 * 1000
    : policy?.timeoutMinutes === 0 ? null : undefined
  const timeoutMs = systemMs !== undefined ? systemMs : autoLogoutToMs(settings.autoLogout)
  const warningMs = policy?.warningMinutes
    ? Math.max(policy.warningMinutes * 60 * 1000, MIN_WARNING_MS)
    : MIN_WARNING_MS

  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const warningTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const warningShownRef = useRef(false)
  const lastActivityAtRef = useRef<Date>(new Date())
  const isLoggingOutRef = useRef(false)

  const performLogout = useCallback(async () => {
    if (isLoggingOutRef.current) return
    isLoggingOutRef.current = true

    try {
      // Call server-side logout to clear refresh token cookie
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })
    } catch {
      // Network error — still clear local state
    }

    // Clear auth store
    logout()

    // ⑧ Session Expired State — the global dialog (mounted in Providers)
    // explains the sign-out and redirects to login with a countdown,
    // replacing the old silent page swap.
    import('@/components/shared/states/session-expired')
      .then(({ notifySessionExpired }) => notifySessionExpired(
        'Your session expired due to inactivity. Please log in again to continue.',
      ))
      .catch(() => {
        toast.info('You have been signed out due to inactivity')
      })

    // Reset refs
    isLoggingOutRef.current = false
    warningShownRef.current = false
  }, [logout])

  const resetTimers = useCallback(() => {
    // Clear existing timers
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current)
    if (warningTimerRef.current) clearTimeout(warningTimerRef.current)

    // Reset warning flag
    warningShownRef.current = false

    // Update last activity
    lastActivityAtRef.current = new Date()

    if (timeoutMs === null) return // disabled — no timers needed

    // Set warning timer (timeout − warning window)
    const warningDelay = Math.max(timeoutMs - warningMs, 0)
    if (warningDelay > 0) {
      warningTimerRef.current = setTimeout(() => {
        warningShownRef.current = true
        const warnMin = Math.max(1, Math.round(warningMs / 60_000))
        toast.warning(`Session will expire in ${warnMin} minute${warnMin > 1 ? 's' : ''} due to inactivity`, {
          description: 'Stay active to keep working — the session is enforced server-wide.',
          duration: warningMs, // keep the toast visible until logout
        })
      }, warningDelay)
    }

    // Set idle timer
    idleTimerRef.current = setTimeout(() => {
      performLogout()
    }, timeoutMs)
  }, [timeoutMs, warningMs, performLogout])

  useEffect(() => {
    // Only run when authenticated
    if (!isAuthenticated) {
      // Clean up timers when logged out
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current)
      if (warningTimerRef.current) clearTimeout(warningTimerRef.current)
      warningShownRef.current = false
      return
    }

    if (timeoutMs === null) return // disabled

    // Initialize timers
    resetTimers()

    // Activity handler — debounced to avoid excessive resets
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    const handleActivity = () => {
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => {
        resetTimers()
      }, 1000) // 1s debounce
    }

    // Register activity listeners
    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, handleActivity, { passive: true })
    }

    return () => {
      // Cleanup
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current)
      if (warningTimerRef.current) clearTimeout(warningTimerRef.current)
      if (debounceTimer) clearTimeout(debounceTimer)
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, handleActivity)
      }
    }
  }, [isAuthenticated, timeoutMs, warningMs, resetTimers])

  /** Get the last activity timestamp (call in event handlers, not during render) */
  const getLastActivityAt = useCallback(() => lastActivityAtRef.current, [])

  return {
    /** Getter for the last user activity timestamp (avoid accessing during render) */
    getLastActivityAt,
    /** Whether auto-logout is currently enabled (policy ≠ never) */
    isAutoLogoutEnabled: timeoutMs !== null,
    /** The effective timeout in ms (null if never) */
    timeoutMs,
    /** The system-wide policy from the server (null while loading) */
    sessionPolicy: policy ?? null,
  }
}

/**
 * Utility: get the auto-logout timeout in ms from a setting string.
 * Exported for use in components that need the value without the hook.
 */
export function getAutoLogoutMs(setting: string): number | null {
  return autoLogoutToMs(setting)
}
