'use client'

import React, { useEffect, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from 'next-themes'
import { useSettingsStore, useAuthStore, usePropertyStore } from '@/lib/store'
import { initAuthFetch } from '@/lib/api'
import { setAccessToken, getAccessToken, setCsrfToken, getCsrfToken } from '@/lib/supabase/client'
import { isSuperAdmin } from '@/lib/auth/super-admins'
import { GlobalErrorBoundary } from '@/components/error-boundary'
import { StaleBundleRecovery } from '@/components/shared/stale-bundle-recovery'
import { NetworkStatusManager } from '@/components/shared/network-status-manager'
import { SessionExpiredDialog } from '@/components/shared/states/session-expired'
import { setRealtimeQueryClient } from '@/hooks/use-realtime'

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // 2-minute staleTime: UI renders instantly from cache (0ms).
            // Data is silently refreshed in background after 2min.
            staleTime: 2 * 60 * 1000,
            // Cache data for 10 minutes even if unused (prevents re-fetch on tab switch)
            gcTime: 10 * 60 * 1000,
            retry: (failureCount, error) => {
              // Don't retry on auth errors — the user needs to re-login
              const msg = error instanceof Error ? error.message : String(error)
              if (msg.includes('Session expired') || msg.includes('401') || msg.includes('Unauthorized')) {
                return false
              }
              // Don't retry on permission errors
              if (msg.includes('Permission denied') || msg.includes('403')) {
                return false
              }
              // Retry up to 1 time for transient errors
              return failureCount < 1
            },
            refetchOnWindowFocus: false,
            // Keep previous data while new data loads (no flash/empty state)
            placeholderData: (previousData: unknown) => previousData,
          },
          mutations: {
            // Don't retry mutations by default — they are user-initiated actions
            retry: false,
          },
        },
      })
  )

  // Wire the QueryClient into the realtime system so that postgres_changes
  // events automatically invalidate the relevant React Query caches.
  useEffect(() => {
    setRealtimeQueryClient(queryClient)
  }, [queryClient])

  useEffect(() => {
    // Register auth fetch helpers
    initAuthFetch(
      () => getAccessToken(),
      () => useAuthStore.getState().user?.id ?? null,
      () => getCsrfToken(),
      () => usePropertyStore.getState().activeProperty?.id ?? null,
    )

    // Restore access token from persisted store into the client module
    // (usually already done by client.ts at module init, but this is a safety net)
    const persistedToken = useAuthStore.getState().token
    if (persistedToken && !getAccessToken()) {
      setAccessToken(persistedToken)
    }

    // Read CSRF token from cookie (if not already restored by client.ts)
    if (!getCsrfToken()) {
      const csrfFromCookie = document.cookie
        .split('; ')
        .find(row => row.startsWith('__meridian_csrf='))
        ?.split('=')[1]
      if (csrfFromCookie) {
        setCsrfToken(csrfFromCookie)
      }
    }

    // If we have a persisted auth state, mark hydrated immediately
    // (onRehydrateStorage handles this, but as a safety net):
    if (persistedToken) {
      useAuthStore.setState({ _hasHydrated: true })
      // Sync settings immediately since we're already authenticated
      useSettingsStore.getState().syncFromBackend(true)
      // Set canSwitchProperty immediately from persisted role + email (no async wait)
      // so the property switcher appears instantly on page load.
      const userRole = useAuthStore.getState().user?.role
      const userEmail = useAuthStore.getState().user?.email
      if (userRole) {
        // Super admin emails always get property switching access
        const isSuperAdminUser = userEmail ? isSuperAdmin(userEmail) : false
        const ROLE_LEVELS: Record<string, number> = { admin: 5, gm: 4, manager: 3, supervisor: 2, staff: 1 }
        usePropertyStore.getState().setCanSwitchProperty(
          isSuperAdminUser || (ROLE_LEVELS[userRole.toLowerCase()] ?? 0) >= 4
        )
      }
      // Sync properties from DB and set role-based switching permission
      usePropertyStore.getState().syncFromBackend(userRole, userEmail)
    }

    // Silent background refresh — validates the session without blocking UI
    const silentRefresh = async () => {
      try {
        // Get CSRF token — try in-memory first, then cookie
        let csrfForRefresh = getCsrfToken()
        if (!csrfForRefresh) {
          const cookieMatch = document.cookie.match(/(?:^|;\s*)__meridian_csrf=([^;]+)/)
          if (cookieMatch) csrfForRefresh = cookieMatch[1]
        }

        const headers: Record<string, string> = {}
        if (csrfForRefresh) {
          headers['X-CSRF-Token'] = csrfForRefresh
        }

        const res = await fetch('/api/auth/refresh', {
          method: 'POST',
          credentials: 'same-origin',
          headers,
        })

        if (res.ok) {
          const data = await res.json()
          if (data?.accessToken) {
            setAccessToken(data.accessToken)
            if (data.csrfToken) setCsrfToken(data.csrfToken)
            if (data.user) {
              useAuthStore.getState().login(data.user, data.accessToken)
              // Sync properties after refresh and update role-based switching
              usePropertyStore.getState().syncFromBackend(data.user.role, data.user.email)
            }
          }
        } else {
          // Refresh failed — clear persisted state silently (no redirect)
          useAuthStore.getState().logout()
          usePropertyStore.getState().setCanSwitchProperty(false)
          setAccessToken(null)
          setCsrfToken(null)
          // Clear stale cookies
          document.cookie = '__meridian_rt=; Path=/; Max-Age=0'
          document.cookie = '__meridian_csrf=; Path=/; Max-Age=0'
        }
      } catch {
        // Network error — keep persisted state, will retry later
      } finally {
        // Always mark hydrated so the UI renders
        useAuthStore.setState({ _hasHydrated: true })
      }
    }

    // Always try to refresh in the background (even if persisted state exists)
    // We check for the CSRF cookie (__meridian_csrf) instead of the refresh
    // cookie (__meridian_rt) because the refresh cookie is HttpOnly and
    // invisible to document.cookie. The CSRF cookie is always set alongside
    // the refresh cookie, so it's a reliable proxy for session existence.
    // Also check the in-memory token (restored by client.ts at module init).
    const hasSessionCookie = document.cookie.includes('__meridian_csrf=')
    const hasInMemoryToken = !!getAccessToken()
    if (persistedToken || hasInMemoryToken || hasSessionCookie) {
      silentRefresh()
    } else {
      useAuthStore.setState({ _hasHydrated: true })
    }
  }, [])

  // Sync settings when authenticated (state change)
  // Delay 1s to avoid thundering herd with dashboard queries on cold start.
  // Settings are less critical than dashboard data and can wait.
  useEffect(() => {
    const unsub = useAuthStore.subscribe((state, prev) => {
      if (!prev.isAuthenticated && state.isAuthenticated) {
        // Set canSwitchProperty immediately from the logged-in user's role + email
        const userRole = state.user?.role
        const userEmail = state.user?.email
        if (userRole) {
          const isSuperAdminUser = userEmail ? isSuperAdmin(userEmail) : false
          const ROLE_LEVELS: Record<string, number> = { admin: 5, gm: 4, manager: 3, supervisor: 2, staff: 1 }
          usePropertyStore.getState().setCanSwitchProperty(
            isSuperAdminUser || (ROLE_LEVELS[userRole.toLowerCase()] ?? 0) >= 4
          )
        }
        // Sync properties from backend so the property list is fresh after login
        usePropertyStore.getState().syncFromBackend(userRole, userEmail)
        setTimeout(() => {
          useSettingsStore.getState().syncFromBackend(true)
        }, 1_000)
      } else if (prev.isAuthenticated && !state.isAuthenticated) {
        // User logged out — clear canSwitchProperty so it doesn't persist
        usePropertyStore.getState().setCanSwitchProperty(false)
      }
    })
    return unsub
  }, [])

  // ── Property Switch: Clear ALL React Query caches ──
  // When the user switches properties, all cached data belongs to the old
  // property and must be removed (not just invalidated) to prevent showing
  // stale data from the old property as placeholderData.
  useEffect(() => {
    const handlePropertySwitch = () => {
      // Remove ALL cached data — next render will trigger fresh fetches
      // with the new x-property-id header automatically attached by apiFetch.
      // Using removeQueries instead of invalidateQueries ensures we don't
      // briefly show old property data as placeholderData.
      queryClient.removeQueries()
      // Also force-refresh settings for the new property
      useSettingsStore.getState().syncFromBackend(true)
    }

    window.addEventListener('property-switched', handlePropertySwitch)
    return () => window.removeEventListener('property-switched', handlePropertySwitch)
  }, [queryClient])

  // ── Sync property name ↔ settings hotelName (bidirectional) ──
  // activeProperty is the single source of truth for display (sidebar, header, etc.)
  // settings store holds the backend-persisted value.
  // When either changes, we keep the other in sync.
  useEffect(() => {
    // Settings → Property sync (e.g., settings loaded from backend on initial load)
    const unsubSettings = useSettingsStore.subscribe((state, prev) => {
      const propStore = usePropertyStore.getState()

      const newHotelName = state.settings.hotelName
      const prevHotelName = prev.settings.hotelName
      if (newHotelName !== prevHotelName && newHotelName && propStore.activeProperty.name !== newHotelName) {
        propStore.updateActiveProperty({ name: newHotelName })
      }

      const newHotelCode = state.settings.hotelCode
      const prevHotelCode = prev.settings.hotelCode
      if (newHotelCode !== prevHotelCode && newHotelCode && propStore.activeProperty.code !== newHotelCode) {
        propStore.updateActiveProperty({ code: newHotelCode })
      }

      const newCity = state.settings.city
      const prevCity = prev.settings.city
      if (newCity !== prevCity && newCity && propStore.activeProperty.city !== newCity) {
        propStore.updateActiveProperty({ city: newCity })
      }
    })

    // Property → Settings sync (e.g., user switched property, edited name in settings)
    const unsubProperty = usePropertyStore.subscribe((state, prev) => {
      const settingsStore = useSettingsStore.getState()

      const newName = state.activeProperty.name
      const prevName = prev.activeProperty.name
      if (newName !== prevName && newName && settingsStore.settings.hotelName !== newName) {
        // Local sync only — mutation sites (SettingsModule, SettingsDialog, header)
        // already call saveToBackend for persistence.
        settingsStore.updateSettings({ hotelName: newName })
      }

      const newCode = state.activeProperty.code
      const prevCode = prev.activeProperty.code
      if (newCode !== prevCode && newCode && settingsStore.settings.hotelCode !== newCode) {
        settingsStore.updateSettings({ hotelCode: newCode })
      }

      const newCity = state.activeProperty.city
      const prevCity = prev.activeProperty.city
      if (newCity !== prevCity && newCity && settingsStore.settings.city !== newCity) {
        settingsStore.updateSettings({ city: newCity })
      }
    })

    return () => {
      unsubSettings()
      unsubProperty()
    }
  }, [])

  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem storageKey="fixoria-theme" disableTransitionOnChange>
      <GlobalErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <StaleBundleRecovery />
          {/* ── Global 10-state infrastructure ──
              ④ offline banner + ⑤ slow-network banner (auto-managed,
              refetches queries on reconnect) and ⑧ session-expired dialog
              (fired by lib/api.ts on final 401). */}
          <NetworkStatusManager />
          <SessionExpiredDialog />
          {children}
        </QueryClientProvider>
      </GlobalErrorBoundary>
    </ThemeProvider>
  )
}