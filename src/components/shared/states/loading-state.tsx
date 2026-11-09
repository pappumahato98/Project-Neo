'use client'

import React from 'react'
import { cn } from '@/lib/utils'
import { Loader2 } from 'lucide-react'

/**
 * ② LoadingState — skeleton-based loading indicator for lists and content areas.
 *
 * Variants:
 *  - `table`  → header + row skeletons (default)
 *  - `cards`  → grid of card skeletons
 *  - `inline` → spinner + label on a single line
 *  - `page`   → centered spinner with a label (module-level loading)
 *  - `detail` → title bar + text lines (detail drawers / panels)
 *  - `terminal` → 3-pane POS terminal skeleton (tables / menu / order)
 *
 * **Accessibility:** aria-busy="true", role="status", spinner has sr-only label.
 * **Anti-flash:** pass `delay` (ms) to suppress the skeleton entirely for
 * cache-hits that resolve in <delay ms — avoids the "loading blip".
 *
 * @example
 * <LoadingState variant="table" rows={6} columns={4} />
 * <LoadingState variant="cards" count={6} />
 * <LoadingState variant="page" label="Loading kitchen board…" />
 * <LoadingState variant="inline" label="Saving…" delay={200} />
 */
export function LoadingState({
  variant = 'table',
  rows = 5,
  columns = 4,
  count = 3,
  label,
  delay = 0,
  className,
}: {
  variant?: 'table' | 'cards' | 'inline' | 'page' | 'detail' | 'terminal'
  rows?: number
  columns?: number
  count?: number
  /** visible text next to spinners (page/inline); defaults per-variant */
  label?: string
  /** ms to wait before showing anything — suppresses flash on cache hits */
  delay?: number
  className?: string
}) {
  const [shown, setShown] = React.useState(delay <= 0)
  React.useEffect(() => {
    if (delay <= 0) return
    const t = window.setTimeout(() => setShown(true), delay)
    return () => window.clearTimeout(t)
  }, [delay])

  if (!shown) {
    // Reserve vertical space so layout doesn't jump when the skeleton appears
    return <div aria-hidden="true" className={cn('min-h-24', className)} />
  }

  if (variant === 'inline') {
    return (
      <div role="status" aria-busy="true" className={cn('flex items-center gap-2', className)}>
        <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden="true" />
        <span className="text-sm text-muted-foreground">{label ?? 'Loading…'}</span>
      </div>
    )
  }

  if (variant === 'page') {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label={label ?? 'Loading'}
        className={cn(
          'flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center',
          className,
        )}
      >
        <Loader2 className="size-8 animate-spin text-muted-foreground" aria-hidden="true" />
        <p className="text-sm text-muted-foreground">{label ?? 'Loading…'}</p>
      </div>
    )
  }

  if (variant === 'cards') {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label={`Loading ${count} items`}
        className={cn('grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 lg:grid-cols-3', className)}
      >
        {Array.from({ length: count }).map((_, i) => (
          <div key={i} className="space-y-3 rounded-lg border bg-card p-4">
            <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
            <div className="h-3 w-full animate-pulse rounded bg-muted" />
            <div className="h-3 w-4/5 animate-pulse rounded bg-muted" />
            <div className="flex gap-2 pt-2">
              <div className="h-8 w-20 animate-pulse rounded bg-muted" />
              <div className="h-8 w-20 animate-pulse rounded bg-muted" />
            </div>
          </div>
        ))}
      </div>
    )
  }

  if (variant === 'detail') {
    return (
      <div role="status" aria-busy="true" aria-label="Loading details" className={cn('space-y-4 p-4', className)}>
        <div className="flex items-center gap-3">
          <div className="size-10 animate-pulse rounded-full bg-muted" />
          <div className="flex-1 space-y-2">
            <div className="h-4 w-1/3 animate-pulse rounded bg-muted" />
            <div className="h-3 w-1/4 animate-pulse rounded bg-muted" />
          </div>
        </div>
        <div className="h-40 w-full animate-pulse rounded-lg bg-muted" />
        <div className="space-y-2">
          <div className="h-3 w-full animate-pulse rounded bg-muted" />
          <div className="h-3 w-11/12 animate-pulse rounded bg-muted" />
          <div className="h-3 w-4/5 animate-pulse rounded bg-muted" />
        </div>
      </div>
    )
  }

  if (variant === 'terminal') {
    // 3-column POS terminal skeleton, mirroring the live workspace:
    //   left  — Table / Customer Info tabs + floor-plan card grid
    //   center — Order Line pills + Menu List (search pill, category + item tiles)
    //   right (≈35%) — Order Details (items, totals, Send / Confirm Payment)
    return (
      <div role="status" aria-busy="true" aria-label="Loading terminal" className={cn('flex h-full min-h-0 flex-col gap-3', className)}>
        <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[220px_minmax(0,1.15fr)_minmax(0,1fr)] xl:grid-cols-[276px_minmax(0,1.15fr)_minmax(0,1fr)] xl:gap-4">
          {/* left — tabs + table grid */}
          <div className="flex flex-col overflow-hidden rounded-2xl border bg-card shadow-sm">
            <div className="flex shrink-0 gap-1 border-b border-border bg-muted/40 p-1.5">
              <div className="h-8 w-[86px] animate-pulse rounded-lg bg-muted" />
              <div className="h-8 w-[132px] animate-pulse rounded-lg bg-muted" />
            </div>
            <div className="p-3">
              <div className="flex items-center justify-between">
                <div className="h-2.5 w-28 animate-pulse rounded bg-muted" />
                <div className="h-7 w-16 animate-pulse rounded-lg bg-muted" />
              </div>
              <div className="mt-2.5 h-12 animate-pulse rounded-xl bg-muted/70" />
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="h-[76px] animate-pulse rounded-xl bg-muted" />
                ))}
              </div>
            </div>
          </div>
          {/* center — order line pills + menu list */}
          <div className="flex min-h-0 flex-col gap-3 xl:gap-4">
            <div className="rounded-2xl border bg-card p-3.5 shadow-sm">
              <div className="flex items-center justify-between pb-2.5">
                <div className="h-4 w-20 animate-pulse rounded bg-muted" />
                <div className="size-7 animate-pulse rounded-md bg-muted" />
              </div>
              <div className="flex gap-1.5">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-9 w-28 animate-pulse rounded-lg bg-muted" />
                ))}
              </div>
            </div>
            <div className="flex min-h-0 flex-1 flex-col rounded-2xl border bg-card p-3.5 shadow-sm">
              <div className="flex items-center justify-between pb-2.5">
                <div className="h-4 w-24 animate-pulse rounded bg-muted" />
                <div className="h-8 w-32 animate-pulse rounded-lg bg-muted" />
              </div>
              <div className="h-10 animate-pulse rounded-full bg-muted" />
              <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="h-14 animate-pulse rounded-xl bg-muted" />
                ))}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="aspect-[5/3] animate-pulse rounded-xl bg-muted" />
                ))}
              </div>
            </div>
          </div>
          {/* right — order details (≈35%) */}
          <div className="flex flex-col overflow-hidden rounded-2xl border bg-card shadow-sm">
            <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div className="space-y-1.5">
                <div className="h-4 w-24 animate-pulse rounded bg-muted" />
                <div className="h-2.5 w-40 animate-pulse rounded bg-muted" />
              </div>
              <div className="size-7 shrink-0 animate-pulse rounded-md bg-muted" />
            </div>
            <div className="flex-1 space-y-2 px-4 py-3.5">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="flex items-center gap-2.5 rounded-xl border border-border p-2">
                  <div className="size-10 shrink-0 animate-pulse rounded-lg bg-muted" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3 animate-pulse rounded bg-muted" style={{ maxWidth: '72%' }} />
                    <div className="h-2.5 w-1/3 animate-pulse rounded bg-muted" />
                  </div>
                  <div className="h-6 w-14 shrink-0 animate-pulse rounded-full bg-muted" />
                </div>
              ))}
            </div>
            <div className="space-y-2 border-t border-border px-4 py-3.5">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="flex items-center justify-between">
                  <div className="h-3 w-20 animate-pulse rounded bg-muted" />
                  <div className="h-3 w-12 animate-pulse rounded bg-muted" />
                </div>
              ))}
              <div className="flex items-center justify-between pt-1">
                <div className="h-4 w-24 animate-pulse rounded bg-muted" />
                <div className="h-6 w-20 animate-pulse rounded bg-muted" />
              </div>
              <div className="flex gap-2 pt-1">
                <div className="h-10 flex-1 animate-pulse rounded-lg bg-muted" />
                <div className="h-10 flex-[1.6] animate-pulse rounded-lg bg-muted" />
              </div>
            </div>
          </div>
        </div>
        {/* mobile pinned order bar */}
        <div className="h-[60px] animate-pulse rounded-2xl border bg-card lg:hidden" />
      </div>
    )
  }

  // default: table
  return (
    <div role="status" aria-busy="true" aria-label={`Loading ${rows} rows`} className={cn('w-full', className)}>
      {/* header skeleton */}
      <div className="mb-2 flex gap-2 border-b px-2 pb-2">
        {Array.from({ length: columns }).map((_, i) => (
          <div key={`h-${i}`} className="h-3 flex-1 animate-pulse rounded bg-muted" style={{ width: i === 0 ? '15%' : undefined }} />
        ))}
      </div>
      {/* row skeletons */}
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex gap-2 border-b px-2 py-2.5 last:border-0">
          {Array.from({ length: columns }).map((_, c) => (
            <div
              key={`r-${r}-c-${c}`}
              className="h-4 flex-1 animate-pulse rounded bg-muted"
              style={{ width: c === 0 ? '15%' : c === columns - 1 ? '10%' : undefined }}
            />
          ))}
        </div>
      ))}
    </div>
  )
}
