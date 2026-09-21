'use client'

import React, { useState, useEffect } from 'react'
import { useAuthStore, usePropertyStore } from '@/lib/store'
import { Building2, Loader2 } from 'lucide-react'

// All module imports are deferred to useEffect to minimize Turbopack's
// initial compilation scope and prevent OOM in memory-constrained environments.

export default function Home() {
  const { isAuthenticated, _hasHydrated, user } = useAuthStore()
  const { activeProperty } = usePropertyStore()
  const [loginModule, setLoginModule] = useState<React.ComponentType | null>(null)
  const [appShellModule, setAppShellModule] = useState<React.ComponentType | null>(null)
  const [propertySelectorModule, setPropertySelectorModule] = useState<React.ComponentType<{ onSelect: () => void }> | null>(null)

  // Persist property selection in sessionStorage so it survives page refreshes
  // within the same browser session, but resets on new session (tab close).
  const [propertySelected, setPropertySelected] = useState(() => {
    if (typeof window !== 'undefined') {
      return sessionStorage.getItem('meridian-property-selected') === 'true'
    }
    return false
  })

  const handlePropertySelected = () => {
    sessionStorage.setItem('meridian-property-selected', 'true')
    setPropertySelected(true)
  }

  // Determine if user needs property selection (admin/gm/manager with full access)
  const needsPropertySelection = isAuthenticated && (
    user?.role === 'admin' || user?.role === 'gm' || user?.role === 'manager'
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

  // Reset property selection state when user logs out
  useEffect(() => {
    if (!isAuthenticated) {
      sessionStorage.removeItem('meridian-property-selected')
      setPropertySelected(false)
    }
  }, [isAuthenticated])

  // Hydration loading state
  if (!_hasHydrated) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50 dark:from-gray-950 dark:via-gray-900 dark:to-gray-950">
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
      <div className="min-h-screen flex items-center justify-center">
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
        <div className="min-h-screen flex items-center justify-center">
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
