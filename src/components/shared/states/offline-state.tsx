'use client'

import React from 'react'
import { cn } from '@/lib/utils'
import { RefreshCw, WifiOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { StateContainer } from './state-visual'
import { useNetworkStatus } from '@/hooks/use-network-status'

/**
 * ④ No Internet State — two flavors:
 *
 *  - `<OfflineState />`   full block shown where content can't load offline
 *  - `<OfflineBanner />`  slim fixed banner (rendered globally by
 *                         NetworkStatusManager — rarely used directly)
 *
 * **Accessibility:** banner is role="alert"; block is role="status".
 * **Behavior:** the banner pings the health endpoint and auto-hides when the
 * connection returns; the block's Retry button forces a re-check.
 *
 * @example
 * {isError && offline ? <OfflineState onRetry={checkNow} /> : <ErrorState … />}
 */
export function OfflineState({
  onRetry,
  description = 'It looks like you lost your internet connection. Unsaved work stays on this device — reconnect to sync.',
  className,
}: {
  onRetry?: () => void
  description?: React.ReactNode
  className?: string
}) {
  const { checkNow } = useNetworkStatus()
  return (
    <StateContainer
      icon={WifiOff}
      tone="warning"
      size="lg"
      title="No internet connection"
      description={description}
      action={
        <Button variant="outline" size="sm" onClick={onRetry ?? checkNow}>
          <RefreshCw className="size-3.5" aria-hidden="true" />
          Retry connection
        </Button>
      }
      className={className}
    />
  )
}

/**
 * Fixed top banner shown while the browser reports offline.
 * Auto-managed by <NetworkStatusManager /> — import only for custom layouts.
 */
export function OfflineBanner({ onRetry }: { onRetry?: () => void }) {
  return (
    <div
      role="alert"
      aria-live="assertive"
      aria-label="Offline — reconnecting"
      className="fixed inset-x-0 top-0 z-[60] flex items-center justify-center gap-2.5 border-b border-status-warning-border bg-status-warning px-4 py-2 text-sm text-status-warning-foreground shadow-sm"
    >
      <span className="relative flex size-2.5" aria-hidden="true">
        <span className="state-ping-soft absolute inline-flex h-full w-full rounded-full bg-status-warning-foreground/60" />
        <span className="relative inline-flex size-2.5 rounded-full bg-status-warning-foreground" />
      </span>
      <WifiOff className="size-4 shrink-0" aria-hidden="true" />
      <span className="font-medium">You&apos;re offline</span>
      <span className="hidden sm:inline">— reconnecting automatically…</span>
      {onRetry && (
        <button
          onClick={onRetry}
          className="ml-1 inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium underline-offset-2 hover:underline"
        >
          <RefreshCw className="size-3.5" aria-hidden="true" />
          Retry now
        </button>
      )}
    </div>
  )
}
