'use client'

/**
 * TableReportsView — Tab 3 of the Floor Plan module.
 *
 * Dine-in table performance over a date window, driven by
 * GET /api/pos/tables/reports (from / to / outletId / openHours) with the
 * ['pos', pid, 'table-reports', from, to, outletId, openHours] query key —
 * realtime pos:changed events refresh it automatically.
 *
 * Ranges: quick picks (Today / Yesterday / 7d / 30d, default last 7 days
 * including today) or plain date inputs. `to` is sent as the next midnight
 * (exclusive upper bound), so a picked end date is fully covered.
 *
 * Sections: 6 summary cards, an hourly revenue+orders timeline chart
 * (recharts — same pattern as ReportsView), per-outlet breakdown cards and
 * a sortable per-table table with inline utilization bars.
 */

import * as React from 'react'
import {
  Banknote, ReceiptText, Users, Timer, BarChart3, Repeat, LayoutGrid, Store, CalendarRange,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Bar as RBar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { EmptyState, ErrorState } from '@/components/shared/states'
import { usePropertyStore } from '@/lib/store'
import { formatNPR } from '@/lib/nepal-standards'
import type { TableReportsResponse } from '@/lib/pos-admin-types'
import { deriveOutlets, minsLabel, useFloorPlan, useTableReports } from './floor-manager-data'

const ALL = '__all__'

// ── date helpers (local-time day boundaries) ──
function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function startOfLocal(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00`)
}
function addDays(d: Date, n: number): Date {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}

type SortKey = 'label' | 'revenue' | 'orders' | 'covers' | 'occupancyMins' | 'turnoverPerDay' | 'utilizationPct'

const TIP_STYLE = {
  fontSize: 11,
  borderRadius: 8,
  border: '1px solid var(--border)',
  background: 'var(--card)',
  color: 'var(--card-foreground)',
} as const

export function TableReportsView() {
  const { activeProperty } = usePropertyStore()
  const pid = activeProperty?.id

  // outlet options come from the shared floor-plan query (deduped)
  const planQ = useFloorPlan(pid)
  const outlets = React.useMemo(
    () => deriveOutlets(planQ.data?.tables ?? [], planQ.data?.outlets),
    [planQ.data],
  )

  // ── filters ──
  const [fromStr, setFromStr] = React.useState(() => isoDate(addDays(new Date(), -6)))
  const [toStr, setToStr] = React.useState(() => isoDate(new Date()))
  const [outletId, setOutletId] = React.useState(ALL)
  const [openHoursStr, setOpenHoursStr] = React.useState('12')

  const fromDate = React.useMemo(() => startOfLocal(fromStr), [fromStr])
  const toDate = React.useMemo(() => addDays(startOfLocal(toStr), 1), [toStr]) // exclusive next midnight
  const rangeError = fromDate.getTime() >= toDate.getTime()
  const openHours = Math.max(1, Math.round(Number(openHoursStr) || 12))

  function setQuick(kind: 'today' | 'yesterday' | '7d' | '30d') {
    const today = new Date()
    if (kind === 'today') {
      setFromStr(isoDate(today))
      setToStr(isoDate(today))
    } else if (kind === 'yesterday') {
      setFromStr(isoDate(addDays(today, -1)))
      setToStr(isoDate(addDays(today, -1)))
    } else if (kind === '7d') {
      setFromStr(isoDate(addDays(today, -6)))
      setToStr(isoDate(today))
    } else {
      setFromStr(isoDate(addDays(today, -29)))
      setToStr(isoDate(today))
    }
  }

  const reportQ = useTableReports(
    pid,
    fromDate.toISOString(),
    toDate.toISOString(),
    outletId === ALL ? 'all' : outletId,
    openHours,
    !rangeError,
  )
  const data = reportQ.data
  const days = Math.max(1, (toDate.getTime() - fromDate.getTime()) / 86400000)

  // ── sorting ──
  const [sortKey, setSortKey] = React.useState<SortKey>('revenue')
  const [sortDir, setSortDir] = React.useState<'asc' | 'desc'>('desc')

  function toggleSort(key: SortKey) {
    if (key === sortKey) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else {
      setSortKey(key)
      setSortDir(key === 'label' ? 'asc' : 'desc')
    }
  }

  const sortedTables = React.useMemo(() => {
    const rows = [...(data?.tables ?? [])]
    rows.sort((a, b) => {
      const dir = sortDir === 'asc' ? 1 : -1
      if (sortKey === 'label') return a.label.localeCompare(b.label, undefined, { numeric: true }) * dir
      return ((a[sortKey] as number) - (b[sortKey] as number)) * dir
    })
    return rows
  }, [data, sortKey, sortDir])

  const hasPlanError = planQ.isError && outlets.length === 0

  // ── states ──
  if (hasPlanError || reportQ.isError) {
    const err = reportQ.error ?? planQ.error
    return (
      <div className="flex h-full min-h-64 items-center justify-center">
        <ErrorState
          message={err instanceof Error ? err.message : undefined}
          onRetry={() => void (reportQ.isError ? reportQ.refetch() : planQ.refetch())}
          retryLabel="Reload report"
          className="w-full max-w-md"
        />
      </div>
    )
  }

  const loading = reportQ.isLoading || (planQ.isLoading && outlets.length === 0)
  if (loading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-16 w-full rounded-xl" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}
        </div>
        <div className="grid gap-3 lg:grid-cols-3">
          <Skeleton className="h-64 rounded-2xl lg:col-span-2" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    )
  }

  const summary = data?.summary
  const showEmpty = !rangeError && (!data || data.tables.length === 0)

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto pb-1">
      {/* ── filters ── */}
      <div className="flex flex-wrap items-end gap-2 rounded-xl border bg-card p-2.5">
        <div className="space-y-1">
          <Label className="text-[10px] uppercase tracking-wide text-muted-foreground">From</Label>
          <Input
            type="date"
            value={fromStr}
            onChange={(e) => setFromStr(e.target.value)}
            className="h-8 w-36 text-xs"
            aria-label="From date"
          />
        </div>
        <div className="space-y-1">
          <Label className="text-[10px] uppercase tracking-wide text-muted-foreground">To</Label>
          <Input
            type="date"
            value={toStr}
            onChange={(e) => setToStr(e.target.value)}
            className="h-8 w-36 text-xs"
            aria-label="To date"
          />
        </div>
        <div className="flex gap-1">
          {(['today', 'yesterday', '7d', '30d'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setQuick(k)}
              className="h-8 rounded-lg border px-2.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {k === 'today' ? 'Today' : k === 'yesterday' ? 'Yesterday' : k === '7d' ? '7 days' : '30 days'}
            </button>
          ))}
        </div>
        <div className="space-y-1">
          <Label className="text-[10px] uppercase tracking-wide text-muted-foreground">Outlet</Label>
          <Select value={outletId} onValueChange={setOutletId}>
            <SelectTrigger className="h-8 w-40 text-xs" aria-label="Outlet"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All outlets</SelectItem>
              {outlets.map((o) => (
                <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-[10px] uppercase tracking-wide text-muted-foreground">Open hours / day</Label>
          <Input inputMode="numeric"
            type="number" min={1} max={24}
            value={openHoursStr}
            onChange={(e) => setOpenHoursStr(e.target.value)}
            className="h-8 w-20 text-xs"
            aria-label="Open hours per day"
          />
        </div>
        <p className="ml-auto flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <CalendarRange className="size-3.5" aria-hidden />
          {days === 1 ? '1 day' : `${Math.round(days)} days`}
          {summary ? ` · ${summary.totalTables} tables` : ''}
        </p>
      </div>

      {rangeError && (
        <p className="rounded-lg border border-status-danger-border bg-status-danger px-3 py-2 text-xs text-status-danger-foreground" role="alert">
          From must be on or before To — pick a valid range.
        </p>
      )}

      {showEmpty ? (
        <div className="flex min-h-64 flex-1 items-center justify-center">
          <EmptyState
            icon={LayoutGrid}
            title="No tables in scope"
            description={outletId === ALL
              ? 'This property has no tables yet — add them in the Floor Designer.'
              : 'This outlet has no tables yet — add them in the Floor Designer.'}
            className="w-full max-w-md"
          />
        </div>
      ) : (
        <>
          {/* ── summary cards ── */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <SummaryCard icon={Banknote} label="Revenue" value={formatNPR(summary?.revenue ?? 0, { noSuffix: true })} sub="settled tickets" />
            <SummaryCard icon={ReceiptText} label="Orders" value={String(summary?.orders ?? 0)} sub="dine-in tickets" />
            <SummaryCard icon={Users} label="Covers" value={String(summary?.covers ?? 0)} sub="guests seated" />
            <SummaryCard icon={Timer} label="Avg occupancy" value={`${Math.round(summary?.avgOccupancyMins ?? 0)} min`} sub="per ticket" />
            <SummaryCard icon={BarChart3} label="Utilization" value={`${summary?.utilizationPct ?? 0}%`} sub={`of ${openHours}h × tables`} />
            <SummaryCard icon={Repeat} label="Turnover" value={`${(summary?.avgTurnoverPerDay ?? 0).toFixed(1)}`} sub="turns / table / day" />
          </div>

          {/* ── hourly timeline + outlet breakdown ── */}
          <div className="grid gap-3 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <BarChart3 className="size-4 text-muted-foreground" /> Revenue &amp; covers by hour
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">aggregated over the range</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                {(summary?.orders ?? 0) === 0 ? (
                  <div className="flex h-56 items-center justify-center rounded-xl border border-dashed text-xs text-muted-foreground">
                    No dine-in orders in this range.
                  </div>
                ) : (
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={data?.timeline ?? []} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                        <XAxis dataKey="hour" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} interval={2} />
                        <YAxis yAxisId="rev" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={52}
                          tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
                        <YAxis yAxisId="cnt" orientation="right" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={28} allowDecimals={false} />
                        <Tooltip
                          contentStyle={TIP_STYLE}
                          labelFormatter={(h) => {
                            const start = String(h)
                            const nextH = (Number(start.slice(0, 2)) + 1) % 24
                            return `${start} – ${String(nextH).padStart(2, '0')}:00`
                          }}
                          formatter={(value, name) => [
                            typeof value === 'number' ? (name === 'Revenue' ? formatNPR(value, { noSuffix: true }) : String(value)) : String(value),
                            name,
                          ]}
                        />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <RBar yAxisId="rev" dataKey="revenue" name="Revenue" fill="#f97316" radius={[3, 3, 0, 0]} />
                        <Line yAxisId="cnt" type="monotone" dataKey="orders" name="Orders" stroke="#14b8a6" strokeWidth={2} dot={false} />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <Store className="size-4 text-muted-foreground" /> Outlet breakdown
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {(data?.outlets ?? []).length === 0 && (
                  <p className="text-xs text-muted-foreground">No outlet had dine-in orders in this range.</p>
                )}
                {(data?.outlets ?? []).map((o) => {
                  const share = summary && summary.revenue > 0 ? Math.round((o.revenue / summary.revenue) * 100) : 0
                  return (
                    <div key={o.outletId} className="space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="truncate text-xs font-semibold">{o.outletName}</p>
                        <p className="shrink-0 text-xs font-bold tabular-nums">{formatNPR(o.revenue, { noSuffix: true })}</p>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-primary" style={{ width: `${share}%` }} />
                      </div>
                      <p className="text-[10px] tabular-nums text-muted-foreground">
                        {o.orders} orders · {o.covers} covers · {share}% of revenue
                      </p>
                    </div>
                  )
                })}
              </CardContent>
            </Card>
          </div>

          {/* ── per-table performance ── */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-1.5 text-sm">
                <LayoutGrid className="size-4 text-muted-foreground" /> Table performance
                <span className="ml-1 text-[11px] font-normal text-muted-foreground">
                  {sortedTables.length} tables · click a column to sort
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="max-h-96 overflow-y-auto">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-card">
                    <TableRow>
                      <SortableHead label="Table" active={sortKey === 'label'} dir={sortDir} onClick={() => toggleSort('label')} />
                      <TableHead className="text-left text-[10px] uppercase tracking-wider">Outlet / floor</TableHead>
                      <SortableHead label="Orders" align="right" active={sortKey === 'orders'} dir={sortDir} onClick={() => toggleSort('orders')} />
                      <SortableHead label="Covers" align="right" active={sortKey === 'covers'} dir={sortDir} onClick={() => toggleSort('covers')} />
                      <SortableHead label="Revenue" align="right" active={sortKey === 'revenue'} dir={sortDir} onClick={() => toggleSort('revenue')} />
                      <SortableHead label="Occupancy" align="right" active={sortKey === 'occupancyMins'} dir={sortDir} onClick={() => toggleSort('occupancyMins')} />
                      <SortableHead label="Turn / day" align="right" active={sortKey === 'turnoverPerDay'} dir={sortDir} onClick={() => toggleSort('turnoverPerDay')} />
                      <SortableHead label="Utilization" align="right" active={sortKey === 'utilizationPct'} dir={sortDir} onClick={() => toggleSort('utilizationPct')} />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sortedTables.map((row) => (
                      <TableRow key={`${row.tableId || 'legacy'}-${row.label}`} className="text-xs">
                        <TableCell className="py-2 font-medium">
                          <span className="flex items-center gap-1.5">
                            {row.label}
                            {row.tableId === '' && <Badge variant="outline" className="px-1 py-0 text-[9px]">deleted</Badge>}
                          </span>
                          <span className="text-[10px] font-normal text-muted-foreground">{row.seats} seats</span>
                        </TableCell>
                        <TableCell className="py-2 text-muted-foreground">
                          {row.outletName}
                          <span className="block text-[10px]">{row.floorName ?? 'unassigned'}</span>
                        </TableCell>
                        <TableCell className="py-2 text-right tabular-nums">{row.orders}</TableCell>
                        <TableCell className="py-2 text-right tabular-nums">{row.covers}</TableCell>
                        <TableCell className="py-2 text-right font-medium tabular-nums">{formatNPR(row.revenue, { noSuffix: true })}</TableCell>
                        <TableCell className="py-2 text-right tabular-nums text-muted-foreground">{minsLabel(Math.round(row.occupancyMins))}</TableCell>
                        <TableCell className="py-2 text-right tabular-nums text-muted-foreground">{row.turnoverPerDay.toFixed(1)}</TableCell>
                        <TableCell className="py-2">
                          <span className="flex items-center justify-end gap-1.5">
                            <span className="h-1.5 w-14 overflow-hidden rounded-full bg-muted" aria-hidden>
                              <span className="block h-full rounded-full bg-primary" style={{ width: `${row.utilizationPct}%` }} />
                            </span>
                            <span className="w-9 text-right tabular-nums">{row.utilizationPct}%</span>
                          </span>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}

function SummaryCard({
  icon: Icon, label, value, sub,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: string
  sub: string
}) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <p className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        <Icon className="size-3.5" aria-hidden /> {label}
      </p>
      <p className="mt-1.5 truncate text-base font-bold tabular-nums sm:text-lg">{value}</p>
      <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{sub}</p>
    </div>
  )
}

function SortableHead({
  label, align = 'left', active, dir, onClick,
}: {
  label: string
  align?: 'left' | 'right'
  active: boolean
  dir: 'asc' | 'desc'
  onClick: () => void
}) {
  return (
    <TableHead className={align === 'right' ? 'text-right' : 'text-left'}>
      <button
        type="button"
        onClick={onClick}
        className={cn(
          'inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider transition-colors hover:text-foreground',
          align === 'right' && 'flex-row-reverse',
          active ? 'text-foreground' : 'text-muted-foreground',
        )}
        aria-label={`Sort by ${label}${active ? ` (${dir === 'asc' ? 'ascending' : 'descending'})` : ''}`}
      >
        {label}
        <span aria-hidden className="text-[9px]">
          {active ? (dir === 'asc' ? '▲' : '▼') : '⇅'}
        </span>
      </button>
    </TableHead>
  )
}
