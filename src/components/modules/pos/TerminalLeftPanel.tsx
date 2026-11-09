'use client'

/**
 * TerminalLeftPanel — the POS terminal's left rail (first column).
 *
 *   ┌──────────────────────────────┐
 *   │ [Outlet ▾]                   │  ← terminal-wide outlet context
 *   │ ┌──────────┬───────────────┐ │
 *   │ │  Table   │ Customer Info │ │  ← two tabs
 *   │ └──────────┴───────────────┘ │
 *   │ • TABLE tab — the outlet's   │
 *   │   floor as live tiles:       │
 *   │     occupied → pax + running │
 *   │       time + running bill    │
 *   │     reserved → guest name +  │
 *   │       booking time + party   │
 *   │     merged bills badge       │
 *   │     features: zone groups,   │
 *   │       seats, notes tooltip   │
 *   │ • CUSTOMER INFO tab — the    │
 *   │   ticket's billing identity: │
 *   │     name · phone · address · │
 *   │     PAN/VAT · company combo  │
 *   │     (create on the fly "+"), │
 *   │     live-linked to the CRM   │
 *   │     Guest profile directory  │
 *   └──────────────────────────────┘
 *
 * Purely presentational around props — all ticket state stays in
 * TerminalView; edits on a SAVED ticket sync through `onSyncCustomer`
 * (update_guest), pre-order edits patch the local draft that travels
 * with the create_order payload.
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  Armchair, Users, Clock3, Link2, Brush, CircleCheck, Search, Plus,
  Building2, UserRound, BedDouble, CalendarClock, Crown, Loader2,
  MapPin, FileText, Phone, X, UtensilsCrossed, Wine, Sparkles, Briefcase,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Popover, PopoverContent, PopoverTrigger,
} from '@/components/ui/popover'
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from '@/components/ui/command'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  fmt, fmtTime, elapsedMinutes,
  useCompanies, useCompanyCreate, useGuestDirectory,
  type PosTable, type PosOrder, type PosReservation, type PosOutlet,
  type InHouseGuest, type PosCompany, type GuestDirectoryEntry,
} from './pos-data'
import { groupByZone, type GuestDetailsValues } from './TicketDialogs'

// ─── shared types ─────────────────────────────────────────────────

/** Billing-identity draft carried by an unsent ticket (Customer Info tab). */
export interface CustomerDraft {
  guestId: string | null
  guestAddress: string
  panVatNo: string
  companyId: string | null
  companyName: string | null
}

export const EMPTY_CUSTOMER_DRAFT: CustomerDraft = {
  guestId: null,
  guestAddress: '',
  panVatNo: '',
  companyId: null,
  companyName: null,
}

/** A CRM Guest profile picked from the directory search. */
export interface GuestProfilePick {
  guestId: string
  guestName: string
  guestPhone: string
  guestAddress: string
  panVatNo: string
  vipLevel?: string
}

function fmtElapsed(mins: number): string {
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

/** Compact running-time for narrow table tiles — "1h49m" / "45m". */
function fmtElapsedCompact(mins: number): string {
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m > 0 ? `${h}h${m}m` : `${h}h`
}

/** Orders merged into a bill are kept as a JSON id array on mergedFrom. */
function mergedBillCount(o: PosOrder): number {
  if (!o.mergedFrom) return 0
  try {
    const parsed: unknown = JSON.parse(o.mergedFrom)
    return Array.isArray(parsed) ? parsed.length : 0
  } catch {
    return 0
  }
}

const VIP_BADGE: Record<string, string> = {
  platinum: 'bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-100',
  gold: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  silver: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
}

const OUTLET_ICONS: Record<string, React.ElementType> = {
  restaurant: UtensilsCrossed,
  bar: Wine,
  spa: Sparkles,
  business_center: Briefcase,
}

// ─── component ────────────────────────────────────────────────────

export function TerminalLeftPanel(props: {
  // outlet context
  outlets: PosOutlet[]
  outlet: PosOutlet | undefined
  onOutletChange: (id: string) => void
  // ── Table tab ──
  tables: PosTable[]
  occupiedByTable: Map<number, PosOrder[]>
  todayBookedByTable: Map<number, PosReservation>
  upcoming: PosReservation[]
  selectedTable: number | null
  activeOrder: PosOrder | null
  onSelectTable: (n: number) => void
  // ── Customer Info tab ──
  pid: string | undefined
  orderType: 'dine_in' | 'room_service' | 'take_away'
  draft: CustomerDraft
  draftName: string
  draftPhone: string
  guestCount: number
  inHouseGuests: InHouseGuest[]
  roomGuest: InHouseGuest | null
  onPatchPreGuest: (patch: Partial<GuestDetailsValues>) => void
  onPatchDraft: (patch: Partial<CustomerDraft>) => void
  onSyncCustomer: (patch: Record<string, unknown>) => void
  onSelectRoomGuest: (g: InHouseGuest) => void
  onApplyGuestProfile: (p: GuestProfilePick) => void
}) {
  const {
    outlets, outlet, onOutletChange,
    tables, occupiedByTable, todayBookedByTable, upcoming,
    selectedTable, activeOrder, onSelectTable,
    pid, orderType, draft, draftName, draftPhone, guestCount,
    inHouseGuests, roomGuest,
    onPatchPreGuest, onPatchDraft, onSyncCustomer, onSelectRoomGuest, onApplyGuestProfile,
  } = props

  const zoneGroups = React.useMemo(() => groupByZone(tables), [tables])
  const counts = React.useMemo(() => {
    let occupied = 0, reserved = 0, dirty = 0, available = 0
    for (const t of tables) {
      if (occupiedByTable.has(t.number)) occupied++
      else if (todayBookedByTable.has(t.number) || t.status === 'reserved') reserved++
      else if (t.status === 'dirty') dirty++
      else available++
    }
    return { occupied, reserved, dirty, available }
  }, [tables, occupiedByTable, todayBookedByTable])

  return (
    <section
      aria-label="Tables and customer info"
      className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm lg:h-full"
    >
      {/* outlet context — always visible above the tabs */}
      <div className="border-b border-border px-3 pb-2.5 pt-3.5">
        <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground/70">Outlet</p>
        {outlets.length > 1 ? (
          <Select value={outlet?.id} onValueChange={onOutletChange}>
            <SelectTrigger
              aria-label="Outlet"
              className="h-9 w-full gap-1.5 rounded-lg bg-muted/50 px-2.5 text-[13px] font-semibold"
            >
              <SelectValue placeholder="Outlet" />
            </SelectTrigger>
            <SelectContent>
              {outlets.map((o) => {
                const Icon = OUTLET_ICONS[o.type] ?? UtensilsCrossed
                return (
                  <SelectItem key={o.id} value={o.id} className="text-[13px]">
                    <span className="inline-flex items-center gap-1.5">
                      <Icon className="size-3.5 text-blue-600" /> {o.name}
                    </span>
                  </SelectItem>
                )
              })}
            </SelectContent>
          </Select>
        ) : (
          <div className="flex h-9 items-center rounded-lg bg-muted/50 px-2.5 text-[13px] font-semibold">
            {outlet?.name ?? '—'}
          </div>
        )}
      </div>

      <Tabs defaultValue="tables" className="flex min-h-0 flex-1 flex-col">
        <div className="px-3 pb-2 pt-2.5">
          <TabsList className="grid h-9 w-full grid-cols-2">
            <TabsTrigger value="tables" className="gap-1.5 text-xs font-semibold">
              <Armchair className="size-3.5" /> Table
            </TabsTrigger>
            <TabsTrigger value="customer" className="gap-1.5 text-xs font-semibold">
              <UserRound className="size-3.5" /> Customer Info
            </TabsTrigger>
          </TabsList>
        </div>

        {/* ══ TABLE TAB ══ */}
        <TabsContent value="tables" className="min-h-0 flex-1 overflow-y-auto overscroll-y-auto p-3 pt-1">
          {/* live floor legend */}
          <div className="flex flex-wrap gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:bg-rose-950 dark:text-rose-300">
              <span className="size-1.5 rounded-full bg-rose-500" />{counts.occupied} Occupied
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-950 dark:text-amber-300">
              <span className="size-1.5 rounded-full bg-amber-500" />{counts.reserved} Reserved
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
              <span className="size-1.5 rounded-full bg-emerald-500" />{counts.available} Free
            </span>
            {counts.dirty > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-zinc-200 px-2 py-0.5 text-[10px] font-bold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                <span className="size-1.5 rounded-full bg-zinc-400" />{counts.dirty} Dirty
              </span>
            )}
          </div>

          {/* zone groups → table tiles */}
          <div className="mt-3 space-y-3.5">
            {zoneGroups.map((g) => (
              <div key={g.zone}>
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground/70">{g.zone}</p>
                <div className="mt-1.5 grid grid-cols-3 gap-2 lg:grid-cols-2 xl:grid-cols-3">
                  {g.tables.map((t) => {
                    const orders = occupiedByTable.get(t.number)
                    const occupied = !!orders && orders.length > 0
                    const resv = !occupied ? todayBookedByTable.get(t.number) : undefined
                    const reserved = !occupied && (resv || t.status === 'reserved')
                    const dirty = !occupied && !reserved && t.status === 'dirty'
                    const selected = selectedTable === t.number && !activeOrder
                      ? true
                      : activeOrder?.tableNumber === t.number

                    // live occupancy details
                    const pax = occupied ? (orders ?? []).reduce((s, o) => s + o.guestCount, 0) : 0
                    const newest = occupied
                      ? (orders ?? []).reduce((a, b) =>
                        new Date(a.createdAt).getTime() >= new Date(b.createdAt).getTime() ? a : b)
                      : null
                    const runMins = newest ? elapsedMinutes(newest.createdAt) : 0
                    const billTotal = occupied ? (orders ?? []).reduce((s, o) => s + o.totalAmount, 0) : 0
                    const merged = occupied ? (orders ?? []).some((o) => mergedBillCount(o) > 0) : false

                    const tooltip = [
                      `Table ${t.number}`,
                      t.zone ? `Zone: ${t.zone}` : null,
                      `${t.seats} seats`,
                      occupied ? `Occupied · ${pax} pax · ${fmtElapsed(runMins)}` : reserved ? 'Reserved' : dirty ? 'Needs cleaning' : 'Available',
                      t.notes ? `Note: ${t.notes}` : null,
                    ].filter(Boolean).join(' · ')

                    return (
                      <button
                        key={t.id}
                        onClick={() => onSelectTable(t.number)}
                        aria-pressed={!!selected}
                        title={tooltip}
                        className={cn(
                          'flex min-h-[92px] flex-col gap-1 rounded-xl border p-2 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50',
                          selected
                            ? 'border-blue-500 ring-2 ring-blue-500/50'
                            : occupied
                              ? 'border-rose-200 bg-rose-50/70 hover:border-rose-300 dark:border-rose-900 dark:bg-rose-950/25 dark:hover:border-rose-700'
                              : reserved
                                ? 'border-amber-200 bg-amber-50/70 hover:border-amber-300 dark:border-amber-900 dark:bg-amber-950/25 dark:hover:border-amber-700'
                                : dirty
                                  ? 'border-zinc-200 bg-zinc-50 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900/40 dark:hover:border-zinc-600'
                                  : 'border-emerald-200 bg-emerald-50/50 hover:border-emerald-300 dark:border-emerald-900 dark:bg-emerald-950/15 dark:hover:border-emerald-700',
                        )}
                      >
                        <span className="flex items-center justify-between gap-1">
                          <span className="text-[13px] font-bold text-foreground">T{t.number}</span>
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-muted-foreground">
                            <Users className="size-3" />{t.seats}
                          </span>
                        </span>

                        {occupied ? (
                          <>
                            <span className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                              <Users className="size-3 shrink-0" />
                              <span>{pax} pax · {fmtElapsedCompact(runMins)}</span>
                            </span>
                            <span className="truncate text-[11px] font-medium text-muted-foreground">
                              {(orders ?? []).length > 1 ? `${orders.length} bills · ` : ''}{fmt(billTotal)}
                            </span>
                          </>
                        ) : reserved ? (
                          <>
                            <span className="flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                              <CalendarClock className="size-3 shrink-0" />
                              <span className="truncate">{resv?.guestName ?? 'Reserved'}</span>
                            </span>
                            <span className="truncate text-[11px] text-muted-foreground">
                              {resv ? `${fmtTime(resv.reservedAt)} · ${resv.partySize} pax` : 'Booked'}
                            </span>
                          </>
                        ) : dirty ? (
                          <span className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                            <Brush className="size-3 shrink-0" /> Needs cleaning
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                            <CircleCheck className="size-3 shrink-0" /> Available
                          </span>
                        )}

                        {merged && (
                          <span className="mt-auto inline-flex w-fit items-center gap-1 rounded-full bg-blue-100 px-1.5 py-px text-[9px] font-bold uppercase tracking-wide text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                            <Link2 className="size-2.5" /> Merged
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
            {zoneGroups.length === 0 && (
              <p className="rounded-xl border border-dashed border-border p-5 text-center text-[12px] text-muted-foreground">
                No tables for this outlet yet — add them in Settings → Tables &amp; Floor.
              </p>
            )}
          </div>

          {/* today's upcoming bookings (incl. unassigned tables) */}
          {upcoming.length > 0 && (
            <div className="mt-3.5 rounded-xl border border-violet-200 bg-violet-50/60 px-2.5 py-2 dark:border-violet-900 dark:bg-violet-950/40">
              <p className="mb-1 text-[11px] font-bold text-violet-700 dark:text-violet-300">
                Today’s bookings ({upcoming.length})
              </p>
              <ul className="max-h-36 space-y-0.5 overflow-y-auto overscroll-y-auto">
                {upcoming.slice(0, 6).map((r) => (
                  <li key={r.id} className="flex items-center gap-1.5 text-[11px] text-violet-600 dark:text-violet-400">
                    <CalendarClock className="size-3 shrink-0" />
                    <span className="font-semibold">T{r.tableNumber ?? '—'}</span>
                    <span className="truncate">
                      {fmtTime(r.reservedAt)} · {r.guestName} · {r.partySize} pax
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </TabsContent>

        {/* ══ CUSTOMER INFO TAB ══ */}
        <TabsContent value="customer" className="min-h-0 flex-1 overflow-y-auto overscroll-y-auto p-3 pt-1">
          <CustomerInfoTab
            pid={pid}
            orderType={orderType}
            activeOrder={activeOrder}
            draft={draft}
            draftName={draftName}
            draftPhone={draftPhone}
            guestCount={guestCount}
            inHouseGuests={inHouseGuests}
            roomGuest={roomGuest}
            onPatchPreGuest={onPatchPreGuest}
            onPatchDraft={onPatchDraft}
            onSyncCustomer={onSyncCustomer}
            onSelectRoomGuest={onSelectRoomGuest}
            onApplyGuestProfile={onApplyGuestProfile}
          />
        </TabsContent>
      </Tabs>
    </section>
  )
}

// ─── Customer Info tab ────────────────────────────────────────────

function CustomerInfoTab({
  pid,
  orderType,
  activeOrder,
  draft,
  draftName,
  draftPhone,
  guestCount,
  inHouseGuests,
  roomGuest,
  onPatchPreGuest,
  onPatchDraft,
  onSyncCustomer,
  onSelectRoomGuest,
  onApplyGuestProfile,
}: {
  pid: string | undefined
  orderType: 'dine_in' | 'room_service' | 'take_away'
  activeOrder: PosOrder | null
  draft: CustomerDraft
  draftName: string
  draftPhone: string
  guestCount: number
  inHouseGuests: InHouseGuest[]
  roomGuest: InHouseGuest | null
  onPatchPreGuest: (patch: Partial<GuestDetailsValues>) => void
  onPatchDraft: (patch: Partial<CustomerDraft>) => void
  onSyncCustomer: (patch: Record<string, unknown>) => void
  onSelectRoomGuest: (g: InHouseGuest) => void
  onApplyGuestProfile: (p: GuestProfilePick) => void
}) {
  const saved = !!activeOrder
  const name = saved ? activeOrder.guestName ?? '' : draftName
  const phone = saved ? activeOrder.guestPhone ?? '' : draftPhone
  const address = saved ? activeOrder.guestAddress ?? '' : draft.guestAddress
  const panVat = saved ? activeOrder.panVatNo ?? '' : draft.panVatNo
  const companyId = saved ? activeOrder.companyId ?? '' : draft.companyId ?? ''
  const companyName = saved ? activeOrder.companyName ?? '' : draft.companyName ?? ''
  const linkedGuestId = saved ? activeOrder.guestId ?? null : draft.guestId

  // ── edit buffer — the cashier can type freely on BOTH new and saved
  //    tickets. Keystrokes land in a local buffer; the commit fires on
  //    blur (saved ticket → update_guest on the server, new ticket → the
  //    local draft that travels with create_order). Without the buffer a
  //    controlled input whose onChange is a no-op (saved ticket) would
  //    revert every keystroke. ──
  const [buffer, setBuffer] = React.useState<Record<string, string>>({})
  // reset the buffer when the underlying ticket changes — React's
  // "adjust state during rendering" pattern (no effect needed)
  const sourceStamp = saved ? `${activeOrder.id}:${activeOrder.updatedAt}` : 'draft'
  const [bufferStamp, setBufferStamp] = React.useState(sourceStamp)
  if (bufferStamp !== sourceStamp) {
    setBufferStamp(sourceStamp)
    setBuffer({})
  }

  function fieldProps(
    field: string,
    sourceValue: string,
    commit: (v: string) => void,
  ) {
    return {
      value: buffer[field] ?? sourceValue,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setBuffer((b) => ({ ...b, [field]: e.target.value }))
      },
      onBlur: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const v = e.target.value
        setBuffer((b) => {
          if (!(field in b)) return b
          const next = { ...b }
          delete next[field]
          return next
        })
        if (v !== sourceValue) commit(v)
      },
    }
  }

  return (
    <div className="space-y-3.5">
      {/* linked CRM Guest profile — live directory search */}
      <GuestProfileSearch
        pid={pid}
        linkedGuestId={linkedGuestId}
        linkedName={buffer['name'] ?? name}
        onPick={onApplyGuestProfile}
      />

      {/* Customer Name */}
      <div className="space-y-1.5">
        <Label htmlFor="pos-left-customer-name" className="text-[11px] font-medium text-muted-foreground">Customer Name</Label>
        <div className="relative">
          <UserRound className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            id="pos-left-customer-name"
            placeholder="Anna Jones"
            className="h-9 rounded-lg bg-muted/40 pl-8 text-[13px]"
            {...fieldProps('name', name, (v) => {
              if (saved) onSyncCustomer({ guestName: v || null })
              else onPatchPreGuest({ guestName: v })
            })}
          />
        </div>
      </div>

      {/* Phone */}
      <div className="space-y-1.5">
        <Label htmlFor="pos-left-customer-phone" className="text-[11px] font-medium text-muted-foreground">Phone</Label>
        <div className="relative">
          <Phone className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            id="pos-left-customer-phone"
            type="tel"
            placeholder="98X-XXX-XXXX"
            className="h-9 rounded-lg bg-muted/40 pl-8 text-[13px]"
            {...fieldProps('phone', phone, (v) => {
              if (saved) onSyncCustomer({ guestPhone: v || null })
              else onPatchPreGuest({ guestPhone: v })
            })}
          />
        </div>
      </div>

      {/* Address */}
      <div className="space-y-1.5">
        <Label htmlFor="pos-left-customer-address" className="text-[11px] font-medium text-muted-foreground">Address</Label>
        <div className="relative">
          <MapPin className="pointer-events-none absolute left-2.5 top-3 size-3.5 text-muted-foreground" aria-hidden />
          <Textarea
            id="pos-left-customer-address"
            placeholder="Durbar Marg, Kathmandu"
            rows={2}
            className="resize-none rounded-lg bg-muted/40 pl-8 text-[13px]"
            {...fieldProps('address', address, (v) => {
              if (saved) onSyncCustomer({ guestAddress: v || null })
              else onPatchDraft({ guestAddress: v })
            })}
          />
        </div>
      </div>

      {/* PAN / VAT */}
      <div className="space-y-1.5">
        <Label htmlFor="pos-left-customer-panvat" className="text-[11px] font-medium text-muted-foreground">Pan/Vat No.</Label>
        <div className="relative">
          <FileText className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            id="pos-left-customer-panvat"
            placeholder="600123456"
            className="h-9 rounded-lg bg-muted/40 pl-8 text-[13px]"
            {...fieldProps('panVat', panVat, (v) => {
              if (saved) onSyncCustomer({ panVatNo: v || null })
              else onPatchDraft({ panVatNo: v })
            })}
          />
        </div>
      </div>

      {/* Company — combobox with quick-create */}
      <CompanyField
        pid={pid}
        companyId={companyId}
        companyName={companyName}
        saved={saved}
        onSelect={(c) => {
          if (saved) onSyncCustomer({ companyId: c?.id ?? null, companyName: c?.name ?? null })
          else onPatchDraft({ companyId: c?.id ?? null, companyName: c?.name ?? null })
        }}
      />

      {/* Pax (dine-in) */}
      {orderType === 'dine_in' && (
        <div className="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-2.5 py-1.5">
          <Label className="text-[11px] font-medium text-muted-foreground">Pax (guests)</Label>
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="icon"
              className="size-7 rounded-full"
              aria-label="Remove a guest"
              disabled={saved ? activeOrder.guestCount <= 1 : guestCount <= 1}
              onClick={() => {
                const next = saved ? activeOrder.guestCount - 1 : guestCount - 1
                if (saved) onSyncCustomer({ guestCount: next })
                else onPatchPreGuest({ guestCount: next })
              }}
            >
              <span className="text-base leading-none">−</span>
            </Button>
            <span className="w-6 text-center text-[13px] font-bold text-foreground">
              {saved ? activeOrder.guestCount : guestCount}
            </span>
            <Button
              variant="outline"
              size="icon"
              className="size-7 rounded-full"
              aria-label="Add a guest"
              onClick={() => {
                const next = saved ? activeOrder.guestCount + 1 : guestCount + 1
                if (saved) onSyncCustomer({ guestCount: next })
                else onPatchPreGuest({ guestCount: next })
              }}
            >
              <Plus className="size-3.5" />
            </Button>
          </div>
        </div>
      )}

      {/* Room / in-house guest (room service) */}
      {orderType === 'room_service' && (
        <div className="space-y-1.5">
          <Label className="text-[11px] font-medium text-muted-foreground">Room / Guest</Label>
          <Select
            value={roomGuest?.reservationId ?? activeOrder?.reservationId ?? ''}
            onValueChange={(v) => {
              const g = inHouseGuests.find((x) => x.reservationId === v)
              if (g) onSelectRoomGuest(g)
            }}
          >
            <SelectTrigger className="h-9 w-full rounded-lg bg-muted/40 text-[13px] font-medium" aria-label="Room or in-house guest">
              <SelectValue placeholder="Select Room" />
            </SelectTrigger>
            <SelectContent>
              {inHouseGuests.map((g) => (
                <SelectItem key={g.reservationId} value={g.reservationId} className="text-[13px]">
                  <span className="inline-flex items-center gap-2">
                    <BedDouble className="size-3.5 text-violet-600" />
                    <span className="font-semibold">Room {g.roomNumber}</span>
                    <span className="text-[11px] text-muted-foreground">{g.guestName}</span>
                  </span>
                </SelectItem>
              ))}
              {inHouseGuests.length === 0 && (
                <p className="px-2 py-3 text-center text-xs text-muted-foreground">No in-house guests</p>
              )}
            </SelectContent>
          </Select>
        </div>
      )}

      <p className="text-[10px] leading-relaxed text-muted-foreground">
        {saved
          ? 'Edits save to the open ticket immediately (update_guest).'
          : 'Details travel with the ticket when it is sent to the kitchen.'}
      </p>
    </div>
  )
}

// ─── Guest profile search (live CRM directory) ────────────────────

function GuestProfileSearch({
  pid,
  linkedGuestId,
  linkedName,
  onPick,
}: {
  pid: string | undefined
  linkedGuestId: string | null
  linkedName: string
  onPick: (p: GuestProfilePick) => void
}) {
  const [open, setOpen] = React.useState(false)
  const [q, setQ] = React.useState('')
  const [debounced, setDebounced] = React.useState('')
  // debounce the directory query — the CRM search endpoint is hit per keystroke
  React.useEffect(() => {
    const t = window.setTimeout(() => setDebounced(q.trim()), 300)
    return () => window.clearTimeout(t)
  }, [q])

  const enabled = open && debounced.length > 0
  const { data, isLoading } = useGuestDirectory(pid, debounced, enabled)
  const guests = data?.guests ?? []

  return (
    <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-2.5 dark:border-blue-900 dark:bg-blue-950/25">
      <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-700/80 dark:text-blue-300/80">
        Guest CRM Profile
      </p>
      {linkedGuestId ? (
        <div className="flex items-center gap-2">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white">
            {(linkedName || '?').slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12px] font-semibold text-foreground">{linkedName || 'Linked profile'}</p>
            <p className="text-[10px] text-muted-foreground">Linked to ticket · live from CRM</p>
          </div>
          <button
            className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label="Change linked guest profile"
            title="Change linked profile"
            onClick={() => setOpen(true)}
          >
            <Search className="size-3.5" />
          </button>
        </div>
      ) : (
        <Popover open={open} onOpenChange={(v) => { setOpen(v); if (!v) setQ('') }}>
          <PopoverTrigger asChild>
            <button
              className="flex h-9 w-full items-center gap-2 rounded-lg border border-dashed border-blue-300 bg-card/60 px-2.5 text-[12px] font-medium text-muted-foreground transition-colors hover:border-blue-400 hover:text-foreground dark:border-blue-800"
            >
              <Search className="size-3.5" />
              Link guest profile
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 p-0" onOpenAutoFocus={(e) => e.preventDefault()}>
            <Command shouldFilter={false}>
              <CommandInput
                placeholder="Search name, phone, email…"
                value={q}
                onValueChange={setQ}
              />
              <CommandList>
                {isLoading && (
                  <div className="flex items-center gap-2 px-3 py-4 text-xs text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" /> Searching CRM…
                  </div>
                )}
                {!isLoading && debounced.length === 0 && (
                  <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                    Type to search the guest directory.
                  </p>
                )}
                {!isLoading && debounced.length > 0 && guests.length === 0 && (
                  <CommandEmpty>No guest profile found — details typed below are saved with the ticket.</CommandEmpty>
                )}
                {guests.length > 0 && (
                  <CommandGroup>
                    {guests.map((g) => (
                      <GuestDirectoryRow
                        key={g.id}
                        guest={g}
                        onSelect={() => {
                          onPick({
                            guestId: g.id,
                            guestName: `${g.firstName} ${g.lastName}`.trim(),
                            guestPhone: g.phone ?? '',
                            guestAddress: [g.address, g.city, g.country].filter(Boolean).join(', '),
                            panVatNo: g.panVatNo ?? '',
                            vipLevel: g.vipLevel,
                          })
                          setOpen(false)
                          setQ('')
                        }}
                      />
                    ))}
                  </CommandGroup>
                )}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}

function GuestDirectoryRow({ guest, onSelect }: { guest: GuestDirectoryEntry; onSelect: () => void }) {
  const name = `${guest.firstName} ${guest.lastName}`.trim()
  const vip = guest.vipLevel && guest.vipLevel !== 'none' ? guest.vipLevel : null
  return (
    <CommandItem onSelect={onSelect} className="gap-2 py-2">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-bold text-muted-foreground">
        {name.slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12px] font-semibold text-foreground">{name}</span>
        <span className="block truncate text-[10px] text-muted-foreground">
          {[
            guest.phone,
            guest.nationality,
            guest.totalStays > 0 ? `${guest.totalStays} stays` : null,
          ].filter(Boolean).join(' · ') || 'No contact details'}
        </span>
      </span>
      {vip && (
        <Badge className={cn('shrink-0 gap-0.5 px-1.5 text-[9px] font-bold uppercase', VIP_BADGE[vip] ?? VIP_BADGE.silver)}>
          <Crown className="size-2.5" />{vip}
        </Badge>
      )}
    </CommandItem>
  )
}

// ─── Company combobox with quick-create ───────────────────────────

function CompanyField({
  pid,
  companyId,
  companyName,
  saved,
  onSelect,
}: {
  pid: string | undefined
  companyId: string
  companyName: string
  saved: boolean
  onSelect: (c: PosCompany | null) => void
}) {
  const { data, isLoading } = useCompanies(pid)
  const [open, setOpen] = React.useState(false)
  const [q, setQ] = React.useState('')
  const [createOpen, setCreateOpen] = React.useState(false)
  const companies = data?.companies ?? []
  const filtered = q.trim()
    ? companies.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()))
    : companies
  const exactExists = companies.some((c) => c.name.toLowerCase() === q.trim().toLowerCase() && q.trim().length > 0)

  return (
    <div className="space-y-1.5">
      <Label className="text-[11px] font-medium text-muted-foreground">Company</Label>
      <div className="flex items-center gap-1.5">
        <Popover open={open} onOpenChange={(v) => { setOpen(v); if (!v) setQ('') }}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={open}
              className="flex h-9 min-w-0 flex-1 items-center justify-between gap-1.5 rounded-lg bg-muted/40 px-2.5 text-[13px] font-medium text-foreground transition-colors hover:bg-muted/70"
            >
              <span className={cn('flex min-w-0 items-center gap-1.5', !companyName && 'text-muted-foreground')}>
                <Building2 className="size-3.5 shrink-0" />
                <span className="truncate">{companyName || 'Select company'}</span>
              </span>
              {companyName ? (
                <span
                  role="button"
                  tabIndex={0}
                  aria-label="Clear company"
                  className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  onClick={(e) => { e.stopPropagation(); onSelect(null) }}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); onSelect(null) } }}
                >
                  <X className="size-3" />
                </span>
              ) : null}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 p-0">
            <Command shouldFilter={false}>
              <CommandInput placeholder="Search company…" value={q} onValueChange={setQ} />
              <CommandList>
                {isLoading && (
                  <div className="space-y-1.5 px-3 py-3">
                    <Skeleton className="h-8 w-full" />
                    <Skeleton className="h-8 w-full" />
                  </div>
                )}
                {!isLoading && filtered.length === 0 && !q.trim() && (
                  <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                    No companies yet — create one below.
                  </p>
                )}
                {!isLoading && filtered.length === 0 && q.trim() && !exactExists && (
                  <CommandEmpty>No match — create it below.</CommandEmpty>
                )}
                {filtered.length > 0 && (
                  <CommandGroup>
                    {filtered.map((c) => (
                      <CommandItem
                        key={c.id}
                        value={c.id}
                        onSelect={() => {
                          onSelect(c)
                          setOpen(false)
                          setQ('')
                        }}
                        className="gap-2 py-2"
                      >
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted">
                          <Building2 className="size-3.5 text-muted-foreground" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12px] font-semibold text-foreground">{c.name}</span>
                          <span className="block truncate text-[10px] text-muted-foreground">
                            {[c.panVatNo, c.phone].filter(Boolean).join(' · ') || 'No details'}
                          </span>
                        </span>
                        {companyId === c.id && <span className="size-2 shrink-0 rounded-full bg-blue-600" aria-hidden />}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
                {/* create rows — quick-create from query, or full dialog */}
                {q.trim() && !exactExists && (
                  <CreateCompanyRow
                    label={`Create “${q.trim()}”`}
                    onPicked={(c) => { onSelect(c); setOpen(false); setQ('') }}
                    payload={{ name: q.trim() }}
                    pid={pid}
                  />
                )}
                <CreateCompanyRow
                  label="New company…"
                  icon
                  onPicked={(c) => { onSelect(c); setOpen(false); setQ('') }}
                  payload={null}
                  pid={pid}
                  onOpenDialog={() => { setOpen(false); setCreateOpen(true) }}
                />
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>

        {/* direct create-company "+" button */}
        <Button
          variant="outline"
          size="icon"
          className="size-9 shrink-0 rounded-lg"
          aria-label="Create company"
          title="Create company"
          onClick={() => setCreateOpen(true)}
        >
          <Plus className="size-4" />
        </Button>
      </div>

      <CreateCompanyDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        pid={pid}
        onCreated={(c) => onSelect(c)}
      />
      {saved && <p className="text-[10px] text-muted-foreground">Company changes save to the ticket instantly.</p>}
    </div>
  )
}

/** Row inside the company combobox list — instant create or open the dialog. */
function CreateCompanyRow({
  label,
  icon,
  payload,
  pid,
  onPicked,
  onOpenDialog,
}: {
  label: string
  icon?: boolean
  payload: { name: string } | null
  pid: string | undefined
  onPicked: (c: PosCompany) => void
  onOpenDialog?: () => void
}) {
  const createCo = useCompanyCreate(pid)
  return (
    <button
      className="flex w-full items-center gap-2 border-t border-border px-2.5 py-2 text-left text-[12px] font-semibold text-blue-700 transition-colors hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
      disabled={createCo.isPending}
      onClick={() => {
        if (icon || !payload) {
          onOpenDialog?.()
          return
        }
        createCo.mutate(payload, {
          onSuccess: (res) => {
            toast.success(res.existed ? `${res.company.name} already exists — selected` : `Company “${res.company.name}” created`)
            onPicked(res.company)
          },
          onError: (e: Error) => toast.error(e.message || 'Could not create company'),
        })
      }}
    >
      {createCo.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
      {label}
    </button>
  )
}

function CreateCompanyDialog({
  open,
  onOpenChange,
  pid,
  onCreated,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  pid: string | undefined
  onCreated: (c: PosCompany) => void
}) {
  const createCo = useCompanyCreate(pid)
  const [name, setName] = React.useState('')
  const [address, setAddress] = React.useState('')
  const [panVatNo, setPanVatNo] = React.useState('')
  const [phone, setPhone] = React.useState('')

  function submit() {
    const trimmed = name.trim()
    if (!trimmed) {
      toast.error('Company name is required')
      return
    }
    createCo.mutate(
      { name: trimmed, address: address.trim() || undefined, panVatNo: panVatNo.trim() || undefined, phone: phone.trim() || undefined },
      {
        onSuccess: (res) => {
          toast.success(res.existed ? `${res.company.name} already exists — selected` : `Company “${res.company.name}” created`)
          onCreated(res.company)
          onOpenChange(false)
          setName(''); setAddress(''); setPanVatNo(''); setPhone('')
        },
        onError: (e: Error) => toast.error(e.message || 'Could not create company'),
      },
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Create company</DialogTitle>
          <DialogDescription>
            Add a corporate / city-ledger account for VAT billing and credit sales.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="new-company-name" className="text-xs">Company name *</Label>
            <Input
              id="new-company-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Himalayan Adventures Pvt. Ltd."
              className="h-9 text-[13px]"
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-company-address" className="text-xs">Address</Label>
            <Input
              id="new-company-address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Lazimpat, Kathmandu"
              className="h-9 text-[13px]"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="new-company-panvat" className="text-xs">PAN/VAT No.</Label>
              <Input
                id="new-company-panvat"
                value={panVatNo}
                onChange={(e) => setPanVatNo(e.target.value)}
                placeholder="600123456"
                className="h-9 text-[13px]"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-company-phone" className="text-xs">Phone</Label>
              <Input
                id="new-company-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="01-4412345"
                className="h-9 text-[13px]"
              />
            </div>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={createCo.isPending} className="gap-1.5">
            {createCo.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
            Create company
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
