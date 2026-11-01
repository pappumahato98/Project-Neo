'use client'

import React from 'react'
import { cn } from '@/lib/utils'
import { AlertTriangle, RefreshCw, ServerCrash, WifiOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { StateContainer } from './state-visual'

/**
 * ③ ErrorState — rendered when data fetching or an operation fails.
 *
 * Automatically differentiates three error kinds:
 *  - **offline**   → `navigator.onLine === false` (WifiOff icon, retry = reconnect)
 *  - **server**    → message hints the backend is unreachable (ServerCrash icon)
 *  - **generic**   → anything else (AlertTriangle icon)
 *
 * **Accessibility:** role="alert" + aria-live="assertive".
 *
 * @example
 * // Full block with retry (refetch from useQuery)
 * <ErrorState message={(error as Error)?.message} onRetry={() => refetch()} />
 *
 * // Inline banner inside a panel
 * <ErrorState message="Could not save" variant="inline" onRetry={save} />
 */
export function ErrorState({
  message,
  title,
  onRetry,
  variant = 'full',
  retryLabel = 'Try Again',
  className,
}: {
  message?: string
  title?: string
  onRetry?: () => void
  /** full: centered block · inline: compact row */
  variant?: 'full' | 'inline'
  retryLabel?: string
  className?: string
}) {
  const displayMessage = message || 'Something went wrong. Please try again.'
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false
  const serverDown = /server unavailable|failed to fetch|network error|service temporarily/i.test(displayMessage)
  const kind = offline ? 'offline' : serverDown ? 'server' : 'generic'
  const icon = kind === 'offline' ? WifiOff : kind === 'server' ? ServerCrash : AlertTriangle
  const resolvedTitle =
    title ?? (kind === 'offline' ? "You're offline" : kind === 'server' ? 'Server unreachable' : 'Error')
  const hint =
    kind === 'offline'
      ? 'Check your internet connection and try again.'
      : kind === 'server'
        ? "We can't reach the server right now. Your data is safe — try again in a moment."
        : displayMessage

  if (variant === 'inline') {
    return (
      <div
        role="alert"
        aria-live="assertive"
        aria-label={resolvedTitle}
        className={cn(
          'flex items-center gap-2 rounded-md border border-status-danger-border bg-status-danger px-3 py-2 text-sm text-status-danger-foreground',
          className,
        )}
      >
        {React.createElement(icon, { className: 'size-4 shrink-0', 'aria-hidden': true })}
        <span className="flex-1 truncate-cell-full">{hint}</span>
        {onRetry && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onRetry}
            className="h-7 shrink-0 px-2 text-status-danger-foreground hover:bg-status-danger-border"
            aria-label={retryLabel}
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            <span className="sr-only">{retryLabel}</span>
          </Button>
        )}
      </div>
    )
  }

  return (
    <StateContainer
      role="alert"
      ariaLive="assertive"
      icon={icon}
      tone={kind === 'offline' ? 'warning' : 'danger'}
      title={resolvedTitle}
      description={hint}
      action={
        onRetry && (
          <Button variant="outline" size="sm" onClick={onRetry} aria-label={retryLabel}>
            <RefreshCw className="size-3.5" aria-hidden="true" />
            {retryLabel}
          </Button>
        )
      }
      className={className}
    />
  )
}
