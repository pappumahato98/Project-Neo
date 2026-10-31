'use client'

import * as React from 'react'
import { toast } from 'sonner'
import {
  ChefHat, Bell, CheckCheck, Clock, Loader2, Flame, UtensilsCrossed, ArrowRight,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Badge } from '@/components/ui/badge'
import { useKitchenData, usePosAction, fmt, elapsedMinutes, ORDER_TYPE_LABEL, type PosOrder } from './pos-data'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState, OfflineState } from '@/components/states/ui-states'
import { useOnlineStatus } from '@/hooks/use-network-status'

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

export function KitchenView() {
  const { activeProperty } = usePropertyStore()
  const pid = activeProperty?.id
  const { data, isLoading, isError, error, refetch } = useKitchenData(pid)
  const action = usePosAction(pid)
  const online = useOnlineStatus()

  const orders = data?.orders ?? []

  // tick every 30s so elapsed timers stay fresh without new data
  const [, setTick] = React.useState(0)
  React.useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 30000)
    return () => clearInterval(t)
  }, [])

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

  // Loading state — shaped like the 3-column kitchen board
  if (isLoading && !data) {
    return (
      <LoadingState
        size="page"
        variant="skeleton"
        skeleton="cards"
        label="Loading kitchen board…"
        hint="live tickets across all outlets"
        className="p-2"
      />
    )
  }

  // Error / offline states
  if (isError && !data) {
    if (!online) return <OfflineState size="page" onRetry={() => refetch()} />
    return (
      <ErrorState
        size="page"
        title="Couldn't load the kitchen board"
        message={error instanceof Error ? error.message : 'Live tickets could not be fetched.'}
        onRetry={() => refetch()}
        code="POS · KITCHEN"
      />
    )
  }

  const columns = [
    { key: 'new', title: 'New tickets', icon: Bell, orders: queued, accent: 'text-rose-600' },
    { key: 'preparing', title: 'Preparing', icon: Flame, orders: preparing, accent: 'text-amber-600' },
    { key: 'ready', title: 'Ready to serve', icon: CheckCheck, orders: ready, accent: 'text-emerald-600' },
  ]

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex items-center justify-between">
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

      <div className="flex min-h-0 flex-1 items-center justify-center">
        {orders.length === 0 ? (
          <EmptyState
            size="page"
            icon={ChefHat}
            title="Kitchen is all clear"
            description="No open tickets right now — new orders land here the moment they're sent from the terminal."
          />
        ) : (
          <div className="grid min-h-0 w-full flex-1 gap-3 md:grid-cols-3">
            {columns.map((col) => (
              <section key={col.key} className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm" aria-label={col.title}>
                <div className="flex items-center justify-between border-b border-border px-3 py-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold">
                    <col.icon className={cn('size-4', col.accent)} /> {col.title}
                  </h3>
                  <Badge variant="secondary" className="text-[10px]">{col.orders.length}</Badge>
                </div>
                <ScrollArea className="min-h-0 flex-1 p-2.5">
                  <div className="space-y-2">
                    {col.orders.map((o) => (
                      <TicketCard key={o.id} order={o} onAdvanceItem={advanceItem} onAdvanceOrder={advanceOrder} busy={action.isPending} />
                    ))}
                    {col.orders.length === 0 && (
                      <EmptyState
                        size="inline"
                        title="Nothing here"
                        description={col.key === 'new' ? 'Sent orders queue here first' : col.key === 'preparing' ? 'Tickets being cooked appear here' : 'Food waiting for pickup shows here'}
                      />
                    )}
                  </div>
                </ScrollArea>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function TicketCard({
  order, onAdvanceItem, onAdvanceOrder, busy,
}: {
  order: PosOrder
  onAdvanceItem: (orderId: string, itemId: string, status: string) => void
  onAdvanceOrder: (order: PosOrder) => void
  busy: boolean
}) {
  const mins = elapsedMinutes(order.createdAt)
  const timerClass = mins >= 15 ? 'text-rose-600' : mins >= 8 ? 'text-amber-600' : 'text-emerald-600'
  const items = order.items.filter((i) => i.status !== 'voided')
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
              'flex w-full items-center justify-between rounded-lg border px-2 py-1.5 text-left text-xs transition-colors',
              i.status === 'pending' && 'border-border hover:border-amber-400',
              i.status === 'preparing' && 'border-amber-300 bg-amber-50 dark:bg-amber-950/50',
              i.status === 'ready' && 'border-emerald-300 bg-emerald-50 dark:bg-emerald-950/50',
              i.status === 'served' && 'border-border opacity-50',
            )}
            aria-label={`${i.name} — ${i.status}`}
          >
            <span className="truncate font-medium">
              <span className="mr-1.5 font-bold text-muted-foreground">{i.quantity}×</span>
              {i.name}
              {i.notes ? <span className="ml-1 text-[10px] italic text-muted-foreground">“{i.notes}”</span> : null}
            </span>
            <span className="shrink-0 text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">
              {i.status}
            </span>
          </button>
        ))}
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
