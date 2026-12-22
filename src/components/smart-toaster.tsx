'use client'

/**
 * SmartToaster — the app's single <Toaster> (replaces the hard-coded one in
 * the root layout).
 *
 * Admin-configurable through Admin Panel → Display → Toast Notifications
 * (SystemSetting rows, shared property-wide):
 *
 *   • position per device class — mobile/tablet (< 1024px) and desktop
 *     (≥ 1024px) are configured separately. Defaults match the user
 *     request: mobile/tablet = top-right, desktop = top-center.
 *   • duration — the default timer for every toast (individual toasts
 *     that carry their own duration, e.g. punch-code confirmations,
 *     still override it).
 *   • visibleToasts — how many stack on screen at once.
 *
 * The device class reacts LIVE: resizing across the 1024px breakpoint
 * re-anchors the stack instantly, and saving a new position in the admin
 * console moves toasts on every already-open screen.
 *
 * Also hosts two property-wide display side effects that must live for the
 * whole app lifetime:
 *   • forces a settings sync on boot so the console (and every display
 *     toggle) starts from the DB truth, not stale localStorage
 *   • applies the `ui-no-anim` <html> class when Admin → Display →
 *     "UI animations" is off.
 */

import * as React from 'react'
import { Toaster } from 'sonner'
import { useAuthStore, useSettingsStore } from '@/lib/store'

/** Desktop = the app's lg breakpoint; below it phones/tablets share a class. */
const DESKTOP_QUERY = '(min-width: 1024px)'

function useIsDesktop() {
  // False on the server AND the very first client render — SSR markup and
  // the first hydration pass both use the mobile/tablet position, so the
  // section markup never mismatches; the effect re-anchors right after.
  const [isDesktop, setIsDesktop] = React.useState(false)
  React.useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY)
    const update = () => setIsDesktop(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])
  return isDesktop
}

export function SmartToaster() {
  const settings = useSettingsStore((s) => s.settings)
  const syncFromBackend = useSettingsStore((s) => s.syncFromBackend)
  const isDesktop = useIsDesktop()

  // SSR / first hydration pass always renders the mobile default position —
  // sonner stamps data-y-position / data-x-position attributes on the
  // toaster element, and the persisted store may already hold a custom
  // position on the client, so switching before mount would mismatch.
  const [mounted, setMounted] = React.useState(false)
  React.useEffect(() => setMounted(true), [])

  // Boot sync — zustand-persist may carry _loaded=true from a previous
  // session, so force a refresh of the DB truth on every app load.
  // UNAUTHENTICATED (login page, post-logout): skip — /api/settings requires
  // a session, so the call is a guaranteed 401 → dead refresh roundtrip.
  // The login page renders from the persisted localStorage settings, and
  // Providers re-syncs right after a successful sign-in.
  React.useEffect(() => {
    if (!useAuthStore.getState().isAuthenticated) return
    void syncFromBackend(true)
  }, [syncFromBackend])

  // Display → "UI animations" — one class on <html> kills transitions /
  // animations app-wide (0.01ms instead of none so components that wait
  // for transitionend events still unmount cleanly).
  React.useEffect(() => {
    document.documentElement.classList.toggle('ui-no-anim', settings.displayUiAnimations === false)
  }, [settings.displayUiAnimations])

  const position = !mounted
    ? 'top-right' // matches the SSR markup exactly
    : isDesktop
      ? settings.displayToastDesktopPosition
      : settings.displayToastMobilePosition

  return (
    <Toaster
      position={position}
      // top toasts clear the sticky app header (3.5rem + safe-area) on every
      // device class instead of covering the bell / search controls
      offset={{ top: 'calc(4.25rem + max(0px, env(safe-area-inset-top)))' }}
      mobileOffset={{ top: 'calc(4.25rem + max(0px, env(safe-area-inset-top)))' }}
      duration={settings.displayToastDuration}
      visibleToasts={settings.displayToastMaxVisible}
    />
  )
}
