'use client'

import React from 'react'
import { cn } from '@/lib/utils'
import { Gauge, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useNetworkStatus } from '@/hooks/use-network-status'

/**
 * ⑤ Slow Network State — a dismissible banner that appears when the
 * connection is degraded (latency probe slow, or 2g/slow-2g effective type,
 * or data-saver on). Rendered globally by <NetworkStatusManager />.
 *
 * **Accessibility:** role="status" + aria-live="polite" (it's advisory,
 * not blocking). Dismissible because it must never block work.
 *
 * @example
 * // Custom placement (NetworkStatusManager already renders one):
 * <SlowNetworkBanner onDismiss={() => setShow(false)} />
 */
export function SlowNetworkBanner({
  latencyMs,
  onDismiss,
  className,
}: {
  /** current measured round-trip in ms (falls back to the hook's value) */
  latencyMs?: number
  onDismiss?: () => void
  className?: string
}) {
  const { latencyMs: hookLatency, connectionLabel } = useNetworkStatus()
  const latency = latencyMs ?? hookLatency
  const [dismissedAt, setDismissedAt] = React.useState<number | null>(null)

  // Re-arm dismissibility every 5 minutes
  const dismissedRecently =
    dismissedAt !== null && Date.now() - dismissedAt < 5 * 60 * 1000

  const handleDismiss = () => {
    setDismissedAt(Date.now())
    onDismiss?.()
  }

  if (dismissedRecently) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'flex flex-wrap items-center justify-center gap-2 border-b border-status-warning-border bg-status-warning px-4 py-1.5 text-xs text-status-warning-foreground',
        className,
      )}
    >
      <Gauge className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="font-medium">Slow network detected</span>
      <span className="hidden sm:inline">
        — things may take longer than usual
        {latency != null && <> (≈{Math.round(latency / 100) / 10}s round-trip{connectionLabel ? ` · ${connectionLabel}` : ''})</>}
      </span>
      <span className="hidden md:inline text-status-warning-foreground/70">. Your actions still save normally.</span>
      <Button
        variant="ghost"
        size="sm"
        onClick={handleDismiss}
        aria-label="Dismiss slow network notice"
        className="ml-1 h-6 w-6 p-0 text-status-warning-foreground hover:bg-status-warning-border"
      >
        <X className="size-3.5" aria-hidden="true" />
      </Button>
    </div>
  )
}
