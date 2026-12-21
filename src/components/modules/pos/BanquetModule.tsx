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
 *                 deposit receipts and per-event revenue breakdown. The New
 *                 Event form enforces the mandatory operational fields
 *                 (name, CRM organizer, verified phone, venue, start & end
 *                 date+time) and records WHO took the booking (handler with
 *                 phone). Each row carries a three-dots menu with every
 *                 related function (edit, deposit, workflow, BEO, POS,
 *                 duplicate, delete) + Today / This week / Upcoming quick
 *                 filters and a "happening today" operations strip.
 *   BEO / ORDERS  Banquet Event Order sheets per event — service line items
 *                 (catering, AV, decoration…), draft → confirmed flow,
 *                 "Send to POS" (raises the banquet kitchen ticket) and a
 *                 printable BEO sheet for the banquet hall.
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
 *   · Guest CRM   the organizer is picked from (or auto-added to) the CRM
 *                 guest database — Event.organizerGuestId links them.
 */

import * as React from 'react'
import { toast } from 'sonner'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  PartyPopper, CalendarDays, Users, MapPin, Search, X, Plus, Trash2, Pencil,
  DollarSign, ClipboardList, ChefHat, Monitor, Printer, Flower2, Utensils,
  UtensilsCrossed, ChevronLeft, ChevronRight, Send, Loader2, CheckCircle2, XCircle, PlayCircle,
  Building2, Wallet, ChefHat as KitchenIcon, ClipboardCheck, CalendarClock,
  MoreHorizontal, Eye, Copy, UserCheck, Phone, Mail, UserPlus, CalendarRange,
  Clock, ShieldCheck, MoveRight, BarChart3,
} from 'lucide-react'
import { cn, formatNPR } from '@/lib/utils'
import { apiFetch } from '@/lib/api'
import { normalizePhone, isValidPhone, isValidEmail, formatPhone } from '@/lib/validation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area'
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
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { StatusBadge } from '@/components/shared/status-badge'
import { EmptyState, ErrorState, LoadingState, NoResultsState } from '@/components/shared/states'
import { GuestProfileFormDialog } from '@/components/shared/guest-profile-form'
import { usePropertyStore } from '@/lib/store'
import { timeAgo } from './pos-types'
import { BanquetReportsView } from './BanquetReportsView'

// ─── types ────────────────────────────────────────────────────────────

interface EventItem {
  id: string
  name: string
  organizerName: string
  organizerPhone?: string | null
  organizerEmail?: string | null
  organizerGuestId?: string | null
  takenByName?: string | null
  takenByPhone?: string | null
  eventType: string
  venue?: string | null
  startDate: string
  endDate: string
  expectedPax: number
  actualPax?: number | null
  status: string
  totalRevenue: number
  depositAmount: number
  depositPaid: number
  notes?: string | null
  // drag-n-drop audit trail (user request: calendar moves are recorded)
  lastMoveReason?: string | null
  lastMovedAt?: string | null
  lastMovedBy?: string | null
  // POS origin link (user request): when a restaurant table booking
  // EXPANDED its pax into this banquet, /api/events enriches the row with
  // the originating PosReservation (PosReservationBanquet relation)
  linkedPosBooking?: {
    reservationId: string
    tableNumber: number | null
    guestName: string
    partySize: number
    status: string
    outletId: string
  } | null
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
  organizerPhone?: string | null
  takenByName?: string | null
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
  /** POS tickets transferred to Banquet WITHOUT an event link — they belong
   *  to no event's BEO and surface under "Transferred Tickets" with a
   *  Link-to-event action (link_banquet_ticket). */
  unlinkedTickets?: UnlinkedTicket[]
}

/** An unlinked banquet ticket — a dine-in ticket moved to Banquet from the
 *  POS terminal's Table Transfer without picking an event. */
interface UnlinkedTicket {
  id: string
  billNo: string | null
  guestName: string | null
  guestPhone?: string | null
  status: string
  paymentStatus: string
  totalAmount: number
  taxAmount?: number
  kotSeq?: number
  createdAt: string
  outletName?: string | null
  items: { name: string; quantity: number; unitPrice: number }[]
}

/** A CRM guest profile as returned by /api/guests */
interface CrmGuest {
  id: string
  firstName: string
  lastName: string
  email?: string | null
  phone?: string | null
  vipLevel?: string | null
  // Guest/Company Profile fields (user request — shown in the dropdown)
  title?: string | null
  category?: string | null
  companyName?: string | null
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

/** Standard function venues offered as datalist suggestions (plus every
 *  venue already used by a booked event — operational quick-pick). */
const VENUE_SUGGESTIONS = [
  'Grand Ballroom',
  'Conference Hall',
  'Garden Lawn',
  'Rooftop Terrace',
  'Poolside Deck',
  'Multi-purpose Hall',
  'Meeting Room 1',
  'Meeting Room 2',
  'Executive Boardroom',
]

// ─── helpers ──────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** ISO / Date → value for <input type="datetime-local"> (local time). */
function toDateTimeInput(d: string | Date | undefined | null): string {
  if (!d) return ''
  const dt = typeof d === 'string' ? new Date(d) : d
  if (Number.isNaN(dt.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`
}

/** Local-time YYYY-MM-DD key (timezone-safe for calendars & filters). */
function localDateKey(d: Date | string): string {
  const dt = typeof d === 'string' ? new Date(d) : d
  if (Number.isNaN(dt.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`
}

function fmtDate(d: string | Date | undefined | null): string {
  if (!d) return '—'
  const dt = typeof d === 'string' ? new Date(d) : d
  if (Number.isNaN(dt.getTime())) return '—'
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

function fmtTime(d: string | Date | undefined | null): string {
  if (!d) return ''
  const dt = typeof d === 'string' ? new Date(d) : d
  if (Number.isNaN(dt.getTime())) return ''
  return dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })
}

function fmtDateTime(d: string | Date | undefined | null): string {
  if (!d) return '—'
  return `${fmtDate(d)} · ${fmtTime(d)}`
}

/** Tiny debounce hook for the CRM search-as-you-type. */
function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = React.useState(value)
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(t)
  }, [value, delay])
  return debounced
}

// ─── main module ──────────────────────────────────────────────────────

export function BanquetModule() {
  const [tab, setTab] = React.useState<'events' | 'beo' | 'calendar' | 'reports'>('events')
  // Cross-tab hand-off: "New BEO sheet" from an event row's three-dots menu
  // switches to the BEO tab and opens the editor pre-filled for that event.
  const [beoCreateFor, setBeoCreateFor] = React.useState<EventItem | null>(null)

  const openBeoFor = React.useCallback((e: EventItem) => {
    setBeoCreateFor(e)
    setTab('beo')
  }, [])

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <h1 className="sr-only">Events &amp; Banquet</h1>

      {/* the module's own tabs (user request: shown at the top of the page;
          the redundant page-title band + module link strip + KPI cards were
          removed per user request — the tabs alone identify the page) */}
      <Tabs value={tab} onValueChange={(v) => setTab(v as 'events' | 'beo' | 'calendar' | 'reports')} className="flex min-h-0 flex-1 flex-col gap-0">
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
          <TabsTrigger value="reports" className="flex-none gap-1.5 rounded-lg px-3 text-[13px] font-semibold">
            <BarChart3 className="size-4" /> Reports
          </TabsTrigger>
        </TabsList>

        <TabsContent value="events" className="mt-0 min-h-0 flex-1">
          <EventsTab onCreateBeo={openBeoFor} />
        </TabsContent>
        <TabsContent value="beo" className="mt-0 min-h-0 flex-1">
          <BeoTab
            autoCreateFor={beoCreateFor}
            onAutoCreateConsumed={() => setBeoCreateFor(null)}
          />
        </TabsContent>
        <TabsContent value="calendar" className="mt-0 min-h-0 flex-1">
          <CalendarTab />
        </TabsContent>
        <TabsContent value="reports" className="mt-0 min-h-0 flex-1">
          <BanquetReportsView />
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
    void qc.invalidateQueries({ queryKey: ['crm-guests'] })
  }, [qc, pid])
}

/** "Send to POS" — raises / tops up the banquet kitchen ticket for a BEO.
 *  Shared by the BEO card and the event row's three-dots menu. */
function useSendBeoToPos() {
  const invalidate = useBanquetInvalidator()
  return useMutation({
    mutationFn: async (o: { eventId: string; eventName: string; items: BeoItem[] }) => {
      if (o.items.length === 0) throw new Error('Add service lines to the sheet first')
      return apiFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'banquet_to_pos',
          eventId: o.eventId,
          eventName: o.eventName,
          items: o.items.map((i) => ({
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
}

// ══════════════════════════════════════════════════════════════════════
// EVENTS TAB
// ══════════════════════════════════════════════════════════════════════

type QuickFilter = 'all' | 'today' | 'week' | 'upcoming'

const QUICK_FILTERS: { id: QuickFilter; label: string; icon: React.ElementType }[] = [
  { id: 'all', label: 'All', icon: CalendarRange },
  { id: 'today', label: 'Today', icon: CalendarClock },
  { id: 'week', label: 'This Week', icon: CalendarDays },
  { id: 'upcoming', label: 'Upcoming', icon: Clock },
]

function EventsTab({ onCreateBeo }: { onCreateBeo: (e: EventItem) => void }) {
  const { data, isLoading, isError, error, refetch } = useEventData()
  const [searchQuery, setSearchQuery] = React.useState('')
  const [filterStatus, setFilterStatus] = React.useState('')
  const [filterType, setFilterType] = React.useState('')
  const [quickFilter, setQuickFilter] = React.useState<QuickFilter>('all')
  const [formOpen, setFormOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<EventItem | null>(null)
  const [duplicating, setDuplicating] = React.useState<EventItem | null>(null)
  const [detail, setDetail] = React.useState<EventItem | null>(null)
  const [depositFor, setDepositFor] = React.useState<EventItem | null>(null)

  const events = data?.events ?? []

  const todayKey = localDateKey(new Date())
  const weekStart = new Date()
  weekStart.setHours(0, 0, 0, 0)
  weekStart.setDate(weekStart.getDate() - weekStart.getDay()) // Sunday
  const weekEnd = new Date(weekStart)
  weekEnd.setDate(weekStart.getDate() + 7)

  /** events whose [start, end] span includes today (operations glance) */
  const todaysEvents = events.filter((e) => {
    if (e.status === 'cancelled') return false
    const s = localDateKey(e.startDate)
    const en = localDateKey(e.endDate ?? e.startDate)
    return s <= todayKey && todayKey <= en
  })

  /** the next event starting after today (when nothing runs today) */
  const nextUp = events
    .filter((e) => e.status !== 'cancelled' && e.status !== 'completed' && localDateKey(e.startDate) > todayKey)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))[0]

  const filtered = events.filter((e) => {
    if (filterStatus && e.status !== filterStatus) return false
    if (filterType && e.eventType !== filterType) return false
    if (quickFilter !== 'all') {
      const start = new Date(e.startDate)
      const end = new Date(e.endDate ?? e.startDate)
      if (quickFilter === 'today') {
        const s = localDateKey(e.startDate)
        const en = localDateKey(e.endDate ?? e.startDate)
        if (!(s <= todayKey && todayKey <= en)) return false
      } else if (quickFilter === 'week') {
        if (!(end >= weekStart && start < weekEnd)) return false
      } else if (quickFilter === 'upcoming') {
        if (!(start >= new Date(`${todayKey}T00:00`) && e.status !== 'cancelled' && e.status !== 'completed')) return false
      }
    }
    if (searchQuery) {
      const q = searchQuery.toLowerCase()
      return (
        e.name.toLowerCase().includes(q)
        || e.organizerName.toLowerCase().includes(q)
        || (e.venue ?? '').toLowerCase().includes(q)
        || (e.takenByName ?? '').toLowerCase().includes(q)
        || (e.organizerPhone ?? '').includes(q)
      )
    }
    return true
  })

  const activeQuick = QUICK_FILTERS.find((f) => f.id === quickFilter)!

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* today / next-up operations strip (user request: operational
          working — what's happening NOW, one glance) */}
      {(todaysEvents.length > 0 || nextUp) && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50/70 px-2.5 py-2 dark:border-orange-900 dark:bg-orange-950/40">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-orange-700 dark:text-orange-300">
            <CalendarClock className="size-3.5" />
            {todaysEvents.length > 0 ? `Happening today (${todaysEvents.length})` : 'Next up'}
          </span>
          {(todaysEvents.length > 0 ? todaysEvents : [nextUp!]).slice(0, 4).map((e) => (
            <button
              key={e.id}
              type="button"
              onClick={() => setDetail(e)}
              title={`${e.name} — ${fmtDateTime(e.startDate)} · ${e.venue ?? 'venue TBD'}${e.takenByName ? ` · handled by ${e.takenByName}` : ''}`}
              className="inline-flex max-w-[260px] items-center gap-1.5 rounded-full border border-orange-300 bg-background px-2 py-0.5 text-[11px] font-semibold text-foreground transition-colors hover:bg-orange-100 dark:border-orange-800 dark:hover:bg-orange-900/50"
            >
              <Clock className="size-3 shrink-0 text-orange-600" />
              <span className="truncate">{e.name}</span>
              <span className="shrink-0 text-[10px] font-bold text-orange-600 dark:text-orange-300">{fmtTime(e.startDate)}</span>
              <span className="hidden shrink-0 text-muted-foreground sm:inline">· {e.venue ?? 'TBD'}</span>
            </button>
          ))}
        </div>
      )}

      {/* filters + New Event */}
      <div className="flex flex-wrap items-center gap-2">
        {/* quick date filters (operational working) */}
        <div role="group" aria-label="Quick date filter" className="flex items-center gap-0.5 rounded-lg bg-muted/60 p-0.5">
          {QUICK_FILTERS.map((f) => {
            const Icon = f.icon
            const active = quickFilter === f.id
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setQuickFilter(f.id)}
                aria-pressed={active}
                title={`Show ${f.label.toLowerCase()} events`}
                className={cn(
                  'inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-bold transition-colors',
                  active ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Icon className="size-3.5" />
                <span className="hidden md:inline">{f.label}</span>
              </button>
            )
          })}
        </div>

        <div className="relative min-w-[170px] max-w-sm flex-1">
          <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search events, organizer, venue, handler…"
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
          <SelectTrigger className="h-8 w-[126px] rounded-lg text-xs" aria-label="Filter by status">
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
          <SelectTrigger className="h-8 w-[118px] rounded-lg text-xs" aria-label="Filter by type">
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

      {/* events sheet — Excel-style grid (user request): every cell is a
          bordered block with a consistent size, compact 11px text, and the
          two-line cells wrap naturally (organizer ▸ name + phone, schedule ▸
          start + end, handler ▸ name + phone). Wide on purpose — scrolls
          horizontally like a spreadsheet instead of hiding columns. */}
      <Card className="min-h-0 flex-1 overflow-hidden py-0">
        <CardContent className="p-0">
          <ScrollArea className="h-full max-h-[560px]">
            {/* mobile: overflow-x-auto kept as the outermost matrix wrapper; the horizontal ScrollBar below is what un-traps horizontal scroll (stock Radix viewport is overflow-x hidden) */}
            <div className="overflow-x-auto">
            <div className="min-w-[720px] sm:min-w-[1080px]">
              <Table className="table-fixed w-full border-collapse text-[11px] [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-border [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10">
                <TableHeader className="bg-muted/95 backdrop-blur supports-[backdrop-filter]:bg-muted/85">
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="w-[170px] bg-inherit px-2 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Event</TableHead>
                    <TableHead className="w-[86px] bg-inherit px-2 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Type</TableHead>
                    <TableHead className="w-[150px] bg-inherit px-2 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Organizer</TableHead>
                    <TableHead className="w-[120px] bg-inherit px-2 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Venue</TableHead>
                    <TableHead className="w-[150px] bg-inherit px-2 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Starts ▸ Ends</TableHead>
                    <TableHead className="w-[52px] bg-inherit px-2 py-1.5 text-center text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Pax</TableHead>
                    <TableHead className="w-[140px] bg-inherit px-2 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Taken By</TableHead>
                    <TableHead className="w-[92px] bg-inherit px-2 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Status</TableHead>
                    <TableHead className="w-[92px] bg-inherit px-2 py-1.5 text-right text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Revenue</TableHead>
                    <TableHead className="w-[92px] bg-inherit px-2 py-1.5 text-right text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Deposit</TableHead>
                    <TableHead className="w-[38px] bg-inherit px-1 py-1.5" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    <TableRow>
                      <TableCell colSpan={11} className="py-4">
                        <LoadingState variant="table" rows={5} columns={11} label="Loading events…" />
                      </TableCell>
                    </TableRow>
                  ) : isError ? (
                    <TableRow>
                      <TableCell colSpan={11} className="p-0">
                        <ErrorState message={(error as Error)?.message} onRetry={() => void refetch()} retryLabel="Reload events" />
                      </TableCell>
                    </TableRow>
                  ) : filtered.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={11} className="p-0">
                        {searchQuery || filterStatus || filterType || quickFilter !== 'all' ? (
                          <NoResultsState
                            query={searchQuery || activeQuick.label}
                            searchLabel="events"
                            filterNote={[
                              quickFilter !== 'all' ? `When: ${activeQuick.label}` : null,
                              filterStatus ? `Status: ${filterStatus.replace('_', ' ')}` : null,
                              filterType ? `Type: ${filterType}` : null,
                            ].filter(Boolean).join(' · ') || undefined}
                            onClear={() => { setSearchQuery(''); setFilterStatus(''); setFilterType(''); setQuickFilter('all') }}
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
                        className="cursor-pointer bg-card hover:bg-muted/40"
                        onClick={() => setDetail(event)}
                      >
                        {/* Event — name wraps */}
                        <TableCell className="break-words align-top text-[11px] font-semibold leading-snug">
                          {event.name}
                        </TableCell>
                        <TableCell className="align-top">
                          <Badge variant="outline" className={cn('px-1.5 py-0 text-[9.5px] font-bold uppercase', eventTypeColors[event.eventType] ?? '')}>
                            {event.eventType}
                          </Badge>
                        </TableCell>
                        {/* Organizer — name on top, phone below */}
                        <TableCell className="break-words align-top leading-tight">
                          <p className="text-[11px] font-medium">{event.organizerName || '—'}</p>
                          {event.organizerPhone && (
                            <p className="text-[10px] text-muted-foreground">{formatPhone(event.organizerPhone)}</p>
                          )}
                        </TableCell>
                        {/* Venue — violet origin chip beneath when this
                            banquet expanded from a POS table booking */}
                        <TableCell className="break-words align-top text-[11px] leading-snug">
                          <p>{event.venue ?? '—'}</p>
                          {event.linkedPosBooking && (
                            <span
                              title={`Expanded from POS table booking — ${event.linkedPosBooking.guestName} · ${event.linkedPosBooking.partySize} pax · status ${event.linkedPosBooking.status}`}
                              className="mt-0.5 inline-flex items-center gap-1 rounded-full border border-violet-300 bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-700 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-300"
                            >
                              <UtensilsCrossed className="size-3" />
                              POS · T{event.linkedPosBooking.tableNumber ?? '—'}
                            </span>
                          )}
                        </TableCell>
                        {/* Schedule — start on top, end below */}
                        <TableCell className="align-top leading-tight">
                          <p className="text-[11px] font-medium">{fmtDateTime(event.startDate)}</p>
                          <p className="text-[10px] text-muted-foreground">→ {fmtDateTime(event.endDate)}</p>
                        </TableCell>
                        <TableCell className="text-center align-top text-[11px] tabular-nums">{event.expectedPax}</TableCell>
                        {/* Taken by — name on top, phone below */}
                        <TableCell className="break-words align-top leading-tight">
                          {event.takenByName ? (
                            <>
                              <p className="text-[11px]">{event.takenByName}</p>
                              {event.takenByPhone && <p className="text-[10px] text-muted-foreground">{formatPhone(event.takenByPhone)}</p>}
                            </>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="align-top">
                          <StatusBadge status={event.status} />
                        </TableCell>
                        <TableCell className="text-right align-top text-[11px] font-medium tabular-nums">{formatNPR(event.totalRevenue)}</TableCell>
                        <TableCell className="text-right align-top text-[11px] tabular-nums">
                          <span className={event.depositPaid >= event.depositAmount && event.depositAmount > 0 ? 'text-green-600' : 'text-amber-600'}>
                            {formatNPR(event.depositPaid)}
                          </span>
                        </TableCell>
                        <TableCell className="px-1 align-top" onClick={(e) => e.stopPropagation()}>
                          <EventRowMenu
                            event={event}
                            onOpen={() => setDetail(event)}
                            onEdit={() => { setEditing(event); setFormOpen(true) }}
                            onDuplicate={() => setDuplicating(event)}
                            onDeposit={() => setDepositFor(event)}
                            onCreateBeo={() => onCreateBeo(event)}
                          />
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
            </div>
            <ScrollBar orientation="horizontal" />
          </ScrollArea>
        </CardContent>
      </Card>

      {/* dialogs */}
      <EventFormDialog
        open={formOpen}
        onOpenChange={(v) => { setFormOpen(v); if (!v) setEditing(null) }}
        initial={editing}
      />
      {/* duplicate = create-form pre-filled from an existing event (name
          copied with " (copy)", id / status / deposits reset) */}
      <EventFormDialog
        open={duplicating != null}
        onOpenChange={(v) => { if (!v) setDuplicating(null) }}
        initial={duplicating ? { ...duplicating, name: `${duplicating.name} (copy)` } : null}
        forceCreate={duplicating != null}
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

/**
 * The per-row three-dots menu (user request) — every related function for an
 * event in one place: open, edit, duplicate, record deposit, the status
 * workflow (confirm / start / complete / cancel), build the BEO sheet, send
 * it to the POS kitchen and delete.
 */
function EventRowMenu({
  event, onOpen, onEdit, onDuplicate, onDeposit, onCreateBeo,
}: {
  event: EventItem
  onOpen: () => void
  onEdit: () => void
  onDuplicate: () => void
  onDeposit: () => void
  onCreateBeo: () => void
}) {
  const invalidate = useBanquetInvalidator()
  const sendToPos = useSendBeoToPos()
  const { data: beoData } = useBeoData()
  const beo = beoData?.orders.find((o) => o.eventId === event.id)
  const hasBeoItems = (beo?.items?.length ?? 0) > 0

  const setStatus = useMutation({
    mutationFn: async (status: string) => {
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
    },
    onError: (e: Error) => toast.error(e.message || 'Could not update the status'),
  })

  const remove = useMutation({
    mutationFn: async () => apiFetch(`/api/events/${event.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success(`Event deleted — ${event.name}`)
      invalidate()
    },
    onError: (e: Error) => toast.error(e.message || 'Could not delete the event'),
  })

  const flow = STATUS_FLOW[event.status] ?? []

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 text-muted-foreground hover:text-foreground"
          aria-label={`Actions for ${event.name}`}
          title="Event actions"
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onClick={onOpen}>
          <Eye className="size-4" /> Open details
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onEdit}>
          <Pencil className="size-4" /> Edit event
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onDuplicate}>
          <Copy className="size-4" /> Duplicate booking
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Workflow</DropdownMenuLabel>
        {flow.map((f) => (
          <DropdownMenuItem
            key={f.next}
            disabled={setStatus.isPending}
            className={cn(f.next === 'cancelled' && 'text-rose-600 focus:text-rose-600')}
            onClick={() => setStatus.mutate(f.next!)}
          >
            {f.next === 'cancelled' ? <XCircle className="size-4" /> : f.next === 'in_progress' ? <PlayCircle className="size-4" /> : <CheckCircle2 className="size-4" />}
            {f.label} event
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onClick={onDeposit}>
          <DollarSign className="size-4" /> Record deposit
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Operations</DropdownMenuLabel>
        <DropdownMenuItem onClick={onCreateBeo}>
          <ClipboardList className="size-4" /> {hasBeoItems ? 'Edit BEO sheet' : 'New BEO sheet'}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!hasBeoItems || sendToPos.isPending}
          onClick={() => beo && sendToPos.mutate({ eventId: beo.eventId, eventName: beo.eventName, items: beo.items })}
        >
          {sendToPos.isPending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          Send to POS kitchen
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-rose-600 focus:text-rose-600"
          disabled={remove.isPending}
          onClick={() => { if (window.confirm(`Delete “${event.name}”? This cannot be undone.`)) remove.mutate() }}
        >
          {remove.isPending ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
          Delete event
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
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
  organizerGuestId: string | null
  takenByName: string
  takenByPhone: string
  eventType: string
  venue: string
  startDate: string // datetime-local value
  endDate: string // datetime-local value
  expectedPax: string
  totalRevenue: string
  depositAmount: string
  status: string
  notes: string
}

/** Blank form. `presetDate` (calendar double-click on an empty day)
 *  anchors the default 4-hour function slot to that day. */
function blankEventForm(presetDate?: Date | null): EventFormValues {
  const base = presetDate ?? new Date()
  const start = new Date(base)
  if (presetDate) {
    // sensible default function hours on a picked day
    start.setHours(10, 0, 0, 0)
  } else {
    start.setMinutes(0, 0, 0)
  }
  const end = new Date(start.getTime() + 4 * 60 * 60 * 1000) // default 4h function
  return {
    name: '',
    organizerName: '',
    organizerPhone: '',
    organizerEmail: '',
    organizerGuestId: null,
    takenByName: '',
    takenByPhone: '',
    eventType: 'corporate',
    venue: '',
    startDate: toDateTimeInput(start),
    endDate: toDateTimeInput(end),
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
    organizerGuestId: e.organizerGuestId ?? null,
    takenByName: e.takenByName ?? '',
    takenByPhone: e.takenByPhone ?? '',
    eventType: e.eventType,
    venue: e.venue ?? '',
    startDate: toDateTimeInput(e.startDate) || toDateTimeInput(new Date()),
    endDate: toDateTimeInput(e.endDate) || toDateTimeInput(e.startDate),
    expectedPax: String(e.expectedPax ?? 0),
    totalRevenue: e.totalRevenue ? String(e.totalRevenue) : '',
    depositAmount: e.depositAmount ? String(e.depositAmount) : '',
    status: e.status,
    notes: e.notes && !e.notes.trim().startsWith('{') ? e.notes : '',
  }
}

/**
 * The New Event form (user request):
 *  · mandatory: event name, organizer (CRM picker or "+" add-new), phone
 *    (10 digits, + country code supported), venue, start & end date+time
 *  · email optional but format-verified
 *  · "who taken event" — the handler who booked it, with their phone
 *  · duplicate mode (forceCreate) re-uses the same form for a copy booking
 */
function EventFormDialog({
  open, onOpenChange, initial, forceCreate, presetDate,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  initial: EventItem | null
  forceCreate?: boolean
  /** Pre-fill the date (calendar double-click on an empty day). */
  presetDate?: Date | null
}) {
  const invalidate = useBanquetInvalidator()
  const [values, setValues] = React.useState<EventFormValues>(() => blankEventForm(presetDate))
  const [touched, setTouched] = React.useState<Record<string, boolean>>({})
  const isEdit = initial != null && !forceCreate

  React.useEffect(() => {
    if (open) {
      setValues(initial ? eventToForm(initial) : blankEventForm(presetDate))
      setTouched({})
    }
  }, [open, initial, presetDate])

  const set = <K extends keyof EventFormValues>(k: K, v: EventFormValues[K]) =>
    setValues((s) => ({ ...s, [k]: v }))
  const touch = (k: string) => setTouched((t) => ({ ...t, [k]: true }))

  // ── live validation (user request: verified phone + email) ──
  const phoneValid = values.organizerPhone === '' || isValidPhone(values.organizerPhone)
  const handlerPhoneValid = values.takenByPhone === '' || isValidPhone(values.takenByPhone)
  const emailValid = values.organizerEmail === '' || isValidEmail(values.organizerEmail)
  const datesValid = !!values.startDate && !!values.endDate
    && new Date(values.endDate).getTime() >= new Date(values.startDate).getTime()

  const mandatoryOk =
    values.name.trim() !== ''
    && values.organizerName.trim() !== ''
    && values.organizerPhone.trim() !== ''
    && values.venue.trim() !== ''
    && !!values.startDate
    && !!values.endDate
  const formValid = mandatoryOk && phoneValid && handlerPhoneValid && emailValid && datesValid

  const save = useMutation({
    mutationFn: async () => {
      if (!formValid) throw new Error('Fix the highlighted fields first')
      const payload = {
        name: values.name.trim(),
        organizerName: values.organizerName.trim(),
        organizerPhone: normalizePhone(values.organizerPhone),
        organizerEmail: values.organizerEmail.trim() || null,
        organizerGuestId: values.organizerGuestId,
        takenByName: values.takenByName.trim() || null,
        takenByPhone: values.takenByPhone.trim() ? normalizePhone(values.takenByPhone) : null,
        eventType: values.eventType,
        venue: values.venue.trim(),
        startDate: new Date(values.startDate).toISOString(),
        endDate: new Date(values.endDate).toISOString(),
        expectedPax: Math.max(0, Math.floor(Number(values.expectedPax) || 0)),
        totalRevenue: Math.max(0, Number(values.totalRevenue) || 0),
        depositAmount: Math.max(0, Number(values.depositAmount) || 0),
        status: values.status,
        notes: values.notes.trim() || null,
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

  const mark = (ok: boolean) => cn(
    'h-9 rounded-lg text-[13px]',
    !ok && 'border-rose-400 focus-visible:ring-rose-400 dark:border-rose-700',
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Frame architecture (user request — footer "not solved" on phones):
          the sticky-bar system keeps the buttons reachable but slides the
          form UNDER the bar — fields appear cut in half behind it mid-scroll
          (photographed on the New event dialog). Here the dialog is instead
          a three-region frame: header stays, BODY alone scrolls, footer is
          pinned BELOW the scroll area — it can never overlap a field. */}
      <DialogContent className="flex max-h-[100dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg sm:p-0">
        <DialogHeader className="shrink-0 p-4 pb-0 pr-12 sm:p-6 sm:pb-0 sm:pr-14">
          <DialogTitle>{isEdit ? 'Edit event' : forceCreate ? 'Duplicate event' : 'New event'}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? 'Update the booking details — changes save directly to the event registry.'
              : 'Book a new event or banquet. Fields marked * are required; the organizer is linked to the Guest CRM.'}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pt-4 sm:p-6">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="evt-name" className="text-[11px] text-muted-foreground">Event Name <span className="text-rose-500">*</span></Label>
            <Input
              id="evt-name"
              value={values.name}
              onChange={(e) => set('name', e.target.value)}
              onBlur={() => touch('name')}
              placeholder="Sharma Wedding Reception"
              className={mark(!!values.name.trim() || !touched.name)}
              aria-invalid={touched.name && !values.name.trim() ? true : undefined}
            />
            {touched.name && !values.name.trim() && (
              <p className="text-[11px] font-medium text-rose-600">Event name is required</p>
            )}
          </div>

          {/* organizer — CRM combobox + "+" quick add (user request) */}
          <OrganizerField
            values={values}
            set={set}
            markInvalid={touched.organizerName && !values.organizerName.trim()}
            onBlur={() => touch('organizerName')}
          />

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
            <Label htmlFor="evt-phone" className="text-[11px] text-muted-foreground">Phone <span className="text-rose-500">*</span></Label>
            <div className="relative">
              <Input
                id="evt-phone"
                type="tel"
                inputMode="tel"
                value={values.organizerPhone}
                onChange={(e) => set('organizerPhone', e.target.value)}
                onBlur={() => touch('phone')}
                placeholder="+977 98XXXXXXXX"
                aria-invalid={touched.phone && !phoneValid ? true : undefined}
                className={mark(phoneValid)}
              />
              {values.organizerPhone && phoneValid && (
                <ShieldCheck className="absolute right-2 top-1/2 size-4 -translate-y-1/2 text-emerald-600" aria-label="Valid phone number" />
              )}
            </div>
            {touched.phone && !phoneValid && (
              <p className="text-[11px] font-medium text-rose-600">10 digits, optionally with + country code (e.g. +977 9841234567)</p>
            )}
            {touched.phone && values.organizerPhone.trim() === '' && (
              <p className="text-[11px] font-medium text-rose-600">Phone number is required</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="evt-email" className="text-[11px] text-muted-foreground">Email <span className="text-muted-foreground/70">(optional)</span></Label>
            <div className="relative">
              <Input inputMode="email"
                id="evt-email"
                type="email"
                value={values.organizerEmail}
                onChange={(e) => set('organizerEmail', e.target.value)}
                onBlur={() => touch('email')}
                placeholder="organizer@example.com"
                aria-invalid={touched.email && !emailValid ? true : undefined}
                className={mark(emailValid)}
              />
              {values.organizerEmail && emailValid && (
                <ShieldCheck className="absolute right-2 top-1/2 size-4 -translate-y-1/2 text-emerald-600" aria-label="Valid email" />
              )}
            </div>
            {touched.email && !emailValid && (
              <p className="text-[11px] font-medium text-rose-600">Enter a valid email address</p>
            )}
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="evt-venue" className="text-[11px] text-muted-foreground">Venue <span className="text-rose-500">*</span></Label>
            <Input
              id="evt-venue"
              value={values.venue}
              onChange={(e) => set('venue', e.target.value)}
              onBlur={() => touch('venue')}
              placeholder="Grand Ballroom"
              list="evt-venue-list"
              className={mark(!!values.venue.trim() || !touched.venue)}
              aria-invalid={touched.venue && !values.venue.trim() ? true : undefined}
            />
            <datalist id="evt-venue-list">
              {VENUE_SUGGESTIONS.map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
            {touched.venue && !values.venue.trim() && (
              <p className="text-[11px] font-medium text-rose-600">Venue is required</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="evt-start" className="text-[11px] text-muted-foreground">Start Date &amp; Time <span className="text-rose-500">*</span></Label>
            <Input
              id="evt-start"
              type="datetime-local"
              value={values.startDate}
              onChange={(e) => set('startDate', e.target.value)}
              onBlur={() => touch('start')}
              className={cn('h-9 rounded-lg text-[13px]', touched.start && !values.startDate && 'border-rose-400 dark:border-rose-700')}
              aria-invalid={touched.start && !values.startDate ? true : undefined}
            />
            {touched.start && !values.startDate && (
              <p className="text-[11px] font-medium text-rose-600">Start date &amp; time is required</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="evt-end" className="text-[11px] text-muted-foreground">End Date &amp; Time <span className="text-rose-500">*</span></Label>
            <Input
              id="evt-end"
              type="datetime-local"
              min={values.startDate || undefined}
              value={values.endDate}
              onChange={(e) => set('endDate', e.target.value)}
              onBlur={() => touch('end')}
              className={cn('h-9 rounded-lg text-[13px]', touched.end && !datesValid && 'border-rose-400 dark:border-rose-700')}
              aria-invalid={touched.end && !datesValid ? true : undefined}
            />
            {touched.end && !values.endDate && (
              <p className="text-[11px] font-medium text-rose-600">End date &amp; time is required</p>
            )}
            {touched.end && values.endDate && !datesValid && (
              <p className="text-[11px] font-medium text-rose-600">End cannot be before the start</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="evt-pax" className="text-[11px] text-muted-foreground">Expected Pax</Label>
            <Input inputMode="numeric"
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

          {/* who taken the event — handler with phone (user request) */}
          <div className="space-y-1.5">
            <Label htmlFor="evt-taken-name" className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <UserCheck className="size-3" /> Taken By (who booked it)
            </Label>
            <Input
              id="evt-taken-name"
              value={values.takenByName}
              onChange={(e) => set('takenByName', e.target.value)}
              placeholder="Sales / banquet executive"
              className="h-9 rounded-lg text-[13px]"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="evt-taken-phone" className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <Phone className="size-3" /> Handler Phone
            </Label>
            <div className="relative">
              <Input
                id="evt-taken-phone"
                type="tel"
                inputMode="tel"
                value={values.takenByPhone}
                onChange={(e) => set('takenByPhone', e.target.value)}
                onBlur={() => touch('handlerPhone')}
                placeholder="+977 98XXXXXXXX"
                aria-invalid={touched.handlerPhone && !handlerPhoneValid ? true : undefined}
                className={mark(handlerPhoneValid)}
              />
              {values.takenByPhone && handlerPhoneValid && (
                <ShieldCheck className="absolute right-2 top-1/2 size-4 -translate-y-1/2 text-emerald-600" aria-label="Valid phone number" />
              )}
            </div>
            {touched.handlerPhone && !handlerPhoneValid && (
              <p className="text-[11px] font-medium text-rose-600">10 digits, optionally with + country code</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="evt-revenue" className="text-[11px] text-muted-foreground">Expected Revenue (Rs)</Label>
            <Input inputMode="decimal"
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
            <Input inputMode="decimal"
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
        </div>

        <DialogFooter className="shrink-0 gap-2 border-t border-border bg-background p-4 pb-[calc(0.75rem+max(0px,env(safe-area-inset-bottom)))] sm:p-6 sm:pb-[calc(0.75rem+max(0px,env(safe-area-inset-bottom)))]">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            size="sm"
            className="gap-1.5 bg-orange-600 font-bold text-white hover:bg-orange-700"
            disabled={save.isPending || !mandatoryOk || !phoneValid || !handlerPhoneValid || !emailValid || !datesValid}
            onClick={() => save.mutate()}
          >
            {save.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
            {isEdit ? 'Save changes' : forceCreate ? 'Create copy' : 'Create event'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── organizer field: CRM combobox + quick add ─────────────────────────

/**
 * The organizer picker (user request: "organizer if already data in CRM
 * database or '+' add new"). A searchable combobox over the Guest CRM
 * profiles — picking one fills the name / phone / email and links the event
 * to the guest. Typing a new name keeps it free-text (the API then links or
 * creates the CRM profile on save), and the "+" button opens a quick-add
 * mini form that creates the guest immediately.
 */
function OrganizerField({
  values, set, markInvalid, onBlur,
}: {
  values: EventFormValues
  set: <K extends keyof EventFormValues>(k: K, v: EventFormValues[K]) => void
  markInvalid: boolean
  onBlur: () => void
}) {
  const [open, setOpen] = React.useState(false)
  const [addOpen, setAddOpen] = React.useState(false)
  const debounced = useDebounced(values.organizerName, 300)

  const { data, isFetching } = useQuery({
    queryKey: ['crm-guests', debounced],
    queryFn: () => apiFetch<{ guests: CrmGuest[] }>(`/api/guests?search=${encodeURIComponent(debounced)}`),
    enabled: open && debounced.trim().length > 0,
  })

  const guests = data?.guests ?? []
  const linked = values.organizerGuestId != null

  const pickGuest = (g: CrmGuest) => {
    set('organizerName', `${g.firstName} ${g.lastName}`.trim())
    set('organizerGuestId', g.id)
    if (g.phone) set('organizerPhone', g.phone)
    if (g.email) set('organizerEmail', g.email)
    setOpen(false)
  }

  const onCreated = (g: CrmGuest) => {
    pickGuest(g)
    setAddOpen(false)
  }

  const typedName = values.organizerName.trim()

  return (
    <div className="relative space-y-1.5">
      <div className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
        <span id="evt-organizer-label">Organizer <span className="text-rose-500">*</span></span>
        {linked ? (
          <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 text-[9px] font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
            <UserCheck className="size-2.5" /> CRM linked
          </span>
        ) : null}
      </div>
      <div className="flex gap-1.5">
        <Popover open={open} onOpenChange={(v) => { setOpen(v); if (!v) onBlur() }}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-labelledby="evt-organizer-label"
              className={cn(
                'flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-input bg-transparent px-3 text-left text-[13px] shadow-sm transition-colors hover:bg-muted/50',
                markInvalid && 'border-rose-400 dark:border-rose-700',
              )}
            >
              <span className={cn('truncate', values.organizerName ? 'text-foreground' : 'text-muted-foreground')}>
                {values.organizerName || 'Search Guest/Company Profile…'}
              </span>
              <UserCheck className="size-3.5 shrink-0 text-muted-foreground" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[320px] p-0">
            <Command shouldFilter={false}>
              <CommandInput
                placeholder="Type a name — Guest/Company Profile matches below…"
                value={values.organizerName}
                onValueChange={(v) => { set('organizerName', v); set('organizerGuestId', null) }}
              />
              <CommandList>
                {isFetching ? (
                  <div className="flex items-center justify-center gap-1.5 py-6 text-xs text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" /> Searching profiles…
                  </div>
                ) : (
                  <>
                    {typedName.length === 0 ? (
                      <p className="px-3 py-4 text-center text-xs text-muted-foreground">Type to search the Guest/Company Profiles</p>
                    ) : guests.length === 0 ? (
                      <div className="px-2 py-1.5">
                        <p className="text-xs text-muted-foreground">No profile matches “{typedName}”.</p>
                        <Button
                          size="sm"
                          variant="outline"
                          className="mt-1.5 h-7 w-full gap-1 rounded-lg text-[11px] font-semibold"
                          onClick={() => { setAddOpen(true); setOpen(false) }}
                        >
                          <UserPlus className="size-3" /> Create “{typedName}” as a profile
                        </Button>
                      </div>
                    ) : (
                      <CommandGroup heading="Guest/Company Profiles">
                        {guests.map((g) => (
                          <CommandItem
                            key={g.id}
                            value={g.id}
                            onSelect={() => pickGuest(g)}
                            className="gap-2"
                          >
                            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-bold">
                              {g.firstName[0]}{g.lastName[0]}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-semibold">
                                {g.title ? <span className="text-muted-foreground">{g.title} </span> : null}
                                {g.firstName} {g.lastName}
                              </span>
                              <span className="block truncate text-[10px] text-muted-foreground">
                                {[g.category, g.companyName, formatPhone(g.phone ?? ''), g.email].filter(Boolean).slice(0, 3).join(' · ') || 'No contact'}
                              </span>
                            </span>
                            {g.vipLevel && g.vipLevel !== 'none' && (
                              <Badge variant="outline" className="shrink-0 text-[9px] capitalize">{g.vipLevel}</Badge>
                            )}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    )}
                  </>
                )}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>

        {/* "+" quick add — opens the full Guest/Company Profile popup form
            (user request: same form as CRM, POS customer info, front desk) */}
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-9 shrink-0 rounded-lg"
          aria-label="Create a new Guest/Company Profile for the organizer"
          title="Create a new Guest/Company Profile"
          onClick={() => setAddOpen(true)}
        >
          <UserPlus className="size-4" />
        </Button>
      </div>

      {markInvalid && (
        <p className="text-[11px] font-medium text-rose-600">Organizer is required — pick a profile or create a new one</p>
      )}
      <p className="text-[10px] text-muted-foreground">
        Linked to the CRM Guest/Company Profile database — free-typed names are created on save
      </p>

      <GuestProfileFormDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        presetName={values.organizerName}
        onSaved={(p) => onCreated(p as CrmGuest)}
      />
    </div>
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
      {/* Same frame architecture as the Event form dialog — body scrolls,
          workflow buttons pinned below it (never overlap content). */}
      <DialogContent className="flex max-h-[100dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg sm:p-0">
        <DialogHeader className="shrink-0 p-4 pb-0 pr-12 sm:p-6 sm:pb-0 sm:pr-14">
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {event.name}
            <Badge variant="outline" className={eventTypeColors[event.eventType] ?? ''}>
              <span className="capitalize">{event.eventType}</span>
            </Badge>
            <StatusBadge status={event.status} />
          </DialogTitle>
          <DialogDescription>Event details, deposits and cross-module links</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pt-4 sm:p-6">
        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[13px]">
          <DetailRow icon={<Users className="size-3.5" />} label="Organizer" value={event.organizerName || '—'} />
          <DetailRow icon={<MapPin className="size-3.5" />} label="Venue" value={event.venue ?? 'TBD'} />
          <DetailRow icon={<CalendarDays className="size-3.5" />} label="Start" value={fmtDateTime(event.startDate)} />
          <DetailRow icon={<CalendarDays className="size-3.5" />} label="End" value={fmtDateTime(event.endDate)} />
          <DetailRow icon={<Users className="size-3.5" />} label="Expected Pax" value={String(event.expectedPax)} />
          <DetailRow icon={<DollarSign className="size-3.5" />} label="Revenue" value={formatNPR(event.totalRevenue)} />
          {event.takenByName ? <DetailRow icon={<UserCheck className="size-3.5" />} label="Taken By" value={event.takenByName} /> : null}
          {event.takenByPhone ? <DetailRow icon={<Phone className="size-3.5" />} label="Handler Phone" value={formatPhone(event.takenByPhone)} /> : null}
          {event.organizerPhone ? <DetailRow icon={<Phone className="size-3.5" />} label="Phone" value={formatPhone(event.organizerPhone)} /> : null}
          {event.organizerEmail ? <DetailRow icon={<Mail className="size-3.5" />} label="Email" value={event.organizerEmail} /> : null}
          {event.organizerGuestId ? (
            <DetailRow icon={<UserCheck className="size-3.5 text-emerald-600" />} label="CRM" value="Linked to Guest CRM profile" />
          ) : null}
        </div>

        {/* POS origin (user request): this banquet expanded from a POS
            restaurant table booking — trace back to the table & guest */}
        {event.linkedPosBooking && (
          <div className="mt-2">
            <span
              title={`Expanded from POS table booking — ${event.linkedPosBooking.guestName} · ${event.linkedPosBooking.partySize} pax · status ${event.linkedPosBooking.status}`}
              className="inline-flex items-center gap-1 rounded-full border border-violet-300 bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-700 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-300"
            >
              <UtensilsCrossed className="size-3" />
              From POS booking: T{event.linkedPosBooking.tableNumber ?? '—'} · {event.linkedPosBooking.guestName} · {event.linkedPosBooking.partySize} pax
            </span>
          </div>
        )}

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
            <LinkRow
              icon={<UserCheck className="size-3.5 text-teal-600" />}
              title="Guest CRM"
              body={event.organizerGuestId
                ? `${event.organizerName} is linked to a CRM profile — history and loyalty carry over.`
                : `${event.organizerName} will be linked to the Guest CRM on the next save.`}
            />
          </div>
        </div>
        </div>

        {/* workflow — pinned footer */}
        <div className="flex shrink-0 flex-wrap gap-2 border-t border-border bg-background p-4 pb-[calc(0.75rem+max(0px,env(safe-area-inset-bottom)))] sm:p-6 sm:pb-[calc(0.75rem+max(0px,env(safe-area-inset-bottom)))]">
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
          <Input inputMode="decimal"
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

function BeoTab({
  autoCreateFor, onAutoCreateConsumed,
}: {
  autoCreateFor: EventItem | null
  onAutoCreateConsumed: () => void
}) {
  const { data, isLoading, isError, error, refetch } = useBeoData()
  const [editing, setEditing] = React.useState<BeoOrder | null>(null)
  const [creatingFor, setCreatingFor] = React.useState<EventItem | null>(null)
  const { data: eventsData } = useEventData()

  // Hand-off from the Events tab's "New BEO sheet" row action — opens the
  // editor pre-filled for that event as soon as this tab mounts.
  React.useEffect(() => {
    if (autoCreateFor) {
      setCreatingFor(autoCreateFor)
      onAutoCreateConsumed()
    }
  }, [autoCreateFor, onAutoCreateConsumed])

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

      {/* Transferred Tickets — POS tickets moved to Banquet without an event
          link; each row can be linked to an event so it lands on that
          event's BEO (link_banquet_ticket). */}
      {!!data?.unlinkedTickets?.length && (
        <UnlinkedTicketsCard
          tickets={data.unlinkedTickets}
          events={(eventsData?.events ?? []).filter((e) => e.status !== 'cancelled')}
        />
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

/** "Transferred Tickets" — unlinked banquet tickets raised from the POS
 *  terminal's Table Transfer → Banquet (no event picked). Each row links to
 *  an event via the link_banquet_ticket action, which puts the ticket on
 *  that event's BEO. */
function UnlinkedTicketsCard({
  tickets,
  events,
}: {
  tickets: UnlinkedTicket[]
  events: EventItem[]
}) {
  const invalidate = useBanquetInvalidator()
  const linkTicket = useMutation({
    mutationFn: async ({ orderId, eventId }: { orderId: string; eventId: string }) => {
      return apiFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'link_banquet_ticket', orderId, eventId }),
      })
    },
    onSuccess: () => {
      toast.success('Ticket linked to the event — it now shows on that event\u2019s BEO')
      invalidate()
    },
    onError: (e: Error) => toast.error(e.message || 'Could not link the ticket'),
  })

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex min-w-0 items-center gap-3">
          <PartyPopper className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <CardTitle className="text-sm">
              Transferred Tickets — unlinked banquet tickets
              <Badge variant="outline" className="ml-2 text-[10px]">
                {tickets.length} ticket{tickets.length === 1 ? '' : 's'}
              </Badge>
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Moved from the POS terminal to Banquet without an event — link each ticket to its event
              so it appears on that event&apos;s BEO.
            </p>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {tickets.map((t) => {
          const names = t.items.map((i) => i.name)
          const itemSummary =
            names.length === 0
              ? 'No items'
              : `${names.slice(0, 2).join(', ')}${names.length > 2 ? '…' : ''}`
          return (
            <div
              key={t.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-border p-2.5"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold">
                  {t.guestName || 'Banquet guest'}
                  {t.billNo ? <span className="font-normal text-muted-foreground"> · {t.billNo}</span> : null}
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {itemSummary}
                  {t.outletName ? ` · ${t.outletName}` : ''}
                  {` · ${timeAgo(t.createdAt)} ago`}
                </p>
              </div>
              <Badge variant="outline" className="text-[11px] font-medium">
                {t.status.replace('_', ' ')}
              </Badge>
              <Badge variant="outline" className="text-[11px] font-medium">
                {formatNPR(t.totalAmount)}
              </Badge>
              <Select
                onValueChange={(eventId) => linkTicket.mutate({ orderId: t.id, eventId })}
                disabled={linkTicket.isPending}
              >
                <SelectTrigger
                  className="h-8 w-[190px] rounded-lg text-[11px] font-semibold"
                  aria-label={`Link ticket ${t.billNo ?? ''} to an event`}
                >
                  <SelectValue placeholder="Link to event…" />
                </SelectTrigger>
                <SelectContent>
                  {events.length === 0 ? (
                    <p className="px-2 py-1.5 text-center text-xs text-muted-foreground">
                      No events yet — create one on the Events tab first
                    </p>
                  ) : (
                    events.map((e) => (
                      <SelectItem key={e.id} value={e.id} className="text-xs">
                        {e.name}
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}

function BeoCard({ order, onEdit }: { order: BeoOrder; onEdit: () => void }) {
  const invalidate = useBanquetInvalidator()
  const propertyName = usePropertyStore((s) => s.activeProperty?.name)
  const sendToPos = useSendBeoToPos()
  const latestTicket = order.posTickets?.[0]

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
                {order.takenByName ? ` · taken by ${order.takenByName}` : ''}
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
          <Table scrollClassName="max-h-[260px] overflow-y-auto">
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
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 rounded-lg text-[12px] font-semibold"
            disabled={order.items.length === 0}
            onClick={() => printBeoSheet(order, propertyName ?? 'Hotel')}
            title="Print the Banquet Event Order sheet for the banquet hall / kitchen"
          >
            <Printer className="size-3.5" /> Print BEO
          </Button>
          <Button
            size="sm"
            className="h-8 gap-1.5 rounded-lg bg-orange-600 text-[12px] font-bold text-white hover:bg-orange-700"
            disabled={sendToPos.isPending || order.items.length === 0}
            onClick={() => sendToPos.mutate({ eventId: order.eventId, eventName: order.eventName, items: order.items })}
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

/**
 * Printable Banquet Event Order sheet (user request: more operational
 * features) — opens a clean print document with the function sheet details,
 * service lines, deposit status and signature blocks, then triggers the
 * browser print dialog.
 */
function printBeoSheet(order: BeoOrder, propertyName: string) {
  const w = window.open('', '_blank', 'width=900,height=1100')
  if (!w) {
    toast.error('Pop-up blocked — allow pop-ups to print the BEO sheet')
    return
  }

  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const rows = order.items.map((i, idx) => `
    <tr>
      <td class="c">${idx + 1}</td>
      <td><strong>${esc(i.service)}</strong></td>
      <td>${esc(i.description || '—')}</td>
      <td class="c">${i.quantity}</td>
      <td class="r">Rs ${(i.unitPrice ?? 0).toLocaleString('en-IN')}</td>
      <td class="r">Rs ${(i.total ?? 0).toLocaleString('en-IN')}</td>
    </tr>`).join('')

  const latest = order.posTickets?.[0]
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>BEO — ${esc(order.eventName)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Georgia, 'Times New Roman', serif; color: #1a1a1a; margin: 32px; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px double #1a1a1a; padding-bottom: 10px; }
    .hotel { font-size: 22px; font-weight: bold; letter-spacing: 1px; text-transform: uppercase; }
    .doc { text-align: right; }
    .doc h1 { margin: 0; font-size: 18px; letter-spacing: 2px; }
    .doc p { margin: 2px 0; font-size: 11px; color: #555; }
    table.meta { width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 12.5px; }
    table.meta td { border: 1px solid #bbb; padding: 6px 8px; }
    table.meta td.k { background: #f4f4f4; font-weight: bold; width: 16%; white-space: nowrap; }
    table.items { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 12.5px; }
    table.items th { background: #1a1a1a; color: #fff; padding: 6px 8px; text-align: left; font-size: 11px; letter-spacing: 1px; text-transform: uppercase; }
    table.items td { border: 1px solid #bbb; padding: 6px 8px; vertical-align: top; }
    .c { text-align: center; } .r { text-align: right; }
    tfoot td { font-weight: bold; background: #f4f4f4; }
    .notes { margin-top: 14px; font-size: 12px; }
    .sign { display: flex; justify-content: space-between; margin-top: 56px; font-size: 12px; }
    .sign div { width: 30%; border-top: 1px solid #1a1a1a; padding-top: 5px; text-align: center; }
    .foot { margin-top: 26px; text-align: center; font-size: 10px; color: #777; }
    @media print { body { margin: 12mm; } }
  </style>
</head>
<body>
  <div class="head">
    <div>
      <div class="hotel">${esc(propertyName)}</div>
      <div style="font-size:11px;color:#555;">Banquet &amp; Events Department</div>
    </div>
    <div class="doc">
      <h1>BANQUET EVENT ORDER</h1>
      <p>BEO #&nbsp;${esc(order.eventId.slice(-8).toUpperCase())}</p>
      <p>Sheet date: ${esc(fmtDate(order.orderDate))}</p>
      <p>Status: ${esc(order.status.replace('_', ' ').toUpperCase())}</p>
    </div>
  </div>

  <table class="meta">
    <tr>
      <td class="k">Event</td><td colspan="3"><strong>${esc(order.eventName)}</strong></td>
    </tr>
    <tr>
      <td class="k">Organizer</td><td>${esc(order.organizerName ?? '—')}${order.organizerPhone ? ` · ${esc(formatPhone(order.organizerPhone))}` : ''}</td>
      <td class="k">Taken By</td><td>${esc(order.takenByName ?? '—')}</td>
    </tr>
    <tr>
      <td class="k">Venue</td><td>${esc(order.venue ?? 'TBD')}</td>
      <td class="k">Expected Pax</td><td>${order.expectedPax ?? '—'}</td>
    </tr>
    <tr>
      <td class="k">Function Date</td><td>${esc(fmtDateTime(order.startDate))}</td>
      <td class="k">Until</td><td>${esc(fmtDateTime(order.endDate))}</td>
    </tr>
    <tr>
      <td class="k">Deposit</td><td>Required Rs ${(order.depositAmount ?? 0).toLocaleString('en-IN')} · Paid Rs ${(order.depositPaid ?? 0).toLocaleString('en-IN')}</td>
      <td class="k">POS Ticket</td><td>${latest ? `${esc(latest.billNo ?? 'open')} · ${esc(latest.status)}` : 'Not raised yet'}</td>
    </tr>
  </table>

  <table class="items">
    <thead>
      <tr><th class="c">#</th><th>Service</th><th>Description</th><th class="c">Qty</th><th class="r">Unit Price</th><th class="r">Total</th></tr>
    </thead>
    <tbody>${rows}</tbody>
    <tfoot>
      <tr>
        <td colspan="5" class="r">SHEET TOTAL (excl. VAT)</td>
        <td class="r">Rs ${(order.totalAmount ?? 0).toLocaleString('en-IN')}</td>
      </tr>
    </tfoot>
  </table>

  <div class="notes">
    <strong>Operational notes:</strong> Services are prepared per this sheet. Any change after confirmation must be
    re-issued as a new BEO. VAT (13%) is applied at billing in POS. Settlement options: cash, card, city ledger
    or charge to an in-house guest folio (Front Desk).
  </div>

  <div class="sign">
    <div>Banquet Manager</div>
    <div>Executive Chef</div>
    <div>Organizer</div>
  </div>

  <div class="foot">Generated by ${esc(propertyName)} PMS — Events &amp; Banquet · ${new Date().toLocaleString('en-GB')}</div>

  <script>window.onload = function () { window.print(); }</script>
</body>
</html>`

  w.document.write(html)
  w.document.close()
  w.focus()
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
        setOrderDate(toDateTimeInput(event.startDate).slice(0, 10))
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
      {/* Same frame architecture as the Event form dialog — line items scroll,
          Save/Cancel pinned below them (never overlap the rows). */}
      <DialogContent className="flex max-h-[100dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl sm:p-0">
        <DialogHeader className="shrink-0 p-4 pb-0 pr-12 sm:p-6 sm:pb-0 sm:pr-14">
          <DialogTitle>BEO — {targetName}</DialogTitle>
          <DialogDescription>
            Banquet Event Order sheet: the service lines the kitchen, AV and decoration teams deliver. Send it to POS to raise the banquet ticket.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pt-4 sm:p-6">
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
                <Input inputMode="numeric"
                  type="number"
                  min={1}
                  value={r.quantity}
                  onChange={(e) => setRow(idx, { quantity: e.target.value })}
                  className="h-8 rounded-lg text-xs"
                  aria-label={`Line ${idx + 1} quantity`}
                />
              </div>
              <div className="col-span-6 sm:col-span-2">
                <Input inputMode="numeric"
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
        </div>

        <DialogFooter className="shrink-0 gap-2 border-t border-border bg-background p-4 pb-[calc(0.75rem+max(0px,env(safe-area-inset-bottom)))] sm:p-6 sm:pb-[calc(0.75rem+max(0px,env(safe-area-inset-bottom)))]">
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
  const invalidate = useBanquetInvalidator()
  const [month, setMonth] = React.useState(() => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })
  const [detail, setDetail] = React.useState<EventItem | null>(null)
  const [editing, setEditing] = React.useState<EventItem | null>(null)
  const [depositFor, setDepositFor] = React.useState<EventItem | null>(null)
  // new-event-from-calendar (double-click on an empty day, user request)
  const [createOpen, setCreateOpen] = React.useState(false)
  const [presetDate, setPresetDate] = React.useState<Date | null>(null)
  // drag-n-drop move state (user request: moving an event records a reason)
  const [dragged, setDragged] = React.useState<EventItem | null>(null)
  const [dropTarget, setDropTarget] = React.useState<string | null>(null)
  const [moveFor, setMoveFor] = React.useState<{ event: EventItem; toKey: string } | null>(null)
  const [moveReason, setMoveReason] = React.useState('')
  // mirrors moveReason for the mutationFn (avoids stale-closure captures)
  const moveReasonRef = React.useRef('')

  const setReason = (v: string) => {
    setMoveReason(v)
    moveReasonRef.current = v
  }

  const events = data?.events ?? []

  // events per LOCAL calendar day (yyyy-mm-dd), spanning each event's date
  // range — local-date keys so evening events land on the correct day in
  // every timezone (e.g. Nepal +05:45 late-night functions)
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
        const key = localDateKey(cursor)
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

  const todayKey = localDateKey(new Date())

  const step = (delta: number) => {
    const next = new Date(month)
    next.setMonth(month.getMonth() + delta)
    setMonth(next)
  }

  /** Shift an event's start/end by whole days, landing its START on the
   *  target day (keeps the function's duration + time-of-day intact). */
  const applyMove = useMutation({
    mutationFn: async ({ event, toKey }: { event: EventItem; toKey: string }) => {
      const reason = moveReasonRef.current
      if (!reason || !reason.trim()) throw new Error('A reason is required to move an event')
      const start = new Date(event.startDate)
      const end = new Date(event.endDate ?? event.startDate)
      const fromKey = localDateKey(start)
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        throw new Error('This event has invalid dates and cannot be moved')
      }
      const dayShift =
        (new Date(`${toKey}T00:00`).getTime() - new Date(`${fromKey}T00:00`).getTime())
        / (24 * 60 * 60 * 1000)
      if (!Number.isFinite(dayShift) || dayShift === 0) {
        throw new Error('Drop the event on a different day')
      }
      const nextStart = new Date(start.getTime() + dayShift * 24 * 60 * 60 * 1000)
      const nextEnd = new Date(end.getTime() + dayShift * 24 * 60 * 60 * 1000)
      return apiFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startDate: nextStart.toISOString(),
          endDate: nextEnd.toISOString(),
          moveReason: reason.trim(),
        }),
      })
    },
    onSuccess: (_, v) => {
      toast.success(`Moved — ${v.event.name} now starts ${fmtDate(v.toKey)}`, {
        description: 'Reason recorded on the event.',
      })
      setReason('')
      setMoveFor(null)
      invalidate()
    },
    onError: (e: Error) => toast.error(e.message || 'Could not move the event'),
  })

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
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
        <Badge variant="outline" className="text-[11px]">
          {events.filter((e) => e.status !== 'cancelled').length} booked
        </Badge>
        <p className="ml-auto hidden items-center gap-1.5 text-[10px] font-medium text-muted-foreground md:flex">
          <MoveRight className="size-3.5" />
          Drag an event to another day to move it · double-click a day for a new event · double-click an event to open it
        </p>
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
                const key = localDateKey(d)
                const dayEvents = byDay.get(key) ?? []
                const inMonth = d.getMonth() === month.getMonth()
                const isToday = key === todayKey
                const isDropTarget = dropTarget === key
                return (
                  <div
                    key={key}
                    // drop target — moving an event here opens the reason dialog
                    onDragOver={(e) => {
                      if (!dragged) return
                      e.preventDefault()
                      e.dataTransfer.dropEffect = 'move'
                      if (dropTarget !== key) setDropTarget(key)
                    }}
                    onDragLeave={() => { if (dropTarget === key) setDropTarget(null) }}
                    onDrop={(e) => {
                      e.preventDefault()
                      setDropTarget(null)
                      if (dragged) {
                        setReason('')
                        setMoveFor({ event: dragged, toKey: key })
                        setDragged(null)
                      }
                    }}
                    // double-click on EMPTY space → New Event form for this day
                    onDoubleClick={() => {
                      setEditing(null)
                      setPresetDate(d)
                      setCreateOpen(true)
                    }}
                    className={cn(
                      'min-h-[76px] border-b border-border p-1 transition-colors',
                      !inMonth && 'bg-muted/20',
                      inMonth && 'bg-card',
                      isDropTarget && 'bg-orange-50 ring-2 ring-inset ring-orange-400 dark:bg-orange-950/40',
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
                        <div
                          key={`${key}-${e.id}`}
                          draggable
                          onDragStart={(ev) => {
                            setDragged(e)
                            ev.dataTransfer.effectAllowed = 'move'
                            ev.dataTransfer.setData('text/plain', e.id)
                          }}
                          onDragEnd={() => { setDragged(null); setDropTarget(null) }}
                          // double-click the chip → view the event (user request)
                          onDoubleClick={(ev) => {
                            ev.stopPropagation()
                            setDetail(e)
                          }}
                          title={`${e.name} — ${fmtDateTime(e.startDate)} · ${e.expectedPax} pax${e.lastMoveReason ? ` · moved: ${e.lastMoveReason}` : ''}\nDouble-click to open · drag to another day to move`}
                          className={cn(
                            'block w-full cursor-grab truncate rounded px-1 py-px text-left text-[9.5px] font-bold uppercase tracking-wide transition-all hover:brightness-95 active:cursor-grabbing',
                            dragged?.id === e.id && 'opacity-40',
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
                          {e.lastMoveReason && <MoveRight className="ml-0.5 inline size-2.5 shrink-0" aria-label="Moved" />}
                        </div>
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
        open={editing != null || createOpen}
        onOpenChange={(v) => { if (!v) { setEditing(null); setCreateOpen(false); setPresetDate(null) } }}
        initial={editing}
        presetDate={presetDate}
      />
      <DepositDialog event={depositFor} onClose={() => setDepositFor(null)} />

      {/* move-reason dialog (user request: moving an event records the
          operational reason — who/when/why is stored on the event) */}
      <Dialog open={moveFor != null} onOpenChange={(v) => { if (!v) { setMoveFor(null); setReason('') } }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <MoveRight className="size-4 text-orange-600" />
              Move “{moveFor?.event.name}”
            </DialogTitle>
            <DialogDescription>
              {moveFor && (
                <>
                  {fmtDate(localDateKey(new Date(moveFor.event.startDate)))} → <span className="font-semibold text-foreground">{fmtDate(moveFor.toKey)}</span>.
                  Give the operational reason — it is recorded on the event with your name and time.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="move-reason" className="text-[11px] text-muted-foreground">
              Reason for the change <span className="text-rose-500">*</span>
            </Label>
            <textarea
              id="move-reason"
              autoFocus
              value={moveReason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              placeholder="e.g. Organizer requested a later date; venue double-booked…"
              className="w-full resize-none rounded-lg border border-input bg-transparent px-3 py-2 text-[13px] shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
            {applyMove.isError && (
              <p className="text-[11px] font-medium text-rose-600">{(applyMove.error as Error)?.message}</p>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" className="rounded-lg" onClick={() => { setMoveFor(null); setReason('') }}>
              Cancel
            </Button>
            <Button
              className="rounded-lg bg-orange-600 hover:bg-orange-700"
              disabled={applyMove.isPending || !moveReason.trim()}
              onClick={() => { if (moveFor) applyMove.mutate(moveFor) }}
            >
              {applyMove.isPending ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <MoveRight className="mr-1.5 size-3.5" />}
              Move event
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
