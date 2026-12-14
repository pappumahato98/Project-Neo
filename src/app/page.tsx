'use client'

import React, { useState, useEffect } from 'react'
import { useAuthStore, usePropertyStore } from '@/lib/store'
import { isSuperAdmin } from '@/lib/auth/super-admins'
import { useWelcomePropertySwitcher } from '@/hooks/use-welcome-property-switcher'
import { Building2, Loader2 } from 'lucide-react'

// All module imports are deferred to useEffect to minimize Turbopack's
// initial compilation scope and prevent OOM in memory-constrained environments.

// ─── Device Fingerprint & Property Selection Persistence ───────────
// Uses localStorage (not sessionStorage) with a key that includes userId
// and a device fingerprint, so re-login from the same device skips the
// "Select Property" popup.

function getDeviceFingerprint(): string {
  if (typeof window === 'undefined') return ''
  const ua = navigator.userAgent
  const sw = screen.width
  const sh = screen.height
  // Simple hash of userAgent + screen dimensions
  const str = `${ua}|${sw}|${sh}`
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i)
    hash = ((hash << 5) - hash) + char
    hash |= 0
  }
  return Math.abs(hash).toString(36)
}

function getPropertySelectedKey(userId: string): string {
  return `meridian-prop-sel:${userId}:${getDeviceFingerprint()}`
}

export default function Home() {
  const { isAuthenticated, _hasHydrated, user } = useAuthStore()
  const { activeProperty } = usePropertyStore()
  const [loginModule, setLoginModule] = useState<React.ComponentType | null>(null)
  const [appShellModule, setAppShellModule] = useState<React.ComponentType | null>(null)
  const [propertySelectorModule, setPropertySelectorModule] = useState<React.ComponentType<{ onSelect: () => void }> | null>(null)

  // Persist property selection in localStorage keyed by userId + device fingerprint
  // so it survives tab close and re-login from the same device.
  const [propertySelected, setPropertySelected] = useState(() => {
    if (typeof window !== 'undefined') {
      const key = user?.id ? getPropertySelectedKey(user.id) : null
      return key ? localStorage.getItem(key) === 'true' : false
    }
    return false
  })

  const handlePropertySelected = () => {
    if (user?.id) {
      const key = getPropertySelectedKey(user.id)
      localStorage.setItem(key, 'true')
    }
    // Auto-dismiss the welcome overlay since user just selected a property
    if (typeof window !== 'undefined') {
      sessionStorage.setItem('meridian-welcome-dismissed', 'true')
    }
    setPropertySelected(true)
  }

  // Feature flag (admin toggle "welcome_property_switcher"): when disabled,
  // users skip the property selector welcome flow entirely. While the flag
  // value is still loading we hold the selector back (brief spinner) so the
  // dialog never flashes and unmounts when the flag resolves to disabled.
  const {
    enabled: welcomeSwitcherEnabled,
    isLoading: welcomeSwitcherLoading,
  } = useWelcomePropertySwitcher({ enabled: isAuthenticated })

  // Determine if user needs property selection (admin + super admin emails only)
  // GM, manager, supervisor, staff do NOT get the property switcher.
  const needsPropertySelection = welcomeSwitcherEnabled && !welcomeSwitcherLoading && isAuthenticated && (
    user?.role === 'admin' ||
    (user?.email && isSuperAdmin(user.email))
  ) && !propertySelected

  // Load modules on demand based on auth state
  useEffect(() => {
    if (_hasHydrated && !isAuthenticated && !loginModule) {
      import('@/components/auth/login-page').then(m => setLoginModule(() => m.LoginPage))
    }
  }, [_hasHydrated, isAuthenticated, loginModule])

  useEffect(() => {
    if (_hasHydrated && isAuthenticated && !needsPropertySelection && !appShellModule) {
      import('@/components/layout/app-shell').then(m => setAppShellModule(() => m.AppShell))
    }
  }, [_hasHydrated, isAuthenticated, needsPropertySelection, appShellModule])

  useEffect(() => {
    if (_hasHydrated && isAuthenticated && needsPropertySelection && !propertySelectorModule) {
      import('@/components/shared/property-selector-dialog').then(m => setPropertySelectorModule(() => m.PropertySelectorDialog))
    }
  }, [_hasHydrated, isAuthenticated, needsPropertySelection, propertySelectorModule])

  // Reset property selection state when user logs out — but DON'T clear localStorage
  // so re-login from the same device skips the popup.
  useEffect(() => {
    if (!isAuthenticated) {
      setPropertySelected(false)
    }
  }, [isAuthenticated])

  // Re-evaluate property selection when user changes (e.g., different user logs in on same device)
  useEffect(() => {
    if (isAuthenticated && user?.id) {
      const key = getPropertySelectedKey(user.id)
      const isSelected = localStorage.getItem(key) === 'true'
      setPropertySelected(isSelected)
    }
  }, [isAuthenticated, user?.id])

  // Listen for 'property:switch' custom event to re-trigger the property selector dialog.
  // Clears the localStorage flag for the current user/device and sets propertySelected to false,
  // which causes the PropertySelectorDialog to render again.
  useEffect(() => {
    const handler = () => {
      if (user?.id) {
        const key = getPropertySelectedKey(user.id)
        localStorage.removeItem(key)
      }
      setPropertySelected(false)
    }
    window.addEventListener('property:switch', handler)
    return () => window.removeEventListener('property:switch', handler)
  }, [user?.id])

  // Hydration loading state
  if (!_hasHydrated) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50 dark:from-digital-blue-950 dark:via-digital-blue-900 dark:to-digital-blue-950">
        <div className="flex flex-col items-center gap-4">
          <div className="flex size-16 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500 to-amber-700 text-white shadow-lg shadow-amber-500/25">
            <Building2 className="size-8" />
          </div>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Loading Meridian PMS...
          </div>
        </div>
      </div>
    )
  }

  // Loading state while modules are being imported
  if (!isAuthenticated && !loginModule) {
    return (
      <div className="min-h-dvh flex items-center justify-center">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (!isAuthenticated) {
    const LoginPage = loginModule!
    return <LoginPage />
  }

  // Property selection for admin/full-access users
  if (needsPropertySelection) {
    if (!propertySelectorModule) {
      return (
        <div className="min-h-dvh flex items-center justify-center">
          <Loader2 className="size-8 animate-spin text-muted-foreground" />
        </div>
      )
    }
    const PropertySelector = propertySelectorModule
    return <PropertySelector onSelect={handlePropertySelected} />
  }

  // Loading AppShell
  if (!appShellModule) {
    return (
      <div className="h-svh flex items-center justify-center">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  const AppShell = appShellModule
  return <AppShell />
}
