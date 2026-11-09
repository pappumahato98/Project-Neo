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
 *  - `terminal` → POS terminal skeleton mirroring the live TerminalView
 *    workspace: left column = Order Line (queue tabs) + Menu List (search,
 *    category tiles, item tiles), right column = Order Details (customer
 *    info, order items, totals, Send / Confirm Payment); mobile stacks the
 *    columns and pins the compact order bar, exactly like the real page.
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
    // POS terminal skeleton — a structural mirror of TerminalView's real
    // three-column workspace so the cold-start placeholder lines up 1:1 with
    // the loaded page (no jarring pane reshuffle when data arrives):
    //
    //   LEFT (≈24%, 0.68fr)      CENTER (≈41%, 1.18fr)   RIGHT (35%, 1fr)
    //   ┌─[Outlet ▾]────────┐    ┌─ Order Line ──────┐    ┌─ Order Details ─┐
    //   │ [Table][Customer] │    │ [All Orders][…]   │    │ title · sub ⋮   │
    //   │ status chips      │    ├─ Menu List ───────┤    │ ORDER ITEMS     │
    //   │ ZONE header       │    │ ( search pill )   │    │  · item rows    │
    //   │ [T ][T ][T ] ×2   │    │ CATEGORY tiles    │    ├─ totals ────────┤
    //   │ bookings strip    │    │ ITEM tiles        │    │ Sub/VAT/Total   │
    //   └───────────────────┘    └───────────────────┘    │ [Send][Confirm] │
    //                                                     └─────────────────┘
    //
    // Mobile keeps the real page's stacking order (Tables + Customer rail →
    // Order Line → Menu List → Order Details) plus the pinned order bar.
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading terminal"
        className={cn('flex flex-col gap-3 lg:h-full lg:min-h-0', className)}
      >
        <div className="grid gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-[0.68fr_1.18fr_1fr] xl:gap-4">

          {/* ── LEFT COLUMN · TABLES + CUSTOMER INFO RAIL ── */}
          <section className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm lg:h-full">
            {/* outlet header */}
            <div className="border-b border-border px-3 pb-2.5 pt-3.5">
              <div className="mb-1.5 h-2.5 w-10 animate-pulse rounded bg-muted" />
              <div className="h-9 animate-pulse rounded-lg bg-muted" />
            </div>
            {/* tabs */}
            <div className="px-3 pb-2 pt-2.5">
              <div className="grid h-9 grid-cols-2 animate-pulse gap-1 rounded-lg bg-muted/60" />
            </div>
            {/* table tab content */}
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 pt-1">
              {/* status chips */}
              <div className="flex flex-wrap gap-1.5">
                <div className="h-5 w-16 animate-pulse rounded-full bg-muted" />
                <div className="h-5 w-17 animate-pulse rounded-full bg-muted" />
                <div className="h-5 w-12 animate-pulse rounded-full bg-muted" />
              </div>
              {/* zone group */}
              <div>
                <div className="h-2.5 w-16 animate-pulse rounded bg-muted" />
                <div className="mt-1.5 grid grid-cols-3 gap-2 lg:grid-cols-2 xl:grid-cols-3">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="flex min-h-[92px] flex-col gap-1.5 rounded-xl border border-border p-2">
                      <div className="flex items-center justify-between">
                        <div className="h-3.5 w-7 animate-pulse rounded bg-muted" />
                        <div className="h-2.5 w-5 animate-pulse rounded bg-muted" />
                      </div>
                      <div className="h-2.5 w-4/5 animate-pulse rounded bg-muted" />
                      <div className="h-2.5 w-3/5 animate-pulse rounded bg-muted" />
                    </div>
                  ))}
                </div>
              </div>
              {/* bookings strip */}
              <div className="rounded-xl border border-border px-2.5 py-2">
                <div className="mb-1.5 h-2.5 w-24 animate-pulse rounded bg-muted" />
                <div className="space-y-1">
                  <div className="h-2.5 w-full animate-pulse rounded bg-muted" />
                  <div className="h-2.5 w-4/5 animate-pulse rounded bg-muted" />
                </div>
              </div>
            </div>
          </section>

          {/* ── CENTER COLUMN · ORDER LINE + MENU LIST ── */}
          <div className="flex min-h-0 flex-col gap-3 lg:gap-4">

            {/* ── PANEL · ORDER LINE — header + All Orders pill + type tabs ── */}
            <section className="rounded-2xl border border-border bg-card shadow-sm">
              <div className="flex items-center justify-between gap-2 px-4 pb-2.5 pt-3.5">
                <div className="h-4 w-24 animate-pulse rounded bg-muted" />
                <div className="size-8 animate-pulse rounded-md bg-muted" />
              </div>
              <div className="flex flex-wrap items-center gap-1.5 px-4 pb-3.5">
                <div className="h-9 w-[118px] animate-pulse rounded-lg bg-muted" />
                <div className="h-9 w-[86px] animate-pulse rounded-lg bg-muted" />
                <div className="h-9 w-[104px] animate-pulse rounded-lg bg-muted" />
                <div className="h-9 w-[122px] animate-pulse rounded-lg bg-muted" />
              </div>
            </section>

            {/* ── PANEL · MENU LIST — header + search pill + category/item tiles ── */}
            <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm lg:flex-1">
              <div className="flex items-center gap-2 px-4 pb-2.5 pt-3.5">
                <div className="h-4 w-24 animate-pulse rounded bg-muted" />
                <div className="ml-auto h-5 w-20 animate-pulse rounded-lg bg-muted" />
                <div className="size-8 animate-pulse rounded-md bg-muted" />
              </div>
              <div className="px-4 pb-3">
                <div className="h-10 animate-pulse rounded-full bg-muted" />
              </div>
              <div className="min-h-0 flex-1 space-y-4 px-4 pb-4">
                {/* Categories */}
                <div>
                  <div className="h-2.5 w-20 animate-pulse rounded bg-muted" />
                  <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {Array.from({ length: 3 }).map((_, i) => (
                      <div key={i} className="flex items-center gap-2.5 rounded-xl border border-border p-2.5">
                        <div className="size-9 shrink-0 animate-pulse rounded-lg bg-muted" />
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="h-3 w-4/5 animate-pulse rounded bg-muted" />
                          <div className="h-2.5 w-1/2 animate-pulse rounded bg-muted" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                {/* Most Ordered item tiles */}
                <div>
                  <div className="h-2.5 w-24 animate-pulse rounded bg-muted" />
                  <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fill,minmax(132px,1fr))]">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <div key={i} className="overflow-hidden rounded-xl border border-border">
                        <div className="aspect-[5/3] animate-pulse bg-muted" />
                        <div className="space-y-1.5 p-2.5">
                          <div className="h-3 w-4/5 animate-pulse rounded bg-muted" />
                          <div className="flex items-center justify-between">
                            <div className="h-3 w-10 animate-pulse rounded bg-muted" />
                            <div className="size-6 animate-pulse rounded-full bg-muted" />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* ── RIGHT COLUMN · ORDER DETAILS (35%) ── */}
          <section className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm lg:h-full">
            <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="h-4 w-28 animate-pulse rounded bg-muted" />
                <div className="h-2.5 w-40 animate-pulse rounded bg-muted" />
              </div>
              <div className="size-8 shrink-0 animate-pulse rounded-md bg-muted" />
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3.5">
              {/* Order Items */}
              <div>
                <div className="flex items-center justify-between">
                  <div className="h-2.5 w-24 animate-pulse rounded bg-muted" />
                  <div className="h-2.5 w-16 animate-pulse rounded bg-muted" />
                </div>
                <div className="mt-2 space-y-2">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="flex items-center gap-2.5 rounded-xl border border-border p-2">
                      <div className="size-10 shrink-0 animate-pulse rounded-lg bg-muted" />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
                        <div className="h-2.5 w-1/3 animate-pulse rounded bg-muted" />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="size-6.5 animate-pulse rounded-full bg-muted" />
                        <div className="h-3 w-4 animate-pulse rounded bg-muted" />
                        <div className="size-6.5 animate-pulse rounded-full bg-muted" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* totals + primary actions */}
            <div className="space-y-2.5 border-t border-border px-4 py-3.5">
              <div className="space-y-1.5">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex items-center justify-between">
                    <div className="h-2.5 w-16 animate-pulse rounded bg-muted" />
                    <div className="h-3 w-14 animate-pulse rounded bg-muted" />
                  </div>
                ))}
                <div className="mt-1 flex items-center justify-between border-t border-border pt-2">
                  <div className="h-3.5 w-24 animate-pulse rounded bg-muted" />
                  <div className="h-5 w-20 animate-pulse rounded bg-muted" />
                </div>
              </div>
              <div className="flex gap-2">
                <div className="h-10 flex-1 animate-pulse rounded-lg bg-muted" />
                <div className="h-10 animate-pulse rounded-lg bg-muted" style={{ flex: 1.6 }} />
              </div>
            </div>
          </section>
        </div>

        {/* mobile order bar — mirrors the real pinned total + Confirm Payment */}
        <div
          className="sticky bottom-0 z-20 -mx-3 pb-2 pt-2 lg:hidden"
          style={{ background: 'linear-gradient(to top, var(--background) 60%, transparent)' }}
        >
          <div className="flex items-center gap-3 rounded-2xl border border-border bg-card/95 px-3.5 py-2.5 shadow-lg backdrop-blur">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="h-2.5 w-24 animate-pulse rounded bg-muted" />
              <div className="h-4 w-20 animate-pulse rounded bg-muted" />
            </div>
            <div className="h-9 w-36 shrink-0 animate-pulse rounded-lg bg-muted" />
          </div>
        </div>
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
