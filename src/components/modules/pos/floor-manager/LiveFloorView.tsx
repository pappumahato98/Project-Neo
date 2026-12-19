'use client'

/**
 * LiveFloorView — Tab 2 of the Floor Plan module (the operations view).
 *
 * Read-only FloorMap (mode="live") over the shared ['pos', pid, 'floor-plan']
 * query — statuses + open tickets refresh via the app-wide realtime
 * invalidation and the adaptive poll. Managers can:
 *   • scope to all outlets or one, and pick a floor (or the unassigned pool)
 *   • search tables by number / name / zone (non-matches dim on the canvas)
 *   • click a table to inspect it and set one of the 5 manual statuses
 *
 * Occupied tables show guest + running total + a live timer. Tickets are
 * never edited here — billing happens at the POS Terminal.
 */

import * as React from 'react'
import { toast } from 'sonner'
import { Loader2, Search, Info, ReceiptText } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/shared/states'
import { usePropertyStore } from '@/lib/store'
import { formatNPR } from '@/lib/nepal-standards'
import {
  TABLE_STATUS_META, type PosTableDTO, type TableStatus,
} from '@/lib/pos-admin-types'
import { FloorMap, StatusLegend, TABLE_STATUS_STYLES, ZoomControls } from './FloorMap'
import {
  MANUAL_TABLE_STATUSES, deriveOutlets, elapsedMins, minsLabel, useFloorPlan, useTableAction,
} from './floor-manager-data'

/** sentinel for the outlet selector — all outlets. */
const ALL_OUTLETS = '__all__'
/** sentinel floor value meaning "the unassigned pool". */
const POOL = '__pool__'

export function LiveFloorView() {
  const { activeProperty } = usePropertyStore()
  const pid = activeProperty?.id
  const planQ = useFloorPlan(pid)
  const tableAction = useTableAction(pid)

  const allTables = React.useMemo(() => planQ.data?.tables ?? [], [planQ.data])
  const floors = React.useMemo(
    () => [...(planQ.data?.floors ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [planQ.data],
  )
  const outlets = React.useMemo(() => deriveOutlets(allTables, planQ.data?.outlets), [allTables, planQ.data])

  // ── scope: outlet + floor ──
  const [outletScope, setOutletScope] = React.useState(ALL_OUTLETS)
  const scopedFloors = React.useMemo(
    () => (outletScope === ALL_OUTLETS ? floors : floors.filter((f) => f.outletId === outletScope)),
    [floors, outletScope],
  )
  const [floorSelRaw, setFloorSel] = React.useState('') // floor id | POOL
  // Derived default (no effect): heal when the scoped floor list changes
  const floorSel =
    floorSelRaw === POOL || scopedFloors.some((f) => f.id === floorSelRaw)
      ? floorSelRaw
      : scopedFloors[0]?.id ?? POOL
  const floorId = floorSel === POOL ? null : floorSel

  const scopedTables = React.useMemo(
    () => (outletScope === ALL_OUTLETS ? allTables : allTables.filter((t) => t.outletId === outletScope)),
    [allTables, outletScope],
  )
  const visibleTables = React.useMemo(
    () => (floorId === null ? scopedTables.filter((t) => t.floorId === null) : scopedTables.filter((t) => t.floorId === floorId)),
    [scopedTables, floorId],
  )

  const counts = React.useMemo(() => {
    const c: Partial<Record<TableStatus, number>> = {}
    for (const t of visibleTables) c[t.status] = (c[t.status] ?? 0) + 1
    return c
  }, [visibleTables])

  // ── search (number / name / zone) ──
  const [query, setQuery] = React.useState('')
  const matchIds = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    if (q === '') return null
    return new Set(
      scopedTables
        .filter((t) => String(t.number).includes(q) || (t.name ?? '').toLowerCase().includes(q) || (t.zone ?? '').toLowerCase().includes(q))
        .map((t) => t.id),
    )
  }, [query, scopedTables])

  // ── table detail dialog ──
  const [detail, setDetail] = React.useState<PosTableDTO | null>(null)
  const [zoom, setZoom] = React.useState(1)

  function setStatus(t: PosTableDTO, status: TableStatus) {
    tableAction.mutate(
      { action: 'status', ids: [t.id], status },
      {
        onSuccess: () => toast.success(`Table ${t.number} marked ${TABLE_STATUS_META[status].label}`),
        onError: (e: Error) => toast.error(e.message || 'Could not update status'),
      },
    )
  }

  // ── states (KitchenView pattern) ──
  if (planQ.isError) {
    return (
      <div className="flex h-full min-h-64 items-center justify-center">
        <ErrorState
          message={planQ.error instanceof Error ? planQ.error.message : undefined}
          onRetry={() => void planQ.refetch()}
          retryLabel="Reload live floor"
          className="w-full max-w-md"
        />
      </div>
    )
  }

  if (planQ.isLoading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-9 w-full rounded-lg" />
        <Skeleton className="h-[520px] w-full rounded-2xl" />
      </div>
    )
  }

  if (outlets.length === 0) {
    return (
      <div className="flex h-full min-h-64 items-center justify-center">
        <EmptyState
          icon={Search}
          title="No POS outlets yet"
          description="The live floor shows one canvas per floor. Create outlets in Settings, then design them in the Floor Designer tab."
          className="w-full max-w-md"
        />
      </div>
    )
  }

  const openCount = visibleTables.filter((t) => t.openOrder).length

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* ── toolbar ── */}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={outletScope} onValueChange={setOutletScope}>
          <SelectTrigger className="h-9 w-44 text-xs" aria-label="Outlet scope">
            <SelectValue placeholder="Outlet" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_OUTLETS}>All outlets</SelectItem>
            {outlets.map((o) => (
              <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={floorSel || POOL} onValueChange={setFloorSel}>
          <SelectTrigger className="h-9 w-52 text-xs" aria-label="Floor">
            <SelectValue placeholder="Floor" />
          </SelectTrigger>
          <SelectContent>
            {scopedFloors.length === 0 && (
              <div className="px-2 py-1.5 text-xs text-muted-foreground">No floors in scope</div>
            )}
            {scopedFloors.map((f) => (
              <SelectItem key={f.id} value={f.id}>
                {outletScope === ALL_OUTLETS ? `${f.outletName} — ${f.name}` : f.name}
              </SelectItem>
            ))}
            <SelectItem value={POOL}>Unassigned pool</SelectItem>
          </SelectContent>
        </Select>

        <div className="relative min-w-44 flex-1 sm:max-w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search table / name / zone"
            className="h-9 pl-8 text-xs"
            aria-label="Search tables"
          />
        </div>

        <div className="ml-auto flex items-center gap-2">
          <Badge variant="outline" className="gap-1.5 whitespace-nowrap text-[11px]">
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
            </span>
            Live
          </Badge>
          <ZoomControls zoom={zoom} onChange={setZoom} />
        </div>
      </div>

      {/* legend with counts + scope summary */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StatusLegend counts={counts} />
        <p className="text-[10px] text-muted-foreground">
          {openCount > 0
            ? `${openCount} open ticket${openCount === 1 ? '' : 's'} on this floor — billing happens at the POS Terminal`
            : 'Click any table to inspect it and change its status'}
          {matchIds ? ` · ${matchIds.size} search match${matchIds.size === 1 ? '' : 'es'}` : ''}
        </p>
      </div>

      {/* ── canvas ── */}
      <FloorMap
        className="min-h-[420px] flex-1"
        tables={scopedTables}
        floors={floors}
        floorId={floorId}
        mode="live"
        selectedId={detail?.id ?? null}
        matchIds={matchIds}
        zoom={zoom}
        onTableClick={(t) => setDetail(t)}
      />

      {/* ── table detail dialog ── */}
      <Dialog open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <DialogContent className="sm:max-w-md">
          {detail && (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2 text-sm">
                  Table {detail.number}{detail.name ? ` · ${detail.name}` : ''}
                  <Badge variant="outline" className="gap-1.5 text-[10px]">
                    <span className={cn('size-1.5 rounded-full', TABLE_STATUS_STYLES[detail.status].dot)} aria-hidden />
                    {TABLE_STATUS_META[detail.status].label}
                  </Badge>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  {detail.outletName}{detail.floorName ? ` · ${detail.floorName}` : ' · unassigned'} · {detail.seats} seats
                  {detail.zone ? ` · zone ${detail.zone}` : ''}
                </DialogDescription>
              </DialogHeader>

              {detail.openOrder ? (
                <div className="space-y-1.5 rounded-xl border bg-amber-500/5 p-3">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                    <ReceiptText className="size-3.5" aria-hidden /> Open ticket — {detail.openOrder.guestName ?? 'Guest'}
                  </p>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                    <div className="flex justify-between gap-2">
                      <dt>Pax</dt><dd className="font-medium tabular-nums text-foreground">{detail.openOrder.guestCount}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Items</dt><dd className="font-medium tabular-nums text-foreground">{detail.openOrder.itemsCount}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Opened</dt>
                      <dd className="font-medium tabular-nums text-foreground">
                        {new Date(detail.openOrder.openedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                        {' '}({minsLabel(elapsedMins(detail.openOrder.openedAt))})
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Running total</dt>
                      <dd className="font-medium tabular-nums text-foreground">{formatNPR(detail.openOrder.totalAmount, { noSuffix: true })}</dd>
                    </div>
                  </dl>
                  <p className="text-[10px] text-muted-foreground">
                    Billing happens at the POS Terminal — this view only reports live ticket state.
                  </p>
                </div>
              ) : (
                <p className="rounded-lg bg-muted/50 px-3 py-2 text-[11px] text-muted-foreground">
                  {TABLE_STATUS_META[detail.status].description}
                </p>
              )}

              {detail.features && (
                <p className="text-[11px] text-muted-foreground"><span className="font-medium text-foreground">Features:</span> {detail.features}</p>
              )}
              {detail.notes && (
                <p className="text-[11px] text-muted-foreground"><span className="font-medium text-foreground">Notes:</span> {detail.notes}</p>
              )}

              <div>
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Set status</p>
                {detail.openOrder ? (
                  <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
                    <Info className="mt-0.5 size-3 shrink-0" aria-hidden />
                    Occupied is driven by the open ticket — close or transfer it at the terminal first.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                    {MANUAL_TABLE_STATUSES.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        title={s.hint}
                        onClick={() => setStatus(detail, s.id)}
                        disabled={tableAction.isPending}
                        className={cn(
                          'flex items-center gap-1.5 rounded-lg border px-2 py-2 text-[11px] font-medium transition-colors hover:bg-muted disabled:opacity-50',
                          detail.status === s.id && 'border-transparent bg-primary text-primary-foreground hover:bg-primary',
                        )}
                      >
                        {tableAction.isPending ? (
                          <Loader2 className="size-3 animate-spin" />
                        ) : (
                          <span className={cn('size-1.5 rounded-full', TABLE_STATUS_STYLES[s.id].dot)} aria-hidden />
                        )}
                        {s.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <DialogFooter className="sm:justify-end">
                <Button variant="outline" size="sm" className="text-xs" onClick={() => setDetail(null)}>Close</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
