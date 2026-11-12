'use client'

/**
 * BanquetModule — the Events & Banquet page, relocated INTO the POS module
 * (user request). Opened from the POS header's "Banquet" tab (arranged right
 * before "New ticket") or the sidebar's Point of Sale → Events & Banquet.
 *
 * A solo page with its own tabs at the top:
 *
 *   EVENTS        full event registry — create / edit / delete, status
 *                 workflow (tentative → confirmed → in progress → completed),
 *                 deposit receipts and per-event revenue breakdown.
 *   BEO / ORDERS  Banquet Event Order sheets per event — service line items
 *                 (catering, AV, decoration…), draft → confirmed flow and
 *                 "Send to POS", which raises the banquet kitchen ticket.
 *   CALENDAR      month grid of every booked event.
 *
 * Cross-module links (user request):
 *   · POS         "Send to POS" raises a banquet-type PosOrder linked to the
 *                 event (PosOrder.eventId) — Kitchen Display, Orders, bills
 *                 and settlement all track it; its live status shows on the
 *                 BEO card.
 *   · Accounting  confirming a BEO posts the contract value (DR AR / CR 4050
 *                 Events & Banquets + VAT); deposit receipts journal
 *                 DR Cash / CR Accounts Receivable.
 *   · Housekeeping confirming an event auto-raises the "Banquet setup" work
 *                 flow task (venue prep) for the ops board.
 *   · Front Desk  banquet tickets settle from POS with "charge to room",
 *                 posting straight onto the in-house guest's folio.
 */

import * as React from 'react'
import { toast } from 'sonner'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  PartyPopper, CalendarDays, Users, MapPin, Search, X, Plus, Trash2, Pencil,
  DollarSign, ClipboardList, ChefHat, Monitor, Printer, Flower2, Utensils,
  ChevronLeft, ChevronRight, Send, Loader2, CheckCircle2, XCircle, PlayCircle,
  Building2, Wallet, ChefHat as KitchenIcon, ClipboardCheck, CalendarClock,
} from 'lucide-react'
import { cn, formatNPR } from '@/lib/utils'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { StatusBadge } from '@/components/shared/status-badge'
import { EmptyState, ErrorState, LoadingState, NoResultsState } from '@/components/shared/states'
import { usePropertyStore } from '@/lib/store'

// ─── types ────────────────────────────────────────────────────────────

interface EventItem {
  id: string
  name: string
  organizerName: string
  organizerPhone?: string | null
  organizerEmail?: string | null
  eventType: string
  venue?: string | null
  startDate: string
  endDate: string
  expectedPax: number
  status: string
  totalRevenue: number
  depositAmount: number
  depositPaid: number
  notes?: string | null
}

interface EventsResponse {
  events: EventItem[]
  total: number
  summary?: {
    totalRevenue: number
    totalDepositsPaid: number
    totalDepositsPending: number
  }
}

interface BeoItem {
  id?: string
  service: string
  description: string
  quantity: number
  unitPrice: number
  total: number
}

interface PosTicketRef {
  id: string
  eventId: string | null
  status: string
  orderType: string
  totalAmount: number
  taxAmount: number
  paymentStatus: string
  billNo: string | null
  kotSeq: number
  createdAt: string
}

interface BeoOrder {
  id: string
  eventId: string
  eventName: string
  orderDate: string
  status: string
  items: BeoItem[]
  totalAmount: number
  eventStatus?: string
  organizerName?: string
  venue?: string | null
  expectedPax?: number
  depositAmount?: number
  depositPaid?: number
  startDate?: string
  endDate?: string
  posTickets?: PosTicketRef[]
}

interface BeoOrdersResponse {
  orders: BeoOrder[]
  total: number
  summary?: {
    confirmed: number
    inProgress: number
    draft: number
    totalAmount: number
  }
}

const EVENT_TYPES = [
  { value: 'corporate', label: 'Corporate' },
  { value: 'wedding', label: 'Wedding' },
  { value: 'birthday', label: 'Birthday' },
  { value: 'conference', label: 'Conference' },
  { value: 'meeting', label: 'Meeting' },
]

const eventTypeColors: Record<string, string> = {
  corporate: 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-300',
  wedding: 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-300',
  birthday: 'border-purple-300 bg-purple-50 text-purple-700 dark:border-purple-800 dark:bg-purple-950 dark:text-purple-300',
  conference: 'border-teal-300 bg-teal-50 text-teal-700 dark:border-teal-800 dark:bg-teal-950 dark:text-teal-300',
  meeting: 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300',
}

const serviceIcons: Record<string, React.ReactNode> = {
  Catering: <ChefHat className="size-4" />,
  'AV Equipment': <Monitor className="size-4" />,
  'Business Center': <Printer className="size-4" />,
  Decoration: <Flower2 className="size-4" />,
  Beverage: <Utensils className="size-4" />,
}

const SERVICE_OPTIONS = ['Catering', 'AV Equipment', 'Business Center', 'Decoration', 'Beverage', 'Other']

const STATUS_FLOW: Record<string, { next?: string; label?: string }[]> = {
  tentative: [{ next: 'confirmed', label: 'Confirm' }, { next: 'cancelled', label: 'Cancel' }],
  confirmed: [{ next: 'in_progress', label: 'Start' }, { next: 'cancelled', label: 'Cancel' }],
  in_progress: [{ next: 'completed', label: 'Complete' }, { next: 'cancelled', label: 'Cancel' }],
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function toDateInput(d: string | Date | undefined | null): string {
  if (!d) return ''
  const dt = typeof d === 'string' ? new Date(d) : d
  if (Number.isNaN(dt.getTime())) return ''
  return dt.toISOString().slice(0, 10)
}

function fmtDate(d: string | Date | undefined | null): string {
  if (!d) return '—'
  const dt = typeof d === 'string' ? new Date(d) : d
  if (Number.isNaN(dt.getTime())) return '—'
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

// ─── main module ──────────────────────────────────────────────────────

export function BanquetModule() {
  const [tab, setTab] = React.useState<'events' | 'beo' | 'calendar'>('events')

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <h1 className="sr-only">Events &amp; Banquet</h1>

      {/* page header — own tabs at the top (user request) + the cross-module
          link strip so operators see where banquet data flows */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2">
          <span className="flex size-9 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-rose-500 text-white shadow-sm">
            <PartyPopper className="size-4" />
          </span>
          <div>
            <h2 className="text-[15px] font-bold tracking-tight text-foreground">Events &amp; Banquet</h2>
            <p className="text-[11px] text-muted-foreground">
              Events, banquet event orders and the function calendar
            </p>
          </div>
        </div>
        <div className="ml-auto hidden flex-wrap items-center gap-1.5 md:flex">
          <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground" title="Banquet tickets raised from a BEO appear in POS orders and the Kitchen Display">
            <Utensils className="size-3 text-orange-600" /> POS · Kitchen
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground" title="Confirmations and deposits post to the 4050 Events & Banquets GL account">
            <Wallet className="size-3 text-purple-600" /> Accounting
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground" title="Confirmation raises the banquet setup task on the Work Flow board">
            <ClipboardCheck className="size-3 text-green-600" /> Housekeeping
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground" title="Banquet tickets can charge to an in-house guest's folio at settlement">
            <Building2 className="size-3 text-blue-600" /> Front Desk
          </span>
        </div>
      </div>

      {/* the module's own tabs (user request: shown at the top of the page) */}
      <Tabs value={tab} onValueChange={(v) => setTab(v as 'events' | 'beo' | 'calendar')} className="flex min-h-0 flex-1 flex-col gap-0">
        <TabsList className="h-auto w-full shrink-0 justify-start gap-1 rounded-none border-b border-border bg-muted/40 p-1.5">
          <TabsTrigger value="events" className="flex-none gap-1.5 rounded-lg px-3 text-[13px] font-semibold">
            <CalendarDays className="size-4" /> Events
          </TabsTrigger>
          <TabsTrigger value="beo" className="flex-none gap-1.5 rounded-lg px-3 text-[13px] font-semibold">
            <ClipboardList className="size-4" /> BEO / Orders
          </TabsTrigger>
          <TabsTrigger value="calendar" className="flex-none gap-1.5 rounded-lg px-3 text-[13px] font-semibold">
            <CalendarClock className="size-4" /> Calendar
          </TabsTrigger>
        </TabsList>

        <TabsContent value="events" className="mt-0 min-h-0 flex-1">
          <EventsTab />
        </TabsContent>
        <TabsContent value="beo" className="mt-0 min-h-0 flex-1">
          <BeoTab />
        </TabsContent>
        <TabsContent value="calendar" className="mt-0 min-h-0 flex-1">
          <CalendarTab />
        </TabsContent>
      </Tabs>
    </div>
  )
}

// ─── shared data hooks ────────────────────────────────────────────────

function useEventData() {
  const pid = usePropertyStore((s) => s.activeProperty?.id)
  return useQuery({
    queryKey: ['events', pid],
    queryFn: () => apiFetch<EventsResponse>('/api/events'),
  })
}

function useBeoData() {
  const pid = usePropertyStore((s) => s.activeProperty?.id)
  return useQuery({
    queryKey: ['banquet-orders', pid],
    queryFn: () => apiFetch<BeoOrdersResponse>('/api/banquet-orders'),
  })
}

/** invalidate every query the banquet flows touch */
function useBanquetInvalidator() {
  const qc = useQueryClient()
  const pid = usePropertyStore((s) => s.activeProperty?.id)
  return React.useCallback(() => {
    void qc.invalidateQueries({ queryKey: ['events', pid] })
    void qc.invalidateQueries({ queryKey: ['banquet-orders', pid] })
    void qc.invalidateQueries({ queryKey: ['pos', pid] })
  }, [qc, pid])
}

// ══════════════════════════════════════════════════════════════════════
// EVENTS TAB
// ══════════════════════════════════════════════════════════════════════

function EventsTab() {
  const { data, isLoading, isError, error, refetch } = useEventData()
  const [searchQuery, setSearchQuery] = React.useState('')
  const [filterStatus, setFilterStatus] = React.useState('')
  const [filterType, setFilterType] = React.useState('')
  const [formOpen, setFormOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<EventItem | null>(null)
  const [detail, setDetail] = React.useState<EventItem | null>(null)
  const [depositFor, setDepositFor] = React.useState<EventItem | null>(null)

  const events = data?.events ?? []
  const filtered = events.filter((e) => {
    if (filterStatus && e.status !== filterStatus) return false
    if (filterType && e.eventType !== filterType) return false
    if (searchQuery) {
      const q = searchQuery.toLowerCase()
      return (
        e.name.toLowerCase().includes(q)
        || e.organizerName.toLowerCase().includes(q)
        || (e.venue ?? '').toLowerCase().includes(q)
      )
    }
    return true
  })

  const upcoming = events.filter((e) => e.status === 'confirmed' || e.status === 'in_progress').length

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* summary cards */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard
          icon={<DollarSign className="size-3.5 text-green-600" />}
          tone="green"
          label="Total Revenue"
          value={data?.summary ? formatNPR(data.summary.totalRevenue) : '—'}
        />
        <SummaryCard
          icon={<DollarSign className="size-3.5 text-blue-600" />}
          tone="blue"
          label="Deposits Paid"
          value={data?.summary ? formatNPR(data.summary.totalDepositsPaid) : '—'}
        />
        <SummaryCard
          icon={<DollarSign className="size-3.5 text-amber-600" />}
          tone="amber"
          label="Pending Deposits"
          value={data?.summary ? formatNPR(data.summary.totalDepositsPending) : '—'}
        />
        <SummaryCard
          icon={<Users className="size-3.5 text-purple-600" />}
          tone="purple"
          label="Upcoming Events"
          value={data ? String(upcoming) : '—'}
        />
      </div>

      {/* filters + New Event */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[180px] max-w-sm flex-1">
          <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search events, organizer, venue…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className={cn('h-8 rounded-lg pl-8 text-xs', searchQuery && 'pr-7')}
            aria-label="Search events"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full bg-red-100 text-red-600 transition-colors hover:bg-red-200 dark:bg-red-950/50 dark:text-red-400"
              onClick={() => setSearchQuery('')}
            >
              <X className="size-3" strokeWidth={2.5} />
            </button>
          )}
        </div>
        <Select value={filterStatus || 'all'} onValueChange={(v) => setFilterStatus(v === 'all' ? '' : v)}>
          <SelectTrigger className="h-8 w-[130px] rounded-lg text-xs" aria-label="Filter by status">
            <SelectValue placeholder="All Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-xs">All Status</SelectItem>
            <SelectItem value="tentative" className="text-xs">Tentative</SelectItem>
            <SelectItem value="confirmed" className="text-xs">Confirmed</SelectItem>
            <SelectItem value="in_progress" className="text-xs">In Progress</SelectItem>
            <SelectItem value="completed" className="text-xs">Completed</SelectItem>
            <SelectItem value="cancelled" className="text-xs">Cancelled</SelectItem>
          </SelectContent>
        </Select>
        <Select value={filterType || 'all'} onValueChange={(v) => setFilterType(v === 'all' ? '' : v)}>
          <SelectTrigger className="h-8 w-[120px] rounded-lg text-xs" aria-label="Filter by type">
            <SelectValue placeholder="All Types" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-xs">All Types</SelectItem>
            {EVENT_TYPES.map((t) => (
              <SelectItem key={t.value} value={t.value} className="text-xs">{t.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          size="sm"
          className="ml-auto h-8 gap-1 rounded-lg bg-orange-600 text-[12px] font-bold text-white hover:bg-orange-700"
          onClick={() => { setEditing(null); setFormOpen(true) }}
        >
          <Plus className="size-3.5" /> New Event
        </Button>
      </div>

      {/* events table */}
      <Card className="min-h-0 flex-1 py-0">
        <CardContent className="p-0">
          <ScrollArea className="max-h-[520px]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                <TableRow>
                  <TableHead>Event</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="hidden md:table-cell">Organizer</TableHead>
                  <TableHead className="hidden lg:table-cell">Venue</TableHead>
                  <TableHead className="hidden lg:table-cell">Dates</TableHead>
                  <TableHead className="text-center">Pax</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Revenue</TableHead>
                  <TableHead className="text-right hidden md:table-cell">Deposit</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={10} className="py-4">
                      <LoadingState variant="table" rows={5} columns={10} label="Loading events…" />
                    </TableCell>
                  </TableRow>
                ) : isError ? (
                  <TableRow>
                    <TableCell colSpan={10} className="p-0">
                      <ErrorState message={(error as Error)?.message} onRetry={() => void refetch()} retryLabel="Reload events" />
                    </TableCell>
                  </TableRow>
                ) : filtered.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={10} className="p-0">
                      {searchQuery || filterStatus || filterType ? (
                        <NoResultsState
                          query={searchQuery}
                          searchLabel="events"
                          filterNote={[
                            filterStatus ? `Status: ${filterStatus.replace('_', ' ')}` : null,
                            filterType ? `Type: ${filterType}` : null,
                          ].filter(Boolean).join(' · ') || undefined}
                          onClear={() => { setSearchQuery(''); setFilterStatus(''); setFilterType('') }}
                        />
                      ) : (
                        <EmptyState
                          icon={CalendarDays}
                          title="No events yet"
                          description="Booked events, banquets and conferences will appear here — create the first one with New Event."
                        />
                      )}
                    </TableCell>
                  </TableRow>
                ) : (
                  filtered.map((event) => (
                    <TableRow
                      key={event.id}
                      className="cursor-pointer hover:bg-muted/50"
                      onClick={() => setDetail(event)}
                    >
                      <TableCell className="max-w-[180px] truncate text-xs font-medium">{event.name}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={eventTypeColors[event.eventType] ?? ''}>
                          <span className="capitalize">{event.eventType}</span>
                        </Badge>
                      </TableCell>
                      <TableCell className="hidden max-w-[140px] truncate text-xs md:table-cell">{event.organizerName || '—'}</TableCell>
                      <TableCell className="hidden max-w-[120px] truncate text-xs lg:table-cell">{event.venue ?? '—'}</TableCell>
                      <TableCell className="hidden text-xs lg:table-cell">{fmtDate(event.startDate)}</TableCell>
                      <TableCell className="text-center text-xs">{event.expectedPax}</TableCell>
                      <TableCell><StatusBadge status={event.status} /></TableCell>
                      <TableCell className="text-right text-xs font-medium">{formatNPR(event.totalRevenue)}</TableCell>
                      <TableCell className="text-right text-xs hidden md:table-cell">
                        <span className={event.depositPaid >= event.depositAmount && event.depositAmount > 0 ? 'text-green-600' : 'text-amber-600'}>
                          {formatNPR(event.depositPaid)}
                        </span>
                      </TableCell>
                      <TableCell className="pr-2">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-7 text-muted-foreground"
                          aria-label={`Open ${event.name}`}
                          title="Open event details"
                          onClick={(e) => { e.stopPropagation(); setDetail(event) }}
                        >
                          <ChevronRight className="size-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* dialogs */}
      <EventFormDialog
        open={formOpen}
        onOpenChange={(v) => { setFormOpen(v); if (!v) setEditing(null) }}
        initial={editing}
      />
      <EventDetailDialog
        event={detail}
        onClose={() => setDetail(null)}
        onEdit={(e) => { setDetail(null); setEditing(e); setFormOpen(true) }}
        onDeposit={(e) => { setDetail(null); setDepositFor(e) }}
      />
      <DepositDialog event={depositFor} onClose={() => setDepositFor(null)} />
    </div>
  )
}

function SummaryCard({
  icon, label, value, tone,
}: {
  icon: React.ReactNode
  label: string
  value: string
  tone: 'green' | 'blue' | 'amber' | 'purple'
}) {
  const tones: Record<string, string> = {
    green: 'bg-green-100 dark:bg-green-950',
    blue: 'bg-blue-100 dark:bg-blue-950',
    amber: 'bg-amber-100 dark:bg-amber-950',
    purple: 'bg-purple-100 dark:bg-purple-950',
  }
  return (
    <Card className="p-2.5">
      <div className="flex items-center gap-2">
        <div className={cn('flex h-8 w-8 items-center justify-center rounded-lg', tones[tone])}>
          {icon}
        </div>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="truncate text-sm font-bold">{value}</p>
        </div>
      </div>
    </Card>
  )
}

// ─── event create / edit form ─────────────────────────────────────────

interface EventFormValues {
  name: string
  organizerName: string
  organizerPhone: string
  organizerEmail: string
  eventType: string
  venue: string
  startDate: string
  endDate: string
  expectedPax: string
  totalRevenue: string
  depositAmount: string
  status: string
  notes: string
}

function blankEventForm(): EventFormValues {
  const today = new Date().toISOString().slice(0, 10)
  return {
    name: '',
    organizerName: '',
    organizerPhone: '',
    organizerEmail: '',
    eventType: 'corporate',
    venue: '',
    startDate: today,
    endDate: today,
    expectedPax: '50',
    totalRevenue: '',
    depositAmount: '',
    status: 'tentative',
    notes: '',
  }
}

function eventToForm(e: EventItem): EventFormValues {
  return {
    name: e.name,
    organizerName: e.organizerName ?? '',
    organizerPhone: e.organizerPhone ?? '',
    organizerEmail: e.organizerEmail ?? '',
    eventType: e.eventType,
    venue: e.venue ?? '',
    startDate: toDateInput(e.startDate),
    endDate: toDateInput(e.endDate),
    expectedPax: String(e.expectedPax ?? 0),
    totalRevenue: e.totalRevenue ? String(e.totalRevenue) : '',
    depositAmount: e.depositAmount ? String(e.depositAmount) : '',
    status: e.status,
    notes: e.notes ?? '',
  }
}

function EventFormDialog({
  open, onOpenChange, initial,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  initial: EventItem | null
}) {
  const invalidate = useBanquetInvalidator()
  const [values, setValues] = React.useState<EventFormValues>(blankEventForm)
  const isEdit = initial != null

  React.useEffect(() => {
    if (open) setValues(initial ? eventToForm(initial) : blankEventForm())
  }, [open, initial])

  const set = <K extends keyof EventFormValues>(k: K, v: string) =>
    setValues((s) => ({ ...s, [k]: v }))

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        name: values.name.trim(),
        organizerName: values.organizerName.trim(),
        organizerPhone: values.organizerPhone.trim() || null,
        organizerEmail: values.organizerEmail.trim() || null,
        eventType: values.eventType,
        venue: values.venue.trim() || null,
        startDate: values.startDate,
        endDate: values.endDate || values.startDate,
        expectedPax: Math.max(0, Math.floor(Number(values.expectedPax) || 0)),
        totalRevenue: Math.max(0, Number(values.totalRevenue) || 0),
        depositAmount: Math.max(0, Number(values.depositAmount) || 0),
        status: values.status,
        notes: values.notes.trim() || null,
      }
      if (!payload.name || !payload.organizerName || !payload.startDate) {
        throw new Error('Event name, organizer and start date are required')
      }
      if (isEdit && initial) {
        return apiFetch(`/api/events/${initial.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
      }
      return apiFetch('/api/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    },
    onSuccess: () => {
      toast.success(isEdit ? `Event updated — ${values.name.trim()}` : `Event created — ${values.name.trim()}`)
      invalidate()
      onOpenChange(false)
    },
    onError: (e: Error) => toast.error(e.message || 'Could not save the event'),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit event' : 'New event'}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? 'Update the booking details — changes save directly to the event registry.'
              : 'Book a new event or banquet. Confirming it later posts revenue and raises the setup task.'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="evt-name" className="text-[11px] text-muted-foreground">Event Name <span className="text-rose-500">*</span></Label>
            <Input
              id="evt-name"
              value={values.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="Sharma Wedding Reception"
              className="h-9 rounded-lg text-[13px]"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="evt-organizer" className="text-[11px] text-muted-foreground">Organizer <span className="text-rose-500">*</span></Label>
            <Input
              id="evt-organizer"
              value={values.organizerName}
              onChange={(e) => set('organizerName', e.target.value)}
              placeholder="Ramesh Sharma"
              className="h-9 rounded-lg text-[13px]"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="evt-type" className="text-[11px] text-muted-foreground">Type</Label>
            <Select value={values.eventType} onValueChange={(v) => set('eventType', v)}>
              <SelectTrigger id="evt-type" className="h-9 rounded-lg text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EVENT_TYPES.map((t) => (
                  <SelectItem key={t.value} value={t.value} className="text-[13px]">{t.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="evt-phone" className="text-[11px] text-muted-foreground">Phone</Label>
            <Input
              id="evt-phone"
              type="tel"
              value={values.organizerPhone}
              onChange={(e) => set('organizerPhone', e.target.value)}
              placeholder="98XXXXXXXX"
              className="h-9 rounded-lg text-[13px]"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="evt-email" className="text-[11px] text-muted-foreground">Email</Label>
            <Input
              id="evt-email"
              type="email"
              value={values.organizerEmail}
              onChange={(e) => set('organizerEmail', e.target.value)}
              placeholder="organizer@example.com"
              className="h-9 rounded-lg text-[13px]"
            />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="evt-venue" className="text-[11px] text-muted-foreground">Venue</Label>
            <Input
              id="evt-venue"
              value={values.venue}
              onChange={(e) => set('venue', e.target.value)}
              placeholder="Grand Ballroom"
              className="h-9 rounded-lg text-[13px]"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="evt-start" className="text-[11px] text-muted-foreground">Start Date <span className="text-rose-500">*</span></Label>
            <Input
              id="evt-start"
              type="date"
              value={values.startDate}
              onChange={(e) => set('startDate', e.target.value)}
              className="h-9 rounded-lg text-[13px]"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="evt-end" className="text-[11px] text-muted-foreground">End Date</Label>
            <Input
              id="evt-end"
              type="date"
              value={values.endDate}
              onChange={(e) => set('endDate', e.target.value)}
              className="h-9 rounded-lg text-[13px]"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="evt-pax" className="text-[11px] text-muted-foreground">Expected Pax</Label>
            <Input
              id="evt-pax"
              type="number"
              min={0}
              value={values.expectedPax}
              onChange={(e) => set('expectedPax', e.target.value)}
              className="h-9 rounded-lg text-[13px]"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="evt-status" className="text-[11px] text-muted-foreground">Status</Label>
            <Select value={values.status} onValueChange={(v) => set('status', v)}>
              <SelectTrigger id="evt-status" className="h-9 rounded-lg text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="tentative" className="text-[13px]">Tentative</SelectItem>
                <SelectItem value="confirmed" className="text-[13px]">Confirmed</SelectItem>
                <SelectItem value="in_progress" className="text-[13px]">In Progress</SelectItem>
                <SelectItem value="completed" className="text-[13px]">Completed</SelectItem>
                <SelectItem value="cancelled" className="text-[13px]">Cancelled</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="evt-revenue" className="text-[11px] text-muted-foreground">Expected Revenue (Rs)</Label>
            <Input
              id="evt-revenue"
              type="number"
              min={0}
              value={values.totalRevenue}
              onChange={(e) => set('totalRevenue', e.target.value)}
              placeholder="0"
              className="h-9 rounded-lg text-[13px]"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="evt-deposit" className="text-[11px] text-muted-foreground">Deposit Required (Rs)</Label>
            <Input
              id="evt-deposit"
              type="number"
              min={0}
              value={values.depositAmount}
              onChange={(e) => set('depositAmount', e.target.value)}
              placeholder="0"
              className="h-9 rounded-lg text-[13px]"
            />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="evt-notes" className="text-[11px] text-muted-foreground">Notes</Label>
            <Input
              id="evt-notes"
              value={values.notes}
              onChange={(e) => set('notes', e.target.value)}
              placeholder="Preferences, package, special requests…"
              className="h-9 rounded-lg text-[13px]"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            size="sm"
            className="gap-1.5 bg-orange-600 font-bold text-white hover:bg-orange-700"
            disabled={save.isPending || !values.name.trim() || !values.organizerName.trim() || !values.startDate}
            onClick={() => save.mutate()}
          >
            {save.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
            {isEdit ? 'Save changes' : 'Create event'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── event detail dialog (workflow + deposits + module links) ─────────

function EventDetailDialog({
  event, onClose, onEdit, onDeposit,
}: {
  event: EventItem | null
  onClose: () => void
  onEdit: (e: EventItem) => void
  onDeposit: (e: EventItem) => void
}) {
  const invalidate = useBanquetInvalidator()
  const { data: beoData } = useBeoData()

  const setStatus = useMutation({
    mutationFn: async (status: string) => {
      if (!event) throw new Error('No event')
      return apiFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
    },
    onSuccess: (_d, status) => {
      toast.success(
        status === 'confirmed' ? 'Event confirmed — revenue posted and the banquet setup task raised'
        : status === 'in_progress' ? 'Event started'
        : status === 'completed' ? 'Event completed'
        : 'Event cancelled',
      )
      invalidate()
      onClose()
    },
    onError: (e: Error) => toast.error(e.message || 'Could not update the status'),
  })

  const remove = useMutation({
    mutationFn: async () => {
      if (!event) throw new Error('No event')
      return apiFetch(`/api/events/${event.id}`, { method: 'DELETE' })
    },
    onSuccess: () => {
      toast.success(`Event deleted — ${event?.name ?? ''}`)
      invalidate()
      onClose()
    },
    onError: (e: Error) => toast.error(e.message || 'Could not delete the event'),
  })

  if (!event) return null
  const beo = beoData?.orders.find((o) => o.eventId === event.id)
  const flow = STATUS_FLOW[event.status] ?? []
  const balance = Math.max(0, event.depositAmount - event.depositPaid)

  return (
    <Dialog open={!!event} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {event.name}
            <Badge variant="outline" className={eventTypeColors[event.eventType] ?? ''}>
              <span className="capitalize">{event.eventType}</span>
            </Badge>
            <StatusBadge status={event.status} />
          </DialogTitle>
          <DialogDescription>Event details, deposits and cross-module links</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[13px]">
          <DetailRow icon={<Users className="size-3.5" />} label="Organizer" value={event.organizerName || '—'} />
          <DetailRow icon={<MapPin className="size-3.5" />} label="Venue" value={event.venue ?? 'TBD'} />
          <DetailRow icon={<CalendarDays className="size-3.5" />} label="Start" value={fmtDate(event.startDate)} />
          <DetailRow icon={<CalendarDays className="size-3.5" />} label="End" value={fmtDate(event.endDate)} />
          <DetailRow icon={<Users className="size-3.5" />} label="Expected Pax" value={String(event.expectedPax)} />
          <DetailRow icon={<DollarSign className="size-3.5" />} label="Revenue" value={formatNPR(event.totalRevenue)} />
          {event.organizerPhone ? <DetailRow icon={<MapPin className="size-3.5" />} label="Phone" value={event.organizerPhone} /> : null}
          {event.organizerEmail ? <DetailRow icon={<MapPin className="size-3.5" />} label="Email" value={event.organizerEmail} /> : null}
        </div>

        <Separator />

        {/* revenue + deposits */}
        <div>
          <h3 className="mb-1.5 text-[13px] font-semibold">Revenue &amp; Deposits</h3>
          <div className="space-y-1 text-[13px]">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Total Revenue</span>
              <span className="font-medium">{formatNPR(event.totalRevenue)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Deposit Required</span>
              <span className="font-medium">{formatNPR(event.depositAmount)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Deposit Paid</span>
              <span className="font-medium text-green-600">{formatNPR(event.depositPaid)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Balance Due</span>
              <span className={cn('font-medium', balance > 0 ? 'text-amber-600' : 'text-green-600')}>{formatNPR(balance)}</span>
            </div>
          </div>
          {event.depositAmount > 0 && (
            <div className="mt-2 space-y-1 rounded-lg bg-muted/40 px-2.5 py-2 text-[12px]">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Deposit schedule</p>
              {[
                { milestone: 'Booking confirmation', pct: 30 },
                { milestone: '30 days before event', pct: 40 },
                { milestone: 'Event day', pct: 30 },
              ].map((d) => (
                <div key={d.milestone} className="flex justify-between">
                  <span className="text-muted-foreground">{d.milestone} ({d.pct}%)</span>
                  <span className="font-medium tabular-nums">{formatNPR(round2(event.depositAmount * d.pct / 100))}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <Separator />

        {/* cross-module links (user request) */}
        <div>
          <h3 className="mb-1.5 text-[13px] font-semibold">Module Links</h3>
          <div className="space-y-1.5 text-[12px]">
            <LinkRow
              icon={<KitchenIcon className="size-3.5 text-orange-600" />}
              title="POS · Kitchen"
              body={beo && (beo.posTickets?.length ?? 0) > 0
                ? `${beo.posTickets!.length} banquet ticket${beo.posTickets!.length === 1 ? '' : 's'} raised — latest ${beo.posTickets![0].billNo ?? 'open'} · ${formatNPR(beo.posTickets![0].totalAmount)} (${beo.posTickets![0].status})`
                : 'No banquet ticket yet — build the BEO / Orders sheet and use "Send to POS".'}
            />
            <LinkRow
              icon={<Wallet className="size-3.5 text-purple-600" />}
              title="Accounting"
              body="Confirmation posts DR Accounts Receivable / CR 4050 Events & Banquets + VAT; deposit receipts journal DR Cash / CR AR."
            />
            <LinkRow
              icon={<ClipboardCheck className="size-3.5 text-green-600" />}
              title="Housekeeping · Rooms"
              body="Confirming raises the high-priority “Banquet setup” task on the Housekeeping Work Flow board."
            />
            <LinkRow
              icon={<Building2 className="size-3.5 text-blue-600" />}
              title="Front Desk"
              body="The banquet ticket settles from POS with “charge to room”, posting onto the in-house guest's folio."
            />
          </div>
        </div>

        <Separator />

        {/* workflow */}
        <div className="flex flex-wrap gap-2">
          {flow.map((f) => (
            <Button
              key={f.next}
              size="sm"
              variant="outline"
              className={cn(
                'h-8 gap-1.5 rounded-lg text-[12px] font-semibold',
                f.next === 'cancelled'
                  ? 'border-rose-300 text-rose-600 hover:bg-rose-50 dark:border-rose-800 dark:hover:bg-rose-950'
                  : 'border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:hover:bg-emerald-950',
              )}
              disabled={setStatus.isPending}
              onClick={() => setStatus.mutate(f.next!)}
            >
              {f.next === 'cancelled' ? <XCircle className="size-3.5" /> : f.next === 'in_progress' ? <PlayCircle className="size-3.5" /> : <CheckCircle2 className="size-3.5" />}
              {f.label}
            </Button>
          ))}
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 rounded-lg border-blue-300 text-[12px] font-semibold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-300 dark:hover:bg-blue-950"
            onClick={() => onDeposit(event)}
          >
            <DollarSign className="size-3.5" /> Record Deposit
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="ml-auto h-8 gap-1.5 rounded-lg text-[12px] font-semibold"
            onClick={() => onEdit(event)}
          >
            <Pencil className="size-3.5" /> Edit
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 rounded-lg border-rose-300 text-[12px] font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-800 dark:hover:bg-rose-950"
            disabled={remove.isPending}
            onClick={() => { if (window.confirm(`Delete “${event.name}”? This cannot be undone.`)) remove.mutate() }}
          >
            {remove.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
            Delete
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function DetailRow({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-muted-foreground">{icon}</span>
      <span className="text-muted-foreground">{label}:</span>
      <span className="truncate font-medium" title={value}>{value}</span>
    </div>
  )
}

function LinkRow({ icon, title, body }: { icon: React.ReactNode; title: string; body: string }) {
  return (
    <div className="flex items-start gap-2 rounded-lg bg-muted/30 px-2.5 py-1.5">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="min-w-0">
        <p className="text-[11px] font-bold text-foreground">{title}</p>
        <p className="leading-snug text-muted-foreground">{body}</p>
      </div>
    </div>
  )
}

// ─── deposit receipt dialog ───────────────────────────────────────────

function DepositDialog({ event, onClose }: { event: EventItem | null; onClose: () => void }) {
  const invalidate = useBanquetInvalidator()
  const [amount, setAmount] = React.useState('')

  React.useEffect(() => {
    if (event) {
      const balance = Math.max(0, event.depositAmount - event.depositPaid)
      setAmount(balance > 0 ? String(round2(balance)) : '')
    }
  }, [event])

  const submit = useMutation({
    mutationFn: async () => {
      if (!event) throw new Error('No event')
      const amt = round2(Number(amount) || 0)
      if (amt <= 0) throw new Error('Enter a positive amount')
      return apiFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ depositPayment: amt }),
      })
    },
    onSuccess: () => {
      toast.success(`Deposit recorded — ${formatNPR(Number(amount))} (journal: DR Cash / CR AR)`)
      invalidate()
      onClose()
    },
    onError: (e: Error) => toast.error(e.message || 'Could not record the deposit'),
  })

  if (!event) return null
  return (
    <Dialog open={!!event} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Record deposit</DialogTitle>
          <DialogDescription>
            {event.name} — required {formatNPR(event.depositAmount)}, paid {formatNPR(event.depositPaid)}. The receipt journals DR Cash / CR Accounts Receivable.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="dep-amount" className="text-[11px] text-muted-foreground">Amount received (Rs)</Label>
          <Input
            id="dep-amount"
            type="number"
            min={0}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="h-9 rounded-lg text-[13px]"
            autoFocus
          />
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button
            size="sm"
            className="gap-1.5 bg-emerald-600 font-bold text-white hover:bg-emerald-700"
            disabled={submit.isPending || !(Number(amount) > 0)}
            onClick={() => submit.mutate()}
          >
            {submit.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <DollarSign className="size-3.5" />}
            Record receipt
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ══════════════════════════════════════════════════════════════════════
// BEO / ORDERS TAB
// ══════════════════════════════════════════════════════════════════════

function BeoTab() {
  const { data, isLoading, isError, error, refetch } = useBeoData()
  const [editing, setEditing] = React.useState<BeoOrder | null>(null)
  const [creatingFor, setCreatingFor] = React.useState<EventItem | null>(null)
  const { data: eventsData } = useEventData()

  const orders = data?.orders ?? []

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* summary */}
      <div className="grid gap-2 sm:grid-cols-4">
        <SummaryCard icon={<ClipboardList className="size-3.5 text-orange-600" />} tone="amber" label="Total Sheets" value={data ? String(data.total) : '—'} />
        <SummaryCard icon={<CheckCircle2 className="size-3.5 text-green-600" />} tone="green" label="Confirmed" value={data ? String(data.summary?.confirmed ?? 0) : '—'} />
        <SummaryCard icon={<PlayCircle className="size-3.5 text-blue-600" />} tone="blue" label="In Progress" value={data ? String(data.summary?.inProgress ?? 0) : '—'} />
        <SummaryCard icon={<DollarSign className="size-3.5 text-purple-600" />} tone="purple" label="Sheet Value" value={data?.summary ? formatNPR(data.summary.totalAmount) : '—'} />
      </div>

      {/* events without a BEO yet — quick start (user friendly operations) */}
      {eventsData?.events && eventsData.events.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-muted-foreground">Start a sheet:</span>
          {eventsData.events
            .filter((e) => !orders.some((o) => o.eventId === e.id) && e.status !== 'cancelled')
            .slice(0, 6)
            .map((e) => (
              <button
                key={e.id}
                type="button"
                onClick={() => setCreatingFor(e)}
                className="inline-flex items-center gap-1 rounded-full border border-dashed border-orange-400 bg-orange-50/60 px-2 py-0.5 text-[11px] font-semibold text-orange-700 transition-colors hover:bg-orange-100 dark:border-orange-700 dark:bg-orange-950/30 dark:text-orange-300"
              >
                <Plus className="size-3" /> {e.name}
              </button>
            ))}
        </div>
      )}

      {/* BEO list */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
        {isLoading ? (
          <LoadingState variant="cards" count={3} label="Loading banquet orders…" />
        ) : isError ? (
          <ErrorState message={(error as Error)?.message} onRetry={() => void refetch()} retryLabel="Reload orders" />
        ) : orders.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title="No banquet orders yet"
            description="Build a Banquet Event Order from an event — catering, AV and decoration lines — then send it to the POS kitchen."
          />
        ) : (
          orders.map((order) => (
            <BeoCard key={order.id} order={order} onEdit={() => setEditing(order)} />
          ))
        )}
      </div>

      <BeoEditorDialog open={editing != null || creatingFor != null} order={editing} event={creatingFor} onClose={() => { setEditing(null); setCreatingFor(null) }} />
    </div>
  )
}

function BeoCard({ order, onEdit }: { order: BeoOrder; onEdit: () => void }) {
  const invalidate = useBanquetInvalidator()
  const latestTicket = order.posTickets?.[0]

  const sendToPos = useMutation({
    mutationFn: async () => {
      if (order.items.length === 0) throw new Error('Add service lines to the sheet first')
      return apiFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'banquet_to_pos',
          eventId: order.eventId,
          eventName: order.eventName,
          items: order.items.map((i) => ({
            name: (i.description ? `${i.service}: ${i.description}` : i.service).slice(0, 80),
            price: i.unitPrice,
            quantity: i.quantity,
            taxRate: 0.13,
          })),
        }),
      })
    },
    onSuccess: () => {
      toast.success('Banquet ticket raised in POS — the kitchen display and orders track it', { duration: 5000 })
      invalidate()
    },
    onError: (e: Error) => toast.error(e.message || 'Could not send the sheet to POS'),
  })

  const setStatus = useMutation({
    mutationFn: async (status: string) => {
      return apiFetch('/api/banquet-orders', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: order.eventId, status }),
      })
    },
    onSuccess: (_d, status) => {
      toast.success(status === 'confirmed'
        ? 'BEO confirmed — contract value posted to Accounting (4050 Events & Banquets)'
        : `BEO ${status === 'in_progress' ? 'started' : status}`)
      invalidate()
    },
    onError: (e: Error) => toast.error(e.message || 'Could not update the BEO'),
  })

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3">
            <ClipboardList className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <CardTitle className="truncate text-sm">{order.eventName}</CardTitle>
              <p className="truncate text-xs text-muted-foreground">
                {order.venue ? `${order.venue} · ` : ''}{fmtDate(order.startDate)}
                {order.expectedPax ? ` · ${order.expectedPax} pax` : ''}
                {order.organizerName ? ` · ${order.organizerName}` : ''}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={order.status} onValueChange={(v) => setStatus.mutate(v)}>
              <SelectTrigger
                className="h-7 w-[124px] rounded-lg text-[11px] font-semibold"
                aria-label={`BEO status — ${order.eventName}`}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="draft" className="text-xs">Draft</SelectItem>
                <SelectItem value="confirmed" className="text-xs">Confirmed</SelectItem>
                <SelectItem value="in_progress" className="text-xs">In Progress</SelectItem>
              </SelectContent>
            </Select>
            <Badge variant="outline" className="font-medium">{formatNPR(order.totalAmount)}</Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {order.items.length > 0 ? (
          <ScrollArea className="max-h-[260px]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                <TableRow>
                  <TableHead>Service</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead className="text-center">Qty</TableHead>
                  <TableHead className="text-right">Unit Price</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {order.items.map((item, idx) => (
                  <TableRow key={item.id ?? idx}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {serviceIcons[item.service] ?? <ClipboardList className="size-4" />}
                        <span className="text-xs font-medium">{item.service}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">{item.description || '—'}</TableCell>
                    <TableCell className="text-center text-xs">{item.quantity}</TableCell>
                    <TableCell className="text-right text-xs">{formatNPR(item.unitPrice)}</TableCell>
                    <TableCell className="text-right text-xs font-medium">{formatNPR(item.total)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        ) : (
          <p className="rounded-lg border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
            No service lines yet — edit the sheet to add catering, AV and decoration lines.
          </p>
        )}

        <Separator className="my-2.5" />

        {/* POS link strip + actions */}
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold',
              latestTicket
                ? 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300'
                : 'bg-muted text-muted-foreground',
            )}
            title="The banquet POS ticket raised from this sheet"
          >
            <Utensils className="size-3" />
            {latestTicket
              ? `POS ${latestTicket.billNo ?? 'open'} · ${latestTicket.status} · ${formatNPR(latestTicket.totalAmount)}`
              : 'Not in POS yet'}
          </span>
          <span className="ml-auto" />
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 rounded-lg text-[12px] font-semibold"
            onClick={onEdit}
          >
            <Pencil className="size-3.5" /> Edit sheet
          </Button>
          <Button
            size="sm"
            className="h-8 gap-1.5 rounded-lg bg-orange-600 text-[12px] font-bold text-white hover:bg-orange-700"
            disabled={sendToPos.isPending || order.items.length === 0}
            onClick={() => sendToPos.mutate()}
            title="Raise / refresh the banquet ticket in POS — the kitchen display, orders and settlement track it"
          >
            {sendToPos.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
            Send to POS
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── BEO editor dialog ────────────────────────────────────────────────

interface BeoRowDraft {
  service: string
  description: string
  quantity: string
  unitPrice: string
}

function blankBeoRow(): BeoRowDraft {
  return { service: 'Catering', description: '', quantity: '1', unitPrice: '' }
}

function BeoEditorDialog({
  open, order, event, onClose,
}: {
  open: boolean
  order: BeoOrder | null
  event: EventItem | null
  onClose: () => void
}) {
  const invalidate = useBanquetInvalidator()
  const [rows, setRows] = React.useState<BeoRowDraft[]>([blankBeoRow()])
  const [status, setStatus] = React.useState('draft')
  const [orderDate, setOrderDate] = React.useState('')

  React.useEffect(() => {
    if (open) {
      if (order) {
        setRows(order.items.length > 0
          ? order.items.map((i) => ({
              service: i.service,
              description: i.description ?? '',
              quantity: String(i.quantity ?? 1),
              unitPrice: String(i.unitPrice ?? 0),
            }))
          : [blankBeoRow()])
        setStatus(order.status === 'cancelled' ? 'draft' : order.status)
        setOrderDate(order.orderDate)
      } else if (event) {
        setRows([blankBeoRow()])
        setStatus('draft')
        setOrderDate(toDateInput(event.startDate))
      }
    }
  }, [open, order, event])

  const targetName = order?.eventName ?? event?.name ?? ''
  const total = rows.reduce((s, r) => s + (Number(r.quantity) || 0) * (Number(r.unitPrice) || 0), 0)

  const setRow = (idx: number, patch: Partial<BeoRowDraft>) =>
    setRows((rs) => rs.map((r, i) => (i === idx ? { ...r, ...patch } : r)))

  const save = useMutation({
    mutationFn: async () => {
      const items = rows
        .filter((r) => r.service.trim() && Number(r.quantity) > 0)
        .map((r, idx) => ({
          id: `beo-${Date.now()}-${idx}`,
          service: r.service.trim(),
          description: r.description.trim(),
          quantity: Math.max(1, Math.floor(Number(r.quantity) || 1)),
          unitPrice: Math.max(0, round2(Number(r.unitPrice) || 0)),
          total: round2((Number(r.quantity) || 0) * (Number(r.unitPrice) || 0)),
        }))
      if (items.length === 0) throw new Error('Add at least one service line with a quantity')
      return apiFetch('/api/banquet-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: order?.eventId ?? event?.id,
          eventName: targetName,
          items,
          status,
          orderDate: orderDate || new Date().toISOString().slice(0, 10),
        }),
      })
    },
    onSuccess: () => {
      toast.success(status === 'confirmed'
        ? `BEO saved & confirmed — ${formatNPR(round2(total))} posted to Accounting`
        : `BEO saved — ${targetName}`)
      invalidate()
      onClose()
    },
    onError: (e: Error) => toast.error(e.message || 'Could not save the BEO'),
  })

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>BEO — {targetName}</DialogTitle>
          <DialogDescription>
            Banquet Event Order sheet: the service lines the kitchen, AV and decoration teams deliver. Send it to POS to raise the banquet ticket.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          {rows.map((r, idx) => (
            <div key={idx} className="grid grid-cols-12 items-center gap-1.5">
              <div className="col-span-12 sm:col-span-3">
                <Select value={SERVICE_OPTIONS.includes(r.service) ? r.service : 'Other'} onValueChange={(v) => setRow(idx, { service: v === 'Other' ? (SERVICE_OPTIONS.includes(r.service) ? '' : r.service || 'Other') : v })}>
                  <SelectTrigger className="h-8 rounded-lg text-xs" aria-label={`Line ${idx + 1} service`}>
                    <SelectValue placeholder="Service" />
                  </SelectTrigger>
                  <SelectContent>
                    {SERVICE_OPTIONS.map((s) => (
                      <SelectItem key={s} value={s} className="text-xs">{s}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!SERVICE_OPTIONS.includes(r.service) && r.service && (
                  <Input
                    value={r.service}
                    onChange={(e) => setRow(idx, { service: e.target.value })}
                    placeholder="Custom service"
                    className="mt-1 h-7 rounded-lg text-xs"
                    aria-label={`Line ${idx + 1} custom service name`}
                  />
                )}
              </div>
              <div className="col-span-12 sm:col-span-4">
                <Input
                  value={r.description}
                  onChange={(e) => setRow(idx, { description: e.target.value })}
                  placeholder="Description (menu, setup…)"
                  className="h-8 rounded-lg text-xs"
                  aria-label={`Line ${idx + 1} description`}
                />
              </div>
              <div className="col-span-4 sm:col-span-2">
                <Input
                  type="number"
                  min={1}
                  value={r.quantity}
                  onChange={(e) => setRow(idx, { quantity: e.target.value })}
                  className="h-8 rounded-lg text-xs"
                  aria-label={`Line ${idx + 1} quantity`}
                />
              </div>
              <div className="col-span-6 sm:col-span-2">
                <Input
                  type="number"
                  min={0}
                  value={r.unitPrice}
                  onChange={(e) => setRow(idx, { unitPrice: e.target.value })}
                  placeholder="Unit Rs"
                  className="h-8 rounded-lg text-xs"
                  aria-label={`Line ${idx + 1} unit price`}
                />
              </div>
              <div className="col-span-2 flex items-center justify-end gap-1 sm:col-span-1">
                <span className="hidden text-[11px] font-semibold tabular-nums text-muted-foreground sm:block">
                  {formatNPR(round2((Number(r.quantity) || 0) * (Number(r.unitPrice) || 0)))}
                </span>
                <button
                  type="button"
                  aria-label={`Remove line ${idx + 1}`}
                  className="flex size-7 shrink-0 items-center justify-center rounded-md text-rose-500 transition-colors hover:bg-rose-50 dark:hover:bg-rose-950"
                  onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((_, i) => i !== idx) : rs))}
                  disabled={rows.length === 1}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            </div>
          ))}

          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 rounded-lg text-[12px] font-semibold"
            onClick={() => setRows((rs) => [...rs, blankBeoRow()])}
          >
            <Plus className="size-3.5" /> Add line
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="beo-status" className="text-[11px] text-muted-foreground">Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger id="beo-status" className="h-8 w-[120px] rounded-lg text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="draft" className="text-xs">Draft</SelectItem>
                <SelectItem value="confirmed" className="text-xs">Confirmed</SelectItem>
                <SelectItem value="in_progress" className="text-xs">In Progress</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-1.5">
            <Label htmlFor="beo-date" className="text-[11px] text-muted-foreground">Date</Label>
            <Input
              id="beo-date"
              type="date"
              value={orderDate}
              onChange={(e) => setOrderDate(e.target.value)}
              className="h-8 w-[150px] rounded-lg text-xs"
            />
          </div>
          <span className="ml-auto text-[13px] font-bold tabular-nums">
            Total: <span className="text-orange-600">{formatNPR(round2(total))}</span>
          </span>
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button
            size="sm"
            className="gap-1.5 bg-orange-600 font-bold text-white hover:bg-orange-700"
            disabled={save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
            Save BEO
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ══════════════════════════════════════════════════════════════════════
// CALENDAR TAB
// ══════════════════════════════════════════════════════════════════════

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function CalendarTab() {
  const { data, isLoading, isError, error, refetch } = useEventData()
  const [month, setMonth] = React.useState(() => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })
  const [detail, setDetail] = React.useState<EventItem | null>(null)
  const [editing, setEditing] = React.useState<EventItem | null>(null)
  const [depositFor, setDepositFor] = React.useState<EventItem | null>(null)

  const events = data?.events ?? []

  // events per calendar day (yyyy-mm-dd), spanning each event's date range
  const byDay = React.useMemo(() => {
    const map = new Map<string, EventItem[]>()
    for (const e of events) {
      if (e.status === 'cancelled') continue
      const start = new Date(e.startDate)
      const end = new Date(e.endDate ?? e.startDate)
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue
      // cap the span so a bad date range can't blow up the grid
      const cursor = new Date(Math.min(start.getTime(), end.getTime()))
      const stop = new Date(Math.max(start.getTime(), end.getTime()))
      let guard = 0
      while (cursor <= stop && guard < 62) {
        const key = cursor.toISOString().slice(0, 10)
        const list = map.get(key) ?? []
        list.push(e)
        map.set(key, list)
        cursor.setDate(cursor.getDate() + 1)
        guard++
      }
    }
    return map
  }, [events])

  // 6-week grid starting Sunday
  const cells = React.useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1)
    const offset = first.getDay()
    const start = new Date(first)
    start.setDate(first.getDate() - offset)
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start)
      d.setDate(start.getDate() + i)
      return d
    })
  }, [month])

  const todayKey = new Date().toISOString().slice(0, 10)

  const step = (delta: number) => {
    const next = new Date(month)
    next.setMonth(month.getMonth() + delta)
    setMonth(next)
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex items-center gap-2">
        <Button variant="outline" size="icon" className="size-8 rounded-lg" onClick={() => step(-1)} aria-label="Previous month">
          <ChevronLeft className="size-4" />
        </Button>
        <p className="min-w-[150px] text-center text-[13px] font-bold capitalize">
          {month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}
        </p>
        <Button variant="outline" size="icon" className="size-8 rounded-lg" onClick={() => step(1)} aria-label="Next month">
          <ChevronRight className="size-4" />
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-8 rounded-lg text-[12px] font-semibold"
          onClick={() => setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}
        >
          Today
        </Button>
        <Badge variant="outline" className="ml-auto text-[11px]">
          {events.filter((e) => e.status !== 'cancelled').length} booked
        </Badge>
      </div>

      <Card className="min-h-0 flex-1 overflow-hidden py-0">
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-6">
              <LoadingState variant="cards" count={4} label="Loading calendar…" />
            </div>
          ) : isError ? (
            <div className="p-6">
              <ErrorState message={(error as Error)?.message} onRetry={() => void refetch()} retryLabel="Reload calendar" />
            </div>
          ) : (
            <div className="grid h-full grid-cols-7 overflow-y-auto">
              {WEEKDAYS.map((w) => (
                <div key={w} className="sticky top-0 z-10 border-b border-border bg-muted/50 px-1 py-1.5 text-center text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  <span className="hidden sm:inline">{w}</span>
                  <span className="sm:hidden">{w.slice(0, 1)}</span>
                </div>
              ))}
              {cells.map((d) => {
                const key = d.toISOString().slice(0, 10)
                const dayEvents = byDay.get(key) ?? []
                const inMonth = d.getMonth() === month.getMonth()
                const isToday = key === todayKey
                return (
                  <div
                    key={key}
                    className={cn(
                      'min-h-[76px] border-b border-r border-border p-1 last:border-r-0',
                      !inMonth && 'bg-muted/20',
                      inMonth && 'bg-card',
                    )}
                  >
                    <p className={cn(
                      'mb-0.5 inline-flex size-5 items-center justify-center rounded-full text-[10px] font-bold',
                      isToday ? 'bg-orange-600 text-white' : inMonth ? 'text-foreground' : 'text-muted-foreground/50',
                    )}>
                      {d.getDate()}
                    </p>
                    <div className="space-y-0.5">
                      {dayEvents.slice(0, 2).map((e) => (
                        <button
                          key={`${key}-${e.id}`}
                          type="button"
                          onClick={() => setDetail(e)}
                          title={`${e.name} — ${fmtDate(e.startDate)} · ${e.expectedPax} pax`}
                          className={cn(
                            'block w-full truncate rounded px-1 py-px text-left text-[9.5px] font-bold uppercase tracking-wide transition-colors hover:brightness-95',
                            e.status === 'completed'
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                              : e.status === 'in_progress'
                                ? 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300'
                                : e.status === 'tentative'
                                  ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                                  : 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300',
                          )}
                        >
                          {e.name}
                        </button>
                      ))}
                      {dayEvents.length > 2 && (
                        <p className="px-1 text-[9px] font-semibold text-muted-foreground">+{dayEvents.length - 2} more</p>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <EventDetailDialog
        event={detail}
        onClose={() => setDetail(null)}
        onEdit={(e) => { setDetail(null); setEditing(e) }}
        onDeposit={(e) => { setDetail(null); setDepositFor(e) }}
      />
      <EventFormDialog
        open={editing != null}
        onOpenChange={(v) => { if (!v) setEditing(null) }}
        initial={editing}
      />
      <DepositDialog event={depositFor} onClose={() => setDepositFor(null)} />
    </div>
  )
}
