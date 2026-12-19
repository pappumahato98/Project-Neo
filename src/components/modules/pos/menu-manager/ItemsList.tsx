'use client'

/**
 * ItemsList — Menu Manager middle column, items half.
 *
 * Rows grouped by menu category (or flat when a specific node is picked).
 * Each row: thumbnail, name + Nepali name, sku/code, price + tax, margin
 * chip, station/spice/dietary/combo/sold-out/stock badges, inline
 * availability switch and a quick "86" (sold-out today) toggle, plus
 * multi-select checkboxes in bulk mode.
 */

import * as React from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  Boxes, ChefHat, Copy, Flame, Loader2, PackageSearch, Sparkles, UtensilsCrossed,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatNPR } from '@/lib/nepal-standards'
import type { MenuItemDTO } from '@/lib/pos-admin-types'
import { STATION_LABEL } from '@/lib/pos-admin-types'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/shared/states'
import { marginPct, mmFetch, prettyLabel, thumbTint, toastApiError, useMenuInvalidation } from './menu-manager-lib'

function SpiceFlames({ level }: { level: number }) {
  if (level <= 0) return null
  return (
    <span
      className="inline-flex items-center text-rose-500"
      aria-label={`Spice: ${level}/3`}
      title={`Spice level ${level}/3`}
    >
      {Array.from({ length: level }).map((_, i) => (
        <Flame key={i} className="size-3" aria-hidden />
      ))}
    </span>
  )
}

function ItemRow({
  item,
  selected,
  bulkMode,
  bulkChecked,
  onOpen,
  onToggleBulk,
  onPatch,
  patching,
  pid,
}: {
  item: MenuItemDTO
  selected: boolean
  bulkMode: boolean
  bulkChecked: boolean
  onOpen: () => void
  onToggleBulk: (checked: boolean) => void
  onPatch: (body: Record<string, unknown>) => void
  patching: boolean
  pid: string | undefined
}) {
  const invalidate = useMenuInvalidation(pid)

  // one-click duplicate — clones the item inside its own outlet via the
  // server's copy_to_outlets action (name gets a " (copy)" suffix, the SKU
  // de-dupes with a -2/-3… suffix, history stays intact)
  const duplicate = useMutation({
    mutationFn: () =>
      mmFetch<{ ok: boolean; created: number }>('/api/pos/menu', 'POST', {
        action: 'copy_to_outlets',
        ids: [item.id],
        outletIds: [item.outletId],
      }),
    onSuccess: () => {
      toast.success(`"${item.name}" duplicated — edit the copy`)
      invalidate()
    },
    onError: (e) => toastApiError(e, 'Could not duplicate the item'),
  })

  const margin = marginPct(item.price, item.recipeCostPerServing)

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
      aria-pressed={selected}
      className={cn(
        'group flex cursor-pointer items-center gap-2.5 rounded-xl border p-2.5 transition-colors',
        selected
          ? 'border-amber-400/70 bg-amber-50/50 ring-1 ring-amber-300/50 dark:border-amber-500/40 dark:bg-amber-950/20'
          : 'border-border bg-card hover:border-amber-300/50 hover:bg-muted/30',
        !item.available && 'opacity-60',
      )}
    >
      {bulkMode ? (
        <Checkbox
          checked={bulkChecked}
          onCheckedChange={(v) => onToggleBulk(v === true)}
          onClick={(e) => e.stopPropagation()}
          aria-label={`Select ${item.name}`}
          className="shrink-0"
        />
      ) : null}

      {/* thumbnail */}
      {item.imageUrl ? (
        <img
          src={item.imageUrl}
          alt=""
          className="size-11 shrink-0 rounded-lg object-cover"
          loading="lazy"
        />
      ) : (
        <div
          aria-hidden
          className={cn(
            'flex size-11 shrink-0 items-center justify-center rounded-lg text-sm font-bold',
            thumbTint(item.name),
          )}
        >
          {item.name.charAt(0).toUpperCase()}
        </div>
      )}

      {/* identity */}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <p className={cn('truncate text-[13px] font-semibold leading-tight', item.isSoldOut && 'line-through decoration-rose-400/70')}>
            {item.name}
          </p>
          {item.nameNp ? (
            <span className="truncate text-[11px] text-muted-foreground">{item.nameNp}</span>
          ) : null}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-muted-foreground">
          <span className="font-medium text-amber-800 dark:text-amber-400">
            {formatNPR(item.price, { noSuffix: true })}
          </span>
          <span className="rounded bg-muted px-1 py-px text-[9.5px]">
            VAT {(item.taxRate * 100).toFixed(0)}%
          </span>
          {item.sku || item.code ? (
            <span className="truncate">
              {[item.code, item.sku].filter(Boolean).join(' · ')}
            </span>
          ) : null}
          {item.prepMinutes != null ? <span>{item.prepMinutes} min</span> : null}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1">
          {margin != null ? (
            <span
              className={cn(
                'rounded px-1.5 py-px text-[9.5px] font-semibold',
                margin < 30 ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                  : margin < 50 ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                    : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
              )}
              title={
                item.recipeCostPerServing != null
                  ? `Cost ${formatNPR(item.recipeCostPerServing, { noSuffix: true })} per serving`
                  : undefined
              }
            >
              {margin}% margin
            </span>
          ) : null}
          {item.station && STATION_LABEL[item.station] ? (
            <Badge variant="outline" className="h-4 gap-1 px-1 text-[9.5px] font-medium">
              <ChefHat className="size-2.5" /> {STATION_LABEL[item.station]}
            </Badge>
          ) : null}
          <SpiceFlames level={item.spiceLevel} />
          {item.dietary.slice(0, 2).map((d) => (
            <Badge key={d} variant="secondary" className="h-4 px-1 text-[9.5px] font-medium text-emerald-700 dark:text-emerald-300">
              {prettyLabel(d)}
            </Badge>
          ))}
          {item.isCombo ? (
            <Badge className="h-4 gap-0.5 bg-amber-100 px-1 text-[9.5px] font-medium text-amber-800 hover:bg-amber-100 dark:bg-amber-950 dark:text-amber-300">
              <Sparkles className="size-2.5" /> Combo
            </Badge>
          ) : null}
          {item.stockTracked ? (
            <Badge variant="outline" className="h-4 gap-0.5 px-1 text-[9.5px] font-medium text-cyan-700 dark:text-cyan-300">
              <Boxes className="size-2.5" /> Stock
            </Badge>
          ) : null}
          {item.isSoldOut ? (
            <Badge className="h-4 px-1 text-[9.5px] font-semibold bg-rose-600 text-white hover:bg-rose-600">
              86&apos;d
            </Badge>
          ) : null}
          {item.modifierGroups.length > 0 ? (
            <span
              className="text-[9.5px] text-muted-foreground"
              title={`${item.modifierGroups.length} modifier group(s)`}
            >
              +{item.modifierGroups.reduce((n, g) => n + g.options.length, 0)} mods
            </span>
          ) : null}
        </div>
      </div>

      {/* actions */}
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[9.5px] font-medium text-muted-foreground" aria-hidden>
            {item.available ? 'Live' : 'Hidden'}
          </span>
          <Switch
            checked={item.available}
            onCheckedChange={(v) => onPatch({ available: v })}
            onClick={(e) => e.stopPropagation()}
            disabled={patching}
            aria-label={`${item.available ? 'Hide' : 'Show'} ${item.name}`}
          />
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onPatch({ isSoldOut: !item.isSoldOut })
          }}
          disabled={patching}
          title={item.isSoldOut ? 'Bring back (clear 86)' : "86 today — mark sold out for today's service"}
          aria-label={`${item.isSoldOut ? 'Clear 86 on' : '86'} ${item.name}`}
          className={cn(
            'rounded-md border px-1.5 py-0.5 text-[10px] font-bold transition-colors',
            item.isSoldOut
              ? 'border-rose-300 bg-rose-600 text-white hover:bg-rose-700'
              : 'border-border text-muted-foreground hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40',
          )}
        >
          86
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            duplicate.mutate()
          }}
          disabled={duplicate.isPending}
          title="Duplicate — clone this item in the same outlet"
          aria-label={`Duplicate ${item.name}`}
          className="flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-[10px] font-bold text-muted-foreground transition-colors hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700 disabled:opacity-50 dark:hover:bg-amber-950/40"
        >
          {duplicate.isPending ? <Loader2 className="size-2.5 animate-spin" /> : <Copy className="size-2.5" />}
          Copy
        </button>
      </div>
    </div>
  )
}

export interface ItemGroup {
  key: string
  label: string
  items: MenuItemDTO[]
}

export function ItemsList({
  groups,
  loading,
  noMenuSelected,
  bulkMode,
  selectedIds,
  onToggleBulk,
  selectedItemId,
  onSelectItem,
  pid,
}: {
  groups: ItemGroup[]
  loading: boolean
  noMenuSelected: boolean
  bulkMode: boolean
  selectedIds: Set<string>
  onToggleBulk: (item: MenuItemDTO, checked: boolean) => void
  selectedItemId: string | null
  onSelectItem: (id: string) => void
  pid: string | undefined
}) {
  const invalidate = useMenuInvalidation(pid)

  const patchItem = useMutation({
    mutationFn: async ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      mmFetch<unknown>(`/api/pos/menu?id=${id}`, 'PATCH', body),
    onSuccess: () => invalidate(),
    onError: (e) => toastApiError(e, 'Could not update the item'),
  })

  if (loading) {
    return (
      <div className="space-y-4 p-3" aria-busy="true">
        {Array.from({ length: 3 }).map((_, g) => (
          <div key={g} className="space-y-2">
            <Skeleton className="h-4 w-28" />
            {Array.from({ length: 2 }).map((_, i) => (
              <Skeleton key={i} className="h-[76px] w-full rounded-xl" />
            ))}
          </div>
        ))}
      </div>
    )
  }

  if (noMenuSelected) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <EmptyState
          size="sm"
          icon={UtensilsCrossed}
          title="Pick a menu"
          description="Select a menu on the left to browse its categories and items."
        />
      </div>
    )
  }

  const total = groups.reduce((n, g) => n + g.items.length, 0)
  if (total === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <EmptyState
          size="sm"
          icon={PackageSearch}
          title="No items here"
          description="Nothing matches this category or search. Add an item or clear the filters."
        />
      </div>
    )
  }

  return (
    <div className="space-y-4 p-3">
      {groups.map((group) =>
        group.items.length === 0 ? null : (
          <section key={group.key} aria-label={group.label}>
            <div className="mb-1.5 flex items-center gap-2 px-0.5">
              <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {group.label}
              </h4>
              <span className="text-[10px] tabular-nums text-muted-foreground/70">{group.items.length}</span>
              <span className="h-px flex-1 bg-border/70" aria-hidden />
            </div>
            <div className="space-y-1.5">
              {group.items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  selected={item.id === selectedItemId}
                  bulkMode={bulkMode}
                  bulkChecked={selectedIds.has(item.id)}
                  onOpen={() => onSelectItem(item.id)}
                  onToggleBulk={(checked) => onToggleBulk(item, checked)}
                  onPatch={(body) => patchItem.mutate({ id: item.id, body })}
                  patching={patchItem.isPending}
                  pid={pid}
                />
              ))}
            </div>
          </section>
        ),
      )}
    </div>
  )
}
