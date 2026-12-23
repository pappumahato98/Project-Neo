'use client'

import * as React from 'react'
import { toast } from 'sonner'
import {
  ChefHat, Bell, CheckCheck, Clock, Flame, UtensilsCrossed, ArrowRight,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Badge } from '@/components/ui/badge'
import { EmptyState, ErrorState } from '@/components/shared/states'
import { useKitchenData, usePosAction, fmt, elapsedMinutes, ORDER_TYPE_LABEL, type PosOrder } from './pos-data'
import { usePropertyStore } from '@/lib/store'
import { STATION_LABEL } from '@/lib/pos-admin-types'

const NEXT_ITEM_STATUS: Record<string, string> = {
  pending: 'preparing',
  preparing: 'ready',
  ready: 'served',
}

const NEXT_ORDER_STATUS: Record<string, string> = {
  open: 'in_progress',
  in_progress: 'ready',
  ready: 'served',
}

/** Kitchen-station chip colors — one tasteful accent per station so a cook
 *  spots their block on the board without reading. */
const STATION_BADGE: Record<string, string> = {
  hot_kitchen: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
  cold_kitchen: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300',
  grill: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300',
  bar: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300',
  bakery: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
}
const STATION_BADGE_FALLBACK = 'bg-muted text-muted-foreground'

/** Station display order on the filter bar — Hot Kitchen first (most
 *  tickets), then the cold line, grill, bar and bakery; unknowns after. */
const STATION_FILTER_ORDER = ['hot_kitchen', 'cold_kitchen', 'grill', 'bar', 'bakery']

export function KitchenView({ active = true }: { active?: boolean }) {
  const { activeProperty } = usePropertyStore()
  const pid = activeProperty?.id
  // PERF: the 45s/8s poll stops while the Kitchen page is hidden
  // (PosModule keeps every page mounted); refetch on activation keeps
  // the first look fresh
  const { data, isLoading, isError, error, refetch } = useKitchenData(pid, active)
  const action = usePosAction(pid)

  const orders = React.useMemo(() => data?.orders ?? [], [data])

  // tick every 30s so elapsed timers stay fresh without new data —
  // PERF: only while the page is visible
  const [, setTick] = React.useState(0)
  React.useEffect(() => {
    if (!active) return
    const t = setInterval(() => setTick((x) => x + 1), 30000)
    return () => clearInterval(t)
  }, [active])

  // ── station filter (kitchen routing) — chips "All" + every station on
  //    today's tickets. Filtering hides NON-MATCHING ITEMS; the order cards
  //    stay visible (a mixed-station ticket still advances its other lines).
  const [stationFilter, setStationFilter] = React.useState<string>('all')
  const stationsPresent = React.useMemo(() => {
    const set = new Set<string>()
    for (const o of orders) {
      for (const i of o.items) {
        if (i.status !== 'voided' && i.station) set.add(i.station)
      }
    }
    return Array.from(set).sort(
      (a, b) => STATION_FILTER_ORDER.indexOf(a) - STATION_FILTER_ORDER.indexOf(b),
    )
  }, [orders])

  const queued = orders.filter((o) => o.status === 'open')
  const preparing = orders.filter((o) => o.status === 'in_progress')
  const ready = orders.filter((o) => o.status === 'ready')

  function advanceItem(orderId: string, itemId: string, status: string) {
    const next = NEXT_ITEM_STATUS[status]
    if (!next) return
    action.mutate(
      { action: 'set_item_status', itemId, status: next },
      { onError: (e: Error) => toast.error(e.message || 'Could not update item') },
    )
  }

  function advanceOrder(order: PosOrder) {
    const next = NEXT_ORDER_STATUS[order.status]
    if (!next) return
    action.mutate(
      { action: 'update_order_status', orderId: order.id, status: next },
      {
        onSuccess: () => toast.success(next === 'served' ? 'Marked served — collect payment at terminal' : `Ticket moved to ${next.replace('_', ' ')}`),
        onError: (e: Error) => toast.error(e.message || 'Could not update ticket'),
      },
    )
  }

  // ③ Error State — kitchen board failed to load
  if (isError) {
    return (
      <div className="flex h-full min-h-64 items-center justify-center p-6">
        <ErrorState
          message={(error as Error)?.message}
          onRetry={() => void refetch()}
          retryLabel="Reload board"
          className="w-full max-w-md"
        />
      </div>
    )
  }

  // ② Loading State — 3-column kanban skeletons
  if (isLoading) {
    return (
      <div className="grid h-full min-h-0 gap-3 md:grid-cols-3" aria-busy="true">
        {[0, 1, 2].map((c) => (
          <div key={c} className="space-y-2 rounded-2xl border bg-card p-3">
            <div className="h-4 w-28 animate-pulse rounded bg-muted" />
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="space-y-2 rounded-xl border p-3">
                <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
                <div className="h-2.5 w-1/2 animate-pulse rounded bg-muted" />
                <div className="h-7 w-full animate-pulse rounded-lg bg-muted" />
              </div>
            ))}
          </div>
        ))}
      </div>
    )
  }

  const columns = [
    { key: 'new', title: 'New tickets', icon: Bell, orders: queued, accent: 'text-rose-600' },
    { key: 'preparing', title: 'Preparing', icon: Flame, orders: preparing, accent: 'text-amber-600' },
    { key: 'ready', title: 'Ready to serve', icon: CheckCheck, orders: ready, accent: 'text-emerald-600' },
  ]

  return (
    <div className="flex min-h-0 flex-col gap-3 lg:h-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Live tickets across all outlets — tap an item to move it forward. Auto-refreshes every 8 seconds.
        </p>
        <Badge variant="outline" className="gap-1.5 text-[11px]">
          <span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
          </span>
          Live
        </Badge>
      </div>

      {/* station filter bar — kitchen routing: All + every station on the
          board's tickets; hides non-matching ITEMS (orders stay visible) */}
      {stationsPresent.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Filter items by kitchen station"
        >
          <button
            type="button"
            onClick={() => setStationFilter('all')}
            aria-pressed={stationFilter === 'all'}
            className={cn(
              'rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors',
              stationFilter === 'all'
                ? 'border-foreground/60 bg-foreground text-background'
                : 'border-border bg-card text-muted-foreground hover:bg-muted',
            )}
          >
            All stations
          </button>
          {stationsPresent.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStationFilter(s)}
              aria-pressed={stationFilter === s}
              className={cn(
                'rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors',
                stationFilter === s
                  ? 'border-foreground/60 bg-foreground text-background'
                  : 'border-border bg-card text-muted-foreground hover:bg-muted',
              )}
            >
              {STATION_LABEL[s] ?? s}
            </button>
          ))}
        </div>
      )}

      <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-3">
        {columns.map((col) => (
          <section key={col.key} className="flex min-h-0 flex-col overflow-hidden rounded-2xl bg-card shadow-sm" aria-label={col.title}>
            <div className="flex items-center justify-between border-b border-border px-3 py-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold">
                <col.icon className={cn('size-4', col.accent)} /> {col.title}
              </h3>
              <Badge variant="secondary" className="text-[10px]">{col.orders.length}</Badge>
            </div>
            <ScrollArea className="min-h-0 flex-1 p-2.5">
              <div className="space-y-2">
                {col.orders.map((o) => (
                  <TicketCard
                    key={o.id}
                    order={o}
                    stationFilter={stationFilter}
                    onAdvanceItem={advanceItem}
                    onAdvanceOrder={advanceOrder}
                    busy={action.isPending}
                  />
                ))}
                {col.orders.length === 0 && (
                  // ① Empty State — per-column quiet state
                  <EmptyState
                    size="sm"
                    icon={col.key === 'ready' ? CheckCheck : col.icon}
                    title={col.key === 'new' ? 'No new tickets' : col.key === 'preparing' ? 'Nothing on the fire' : 'All served'}
                    description={col.key === 'new' ? 'New orders land here the moment the terminal sends them.' : undefined}
                  />
                )}
              </div>
            </ScrollArea>
          </section>
        ))}
      </div>
    </div>
  )
}

function TicketCard({
  order, stationFilter, onAdvanceItem, onAdvanceOrder, busy,
}: {
  order: PosOrder
  /** active kitchen-station chip ('all' shows every item) */
  stationFilter: string
  onAdvanceItem: (orderId: string, itemId: string, status: string) => void
  onAdvanceOrder: (order: PosOrder) => void
  busy: boolean
}) {
  const mins = elapsedMinutes(order.createdAt)
  const timerClass = mins >= 15 ? 'text-rose-600' : mins >= 8 ? 'text-amber-600' : 'text-emerald-600'
  // station filter — hide non-matching ITEMS, keep the ORDER visible so
  // mixed-station tickets still advance their other lines
  const items = order.items.filter(
    (i) => i.status !== 'voided' && (stationFilter === 'all' || i.station === stationFilter),
  )
  const nextOrderStatus = NEXT_ORDER_STATUS[order.status]

  return (
    <article className={cn(
      'rounded-xl border bg-card p-3 shadow-sm transition-shadow',
      mins >= 15 ? 'border-rose-300 dark:border-rose-800' : 'border-border',
    )}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs font-bold">
            <UtensilsCrossed className="size-3 shrink-0 text-muted-foreground" />
            {order.outletName ?? 'Outlet'}
            <span className="text-muted-foreground">·</span>
            {order.tableNumber
              ? `Table ${order.tableNumber}`
              : order.guestName
                ? order.guestName
                : ORDER_TYPE_LABEL[order.orderType] ?? order.orderType}
          </p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">
            {ORDER_TYPE_LABEL[order.orderType] ?? order.orderType} · {order.guestCount} pax · #{order.id.slice(-5)}
          </p>
        </div>
        <span className={cn('flex shrink-0 items-center gap-1 text-[11px] font-semibold', timerClass)}>
          <Clock className="size-3" /> {mins}m
        </span>
      </div>

      <div className="mt-2 space-y-1">
        {items.map((i) => (
          <button
            key={i.id}
            onClick={() => onAdvanceItem(order.id, i.id, i.status)}
            disabled={busy || i.status === 'served'}
            className={cn(
              'flex w-full flex-col items-start rounded-lg border px-2 py-1.5 text-left text-xs transition-colors',
              i.status === 'pending' && 'border-border hover:border-amber-400',
              i.status === 'preparing' && 'border-amber-300 bg-amber-50 dark:bg-amber-950/50',
              i.status === 'ready' && 'border-emerald-300 bg-emerald-50 dark:bg-emerald-950/50',
              i.status === 'served' && 'border-border opacity-50',
            )}
            aria-label={`${i.name} — ${i.status}`}
          >
            <span className="flex w-full items-center justify-between gap-1.5">
              <span className="min-w-0 truncate font-medium">
                <span className="mr-1.5 font-bold text-muted-foreground">{i.quantity}×</span>
                {i.name}
                {i.notes ? <span className="ml-1 text-[10px] italic text-muted-foreground">“{i.notes}”</span> : null}
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {/* kitchen-station badge — the routing signal (Hot Kitchen /
                  Cold Kitchen / Grill / Bar / Bakery) */}
                {i.station && (
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-px text-[8.5px] font-bold uppercase tracking-wide',
                      STATION_BADGE[i.station] ?? STATION_BADGE_FALLBACK,
                    )}
                    title={`Station: ${STATION_LABEL[i.station] ?? i.station}`}
                  >
                    {STATION_LABEL[i.station] ?? i.station}
                  </span>
                )}
                <span className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {i.status}
                </span>
              </span>
            </span>
            {/* chosen modifiers — the kitchen needs the “no onion”-style
                labels right under the dish name */}
            {i.modifiers && i.modifiers.length > 0 && (
              <span className="w-full truncate text-[10px] text-muted-foreground" title={i.modifiers.map((m) => m.name).join(' · ')}>
                {i.modifiers.map((m) => m.name).join(' · ')}
              </span>
            )}
          </button>
        ))}
        {items.length === 0 && (
          <p className="rounded-lg border border-dashed px-2 py-1.5 text-[10px] text-muted-foreground">
            No {stationFilter === 'all' ? '' : `${STATION_LABEL[stationFilter] ?? stationFilter} `}items on this ticket
          </p>
        )}
      </div>

      {nextOrderStatus && (
        <Button
          variant="outline"
          size="sm"
          className="mt-2.5 w-full gap-1.5 text-[11px]"
          disabled={busy}
          onClick={() => onAdvanceOrder(order)}
        >
          Move to {nextOrderStatus.replace('_', ' ')} <ArrowRight className="size-3" />
        </Button>
      )}
    </article>
  )
}
