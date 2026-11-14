'use client'

import React from 'react'
import { toast } from 'sonner'
import { useQueryClient } from '@tanstack/react-query'
import { useNetworkStatus } from '@/hooks/use-network-status'
import { OfflineBanner } from '@/components/shared/states/offline-state'
import { SlowNetworkBanner } from '@/components/shared/states/slow-network'

/**
 * NetworkStatusManager — mounts the global connectivity banners once
 * (inside Providers, above the app shell). Renders:
 *
 *  - `OfflineBanner`    fixed at the top while offline; auto-hides on
 *                       reconnect (also fires a "Back online" toast and
 *                       refetches all stale React Query caches)
 *  - `SlowNetworkBanner`slim advisory strip while the connection is
 *                       degraded; user-dismissable
 *
 * The banner pushes content down (not overlay-on-content) by adding a
 * spacer — the fixed visual sits above the header and the app receives a
 * matching padding so nothing is covered.
 */
export function NetworkStatusManager() {
  const { online, isSlowNetwork, quality, checkNow } = useNetworkStatus()
  const queryClient = useQueryClient()
  const wasOffline = React.useRef(false)
  const [slowDismissed, setSlowDismissed] = React.useState(false)
  const [hadSlow, setHadSlow] = React.useState(false)
  // Mount-gate: connectivity is browser-only information, so the banners are
  // never rendered during SSR. This guarantees identical server/client markup
  // (no hydration mismatch / leaked DOM) even when the client is truly offline.
  const [mounted, setMounted] = React.useState(false)
  React.useEffect(() => setMounted(true), [])

  // Track transitions: offline → online triggers toast + refetch
  React.useEffect(() => {
    if (!online) {
      wasOffline.current = true
      return
    }
    if (wasOffline.current) {
      wasOffline.current = false
      toast.success('Back online', {
        description: 'Refreshing your data…',
        duration: 2500,
      })
      // Refetch everything stale now that we're back
      queryClient.invalidateQueries()
    }
  }, [online, queryClient])

  // Reset the slow-network dismissal when quality improves
  React.useEffect(() => {
    if (isSlowNetwork) {
      setHadSlow(true)
      return
    }
    if (hadSlow && !isSlowNetwork) {
      setSlowDismissed(false)
      setHadSlow(false)
    }
  }, [isSlowNetwork, hadSlow])

  const showOffline = mounted && !online
  const showSlow = mounted && online && isSlowNetwork && !slowDismissed && quality !== 'unknown'

  return (
    <>
      {showOffline && (
        <>
          {/* spacer reserves the in-shell row the fixed banner occupies —
              inside SidebarInset it pushes the header down without adding
              document height (which previously broke the h-svh lock) */}
          <div aria-hidden="true" className="h-9 w-full shrink-0" />
          <OfflineBanner onRetry={() => void checkNow()} />
        </>
      )}
      {showSlow && (
        <SlowNetworkBanner onDismiss={() => setSlowDismissed(true)} />
      )}
    </>
  )
}
