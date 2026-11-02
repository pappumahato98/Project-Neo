'use client'

/**
 * NetworkStatusBanner — global No-Internet & Slow-Network states.
 *
 * Mounted once in the AppShell, directly under the header:
 *   • OFFLINE (red)    — "No internet connection · N drafts protected",
 *                        with a Check-now action. Auto-dismisses the
 *                        moment the 'online' event fires.
 *   • SLOW   (amber)   — non-blocking, dismissible advisory while
 *                        apiFetch responses run long. Keeps the app
 *                        fully usable.
 */

import * as React from 'react'
import { CloudOff, RefreshCw, Timer, Wifi, WifiOff, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useNetworkSpeed, useOnlineStatus } from '@/hooks/use-network-status'
import { useUnsavedDraftsCount } from '@/hooks/use-unsaved-drafts'
import { Button } from '@/components/ui/button'

export function NetworkStatusBanner() {
  const online = useOnlineStatus()
  const { isSlow } = useNetworkSpeed()
  const unsaved = useUnsavedDraftsCount()
  const [slowDismissedAt, setSlowDismissedAt] = React.useState<number | null>(null)
  const [checking, setChecking] = React.useState(false)

  // A fresh slow verdict re-shows a previously dismissed banner.
  const showSlow = isSlow && (slowDismissedAt === null || Date.now() - slowDismissedAt > 60_000)

  const checkNow = async () => {
    setChecking(true)
    try {
      // Cheap authenticated probe — fires api:timing too, which feeds
      // the slow-network detector and may clear the slow state itself.
      await fetch('/api/health', { cache: 'no-store' })
    } catch {
      // still offline — the banner remains
    } finally {
      setTimeout(() => setChecking(false), 600)
    }
  }

  if (online && !showSlow) return null

  return (
    <div
      data-state={online ? 'slow-network' : 'offline'}
      role="status"
      aria-live="polite"
      className={cn(
        'sticky top-0 z-30 w-full border-b px-3 py-2 text-xs',
        online
          ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200'
          : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-200',
      )}
    >
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          {online
            ? <Timer className="size-4 shrink-0" aria-hidden />
            : <WifiOff className="size-4 shrink-0 animate-pulse" aria-hidden />}
          <p className="min-w-0 truncate">
            {online ? (
              <>
                <span className="font-semibold">Slow network.</span>{' '}
                Responses are delayed — everything keeps working, it may just take a moment.
              </>
            ) : (
              <>
                <span className="font-semibold">No internet connection.</span>{' '}
                You can keep working —{' '}
                {unsaved > 0 ? (
                  <span className="font-medium">
                    {unsaved} unsaved {unsaved === 1 ? 'draft is' : 'drafts are'} protected on this device
                  </span>
                ) : (
                  'your last loaded data stays available'
                )}
                . We&apos;ll reconnect automatically.
              </>
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {online ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-[11px] text-amber-800 hover:bg-amber-100 dark:text-amber-200 dark:hover:bg-amber-900/40"
              onClick={() => setSlowDismissedAt(Date.now())}
            >
              <X className="size-3.5" /> Dismiss
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              className="h-7 gap-1 border-red-300 bg-transparent px-2 text-[11px] text-red-800 hover:bg-red-100 dark:border-red-800 dark:text-red-200 dark:hover:bg-red-900/40"
              onClick={checkNow}
              disabled={checking}
            >
              {checking ? <RefreshCw className="size-3.5 animate-spin" /> : <Wifi className="size-3.5" />}
              {checking ? 'Checking…' : 'Check now'}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * OfflineIndicator — tiny dot for the app header. Shows red when offline,
 * amber pulse when the network is slow. Optional; pairs with the banner.
 */
export function NetworkStatusDot() {
  const online = useOnlineStatus()
  const { isSlow } = useNetworkSpeed()
  if (online && !isSlow) return null
  return (
    <span
      data-state={online ? 'slow-network' : 'offline'}
      title={online ? 'Slow network detected' : 'You are offline — unsaved work is protected locally'}
      className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium"
      aria-live="polite"
    >
      {online ? (
        <span className="flex items-center gap-1.5 border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
          <Timer className="size-3" aria-hidden /> Slow network
        </span>
      ) : (
        <span className="flex items-center gap-1.5 border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300">
          <CloudOff className="size-3" aria-hidden /> Offline
        </span>
      )}
    </span>
  )
}
