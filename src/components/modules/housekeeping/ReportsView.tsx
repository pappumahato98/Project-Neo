'use client'

/**
 * ReportsView — the Housekeeping report center.
 *
 * Three reports over GET /api/housekeeping/reports?type=…&from=…&to=…
 * (mirrors the POS / Front Desk report centers):
 *   • Room Occupancy — the housekeeping room census: status per room, guest
 *     in house, last cleaned (by whom + when, BS date) and pending workload,
 *     with a status census strip above the table; slice by room STATUS
 *   • Minibar Sales — every minibar posting with WHO posted it and when
 *     (posted by + date & time), plus top-rooms and by-poster mini
 *     summaries; slice by USER (posted by)
 *   • Attendant Productivity — per-attendant throughput: tasks, completion %,
 *     on-time vs late, rooms covered and inspections; slice by USER
 *     (attendant)
 *
 * The user and date-time columns (posted by, cleaned by, attendant + their
 * timestamps) are the audit emphasis. Every report exports to CSV and Excel.
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  BarChart3, BedDouble, CalendarDays, ClipboardCheck, DoorClosed, Download,
  Droplets, FileSpreadsheet, Percent, Search, Sparkles, UserCog, Wine,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { exportToExcel } from '@/lib/export-excel'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/shared/states'
import {
  useHousekeepingReportData, hkFmt, hkFmtDate, hkFmtDateTime, hkDownloadCsv,
  HK_REPORT_TYPES, HK_ROOM_STATUS_LABEL, HK_ROOM_STATUS_TONE,
  type HKReportType, type HKReportResponse, type HKOccupancyRow,
  type HKMinibarRow, type HKAttendantRow, type HKOccupancyTotals,
  type HKMinibarTotals, type HKAttendantTotals,
} from './reports-data'
import { usePropertyStore } from '@/lib/store'

const TH = 'whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground'
const THR = 'whitespace-nowrap px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground'
const TD = 'whitespace-nowrap px-3 py-2'
const TDR = 'whitespace-nowrap px-3 py-2 text-right tabular-nums'
const TF = 'sticky bottom-0 z-10 whitespace-nowrap bg-card px-3 py-2 text-right text-[11px] font-bold tabular-nums border-t border-border'

function isoStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function daysAgo(n: number): Date {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return d
}

function todayStr(): string {
  return isoStr(new Date())
}

export function ReportsView() {
  const pid = usePropertyStore((s) => s.activeProperty?.id)

  const [typeId, setTypeId] = React.useState<HKReportType>('occupancy')
  const [from, setFrom] = React.useState(isoStr(daysAgo(6)))
  const [to, setTo] = React.useState(todayStr())
  // occupancy detail filter (room status)
  const [status, setStatus] = React.useState('all')
  // minibar (posted by) / attendant (assigned to) audit filter
  const [user, setUser] = React.useState('all')

  const reportQ = useHousekeepingReportData(pid, { type: typeId, from, to, status, user })

  const activeType = HK_REPORT_TYPES.find((t) => t.id === typeId)
  const showUserFilter = typeId === 'minibar' || typeId === 'attendant'

  // user roster — non-collapsing (the active selection stays visible even
  // when it falls out of the response scope)
  const userOptions = React.useMemo(() => {
    const list = reportQ.data?.meta.users ?? []
    return user !== 'all' && !list.includes(user) ? [...list, user] : list
  }, [reportQ.data?.meta.users, user])

  function exportCsv() {
    if (!reportQ.data) return
    const rows = reportCsv(typeId, reportQ.data)
    hkDownloadCsv(`housekeeping-report-${typeId}-${from}-to-${to}.csv`, rows)
    toast.success(`${activeType?.label ?? 'Report'} exported — ${rows.length - 1} row(s)`)
  }

  async function exportExcel() {
    if (!reportQ.data) return
    const filename = `housekeeping-report-${typeId}-${from}-to-${to}`
    try {
      const [headers, ...dataRows] = reportCsv(typeId, reportQ.data)
      await exportToExcel(
        headers as string[],
        dataRows as (string | number | null | undefined)[][],
        filename,
        {
          sheetName: (activeType?.label ?? 'Report').slice(0, 28),
          title: `${activeType?.label ?? 'Report'} — ${from} → ${to}`,
        },
      )
      toast.success(`${activeType?.label ?? 'Report'} exported to Excel`)
    } catch {
      toast.error('Excel export failed — try again')
    }
  }

  return (
    <div className="flex min-h-0 flex-col gap-3 lg:h-full">
      {/* ── control bar ── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[200px]">
          <Select value={typeId} onValueChange={(v) => setTypeId(v as HKReportType)}>
            <SelectTrigger className="h-8 text-xs">
              <BarChart3 className="size-3.5 shrink-0 text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {HK_REPORT_TYPES.map((t) => (
                <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="hidden max-w-[290px] truncate text-[11px] text-muted-foreground lg:block">
          {activeType?.hint}
        </p>

        <div className="relative">
          <CalendarDays className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="date"
            value={from}
            max={todayStr()}
            onChange={(e) => setFrom(e.target.value || todayStr())}
            className="h-8 w-[150px] pl-8 text-xs"
            aria-label="From date"
          />
        </div>
        <span className="text-xs text-muted-foreground">→</span>
        <div className="relative">
          <CalendarDays className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="date"
            value={to}
            min={from}
            onChange={(e) => setTo(e.target.value || todayStr())}
            className="h-8 w-[150px] pl-8 text-xs"
            aria-label="To date"
          />
        </div>

        {/* occupancy detail filter: room status */}
        {typeId === 'occupancy' && (
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="h-8 w-[160px] text-xs">
              <DoorClosed className="size-3.5 shrink-0 text-muted-foreground" />
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              {Object.entries(HK_ROOM_STATUS_LABEL).map(([v, label]) => (
                <SelectItem key={v} value={v}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {/* minibar / attendant audit axis: user */}
        {showUserFilter && (
          <Select value={user} onValueChange={setUser}>
            <SelectTrigger className="h-8 w-[170px] text-xs">
              <UserCog className="size-3.5 shrink-0 text-muted-foreground" />
              <SelectValue placeholder="User" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All users</SelectItem>
              {userOptions.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
            </SelectContent>
          </Select>
        )}

        {/* quick range chips */}
        <div className="flex gap-1.5">
          {([['Today', 0], ['7d', 6], ['14d', 13], ['30d', 29]] as const).map(([label, back]) => {
            const f = isoStr(daysAgo(back))
            const t = todayStr()
            return (
              <button
                key={label}
                onClick={() => { setFrom(f); setTo(t) }}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                  from === f && to === t ? 'border-emerald-400 bg-emerald-500 text-white' : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            )
          })}
        </div>

        <div className="flex gap-1.5 lg:ml-auto">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={exportCsv}
            disabled={!reportQ.data || reportQ.data.rows.length === 0}
          >
            <Download className="size-3.5" /> CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => void exportExcel()}
            disabled={!reportQ.data || reportQ.data.rows.length === 0}
          >
            <FileSpreadsheet className="size-3.5" /> Excel
          </Button>
        </div>
      </div>

      {/* ── content ── */}
      <ReportTablePanel
        type={typeId}
        data={reportQ.data}
        isLoading={reportQ.isLoading}
        isError={reportQ.isError}
        error={reportQ.error}
        onRetry={() => void reportQ.refetch()}
      />
    </div>
  )
}

// ─── Tabular reports ──────────────────────────────────────────────

function ReportTablePanel({ type, data, isLoading, isError, error, onRetry }: {
  type: HKReportType
  data: HKReportResponse | undefined
  isLoading: boolean
  isError?: boolean
  error?: unknown
  onRetry?: () => void
}) {
  if (isError) {
    return <ErrorState message={error instanceof Error ? error.message : undefined} onRetry={onRetry} retryLabel="Reload report" />
  }

  // keepPreviousData guard — wait for the payload matching this table
  if (isLoading || !data || data.type !== type) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <Skeleton className="h-10 w-2/3 rounded-xl" />
        <Skeleton className="min-h-0 flex-1 rounded-2xl" />
      </div>
    )
  }

  const shell = (table: React.ReactNode, header?: React.ReactNode) => (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {header}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="min-h-0 flex-1 overflow-auto">{table}</div>
      </div>
    </div>
  )

  const metaBar = (
    <p className="text-[11px] text-muted-foreground">
      {data.meta.from} → {data.meta.to} · {data.meta.bsFrom ?? ''} → {data.meta.bsTo ?? ''} BS · generated {hkFmtDateTime(data.meta.generatedAt)}
    </p>
  )

  switch (type) {
    case 'occupancy': {
      const rows = data.rows as HKOccupancyRow[]
      const totals = data.totals as unknown as HKOccupancyTotals
      const byStatus = totals.byStatus ?? {}
      const readyRooms = (byStatus.vacant_clean ?? 0) + (byStatus.inspected ?? 0)
      // status census strip — the housekeeping snapshot at a glance
      const census = (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Census icon={BedDouble} label="Rooms" value={String(totals.totalRooms)} />
          <Census icon={Percent} label="Occupied" value={`${totals.occupiedPct}%`} accent="text-emerald-600" sub={`${totals.guestsInHouse} guest(s) in house`} />
          <Census icon={Sparkles} label="Clean / Ready" value={String(readyRooms)} accent="text-teal-600" sub={`${byStatus.inspected ?? 0} inspected`} />
          <Census icon={Droplets} label="Dirty / Cleaning" value={String(totals.dirtyRooms)} accent="text-amber-600" />
          <Census icon={DoorClosed} label="Out of Order" value={String(totals.outOfOrder)} accent="text-rose-600" />
          <Census icon={ClipboardCheck} label="Pending Tasks" value={String(totals.pendingTasks)} accent="text-emerald-600" sub={`${totals.cleanedToday} cleaned today`} />
        </div>
      )
      return shell(
        <table className="w-full min-w-[980px] text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Room</th>
              <th className={THR}>Floor</th>
              <th className={TH}>Wing</th>
              <th className={TH}>Type</th>
              <th className={TH}>Status</th>
              <th className={TH}>Guest</th>
              <th className={TH}>VIP</th>
              <th className={THR}>Stayed</th>
              <th className={TH}>Departure</th>
              <th className={TH}>Last Cleaned</th>
              <th className={TH}>Cleaned By</th>
              <th className={THR}>Pending</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.number}</td>
                <td className={TDR + ' text-muted-foreground'}>{r.floor}</td>
                <td className={TD + ' text-muted-foreground'}>{r.wing ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.typeName}</td>
                <td className={TD}><RoomStatusBadge status={r.status} /></td>
                <td className={TD + ' font-medium'}>{r.currentGuest}</td>
                <td className={TD + ' text-muted-foreground'}>{r.vip ? r.vip.toUpperCase() : '—'}</td>
                <td className={TDR}>{r.nightsStayed ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.departure ? hkFmtDate(r.departure) : '—'}</td>
                <td className={TD}>
                  {r.lastCleanedAt ? (
                    <>
                      <div className="font-medium tabular-nums">{hkFmtDateTime(r.lastCleanedAt)}</div>
                      {r.lastCleanedBs && <div className="text-[10px] text-muted-foreground">{r.lastCleanedBs} BS</div>}
                    </>
                  ) : <span className="text-muted-foreground">—</span>}
                </td>
                <td className={TD}><UserChip name={r.lastCleanedBy} /></td>
                <td className={TDR + (r.pendingTasks > 0 ? ' font-semibold text-amber-600' : ' text-muted-foreground')}>
                  {r.pendingTasks > 0 ? r.pendingTasks : '—'}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={12} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={11}>{rows.length} room(s)</td>
                <td className={TF + ' text-amber-600'}>{totals.pendingTasks}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        (
          <div className="flex flex-col gap-1.5">
            {census}
            {metaBar}
          </div>
        ),
      )
    }

    case 'minibar': {
      const rows = data.rows as HKMinibarRow[]
      const totals = data.totals as unknown as HKMinibarTotals
      const voided = rows.filter((r) => r.isVoided).length
      // audit mini-summaries — top rooms + who posted
      const header = (
        <div className="flex flex-col gap-1.5">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-2xl border border-border bg-card p-3 shadow-sm">
              <p className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                <Wine className="size-3.5" /> Top rooms by minibar spend
              </p>
              <MiniBars rows={totals.topRooms.map((r) => ({ key: r.room, label: `Room ${r.room}`, amount: r.total }))} />
            </div>
            <div className="rounded-2xl border border-border bg-card p-3 shadow-sm">
              <p className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                <UserCog className="size-3.5" /> Posted by
              </p>
              <MiniBars rows={totals.byPostedBy.map((r) => ({ key: r.postedBy, label: r.postedBy, sub: `${r.entries} posting(s)`, amount: r.total }))} />
            </div>
          </div>
          {metaBar}
        </div>
      )
      return shell(
        <table className="w-full min-w-[900px] text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Date &amp; Time</th>
              <th className={TH}>Room</th>
              <th className={TH}>Guest</th>
              <th className={TH}>Description</th>
              <th className={THR}>Qty</th>
              <th className={THR}>Amount</th>
              <th className={THR}>Tax</th>
              <th className={THR}>Total</th>
              <th className={TH}>Outlet</th>
              <th className={TH}>Posted By</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={cn('border-b border-border/60 last:border-0 hover:bg-muted/40', r.isVoided && 'opacity-50 line-through')}>
                <td className={TD}>
                  <div className="font-medium tabular-nums">{hkFmtDateTime(r.createdAt)}</div>
                  {r.bsDate && <div className="text-[10px] text-muted-foreground">{r.bsDate} BS</div>}
                </td>
                <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.roomNumber ?? '—'}</td>
                <td className={TD + ' font-medium'}>{r.guestName}</td>
                <td className={TD + ' max-w-[240px] truncate'} title={r.description}>{r.description}</td>
                <td className={TDR}>{r.quantity}</td>
                <td className={TDR}>{hkFmt(r.amount)}</td>
                <td className={TDR + ' text-muted-foreground'}>{r.taxAmount > 0 ? hkFmt(r.taxAmount) : '—'}</td>
                <td className={TDR + ' font-semibold'}>{hkFmt(r.totalAmount)}</td>
                <td className={TD + ' text-muted-foreground'}>{r.outlet ?? '—'}</td>
                <td className={TD}><UserChip name={r.postedBy} /></td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={10} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={4}>
                  {rows.length} posting(s) · {voided} voided
                </td>
                <td className={TF}>{totals.unitsSold}</td>
                <td className={TF}>{hkFmt(totals.amount)}</td>
                <td className={TF}>{hkFmt(totals.tax)}</td>
                <td className={TF + ' text-emerald-600'}>{hkFmt(totals.total)}</td>
                <td className={TF} colSpan={2}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        header,
      )
    }

    case 'attendant': {
      const rows = data.rows as HKAttendantRow[]
      const totals = data.totals as unknown as HKAttendantTotals
      const sum = (fn: (r: HKAttendantRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const chip = 'rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground'
      const dayCount = Math.max(1, Math.round(
        (new Date(data.meta.to).getTime() - new Date(data.meta.from).getTime()) / (24 * 60 * 60 * 1000),
      ) + 1)
      const header = (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full border border-emerald-300 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-600">
              {totals.completionPct}% completion
            </span>
            <span className={chip}>{totals.attendants} attendant(s)</span>
            <span className={chip}><span className="font-bold text-foreground">{totals.tasks}</span> tasks</span>
            <span className={chip}><span className="font-bold text-foreground">{totals.completed}</span> completed</span>
            <span className={chip}><span className="font-bold text-foreground">{totals.avgMinutes}</span> min avg turnaround</span>
            <span className={chip}><span className="font-bold text-foreground">{totals.roomsCovered}</span> rooms covered</span>
          </div>
          {metaBar}
        </div>
      )
      return shell(
        <table className="w-full min-w-[1020px] text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Attendant</th>
              <th className={THR}>Tasks</th>
              <th className={THR}>Completed</th>
              <th className={THR}>Completion %</th>
              <th className={THR}>Avg Min</th>
              <th className={THR}>On-Time</th>
              <th className={THR}>Late</th>
              <th className={THR}>Failed</th>
              <th className={THR}>Rooms</th>
              <th className={THR}>Inspections</th>
              <th className={THR}>Avg / Day</th>
              <th className={TH}>Last Activity</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.attendant} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD}><UserChip name={r.attendant} /></td>
                <td className={TDR + ' font-semibold'}>{r.tasksTotal}</td>
                <td className={TDR}>{r.completed}</td>
                <td className={TDR}>
                  <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold',
                    r.completionPct >= 80 ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                      : r.completionPct >= 50 ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                        : 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300')}>
                    {r.completionPct}%
                  </span>
                </td>
                <td className={TDR + ' text-muted-foreground'}>{r.avgMinutes > 0 ? `${r.avgMinutes} min` : '—'}</td>
                <td className={TDR + ' text-emerald-600'}>{r.onTime > 0 ? r.onTime : '—'}</td>
                <td className={TDR + (r.late > 0 ? ' font-semibold text-amber-600' : ' text-muted-foreground')}>{r.late > 0 ? r.late : '—'}</td>
                <td className={TDR + (r.failed > 0 ? ' font-semibold text-rose-600' : ' text-muted-foreground')}>{r.failed > 0 ? r.failed : '—'}</td>
                <td className={TDR}>{r.roomsCovered}</td>
                <td className={TDR + ' text-teal-600'}>{r.inspections > 0 ? r.inspections : '—'}</td>
                <td className={TDR + ' text-muted-foreground'}>{r.avgPerDay}</td>
                <td className={TD}>
                  {r.lastActivityAt ? (
                    <>
                      <div className="font-medium tabular-nums">{hkFmtDateTime(r.lastActivityAt)}</div>
                      {r.lastActivityBs && <div className="text-[10px] text-muted-foreground">{r.lastActivityBs} BS</div>}
                    </>
                  ) : <span className="text-muted-foreground">—</span>}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={12} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF}>{rows.length} attendant(s)</td>
                <td className={TF}>{totals.tasks}</td>
                <td className={TF}>{totals.completed}</td>
                <td className={TF + ' text-emerald-600'}>{totals.completionPct}%</td>
                <td className={TF}>{totals.avgMinutes > 0 ? `${totals.avgMinutes} min` : '—'}</td>
                <td className={TF + ' text-emerald-600'}>{sum((r) => r.onTime)}</td>
                <td className={TF + ' text-amber-600'}>{sum((r) => r.late)}</td>
                <td className={TF + ' text-rose-600'}>{sum((r) => r.failed)}</td>
                <td className={TF}>{totals.roomsCovered}</td>
                <td className={TF + ' text-teal-600'}>{sum((r) => r.inspections)}</td>
                <td className={TF}>{Math.round((totals.tasks / dayCount) * 100) / 100}</td>
                <td className={TF}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        header,
      )
    }

    default:
      return shell(
        <div className="flex flex-col items-center gap-2 py-14 text-muted-foreground">
          <Search className="size-7 opacity-40" />
          <p className="text-xs">No records for this range</p>
        </div>,
      )
  }
}

// ─── CSV builder ──────────────────────────────────────────────────

function reportCsv(type: HKReportType, data: HKReportResponse): (string | number | null | undefined)[][] {
  switch (type) {
    case 'occupancy': {
      const rows = data.rows as HKOccupancyRow[]
      return [
        ['Room', 'Floor', 'Wing', 'Type', 'Status', 'Guest', 'VIP', 'Nights Stayed', 'Departure', 'Last Cleaned (AD)', 'Last Cleaned (BS)', 'Cleaned By', 'Pending Tasks'],
        ...rows.map((r) => [
          r.number, r.floor, r.wing, r.typeName, r.statusLabel, r.currentGuest, r.vip,
          r.nightsStayed, r.departure ? hkFmtDate(r.departure) : '',
          r.lastCleanedAt ? hkFmtDateTime(r.lastCleanedAt) : '', r.lastCleanedBs, r.lastCleanedBy,
          r.pendingTasks,
        ]),
      ]
    }
    case 'minibar': {
      const rows = data.rows as HKMinibarRow[]
      return [
        ['Date & Time (AD)', 'Date (BS)', 'Room', 'Guest', 'Description', 'Qty', 'Amount', 'Tax', 'Total', 'Outlet', 'Posted By', 'Voided'],
        ...rows.map((r) => [
          hkFmtDateTime(r.createdAt), r.bsDate, r.roomNumber, r.guestName, r.description,
          r.quantity, r.amount, r.taxAmount, r.totalAmount, r.outlet, r.postedBy,
          r.isVoided ? 'Yes' : 'No',
        ]),
      ]
    }
    case 'attendant': {
      const rows = data.rows as HKAttendantRow[]
      return [
        ['Attendant', 'Tasks', 'Completed', 'Completion %', 'Avg Minutes', 'On-Time', 'Late', 'Failed', 'Rooms Covered', 'Inspections', 'Avg Per Day', 'Last Activity'],
        ...rows.map((r) => [
          r.attendant, r.tasksTotal, r.completed, r.completionPct, r.avgMinutes, r.onTime,
          r.late, r.failed, r.roomsCovered, r.inspections, r.avgPerDay,
          r.lastActivityAt ? hkFmtDateTime(r.lastActivityAt) : '',
        ]),
      ]
    }
    default:
      return [['No export for this report type']]
  }
}

// ─── small pieces ─────────────────────────────────────────────────

function RoomStatusBadge({ status }: { status: string }) {
  return (
    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold',
      HK_ROOM_STATUS_TONE[status] ?? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
      {HK_ROOM_STATUS_LABEL[status] ?? status}
    </span>
  )
}

/** audit-emphasis user cell — emerald avatar chip with the initial */
function UserChip({ name }: { name: string | null | undefined }) {
  if (!name) return <span className="text-muted-foreground">—</span>
  return (
    <span className="inline-flex items-center gap-1.5 font-medium">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-emerald-100 font-bold text-[9px] uppercase text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
        {name.slice(0, 1)}
      </span>
      {name}
    </span>
  )
}

function EmptyRow({ colSpan }: { colSpan: number }) {
  return (
    <tr>
      <td colSpan={colSpan}>
        <EmptyState
          size="sm"
          icon={BedDouble}
          title="No records for this range"
          description="Try a wider date range or different status / user filters."
        />
      </td>
    </tr>
  )
}

/** census strip card — one glanceable housekeeping KPI */
function Census({ icon: Icon, label, value, accent, sub }: { icon: React.ElementType; label: string; value: string; accent?: string; sub?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-2.5 shadow-sm">
      <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        <Icon className={cn('size-3.5', accent)} /> {label}
      </div>
      <p className="mt-0.5 text-lg font-bold tabular-nums">{value}</p>
      {sub && <p className="truncate text-[10px] text-muted-foreground">{sub}</p>}
    </div>
  )
}

/** mini summary bars — top rooms / posted-by roll-ups */
function MiniBars({ rows }: { rows: { key: string; label: string; sub?: string; amount: number }[] }) {
  if (rows.length === 0) {
    return <p className="py-1 text-xs text-muted-foreground">No activity in this range</p>
  }
  const max = Math.max(...rows.map((r) => r.amount), 1)
  return (
    <div className="space-y-1.5">
      {rows.map((r) => (
        <div key={r.key} className="flex items-center justify-between gap-2 text-xs">
          <span className="min-w-0 truncate font-medium">
            {r.label}
            {r.sub && <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">{r.sub}</span>}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <span className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
              <span
                className="block h-full rounded-full bg-emerald-500"
                style={{ width: `${Math.max(4, Math.round((r.amount / max) * 100))}%` }}
              />
            </span>
            <span className="w-[86px] text-right font-semibold tabular-nums">{hkFmt(r.amount)}</span>
          </span>
        </div>
      ))}
    </div>
  )
}
