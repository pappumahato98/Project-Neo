'use client'

import React from 'react'
import { cn } from '@/lib/utils'
import { FilterX, Search, SearchX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { StateContainer } from './state-visual'

/**
 * ⑥ NoResultsState — the list HAS data, but the current search / filters
 * matched nothing. Distinct from EmptyState ("no data at all").
 *
 * Shows the offending query so the user understands what happened, with a
 * one-tap "Clear filters" action. `secondaryAction` can offer "Create X".
 *
 * **Accessibility:** role="status" + aria-live="polite".
 *
 * @example
 * <NoResultsState query={search} onClear={() => { setSearch(''); setDept('all') }}
 *   searchLabel="employees" />
 */
export function NoResultsState({
  query,
  onClear,
  searchLabel = 'results',
  filterNote,
  secondaryAction,
  size = 'md',
  className,
}: {
  /** the raw search text the user typed (optional if only filters applied) */
  query?: string
  /** resets search + filters */
  onClear?: () => void
  /** what was being searched — "menu items", "employees", "bills" */
  searchLabel?: string
  /** note when non-search filters are active, e.g. "Status: Paid · Outlet: Roof" */
  filterNote?: string
  /** e.g. a "Create employee" button */
  secondaryAction?: React.ReactNode
  size?: 'sm' | 'md'
  className?: string
}) {
  const hasQuery = !!query?.trim()
  return (
    <StateContainer
      icon={hasQuery ? SearchX : FilterX}
      tone="neutral"
      size={size}
      title={hasQuery ? `No ${searchLabel} match “${query!.trim()}”` : `No ${searchLabel} match the current filters`}
      description={
        filterNote ? (
          <>
            {filterNote}
            <span className="mt-0.5 block">Try different keywords or clear the filters.</span>
          </>
        ) : (
          'Try a different search or clear the filters to see everything.'
        )
      }
      action={
        <>
          {onClear && (
            <Button variant="outline" size="sm" onClick={onClear}>
              <FilterX className="size-3.5" aria-hidden="true" />
              Clear filters
            </Button>
          )}
          {secondaryAction}
        </>
      }
      className={className}
    />
  )
}

/**
 * Compact inline variant for tight spots (dropdown panels, search overlays).
 * One line: icon + message + optional clear link.
 */
export function NoResultsInline({
  query,
  onClear,
  searchLabel = 'results',
  className,
}: {
  query?: string
  onClear?: () => void
  searchLabel?: string
  className?: string
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn('flex items-center gap-2 px-3 py-2.5 text-sm text-muted-foreground', className)}
    >
      <Search className="size-4 shrink-0 opacity-60" aria-hidden="true" />
      <span className="flex-1 truncate-cell-full">
        {query?.trim() ? (
          <>
            No {searchLabel} for <span className="font-medium text-foreground">“{query.trim()}”</span>
          </>
        ) : (
          <>No {searchLabel} match the filters</>
        )}
      </span>
      {onClear && (
        <button
          onClick={onClear}
          className="shrink-0 text-xs font-medium text-foreground underline-offset-2 hover:underline"
        >
          Clear
        </button>
      )}
    </div>
  )
}
