'use client'

import { useEffect, useRef, useCallback } from 'react'
import { toast } from 'sonner'
import { useAuthStore, useSettingsStore } from '@/lib/store'

/**
 * Maps the autoLogout setting value to milliseconds.
 * Returns null for 'never'.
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

/** How long before expiry to show the warning toast (1 minute) */
const WARNING_BEFORE_MS = 60_000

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
 * useAutoLogout — tracks user activity and auto-logouts when idle time
 * exceeds the configured timeout from the Settings store.
 *
 * - Shows a warning toast 1 minute before auto-logout
 * - On timeout: calls /api/auth/logout, clears auth store, shows toast
 * - Exposes `lastActivityAt` for UI display
 */
export function useAutoLogout() {
  const { isAuthenticated, logout } = useAuthStore()
  const { settings } = useSettingsStore()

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
      .then(({ notifySessionExpired }) => notifySessionExpired())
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

    const timeoutMs = autoLogoutToMs(settings.autoLogout)
    if (timeoutMs === null) return // 'never' — no timers needed

    // Set warning timer (timeout - 1 minute)
    const warningDelay = Math.max(timeoutMs - WARNING_BEFORE_MS, 0)
    if (warningDelay > 0) {
      warningTimerRef.current = setTimeout(() => {
        warningShownRef.current = true
        toast.warning('Session will expire in 1 minute due to inactivity', {
          duration: WARNING_BEFORE_MS, // keep the toast visible until logout
        })
      }, warningDelay)
    }

    // Set idle timer
    idleTimerRef.current = setTimeout(() => {
      performLogout()
    }, timeoutMs)
  }, [settings.autoLogout, performLogout])

  useEffect(() => {
    // Only run when authenticated
    if (!isAuthenticated) {
      // Clean up timers when logged out
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current)
      if (warningTimerRef.current) clearTimeout(warningTimerRef.current)
      warningShownRef.current = false
      return
    }

    const timeoutMs = autoLogoutToMs(settings.autoLogout)
    if (timeoutMs === null) return // 'never'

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
  }, [isAuthenticated, settings.autoLogout, resetTimers])

  /** Get the last activity timestamp (call in event handlers, not during render) */
  const getLastActivityAt = useCallback(() => lastActivityAtRef.current, [])

  return {
    /** Getter for the last user activity timestamp (avoid accessing during render) */
    getLastActivityAt,
    /** Whether auto-logout is currently enabled (not 'never') */
    isAutoLogoutEnabled: autoLogoutToMs(settings.autoLogout) !== null,
    /** The configured timeout in ms (null if 'never') */
    timeoutMs: autoLogoutToMs(settings.autoLogout),
  }
}

/**
 * Utility: get the auto-logout timeout in ms from a setting string.
 * Exported for use in components that need the value without the hook.
 */
export function getAutoLogoutMs(setting: string): number | null {
  return autoLogoutToMs(setting)
}
