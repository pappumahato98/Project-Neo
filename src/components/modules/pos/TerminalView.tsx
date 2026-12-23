'use client'

/**
 * TerminalView — the POS terminal workspace.
 *
 *   HEADER (app header)     ‹ [POS Terminal 1/7] › [Dine][Take][Room] [+New]  ← PosPageNav + order-type pills
 *
 *   LEFT (fixed)                    CENTER (flex)                  RIGHT (≈35%)
 *   ┌─ Tabs ─────────────┐        ┌─ Menu List ─────────┐        ┌─ Order Details ─────────┐
 *   │ [Table][Customer]  │        │ [🔍 Search anything…]│        │ (ticket context + ⋯)    │
 *   │ [🔍 find table/TA/RS]      │ Categories (tiles)   │        │ Order Items  [Cancel][⟲] │
 *   │                    │        │ Items (tiles)        │        │  · server lines w/ qty   │
 *   │ Table tab:         │        └──────────────────────┘        │  · cart lines (new)      │
 *   │  · table + Pax     │                                        │ ▾ Subtotal·Disc·VAT     │
 *   │    + Waiter picker │                                        │ Total Amount             │
 *   │  · reserved → name │                                        │ [Gen Bill·Confirm ⋯]    │
 *   │  · ⋮ Table Layout  │                                        │ [Punch]/[Update] alone   │
 *   │    Grouping · Split│                                        └─────────────────────────┘
 *   │    Transfer       │      The order-type pills + New ticket live in the app
 *   │  · reserve → in    │      header after the page navigator (usePosTerminalStore
 *   │    DI-start popup  │      is the bridge). DOUBLE-CLICK the Table tab for the
 *   │  · table cards w/  │      type switcher + the one-line RUNNING row, scoped
 *   │    Open/Occupied/  │      to the ACTIVE type — RS/TA carry rich ticket
 *   │    Served/Reserved │      cards (Room/TA count + customer, below items ·
 *   │    (dine-in mode)  │      total · running time + waiter (RS) / rider (TA),
 *   │  · RS/TA modes:    │      sliding when hidden); those modes' Table tab
 *   │    running-ticket  │      lists the type's occupied tickets under the
 *   │    cards + the     │      "Add New Room Service Order" / "New
 *   │    "Add New Room   │      Take-Away Order" starter button (user request —
 *   │    Service Order" /│      a first OR additional ticket starts from the pre-order
 *   │    "New Take-Away  │      popup). Dine-in: double-click a table to see
 *   │    Order" button   │      ALL its open bills; a RESERVED table's
 *   │  · 2nd click on a  │      double-click opens the BOOKING DETAIL
 *   │    table → all its │      popup (guest details + billing summary +
 *   │    orders          │      View / Edit / Cancel / More). Mobile
 *   │                    │      stacks the columns Table-first with a
 *   │                    │      compact order bar at the module bottom.
 *   │                    │      “Generate Bill” opens the LOCKED final-bill settlement
 *   │                    │      (no going backward — the bill settles on that page);
 *   │ Customer Info tab: │      the printable bill preview lives in the ⋯ menu.
 *   │  · Table · Waiter  │
 *   │  · Name (CRM auto- │
 *   │    complete 3+ ch) │
 *   │  · Vat/Pan · Phone │
 *   │  · Address         │
 *   │  · Company search  │
 *   │    (name / PAN + ＋)│
 *   │  · Link profile ＋  │
 *   │    (after Company) │
 *   └────────────────────┘
 *
 * Table actions (☰, was the lone Merge button): Table Grouping (merge),
 * Table Splitting and Transfer (another table OR Room Service with the
 * table cleared). Reservations (create / seat / cancel / no-show) live in
 * the Start Dine-In Order popup's "Table Reservation" tab — dine-in
 * ONLY (user request; the Table tab's old Reserve button is gone) — and
 * the ☰ menu carries a DIRECT "Book Reservation" entry that opens the
 * popup straight on the bookings tab, no table pick needed (dine-in
 * only, user request). A booked table is COMMITTED to its fixed slot
 * (user request): another guest's order cannot open on it — seating
 * happens on the bookings tab, and the table card BLINKS with a live
 * "in Xm" countdown as the slot approaches; once the fixed time is DUE
 * and the guest is not seated the blink escalates to a RED alert
 * (resv-overdue + "guest not in" line). Table cards show the number
 * LEFT and the live status (Open · Occupied
 * · Reserved · Out of Order · Cleaning) RIGHT; "Out of Order" is
 * flipped from Table Layout and equally blocks new orders. The context
 * strip carries an inline waiter picker (the pre-order popup's capture,
 * still assignable when that popup is cancelled). The
 * Table Splitting / Transfer / Table Merging
 * popups each carry TWO tabs — bill/table-level and ITEM-level (user
 * request) — and every punched line can be renamed for the invoice via
 * the pencil (Edit Item Name). Order/item cancellation requires a
 * reason and only applies to PUNCHED (sent) tickets — unsent cart lines are
 * removed locally. "Preview Bill" prints the customer bill for the punched
 * ticket; "Generate Bill" opens the locked final-bill settlement. The floor
 * plan reconciles with the Orders audit view: every occupied/booked table
 * number appears even without a PosTable row.
 */

import * as React from 'react'
import { useQueryClient, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  UtensilsCrossed, Wine, Sparkles, Briefcase, Search, Plus, Minus, Trash2,
  Banknote, Send, Loader2, BookOpen, ConciergeBell, CalendarClock, UserRound,
  ChefHat, ReceiptText, Scissors, Merge, ArrowRightLeft, Gift, XCircle,
  EllipsisVertical, Coffee, Croissant, Salad, Soup, Sandwich,
  CakeSlice, Beef, Fish, Pizza, Martini, BedDouble, ShoppingBag, Armchair,
  Users, RefreshCw, Timer, Pencil, Link2, X, Bike, PartyPopper,
  Building2, MapPin, Phone, FileText, ChevronDown, LayoutPanelLeft, LayoutGrid, PanelLeftOpen, PanelLeftClose,
  Check, MonitorSmartphone, MousePointer2, Zap, TriangleAlert, UserX,
  Hand, CalendarCheck, CalendarRange, Hourglass, Flame, Map as MapIcon, Boxes, Menu as HamburgerIcon, Eye,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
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
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
  DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent,
} from '@/components/ui/dropdown-menu'
import {
  LoadingState, ErrorState, NoResultsState,
} from '@/components/shared/states'
import { FieldError } from '@/components/shared/states/form-validation'
import { jumpToInvalidFields } from '@/components/shared/form-field'
import {
  useTerminalData, usePosAction, useSettingsAction, cartTotals, cartLineKey, fmt, fmtTime, elapsedMinutes,
  ORDER_TYPE_LABEL,
  type CartLine, type PosOrder, type PosOrderItem, type InHouseGuest,
  type PosMenuItem, type PosOutlet, type PosReservation, type PosTable,
  type PosCompany, type PosDeliveryPerson,
} from './pos-data'
import { effectivePrice, isItemOrderable, type TableStatus } from '@/lib/pos-admin-types'
import { PaymentSheet } from './PaymentSheet'
import { BillPrintDialog, type CancelKotInfo } from './BillPrint'
import { ModifierDialog, type ModifierSelection } from './ModifierDialog'
import { StatusLegend } from './floor-manager/FloorMap'
import { ThreeDFloorPlan } from './floor-manager/ThreeDFloorPlan'
import { useFloorPlan } from './floor-manager/floor-manager-data'
import { MenuManagerView } from './menu-manager/MenuManagerView'
import {
  AddWaiterDialog, CancelItemDialog, CancelOrderDialog, CompDialog, CrmProfileCard,
  MergeBillsDialog, RenameItemsDialog, SplitBillDialog, TransferTableDialog,
  type GuestDetailsValues, type WaiterCrmProfile,
} from './TicketDialogs'
import {
  PreOrderSetupDialog, type PreSetupMode, type PreSetupValues,
  type ReservationCreatePayload, type ReservationUpdatePayload, type ReservationStatus,
} from './PreOrderSetupDialog'
import { usePropertyStore, useNavigationStore, useAuthStore, usePosTerminalStore, useSettingsStore } from '@/lib/store'
import { printHtml } from '@/lib/print'
import { getPosPrefs, setPosPrefs, resolveShowIcons, type PosIconStyle, type PosTableView } from '@/lib/pos-prefs'
import { GuestProfileFormDialog, type GuestProfileInput } from '@/components/shared/guest-profile-form'

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

// ─── input sanitizers / validators (Nepal) ────────────────────────

/** Nepali phone numbers are 9–10 digits; a leading "+" switches the field
 *  to international format with no local limit. */
function sanitizePhone(raw: string): string {
  const v = raw.trim()
  if (v.startsWith('+')) return '+' + v.slice(1).replace(/\D/g, '').slice(0, 15)
  return v.replace(/\D/g, '').slice(0, 10)
}

const isValidPhone = (v: string): boolean =>
  /^(\d{9,10}|\+\d{8,15})$/.test(v.trim())

/** Nepali PAN/VAT numbers are numeric and at least 6 digits long. */
function sanitizePanVat(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 12)
}

const isValidPanVat = (v: string): boolean => /^\d{6,12}$/.test(v.trim())

/** ⑩ Form Validation — error-element ids for the Customer Info fields
 *  (wired to the input's aria-describedby; unique across the terminal). */
const CUST_FIELD_ERROR_IDS: Record<string, string> = {
  name: 'pos-customer-name-error',
  phone: 'pos-customer-phone-error',
  address: 'pos-customer-address-error',
  panVat: 'pos-customer-panvat-error',
}

const OUTLET_ICONS: Record<string, React.ElementType> = {
  restaurant: UtensilsCrossed,
  bar: Wine,
  spa: Sparkles,
  business_center: Briefcase,
}

/** Order type → pill icon + tile gradient (queue popover, ticket rows). */
const TYPE_META: Record<string, { icon: React.ElementType; tile: string }> = {
  dine_in: { icon: Armchair, tile: 'from-blue-500 to-indigo-500' },
  take_away: { icon: ShoppingBag, tile: 'from-amber-500 to-orange-500' },
  room_service: { icon: BedDouble, tile: 'from-violet-500 to-purple-500' },
  appointment: { icon: ConciergeBell, tile: 'from-teal-500 to-emerald-500' },
  banquet: { icon: PartyPopper, tile: 'from-rose-500 to-pink-600' },
}

/** Open-ticket status → the mock's badge language (Waiting / Ready / …). */
function queueBadge(status: string): { label: string; cls: string } {
  if (status === 'ready') return { label: 'Ready', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' }
  if (status === 'served') return { label: 'Served', cls: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300' }
  return { label: 'Waiting', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' }
}

/* ── Category visuals (mock uses food photography; we use soft gradient
 *    tiles + line icons so every item renders consistently w/o photos) ── */

const CATEGORY_KEYWORDS: Array<[string, { icon: React.ElementType; tile: string }]> = [
  ['breakfast', { icon: Croissant, tile: 'from-amber-400 to-orange-500' }],
  ['coffee', { icon: Coffee, tile: 'from-stone-400 to-amber-600' }],
  ['tea', { icon: Coffee, tile: 'from-lime-500 to-emerald-600' }],
  ['bever', { icon: Coffee, tile: 'from-sky-400 to-blue-500' }],
  ['juice', { icon: Coffee, tile: 'from-orange-400 to-rose-500' }],
  ['main', { icon: Beef, tile: 'from-rose-400 to-red-500' }],
  ['rice', { icon: UtensilsCrossed, tile: 'from-orange-400 to-amber-600' }],
  ['noodle', { icon: UtensilsCrossed, tile: 'from-yellow-400 to-orange-500' }],
  ['momo', { icon: UtensilsCrossed, tile: 'from-red-400 to-rose-600' }],
  ['side', { icon: Salad, tile: 'from-emerald-400 to-teal-500' }],
  ['salad', { icon: Salad, tile: 'from-green-400 to-emerald-500' }],
  ['soup', { icon: Soup, tile: 'from-amber-300 to-yellow-500' }],
  ['appet', { icon: Sandwich, tile: 'from-teal-400 to-cyan-600' }],
  ['starter', { icon: Sandwich, tile: 'from-cyan-400 to-sky-500' }],
  ['dessert', { icon: CakeSlice, tile: 'from-pink-400 to-rose-500' }],
  ['cake', { icon: CakeSlice, tile: 'from-fuchsia-400 to-pink-600' }],
  ['ice', { icon: CakeSlice, tile: 'from-sky-300 to-indigo-400' }],
  ['fish', { icon: Fish, tile: 'from-cyan-400 to-blue-500' }],
  ['sea', { icon: Fish, tile: 'from-blue-400 to-indigo-500' }],
  ['pizza', { icon: Pizza, tile: 'from-red-400 to-orange-500' }],
  ['cocktail', { icon: Martini, tile: 'from-violet-400 to-fuchsia-500' }],
  ['drink', { icon: Martini, tile: 'from-purple-400 to-violet-600' }],
  ['bar', { icon: Martini, tile: 'from-indigo-400 to-purple-600' }],
]

const CATEGORY_FALLBACKS: Array<{ icon: React.ElementType; tile: string }> = [
  { icon: UtensilsCrossed, tile: 'from-blue-400 to-indigo-500' },
  { icon: ChefHat, tile: 'from-emerald-400 to-teal-500' },
  { icon: Coffee, tile: 'from-amber-400 to-orange-500' },
  { icon: CakeSlice, tile: 'from-rose-400 to-pink-500' },
  { icon: Salad, tile: 'from-lime-400 to-green-500' },
  { icon: Soup, tile: 'from-orange-300 to-amber-500' },
]

function categoryMeta(name: string): { icon: React.ElementType; tile: string } {
  const lower = name.toLowerCase()
  for (const [kw, meta] of CATEGORY_KEYWORDS) {
    if (lower.includes(kw)) return meta
  }
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  return CATEGORY_FALLBACKS[hash % CATEGORY_FALLBACKS.length]
}

/** Stable per-line cart identity — same item + same modifier set = same
 *  line (see cartLineKey). Defensive fallback derives the key for any line
 *  constructed without one; every construction site stamps it explicitly. */
function lineId(l: CartLine): string {
  return l.key ?? cartLineKey(l.menuItemId, l.modifiers)
}

/** Canonical modifier-set JSON (sorted by name, then delta) — the same
 *  options picked in a different group order still compare equal. Used by
 *  the MERGED order-row grouping (user request: one row per item). */
function normModKey(mods?: { name: string; priceDelta: number }[] | null): string {
  if (!mods || mods.length === 0) return ''
  return JSON.stringify(
    [...mods]
      .map((m) => ({ name: m.name, priceDelta: m.priceDelta }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.priceDelta - b.priceDelta),
  )
}

/** MERGED order-row shape (user request: merge the separated order lines)
 *  — every saved OrderItem + unsent cart line that shares the identity
 *  (item + notes + modifier set + unit price) collapses into ONE row:
 *  `serverLines` sum their quantity, `cartLines` ride along as a pending
 *  "+N new" on the same row instead of a separate dashed card. */
interface MergedRow {
  key: string
  serverLines: PosOrderItem[]
  cartLines: CartLine[]
  name: string
  unitPrice: number
  notes?: string | null
  modifiers?: { name: string; priceDelta: number }[] | null
  displayName?: string | null
  isOpenOrder?: boolean
}

/** Sold-out / stock gate reason → badge + toast language. */
function blockedItemLabel(reason: 'unavailable' | 'sold_out' | 'out_of_stock'): string {
  if (reason === 'sold_out') return 'Sold out'
  if (reason === 'out_of_stock') return 'Out of stock'
  return 'Unavailable'
}

/**
 * Menu-card photo thumbnail — the item's uploaded image with a graceful
 * fallback: no URL or a broken link renders nothing, so the card keeps its
 * gradient-icon layout (touch) / compact text layout (standard). `full`
 * tiles fill the touch-mode tile behind the badges.
 */
function ItemThumb({ url, full, alt }: { url: string | null | undefined; full: boolean; alt: string }) {
  const [broken, setBroken] = React.useState(false)
  if (!url || broken) return null
  return (
    <img
      src={url}
      alt={alt}
      loading="lazy"
      onError={() => setBroken(true)}
      className={cn(
        'bg-muted object-cover',
        full ? 'absolute inset-0 size-full' : 'h-14 w-full rounded-lg',
      )}
    />
  )
}

/**
 * Qty box — plus/minus steppers around a DIRECT-TYPEABLE input (user
 * request: arrange the quantity by typing OR stepping). The input keeps
 * its own draft while focused and commits once on blur / Enter, so server
 * items fire a single mutation and cart lines settle one edit.
 */
function QtyBox({
  value,
  disabled,
  allowZero,
  onCommit,
  label,
}: {
  value: number
  disabled?: boolean
  /** cart lines: stepping to 0 removes the line */
  allowZero?: boolean
  onCommit: (n: number) => void
  label: string
}) {
  const [text, setText] = React.useState(String(value))
  const [focused, setFocused] = React.useState(false)
  // follow external changes (steppers, realtime updates) while not editing
  React.useEffect(() => {
    if (!focused) setText(String(value))
  }, [value, focused])
  const min = allowZero ? 0 : 1
  const clamp = (n: number) => Math.max(min, Math.min(9999, n))
  function commit() {
    const n = clamp(Math.floor(Number(text.replace(/\D/g, '')) || 0))
    setText(String(n))
    if (n !== value) onCommit(n)
  }
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        className="flex size-6.5 items-center justify-center rounded-full bg-muted transition-colors hover:bg-muted/70 disabled:opacity-40"
        aria-label={`Reduce ${label}`}
        disabled={disabled || value <= min}
        onClick={() => onCommit(clamp(value - 1))}
      >
        <Minus className="size-3" />
      </button>
      <input
        type="text"
        inputMode="numeric"
        value={text}
        disabled={disabled}
        aria-label={`${label} quantity`}
        onChange={(e) => setText(e.target.value.replace(/\D/g, '').slice(0, 4))}
        onFocus={(e) => { setFocused(true); e.target.select() }}
        onBlur={() => { setFocused(false); commit() }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
        className="h-7 w-10 rounded-md border border-border bg-card text-center text-xs font-bold tabular-nums text-foreground focus-visible:border-blue-500/40 focus-visible:ring-blue-500/20"
      />
      <button
        type="button"
        className="flex size-6.5 items-center justify-center rounded-full bg-muted transition-colors hover:bg-muted/70 disabled:opacity-40"
        aria-label={`Add ${label}`}
        disabled={disabled || value >= 9999}
        onClick={() => onCommit(clamp(value + 1))}
      >
        <Plus className="size-3.5" />
      </button>
    </div>
  )
}

/**
 * Item-card stepper (user request): a JOINED three-segment bar on every menu
 * card — "−" (violet) on the left, the quantity digit in the middle (DIRECTLY
 * TYPEABLE — commit on blur / Enter, the draft lives only while focused), and
 * a green "+" on the right. One fluid control, usable at any card width
 * (phone grid → desktop grid); 44px touch targets on phones, 36px on desktop.
 */
function ItemCardStepper({
  name,
  qty,
  disabled,
  onMinus,
  onPlus,
  onSetTotal,
}: {
  name: string
  /** item's TOTAL quantity across its cart lines */
  qty: number
  disabled?: boolean
  onMinus: () => void
  onPlus: () => void
  onSetTotal: (n: number) => void
}) {
  const [text, setText] = React.useState(String(qty))
  const [focused, setFocused] = React.useState(false)
  // follow external changes (steppers, ticket loads, realtime) while not editing
  React.useEffect(() => {
    if (!focused) setText(String(qty))
  }, [qty, focused])

  function commit() {
    const digits = text.replace(/\D/g, '')
    // an EMPTY draft is no intent — revert to the current quantity instead
    // of accidentally wiping the item off the ticket
    if (digits === '') {
      setText(String(qty))
      return
    }
    const n = Math.max(0, Math.min(9999, Math.floor(Number(digits))))
    setText(String(n))
    if (n !== qty) onSetTotal(n)
  }

  return (
    <div className="mx-auto mt-1.5 flex w-fit items-stretch overflow-hidden rounded-lg border border-border bg-card">
      {/* left — minus (solid violet fill) */}
      <button
        type="button"
        className="flex h-11 w-11 shrink-0 items-center justify-center border-r border-border bg-violet-600 text-white transition-colors hover:bg-violet-500 disabled:opacity-40 sm:h-9 sm:w-9"
        aria-label={`Reduce ${name}`}
        disabled={disabled || qty <= 0}
        onClick={onMinus}
      >
        <Minus className="size-3.5" />
      </button>
      {/* middle — the typeable quantity digit */}
      <input
        type="text"
        inputMode="numeric"
        value={text}
        disabled={disabled}
        aria-label={`${name} quantity`}
        onChange={(e) => setText(e.target.value.replace(/\D/g, '').slice(0, 4))}
        onFocus={(e) => { setFocused(true); e.target.select() }}
        onBlur={() => { setFocused(false); commit() }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
        className="h-11 w-12 min-w-0 bg-card text-center text-[13px] font-bold tabular-nums text-foreground outline-none focus-visible:bg-muted/30 sm:h-9"
      />
      {/* right — plus (solid green fill — the add emphasis) */}
      <button
        type="button"
        className="flex h-11 w-11 shrink-0 items-center justify-center border-l border-border bg-green-600 text-white transition-colors hover:bg-green-500 disabled:opacity-40 sm:h-9 sm:w-9"
        aria-label={`Add ${name}`}
        disabled={disabled}
        onClick={onPlus}
      >
        <Plus className="size-4" />
      </button>
    </div>
  )
}

/**
 * Annotate the outlet's PosTable rows with live occupancy (open orders) and
 * today's bookings; when the outlet has no PosTable rows, derive numbers
 * 1–12 plus any occupied table so the selector always has options.
 * Duplicate numbers per outlet are collapsed (legacy double-seeded floor
 * plans) — the Table Number Select feeds Radix Select, which breaks
 * selection outright when two options share the same value.
 *
 * AUDIT RECONCILIATION — open orders and bookings can sit at table numbers
 * that have no PosTable row (legacy floor plans, transfers to higher
 * numbers, outlets that were never seeded). The Orders page's "Floor
 * status" derives those tables from the ORDER feed, so every occupied or
 * reserved number is unioned in here as a derived row — the terminal's
 * left column and the audit view can never disagree on the table count.
 */
/** Arriving window for a today booking (user request): inside it the table
 *  card blinks (resv-arriving) and counts down — the cashier cannot miss
 *  a commitment coming near its time. The commitment stands for the whole
 *  booked slot, so the card stays lit once the time is due too. */
const RESV_ARRIVING_MS = 60 * 60 * 1000

/** "Forcefully Take Table" grace window (user request): once the booked
 *  time is this many minutes OVERDUE and the guest still has not been
 *  seated, staff can take the committed table back for other guests
 *  (the booking flips to no-show and the table releases). Before the
 *  window the card + popup only show the red overdue alert. The server
 *  re-checks the same gate on the force_take_table action.
 *  The force-take BUTTON itself lives ONLY in the double-click booking
 *  popup's More menu (user request) — never on the floor card. */
const RESV_FORCE_TAKE_MS = 30 * 60 * 1000

/** Reverse countdown label with SECONDS (user request: "arriving-in
 *  time in minutes with second"): "12m 05s", "45s", "1h 03m" — live,
 *  ticking down every second on the table card. */
function resvCountdownLabel(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  if (total >= 3600) {
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    return `${h}h ${String(m).padStart(2, '0')}m`
  }
  const m = Math.floor(total / 60)
  const s = total % 60
  return m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`
}

/** ── PERF: ticking clock, scoped ──────────────────────────────────────
 *  The terminal used to hold ONE 1-second `nowMs` state in its main
 *  component — every tick re-rendered the ENTIRE ~9,000-line tree (menu
 *  grid, floor, every dialog) at 1Hz: the single biggest lag source on
 *  busy POS devices. Now:
 *   · the main tree only carries a COARSE 30s tick (card blink states —
 *     arriving/overdue — flip at minute boundaries, 30s precision is
 *     plenty);
 *   · second-precision countdowns live in leaf components below that
 *     own their 1s tick privately, and dialogs tick only while OPEN. */
function useNowMs(active: boolean, intervalMs = 1_000): number {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    if (!active) return
    const id = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(id)
  }, [active, intervalMs])
  return now
}

/** Second-precision reservation countdown text — leaf with its OWN 1s
 *  tick; renders nothing outside the arriving window. */
function ResvCountdown({ reservedAt }: { reservedAt: string | Date }) {
  const now = useNowMs(true)
  const ms = new Date(reservedAt).getTime() - now
  if (ms > RESV_ARRIVING_MS) return null
  return (
    <span className="font-bold">
      {ms > 0 ? ` · in ${resvCountdownLabel(ms)}` : ` · due ${resvCountdownLabel(-ms)} ago`}
    </span>
  )
}

/** Date → "YYYY-MM-DDTHH:mm" in LOCAL time (the datetime-local input
 *  format — used by the reservation edit form's seed). */
function toLocalInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function buildLiveTables(
  allTables: PosTable[],
  outletId: string | undefined,
  occupiedByTable: Map<number, PosOrder[]>,
  todayBookedByTable: Map<number, PosReservation>,
): PosTable[] {
  const derivedId = (n: number) => `derived-${outletId ?? 'outlet'}-${n}`
  const derivedRow = (n: number, status: string): PosTable => ({
    id: derivedId(n),
    outletId: outletId ?? '',
    number: n,
    seats: 4,
    zone: null,
    status,
    features: null,
    notes: null,
  })

  const rows: PosTable[] = []
  const seen = new Set<number>()
  for (const t of allTables) {
    if (t.outletId !== outletId || seen.has(t.number)) continue
    seen.add(t.number)
    let status = t.status
    if (occupiedByTable.has(t.number)) status = 'occupied'
    else if (todayBookedByTable.has(t.number)) status = 'reserved'
    // stale 'occupied' (order closed but the row was never released) falls
    // back to open — but a MANUAL 'reserved' flip (Table Layout cycler)
    // STAYS reserved (user request: a reserved table must never read as
    // occupied/open on the card; booking cancel / release clears it)
    else if (status === 'occupied') status = 'available'
    rows.push({ ...t, status })
  }
  // union in occupied / booked numbers that have no PosTable row so the
  // floor plan answers exactly what the Orders audit shows
  for (const n of occupiedByTable.keys()) {
    if (seen.has(n)) continue
    seen.add(n)
    rows.push(derivedRow(n, 'occupied'))
  }
  for (const n of todayBookedByTable.keys()) {
    if (seen.has(n)) continue
    seen.add(n)
    rows.push(derivedRow(n, 'reserved'))
  }
  if (rows.length > 0) return rows.sort((a, b) => a.number - b.number)
  const nums = new Set<number>(Array.from({ length: 12 }, (_, i) => i + 1))
  for (const n of occupiedByTable.keys()) nums.add(n)
  return Array.from(nums)
    .sort((a, b) => a - b)
    .map((n) => derivedRow(
      n,
      occupiedByTable.has(n) ? 'occupied' : todayBookedByTable.has(n) ? 'reserved' : 'available',
    ))
}

export function TerminalView({
  serverName,
}: {
  serverName?: string
}) {
  const { activeProperty } = usePropertyStore()
  const { navigateTo } = useNavigationStore()
  const { user } = useAuthStore()
  const pid = activeProperty?.id
  const { data, isLoading, isError, error, refetch } = useTerminalData(pid)
  const action = usePosAction(pid)
  const settingsAction = useSettingsAction(pid)
  const queryClient = useQueryClient()
  // visual floor map (Table tab "map" view) — the shared floor-plan feed
  // (floors + tables with live open tickets attached); realtime-invalidated
  // through the ['pos', pid] key prefix like every other POS query
  const floorPlan = useFloorPlan(pid)

  const outlets = React.useMemo(() => data?.outlets ?? [], [data])
  const menuItems = React.useMemo(() => data?.menuItems ?? [], [data])
  const openOrders = React.useMemo(() => data?.openOrders ?? [], [data])
  const inHouseGuests = React.useMemo(() => data?.inHouseGuests ?? [], [data])
  const allTables = React.useMemo(() => data?.tables ?? [], [data])
  const allReservations = React.useMemo(() => data?.reservations ?? [], [data])
  const settings = data?.settings
  const waiters = React.useMemo(() => data?.waiters ?? [], [data])
  const deliveryPersons = React.useMemo(() => data?.deliveryPersons ?? [], [data])

  // ── terminal state ──
  const [outletId, setOutletId] = React.useState<string>('')
  // orderType lives in usePosTerminalStore (single source of truth) — the
  // header pills and this terminal stay in sync through it without any
  // effect ping-pong. `setOrderType` is a thin silent-sync helper.
  const orderType = usePosTerminalStore((s) => s.orderType)
  const setOrderType = React.useCallback(
    (t: 'dine_in' | 'room_service' | 'take_away') =>
      usePosTerminalStore.getState().setOrderType(t),
    [],
  )
  const [tableNumber, setTableNumber] = React.useState<number | null>(null)
  const [guest, setGuest] = React.useState<InHouseGuest | null>(null)
  const [guestCount, setGuestCount] = React.useState(2)
  const [cart, setCart] = React.useState<CartLine[]>([])
  const [discountPct, setDiscountPct] = React.useState(0)
  // discount typed as an ABSOLUTE amount (Rs) — kept in lockstep with the %
  // box: editing either derives the other (user request: discount by Amount
  // & % with a Clear Discount control in the subtotal)
  const [discountAmt, setDiscountAmt] = React.useState(0)
  const [activeOrderId, setActiveOrderId] = React.useState<string | null>(null)
  const [payOpen, setPayOpen] = React.useState(false)
  // snapshot of the order being settled — survives resetTicket() so the
  // PaymentSheet can show its success receipt after the terminal resets
  const [payOrder, setPayOrder] = React.useState<PosOrder | null>(null)
  // "Generate Bill" mode (user request): the PaymentSheet opens as the FINAL
  // bill settlement — locked, no going backward; the bill settles on that page
  const [payGenerateBill, setPayGenerateBill] = React.useState(false)
  const [menuMgrOpen, setMenuMgrOpen] = React.useState(false)
  // pre-order guest details captured in Customer Information
  const [preGuestDetails, setPreGuestDetails] = React.useState<GuestDetailsValues | null>(null)
  // ── waiter assigned to the ticket — NEVER auto-selected: starts empty,
  //    the cashier picks from the active roster in the left column ──
  const [waiterName, setWaiterName] = React.useState<string>('')
  // left column — find table / take-away / room-service by number or name
  const [tableSearch, setTableSearch] = React.useState('')
  // Order Details — collapsible VAT / discount / subtotal breakdown
  const [totalsOpen, setTotalsOpen] = React.useState(false)
  // all-orders dialog for one table (double-click / second click opens it)
  const [tableOrdersFor, setTableOrdersFor] = React.useState<number | null>(null)
  /** the reservation whose detail popup is open (user request: double-click
   *  a booked table card → guest details + billing summary + view / edit /
   *  cancel / more). Stores the reservation ID so edits that MOVE the
   *  booking keep the dialog tracking the right record. */
  const [resvDetailId, setResvDetailId] = React.useState<string | null>(null)
  // ALL open orders of the outlet — double-click the Table tab, or click it
  // while already active, to browse every open ticket (tables, take-away,
  // room service) in one list
  const [allOrdersOpen, setAllOrdersOpen] = React.useState(false)
  // landing tab for the All-orders dialog (user request: "All
  // Reservations" opens it on the Reservation page; every open trigger
  // sets it explicitly — ⋯ → All Orders lands on "all", the booking
  // popup's "All Reservations" button lands on "reserved")
  const [allOrdersTab, setAllOrdersTab] = React.useState<'all' | 'open' | 'occupied' | 'reserved' | 'oos'>('all')
  // Table Layout dialog (three-dots menu → Table Layout)
  const [tableLayoutOpen, setTableLayoutOpen] = React.useState(false)
  // quick-add waiter dialog ('+' beside the Waiter picker)
  const [addWaiterDlg, setAddWaiterDlg] = React.useState(false)
  /** CRM Staff profile raised for the last added waiter (user request) —
   *  while set, the Add-waiter dialog shows the profile view instead of
   *  the form. Cleared when the dialog closes. */
  const [waiterProfile, setWaiterProfile] = React.useState<WaiterCrmProfile | null>(null)
  // quick-add delivery person dialog ('+' beside the Delivery Person box)
  const [addDeliveryDlg, setAddDeliveryDlg] = React.useState(false)
  /** CRM profile linked/raised for the last added rider (user request) —
   *  while set, the delivery-person dialog shows the profile view instead
   *  of the search form. Cleared when the dialog closes. */
  const [deliveryProfile, setDeliveryProfile] = React.useState<WaiterCrmProfile | null>(null)
  // take-away rider assigned to the ticket — drafts carry the id with
  // create_order; saved tickets persist it via update_guest
  const [deliveryPersonId, setDeliveryPersonId] = React.useState<string>('')
  // Open Order — manual (ad-hoc) item creation popup with direct punch
  const [manualDlg, setManualDlg] = React.useState(false)
  // Customer Info tab double-click → quick order-type switcher (dine-in /
  // room service / take-away) — user request: double-clicking the tab flips
  // the ticket type immediately without walking up to the header pills;
  // after the switch the terminal AUTO-REDIRECTS to the Table tab (the
  // new type's home panel)
  const [custTypeMenu, setCustTypeMenu] = React.useState(false)
  // Table tab double-click → order-type switcher + a one-line row of every
  // RUNNING table/ticket at this outlet (user request: removed the old
  // double-click → all-orders dialog; the ⋯ menu keeps "All Orders")
  const [tableTypeMenu, setTableTypeMenu] = React.useState(false)
  // ── pre-order setup popup (user request) — the FIRST step of a new
  //    ticket: BEFORE any items go in, the cashier assigns the ticket's
  //    context in one dialog — dine-in → waiter + pax (opens when an
  //    available table is picked), room service → room/guest + assigned
  //    waiter (opens when the TYPE is chosen / a new ticket starts — the
  //    same one-popup logic as take-away, user request — and when a
  //    room/guest is picked from the Customer Info tab), take-away →
  //    delivery person + customer name/phone/address (opens when a
  //    take-away ticket starts). Cancel keeps the terminal usable — the
  //    context strip glow and the punch guard still guide afterwards. ──
  const [preSetup, setPreSetup] = React.useState<PreSetupMode | null>(null)
  // the dine-in pre-setup popup's OPENING tab (user request): 'tables' —
  // a picked table's waiter/pax setup; 'resv' — the Table tab's ⋯
  // "Book Reservation" entry opens the popup STRAIGHT on the Table
  // Reservation tab, no table pick needed first.
  const [preSetupTab, setPreSetupTab] = React.useState<'tables' | 'resv'>('tables')
  // ── PERF: COARSE 30s clock for the main tree ──
  // The card blink states (arriving / due-now) flip at minute-scale
  // boundaries; the second-precision "in 12m 05s" countdowns moved into
  // leaf components (ResvCountdown / dialog-internal ticks) so this
  // 30s tick — not the old 1s one — is all the full tree needs. That's
  // a 30× cut in full-tree re-renders on busy POS devices.
  const [nowMs, setNowMs] = React.useState(() => Date.now())
  React.useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000)
    return () => window.clearInterval(id)
  }, [])

  // ── dialog state ──
  // ⋯-menu "Guest details & notes" popup — the full Customer Info field
  // set as a dialog (user request), so every option stays reachable even
  // while the table column is expanded (the inline panel hides then)
  const [custInfoDlg, setCustInfoDlg] = React.useState(false)
  const [transferDlg, setTransferDlg] = React.useState(false)
  const [splitDlg, setSplitDlg] = React.useState(false)
  const [mergeDlg, setMergeDlg] = React.useState(false)
  const [compDlg, setCompDlg] = React.useState(false)
  const [cancelOrderDlg, setCancelOrderDlg] = React.useState(false)
  const [cancelItem, setCancelItem] = React.useState<PosOrderItem | null>(null)
  // cart-line rename — unsent lines only (punched items rename their bill
  // label instead — see renameDlg below); the pencil opens a small dialog
  const [renameCartLine, setRenameCartLine] = React.useState<CartLine | null>(null)
  const [renameCartValue, setRenameCartValue] = React.useState('')
  // modifier picker — the item whose ModifierDialog is open (tapping an
  // item with modifier groups configures the line before it lands in the
  // cart; the chosen set becomes part of the line's identity)
  const [modifierItem, setModifierItem] = React.useState<PosMenuItem | null>(null)
  // bill-name rename of PUNCHED lines (Edit Item Name — user request: the
  // rename function was missing): the pencil opens the Rename dialog, the
  // invoice prints the new label, KOT/BOT keep the kitchen name
  const [renameDlg, setRenameDlg] = React.useState(false)
  const [renameFocus, setRenameFocus] = React.useState<string | null>(null)

  const [billPrint, setBillPrint] = React.useState<{
    open: boolean
    mode: 'bill' | 'kot' | 'cancel_kot'
    orderId: string | null
    snapshot: PosOrder | null
    /** cancellation payload — drives the cancel_kot preview (user request) */
    cancelInfo?: CancelKotInfo | null
  }>({ open: false, mode: 'bill', orderId: null, snapshot: null })

  const orderSectionRef = React.useRef<HTMLElement | null>(null)

  // ── mobile order bar — visibility rules (user request) ──
  // The bar shows ONLY once a ticket context is open — the canonical
  // gesture being a TABLE CLICK (empty table → draft, occupied table →
  // its newest bill loaded; picking a running TA/RS ticket counts the
  // same way). With no ticket there is nothing to pay, so the bar stays
  // unmounted no matter how far the cashier scrolls. While a ticket IS
  // open the bar rides the viewport bottom so the total + the primary
  // action stay within thumb reach — EXCEPT at the bottom of the page,
  // where the Order Details panel already carries the full total and
  // its own bottom action row (Generate Bill + Confirm Payment), so the
  // compact bar is redundant; unmounting it there also ends the flow
  // flush at the content (no dead band). Near-bottom detection uses
  // hysteresis — hide once ≤ 72px of document remain below the fold
  // (≈ the bar's own flow height, right when that action row is fully
  // on screen),
  // show again past 140px — a band wide enough that neither the flicker
  // around the threshold nor the small scroll clamp the unmount causes
  // can oscillate the state. rAF-throttled passive listeners, with a
  // resize re-check for rotation. ≥lg never scrolls (locked shell): the
  // remaining distance stays ≈0 → hidden state, and the bar is
  // lg:hidden regardless.
  const [barNearBottom, setBarNearBottom] = React.useState(false)
  React.useEffect(() => {
    let raf = 0
    const onScroll = () => {
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        const doc = document.documentElement
        const remaining = doc.scrollHeight - window.scrollY - window.innerHeight
        setBarNearBottom((near) => (near ? remaining <= 140 : remaining <= 72))
      })
    }
    onScroll() // sync with restored scroll position on mount
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [])

  // ── left column — Table / Customer Info tabs ──
  type LeftTab = 'table' | 'customer'
  const [leftTab, setLeftTab] = React.useState<LeftTab>('table')
  // extended customer info captured in the Customer Info tab (pre-order)
  const [customerAddress, setCustomerAddress] = React.useState('')
  const [customerPanVat, setCustomerPanVat] = React.useState('')
  const [companyId, setCompanyId] = React.useState('')
  // ── edit buffer for a SAVED ticket — the cashier types into a local
  //    buffer and the commit fires on blur (update_guest). The buffer is
  //    NOT dropped on blur: it clears when the server value catches up
  //    (the ticket's updatedAt stamp changes), so a slow or failed save
  //    keeps the typed text on screen next to the error toast instead of
  //    silently reverting. Unsent tickets skip the buffer entirely —
  //    their keystrokes land straight in the draft that travels with the
  //    create_order payload, so every field reacts live. ──
  const [custBuffer, setCustBuffer] = React.useState<Record<string, string>>({})
  // ⑩ Form Validation — inline per-field errors for the Customer Info tab
  // (name / phone / address); cleared per field as the cashier types
  const [custErrors, setCustErrors] = React.useState<Partial<Record<string, string>>>({})
  // reset the buffer when the underlying ticket changes — React's
  // "adjust state during rendering" pattern (no effect needed)
  const custStamp = activeOrderId ?? 'draft'
  const [custStampApplied, setCustStampApplied] = React.useState(custStamp)
  if (custStampApplied !== custStamp) {
    setCustStampApplied(custStamp)
    setCustBuffer({})
    setCustErrors({})
  }
  // ── buffered qty edits on a PUNCHED ticket's lines — committed with the
  //    "Update Order" button (user request: modifications surface Update
  //    Order; nothing hits the kitchen until then) ──
  const [pendingQtyEdits, setPendingQtyEdits] = React.useState<Record<string, number>>({})

  // ── left column dialogs ──
  const [mergeTablesDlg, setMergeTablesDlg] = React.useState(false)
  const [createCompanyDlg, setCreateCompanyDlg] = React.useState(false)
  // prefill for the create-company dialog — carried from the company
  // search (a numeric query prefills the PAN field, anything else the name)
  const [createCompanyPrefill, setCreateCompanyPrefill] = React.useState<{ name?: string; panVatNo?: string }>({})

  const companies = data?.companies ?? []

  const outlet: PosOutlet | undefined = outlets.find((o) => o.id === outletId) ?? outlets[0]
  const outletMenu = menuItems.filter((m) => m.outletId === outlet?.id)
  // effective menu price for the ACTIVE outlet + order type — outlet /
  // service-type overrides (room-service pricing etc.) resolve HERE, so
  // the grid card, the modifier dialog and the cart all charge the same
  // unit price the server recomputes authoritatively on punch. Items with
  // no overrides price exactly at the base (zero visual change).
  const effItemPrice = React.useCallback(
    (m: PosMenuItem) => effectivePrice(m.price, m.priceOverrides, outlet?.id ?? '', orderType),
    [outlet?.id, orderType],
  )
  // ── floor-map view state — '__auto__' = the outlet's first floor (re-picked
  //    whenever the outlet changes, via the render-time adjustment below),
  //    '__none__' = the unassigned pool; the plan auto-fits the table
  //    content to the (widened) column width at zoom 1
  const [mapFloorSel, setMapFloorSel] = React.useState<string>('__auto__')
  // default 1 = "fit" — the plan auto-scales the table content to the
  // column width (see ThreeDFloorPlan's AUTO-FIT), so the floor opens
  // fully visible; the ⋯ menu steps above/below it
  const [mapZoom, setMapZoom] = React.useState(1)
  // reset the floor pick when the outlet changes (state adjustment during
  // render — no effect, no extra paint); the cards-mode floor filter
  // followed the same reset (its floor ids were outlet-scoped)
  const [mapFloorOutlet, setMapFloorOutlet] = React.useState<string | undefined>(undefined)
  if (mapFloorOutlet !== outlet?.id) {
    setMapFloorOutlet(outlet?.id)
    setMapFloorSel('__auto__')
  }
  // curated categories — manual (Open Order) items live in the 'Custom'
  // bucket which stays OUT of the menu rail/grid (search-only) so the
  // cashier's ad-hoc entries never pollute the menu
  const categories = React.useMemo(
    () => Array.from(new Set(outletMenu.map((m) => m.category).filter((c) => c !== 'Custom'))).sort(),
    [outletMenu],
  )
  const [category, setCategory] = React.useState<string>('')
  const [search, setSearch] = React.useState('')
  // '' = no category picked → the mock's default "Most Ordered" grid shows
  // every item; picking a chip narrows the grid to that category
  const activeCategory = category
  // "Search anything" searches the whole outlet menu; category filter only
  // applies while not searching (mock's search implies global). Manual
  // ('Custom') items are reachable through search only.
  // PERF: memoized — this filter (with toLowerCase per item) used to run
  // on EVERY render of the 9k-line tree (every keystroke AND every poll /
  // tick); with a stable search/category it now only recomputes when the
  // outlet menu, the search box or the category pick actually changes.
  const searchLower = React.useMemo(() => search.trim().toLowerCase(), [search])
  const visibleMenu = React.useMemo(() => outletMenu.filter((m) => {
    if (m.category === 'Custom') {
      return searchLower.length > 0 && m.name.toLowerCase().includes(searchLower)
    }
    return (
      (!search ? m.category === activeCategory || !activeCategory : true) &&
      m.name.toLowerCase().includes(searchLower)
    )
  }), [outletMenu, search, searchLower, activeCategory])
  const curatedMenuCount = React.useMemo(
    () => outletMenu.filter((m) => m.category !== 'Custom').length,
    [outletMenu],
  )

  const activeOrder = activeOrderId ? openOrders.find((o) => o.id === activeOrderId) ?? null : null
  // Guard the reset effect below: right after sendOrder() the React Query
  // cache is still stale (the created order isn't in `openOrders` yet), so
  // without this grace window the effect would immediately clear the ticket.
  const resetGuardRef = React.useRef(0)

  // ── live outlet context — every derivation is memoized so the toolbar
  //     registration effect (and the table rail) get STABLE identities;
  //     un-memoized arrays/maps would re-fire that effect on every render ──
  const outletOrders = React.useMemo(
    () => openOrders.filter((o) => o.outletId === outlet?.id),
    [openOrders, outlet],
  )
  // a table can hold SEVERAL open bills (split bills kept on the same table)
  // — one entry per table so the picker shows the count and opens the newest
  const { occupiedByTable, roomServiceByReservation } = React.useMemo(() => {
    const occupied = new Map<number, PosOrder[]>()
    const byReservation = new Map<string, PosOrder>()
    for (const o of outletOrders) {
      if (o.orderType === 'dine_in' && o.tableNumber != null) {
        const list = occupied.get(o.tableNumber) ?? []
        list.push(o)
        occupied.set(o.tableNumber, list)
      }
      if (o.reservationId) byReservation.set(o.reservationId, o)
    }
    return { occupiedByTable: occupied, roomServiceByReservation: byReservation }
  }, [outletOrders])

  // Running tickets of the ACTIVE order type (user request): when the
  // terminal is flipped to Room Service or Take-away, the Table tab (and
  // the double-click switcher's RUNNING row) lists ONLY that type's
  // occupied tickets — dine-in keeps its floor plan. Oldest first so the
  // take-away count numbers (TA 1, TA 2, …) run chronologically.
  const runningTypeOrders = React.useMemo(
    () =>
      outletOrders
        .filter((o) => o.orderType === orderType)
        .slice()
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [outletOrders, orderType],
  )

  const startOfTodayMs = React.useMemo(() => {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    return d.getTime()
  }, [])
  const outletReservations = React.useMemo(
    () => allReservations.filter((r) => r.outletId === outlet?.id),
    [allReservations, outlet],
  )
  const todayBookedByTable = React.useMemo(() => {
    const map = new Map<number, PosReservation>()
    for (const r of outletReservations) {
      if (
        r.status === 'booked' &&
        r.tableNumber != null &&
        new Date(r.reservedAt).getTime() >= startOfTodayMs
      ) {
        map.set(r.tableNumber, r)
      }
    }
    return map
  }, [outletReservations, startOfTodayMs])
  // upcoming bookings for the outlet, soonest first — shown under the table
  // picker so the cashier sees the day's reservations at a glance
  const todayUpcoming = React.useMemo(
    () => outletReservations
      .filter((r) => r.status === 'booked' && new Date(r.reservedAt).getTime() >= startOfTodayMs)
      .sort((a, b) => new Date(a.reservedAt).getTime() - new Date(b.reservedAt).getTime()),
    [outletReservations, startOfTodayMs],
  )
  // EVERY today booking for the outlet, every status — the "All
  // Reservations" list (user request) answers booked AND seated AND
  // resolved bookings, unlike todayUpcoming which tracks live commitments
  const todayAllReservations = React.useMemo(
    () => outletReservations
      .filter((r) => new Date(r.reservedAt).getTime() >= startOfTodayMs)
      .sort((a, b) => new Date(a.reservedAt).getTime() - new Date(b.reservedAt).getTime()),
    [outletReservations, startOfTodayMs],
  )
  // SEATED bookings by table (user request: "Re. Occupied") — an occupied
  // table whose party came through a reservation keeps its booking
  // identity on the card: an all-violet card with a "Re. Occupied" chip
  // and the booking guest line, instead of a plain amber Occupied.
  // Latest wins when several seated bookings passed through the table.
  const seatedResvByTable = React.useMemo(() => {
    const map = new Map<number, PosReservation>()
    for (const r of todayAllReservations) {
      if (r.status === 'seated' && r.tableNumber != null) {
        const prev = map.get(r.tableNumber)
        if (!prev || new Date(r.reservedAt).getTime() >= new Date(prev.reservedAt).getTime()) {
          map.set(r.tableNumber, r)
        }
      }
    }
    return map
  }, [todayAllReservations])

  /**
   * Live tables for the outlet — PosTable rows annotated with live
   * occupancy from open orders and today's bookings. Falls back to numbers
   * 1–12 plus any occupied table when the outlet has no PosTable rows.
   */
  const liveTables = React.useMemo(
    () => buildLiveTables(allTables, outlet?.id, occupiedByTable, todayBookedByTable),
    [allTables, outlet, occupiedByTable, todayBookedByTable],
  )
  const mergeCandidates = React.useMemo(
    () => outletOrders.filter((o) => o.id !== activeOrder?.id),
    [outletOrders, activeOrder],
  )

  // ── table-card floor stats ──
  const occupiedTableCount = Array.from(occupiedByTable.keys()).length
  const reservedTableCount = liveTables.filter(
    (t) => !occupiedByTable.has(t.number) && (todayBookedByTable.has(t.number) || t.status === 'reserved'),
  ).length
  // Table-tab badge — counts EXACTLY what the tab lists for the ACTIVE order
  // type (user request): dine-in keeps its occupied-table count, but after a
  // switch to Room Service / Take-away the badge carries THAT type's running
  // tickets instead — the old always-occupied-tables count was misleading
  // (e.g. "4" from dine-in tables while the tab listed one room-service
  // ticket).
  const tableTabBadgeCount = orderType === 'dine_in' ? occupiedTableCount : runningTypeOrders.length

  const activeCompanyId = activeOrder ? activeOrder.companyId ?? '' : companyId
  const activeCompany = companies.find((c) => c.id === activeCompanyId)

  // ── user-wise default outlet — POS Settings → Terminal preferences.
  //    Applied once per mount AND live whenever the preference changes
  //    (Settings' picker / this terminal's outlet select both fire
  //    'pos-prefs-changed'): the saved outlet wins when it still exists,
  //    otherwise the property's first outlet. ──
  const prefOutletApplied = React.useRef(false)
  React.useEffect(() => {
    const apply = () => {
      const pref = getPosPrefs(user?.id).defaultOutletId
      if (pref && outlets.some((o) => o.id === pref)) setOutletId(pref)
      else if (outlets.length > 0) {
        // no saved preference — land on the dining outlet when one exists
        // (outlet order is createdAt-based and can shift after a re-seed)
        setOutletId((outlets.find((o) => o.type === 'restaurant') ?? outlets[0]).id)
      }
    }
    if (outlets.length > 0 && !prefOutletApplied.current) {
      prefOutletApplied.current = true
      apply()
    }
    // keep the terminal's outlet in step when the pref is edited elsewhere
    window.addEventListener('pos-prefs-changed', apply)
    return () => window.removeEventListener('pos-prefs-changed', apply)
  }, [outlets, user?.id])

  /** Outlet picked in the Menu List — becomes this user's default. */
  function pickOutlet(v: string) {
    setOutletId(v)
    setCategory('')
    resetTicket()
    setPosPrefs(user?.id, { defaultOutletId: v })
  }

  // ── menu icon density (user request) — touch screens show category/item
  //    icons, non-touch screens hide them for a compact text layout. The
  //    preference is per user per device (Menu List ⋯ menu / POS Settings)
  //    and applies live through the 'pos-prefs-changed' event. ──
  // ── Admin Display toggles (Admin Panel → Display) come first — property-
  //    wide gates that hide visual features when the admin disables them.
  //    Defaults are ON (undefined = enabled for pre-toggle stores). ──
  const displayFloorMapView = useSettingsStore((s) => s.settings.displayPosFloorMapView) !== false
  const displayItemIcons = useSettingsStore((s) => s.settings.displayPosItemIcons) !== false
  // Admin Panel → Display → POS → Floor plan legend / Guest names on tables
  const displayFloorLegend = useSettingsStore((s) => s.settings.displayFloorLegend) !== false
  const displayGuestNames = useSettingsStore((s) => s.settings.displayTableGuestNames) !== false

  const [iconStyle, setIconStyle] = React.useState<PosIconStyle>('auto')
  React.useEffect(() => {
    const apply = () => setIconStyle(getPosPrefs(user?.id).iconStyle)
    apply()
    window.addEventListener('pos-prefs-changed', apply)
    return () => window.removeEventListener('pos-prefs-changed', apply)
  }, [user?.id])
  const showIcons = displayItemIcons && resolveShowIcons(iconStyle)
  /** Save the icon density from the Menu List ⋯ menu (live-applies). */
  function pickIconStyle(v: PosIconStyle) {
    setPosPrefs(user?.id, { iconStyle: v })
    setIconStyle(v)
  }

  // ── Table tab floor view — occupancy CARDS vs the visual MAP (dine-in).
  //    Per-user device preference, same pattern as the icon density: the
  //    terminal reads it live through 'pos-prefs-changed' so the ⋯-style
  //    toggle applies instantly and survives reloads. ──
  const [tableView, setTableView] = React.useState<PosTableView>('cards')
  React.useEffect(() => {
    const apply = () => setTableView(getPosPrefs(user?.id).tableView)
    apply()
    window.addEventListener('pos-prefs-changed', apply)
    return () => window.removeEventListener('pos-prefs-changed', apply)
  }, [user?.id])
  // the admin switch wins — when the floor map is disabled property-wide the
  // terminal falls back to the card grid whatever the user preference says
  const effTableView: PosTableView = displayFloorMapView ? tableView : 'cards'
  function pickTableView(v: PosTableView) {
    setPosPrefs(user?.id, { tableView: v })
    setTableView(v)
  }

  // ── Menu List category rail — the hamburger in front of the search box
  //    collapses/expands the categories (rail on ≥sm, chip row on phones).
  //    Per-user device preference, same live-apply pattern; the ⋯ menu
  //    carries the same switch so it works from there too. ──
  const [menuCatHidden, setMenuCatHidden] = React.useState(false)
  React.useEffect(() => {
    const apply = () => setMenuCatHidden(getPosPrefs(user?.id).menuCategoriesHidden)
    apply()
    window.addEventListener('pos-prefs-changed', apply)
    return () => window.removeEventListener('pos-prefs-changed', apply)
  }, [user?.id])
  function toggleMenuCategories(force?: boolean) {
    const next = force ?? !menuCatHidden
    setPosPrefs(user?.id, { menuCategoriesHidden: next })
    setMenuCatHidden(next)
  }

  // ── Terminal LEFT column (Table / Customer Info) — the hamburger in
  //    front of the menu search box collapses the whole column so the
  //    Menu List + Order Details get the full width (user request: more
  //    space while taking orders). While collapsed: the "New ticket"
  //    header button opens a WIDE pick-a-table popup (dine-in), table
  //    changes run through the same popup, and the right column carries
  //    the guest-details section so customer info stays reachable. ──
  const [tableColHidden, setTableColHidden] = React.useState(false)
  React.useEffect(() => {
    const apply = () => setTableColHidden(getPosPrefs(user?.id).tableColumnHidden)
    apply()
    window.addEventListener('pos-prefs-changed', apply)
    return () => window.removeEventListener('pos-prefs-changed', apply)
  }, [user?.id])
  /** toggle helper — shared by the hamburger and the ⋯ menu entry. */
  function toggleTableColumn(force?: boolean) {
    const next = force ?? !tableColHidden
    setPosPrefs(user?.id, { tableColumnHidden: next })
    setTableColHidden(next)
    // expanding again brings the Table tab straight back (nothing is lost —
    // the draft/loaded ticket state lives outside the column)
    if (!next) setLeftTab('table')
  }

  // ── wide "pick a table" popup — the collapsed column's table picker.
  //    Dine-in only; opened by the header "New ticket" (auto, when the
  //    column is collapsed), by the right column's table chip, or from the
  //    ⋯ ticket menu. Occupied tables load their ticket; a free table moves
  //    the LOADED ticket (transfer) or starts a new one (pre-order setup). ──
  const [tablePickerOpen, setTablePickerOpen] = React.useState(false)
  const [tablePickerQuery, setTablePickerQuery] = React.useState('')

  // ── right-column "Guest details & notes" panel (user request) — the
  //    Customer Info tab's mirror in the Order Details column, so every
  //    customer option stays reachable while the left column is collapsed
  //    for ordering space. Collapsed by default; opens with a pending
  //    buffer only when the user starts typing there. ──
  const [guestPanelOpen, setGuestPanelOpen] = React.useState(false)

  // ── header order-type pills ↔ terminal (usePosTerminalStore) ──
  // The store is the single source of truth for orderType. USER picks from
  // the header pills bump typeChangeSignal — the effect below resets the
  // ticket for the new type. Loading a ticket syncs the type SILENTLY
  // (setOrderType, no signal) so the pills follow without a reset.
  const typeChangeSignal = usePosTerminalStore((s) => s.typeChangeSignal)
  const newTicketSignal = usePosTerminalStore((s) => s.newTicketSignal)

  const lastTypeSignal = React.useRef(typeChangeSignal)
  React.useEffect(() => {
    if (typeChangeSignal === lastTypeSignal.current) return
    lastTypeSignal.current = typeChangeSignal
    resetTicket()
    // EVERY type switch lands on the Table tab (user request — the floor
    // plan is the home panel for dine-in, take-away and room service
    // alike; a switch fired from the Customer Info tab's own switcher
    // auto-redirects here too)
    setLeftTab('table')
    toast.success(`New ${ORDER_TYPE_LABEL[usePosTerminalStore.getState().orderType]} ticket`)
    // a fresh take-away OR room-service ticket opens the pre-order setup
    // popup FIRST (user request: same one-popup logic for both types —
    // take-away → delivery person + customer details, room service →
    // room/guest + assigned waiter) — items come after. Dine-in pops it
    // when the table is picked.
    const nextType = usePosTerminalStore.getState().orderType
    if (nextType === 'take_away' || nextType === 'room_service') {
      setPreSetup(nextType)
    }
  }, [typeChangeSignal])

  /** Customer Info tab double-click switcher — flip the order type on the
   *  spot (dine-in / room service / take-away). Same-type picks just close
   *  the menu; the terminal AUTO-REDIRECTS to the Table tab (user request)
   *  so the new type's floor panel opens right away. */
  function switchTypeFromCustomerTab(t: 'dine_in' | 'room_service' | 'take_away') {
    setCustTypeMenu(false)
    if (orderType === t) return
    usePosTerminalStore.getState().requestOrderType(t)
  }

  /** Table tab double-click switcher — flip the order type; the terminal
   *  resets for the new type and stays on the Table tab (its home panel).
   *  The panel also carries the one-line RUNNING tables row (user
   *  request). */
  function switchTypeFromTableTab(t: 'dine_in' | 'room_service' | 'take_away') {
    setTableTypeMenu(false)
    if (orderType === t) return
    usePosTerminalStore.getState().requestOrderType(t)
  }

  // header "New ticket" button — resets the terminal for a fresh order
  const lastSignal = React.useRef(newTicketSignal)
  React.useEffect(() => {
    if (newTicketSignal === lastSignal.current) return
    lastSignal.current = newTicketSignal
    resetTicket()
    toast.success('New ticket started')
    // the WIDE pick-a-table popup opens for EVERY order type (user
    // request): dine-in picks a table, room service picks a room (or
    // opens its running bill), take-away picks a running ticket or
    // starts a fresh counter number. The type's follow-up (pre-order
    // setup popup) opens behind the pick.
    setTablePickerQuery('')
    setTablePickerOpen(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newTicketSignal])

  // reset when data reloads and the active order closed
  React.useEffect(() => {
    if (
      activeOrderId &&
      Date.now() > resetGuardRef.current &&
      !openOrders.some((o) => o.id === activeOrderId)
    ) {
      setActiveOrderId(null)
      setCart([])
      setDiscountPct(0)
      setDiscountAmt(0)
      setTableNumber(null)
      setGuest(null)
      setPreGuestDetails(null)
    }
  }, [openOrders, activeOrderId])

  const serverItems = activeOrder?.items.filter((i) => i.status !== 'voided') ?? []
  // ── MERGED order rows (user request: "why separate all orders there,
  //    why not merge?") — identical lines (same item + notes + modifier
  //    set + unit price) collapse into ONE row: several saved lines (the
  //    legacy per-punch duplicates) sum their quantity, and matching
  //    UNSENT cart lines fold into the same row as a pending "+N new"
  //    instead of a separate dashed card below. Totals / punch payloads
  //    keep consuming the raw serverItems + cart — only the row LIST
  //    merges. The server merges new punches into existing lines too
  //    (addItemsToOrder), so rows converge to one line per item. ──
  const mergedOrderRows: MergedRow[] = React.useMemo(() => {
    const rows: MergedRow[] = []
    const byKey = new Map<string, MergedRow>()
    const keyOf = (menuItemId: string, notes: string | null | undefined, mods: { name: string; priceDelta: number }[] | null | undefined, price: number) =>
      `${menuItemId}|${(notes ?? '').trim()}|${normModKey(mods)}|${round2(price)}`
    for (const i of serverItems) {
      const k = keyOf(i.menuItemId, i.notes, i.modifiers, i.unitPrice)
      const ex = byKey.get(k)
      if (ex) ex.serverLines.push(i)
      else {
        const row: MergedRow = {
          key: k, serverLines: [i], cartLines: [],
          name: i.name ?? i.menuItemId, unitPrice: i.unitPrice,
          notes: i.notes, modifiers: i.modifiers, displayName: i.displayName, isOpenOrder: i.isOpenOrder,
        }
        byKey.set(k, row)
        rows.push(row)
      }
    }
    for (const l of cart) {
      // matches the saved line only when identity AND price agree (a price
      // override changed between punches → its own row, mirroring the server)
      const k = keyOf(l.menuItemId, l.notes, l.modifiers, l.price)
      const ex = byKey.get(k)
      if (ex) ex.cartLines.push(l)
      else {
        const row: MergedRow = {
          key: k, serverLines: [], cartLines: [l],
          name: l.name, unitPrice: l.price,
          notes: l.notes, modifiers: l.modifiers ?? null, displayName: null, isOpenOrder: l.isOpenOrder,
        }
        byKey.set(k, row)
        rows.push(row)
      }
    }
    return rows
  }, [activeOrder, cart])
  // buffered qty edits (Update Order flow) preview live in the subtotal
  const serverSubtotal = serverItems.reduce((s, i) => {
    const q = pendingQtyEdits[i.id]
    return s + (q !== undefined ? i.unitPrice * q : i.totalPrice)
  }, 0)
  const cartSubtotal = cart.reduce((s, l) => s + l.price * l.quantity, 0)
  const baseSubtotal = round2(serverSubtotal + cartSubtotal)
  // discount — the Amount (Rs) box is the source of truth; the % box derives
  // from it and vice versa (user request: discount by Amount & %)
  const discountAmount = round2(Math.min(discountAmt, baseSubtotal))
  // ⑩ Form Validation — the discount boxes validate inline: % must be
  // 0–100 and the amount ≥ 0. Out-of-range edits are HELD (the old silent
  // clamping is gone) so the error can point at the exact box; the punch /
  // update guards below block sending while either is set.
  const discountPctError =
    discountPct < 0 || discountPct > 100 ? 'Discount % must be between 0 and 100' : undefined
  const discountAmtError = discountAmt < 0 ? 'Discount amount cannot be negative' : undefined
  // cart preview WITHOUT discount — the mock's totals rows compose the
  // whole ticket (server side + cart side) instead
  const totals = cartTotals(cart, 0, settings)
  const shownDiscount = activeOrder
    ? (discountAmt > 0 ? discountAmount : round2(activeOrder.discountAmount ?? 0))
    : discountAmount
  // activeOrder.totalAmount already nets the server-side discount; add the
  // pending delta so the preview tracks the % input before "Apply"
  const grandTotal = round2(
    (activeOrder?.totalAmount ?? 0)
    + totals.net + totals.serviceCharge + totals.tax
    - (shownDiscount - (activeOrder?.discountAmount ?? 0)),
  )
  const itemCount = serverItems.reduce((s, i) => s + i.quantity, 0) + cart.reduce((s, l) => s + l.quantity, 0)
  const busy = action.isPending

  // bill print resolves live from openOrders while the order is still open,
  // falling back to the snapshot taken when the dialog was opened
  const billPrintOrder = billPrint.orderId
    ? openOrders.find((o) => o.id === billPrint.orderId) ?? billPrint.snapshot
    : billPrint.snapshot
  // BillPrint needs the outlet type of the ORDER being printed (bar → BOT),
  // which can differ from the currently selected outlet
  const billPrintOutletType =
    outlets.find((o) => o.id === billPrintOrder?.outletId)?.type ?? outlet?.type

  // ── handlers ──
  function addToCart(item: PosMenuItem) {
    // sold-out / stock gate (kitchen + pantry flags from the terminal feed) —
    // unavailable items stay silent (their grid buttons are disabled), the
    // sold-out / out-of-stock tap explains WHY nothing was added
    const gate = isItemOrderable(item)
    if (!gate.ok) {
      if (gate.reason === 'sold_out' || gate.reason === 'out_of_stock') {
        toast.error(`${item.name} is ${gate.reason === 'sold_out' ? 'sold out' : 'out of stock'} — pick another item`, { duration: 3500 })
      }
      return
    }
    // items with modifier groups configure their line in the picker first —
    // the + button opens the dialog instead of adding directly
    if ((item.modifierGroups ?? []).some((g) => g.options.length > 0)) {
      setModifierItem(item)
      return
    }
    const price = effItemPrice(item)
    const key = cartLineKey(item.id)
    setCart((c) => {
      const existing = c.find((l) => lineId(l) === key)
      if (existing) return c.map((l) => (lineId(l) === key ? { ...l, quantity: l.quantity + 1 } : l))
      return [...c, { key, menuItemId: item.id, name: item.name, price, taxRate: item.taxRate, quantity: 1 }]
    })
  }

  /** Set an item's TOTAL quantity across its cart lines — the commit path
   *  of the item-card stepper's TYPEABLE digit (user request: arrange the
   *  qty by typing it directly on the card).
   *  0 → the item leaves the ticket; N>0 with no lines yet → a fresh plain
   *  line (modifier items still configure in the picker first, exactly like
   *  the + button); with lines already on the ticket the total is
   *  rebalanced walking from the MOST RECENT line backwards — reductions
   *  eat the newest line first (the same line the − button touches) and any
   *  surplus lands on it, so modifier-variant lines survive edits. */
  function setItemTotalQty(item: PosMenuItem, n: number) {
    // same gate as addToCart — sold-out / out-of-stock explain WHY, plain
    // unavailable stays silent (its stepper is disabled)
    const gate = isItemOrderable(item)
    if (!gate.ok) {
      if (gate.reason === 'sold_out' || gate.reason === 'out_of_stock') {
        toast.error(`${item.name} is ${gate.reason === 'sold_out' ? 'sold out' : 'out of stock'} — pick another item`, { duration: 3500 })
      }
      return
    }
    const lines = cart.filter((l) => l.menuItemId === item.id)
    if (n <= 0) {
      if (lines.length > 0) setCart((c) => c.filter((l) => l.menuItemId !== item.id))
      return
    }
    if (lines.length === 0) {
      // items with modifier groups configure their line in the picker first
      // (same rule as the + button); plain items land as a single line
      if ((item.modifierGroups ?? []).some((g) => g.options.length > 0)) {
        setModifierItem(item)
        return
      }
      const price = effItemPrice(item)
      const key = cartLineKey(item.id)
      setCart((c) => [...c, { key, menuItemId: item.id, name: item.name, price, taxRate: item.taxRate, quantity: n }])
      return
    }
    // rebalance the existing lines to total exactly n
    setCart((c) => {
      let remaining = n
      const next = c.map((l) => ({ ...l }))
      for (let i = next.length - 1; i >= 0; i--) {
        if (next[i].menuItemId !== item.id) continue
        const take = Math.min(next[i].quantity, remaining)
        next[i].quantity = take
        remaining -= take
      }
      if (remaining > 0) {
        // surplus (typed more than was on the ticket) tops up the newest line
        for (let i = next.length - 1; i >= 0; i--) {
          if (next[i].menuItemId === item.id) {
            next[i].quantity += remaining
            break
          }
        }
      }
      return next.filter((l) => l.quantity > 0)
    })
  }
  function bumpCart(lineKeyValue: string, delta: number) {
    setCart((c) =>
      c
        .map((l) => (lineId(l) === lineKeyValue ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0),
    )
  }
  /** set an absolute quantity on a cart line (QtyBox commit) — 0 removes */
  function setCartQty(lineKeyValue: string, n: number) {
    setCart((c) =>
      c
        .map((l) => (lineId(l) === lineKeyValue ? { ...l, quantity: n } : l))
        .filter((l) => l.quantity > 0),
    )
  }

  /** MERGED-row qty commit (user request: merged rows) — sets the row's
   *  TOTAL. At or above the saved quantity the surplus rides the cart
   *  (unsent); below it the matching cart lines drop and buffered qty
   *  edits shrink the saved lines (the extras void on Update Order, so
   *  legacy duplicate rows converge into one line). */
  function commitMergedRowQty(row: MergedRow, n: number) {
    const serverQty = row.serverLines.reduce(
      (s, l) => s + (pendingQtyEdits[l.id] !== undefined ? pendingQtyEdits[l.id]! : l.quantity),
      0,
    )
    const rowKeys = new Set(row.cartLines.map((l) => lineId(l)))
    if (n >= serverQty) {
      const wantCart = n - serverQty
      setCart((c) => {
        const rest = c.filter((l) => !rowKeys.has(lineId(l)))
        if (wantCart > 0 && row.cartLines.length > 0) {
          return [...rest, { ...row.cartLines[0], quantity: wantCart }]
        }
        return rest
      })
      return
    }
    // below the saved quantity — cart lines go, buffered edits shrink the lines
    if (row.cartLines.length > 0) setCart((c) => c.filter((l) => !rowKeys.has(lineId(l))))
    if (row.serverLines.length > 0) {
      setPendingQtyEdits((m) => {
        const next = { ...m }
        let remaining = n
        for (const l of row.serverLines) {
          next[l.id] = remaining
          remaining = 0
        }
        return next
      })
    }
  }

  /** ModifierDialog confirm — drops the configured line into the cart. The
   *  per-unit price = effective price + Σ modifier deltas (the server
   *  recomputes the same math on punch), and the identity = item + chosen
   *  modifier set, so the SAME item with DIFFERENT options coexists as
   *  separate lines while the same set merges its quantity. */
  function handleModifierConfirm(item: PosMenuItem, sel: ModifierSelection) {
    const price = round2(effItemPrice(item) + sel.modifiers.reduce((s, m) => s + m.priceDelta, 0))
    const key = cartLineKey(item.id, sel.modifiers)
    setCart((c) => {
      const existing = c.find((l) => lineId(l) === key)
      if (existing) {
        // same item + same options → merge the quantity; fresh notes win
        return c.map((l) => (lineId(l) === key
          ? { ...l, quantity: l.quantity + sel.quantity, notes: sel.notes || l.notes }
          : l))
      }
      return [...c, {
        key,
        menuItemId: item.id,
        name: item.name,
        price,
        taxRate: item.taxRate,
        quantity: sel.quantity,
        notes: sel.notes || undefined,
        modifiers: sel.modifiers.length > 0 ? sel.modifiers : undefined,
      }]
    })
  }

  const loadTicket = React.useCallback((order: PosOrder) => {
    setActiveOrderId(order.id)
    setCart([])
    setDiscountPct(0)
    setDiscountAmt(0)
    setPreGuestDetails(null)
    setPendingQtyEdits({})
    // mirror the ticket's extended customer info into the tab state
    setCustomerAddress(order.customerAddress ?? '')
    setCustomerPanVat(order.customerPanVat ?? '')
    setCompanyId(order.companyId ?? '')
    // take-away rider feeds the Delivery Person box
    setDeliveryPersonId(order.deliveryPersonId ?? '')
    // always mirror the ticket's real table — a null table must clear any
    // stale selection, otherwise the panel shows a table the bill isn't at
    setTableNumber(order.tableNumber ?? null)
    // banquet tickets keep the dine-in terminal context (waiter flow);
    // anything else switches the pills to its own type
    setOrderType(
      order.orderType === 'room_service' ? 'room_service'
      : order.orderType === 'take_away' ? 'take_away'
      : 'dine_in',
    )
    // the ticket's waiter feeds the left-column Waiter picker — ALWAYS
    // sync (null clears a stale pick so a ticket never shows a waiter
    // that isn't its own)
    setWaiterName(order.serverName ?? '')
    if (order.orderType === 'room_service' && order.reservationId) {
      const g = inHouseGuests.find((x) => x.reservationId === order.reservationId)
      if (g) setGuest(g)
    }
  }, [inHouseGuests, setOrderType])

  /** Table picked in the "Table Number" select — occupied tables open their
   *  ticket (the newest one when a table holds several split bills);
   *  available tables start a new ticket. The unsaved cart draft and
   *  discount SURVIVE the selection: the mock's flow picks items first and
   *  chooses the table after ("French Fries" already in cart while the table
   *  select still reads "Select Table"), so only the loaded-ticket pointer
   *  and any room-service guest are detached here. */
  function selectTable(n: number) {
    const existing = occupiedByTable.get(n)
    if (existing && existing.length > 0) {
      // newest bill at that table (openOrders arrive oldest-first)
      const newest = existing.reduce((a, b) =>
        new Date(a.createdAt).getTime() >= new Date(b.createdAt).getTime() ? a : b)
      loadTicket(newest)
      toast.info(
        existing.length > 1
          ? `Table ${n} — ${existing.length} open bills, opened the newest`
          : `Table ${n} — opened existing ticket`,
      )
      return
    }
    // COMMITTED BOOKING BLOCK (user request): a table holding today's
    // booked reservation is NOT open for another guest's order — the
    // commitment stands for its fixed time. Seat the booked party from
    // ⋯ → Book Reservation (or cancel / no-show it there to free the
    // table). This also kills the old "reserved shows occupied" mix-up:
    // a reserved table can only open ITS booking's ticket.
    const resv = todayBookedByTable.get(n)
    if (resv) {
      // 30m+ overdue (user request): the commitment can now be force-taken
      // — point the cashier straight at the escape hatch instead of the
      // generic "seat them" line. The force-take button lives in the
      // double-click booking popup's More menu (user request)
      const overdueMs = Date.now() - new Date(resv.reservedAt).getTime()
      if (overdueMs >= RESV_FORCE_TAKE_MS) {
        toast.error(
          `T${n} is ${Math.floor(overdueMs / 60000)}m overdue — ${resv.guestName || 'Guest'} never showed. ` +
          'Double-click the card → More → "Forcefully Take Table" to free it for other guests.',
        )
      } else {
        toast.error(
          `T${n} is booked — ${resv.guestName || 'Guest'} · ${resv.partySize} pax at ` +
          `${new Date(resv.reservedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. ` +
          'Seat them from ⋯ → Book Reservation, or pick another table.',
        )
      }
      return
    }
    // out of order — equally blocked until staff re-opens it
    if (liveTables.find((t) => t.number === n)?.status === 'out_of_order') {
      toast.error(`T${n} is out of order — re-open it from ⋯ → Table Layout`)
      return
    }
    setTableNumber(n)
    setActiveOrderId(null)
    setGuest(null)
    // pre-order setup (user request): opening an available table pops the
    // waiter + pax assignment FIRST — the items are ordered after it.
    // Always lands on the "Dine-in Tables" tab — only the ⋯ menu's direct
    // "Book Reservation" entry opens on the bookings tab.
    setPreSetupTab('tables')
    setPreSetup('dine_in')
    setPreGuestDetails((d) => d ?? { guestName: '', guestPhone: '', guestCount, notes: '' })
    toast.info(`Table ${n} — enter guest details`)
  }

  /** Wide "pick a table" popup — pick handler (user request: with the left
   *  column collapsed the header New Ticket opens this popup; it also serves
   *  table CHANGES on a loaded ticket). Occupied tables load their newest
   *  ticket; a FREE table moves the loaded ticket there (transfer) or starts
   *  a fresh one (the pre-order setup popup follows). Blocked tables
   *  (booked / out of order) stay blocked with the same toasts as the cards. */
  function pickTableFromPicker(t: PosTable) {
    const occ = occupiedByTable.get(t.number)
    if (occ && occ.length > 0) {
      // newest bill at that table — same semantics as selectTable
      const newest = occ.reduce((a, b) =>
        new Date(a.createdAt).getTime() >= new Date(b.createdAt).getTime() ? a : b)
      loadTicket(newest)
      setTablePickerOpen(false)
      toast.info(occ.length > 1 ? `Table ${t.number} — ${occ.length} open bills, opened the newest` : `Table ${t.number} — opened existing ticket`)
      return
    }
    // reserved / out-of-order keep their commitments — the toasts explain
    if (todayBookedByTable.has(t.number)) {
      toast.error(`T${t.number} is booked — seat the party from ⋯ → Book Reservation, or pick another table.`)
      return
    }
    if (t.status === 'out_of_order') {
      toast.error(`T${t.number} is out of order — re-open it from ⋯ → Table Layout`)
      return
    }
    // free table + LOADED dine-in ticket → move the ticket (transfer)
    if (activeOrder && activeOrder.tableNumber != null && activeOrder.tableNumber !== t.number) {
      action.mutate(
        { action: 'transfer_table', orderId: activeOrder.id, toTableNumber: t.number },
        {
          onSuccess: () => {
            toast.success(`Ticket moved to Table ${t.number}`)
            setTableNumber(t.number)
            setTablePickerOpen(false)
          },
          onError: (e: Error) => toast.error(e.message || 'Could not transfer table'),
        },
      )
      return
    }
    // free table, fresh ticket — the standard selectTable flow (opens the
    // pre-order setup popup) runs and the picker closes behind it
    setTablePickerOpen(false)
    selectTable(t.number)
  }

  /** Wide popup room pick (user request: the wide pop-up serves room
   *  service too) — a room with a running room-service ticket opens THAT
   *  bill; a free room starts the new ticket with the guest's details
   *  auto-filled (the pre-order setup popup follows for the waiter). */
  function pickRoomFromPicker(g: InHouseGuest) {
    const existing = roomServiceByReservation.get(g.reservationId)
    if (existing) {
      loadTicket(existing)
      setTablePickerOpen(false)
      toast.info(`Room ${g.roomNumber} — opened existing ticket`)
      return
    }
    setTablePickerOpen(false)
    selectGuestForRoomService(g)
  }

  /** Wide popup take-away pick — a running ticket opens its bill; the
   *  "new take-away ticket" card hands off to the pre-order setup popup
   *  (delivery person + customer details). */
  function pickTakeawayFromPicker(o: PosOrder) {
    loadTicket(o)
    setTablePickerOpen(false)
    toast.info(`Take-away ${o.billNo ?? o.guestName ?? ''} — opened ticket`)
  }

  /** Room/guest pick core — shared by the Customer Info tab's Room/Guest
   *  select AND the pre-order setup popup's own picker (user request: room
   *  service starts its tickets from ONE popup, same as take-away). A room
   *  with a running room-service ticket opens THAT ticket; a fresh room
   *  starts the new ticket with the guest's details auto-filled (the unsaved
   *  cart draft survives, same semantics as picking an available table). */
  function applyRoomServiceGuest(g: InHouseGuest): { existing: boolean; room: string } {
    const existing = roomServiceByReservation.get(g.reservationId)
    setGuest(g)
    if (existing) {
      loadTicket(existing)
      return { existing: true, room: g.roomNumber }
    }
    // New room-service ticket — keep the unsaved cart draft (same preserve
    // semantics as picking an available table) and AUTO-FILL the customer
    // details from the in-house guest so nothing has to be retyped.
    setActiveOrderId(null)
    setPreGuestDetails((d) => ({
      guestName: d?.guestName || g.guestName || '',
      guestPhone: d?.guestPhone || g.guestPhone || '',
      guestCount: 1,
      notes: d?.notes || '',
    }))
    return { existing: false, room: g.roomNumber }
  }

  function selectGuestForRoomService(g: InHouseGuest) {
    const res = applyRoomServiceGuest(g)
    if (res.existing) {
      toast.info(`Room ${res.room} — opened existing ticket`)
      return
    }
    // head to the Customer Info tab so the filled details are in view
    setLeftTab('customer')
    toast.success(`Room ${res.room} — guest details filled in`)
    // pre-order setup (user request): the assigned waiter is picked in
    // a popup FIRST — the room-service items are ordered after it
    setPreSetup('room_service')
  }

  /** Customer Information inputs — write into pre-order details. */
  function updatePreGuest(patch: Partial<GuestDetailsValues>) {
    setPreGuestDetails((d) => {
      const base: GuestDetailsValues = d ?? { guestName: '', guestPhone: '', guestCount, notes: '' }
      const next = { ...base, ...patch }
      if (patch.guestCount !== undefined) setGuestCount(patch.guestCount)
      return next
    })
  }

  /** CRM Guest/Company Profile picked beside Customer Name (user request:
   *  the POS customer-info search box links the CRM profile) — auto-fills
   *  the ticket's contact fields from the profile. Saved tickets buffer the
   *  fields (the Update Details button commits them); drafts write the
   *  pre-order guest details + the draft's address / PAN-VAT directly. */
  function applyCrmProfile(g: GuestProfileInput) {
    const fullName = `${g.firstName ?? ''} ${g.lastName ?? ''}`.trim()
    if (activeOrder) {
      setCustBuffer((b) => ({
        ...b,
        name: fullName || b.name,
        phone: g.phone || b.phone,
        address: g.address || b.address,
        panVat: g.vatPanNumber || b.panVat,
      }))
    } else {
      updatePreGuest({ guestName: fullName, guestPhone: g.phone ?? '' })
      setCustomerAddress(g.address ?? '')
      setCustomerPanVat(g.vatPanNumber ?? '')
    }
    toast.success(fullName ? `Profile linked — ${fullName}` : 'Profile linked')
  }

  function resetTicket() {
    setCart([]); setDiscountPct(0); setDiscountAmt(0); setActiveOrderId(null)
    setTableNumber(null); setGuest(null); setGuestCount(2)
    setPreGuestDetails(null)
    setCustomerAddress(''); setCustomerPanVat(''); setCompanyId('')
    setWaiterName('')
    setDeliveryPersonId('')
    setPendingQtyEdits({})
  }

  // ── mandatory context per order type (user request) ──
  // dine-in: a table (or an already-open ticket) AND a waiter — both must be
  //          picked before anything can be punched (same rule for the Open
  //          Order popup, which shares punchItems)
  // room service: an assigned waiter + the in-house room/guest
  // take-away: delivery person + customer name + phone + address
  // An order cannot be punched until these are present — the Send button
  // and the Open Order popup both surface what's missing.
  const assignedWaiter = (waiterName || activeOrder?.serverName || '')
  const assignedDeliveryId = deliveryPersonId || activeOrder?.deliveryPersonId || ''
  const deliveryPersonName =
    activeOrder?.deliveryPersonName
    ?? deliveryPersons.find((d) => d.id === assignedDeliveryId)?.name
    ?? ''
  const ticketCustomerName = (activeOrder?.guestName ?? preGuestDetails?.guestName ?? '').trim()
  const ticketPhone = (activeOrder?.guestPhone ?? preGuestDetails?.guestPhone ?? '').trim()
  const ticketAddress = (activeOrder?.customerAddress ?? customerAddress ?? '').trim()
  const missingFields: string[] = []
  if (orderType === 'dine_in') {
    if (tableNumber == null && !activeOrder) missingFields.push('table')
    if (!assignedWaiter) missingFields.push('waiter')
  } else if (orderType === 'room_service') {
    if (guest == null && !activeOrder?.reservationId) missingFields.push('room / guest')
    if (!assignedWaiter) missingFields.push('assigned waiter')
  } else if (orderType === 'take_away') {
    if (!assignedDeliveryId) missingFields.push('delivery person')
    if (!ticketCustomerName) missingFields.push('customer name')
    if (!isValidPhone(ticketPhone)) missingFields.push('phone')
    if (!ticketAddress) missingFields.push('address')
  }

  const ticketReady =
    cart.length > 0 &&
    outlet != null &&
    missingFields.length === 0

  /** The ticket already carries a KOT/BOT round — it has been punched, so
   *  further changes surface the "Update Order" button (never "Punch
   *  Order" / "Send to Kitchen" again — user request).
   *  A ticket that already holds active items is ALSO punched: items only
   *  land on an order through create_order / add_items (both bump kotSeq),
   *  and split/transfer children inherit the kitchen state — so bills that
   *  received items mid-flight (split bills, transferred lines) show the
   *  payment features immediately instead of a dead panel (user request:
   *  "transferred and split bills were missing the payment feature"). */
  const alreadyPunched = activeOrder != null
    && ((activeOrder.kotSeq ?? 0) > 0 || activeOrder.items.some((i) => i.status !== 'voided'))

  // ── pending-changes model (user request) ──
  // A punched ticket turns "dirty" when the cashier adds new lines, edits
  // a line's qty, stages a discount or re-picks the waiter — the bottom
  // action row then swaps its right button to "Update Order" (Generate
  // Bill stays on the left, disabled) until everything is synced. The
  // Customer Info tab keeps its own buffer and surfaces the "Update
  // Details" button at its bottom.
  const serverDiscountValue = round2(activeOrder?.discountAmount ?? 0)
  const pendingDiscount = discountAmt > 0 && round2(discountAmt) !== serverDiscountValue
  const pendingQtyEditCount = serverItems.filter((i) => {
    const q = pendingQtyEdits[i.id]
    return q !== undefined && q !== i.quantity
  }).length
  const pendingWaiterChange = !!activeOrder
    && (waiterName || activeOrder.serverName || '') !== (activeOrder.serverName || '')
  const pendingOrderChanges = !!activeOrder
    && (cart.length > 0 || pendingQtyEditCount > 0 || pendingDiscount || pendingWaiterChange)
  const pendingCustomerChanges = !!activeOrder && (
    (custBuffer.name !== undefined && custBuffer.name !== (activeOrder.guestName ?? ''))
    || (custBuffer.phone !== undefined && custBuffer.phone !== (activeOrder.guestPhone ?? ''))
    || (custBuffer.address !== undefined && custBuffer.address !== (activeOrder.customerAddress ?? ''))
    || (custBuffer.panVat !== undefined && custBuffer.panVat !== (activeOrder.customerPanVat ?? ''))
    || (custBuffer.notes !== undefined && custBuffer.notes !== (activeOrder.notes ?? ''))
    || (companyId || '') !== (activeOrder.companyId ?? '')
    || (deliveryPersonId || activeOrder.deliveryPersonId || '') !== (activeOrder.deliveryPersonId ?? '')
  )

  /** Order Details' primary action (user request) — the ticket's state
   *  decides the RIGHT button of the single bottom action row (Generate
   *  Bill holds the LEFT once the ticket is punched):
   *  · 'punch'  — fresh ticket, items staged, nothing punched yet
   *  · 'update' — punched ticket with ANY unsent change (new lines, qty
   *    edits, a staged discount, a re-picked waiter, buffered Customer
   *    Info edits — "anything pending to punch or update")
   *  · 'confirm' — punched ticket, everything synced → Confirm Payment
   *  · null     — nothing actionable (empty draft / empty ticket)
   *  The old always-on "Confirm Payment" button is gone: payment only
   *  opens on a COMPLETED ticket, and pending work shows Update Order. */
  const primaryAction: 'punch' | 'update' | 'confirm' | null = !activeOrder || !alreadyPunched
    ? (cart.length > 0 ? 'punch' : null)
    : (pendingOrderChanges || pendingCustomerChanges) ? 'update' : 'confirm'

  /** take-away punch guard → the CUSTOMER-side misses as inline field
   *  errors (form-UX overhaul): marks name / phone / address and reports
   *  whether anything was marked, so the caller can jump + shake. */
  function markMissingCustomerFields(): boolean {
    const next: Partial<Record<string, string>> = {}
    if (orderType === 'take_away') {
      if (!ticketCustomerName) next.name = 'Customer name is required for take-away'
      if (!isValidPhone(ticketPhone)) next.phone = 'Enter a 9–10 digit number — or start with + for international.'
      if (!ticketAddress) next.address = 'Delivery address is required'
    }
    if (Object.keys(next).length === 0) return false
    setCustErrors(next)
    return true
  }

  /** Shared punch core — used by the cart's Send button AND the Open Order
   *  manual-item popup. `items` may reference menu items (menuItemId, with
   *  the line's chosen modifiers) or carry ad-hoc rows (name/price/taxRate)
   *  the server materializes. */
  function punchItems(
    items: { menuItemId?: string; name?: string; price?: number; taxRate?: number; quantity: number; notes?: string; modifiers?: { name: string; priceDelta: number }[] }[],
    onSent?: (order: PosOrder | null) => void,
  ) {
    if (!outlet || items.length === 0) return
    if (missingFields.length > 0) {
      toast.error(`Cannot punch yet — add: ${missingFields.join(', ')}`, { duration: 5000 })
      if (markMissingCustomerFields()) jumpToInvalidFields()
      return
    }
    if (discountPctError || discountAmtError) {
      if (!totalsOpen) setTotalsOpen(true)
      toast.error('Fix the discount before sending', { duration: 4000 })
      requestAnimationFrame(() => jumpToInvalidFields())
      return
    }
    const payload: Record<string, unknown> = {
      action: activeOrder ? 'add_items' : 'create_order',
      items,
      orderId: activeOrder?.id,
      // waiter travels with EVERY send — a newly picked waiter takes over
      // the round and their name prints on the new KOT number
      serverName: waiterName || undefined,
      // take-away rider travels with every send too (Delivery Person box)
      deliveryPersonId: assignedDeliveryId || undefined,
    }
    if (!activeOrder) {
      Object.assign(payload, {
        outletId: outlet.id,
        orderType,
        tableNumber: orderType === 'dine_in' ? tableNumber : null,
        reservationId: orderType === 'room_service' ? guest?.reservationId : null,
        folioId: orderType === 'room_service' ? guest?.folioId : null,
        guestName: orderType === 'room_service'
          ? preGuestDetails?.guestName || guest?.guestName
          : preGuestDetails?.guestName || null,
        guestPhone: preGuestDetails?.guestPhone || undefined,
        guestCount: orderType === 'dine_in' ? (preGuestDetails?.guestCount ?? guestCount) : 1,
        notes: preGuestDetails?.notes || undefined,
        // Customer Info tab capture — persisted to the real-time DB
        customerAddress: customerAddress || null,
        customerPanVat: customerPanVat || null,
        companyId: companyId || null,
      })
    }
    // discount typed in the subtotal boxes travels with the punch — there
    // is no separate Apply step any more (user request)
    if (discountAmt > 0) payload.discountAmount = round2(discountAmt)
    action.mutate(payload, {
      onSuccess: (res) => {
        const created = res.order
        if (created) setActiveOrderId(created.id)
        resetGuardRef.current = Date.now() + 5000 // grace window for refetch
        setCart([])
        setPendingQtyEdits({})
        setDiscountPct(0)
        setDiscountAmt(0)
        setPreGuestDetails(null)
        const round = created?.kotSeq ?? 0
        // KOT/BOT no longer pops up after a punch (user request) — the
        // toast IS the confirmation and stays long enough to read (5s);
        // the kitchen ticket can be reprinted any time from ⋯ → Print KOT.
        toast.success(
          activeOrder
            ? `Items sent — KOT round #${round || 1}`
            : `Order punched — KOT #${round || 1}`,
          { duration: 5000 },
        )
        onSent?.(created ?? null)
      },
      onError: (e: Error) => toast.error(e.message || 'Could not send order'),
    })
  }

  function sendOrder(onSent?: (order: PosOrder | null) => void) {
    punchItems(
      cart.map((l) => (
        l.isOpenOrder
          // ad-hoc Open Order lines have no real menuItemId — they travel as
          // name/price/taxRate and the server materializes the rows
          ? { name: l.name, price: l.price, taxRate: l.taxRate, quantity: l.quantity, notes: l.notes || undefined }
          : {
              menuItemId: l.menuItemId,
              quantity: l.quantity,
              notes: l.notes || undefined,
              // chosen modifiers travel with the line — the server folds the
              // deltas into unitPrice and stores them for KOT / KDS display
              modifiers: l.modifiers?.map((m) => ({ name: m.name, priceDelta: m.priceDelta })),
            }
      )),
      onSent,
    )
  }

  /** "Update Order" — syncs an ALREADY-PUNCHED ticket in one atomic action
   *  (user request): new cart lines ship to the kitchen as a fresh KOT/BOT
   *  round, buffered qty edits apply to the existing lines and a staged
   *  discount lands on the bill. */
  function updateOrder(onDone?: (order: PosOrder | null) => void) {
    if (!activeOrder) return
    if (cart.length > 0 && missingFields.length > 0) {
      toast.error(`Cannot update yet — add: ${missingFields.join(', ')}`, { duration: 5000 })
      if (markMissingCustomerFields()) jumpToInvalidFields()
      return
    }
    if (discountPctError || discountAmtError) {
      if (!totalsOpen) setTotalsOpen(true)
      toast.error('Fix the discount before sending', { duration: 4000 })
      requestAnimationFrame(() => jumpToInvalidFields())
      return
    }
    const items = cart.map((l) => (
      l.isOpenOrder
        ? { name: l.name, price: l.price, taxRate: l.taxRate, quantity: l.quantity, notes: l.notes || undefined }
        : {
            menuItemId: l.menuItemId,
            quantity: l.quantity,
            notes: l.notes || undefined,
            modifiers: l.modifiers?.map((m) => ({ name: m.name, priceDelta: m.priceDelta })),
          }
    ))
    const qtyEdits = serverItems
      .filter((i) => pendingQtyEdits[i.id] !== undefined && pendingQtyEdits[i.id] !== i.quantity)
      .map((i) => ({ itemId: i.id, quantity: pendingQtyEdits[i.id] }))
    action.mutate(
      {
        action: 'update_order',
        orderId: activeOrder.id,
        items,
        qtyEdits,
        ...(pendingDiscount ? { discountAmount: round2(discountAmt) } : {}),
        serverName: (waiterName || activeOrder.serverName || '') || undefined,
      },
      {
        onSuccess: (res) => {
          resetGuardRef.current = Date.now() + 5000
          setCart([])
          setPendingQtyEdits({})
          setDiscountPct(0)
          setDiscountAmt(0)
          const round = res.order?.kotSeq ?? 0
          const parts = [
            items.length > 0 ? `${items.length} item${items.length === 1 ? '' : 's'} sent — KOT #${round}` : '',
            qtyEdits.length > 0 ? `${qtyEdits.length} qty change${qtyEdits.length === 1 ? '' : 's'}` : '',
            pendingDiscount ? 'discount applied' : '',
          ].filter(Boolean).join(' · ')
          toast.success(parts ? `Order updated — ${parts}` : 'Order updated', { duration: 5000 })
          onDone?.(res.order ?? null)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not update the order'),
      },
    )
  }

  /** Open Order popup submit (user request) — "Add Order" drops the typed
   *  rows into the Order Details column as NEW (unsent) ticket lines. NO
   *  waiter or table is required at this point: the mandatory context
   *  (table + waiter / room / rider) is enforced when the ticket is sent.
   *  Exclusive-VAT rows bill the typed rate + VAT on top; inclusive-VAT rows
   *  carry the VAT inside the typed amount (net extracted server-side). */
  function addManualRowsToCart(rows: { name: string; price: number; taxRate: number; quantity: number; vatable: boolean }[]) {
    if (rows.length === 0) return
    setCart((c) => {
      const next = [...c]
      for (const r of rows) {
        const mid = `open-order-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        next.push({
          key: cartLineKey(mid),
          menuItemId: mid,
          name: r.name,
          price: r.price,
          taxRate: r.taxRate,
          quantity: r.quantity,
          isOpenOrder: true,
        })
      }
      return next
    })
    setManualDlg(false)
    toast.success(
      `${rows.length} Open Order item${rows.length === 1 ? '' : 's'} added — review & send`,
      { duration: 4000 },
    )
  }

  /** Confirm Payment — the blue contextual button on a FULLY SYNCED punched
   *  ticket (user request: "if all orders, updated items or orders are
   *  completed then show 'confirm payment'"). Still flushes any straggler
   *  edits first (Update Order on a punched ticket, punch on a fresh one)
   *  as a safety net, then the payment sheet opens for the up-to-date
   *  ticket. */
  function confirmPayment() {
    if (busy) return
    // flush buffered Customer Info edits so the printed bill is current
    if (activeOrder && pendingCustomerChanges) updateCustomerDetails()
    // punched ticket with staged changes — sync, then settle
    if (activeOrder && alreadyPunched && pendingOrderChanges) {
      updateOrder((sent) => {
        const order = sent ?? activeOrder
        if (order) {
          setPayOrder(order)
          setPayOpen(true)
        } else {
          toast.error('Could not open payment — try again')
        }
      })
      return
    }
    if (cart.length > 0) {
      if (!ticketReady) {
        toast.error(
          missingFields.length > 0
            ? `Cannot punch yet — add: ${missingFields.join(', ')}`
            : 'Add items first',
          { duration: 5000 },
        )
        return
      }
      const target = activeOrder
      sendOrder((sent) => {
        const order = sent ?? target
        if (order) {
          setPayOrder(order)
          setPayOpen(true)
        } else {
          toast.error('Could not open payment — try again')
        }
      })
    } else if (activeOrder) {
      setPayOrder(activeOrder)
      setPayOpen(true)
    }
  }

  /** Clear Discount — the red-circle ✕ beside the Discount label zeroes
   *  both boxes and removes a discount already saved on the ticket (user
   *  request). */
  function clearDiscount() {
    setDiscountPct(0)
    setDiscountAmt(0)
    if (activeOrder && round2(activeOrder.discountAmount ?? 0) > 0) {
      action.mutate(
        { action: 'apply_discount', orderId: activeOrder.id, discountAmount: 0 },
        {
          onSuccess: () => toast.success('Discount cleared'),
          onError: (e: Error) => toast.error(e.message || 'Could not clear discount'),
        },
      )
    }
  }

  /** % box edited — derive the amount from the current subtotal. An
   *  out-of-range value is HELD with an inline error (⑩ form validation)
   * instead of silently clamped; the punch / update guards block while
   * the error is up, and the amount stays capped at the subtotal. */
  function changeDiscountPct(v: number) {
    setDiscountPct(v)
    setDiscountAmt(round2(baseSubtotal * v / 100))
  }

  /** Amount box edited — derive the percent from the current subtotal. */
  function changeDiscountAmt(v: number) {
    setDiscountAmt(v)
    setDiscountPct(baseSubtotal > 0 ? round2(v / baseSubtotal * 100) : 0)
  }

  // ── ticket operations ──
  function handleTransfer(toTableNumber: number, reason?: string) {
    if (!activeOrder) return
    action.mutate(
      { action: 'transfer_table', orderId: activeOrder.id, toTableNumber, reason: reason || undefined },
      {
        onSuccess: () => {
          toast.success(`Ticket moved to Table ${toTableNumber}`)
          setTableNumber(toTableNumber)
          setTransferDlg(false)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not transfer table'),
      },
    )
  }

  /** Table Transfer → Room Service — the table clears and the ticket charges
   *  to the picked in-house guest's folio (converts to a room-service order). */
  function handleTransferToRoom(reservationId: string, reason?: string) {
    if (!activeOrder) return
    action.mutate(
      {
        action: 'transfer_table',
        orderId: activeOrder.id,
        toRoomService: true,
        reservationId,
        reason: reason || undefined,
      },
      {
        onSuccess: () => {
          const g = inHouseGuests.find((x) => x.reservationId === reservationId)
          toast.success(`Ticket moved to Room ${g?.roomNumber ?? ''} — room service, table cleared`, { duration: 5000 })
          setTableNumber(null)
          setOrderType('room_service')
          if (g) setGuest(g)
          setTransferDlg(false)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not transfer to room service'),
      },
    )
  }

  /** Table Transfer → Take-away — the table clears and the ticket becomes a
   *  take-away order (user request: more transfer destinations). The rider
   *  and customer details are completed in the Customer Info tab. */
  function handleTransferToTakeAway(reason?: string, deliveryPersonId?: string) {
    if (!activeOrder) return
    action.mutate(
      {
        action: 'transfer_table',
        orderId: activeOrder.id,
        toTakeAway: true,
        reason: reason || undefined,
        ...(deliveryPersonId ? { deliveryPersonId } : {}),
      },
      {
        onSuccess: () => {
          toast.success('Ticket moved to Take-away — table cleared', { duration: 5000 })
          setTableNumber(null)
          setOrderType('take_away')
          setDeliveryPersonId(deliveryPersonId ?? '')
          setLeftTab('customer')
          setTransferDlg(false)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not transfer to take-away'),
      },
    )
  }

  /** Table Transfer → Banquet — the ticket becomes a banquet (event) order
   *  and the table is freed for the floor (user request). An optional event
   *  links the ticket straight to that event's BEO; without one it surfaces
   *  under "Transferred Tickets" in Events & Banquet for later linking. */
  function handleTransferToBanquet(reason?: string, eventId?: string) {
    if (!activeOrder) return
    action.mutate(
      {
        action: 'transfer_table',
        orderId: activeOrder.id,
        toBanquet: true,
        reason: reason || undefined,
        ...(eventId ? { eventId } : {}),
      },
      {
        onSuccess: () => {
          toast.success(
            eventId
              ? 'Ticket moved to Banquet event — table cleared'
              : 'Ticket moved to Banquet — table cleared',
            { duration: 5000 },
          )
          setTableNumber(null)
          // banquet keeps the dine-in terminal context (waiter flow)
          setOrderType('dine_in')
          setTransferDlg(false)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not transfer to banquet'),
      },
    )
  }

  /** Table Splitting — the multi-bill popup (user request: a running
   *  table's items split into 3x PLUS new bills in one smooth flow).
   *  ONE split_multi call creates every new bill (whole lines and/or
   *  partial units); when the source ticket is emptied it retires and
   *  the terminal jumps to the first new bill so payment can start
   *  right there. */
  function handleSplitMulti(bills: {
    itemIds: string[]
    quantities: { itemId: string; quantity: number }[]
    guestName?: string
    toTableNumber?: number
  }[]) {
    if (!activeOrder) return
    const newCount = bills.length
    action.mutate(
      { action: 'split_multi', orderId: activeOrder.id, bills },
      {
        onSuccess: (res) => {
          toast.success(
            newCount === 1
              ? 'Bill split — 1 new ticket created'
              : `Split into ${newCount} new bills`,
          )
          // the source ran empty → the party moved onto the new bills;
          // open the first one so the cashier can settle it straight away
          if (res.sourceRetired && res.orders && res.orders.length > 0) {
            setActiveOrderId(res.orders[0].id)
          }
          setSplitDlg(false)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not split the bill'),
      },
    )
  }

  function handleMerge(sourceOrderIds: string[]) {
    if (!activeOrder) return
    action.mutate(
      { action: 'merge_orders', targetOrderId: activeOrder.id, sourceOrderIds },
      {
        onSuccess: () => {
          toast.success(
            sourceOrderIds.length === 1
              ? '1 ticket merged into this bill'
              : `${sourceOrderIds.length} tickets merged into this bill`,
          )
          setMergeDlg(false)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not merge bills'),
      },
    )
  }

  /** Item Transfer — MULTI-target (user request: a running table's items
   *  transfer into 3x plus other open bills): the picked items distribute
   *  across SEVERAL other tickets of the outlet in ONE move_items call;
   *  the unassigned lines stay on this table. */
  function handleTransferItemsMulti(targets: { toOrderId: string; itemIds: string[] }[], reason?: string) {
    if (!activeOrder) return
    const movedCount = targets.reduce((s, t) => s + t.itemIds.length, 0)
    action.mutate(
      {
        action: 'move_items',
        moves: targets.map((t) => ({ fromOrderId: activeOrder.id, toOrderId: t.toOrderId, itemIds: t.itemIds })),
        reason: reason || undefined,
      },
      {
        onSuccess: (res) => {
          toast.success(
            targets.length === 1
              ? `${movedCount} item${movedCount === 1 ? '' : 's'} moved`
              : `${movedCount} item${movedCount === 1 ? '' : 's'} moved across ${targets.length} tickets`,
          )
          // every line left this ticket → follow the party onto the first
          // receiving bill so the cashier can settle it straight away
          if (res.retired?.includes(activeOrder.id)) {
            const follow = res.orders?.find((o) => o.id === targets[0]?.toOrderId)
            if (follow) setActiveOrderId(follow.id)
          }
          setTransferDlg(false)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not transfer the items'),
      },
    )
  }

  /** Item Merging — MULTI-source (user request: 3x plus bills): pull the
   *  picked items from SEVERAL other open tickets onto THIS bill in ONE
   *  move_items call; every emptied source retires. */
  function handleMergeItemsMulti(sources: { fromOrderId: string; itemIds: string[] }[]) {
    if (!activeOrder) return
    const pulledCount = sources.reduce((s, x) => s + x.itemIds.length, 0)
    action.mutate(
      {
        action: 'move_items',
        moves: sources.map((s) => ({ fromOrderId: s.fromOrderId, toOrderId: activeOrder.id, itemIds: s.itemIds })),
      },
      {
        onSuccess: () => {
          toast.success(
            sources.length === 1
              ? `${pulledCount} item${pulledCount === 1 ? '' : 's'} pulled in`
              : `${pulledCount} item${pulledCount === 1 ? '' : 's'} pulled in from ${sources.length} tickets`,
          )
          setMergeDlg(false)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not merge the items'),
      },
    )
  }

  /** Edit Item Name — set the label the INVOICE prints for a punched
   *  line (user request: the rename function was missing). */
  function handleRenameItem(itemId: string, displayName: string) {
    action.mutate(
      { action: 'rename_item', itemId, displayName },
      {
        onSuccess: () => toast.success(`Bill name updated — “${displayName}”`),
        onError: (e: Error) => toast.error(e.message || 'Could not rename the item'),
      },
    )
  }

  function handleComp(payload: { reason: string; approvedBy: string }) {
    if (!activeOrder) return
    action.mutate(
      { action: 'comp_order', orderId: activeOrder.id, reason: payload.reason, approvedBy: payload.approvedBy },
      {
        onSuccess: () => { toast.success('Order marked complimentary'); setCompDlg(false) },
        onError: (e: Error) => toast.error(e.message || 'Could not comp the order'),
      },
    )
  }

  /** Items Wise cancel (user request): the popup's picked surplus / minus /
   *  changed lines go out as ONE cancellation — the returned CANCEL KOT/BOT
   *  round regenerates the kitchen / bar tickets of the outlet. The ticket
   *  itself stays open for the remaining lines. */
  function handleCancelItems(items: { itemId: string; qty: number }[], reason: string) {
    if (!activeOrder) return
    const snapshot = activeOrder
    action.mutate(
      { action: 'cancel_items', orderId: activeOrder.id, items, reason },
      {
        onSuccess: (res) => {
          setCancelOrderDlg(false)
          if (res.cancelKot) {
            setBillPrint({ open: true, mode: 'cancel_kot', orderId: snapshot.id, snapshot, cancelInfo: res.cancelKot })
          } else {
            toast.success('Items cancelled')
          }
        },
        onError: (e: Error) => toast.error(e.message || 'Could not cancel the items'),
      },
    )
  }

  /** Cancel Table (user request): every running ticket on the table dies at
   *  once — each gets its own CANCEL KOT/BOT round for the kitchen / bar,
   *  the table is released and the terminal resets. */
  function handleCancelTable(reason: string) {
    if (!activeOrder) return
    const snapshot = activeOrder
    action.mutate(
      {
        action: 'cancel_table',
        outletId: activeOrder.outletId,
        tableNumber: activeOrder.tableNumber,
        reason,
      },
      {
        onSuccess: (res) => {
          setCancelOrderDlg(false)
          resetTicket()
          if (res.cancelKot) {
            // the ticket preview prints from the FIRST cancelled order's
            // header (table / waiter / outlet) with every cancelled line
            const previewOrder = res.cancelled?.[0] ?? snapshot
            setBillPrint({
              open: true,
              mode: 'cancel_kot',
              orderId: previewOrder.id,
              snapshot: previewOrder,
              cancelInfo: res.cancelKot,
            })
          } else {
            toast.success('Table cancelled')
          }
        },
        onError: (e: Error) => toast.error(e.message || 'Could not cancel the table'),
      },
    )
  }

  function handleCancelItem(reason: string) {
    if (!cancelItem) return
    action.mutate(
      { action: 'cancel_item', itemId: cancelItem.id, reason },
      {
        onSuccess: (res) => {
          setCancelItem(null)
          if (res.cancelKot) {
            const order = res.order ?? activeOrder
            if (order) setBillPrint({ open: true, mode: 'cancel_kot', orderId: order.id, snapshot: order, cancelInfo: res.cancelKot })
          } else {
            toast.success('Item cancelled')
          }
        },
        onError: (e: Error) => toast.error(e.message || 'Could not cancel item'),
      },
    )
  }

  /** Cart-line rename (unsent lines only, user request — punched items
   *  can't be renamed any more): the new name travels with the punch. */
  function commitCartRename() {
    if (!renameCartLine) return
    const name = renameCartValue.trim().slice(0, 80)
    if (name) {
      // identity = the line KEY (item + modifier set) — only that exact
      // variant renames, never every line of the same menu item
      const targetKey = lineId(renameCartLine)
      setCart((c) => c.map((l) => (lineId(l) === targetKey ? { ...l, name } : l)))
      toast.success(`Line renamed — “${name}”`)
    }
    setRenameCartLine(null)
    setRenameCartValue('')
  }

  // ── printing ──
  function openBillPrint(order: PosOrder, mode: 'bill' | 'kot') {
    // unsent changes gate the prints (user request: update first, then
    // bill) — the bill/KOT always reflects the synced ticket
    if (mode === 'bill' && (pendingOrderChanges || pendingCustomerChanges)) {
      toast.error('Update the ticket first — there are unsent changes', { duration: 4000 })
      return
    }
    if (mode === 'kot' && pendingOrderChanges) {
      toast.error('Update the order first — there are unsent changes', { duration: 4000 })
      return
    }
    setBillPrint({ open: true, mode, orderId: order.id, snapshot: order })
  }

  /** "Generate Bill" — the FINAL customer bill / invoice flow (user
   *  request): the popup opens straight into the LOCKED settlement page —
   *  there is no reversing backward; the only way through is settling the
   *  bill on that page. Unsent changes still gate the flow (the settlement
   *  always bills the synced ticket). Reachable from the button below the
   *  subtotal and from the Order Details ⋯ menu. */
  function generateBillSettlement(order: PosOrder) {
    if (pendingOrderChanges || pendingCustomerChanges) {
      toast.error('Update the ticket first — there are unsent changes', { duration: 4000 })
      return
    }
    if ((order.kotSeq ?? 0) === 0) {
      toast.error('Punch the order to the kitchen first — then generate the bill', { duration: 4000 })
      return
    }
    setPayOrder(order)
    setPayGenerateBill(true)
    setPayOpen(true)
  }

  /** Print / reprint from inside the BillPrintDialog → logs print_bill / print_kot.
   *  Cancellation tickets log as print_kot — they ARE kitchen tickets. */
  function handlePrinted() {
    if (!billPrint.orderId) return
    if (billPrint.mode === 'cancel_kot') {
      action.mutate(
        { action: 'print_kot', orderId: billPrint.orderId },
        { onError: () => { /* logged silently — the preview already confirmed */ } },
      )
      return
    }
    action.mutate(
      { action: billPrint.mode === 'kot' ? 'print_kot' : 'print_bill', orderId: billPrint.orderId },
      {
        onSuccess: () => toast.success(billPrint.mode === 'kot' ? 'Kitchen ticket printed' : 'Bill printed'),
        onError: (e: Error) => toast.error(e.message || 'Could not log print'),
      },
    )
  }

  // ── reservations ──
  function handleCreateReservation(payload: ReservationCreatePayload) {
    action.mutate(
      { action: 'create_reservation', ...payload },
      {
        onSuccess: () => toast.success(`Reservation created — ${payload.guestName}`),
        onError: (e: Error) => toast.error(e.message || 'Could not create reservation'),
      },
    )
  }

  function handleUpdateReservationStatus(reservationId: string, status: ReservationStatus) {
    action.mutate(
      { action: 'update_reservation_status', reservationId, status },
      {
        onSuccess: () => {
          if (status === 'cancelled') toast.success('Reservation cancelled')
          else if (status === 'no_show') toast.success('Marked as no-show')
          else toast.success(`Reservation ${status}`)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not update reservation'),
      },
    )
  }

  /** Edit a booked reservation (user request: the double-click popup's
   *  Edit form — name / phone / pax / fixed time / table / notes). The
   *  server re-validates table conflicts and flips the floor status when
   *  the booking moves tables. */
  function handleUpdateReservation(payload: ReservationUpdatePayload) {
    action.mutate(
      { action: 'update_reservation', ...payload },
      {
        onSuccess: () => toast.success(`Reservation updated — ${payload.guestName}`),
        onError: (e: Error) => toast.error(e.message || 'Could not update reservation'),
      },
    )
  }

  /** "Forcefully Take Table" (user request): a booking 30+ minutes overdue
   *  with the guest still not seated releases its committed table to other
   *  guests — the booking flips to no-show, the card stops blinking and the
   *  floor row goes back to Open. The server re-checks the 30m grace
   *  window, so a race (guest walks in mid-click) is rejected safely.
   *  The button lives ONLY in the double-click booking popup's More menu
   *  (user request) — never on the floor card. */
  function handleForceTakeTable(r: PosReservation) {
    action.mutate(
      { action: 'force_take_table', reservationId: r.id },
      {
        onSuccess: () =>
          toast.success(
            `T${r.tableNumber ?? '—'} taken back — ${r.guestName} marked no-show, table free for other guests`,
          ),
        onError: (e: Error) => toast.error(e.message || 'Could not take the table'),
      },
    )
  }

  /** "Expand to Banquet" (user request): the guest EXPANDED their pax beyond
   *  a normal table booking and wants to organise a banquet — the booking
   *  links with the Banquet module (a tentative Event is created for the
   *  same guest / time / venue and linked back on the reservation, so both
   *  sides trace each other). */
  function handleExpandToBanquet(
    reservationId: string,
    payload: { expectedPax: number; eventType: string; venue: string; name: string },
  ) {
    action.mutate(
      { action: 'expand_to_banquet', reservationId, ...payload },
      {
        onSuccess: () =>
          toast.success(
            `Banquet linked — ${payload.expectedPax} pax event created from the booking (Events & Banquet → Events)`,
          ),
        onError: (e: Error) => toast.error(e.message || 'Could not expand the booking into a banquet'),
      },
    )
  }

  /** Link / unlink the booking with the guest's in-house stay (user request:
   *  table reservations are logically linked with the Front Desk) — the
   *  booking popup then carries the room number. */
  function handleLinkStay(reservationId: string, stayReservationId: string, roomNumber: string) {
    action.mutate(
      { action: 'link_stay', reservationId, stayReservationId },
      {
        onSuccess: () => toast.success(`Booking linked with room ${roomNumber} — the stay shows on the booking`),
        onError: (e: Error) => toast.error(e.message || 'Could not link the stay'),
      },
    )
  }

  function handleUnlinkStay(reservationId: string) {
    action.mutate(
      { action: 'unlink_stay', reservationId },
      {
        onSuccess: () => toast.info('Room stay link removed from the booking'),
        onError: (e: Error) => toast.error(e.message || 'Could not unlink the stay'),
      },
    )
  }

  function handleSeatReservation(reservationId: string, tableNumber?: number) {
    action.mutate(
      {
        action: 'seat_reservation',
        reservationId,
        ...(tableNumber != null ? { tableNumber } : {}),
      },
      {
        onSuccess: (res) => {
          toast.success('Guest seated — ticket opened')
          // seated from the pre-order setup popup's Table Reservation tab —
          // close THAT popup (the old ReservationsDialog is gone, user
          // request: reserve lives in the Start Dine-In Order popup)
          setPreSetup(null)
          const seated = res.order
          if (seated) {
            resetGuardRef.current = Date.now() + 5000 // grace window for refetch
            setActiveOrderId(seated.id)
            setCart([])
            setDiscountPct(0)
            setPreGuestDetails(null)
            if (seated.tableNumber != null) setTableNumber(seated.tableNumber)
          }
        },
        onError: (e: Error) => toast.error(e.message || 'Could not seat reservation'),
      },
    )
  }

  // ── Customer Info tab — persistence handlers ──

  /**
   * Shared input props for the Customer Info fields. Unsent tickets get a
   * live controlled input (keystrokes land straight in the draft state that
   * travels with the create_order payload); saved tickets buffer every
   * keystroke locally — the "Update Details" button at the tab's bottom
   * commits the whole buffer in one update_guest call (user request: no
   * more silent blur-saves).
   *
   * ⑩ Form Validation — the returned props also carry the field's inline
   * error wiring (aria-invalid + aria-describedby) and clear that error on
   * the first keystroke after a failed save.
   */
  function custFieldProps(
    field: string,
    sourceValue: string,
    commit: (v: string) => void,
    sanitize?: (v: string) => string,
  ) {
    const clearFieldError = () => {
      if (custErrors[field]) setCustErrors((prev) => ({ ...prev, [field]: undefined }))
    }
    const invalid = custErrors[field] ? true : undefined
    const describedBy = custErrors[field] ? CUST_FIELD_ERROR_IDS[field] : undefined
    if (!activeOrder) {
      return {
        value: sourceValue,
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
          clearFieldError()
          commit(sanitize ? sanitize(e.target.value) : e.target.value)
        },
        'aria-invalid': invalid,
        'aria-describedby': describedBy,
      }
    }
    return {
      value: custBuffer[field] ?? sourceValue,
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
        clearFieldError()
        setCustBuffer((b) => ({
          ...b,
          [field]: sanitize ? sanitize(e.target.value) : e.target.value,
        }))
      },
      'aria-invalid': invalid,
      'aria-describedby': describedBy,
    }
  }

  /** "Update Details" — commits the Customer Info tab's buffered edits on a
   *  saved ticket in ONE update_guest mutation (user request). */
  function updateCustomerDetails() {
    if (!activeOrder) return
    // ⑩ Form Validation — the buffered edits are validated INLINE first
    // (phone must be digits, a typed name cannot be blank); a failed save
    // shakes + jumps to the field instead of toasting
    const next: Partial<Record<string, string>> = {}
    const nameShown = custBuffer.name ?? activeOrder.guestName ?? ''
    const phoneShown = custBuffer.phone ?? activeOrder.guestPhone ?? ''
    if (nameShown.length > 0 && nameShown.trim() === '') next.name = 'Customer name cannot be blank'
    if (phoneShown && !isValidPhone(phoneShown)) {
      next.phone = 'Enter a 9–10 digit number — or start with + for international.'
    }
    setCustErrors(next)
    if (Object.keys(next).length > 0) {
      jumpToInvalidFields()
      return
    }
    const patch: Record<string, string | number | null> = {}
    const nameV = custBuffer.name
    if (nameV !== undefined && nameV !== (activeOrder.guestName ?? '')) patch.guestName = nameV.trim() || null
    const phoneV = custBuffer.phone
    if (phoneV !== undefined && phoneV !== (activeOrder.guestPhone ?? '')) patch.guestPhone = phoneV.trim() || null
    const addrV = custBuffer.address
    if (addrV !== undefined && addrV !== (activeOrder.customerAddress ?? '')) patch.customerAddress = addrV.trim() || null
    const panV = custBuffer.panVat
    if (panV !== undefined && panV !== (activeOrder.customerPanVat ?? '')) patch.customerPanVat = panV.trim() || null
    const notesV = custBuffer.notes
    if (notesV !== undefined && notesV !== (activeOrder.notes ?? '')) patch.notes = notesV.trim() || null
    if ((companyId || '') !== (activeOrder.companyId ?? '')) patch.companyId = companyId || null
    if ((deliveryPersonId || activeOrder.deliveryPersonId || '') !== (activeOrder.deliveryPersonId ?? '')) {
      patch.deliveryPersonId = deliveryPersonId || null
    }
    if (Object.keys(patch).length === 0) return
    action.mutate(
      { action: 'update_guest', orderId: activeOrder.id, ...patch },
      {
        onSuccess: () => {
          toast.success('Customer details updated')
          setCustBuffer({})
          setCustErrors({})
        },
        onError: (e: Error) => toast.error(e.message || 'Could not update customer details'),
      },
    )
  }

  /** "Update Order" — the Order Details footer action. Syncs EVERYTHING
   *  pending on the ticket in one click (user request: "if any pending to
   *  punch or update any things then show 'update order'"): buffered
   *  Customer Info edits commit first (update_guest), then the staged order
   *  changes ship to the kitchen / bill (update_order). One or both fire
   * depending on what is dirty. */
  function handleUpdateTicket() {
    if (!activeOrder || busy) return
    if (pendingCustomerChanges) updateCustomerDetails()
    if (pendingOrderChanges) updateOrder()
  }

  /** Pax stepper — saved tickets mutate guestCount; drafts write preGuestDetails. */
  function setPax(n: number) {
    const clamped = Math.max(1, Math.min(30, n))
    if (activeOrder) {
      if (clamped === activeOrder.guestCount) return
      action.mutate(
        { action: 'update_guest', orderId: activeOrder.id, guestCount: clamped },
        { onError: (e: Error) => toast.error(e.message || 'Could not update pax') },
      )
    } else {
      updatePreGuest({ guestCount: clamped })
    }
  }

  /** Waiter picker — the pick is LOCAL: it travels with the next punch /
   *  "Update Order" (serverName prints on the round's KOT). A saved ticket
   *  with a re-picked waiter surfaces the Update Order button (user
   *  request). */
  function pickWaiter(w: string) {
    setWaiterName(w)
  }

  /** '+' beside the Waiter picker — creates a staff account for a new
   *  waiter (supervisor+ only server-side), refreshes the roster, selects
   * them on the current ticket context (committed with the next punch /
   *  Update Order) and KEEPS the dialog open on the freshly raised CRM
   *  Staff profile (user request) — the cashier sees exactly what landed
   * in CRM before closing it. */
  function handleAddWaiter(payload: { name: string; phone?: string }) {
    action.mutate(
      { action: 'add_waiter', name: payload.name, phone: payload.phone || undefined },
      {
        onSuccess: (res) => {
          const name = res.waiter || payload.name
          toast.success(`Waiter added to the roster — ${name}`)
          // select the fresh waiter on the current ticket context
          setWaiterName(name)
          // flip the dialog to the CRM profile view (cleared on close)
          if (res.profile) {
            setWaiterProfile(res.profile)
          } else {
            setAddWaiterDlg(false)
          }
        },
        onError: (e: Error) => toast.error(e.message || 'Could not add waiter'),
      },
    )
  }

  /** Delivery Person picker — the pick is LOCAL: it travels with the next
   *  punch / "Update Order"; a saved ticket with a re-picked rider surfaces
   *  the Update Details button (user request). */
  function pickDeliveryPerson(id: string) {
    setDeliveryPersonId(id)
  }

  /** PreOrderSetupDialog confirm — applies the ticket context chosen
   *  BEFORE the items go in (user request), then the cashier orders from
   *  the menu. dine-in: waiter + pax · room service: room/guest + assigned
   *  waiter · take-away: delivery person + customer name/phone/address. */
  function handlePreSetupConfirm(v: PreSetupValues) {
    if (!preSetup) return
    if (preSetup === 'dine_in') {
      if (v.waiter) setWaiterName(v.waiter)
      setPax(v.pax)
      toast.success(`${tableNumber != null ? `T${tableNumber} ` : ''}ready for orders — ${v.waiter} · ${v.pax} pax`)
    } else if (preSetup === 'room_service') {
      // the popup's own Room/Guest pick applies with the SAME semantics as
      // the Customer Info tab's select: a room with a running room-service
      // ticket opens THAT ticket, a fresh room seeds the new ticket's guest
      // details (user request: room service starts from ONE popup)
      const g = v.reservationId
        ? inHouseGuests.find((x) => x.reservationId === v.reservationId)
        : undefined
      let roomTag = ''
      if (g) {
        const res = applyRoomServiceGuest(g)
        roomTag = `Room ${res.room}`
        if (res.existing) toast.info(`${roomTag} — opened existing ticket`)
      }
      if (v.waiter) setWaiterName(v.waiter)
      toast.success(
        `Room service ready${roomTag ? ` — ${roomTag}` : ''}${v.waiter ? ` · ${v.waiter}` : ''}`,
      )
    } else if (preSetup === 'take_away') {
      if (v.deliveryPersonId) setDeliveryPersonId(v.deliveryPersonId)
      if (v.customerName || v.customerPhone) {
        updatePreGuest({
          ...(v.customerName ? { guestName: v.customerName } : {}),
          ...(v.customerPhone ? { guestPhone: v.customerPhone } : {}),
        })
      }
      if (v.customerAddress) setCustomerAddress(v.customerAddress)
      toast.success(
        v.customerName
          ? `Take-away ready — ${v.customerName}${v.deliveryPersonId ? ` · ${deliveryPersons.find((d) => d.id === v.deliveryPersonId)?.name ?? 'rider assigned'}` : ''}`
          : 'Take-away ready',
      )
    }
    setPreSetup(null)
  }

  /** Delivery person linked to a CRM Guest/Company Profile (user request):
   *  the rider is raised on the property roster from the profile's name +
   *  phone (add_delivery_person, carrying the profile's guestId so the
   *  backend links THAT exact CRM profile) and assigned to this take-away
   *  ticket straight away — the dialog then flips to the CRM profile view
   *  showing the rider's category ("Delivery Person" on fresh profiles). */
  function handleDeliveryProfile(p: GuestProfileInput) {
    const name = `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() || (p.companyName ?? '').trim()
    if (!name) {
      toast.error('The profile carries no name — add one first')
      return
    }
    action.mutate(
      {
        action: 'add_delivery_person',
        name,
        phone: p.phone || undefined,
        guestId: p.id || undefined,
      },
      {
        onSuccess: (res) => {
          const rider = res.deliveryPerson
          if (rider) {
            setDeliveryPersonId(rider.id)
            toast.success(`Delivery person linked — ${rider.name}`)
          } else {
            setDeliveryPersonId('')
            toast.success('Delivery person added')
          }
          // flip the dialog to the CRM profile card (user request)
          if (res.profile) setDeliveryProfile(res.profile)
          else setAddDeliveryDlg(false)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not add delivery person'),
      },
    )
  }

  /** Company picked from the dropdown — drafts just switch; saved tickets
   *  buffer the pick (Update Details commits it) and an empty PAN/address
   *  autofills from the company into the buffer. */
  function pickCompany(id: string) {
    setCompanyId(id)
    const c = companies.find((x) => x.id === id)
    if (!activeOrder) {
      if (c) {
        if (c.panVatNo && !customerPanVat) setCustomerPanVat(c.panVatNo)
        if (c.address && !customerAddress) setCustomerAddress(c.address)
      }
      return
    }
    // saved ticket — autofill empty PAN/address into the buffer; committed
    // together with the company via "Update Details" (user request)
    if (c) {
      setCustBuffer((b) => ({
        ...b,
        ...(c.panVatNo && !(b.panVat ?? activeOrder.customerPanVat ?? '') ? { panVat: c.panVatNo } : {}),
        ...(c.address && !(b.address ?? activeOrder.customerAddress ?? '') ? { address: c.address } : {}),
      }))
    }
  }

  /** '+' button / "Create Company…" — creates the PosCompany and selects it. */
  function handleCreateCompany(payload: { name: string; address: string; panVatNo: string; phone: string }) {
    action.mutate(
      { action: 'create_company', ...payload },
      {
        onSuccess: (res) => {
          const company = (res as { company?: PosCompany }).company
          toast.success(`Company “${payload.name}” created`)
          setCreateCompanyDlg(false)
          setCreateCompanyPrefill({})
          if (company) {
            setCompanyId(company.id)
            if (company.panVatNo && !customerPanVat) setCustomerPanVat(company.panVatNo)
            if (company.address && !customerAddress) setCustomerAddress(company.address)
          }
        },
        onError: (e: Error) => {
          const msg = e.message || 'Could not create company'
          // name clash with an existing active company → just select it
          const clash = companies.find((c) => c.name.toLowerCase() === payload.name.trim().toLowerCase())
          if (/already exists/i.test(msg) && clash) {
            toast.info(`${clash.name} already exists — selected`)
            setCreateCompanyDlg(false)
            setCreateCompanyPrefill({})
            setCompanyId(clash.id)
            if (clash.panVatNo && !customerPanVat) setCustomerPanVat(clash.panVatNo)
            if (clash.address && !customerAddress) setCustomerAddress(clash.address)
            return
          }
          toast.error(msg)
        },
      },
    )
  }

  /** A Guest/Company Profile saved from the shared popup in the Company
   *  search (user request: the same form page the CRM uses) — mirrors it
   *  into the bill-to company (create_company) and carries the contact
   *  person into the ticket's customer fields. */
  function handleProfileToCompany(p: GuestProfileInput) {
    const companyName = (p.companyName ?? '').trim() || `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim()
    const contactName = `${p.title ? `${p.title} ` : ''}${p.firstName ?? ''} ${p.lastName ?? ''}`.trim()
    if (companyName) {
      handleCreateCompany({
        name: companyName,
        address: (p.address ?? '').trim(),
        panVatNo: (p.vatPanNumber ?? '').trim(),
        phone: (p.phone ?? '').trim(),
      })
    }
    if (contactName) {
      if (activeOrder) {
        setCustBuffer((b) => ({ ...b, name: b.name ?? contactName, phone: b.phone ?? (p.phone ?? '') }))
      } else {
        updatePreGuest({ guestName: contactName, guestPhone: p.phone ?? '' })
      }
    }
  }

  /** Table Merge — join tables for a big party; open bills fold onto the
   *  primary table's bill (or move over when the primary has none). */
  function handleMergeTables(primaryTableNumber: number, sourceTableNumbers: number[]) {
    action.mutate(
      { action: 'merge_tables', outletId: outlet?.id, primaryTableNumber, sourceTableNumbers },
      {
        onSuccess: (res) => {
          const moved = (res as { movedTables?: number[] }).movedTables?.length ?? 0
          toast.success(
            `Tables grouped under T${primaryTableNumber}` +
            (moved > 0 ? ` — ${moved} bill${moved > 1 ? 's' : ''} moved` : ''),
          )
          setMergeTablesDlg(false)
          const order = (res as { order?: PosOrder | null }).order
          if (order) {
            resetGuardRef.current = Date.now() + 5000 // grace window for refetch
            setActiveOrderId(order.id)
            setTableNumber(primaryTableNumber)
            setCart([])
            setDiscountPct(0)
          }
        },
        onError: (e: Error) => toast.error(e.message || 'Could not merge tables'),
      },
    )
  }

  // ── HOISTED DERIVATIONS — everything in this block runs BEFORE the
  //    loading/error early returns (rules of hooks): these memos used to
  //    sit after them, so the hook order changed the moment data arrived
  //    ("Rendered more hooks than during the previous render" crash).
  //    All inputs (outletOrders, floorPlan.data, liveTables…) are already
  //    defined above, so the values are identical — only the call order
  //    is fixed. ──
  const activeTable = activeOrder?.tableNumber ?? tableNumber
  const activeGuestName =
    activeOrder?.guestName
    ?? (orderType === 'room_service' ? guest?.guestName : preGuestDetails?.guestName)
    ?? ''

  // ── left-column search — one digit finds the table, the take-away bill
  //    or the room-service ticket (matches table no., bill no., room no.,
  //    guest name and zone). ──
  const tableQuery = tableSearch.trim().toLowerCase()
  // quick-find search scope — the cards grid lists EVERY floor (the old
  // "All floors" dropdown is removed, user request); floor scoping lives
  // in the floor plan's ⋯ menu only
  const searchedTables = tableQuery
    ? liveTables.filter(
        (t) =>
          String(t.number).includes(tableQuery) ||
          (t.zone ?? '').toLowerCase().includes(tableQuery),
      )
    : liveTables
  const searchedTickets = React.useMemo(() => tableQuery
    ? outletOrders.filter((o) => {
        if (o.orderType === 'dine_in' && o.tableNumber != null) return false // tables cover dine-in
        const room = o.reservationId
          ? inHouseGuests.find((g) => g.reservationId === o.reservationId)?.roomNumber
          : undefined
        return (
          (o.billNo ?? '').toLowerCase().includes(tableQuery) ||
          (o.guestName ?? '').toLowerCase().includes(tableQuery) ||
          (room ?? '').toLowerCase().includes(tableQuery)
        )
      })
    : [], [tableQuery, outletOrders, inHouseGuests])

  // Room-service / take-away modes — the Table tab's running row is the
  // whole panel, so the quick-find search filters THOSE tickets directly
  // (room no., guest name, bill no., rider — user request). Dine-in keeps
  // the floor plan + cross-type ticket box above it.
  const searchedTypeOrders = React.useMemo(
    () => orderType === 'dine_in'
      ? []
      : tableQuery
        ? runningTypeOrders.filter((o) => {
            const room = o.reservationId
              ? inHouseGuests.find((g) => g.reservationId === o.reservationId)?.roomNumber
              : undefined
            return (
              (o.billNo ?? '').toLowerCase().includes(tableQuery) ||
              (o.guestName ?? '').toLowerCase().includes(tableQuery) ||
              (room ?? '').toLowerCase().includes(tableQuery) ||
              (o.deliveryPersonName ?? '').toLowerCase().includes(tableQuery)
            )
          })
        : runningTypeOrders,
    [orderType, tableQuery, runningTypeOrders, inHouseGuests],
  )

  // ── visual floor map (Table tab "map" view) — the outlet's slice of the
  //    floor-plan feed: floors, tables (with live open tickets attached) and
  //    a search dim-set. PERF: memoized — these rebuilt array/Set identities
  //    on every render fully re-rendered the CSS-3D floor (perspective +
  //    extruded tops + chair rings) on every keystroke and poll tick.
  //    Derived table numbers (occupied bookings with no PosTable row) stay
  //    on the CARDS view — the map renders geometric rows only.
  const outletFloorTables = React.useMemo(
    () => floorPlan.data?.tables.filter((t) => t.outletId === outlet?.id) ?? [],
    [floorPlan.data, outlet],
  )
  const outletFloors = React.useMemo(
    () => floorPlan.data?.floors.filter((f) => f.outletId === outlet?.id) ?? [],
    [floorPlan.data, outlet],
  )
  // '__auto__' → the outlet's first floor (falling back to the unassigned
  // pool when the outlet has none), '__none__' → the unassigned pool
  const effMapFloorId =
    mapFloorSel === '__auto__' ? outletFloors[0]?.id ?? null
    : mapFloorSel === '__none__' ? null
    : mapFloorSel
  const mapMatchIds = React.useMemo(() => tableQuery
    ? new Set(
        outletFloorTables
          .filter(
            (t) =>
              String(t.number).includes(tableQuery) ||
              (t.zone ?? '').toLowerCase().includes(tableQuery),
          )
          .map((t) => t.id),
      )
    : null, [tableQuery, outletFloorTables])
  // selection ring on the map = the ACTIVE table's row (when it has one)
  const mapSelectedId = activeTable != null
    ? outletFloorTables.find((t) => t.number === activeTable)?.id ?? null
    : null
  // status legend counts over the whole outlet floor plan
  const mapStatusCounts = React.useMemo(
    () => outletFloorTables.reduce<Partial<Record<TableStatus, number>>>((acc, t) => {
      acc[t.status] = (acc[t.status] ?? 0) + 1
      return acc
    }, {}),
    [outletFloorTables],
  )

  // Outlet VAT percent — the most common non-zero rate among the outlet's
  // CURATED (non-Custom) menu items. It used to lean on outletMenu[0],
  // which breaks the moment a non-VAT manual ('Custom') item sorts first
  // ("VAT 0%" on the toggle and the totals row). Falls back to Nepal's 13%.
  const vatRate = React.useMemo(() => {
    const rateCounts = new Map<number, number>()
    for (const m of outletMenu) {
      if (m.category === 'Custom') continue
      const r = Math.round((m.taxRate ?? 0) * 100)
      if (r > 0) rateCounts.set(r, (rateCounts.get(r) ?? 0) + 1)
    }
    return rateCounts.size > 0
      ? Array.from(rateCounts.entries()).sort((a, b) => b[1] - a[1])[0][0]
      : 13
  }, [outletMenu])

  // ── render ──
  // ③ Error State — terminal data failed to load (with retry)
  if (isError) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <ErrorState
          message={(error as Error)?.message}
          onRetry={() => void refetch()}
          className="w-full max-w-md"
        />
      </div>
    )
  }

  // ② Loading State — terminal skeleton (only on cold start with no
  // snapshot; refreshes render instantly from localStorage initialData)
  if (isLoading) {
    return <LoadingState variant="terminal" className="h-full" />
  }

  /** Compact title for an open ticket (queue rows, ticket context line). */
  function ticketTitle(o: PosOrder): string {
    const who = o.guestName || (o.orderType === 'take_away' ? 'Take-away' : 'Walk-in')
    if (o.orderType === 'dine_in' && o.tableNumber != null) return `Table ${o.tableNumber} · ${who}`
    if (o.orderType === 'room_service') return `Room service · ${who}`
    if (o.orderType === 'take_away') return `Take away · ${who}`
    if (o.orderType === 'banquet') return `Banquet · ${who}`
    return who
  }

  function scrollToOrder() {
    orderSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  // ── floor-plan interactions ──
  // Single click selects a table (occupied → opens its newest bill); a
  // SECOND click on the already-active table — or a double-click — opens
  // the all-orders dialog listing every open bill sitting at that table.

  function openTableOrders(n: number) {
    const occ = occupiedByTable.get(n)
    if (!occ || occ.length === 0) {
      toast.info(`Table ${n} has no open bills`)
      return
    }
    setTableOrdersFor(n)
  }

  function handleTableClick(t: PosTable) {
    handleTableNumberClick(t.number)
  }

  /** Number-driven core of the table click — shared by the occupancy CARDS
   *  and the visual floor MAP (live mode) so both views behave identically:
   *  a free table starts the ticket, an occupied table opens its newest
   *  bill, a second click on the ACTIVE table lists every open bill. */
  function handleTableNumberClick(n: number) {
    // second click on the active table → show all its orders — EXCEPT a
    // "Re. Occupied" table (an occupied table whose party came through a
    // booking): its DOUBLE-click opens the booking popup (user request),
    // so the first click must stay inert for the native dblclick to
    // complete. The table's orders stay reachable from the booking
    // popup's billing summary.
    const seatedResv = seatedResvByTable.get(n)
    const isResvOccupied =
      (occupiedByTable.get(n)?.length ?? 0) > 0 && !!seatedResv
    if (orderType === 'dine_in' && activeTable === n && !isResvOccupied) {
      openTableOrders(n)
      return
    }
    selectTable(n)
  }

  function handleTableDoubleClick(t: PosTable) {
    handleTableNumberDoubleClick(t.number)
  }

  /** Number-driven core of the double-click (map + cards share it). */
  function handleTableNumberDoubleClick(n: number) {
    // RESERVED card → the booking's detail popup (user request: guest
    // details + amount/billing summary + View / Edit / Cancel / More).
    // A "Re. Occupied" card (an occupied table whose party came through a
    // booking) opens the SAME popup — its billing rows mirror the table
    // summary popup. Plain occupied tables keep the all-orders popup;
    // free tables toast.
    const occ = occupiedByTable.get(n)
    if ((!occ || occ.length === 0) && todayBookedByTable.has(n)) {
      setResvDetailId(todayBookedByTable.get(n)!.id)
      return
    }
    const seatedResv = seatedResvByTable.get(n)
    if (occ && occ.length > 0 && seatedResv) {
      setResvDetailId(seatedResv.id)
      return
    }
    openTableOrders(n)
  }

  /** Status chip language for the table cards — Open · Occupied ·
   *  Reserved · Out of Order · Cleaning (user request: the card shows the
   *  number LEFT and one of these states RIGHT). */
  function tableStatusMeta(t: PosTable): { label: string; cls: string } {
    const occ = occupiedByTable.get(t.number)
    if (occ && occ.length > 0) {
      // occupied via a SEATED booking → "Re. Occupied" in violet (user
      // request): the party came through a reservation, so the card keeps
      // the booking identity instead of a plain amber Occupied
      if (seatedResvByTable.has(t.number)) {
        return { label: 'Re. Occupied', cls: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300' }
      }
      // every bill at the table already served → "Served"
      const allServed = occ.every((o) => o.status === 'served')
      return allServed
        ? { label: 'Room Served', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' }
        : { label: 'Occupied', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' }
    }
    if (t.status === 'out_of_order') {
      return { label: 'Out of Order', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300' }
    }
    if (todayBookedByTable.has(t.number) || t.status === 'reserved') {
      return { label: 'Reserved', cls: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300' }
    }
    if (t.status === 'dirty') {
      return { label: 'Cleaning', cls: 'bg-muted text-muted-foreground' }
    }
    return { label: 'Open', cls: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300' }
  }


  /** The Customer Info field set (user request) — shared by BOTH hosts:
   *  ① the right column's collapsible "Guest details & notes" panel —
   *     visible ONLY while the table column is COLLAPSED for ordering
   *     space (hidden when expanded: the Customer Info tab carries the
   *     options there);
   *  ② the ⋯ menu's "Guest details & notes" popup — every option stays
   *     one click away regardless of the column state.
   *  `prefix` keeps the two copies' input ids distinct. Same behaviour as
   *  the tab: drafts write the pre-order details directly, saved tickets
   *  buffer edits → "Update Details" commits in one go. */
  function renderCustomerInfoFields(prefix: string) {
    return (
      <>

                {/* Table — dine-in: opens the wide pick-a-table popup
                    (occupied → loads its ticket, free → new ticket /
                    transfer of the loaded one) */}
                {orderType === 'dine_in' && (
                  <div className="col-span-2 space-y-1">
                    <Label className="text-[10px] font-medium text-muted-foreground">Table</Label>
                    <button
                      type="button"
                      onClick={() => { setTablePickerQuery(''); setTablePickerOpen(true) }}
                      className={cn(
                        'flex h-8 w-full items-center gap-1.5 rounded-lg border border-dashed px-2.5 text-[12px] font-semibold transition-colors',
                        activeTable != null
                          ? 'border-transparent bg-muted/60 text-foreground hover:bg-muted'
                          : 'border-orange-300 bg-orange-50 text-orange-700 hover:bg-orange-100 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-300',
                      )}
                    >
                      <Armchair className="size-3.5 shrink-0 text-blue-600" />
                      {activeTable != null ? `Table ${activeTable}` : 'Pick a table'}
                      <ChevronDown className="ml-auto size-3 text-muted-foreground" aria-hidden />
                    </button>
                  </div>
                )}
                {/* Waiter — every order type */}
                <div className="col-span-2 space-y-1 sm:col-span-1">
                  <Label className="text-[10px] font-medium text-muted-foreground">
                    {orderType === 'room_service' ? 'Assigned waiter *' : 'Waiter'}
                  </Label>
                  <div className="flex items-center gap-1">
                    <Select value={assignedWaiter || undefined} onValueChange={pickWaiter}>
                      <SelectTrigger className="h-8 min-w-0 flex-1 rounded-lg bg-muted/40 text-[12px]" aria-label="Waiter for this ticket">
                        <SelectValue placeholder="Assign waiter" />
                      </SelectTrigger>
                      <SelectContent>
                        {waiters.map((w) => (
                          <SelectItem key={w} value={w} className="text-[12px]">{w}</SelectItem>
                        ))}
                        {assignedWaiter && !waiters.includes(assignedWaiter) && (
                          <SelectItem key={assignedWaiter} value={assignedWaiter} className="text-[12px]">{assignedWaiter}</SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                    <button
                      type="button"
                      onClick={() => setAddWaiterDlg(true)}
                      aria-label="Add a new waiter"
                      title="Add a new waiter"
                      className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-amber-300 bg-amber-50 text-amber-700 transition-colors hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                    >
                      <Plus className="size-3.5" />
                    </button>
                  </div>
                </div>
                {/* Pax — dine-in / room-service guest count */}
                <div className="col-span-2 space-y-1 sm:col-span-1">
                  <Label className="text-[10px] font-medium text-muted-foreground">Guests (pax)</Label>
                  <Input
                    inputMode="numeric"
                    type="number"
                    min={1}
                    value={activeOrder ? activeOrder.guestCount ?? 1 : guestCount}
                    onChange={(e) => {
                      const n = Math.max(1, Math.floor(Number(e.target.value) || 1))
                      if (activeOrder) {
                        action.mutate(
                          { action: 'update_guest', orderId: activeOrder.id, guestCount: n },
                          { onError: (err: Error) => toast.error(err.message || 'Could not update pax') },
                        )
                      } else {
                        updatePreGuest({ guestCount: n })
                      }
                    }}
                    className="h-8 rounded-lg bg-muted/40 text-[12px]"
                    aria-label="Guests (pax)"
                  />
                </div>
                {/* Delivery person — take-away */}
                {orderType === 'take_away' && (
                  <div className="col-span-2 space-y-1">
                    <Label className="text-[10px] font-medium text-muted-foreground">Delivery person *</Label>
                    <div className="flex items-center gap-1">
                      <Select value={assignedDeliveryId || undefined} onValueChange={pickDeliveryPerson}>
                        <SelectTrigger className="h-8 min-w-0 flex-1 rounded-lg bg-muted/40 text-[12px]" aria-label="Delivery person for this take-away">
                          <SelectValue placeholder="Assign delivery person" />
                        </SelectTrigger>
                        <SelectContent>
                          {deliveryPersons.map((d) => (
                            <SelectItem key={d.id} value={d.id} className="text-[12px]">
                              <span className="inline-flex items-center gap-1.5">
                                <Bike className="size-3.5 shrink-0 text-amber-600" />
                                <span className="font-semibold">{d.name}</span>
                                {d.phone ? <span className="text-[10px] text-muted-foreground">{d.phone}</span> : null}
                              </span>
                            </SelectItem>
                          ))}
                          {deliveryPersons.length === 0 && (
                            <p className="px-2 py-3 text-center text-xs text-muted-foreground">No delivery persons yet — use + to add one</p>
                          )}
                        </SelectContent>
                      </Select>
                      <button
                        type="button"
                        onClick={() => setAddDeliveryDlg(true)}
                        aria-label="Add a new delivery person"
                        title="Add a delivery person"
                        className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-amber-300 bg-amber-50 text-amber-700 transition-colors hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                      >
                        <Plus className="size-3.5" />
                      </button>
                    </div>
                  </div>
                )}
                {/* Room / Guest — room service */}
                {orderType === 'room_service' && (
                  <div className="col-span-2 space-y-1">
                    <Label className="text-[10px] font-medium text-muted-foreground">Room / Guest *</Label>
                    <Select
                      value={guest?.reservationId ?? (activeOrder?.reservationId ?? '')}
                      onValueChange={(v) => {
                        const g = inHouseGuests.find((x) => x.reservationId === v)
                        if (g) selectGuestForRoomService(g)
                      }}
                    >
                      <SelectTrigger className="h-8 w-full rounded-lg bg-muted/40 text-[12px]" aria-label="Room or in-house guest">
                        <SelectValue placeholder="Select Room" />
                      </SelectTrigger>
                      <SelectContent>
                        {inHouseGuests.map((g) => (
                          <SelectItem key={g.reservationId} value={g.reservationId} className="text-[12px]">
                            <span className="inline-flex items-center gap-2">
                              <BedDouble className="size-3.5 text-violet-600" />
                              <span className="font-semibold">Room {g.roomNumber}</span>
                              <span className="text-[10px] text-muted-foreground">{g.guestName}</span>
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
                {/* Customer name — CRM profile search, same wiring as the tab */}
                <div className="col-span-2 space-y-1">
                  <Label className="text-[10px] font-medium text-muted-foreground">
                    Customer name{orderType === 'take_away' && ' *'}
                  </Label>
                  {(() => {
                    const nameField = custFieldProps('name',
                      activeOrder ? activeOrder.guestName ?? '' : preGuestDetails?.guestName ?? '',
                      (v) => updatePreGuest({ guestName: v }))
                    return (
                      <CrmNameAutocomplete
                        inputId={`${prefix}-name`}
                        value={nameField.value}
                        onChange={nameField.onChange}
                        onPick={applyCrmProfile}
                        invalid={!!custErrors.name}
                        ariaDescribedBy={custErrors.name ? CUST_FIELD_ERROR_IDS.name : undefined}
                      />
                    )
                  })()}
                </div>
                {/* Phone */}
                <div className="col-span-2 space-y-1 sm:col-span-1">
                  <Label htmlFor={`${prefix}-phone`} className="text-[10px] font-medium text-muted-foreground">
                    Phone{orderType === 'take_away' && ' *'}
                  </Label>
                  <Input
                    id={`${prefix}-phone`}
                    type="tel"
                    inputMode="tel"
                    placeholder="98XXXXXXXX"
                    autoComplete="off"
                    className="h-8 rounded-lg bg-muted/40 text-[12px]"
                    {...custFieldProps('phone',
                      activeOrder ? activeOrder.guestPhone ?? '' : preGuestDetails?.guestPhone ?? '',
                      (v) => updatePreGuest({ guestPhone: v }),
                      sanitizePhone)}
                  />
                </div>
                {/* Vat/Pan */}
                <div className="col-span-2 space-y-1 sm:col-span-1">
                  <Label htmlFor={`${prefix}-panvat`} className="text-[10px] font-medium text-muted-foreground">Vat/Pan No.</Label>
                  <Input
                    id={`${prefix}-panvat`}
                    inputMode="numeric"
                    placeholder="6–12 digits"
                    autoComplete="off"
                    className="h-8 rounded-lg bg-muted/40 text-[12px]"
                    {...custFieldProps('panVat',
                      activeOrder ? activeOrder.customerPanVat ?? '' : customerPanVat,
                      (v) => setCustomerPanVat(v),
                      sanitizePanVat)}
                  />
                </div>
                {/* Address */}
                <div className="col-span-2 space-y-1">
                  <Label htmlFor={`${prefix}-address`} className="text-[10px] font-medium text-muted-foreground">
                    Address{orderType === 'take_away' && ' *'}
                  </Label>
                  <Input
                    id={`${prefix}-address`}
                    placeholder="Durbar Marg, Kathmandu"
                    autoComplete="off"
                    className="h-8 rounded-lg bg-muted/40 text-[12px]"
                    {...custFieldProps('address',
                      activeOrder ? activeOrder.customerAddress ?? '' : customerAddress,
                      (v) => setCustomerAddress(v))}
                  />
                </div>
                {/* Company */}
                <div className="col-span-2 space-y-1">
                  <Label className="text-[10px] font-medium text-muted-foreground">Company (bill-to)</Label>
                  <CompanySearchCombo
                    companies={companies}
                    selectedId={activeCompanyId}
                    onPick={(c) => pickCompany(c?.id ?? '')}
                    onClear={() => pickCompany('')}
                    onOpenCreate={(prefill) => {
                      setCreateCompanyPrefill(prefill)
                      setCreateCompanyDlg(true)
                    }}
                  />
                </div>
                {/* Notes */}
                <div className="col-span-2 space-y-1">
                  <Label htmlFor={`${prefix}-notes`} className="text-[10px] font-medium text-muted-foreground">
                    Ticket notes
                  </Label>
                  <textarea
                    id={`${prefix}-notes`}
                    value={
                      activeOrder
                        ? custBuffer.notes ?? activeOrder.notes ?? ''
                        : preGuestDetails?.notes ?? ''
                    }
                    onChange={(e) => {
                      if (activeOrder) {
                        setCustBuffer((b) => ({ ...b, notes: e.target.value }))
                      } else {
                        updatePreGuest({ notes: e.target.value })
                      }
                    }}
                    placeholder="Allergies, occasion, seating preference…"
                    rows={2}
                    className="w-full resize-none rounded-lg bg-muted/40 px-2.5 py-1.5 text-[12px] outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-orange-500/30"
                  />
                </div>
                {/* Update Details — buffered edits on a saved ticket */}
                {activeOrder && pendingCustomerChanges && (
                  <Button
                    className="col-span-2 h-8 gap-1.5 rounded-lg bg-emerald-600 text-[12px] font-bold text-white hover:bg-emerald-700"
                    onClick={updateCustomerDetails}
                    disabled={busy}
                  >
                    {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                    Update Details
                  </Button>
                )}

      </>
    )
  }

  return (
    <div className="flex flex-col gap-3 lg:h-full lg:min-h-0">
      {/* NO bottom padding: the mobile order bar (when visible) is the
          LAST child of this container, so any padding below it is dead
          space at scroll end — pb-16 here used to leave a ~76px gray band
          under the bar. The sticky mechanism keeps the bar over the
          content while scrolling, and at scroll end the bar unmounts
          anyway (bottom reached → the Order panel's own actions take
          over), so the flow ends flush and the module wrapper's p-3
          provides the page's bottom inset. Desktop uses fixed layout, no
          padding either. */}
      {/* ══ THE WORKSPACE — three columns:
            left (Table / Customer Info tabs, fixed) · center (Order Line + Menu List)
            · right (Order Details, ≈35%). Mobile stacks Table-first.
            When the LEFT column is collapsed (hamburger before the menu
            search, user request) the grid drops its first track entirely —
            Menu List + Order Details share the full width for order-taking. ══ */}
      <div
        className={cn(
          'grid gap-3 lg:min-h-0 lg:flex-1',
          tableColHidden
            ? 'lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] xl:gap-4'
            : effTableView === 'map'
              // floor-plan view (user request: mouse-moving fixes) — the
              // left column WIDENS so every table is visible and draggable;
              // the card grid keeps the narrow 220/276px rail
              ? 'lg:grid-cols-[minmax(340px,0.95fr)_minmax(0,1.05fr)_minmax(0,1fr)] xl:grid-cols-[minmax(420px,1fr)_minmax(0,1.1fr)_minmax(0,1fr)] xl:gap-4'
              : 'lg:grid-cols-[220px_minmax(0,1.15fr)_minmax(0,1fr)] xl:grid-cols-[276px_minmax(0,1.15fr)_minmax(0,1fr)] xl:gap-4',
        )}
      >

        {/* ── LEFT COLUMN · TABLE / CUSTOMER INFO TABS — unmounted while
                collapsed; the wide table picker + right-column guest
                details cover everything it offered ── */}
        {!tableColHidden && (
        <section
          aria-label="Table and customer info"
          className="flex min-h-0 flex-col overflow-hidden rounded-2xl bg-card shadow-sm lg:h-full"
        >
          {/* Table + Customer Info tabs — visible for EVERY order type
              (user request: take-away & room service keep the Table tab so
              the floor plan / table search stays reachable; switching the
              order type in the header jumps straight back to Table).
              The Customer Info tab carries the ticket's type under its
              label ("Customer Info · Dine-in" / "· Room Service" /
              "· Take-away") and a
              DOUBLE-CLICK opens the quick type switcher (user request). */}
          <div className="relative flex min-h-0 flex-1 flex-col">
            <Tabs
              value={leftTab}
              onValueChange={(v) => setLeftTab(v as 'table' | 'customer')}
              className="flex min-h-0 flex-1 flex-col gap-0"
            >
              {/* the tabs row — Table · Customer Info · table-actions ⋯.
                  The HAMBURGER (show/hide the table / customer column)
                  lives at ONE FIXED spot now (user request): in the Menu
                  List, in front of the menu categories + search — always
                  reachable, never repositioned whether the column is
                  expanded or collapsed. The three-dots menu sits AFTER the
                  Customer Info tab (user request: it moved out of the
                  Table tab's search row) so layout / grouping / splitting /
                  transfer / booking / the floor-plan switch stay one click
                  away from BOTH tabs. */}
              <div className="flex shrink-0 items-start gap-1 border-b border-border bg-muted/40 p-1.5">
                <TabsList className="h-auto min-w-0 flex-1 justify-start gap-1 rounded-none bg-transparent p-0">
                  <TabsTrigger
                    value="table"
                    className="flex-none gap-1.5 rounded-lg px-3 text-[13px] font-semibold"
                    title="Double-click to switch Dine-in / Room Service / Take-away"
                    onDoubleClick={() => setTableTypeMenu(true)}
                  >
                    <Armchair className="size-4" />
                    Table
                    {/* badge — scoped to the active order type (user request):
                        dine-in → occupied tables (amber); room service → that
                        type's running tickets (violet); take-away → running
                        tickets (amber). Never shows the dine-in table count
                        while the tab is serving another order type. */}
                    {tableTabBadgeCount > 0 && (
                      <span
                        className={cn(
                          'inline-flex min-w-4 items-center justify-center rounded-full px-1 py-px text-[9px] font-bold leading-none text-white',
                          orderType === 'room_service' ? 'bg-violet-500' : 'bg-amber-500',
                        )}
                      >
                        {tableTabBadgeCount}
                      </span>
                    )}
                  </TabsTrigger>
                  <TabsTrigger
                    value="customer"
                    className="min-w-0 flex-none gap-1.5 rounded-lg px-3 text-left text-[13px] font-semibold"
                    title="Double-click to switch Room Service / Take-away"
                    onDoubleClick={() => setCustTypeMenu(true)}
                  >
                    <UserRound className="size-4 shrink-0" />
                    <span className="flex min-w-0 flex-col items-start gap-0.5 leading-none">
                      <span className="truncate">Customer Info</span>
                      {/* the ticket type the tab is currently serving — every
                          type names itself now (user request: dine-in used to
                          be the only one without a suffix) */}
                      {orderType === 'dine_in' && (
                        <span className="flex items-center gap-0.5 truncate text-[9px] font-bold uppercase tracking-wide text-blue-600 dark:text-blue-400">
                          <UtensilsCrossed className="size-2.5" /> Dine-in
                        </span>
                      )}
                      {orderType === 'room_service' && (
                        <span className="flex items-center gap-0.5 truncate text-[9px] font-bold uppercase tracking-wide text-violet-600 dark:text-violet-400">
                          <BedDouble className="size-2.5" /> Room Service
                        </span>
                      )}
                      {orderType === 'take_away' && (
                        <span className="flex items-center gap-0.5 truncate text-[9px] font-bold uppercase tracking-wide text-amber-600 dark:text-amber-400">
                          <ShoppingBag className="size-2.5" /> Take-away
                        </span>
                      )}
                    </span>
                  </TabsTrigger>
                </TabsList>

                {/* table actions ⋯ — RELOCATED (user request): out of this
                    tabs row, down into the Table tab where it sits right
                    AFTER the quick-find search box. The tabs row is just
                    ☰ · Table · Customer Info now. */}
              </div>

            {/* ── TABLE TAB — floor plan with live occupancy ── */}
            <TabsContent value="table" className="mt-0 flex min-h-0 flex-col overflow-hidden">
              {/* pb-24 on mobile keeps the last table cards clear of the
                  sticky order bar that overlays this scroller's bottom */}
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-auto pb-24 lg:pb-0">
                {/* quick-find search + table-actions three-dots menu
                    (replaced the old free/busy/resv legend) */}
                <div className="flex items-center gap-1.5 px-3 pt-3">
                  <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                    <Input
                      value={tableSearch}
                      onChange={(e) => setTableSearch(e.target.value)}
                      placeholder="Find table, takeaway, room…"
                      aria-label="Find a table, take-away or room-service ticket"
                      className="h-8 rounded-lg bg-muted/40 pl-8 pr-7 text-[12px]"
                    />
                    {tableSearch && (
                      <button
                        type="button"
                        onClick={() => setTableSearch('')}
                        aria-label="Clear search"
                        className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <X className="size-3" />
                      </button>
                    )}
                  </div>

                  {/* table actions ⋯ — relocated HERE (user request), right
                      after the search box. The CARDS-mode "All floors"
                      dropdown is REMOVED (user request): the cards grid
                      always lists every floor. The cards / 3D-plan view
                      toggle buttons are GONE too — the switch became the
                      "View Table" submenu (the renamed floor-plan switch):
                      hover → Table Layout (cards) / Floor Plan Layout (3D
                      plan), saved per user per device as before. */}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8 shrink-0 rounded-lg text-muted-foreground hover:text-foreground"
                        aria-label="Table actions"
                        title="Table actions — view, layout, grouping, splitting, transfer, booking"
                      >
                        <EllipsisVertical className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-60">
                      {/* View Table (user request — the floor-plan switch,
                          renamed): hovering opens the two layouts. Dine-in
                          only and only while the admin allows the floor map
                          (Admin Panel → Display); cards stay the only view
                          otherwise. */}
                      {orderType === 'dine_in' && displayFloorMapView && (
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger className="gap-2">
                            <Eye className="size-4" />
                            <span className="flex-1">View Table</span>
                          </DropdownMenuSubTrigger>
                          <DropdownMenuSubContent className="w-52">
                            <DropdownMenuItem onClick={() => pickTableView('cards')}>
                              <LayoutGrid className="size-4" />
                              <span className="flex-1">Table Layout</span>
                              {effTableView === 'cards' && <Check className="size-3.5 text-emerald-600" />}
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => pickTableView('map')}>
                              <Boxes className="size-4" />
                              <span className="flex-1">Floor Plan Layout</span>
                              {effTableView === 'map' && <Check className="size-3.5 text-emerald-600" />}
                            </DropdownMenuItem>
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                      )}
                      <DropdownMenuItem onClick={() => setTableLayoutOpen(true)}>
                        <LayoutPanelLeft className="size-4" />
                        <span className="flex-1">Manage Tables</span>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onClick={() => setMergeTablesDlg(true)}
                        disabled={liveTables.length < 2}
                      >
                        <Link2 className="size-4" />
                        <span className="flex-1">Table Grouping</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => setSplitDlg(true)}
                        disabled={!activeOrder}
                      >
                        <Scissors className="size-4" />
                        <span className="flex-1">Table Splitting</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => setTransferDlg(true)}
                        disabled={!activeOrder}
                      >
                        <ArrowRightLeft className="size-4" />
                        <span className="flex-1">Transfer</span>
                      </DropdownMenuItem>
                      {orderType === 'dine_in' && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onClick={() => {
                              // direct door to the reserve function (user
                              // request) — opens the Start Dine-In Order
                              // popup STRAIGHT on the "Table Reservation"
                              // tab; the current cart/ticket is untouched
                              setPreSetupTab('resv')
                              setPreSetup('dine_in')
                            }}
                          >
                            <CalendarClock className="size-4 text-violet-600" />
                            <span className="flex-1">Book Reservation</span>
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>

                  {/* The standalone Reserve button is GONE (user request):
                      the reservation function now lives INSIDE the Start
                      Dine-In Order popup — its "Table Reservation" tab
                      creates / seats / cancels / no-shows bookings
                      (dine-in only; room service & take-away get no such
                      tab). The today-count badge rides that tab instead.
                      The table-actions ⋯ menu now sits right after the
                      search box (user request) — see above. */}
                </div>

                {/* context strip — table + Pax stepper + the assigned
                    waiter. The pre-order setup popup captures the waiter
                    (dine-in · room service) / delivery person (take-away)
                    before any item is punched; when that popup is
                    cancelled the strip's own inline waiter picker (user
                    request) still lets the cashier assign one right here.
                    After the punch the Table tab shows who serves the
                    ticket: this strip + the occupied table card (dine-in)
                    and the running-ticket cards (room-service waiter ·
                    take-away delivery person).
                    Room-service / take-away show no strip — their tickets
                    live on the cards. While a dine-in table is selected but
                    nobody is assigned yet, the strip keeps an outline glow
                    that points at the pre-order flow. */}
                {(() => {
                  if (orderType !== 'dine_in' || activeTable == null) return null
                  // same precedence as the Customer Info tab — a fresh
                  // re-pick wins over the saved ticket's waiter so "Update
                  // Order" can carry it
                  const activeWaiter = assignedWaiter
                  const guideGlow = !activeWaiter
                  return (
                  <div
                    className={cn(
                      'mx-3 mt-3 space-y-2 rounded-xl border px-3 py-2.5 transition-all duration-300',
                      guideGlow
                        ? 'border-blue-400 bg-blue-50/40 shadow-[0_0_14px_-2px_rgba(59,130,246,0.45)] ring-2 ring-blue-500/40 dark:border-blue-700 dark:bg-blue-950/20'
                        : 'border-border bg-muted/30',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1 text-[12px] font-bold text-foreground">
                          <Armchair className="size-3.5 shrink-0 text-blue-600" />
                          Table T{activeTable}
                        </p>
                        <p className="truncate text-[10px] text-muted-foreground">
                          {(() => {
                            const occ = occupiedByTable.get(activeTable)
                            if (occ && occ.length > 0) {
                              const total = occ.reduce((s, o) => s + o.totalAmount, 0)
                              return `Occupied · ${occ.length > 1 ? `${occ.length} bills · ` : ''}${fmt(total)}`
                            }
                            const resv = todayBookedByTable.get(activeTable)
                            if (resv) {
                              // booking time + live countdown with seconds
                              // (user request) — matches the table card.
                              // PERF: the second-precision countdown is a
                              // LEAF component with its own tick — the main
                              // tree no longer re-renders at 1Hz for it
                              return (
                                <>
                                  {`Reserved · ${resv.guestName} · ${resv.partySize} pax · ${new Date(resv.reservedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
                                  <ResvCountdown reservedAt={resv.reservedAt} />
                                </>
                              )
                            }
                            return 'Available'
                          })()}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className={cn('text-[10px] font-semibold', guideGlow ? 'text-blue-700 dark:text-blue-300' : 'text-muted-foreground')}>Pax</span>
                        <button
                          className="flex size-7 items-center justify-center rounded-full bg-muted text-foreground transition-colors hover:bg-muted/70"
                          aria-label="Fewer guests"
                          onClick={() => setPax((activeOrder?.guestCount ?? preGuestDetails?.guestCount ?? guestCount) - 1)}
                        >
                          <Minus className="size-3" />
                        </button>
                        <span className="w-5 text-center text-[13px] font-bold text-foreground">
                          {activeOrder?.guestCount ?? preGuestDetails?.guestCount ?? guestCount}
                        </span>
                        <button
                          className="flex size-7 items-center justify-center rounded-full bg-muted text-foreground transition-colors hover:bg-muted/70"
                          aria-label="More guests"
                          onClick={() => setPax((activeOrder?.guestCount ?? preGuestDetails?.guestCount ?? guestCount) + 1)}
                        >
                          <Plus className="size-3.5" />
                        </button>
                      </div>
                    </div>

                  {/* Waiter — inline picker (user request): the pre-order
                      popup captures the assignment first, but a CANCELLED
                      popup used to leave this strip with no way to set a
                      waiter ("Waiter —" dead end). The strip now carries
                      the roster itself — same LOCAL pick semantics as the
                      Customer Info tab: travels with the next punch /
                      "Update Order". Concierge-bell icon stays. */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold text-muted-foreground">
                      <ConciergeBell className="size-3" /> Waiter
                    </span>
                    <div className="flex min-w-0 max-w-[200px] flex-1 justify-end">
                      <Select value={activeWaiter || undefined} onValueChange={pickWaiter}>
                        <SelectTrigger
                          className="h-7 w-full max-w-[200px] rounded-lg bg-muted/50 px-2 text-[11px] font-medium"
                          aria-label="Waiter for this table's order"
                        >
                          <SelectValue placeholder="Assign waiter" />
                        </SelectTrigger>
                        <SelectContent>
                          {waiters.map((w) => (
                            <SelectItem key={w} value={w} className="text-[12px]">{w}</SelectItem>
                          ))}
                          {activeWaiter && !waiters.includes(activeWaiter) && (
                            <SelectItem key={activeWaiter} value={activeWaiter} className="text-[12px]">
                              {activeWaiter}
                            </SelectItem>
                          )}
                          {waiters.length === 0 && !activeWaiter && (
                            <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                              No waiters yet
                            </p>
                          )}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  </div>
                  )
                })()}

                {/* table cards */}
                <div className="p-3">
                  {orderType !== 'dine_in' ? (
                    /* Room-service / take-away — the Table tab carries that
                       type's OCCUPIED tickets (user request): a wrapping
                       2-column grid (same rhythm as the dine-in floor plan)
                       of running-ticket cards — room no. + customer name,
                       below items · total · running time + the assigned
                       waiter (room service) / delivery person (take-away),
                       sliding when the card is too narrow.
                       A lone ticket — or the odd one out — spans the FULL row
                       so no dead space is left beside the card (user
                       request: fixed-width cards in a one-line scroller left
                       a large empty gap). ABOVE the grid sits the type's
                       starter button (user request): with running tickets
                       it starts ANOTHER one, with none it starts the FIRST
                       — "Add New Room Service Order" / "New
                       Take-Away Order". The
                       quick-find search filters the grid (room no., guest,
                       rider, bill no.). */
                    <>
                      {/* start a ticket of this type (user request) — the
                          label names it: "Add New Room Service Order" (room
                          service) / "New Take-Away Order" (take-away). Resets the
                          terminal and opens the pre-order setup popup FIRST
                          (room/guest + assigned waiter · delivery person +
                          customer details) — exactly the header's flow. */}
                      <button
                        type="button"
                        onClick={() => usePosTerminalStore.getState().requestNewTicket()}
                        aria-label={orderType === 'room_service' ? 'Add a new room service order' : 'Start a new take-away order'}
                        className={cn(
                          'mb-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed p-2.5 text-[12px] font-bold transition-all hover:shadow-md',
                          orderType === 'room_service'
                            ? 'border-violet-300 bg-violet-50/60 text-violet-700 hover:border-violet-500 hover:bg-violet-100/70 dark:border-violet-800 dark:bg-violet-950/30 dark:text-violet-300 dark:hover:border-violet-600'
                            : 'border-amber-300 bg-amber-50/60 text-amber-700 hover:border-amber-500 hover:bg-amber-100/70 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300 dark:hover:border-amber-600',
                        )}
                      >
                        <Plus className="size-4 shrink-0" />
                        {orderType === 'room_service' ? 'Add New Room Service Order' : 'New Take-Away Order'}
                      </button>
                      {searchedTypeOrders.length > 0 && (
                        <div
                          aria-label={`Running ${orderType === 'room_service' ? 'room-service' : 'take-away'} tickets`}
                          className="grid grid-cols-2 gap-2"
                        >
                          {searchedTypeOrders.map((o, i) => (
                            <RunningTicketCard
                              key={o.id}
                              order={o}
                              index={i + 1}
                              className={cn(
                                'w-full',
                                // lone ticket / odd one out → fill the whole
                                // row instead of leaving an empty half
                                searchedTypeOrders.length === 1 ||
                                  (searchedTypeOrders.length % 2 === 1 && i === searchedTypeOrders.length - 1)
                                  ? 'col-span-2'
                                  : undefined,
                              )}
                              roomNumber={
                                o.reservationId
                                  ? inHouseGuests.find((g) => g.reservationId === o.reservationId)?.roomNumber
                                  : undefined
                              }
                              onPick={() => loadTicket(o)}
                            />
                          ))}
                        </div>
                      )}
                      {tableQuery && searchedTypeOrders.length === 0 && (
                        <p className="rounded-xl bg-muted/40 p-4 text-center text-xs text-muted-foreground">
                          Nothing matches “{tableSearch.trim()}” — try a room no., guest, rider or bill no.
                        </p>
                      )}
                    </>
                  ) : (
                  <>
                  {/* search matches — open take-away / room-service tickets */}
                  {tableQuery && searchedTickets.length > 0 && (
                    <div className="mb-3 rounded-xl bg-card p-2 shadow-sm">
                      <p className="mb-1.5 px-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Open tickets — “{tableSearch.trim()}”
                      </p>
                      <div className="space-y-1">
                        {searchedTickets.slice(0, 6).map((o) => {
                          const meta = TYPE_META[o.orderType] ?? TYPE_META.dine_in
                          const TypeIcon = meta.icon
                          const room = o.reservationId
                            ? inHouseGuests.find((g) => g.reservationId === o.reservationId)?.roomNumber
                            : undefined
                          return (
                            <button
                              key={o.id}
                              onClick={() => { loadTicket(o); setTableSearch('') }}
                              className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-muted/60"
                            >
                              <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-md bg-gradient-to-br text-white', meta.tile)}>
                                <TypeIcon className="size-3.5" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[12px] font-semibold text-foreground">{ticketTitle(o)}</span>
                                <span className="block truncate text-[10px] text-muted-foreground">
                                  {room ? `Room ${room} · ` : ''}{fmt(o.totalAmount)} · {elapsedMinutes(o.createdAt)}m
                                </span>
                              </span>
                              <span className={cn('shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold', queueBadge(o.status).cls)}>
                                {queueBadge(o.status).label}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {effTableView === 'map' ? (
                  /* ── 3D FLOOR PLAN (user request: replaces the flat map) —
                      the outlet's live floor rendered as a 3D room: raised
                      table tops, chair rings, status colors, guest + timer
                      billboards on occupied tables. Clicks mirror the card
                      grid exactly (shared number-driven cores: 1st click
                      selects / opens the newest bill, 2nd click on the
                      ACTIVE table or a double-click opens all its orders, a
                      reserved table's double-click opens the booking popup).
                      The quick-find search dims non-matching tables. Edit
                      Floor adds / modifies / blocks / removes / DRAGS
                      tables right here. The floor chips + zoom strip ABOVE
                      the plan is REMOVED (user request) — floor switching,
                      zoom, 2D/3D and Edit Floor all live in the plan's own
                      ⋯ menu (top-right), so the canvas takes the saved
                      height. ── */
                  <div className="rounded-xl border bg-muted/20 p-2">
                    {floorPlan.isLoading ? (
                      <div className="flex h-[380px] items-center justify-center rounded-xl border border-dashed text-xs text-muted-foreground">
                        Loading the 3D floor plan…
                      </div>
                    ) : floorPlan.isError ? (
                      <div className="flex h-[380px] items-center justify-center rounded-xl border border-dashed p-4 text-center text-xs text-muted-foreground">
                        3D floor plan unavailable right now — switch to Cards to keep working the tables.
                      </div>
                    ) : (
                      <ThreeDFloorPlan
                        tables={outletFloorTables}
                        floors={outletFloors}
                        floorId={effMapFloorId}
                        selectedId={mapSelectedId}
                        onTableClick={(t) => handleTableNumberClick(t.number)}
                        onTableDoubleClick={(t) => handleTableNumberDoubleClick(t.number)}
                        matchIds={mapMatchIds}
                        zoom={mapZoom}
                        onFloorChange={(id) => setMapFloorSel(id === null ? '__none__' : id)}
                        onZoomChange={setMapZoom}
                        showGuestNames={displayGuestNames}
                        className="h-[380px] sm:h-[420px]"
                      />
                    )}
                    {displayFloorLegend && <StatusLegend counts={mapStatusCounts} className="mt-2 px-1" />}
                  </div>
                  ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {searchedTables.map((t) => {
                      const occ = occupiedByTable.get(t.number)
                      const isOccupied = !!occ && occ.length > 0
                      const resv = todayBookedByTable.get(t.number)
                      const isOutOfOrder = !isOccupied && t.status === 'out_of_order'
                      const isReserved = !isOccupied && !isOutOfOrder && (!!resv || t.status === 'reserved')
                      const isDirty = !isOccupied && !isReserved && !isOutOfOrder && t.status === 'dirty'
                      // booking countdown (user request): blink + a LIVE
                      // reverse countdown "in Xm YYs" (minutes WITH seconds)
                      // inside the arriving window; once the fixed time is
                      // DUE and the guest has not been seated, the card
                      // escalates to a RED alert blink (resv-overdue) with a
                      // "guest not in" line — the commitment stands until
                      // the party is seated or the booking is resolved
                      const msUntil = resv ? new Date(resv.reservedAt).getTime() - nowMs : Number.POSITIVE_INFINITY
                      const arriving = !!resv && !isOccupied && msUntil > 0 && msUntil <= RESV_ARRIVING_MS
                      const dueNow = !!resv && !isOccupied && msUntil <= 0
                      // "Re. Occupied" (user request): an occupied table whose
                      // party came through a SEATED booking keeps the
                      // reservation identity — an all-violet card with the
                      // booking guest line
                      const seatedResv = seatedResvByTable.get(t.number)
                      const isResvOccupied = isOccupied && !!seatedResv
                      // "Forcefully Take Table" lives ONLY in the
                      // double-click booking popup's More menu (user
                      // request) — the card itself never grows a button,
                      // the red overdue blink alone stands on the floor
                      const selected = orderType === 'dine_in' && activeTable === t.number
                      const newest = isOccupied && occ ? occ[occ.length - 1] : null
                      const pax = isOccupied && occ ? occ.reduce((m, o) => Math.max(m, o.guestCount), 0) : 0
                      // serving waiters (user request) — after the order is
                      // punched the Table tab shows who serves the ticket;
                      // unique names when the table carries several bills
                      const servingWaiters = occ
                        ? Array.from(new Set(occ.flatMap((o) => { const n = o.serverName?.trim(); return n ? [n] : [] })))
                        : []
                      const status = tableStatusMeta(t)
                      return (
                        /* table attributes (seats / zone / features) are NOT
                           shown on the floor plan any more (user request) —
                           the card carries the number, the live status and
                           the occupancy; the Table Layout dialog keeps the
                           full registry with attributes.
                           role=button div keeps the card keyboard-accessible
                           (Enter / Space) without real <button> semantics —
                           the force-take action moved into the double-click
                           popup (user request), so no nested button remains
                           but the div stays for click/dbl-click handling. */
                        <div
                          key={t.id}
                          role="button"
                          tabIndex={0}
                          aria-pressed={selected}
                          onClick={() => handleTableClick(t)}
                          onDoubleClick={() => handleTableDoubleClick(t)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              handleTableClick(t)
                            }
                          }}
                          title={
                            (isOccupied && occ
                              ? occ.map((o) => `${o.billNo ?? o.id.slice(-6)} · ${fmt(o.totalAmount)}${o.serverName ? ` · ${o.serverName}` : ''}`).join('\n')
                                + (seatedResv ? `\nBooking: ${seatedResv.guestName} (seated)` : '')
                              : resv
                                ? `${resv.guestName} · ${resv.partySize} pax · ${new Date(resv.reservedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                                : `Table ${t.number}`)
                            + (resv && !isOccupied
                                ? '\nDouble-click for the booking details'
                                : isResvOccupied
                                  ? '\nDouble-click for the booking details'
                                  : '\nDouble-click to see all orders for this table')
                          }
                          className={cn(
                            'flex w-full min-h-[76px] flex-col cursor-pointer rounded-xl border p-2.5 text-left transition-all',
                            selected
                              ? // selection glow — unmistakable pre-order feedback
                                'border-blue-500 bg-blue-50/70 ring-2 ring-blue-500/60 shadow-[0_0_16px_-2px_rgba(59,130,246,0.55)] dark:bg-blue-950/40'
                              : isOccupied
                                ? // Re. Occupied (user request): the party came
                                  // through a booking — the card stays ALL
                                  // violet instead of the amber Occupied
                                  isResvOccupied
                                  ? 'border-violet-300 bg-violet-50/60 hover:border-violet-400 dark:border-violet-800 dark:bg-violet-950/30'
                                  : 'border-amber-300 bg-amber-50/60 hover:border-amber-400 dark:border-amber-800 dark:bg-amber-950/30'
                                : isOutOfOrder
                                  ? 'border-rose-300 bg-rose-50/60 dark:border-rose-800 dark:bg-rose-950/30'
                                  : isReserved
                                    ? 'border-violet-300 bg-violet-50/60 hover:border-violet-400 dark:border-violet-800 dark:bg-violet-950/30'
                                    : isDirty
                                      ? 'border-border bg-muted/30 opacity-70'
                                      : 'border-border bg-card hover:border-blue-300 hover:bg-muted/40',
                            // a today booking nearing its committed time
                            // BLINKS the whole card (user request); once the
                            // slot is OVERDUE and nobody sat, the blink
                            // escalates to the red resv-overdue alert
                            (arriving && !dueNow) && 'resv-arriving',
                            dueNow && 'resv-overdue',
                          )}
                        >
                          {/* table number LEFT · live status RIGHT (user
                              request: Open / Occupied / Reserved / Out of
                              Order at a glance) */}
                          <span className="flex items-center justify-between gap-1">
                            <span className="text-[13px] font-bold text-foreground">T{t.number}</span>
                            <span
                              className={cn('whitespace-nowrap rounded-full px-1.5 py-px text-[10px] font-bold uppercase tracking-tight', status.cls)}
                            >
                              {status.label}
                            </span>
                          </span>

                          {isOccupied && occ ? (
                            <span className="mt-1 block space-y-0.5">
                              <span className={cn(
                                'flex items-center gap-1 text-[11px] font-semibold',
                                isResvOccupied
                                  ? 'text-violet-700 dark:text-violet-300'
                                  : 'text-amber-700 dark:text-amber-300',
                              )}>
                                <Users className="size-3 shrink-0" /> Pax {pax}
                                {occ.length > 1 && <span className="opacity-70">· {occ.length} bills</span>}
                              </span>
                              {/* Re. Occupied (user request): this table's
                                  party came through a booking — the violet
                                  "Re:" line keeps that identity on the
                                  card while the bills run */}
                              {seatedResv && (
                                <span className="flex items-center gap-1 text-[10px] font-semibold text-violet-600 dark:text-violet-400">
                                  <CalendarCheck className="size-3 shrink-0" />
                                  <span className="truncate">
                                    {/* Admin Display → Guest names on tables —
                                        masked on shared screens when off */}
                                    Re: {displayGuestNames ? seatedResv.guestName : 'Booking guest'}
                                  </span>
                                </span>
                              )}
                              {servingWaiters.length > 0 && (
                                <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                                  <ConciergeBell className="size-3 shrink-0" />
                                  <span className="truncate" title={servingWaiters.join(' · ')}>{servingWaiters.join(' · ')}</span>
                                </span>
                              )}
                              <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                                <Timer className="size-3 shrink-0" />
                                {newest ? elapsedMinutes(newest.createdAt) : 0}m · {fmt(occ.reduce((s, o) => s + o.totalAmount, 0))}
                              </span>
                              {/* an occupied table that ALSO holds a today
                                  booking shows the commitment line (user
                                  request — the card answers "who is this
                                  table for next", not just "busy") */}
                              {resv && (
                                <span className="flex items-center gap-1 text-[10px] font-semibold text-violet-600 dark:text-violet-400">
                                  <CalendarClock className="size-3 shrink-0" />
                                  <span className="truncate">
                                    Next: {displayGuestNames ? resv.guestName : 'booking'} · {new Date(resv.reservedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                  </span>
                                </span>
                              )}
                            </span>
                          ) : isReserved && resv ? (
                            <span className="mt-1 block space-y-0.5">
                              <span className="block truncate text-[11px] font-semibold text-violet-700 dark:text-violet-300" title={displayGuestNames ? resv.guestName : undefined}>
                                {/* Admin Display → Guest names on tables */}
                                {displayGuestNames ? resv.guestName : `Reserved · ${resv.partySize} pax`}
                              </span>
                              <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                                <CalendarClock className="size-3 shrink-0" />
                                <span className="truncate">
                                  {new Date(resv.reservedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {resv.partySize} pax
                                  {/* LIVE reverse countdown (user request:
                                      minutes WITH seconds — "in 12m 05s",
                                      ticking every second as the committed
                                      slot approaches) */}
                                  {arriving && (
                                    <span className="font-bold tabular-nums text-violet-600 dark:text-violet-400">
                                      {' '}· in {resvCountdownLabel(msUntil)}
                                    </span>
                                  )}
                                  {dueNow && (
                                    <span className="font-bold tabular-nums text-rose-600 dark:text-rose-400">
                                      {' '}· due {resvCountdownLabel(-msUntil)} ago
                                    </span>
                                  )}
                                </span>
                              </span>
                              {/* OVERDUE alert (user request): the fixed time
                                  arrived and the guest is NOT seated — a red
                                  "guest not in" line joins the blink so staff
                                  chase the booking immediately. The take-back
                                  action itself lives ONLY in the double-click
                                  booking popup's More menu (user request) —
                                  never on the floor card. */}
                              {dueNow && (
                                <span className="flex items-center gap-1 rounded-md bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                                  <TriangleAlert className="size-3 shrink-0 animate-pulse" />
                                  Guest not in — call / chase
                                </span>
                              )}
                            </span>
                          ) : null}
                        </div>
                      )
                    })}
                  </div>
                  )}

                  {/* empty state — counts the ACTIVE view's tables (the map
                      renders geometric rows only; derived numbers stay on
                      the cards) */}
                  {(effTableView === 'map'
                    ? outletFloorTables.length === 0
                    : searchedTables.length === 0
                  ) && searchedTickets.length === 0 && (
                    <p className="rounded-xl bg-muted/40 p-4 text-center text-xs text-muted-foreground">
                      {tableQuery
                        ? `Nothing matches “${tableSearch.trim()}” — try a table number, room or bill no.`
                        : 'No tables for this outlet yet.'}
                    </p>
                  )}

                  {/* today's upcoming bookings for this outlet */}
                  {todayUpcoming.length > 0 && (
                    <div className="mt-3 rounded-lg border border-violet-200 bg-violet-50/60 px-2.5 py-2 text-[11px] dark:border-violet-900 dark:bg-violet-950/40">
                      <p className="mb-1 font-semibold text-violet-700 dark:text-violet-300">
                        Today’s bookings ({todayUpcoming.length})
                      </p>
                      <ul className="space-y-0.5">
                        {todayUpcoming.slice(0, 4).map((r) => (
                          // live countdown on near-term commitments (user
                          // request) — matches the blinking table card,
                          // minutes WITH seconds. PERF: leaf component owns
                          // its 1s tick (the main tree stays on the coarse
                          // 30s clock)
                          <li key={r.id} className="flex items-center gap-1.5 text-violet-600 dark:text-violet-400">
                            <CalendarClock className="size-3 shrink-0" />
                            <span className="font-semibold">T{r.tableNumber ?? '—'}</span>
                            <span className="truncate">
                              {new Date(r.reservedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {r.guestName} · {r.partySize} pax
                              <ResvCountdown reservedAt={r.reservedAt} />
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  </>
                  )}
                </div>
              </div>
            </TabsContent>

            {/* ── CUSTOMER INFO TAB — persisted to the real-time DB ──
                Field order (user request): Table · Waiter · Delivery Person
                (take-away) · (type-specific) · Customer Name · Phone no ·
                Address · Vat/Pan No · Company —
                the Customer Name box searches the CRM Profile database
                inline (3+ characters or 6+ digits) with no dropdown arrow or
                "+" inside the input; the "Link profile" + "+" buttons moved
                to the bottom, after Company, on the right side. */}
            <TabsContent value="customer" className="mt-0 flex min-h-0 flex-col overflow-hidden">
              <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-y-auto p-3">
                {/* Table — dine-in tickets (the same floor picker as the
                    Table tab; occupied tables open their ticket) */}
                {orderType === 'dine_in' && (
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-medium text-muted-foreground">
                      Table <span className="text-rose-500">*</span>
                    </Label>
                    <Select
                      value={activeTable != null ? String(activeTable) : ''}
                      onValueChange={(v) => selectTable(Number(v))}
                    >
                      <SelectTrigger
                        className="h-9 w-full rounded-lg bg-muted/40 text-[13px] font-medium"
                        aria-label="Table for this dine-in ticket"
                      >
                        <SelectValue placeholder="Select table" />
                      </SelectTrigger>
                      <SelectContent>
                        {liveTables.map((t) => {
                          const occ = occupiedByTable.get(t.number)
                          return (
                            <SelectItem key={t.id} value={String(t.number)} className="text-[13px]">
                              <span className="inline-flex items-center gap-2">
                                <Armchair className="size-3.5 shrink-0 text-blue-600" />
                                <span className="font-semibold">T{t.number}</span>
                                <span className="text-[11px] text-muted-foreground">
                                  {occ && occ.length > 0
                                    ? `Occupied · ${fmt(occ.reduce((s, o) => s + o.totalAmount, 0))}`
                                    : t.status === 'out_of_order'
                                      ? 'Out of order'
                                      : todayBookedByTable.has(t.number)
                                        ? 'Reserved'
                                        : t.status === 'dirty'
                                          ? 'Cleaning'
                                          : 'Available'}
                                </span>
                              </span>
                            </SelectItem>
                          )
                        })}
                        {liveTables.length === 0 && (
                          <p className="px-2 py-3 text-center text-xs text-muted-foreground">No tables yet</p>
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {/* Waiter — every order type (dine-in & room-service carry the
                    mandatory *; the pick travels with the next punch) */}
                <div className="space-y-1.5">
                  <Label className="text-[11px] font-medium text-muted-foreground">
                    {orderType === 'room_service' ? 'Assigned Waiter' : 'Waiter'}
                    {orderType !== 'take_away' && <span className="text-rose-500"> *</span>}
                  </Label>
                  <div className="flex items-center gap-1.5">
                    <div className="min-w-0 flex-1">
                      <Select value={assignedWaiter || undefined} onValueChange={pickWaiter}>
                        <SelectTrigger
                          className="h-9 w-full rounded-lg bg-muted/40 text-[13px] font-medium"
                          aria-label="Waiter assigned to this order"
                        >
                          <SelectValue placeholder="Assign waiter" />
                        </SelectTrigger>
                        <SelectContent>
                          {waiters.map((w) => (
                            <SelectItem key={w} value={w} className="text-[13px]">{w}</SelectItem>
                          ))}
                          {assignedWaiter && !waiters.includes(assignedWaiter) && (
                            <SelectItem key={assignedWaiter} value={assignedWaiter} className="text-[13px]">
                              {assignedWaiter}
                            </SelectItem>
                          )}
                        </SelectContent>
                      </Select>
                    </div>
                    {/* quick-add a new waiter to the roster (staff account) */}
                    <button
                      type="button"
                      onClick={() => setAddWaiterDlg(true)}
                      aria-label="Add a new waiter"
                      title="Add a new waiter"
                      className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-amber-300 bg-amber-50 text-amber-700 transition-colors hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                    >
                      <Plus className="size-4" />
                    </button>
                  </div>
                </div>

                {/* take-away: the rider delivering this order — mandatory
                    before the order can be punched, and it sits right after
                    Waiter (user request: Table · Waiter · Delivery Person ·
                    Name · Phone · Address order). The "+" opens the
                    CRM-linked picker: find a profile by 3+ characters, or
                    create one through the shared form. */}
                {orderType === 'take_away' && (
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-medium text-muted-foreground">
                      Delivery Person <span className="text-rose-500">*</span>
                    </Label>
                    <div className="flex items-center gap-1.5">
                      <div className="min-w-0 flex-1">
                        <Select value={assignedDeliveryId || undefined} onValueChange={pickDeliveryPerson}>
                          <SelectTrigger
                            className="h-9 w-full rounded-lg bg-muted/40 text-[13px] font-medium"
                            aria-label="Delivery person for this take-away"
                          >
                            <SelectValue placeholder="Assign delivery person" />
                          </SelectTrigger>
                          <SelectContent>
                            {deliveryPersons.map((d) => (
                              <SelectItem key={d.id} value={d.id} className="text-[13px]">
                                <span className="inline-flex items-center gap-2">
                                  <Bike className="size-3.5 shrink-0 text-amber-600" />
                                  <span className="font-semibold">{d.name}</span>
                                  {d.phone ? <span className="text-[11px] text-muted-foreground">{d.phone}</span> : null}
                                </span>
                              </SelectItem>
                            ))}
                            {deliveryPersons.length === 0 && (
                              <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                                No delivery persons yet — use + to add one
                              </p>
                            )}
                          </SelectContent>
                        </Select>
                      </div>
                      {/* CRM-linked rider picker — search profiles / create */}
                      <button
                        type="button"
                        onClick={() => setAddDeliveryDlg(true)}
                        aria-label="Add a new delivery person"
                        title="Add a delivery person — linked to the CRM Profile database"
                        className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-amber-300 bg-amber-50 text-amber-700 transition-colors hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                      >
                        <Plus className="size-4" />
                      </button>
                    </div>
                  </div>
                )}

                {/* room-service: the in-house guest this ticket charges to
                    (sits in the "table" slot for room service) */}
                {orderType === 'room_service' && (
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-medium text-muted-foreground">
                      Room / Guest <span className="text-rose-500">*</span>
                    </Label>
                    <Select
                      value={guest?.reservationId ?? (activeOrder?.reservationId ?? '')}
                      onValueChange={(v) => {
                        const g = inHouseGuests.find((x) => x.reservationId === v)
                        if (g) selectGuestForRoomService(g)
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

                {/* Customer Name — inline CRM Profile database search (user
                    request): typing 3+ characters (or 6+ digits) surfaces the
                    matching Guest/Company Profiles right under the box — no
                    dropdown arrow, no "+" inside the input. Picking a profile
                    auto-fills the contact fields; nothing matches → create
                    through the SAME shared popup form. */}
                <div className="space-y-1.5">
                  <Label htmlFor="pos-customer-name" className="text-[11px] font-medium text-muted-foreground">
                    Customer Name
                    {orderType === 'take_away' && <span className="text-rose-500"> *</span>}
                  </Label>
                  {(() => {
                    const nameField = custFieldProps('name',
                      activeOrder ? activeOrder.guestName ?? '' : preGuestDetails?.guestName ?? '',
                      (v) => updatePreGuest({ guestName: v }))
                    return (
                      <CrmNameAutocomplete
                        inputId="pos-customer-name"
                        value={nameField.value}
                        onChange={nameField.onChange}
                        onPick={applyCrmProfile}
                        invalid={!!custErrors.name}
                        ariaDescribedBy={custErrors.name ? CUST_FIELD_ERROR_IDS.name : undefined}
                      />
                    )
                  })()}
                  {custErrors.name && (
                    <FieldError id={CUST_FIELD_ERROR_IDS.name}>{custErrors.name}</FieldError>
                  )}
                </div>

                {/* Phone — 9–10 digits, or "+" for international (no limit);
                    mandatory for take-away */}
                <div className="space-y-1.5">
                  <Label htmlFor="pos-customer-phone" className="text-[11px] font-medium text-muted-foreground">
                    Phone no.
                    {orderType === 'take_away' && <span className="text-rose-500"> *</span>}
                  </Label>
                  <div className="relative">
                    <Phone className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                    <Input
                      id="pos-customer-phone"
                      type="tel"
                      inputMode="tel"
                      placeholder="98XXXXXXXX"
                      autoComplete="off"
                      className="h-9 rounded-lg bg-muted/40 pl-8 text-[13px]"
                      {...custFieldProps('phone',
                        activeOrder ? activeOrder.guestPhone ?? '' : preGuestDetails?.guestPhone ?? '',
                        (v) => updatePreGuest({ guestPhone: v }),
                        sanitizePhone)}
                    />
                  </div>
                  {(() => {
                    const shown = activeOrder
                      ? custBuffer.phone ?? activeOrder.guestPhone ?? ''
                      : preGuestDetails?.guestPhone ?? ''
                    if (custErrors.phone) {
                      return (
                        <FieldError id={CUST_FIELD_ERROR_IDS.phone}>{custErrors.phone}</FieldError>
                      )
                    }
                    return shown && !isValidPhone(shown) ? (
                      <p className="text-[10px] font-medium text-rose-600 dark:text-rose-400">
                        Enter a 9–10 digit number — or start with + for international.
                      </p>
                    ) : null
                  })()}
                </div>

                {/* Address — mandatory for take-away (delivery destination) */}
                <div className="space-y-1.5">
                  <Label htmlFor="pos-customer-address" className="text-[11px] font-medium text-muted-foreground">
                    Address
                    {orderType === 'take_away' && <span className="text-rose-500"> *</span>}
                  </Label>
                  <div className="relative">
                    <MapPin className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                    <Input
                      id="pos-customer-address"
                      placeholder="Durbar Marg, Kathmandu"
                      autoComplete="off"
                      className="h-9 rounded-lg bg-muted/40 pl-8 text-[13px]"
                      {...custFieldProps('address',
                        activeOrder ? activeOrder.customerAddress ?? '' : customerAddress,
                        (v) => setCustomerAddress(v))}
                    />
                  </div>
                  {custErrors.address && (
                    <FieldError id={CUST_FIELD_ERROR_IDS.address}>{custErrors.address}</FieldError>
                  )}
                </div>

                {/* Pan/Vat No. — numeric, 6+ digits (after Address — user
                    request: Name · Phone · Address · Vat/Pan order) */}
                <div className="space-y-1.5">
                  <Label htmlFor="pos-customer-panvat" className="text-[11px] font-medium text-muted-foreground">Vat/Pan No.</Label>
                  <div className="relative">
                    <FileText className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                    <Input
                      id="pos-customer-panvat"
                      type="text"
                      inputMode="numeric"
                      placeholder="6–12 digits"
                      autoComplete="off"
                      className="h-9 rounded-lg bg-muted/40 pl-8 text-[13px]"
                      {...custFieldProps('panVat',
                        activeOrder ? activeOrder.customerPanVat ?? '' : customerPanVat,
                        (v) => setCustomerPanVat(v),
                        sanitizePanVat)}
                    />
                  </div>
                  {(() => {
                    const shown = activeOrder
                      ? custBuffer.panVat ?? activeOrder.customerPanVat ?? ''
                      : customerPanVat
                    return shown && !isValidPanVat(shown) ? (
                      <p className="text-[10px] font-medium text-rose-600 dark:text-rose-400">
                        PAN/VAT No. must be at least 6 digits.
                      </p>
                    ) : null
                  })()}
                </div>

                {/* Company — search by name or PAN/VAT, quick-create via popup / "+" */}
                <div className="space-y-1.5">
                  <Label className="text-[11px] font-medium text-muted-foreground">Company</Label>
                  <div className="flex items-center gap-1.5">
                    <CompanySearchCombo
                      companies={companies}
                      selectedId={activeCompanyId}
                      onPick={(c) => pickCompany(c?.id ?? '')}
                      onClear={() => pickCompany('')}
                      onOpenCreate={(prefill) => {
                        setCreateCompanyPrefill(prefill)
                        setCreateCompanyDlg(true)
                      }}
                    />
                  </div>
                  {activeCompany && (
                    <p className="text-[10px] leading-snug text-muted-foreground">
                      Bill-to: {activeCompany.name}
                      {activeCompany.panVatNo ? ` · PAN ${activeCompany.panVatNo}` : ''}
                      {activeCompany.address ? ` · ${activeCompany.address}` : ''}
                    </p>
                  )}
                </div>

                {/* "Link profile" + "+" — RELOCATED here from the Customer
                    Name row (user request): sits at the bottom, after the
                    Company field, on the right side. */}
                <div className="flex items-center justify-end gap-1 border-t border-border pt-2">
                  <ProfileLinkButtons onPick={applyCrmProfile} />
                </div>
              </div>

              {/* Update Details — appears while the tab carries unsaved edits
                  on a saved ticket and commits the whole buffer in one go
                  (user request: the tab's own update button at its bottom) */}
              {activeOrder && pendingCustomerChanges && (
                <div className="shrink-0 border-t border-border bg-card p-2.5">
                  <Button
                    className="h-9 w-full gap-1.5 rounded-lg bg-emerald-600 text-[12px] font-bold text-white shadow-sm hover:bg-emerald-700"
                    onClick={updateCustomerDetails}
                    disabled={busy}
                  >
                    {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                    Update Details
                  </Button>
                </div>
              )}
            </TabsContent>

              {/* ── Customer Info tab double-click → order-type switcher ──
                  Dine-in / Room Service / Take-away flip the ticket type
                  immediately; the current type is highlighted. After a
                  switch the terminal AUTO-REDIRECTS to the Table tab (user
                  request). Click-away closes. */}
              {custTypeMenu && (
                <>
                  <button
                    type="button"
                    aria-label="Close the order-type switcher"
                    className="fixed inset-0 z-40 cursor-default"
                    onClick={() => setCustTypeMenu(false)}
                  />
                  <div
                    role="menu"
                    aria-label="Switch order type"
                    className="absolute right-2 top-2 z-50 w-44 overflow-hidden rounded-xl border border-border bg-card shadow-lg"
                  >
                    <p className="border-b border-border bg-muted/50 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Switch type
                    </p>
                    {([
                      { id: 'dine_in' as const, label: 'Dine-in', icon: UtensilsCrossed, cls: 'text-blue-600 dark:text-blue-400' },
                      { id: 'room_service' as const, label: 'Room Service', icon: BedDouble, cls: 'text-violet-600 dark:text-violet-400' },
                      { id: 'take_away' as const, label: 'Take-away', icon: ShoppingBag, cls: 'text-amber-600 dark:text-amber-400' },
                    ]).map((opt) => {
                      const Icon = opt.icon
                      const active = orderType === opt.id
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          onClick={() => switchTypeFromCustomerTab(opt.id)}
                          className={cn(
                            'flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] font-semibold transition-colors hover:bg-muted/60',
                            active ? 'text-foreground' : 'text-muted-foreground',
                          )}
                        >
                          <Icon className={cn('size-4 shrink-0', opt.cls)} />
                          <span className="flex-1">{opt.label}</span>
                          {active && <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden />}
                        </button>
                      )
                    })}
                  </div>
                </>
              )}

              {/* ── Table tab double-click → order-type switcher + RUNNING
                  tables in ONE row line (user request): flip Dine-in /
                  Room Service / Take-away, and a single horizontal line of
                  every running table/ticket at this outlet — click a chip to
                  open that ticket. Click-away closes. */}
              {tableTypeMenu && (
                <>
                  <button
                    type="button"
                    aria-label="Close the order-type switcher"
                    className="fixed inset-0 z-40 cursor-default"
                    onClick={() => setTableTypeMenu(false)}
                  />
                  <div
                    role="menu"
                    aria-label="Switch order type and running tables"
                    className="absolute left-2 right-2 top-2 z-50 overflow-hidden rounded-xl border border-border bg-card shadow-lg"
                  >
                    <p className="border-b border-border bg-muted/50 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Switch type
                    </p>
                    <div className="grid grid-cols-3">
                      {([
                        { id: 'dine_in' as const, label: 'Dine-in', icon: UtensilsCrossed, cls: 'text-blue-600 dark:text-blue-400' },
                        { id: 'room_service' as const, label: 'Room Service', icon: BedDouble, cls: 'text-violet-600 dark:text-violet-400' },
                        { id: 'take_away' as const, label: 'Take-away', icon: ShoppingBag, cls: 'text-amber-600 dark:text-amber-400' },
                      ]).map((opt) => {
                        const Icon = opt.icon
                        const active = orderType === opt.id
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={active}
                            onClick={() => switchTypeFromTableTab(opt.id)}
                            className={cn(
                              'flex flex-col items-center gap-1 px-2 py-2.5 text-[11px] font-semibold transition-colors hover:bg-muted/60',
                              active ? 'text-foreground' : 'text-muted-foreground',
                            )}
                          >
                            <Icon className={cn('size-4.5 shrink-0', opt.cls)} />
                            <span>{opt.label}</span>
                            {active && <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden />}
                          </button>
                        )
                      })}
                    </div>
                    {/* RUNNING row — ONE line, scoped to the ACTIVE order
                        type (user request): dine-in lists its running
                        tables as compact chips; room-service / take-away
                        list that type's occupied tickets as rich cards
                        (room/TA count + customer name, below items ·
                        total · running time; take-away adds the delivery
                        person, sliding when hidden). Click a card to open
                        that ticket. */}
                    <div className="border-t border-border">
                      <p className="px-3 pb-1 pt-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Running {orderType === 'dine_in' ? 'tables' : orderType === 'room_service' ? 'room service' : 'take-away'} ({runningTypeOrders.length})
                      </p>
                      <div
                        className={cn(
                          'gap-1.5 overflow-x-auto px-3 pb-2 pt-0.5 [scrollbar-width:thin]',
                          orderType === 'dine_in' ? 'flex items-center' : 'flex',
                        )}
                        aria-label="Running tables and tickets"
                      >
                        {runningTypeOrders.length === 0 ? (
                          <p className="py-1 text-[11px] text-muted-foreground">
                            No running {orderType === 'dine_in' ? 'tables' : orderType === 'room_service' ? 'room-service tickets' : 'take-away tickets'}
                          </p>
                        ) : orderType === 'dine_in' ? (
                          runningTypeOrders.map((o) => {
                            const meta = TYPE_META[o.orderType] ?? TYPE_META.dine_in
                            const TypeIcon = meta.icon
                            const label =
                              o.tableNumber != null ? `T${o.tableNumber}`
                              : (o.billNo ?? (o.guestName ? o.guestName.split(/\s+/)[0] : 'Table'))
                            return (
                              <button
                                key={o.id}
                                type="button"
                                onClick={() => { loadTicket(o); setTableTypeMenu(false) }}
                                title={`${ticketTitle(o)} · ${fmt(o.totalAmount)} · ${elapsedMinutes(o.createdAt)}m`}
                                className="flex shrink-0 items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-700 transition-colors hover:bg-muted/70 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300"
                              >
                                <TypeIcon className="size-3 shrink-0" />
                                <span className="max-w-[110px] truncate">{label}</span>
                                <span className="tabular-nums opacity-80">{fmt(o.totalAmount)}</span>
                              </button>
                            )
                          })
                        ) : (
                          runningTypeOrders.map((o, i) => (
                            <RunningTicketCard
                              key={o.id}
                              order={o}
                              index={i + 1}
                              className="w-[150px]"
                              roomNumber={
                                o.reservationId
                                  ? inHouseGuests.find((g) => g.reservationId === o.reservationId)?.roomNumber
                                  : undefined
                              }
                              onPick={() => { loadTicket(o); setTableTypeMenu(false) }}
                            />
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </Tabs>
          </div>
        </section>
        )}

        {/* ── CENTER COLUMN · MENU LIST (the order-line tabs live in the
            toolbar row below the app header now) ──
            max-h below lg (user request: "always visible 'all item or menu
            category' when content scroll of menu list column"): the card is
            capped at ~3/4 of the viewport so the ITEM GRID scrolls
            INTERNALLY — the search row + the All-Items / category chips
            stay pinned at the card top while the content scrolls under
            them. At lg+ the three-column workspace already fixes the card
            to the row height, so the cap only applies to the stacked
            (mobile / tablet) layout. ── */}
        <section
          aria-label="Menu list"
          className="flex min-h-0 max-h-[75dvh] flex-col overflow-hidden rounded-2xl bg-card shadow-sm lg:flex-1 lg:max-h-none"
        >
            <div className="flex items-center gap-2 px-4 py-3">
              <h3 className="text-[15px] font-bold tracking-tight text-foreground">Menu List</h3>
              <div className="ml-auto flex items-center gap-1.5">
                {/* outlet picker — the mock's filter position; filters which menu shows.
                    The pick becomes this user's default outlet (POS Settings). */}
                <Select
                  value={outlet?.id}
                  onValueChange={pickOutlet}
                >
                  <SelectTrigger
                    aria-label="Outlet"
                    className="h-8 w-auto max-w-[170px] gap-1.5 rounded-lg bg-muted/50 px-2.5 text-xs font-semibold"
                  >
                    <SelectValue placeholder="Outlet" />
                  </SelectTrigger>
                  <SelectContent>
                    {outlets.map((o) => {
                      const Icon = OUTLET_ICONS[o.type] ?? UtensilsCrossed
                      return (
                        <SelectItem key={o.id} value={o.id} className="text-xs">
                          <span className="inline-flex items-center gap-1.5">
                            <Icon className="size-3.5 text-blue-600" /> {o.name}
                          </span>
                        </SelectItem>
                      )
                    })}
                  </SelectContent>
                </Select>
                {/* ⋯ menu — Menu manager + the menu icon density (user
                    request: touch screens show category/item icons, non-touch
                    screens hide them; also editable in POS Settings) */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 text-muted-foreground"
                      aria-label="Menu list options"
                    >
                      <EllipsisVertical className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-60">
                    <DropdownMenuItem onClick={() => setMenuMgrOpen(true)}>
                      <BookOpen className="size-4" /> Menu manager
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => toggleMenuCategories()}>
                      {menuCatHidden ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
                      <span className="flex-1">{menuCatHidden ? 'Show categories' : 'Hide categories'}</span>
                    </DropdownMenuItem>
                    {/* left-column collapse (user request) — same switch as the
                        hamburger in front of the search box, kept here too so
                        the layout controls live in one place */}
                    <DropdownMenuItem onClick={() => toggleTableColumn()}>
                      <LayoutPanelLeft className="size-4" />
                      <span className="flex-1">{tableColHidden ? 'Show table column' : 'Hide table column (more ordering space)'}</span>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <p className="px-2 pb-1 pt-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Menu icons
                    </p>
                    <DropdownMenuItem onClick={() => { pickIconStyle('touch'); toast.success('Touch screen — menu icons shown') }}>
                      <MonitorSmartphone className="size-4" />
                      <span className="flex-1">Touch screen (icons)</span>
                      {iconStyle === 'touch' && <Check className="size-3.5 text-emerald-600" />}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => { pickIconStyle('standard'); toast.success('Non-touch — menu icons hidden') }}>
                      <MousePointer2 className="size-4" />
                      <span className="flex-1">Non-touch (no icons)</span>
                      {iconStyle === 'standard' && <Check className="size-3.5 text-emerald-600" />}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => { pickIconStyle('auto'); toast.success(`Auto-detect — ${resolveShowIcons('auto') ? 'touch screen, icons shown' : 'non-touch, icons hidden'}`) }}>
                      <Zap className="size-4" />
                      <span className="flex-1">Auto-detect</span>
                      {iconStyle === 'auto' && <Check className="size-3.5 text-emerald-600" />}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>

            {/* table-column hamburger + categories toggle + pill search —
                the show/hide TABLE / CUSTOMER COLUMN toggle sits at its
                ONE FIXED position here (user request): in the Menu List,
                in FRONT of the menu categories + search — always in the
                same spot whether the left column is expanded or hidden.
                The second button collapses the category rail (also in
                the ⋯ menu). */}
            <div className="flex items-center gap-2 px-4 pb-3">
              <Button
                variant="outline"
                size="icon"
                className={cn(
                  'size-10 shrink-0 rounded-full',
                  tableColHidden
                    ? 'border-orange-300 bg-orange-50 text-orange-600 hover:bg-orange-100 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-300'
                    : 'text-muted-foreground',
                )}
                aria-label={tableColHidden ? 'Show the table / customer column' : 'Hide the table / customer column'}
                aria-expanded={!tableColHidden}
                title={tableColHidden ? 'Show the table / customer column' : 'Hide the table / customer column — more space for ordering'}
                onClick={() => toggleTableColumn()}
              >
                {tableColHidden ? <PanelLeftOpen className="size-4" /> : <HamburgerIcon className="size-4" />}
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="size-10 shrink-0 rounded-full text-muted-foreground"
                aria-label={menuCatHidden ? 'Expand menu categories' : 'Collapse menu categories'}
                aria-expanded={!menuCatHidden}
                aria-controls="menu-categories"
                title={menuCatHidden ? 'Show the menu categories' : 'Hide the menu categories'}
                onClick={() => toggleMenuCategories()}
              >
                {menuCatHidden ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
              </Button>
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search menu items"
                  aria-label="Search menu items"
                  className="h-10 rounded-full border-transparent bg-muted/70 pl-10 text-[13px] focus-visible:border-blue-500/40 focus-visible:ring-blue-500/20"
                />
              </div>
            </div>

            {/* two-column menu body — LEFT rail holds ONLY the categories
                (width hugs the category text names, user request); RIGHT
                holds the order items. Mobile (<sm) collapses the rail into
                a horizontal chip row above the items. The hamburger hides
                BOTH — the items grid then takes the full width. */}
            <div className="flex min-h-0 flex-1 flex-col sm:flex-row" id="menu-categories">
              {/* mobile — horizontal category chips (right-edge fade hints
                  that the row scrolls; without it the last chip looked cut
                  off / "not showing" — user report) */}
              {!menuCatHidden && (
              <div className="relative shrink-0 sm:hidden">
                <div
                  className="flex items-center gap-1.5 overflow-x-auto border-b border-border px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  aria-label="Menu categories"
                >
                  <button
                    onClick={() => { setCategory(''); setSearch('') }}
                    aria-pressed={!activeCategory}
                    className={cn(
                      'shrink-0 rounded-full px-3 py-1.5 text-[11px] font-semibold transition-colors',
                      !activeCategory
                        ? 'bg-blue-600 text-white'
                        : 'bg-muted text-foreground hover:bg-muted/70',
                    )}
                  >
                    All
                  </button>
                  {categories.map((c) => {
                    const active = !search && activeCategory === c
                    return (
                      <button
                        key={c}
                        onClick={() => { setCategory(active ? '' : c); setSearch('') }}
                        aria-pressed={active}
                        className={cn(
                          'shrink-0 rounded-full px-3 py-1.5 text-[11px] font-semibold transition-colors',
                          active
                            ? 'bg-blue-600 text-white'
                            : 'bg-muted text-foreground hover:bg-muted/70',
                        )}
                      >
                        {c}
                      </button>
                    )
                  })}
                </div>
                {/* fade hint — more categories to the right */}
                <div className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-card to-transparent" aria-hidden />
              </div>
              )}

              {/* desktop — vertical categories rail, only as wide as the
                  longest category name (w-fit) so the item grid keeps the
                  space (user request: left column = Categories text sized) */}
              {!menuCatHidden && (
              <nav
                className="hidden w-fit max-w-[230px] shrink-0 flex-col border-r border-border bg-muted/25 sm:flex"
                aria-label="Menu categories"
              >
                <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2.5">
                  <button
                    onClick={() => { setCategory(''); setSearch('') }}
                    aria-pressed={!activeCategory}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] font-semibold transition-all',
                      !activeCategory
                        ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-500/40 dark:bg-blue-950/40 dark:text-blue-300'
                        : 'text-foreground/80 hover:bg-muted',
                    )}
                  >
                    {showIcons && <LayoutGrid className="size-3.5 shrink-0" />}
                    <span className="min-w-0 flex-1">All Items</span>
                    <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{curatedMenuCount}</span>
                  </button>
                  {categories.map((c) => {
                    const meta = categoryMeta(c)
                    const CatIcon = meta.icon
                    const count = outletMenu.filter((m) => m.category === c).length
                    const active = !search && activeCategory === c
                    return (
                      <button
                        key={c}
                        onClick={() => { setCategory(active ? '' : c); setSearch('') }}
                        aria-pressed={active}
                        className={cn(
                          'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] font-semibold transition-all',
                          active
                            ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-500/40 dark:bg-blue-950/40 dark:text-blue-300'
                            : 'text-foreground/80 hover:bg-muted',
                        )}
                      >
                        {/* icon only on touch layouts (user request: remove the
                            icon from the category rail on non-touch screens) */}
                        {showIcons && (
                          <span className={cn('flex size-6.5 shrink-0 items-center justify-center rounded-md bg-gradient-to-br text-white', meta.tile)}>
                            <CatIcon className="size-3.5" />
                          </span>
                        )}
                        <span className="min-w-0 flex-1 truncate" title={c}>{c}</span>
                        <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{count}</span>
                      </button>
                    )
                  })}
                </div>
              </nav>
              )}

              {/* RIGHT — the order items grid (scrolls independently).
                  auto-fill + minmax keeps every card at least ~9.5rem wide so
                  the price and +/− stepper never get clipped at odd viewport
                  widths (fixed col counts squeezed cards to ~100px before,
                  cutting off buttons and prices — user report).
                  pb-28 on mobile: the sticky order bar overlaps the bottom of
                  this scroller while stuck, so the extra in-scroll padding
                  lets the last card row scroll fully clear of the bar. */}
              <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-auto px-4 pb-28 lg:pb-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground/70">
                  {search ? `Results — “${search}”` : activeCategory || 'All Items'}
                </p>
                <div className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2.5">
                  {visibleMenu.map((item) => {
                    const meta = categoryMeta(item.category)
                    const ItemIcon = meta.icon
                    // total across every variant line of this item (the
                    // plain line + each distinct modifier set)
                    const qty = cart.filter((l) => l.menuItemId === item.id).reduce((s, l) => s + l.quantity, 0)
                    // sold-out / stock gate — `available: false` keeps its
                    // legacy dim + disabled steppers; sold-out and
                    // out-of-stock dim the same way but stay clickable so
                    // the tap can toast WHY nothing was added
                    const gate = isItemOrderable(item)
                    const blocked = !gate.ok ? gate.reason! : null
                    return (
                      <div
                        key={item.id}
                        className={cn(
                          'flex flex-col overflow-hidden rounded-xl border bg-card text-left transition-all',
                          qty > 0
                            ? 'border-blue-500 ring-2 ring-blue-500/60'
                            : 'border-border hover:border-blue-300',
                          !gate.ok && 'opacity-55',
                        )}
                      >
                        {/* touch layout — the gradient icon tile with the
                            item photo over it (broken URLs fall back to the
                            gradient); hidden on non-touch screens for a
                            compact text grid (user request: menu icons
                            follow the screen type) */}
                        {showIcons && (
                          <div className={cn('relative flex aspect-[5/3] items-center justify-center bg-gradient-to-br', meta.tile)}>
                            <ItemIcon className="size-9 text-white/90" aria-hidden />
                            <ItemThumb url={item.imageUrl} full alt={item.name} />
                            {qty > 0 && (
                              <span className="absolute right-1.5 top-1.5 z-10 flex size-5 items-center justify-center rounded-full bg-blue-600 text-[10px] font-bold text-white shadow">
                                {qty}
                              </span>
                            )}
                            {blocked && (
                              <span
                                className={cn(
                                  'absolute inset-0 z-10 flex items-center justify-center bg-card/55 text-[10px] font-bold uppercase tracking-wide backdrop-blur-[1px]',
                                  blocked === 'unavailable'
                                    ? 'text-muted-foreground'
                                    : 'text-rose-600 dark:text-rose-400',
                                )}
                              >
                                {blockedItemLabel(blocked)}
                              </span>
                            )}
                          </div>
                        )}
                        <div className={cn('flex flex-1 flex-col', showIcons ? 'p-2.5' : 'p-3')}>
                          {/* item photo — standard (non-touch) cards show a
                              small rounded thumbnail at the top; a broken
                              URL renders no image */}
                          {!showIcons && <ItemThumb url={item.imageUrl} alt={item.name} />}
                          {/* name — two full lines with leading so long dishes
                              read completely (user request: names were clipped
                              and hard to see) */}
                          <p className="line-clamp-2 min-h-[2.15rem] text-[13px] font-semibold leading-[1.15] text-foreground" title={item.name}>{item.name}</p>
                          {(blocked || (item.spiceLevel ?? 0) > 0) && (
                            <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                              {blocked && (
                                <span
                                  className={cn(
                                    'text-[9px] font-bold uppercase tracking-wide',
                                    blocked === 'unavailable'
                                      ? 'text-muted-foreground'
                                      : 'text-rose-600 dark:text-rose-400',
                                  )}
                                >
                                  {blockedItemLabel(blocked)}
                                </span>
                              )}
                              {/* chili heat (0–3 flames) — kitchen-visible only
                                  when the menu manager set it */}
                              {(item.spiceLevel ?? 0) > 0 && (
                                <span
                                  className="flex items-center gap-px text-orange-500 dark:text-orange-400"
                                  aria-label={`Spice level ${item.spiceLevel} of 3`}
                                  title={`Spice level ${item.spiceLevel} of 3`}
                                >
                                  {Array.from({ length: Math.min(item.spiceLevel ?? 0, 3) }).map((_, k) => (
                                    <Flame key={k} className="size-3" aria-hidden />
                                  ))}
                                </span>
                              )}
                            </span>
                          )}
                          {/* price row + the joined stepper bar (user request:
                              "−" violet, typeable digit, "+" green, pinned to
                              the card bottom). */}
                          <div className="mt-auto w-full pt-1.5">
                            {/* nowrap keeps the price on one line — a wrapped
                                "Rs 1,200" made tiles in the grid uneven; the
                                shown price is the EFFECTIVE one (outlet +
                                service-type overrides resolved) */}
                            <span className="flex min-w-0 max-w-full items-center gap-1 whitespace-nowrap text-[12.5px] font-bold tabular-nums text-foreground">
                              {fmt(effItemPrice(item))}
                            </span>
                            <ItemCardStepper
                              name={item.name}
                              qty={qty}
                              disabled={!item.available}
                              onMinus={() => {
                                // decrement the item's most recent line
                                // (the plain line when no modifier
                                // variants are in play — identical to
                                // the old per-item stepper)
                                const lines = cart.filter((l) => l.menuItemId === item.id)
                                const last = lines[lines.length - 1]
                                if (last) bumpCart(lineId(last), -1)
                              }}
                              onPlus={() => addToCart(item)}
                              onSetTotal={(n) => setItemTotalQty(item, n)}
                            />
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
                {visibleMenu.length === 0 && (
                  <NoResultsState
                    query={search}
                    searchLabel="menu items"
                    onClear={search ? () => setSearch('') : undefined}
                    filterNote={search ? undefined : `Category: ${activeCategory || 'all'}`}
                    size="sm"
                    className="py-8"
                  />
                )}
              </div>
            </div>
          </section>

        {/* ── RIGHT COLUMN · ORDER DETAILS ── */}
        <section
          ref={orderSectionRef}
          aria-label="Order details"
          className="flex scroll-mt-2 flex-col overflow-hidden rounded-2xl bg-card shadow-sm lg:h-full"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
            <div className="min-w-0">
              <h3 className="text-[15px] font-bold tracking-tight text-foreground">Order Details</h3>
              <p className="truncate text-[11px] text-muted-foreground">
                {activeOrder
                  ? `${ticketTitle(activeOrder)} · ${fmtTime(activeOrder.createdAt)} · ${elapsedMinutes(activeOrder.createdAt)}m`
                  : `New ticket · ${ORDER_TYPE_LABEL[orderType]} · ${outlet?.name ?? ''}`}
              </p>
            </div>
            {/* ticket operations — the mock's ⋯ keeps every legacy action one
                click away. Open on NEW tickets too (Open Order punches into a
                fresh ticket); ticket-bound actions stay disabled until a
                ticket exists. */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label="Ticket actions">
                  <EllipsisVertical className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {/* Open Order — manual (ad-hoc) item creation popup: type any
                    number of one-off items (VAT / non-VAT each) and Add Order
                    drops them into the Order Details column as new ticket
                    lines — nothing comes from the menu database (user
                    request). No table or waiter needed to open the popup; the
                    mandatory context is enforced when the ticket is sent. */}
                <DropdownMenuItem
                  onClick={() => {
                    if (!outlet) { toast.error('Pick an outlet first'); return }
                    setManualDlg(true)
                  }}
                >
                  <BookOpen className="size-4" /> Open Order
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => { setAllOrdersTab('all'); setAllOrdersOpen(true) }}>
                  <LayoutPanelLeft className="size-4" /> All Orders
                </DropdownMenuItem>
                {/* Pick a table — the wide picker (dine-in): reachable even
                    with the left column collapsed for ordering space */}
                {orderType === 'dine_in' && (
                  <DropdownMenuItem onClick={() => { setTablePickerQuery(''); setTablePickerOpen(true) }}>
                    <Armchair className="size-4" /> Pick a table
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setCustInfoDlg(true)}>
                  <UserRound className="size-4" /> Guest details &amp; notes
                </DropdownMenuItem>
                {/* Edit Item Name — the missing rename function (user request):
                    sets the label the INVOICE prints; KOT/BOT keep the menu name */}
                <DropdownMenuItem
                  onClick={() => { setRenameFocus(null); setRenameDlg(true) }}
                  disabled={!activeOrder}
                >
                  <Pencil className="size-4" /> Edit Item Name
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setSplitDlg(true)} disabled={!activeOrder}>
                  <Scissors className="size-4" /> Table Splitting
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setMergeDlg(true)} disabled={!activeOrder}>
                  <Merge className="size-4" /> Table Merging
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setTransferDlg(true)} disabled={!activeOrder}>
                  <ArrowRightLeft className="size-4" /> Transfer
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setCompDlg(true)} disabled={!activeOrder}>
                  <Gift className="size-4" /> Complimentary Order
                </DropdownMenuItem>
                <DropdownMenuItem className="text-rose-600 focus:text-rose-600" onClick={() => setCancelOrderDlg(true)} disabled={!activeOrder}>
                  <XCircle className="size-4" /> Cancel order
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => activeOrder && openBillPrint(activeOrder, 'kot')} disabled={!activeOrder}>
                  <ChefHat className="size-4" /> Print KOT
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => activeOrder && openBillPrint(activeOrder, 'bill')} disabled={!activeOrder}>
                  <ReceiptText className="size-4" /> Preview Bill
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => activeOrder && generateBillSettlement(activeOrder)}
                  disabled={!activeOrder || !alreadyPunched || pendingOrderChanges || pendingCustomerChanges}
                >
                  <FileText className="size-4" /> Generate Bill
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* scrollable body — customer summary + order items (compact
              spacing — user request: reduce the gaps in this column) */}
          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-y-auto px-4 py-2.5">
            {/* ── customer summary — one-glance context of the left column.
                Chip order (user request): Table · Waiter · Delivery
                Person (take-away) · Customer Name · Phone · Company · PAN.
                Long names (with VAT/PAN + phone chips beside) SLIDE
                left-to-right inside their chip instead of hard-truncating
                (user request) — see MarqueeText. ── */}
            {(activeGuestName || activeTable != null || activeCompany || activeOrder?.customerPanVat || (activeOrder?.serverName ?? waiterName) || deliveryPersonName || (activeOrder?.guestPhone ?? (activeOrder ? '' : preGuestDetails?.guestPhone ?? ''))) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {orderType === 'dine_in' && activeTable != null && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-foreground">
                    <Armchair className="size-3 text-blue-600" /> T{activeTable}
                  </span>
                )}
                {(activeOrder?.serverName ?? waiterName) && (
                  <span className="inline-flex max-w-[150px] items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-foreground" title="Waiter">
                    <ConciergeBell className="size-3 shrink-0 text-emerald-600" />
                    <MarqueeText text={activeOrder?.serverName ?? waiterName} />
                  </span>
                )}
                {orderType === 'take_away' && deliveryPersonName && (
                  <span className="inline-flex max-w-[150px] items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-foreground" title="Delivery person">
                    <Bike className="size-3 shrink-0 text-amber-600" />
                    <MarqueeText text={deliveryPersonName} />
                  </span>
                )}
                {activeGuestName && (
                  <span className="inline-flex max-w-[180px] items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-foreground" title={activeGuestName}>
                    <UserRound className="size-3 shrink-0 text-blue-600" />
                    <MarqueeText text={activeGuestName} />
                  </span>
                )}
                {(activeOrder?.guestPhone ?? (activeOrder ? '' : preGuestDetails?.guestPhone ?? '')) && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-foreground" title="Phone">
                    <Phone className="size-3 shrink-0 text-blue-600" />
                    {activeOrder?.guestPhone ?? preGuestDetails?.guestPhone}
                  </span>
                )}
                {activeCompany && (
                  <span className="inline-flex max-w-[150px] items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-foreground" title={activeCompany.name}>
                    <Building2 className="size-3 shrink-0 text-blue-600" />
                    <MarqueeText text={activeCompany.name} />
                  </span>
                )}
                {(activeOrder?.customerPanVat ?? (activeOrder ? '' : customerPanVat)) && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-foreground">
                    PAN {activeOrder?.customerPanVat ?? customerPanVat}
                  </span>
                )}
              </div>
            )}

            {/* ── Guest details & notes (user request) — the LEFT column's
                Customer Info tab mirrored into the payment column WHILE
                THE TABLE COLUMN IS COLLAPSED (user request: hidden when
                the column is expanded — the tab carries the options there
                and the ⋯ menu's popup keeps every option one click away). ── */}
            {tableColHidden && (
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              <button
                type="button"
                onClick={() => setGuestPanelOpen((v) => !v)}
                aria-expanded={guestPanelOpen}
                aria-controls="pos-guest-panel"
                className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-muted/50"
              >
                <UserRound className="size-3.5 shrink-0 text-orange-600" />
                <span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Guest details &amp; notes</span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                  {activeGuestName || activeCompany?.name || (orderType === 'room_service' && guest ? `Room ${guest.roomNumber}` : '') || 'Add guest, phone, pax, notes…'}
                </span>
                {pendingCustomerChanges && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-1.5 py-px text-[9px] font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                    <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" /> unsaved
                  </span>
                )}
                <ChevronDown
                  className={cn('size-4 shrink-0 text-muted-foreground transition-transform', guestPanelOpen && 'rotate-180')}
                  aria-hidden
                />
              </button>
              {guestPanelOpen && (
                <div id="pos-guest-panel" className="grid grid-cols-2 gap-2 border-t border-border p-2.5">
                  {renderCustomerInfoFields('pos-guest-panel')}
                </div>
              )}
            </div>
            )}

            {/* ── Order Items ── */}
            <div>
              <div className="space-y-1.5">
                {/* MERGED order rows (user request: "why separate all
                    orders there, why not merge?") — ONE row per item
                    identity (item + notes + modifier set + unit price):
                    duplicate saved lines sum their quantity, and matching
                    unsent cart lines fold into the SAME row as a pending
                    "+N new" chip instead of a separate dashed card below.
                    Genuinely new items (nothing sent yet) keep the dashed
                    unsent style. Stepping the qty edits the row's TOTAL:
                    the surplus rides the cart, a deficit stages buffered
                    qty edits on the saved lines (committed with Update
                    Order). Cancellation stays per-row: the unsent portion
                    drops outright, the saved lines open the cancel dialog. */}
                {mergedOrderRows.map((row) => {
                  const firstServer = row.serverLines[0]
                  const firstCart = row.cartLines[0]
                  const meta = categoryMeta(menuItems.find((m) => m.id === (firstServer?.menuItemId ?? firstCart?.menuItemId))?.category ?? '')
                  const ItemIcon = meta.icon
                  // buffered qty edit (Update Order flow) — previews live and
                  // highlights the row until it's synced (user request)
                  const qtyPending = row.serverLines.some((l) => {
                    const staged = pendingQtyEdits[l.id]
                    return staged !== undefined && staged !== l.quantity
                  })
                  const shownServerQty = row.serverLines.reduce(
                    (s, l) => s + (pendingQtyEdits[l.id] !== undefined ? pendingQtyEdits[l.id]! : l.quantity),
                    0,
                  )
                  const cartQty = row.cartLines.reduce((s, l) => s + l.quantity, 0)
                  const hasCart = cartQty > 0
                  const isPureNew = row.serverLines.length === 0
                  const shownQty = shownServerQty + cartQty
                  return (
                    <div
                      key={row.key}
                      className={cn(
                        'flex items-center gap-2 rounded-xl border p-1.5',
                        isPureNew
                          ? 'border-dashed border-blue-300 bg-blue-50/40 dark:border-blue-800 dark:bg-blue-950/20'
                          : qtyPending
                            ? 'border-amber-300 bg-amber-50/60 dark:border-amber-800 dark:bg-amber-950/30'
                            : hasCart
                              ? 'border-blue-300 bg-blue-50/30 dark:border-blue-800 dark:bg-blue-950/15'
                              : 'border-border bg-card',
                      )}
                    >
                      {showIcons && (
                        <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white', meta.tile)}>
                          <ItemIcon className="size-4" />
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 truncate text-[13px] font-semibold text-foreground" title={row.name}>
                          <span className="truncate">{row.name}</span>
                          {row.isOpenOrder && (
                            <span
                              className="shrink-0 rounded-full bg-violet-100 px-1.5 py-px text-[8.5px] font-bold uppercase tracking-wide text-violet-700 dark:bg-violet-950 dark:text-violet-300"
                              title="Typed through the Open Order popup"
                            >
                              Open Order
                            </span>
                          )}
                          {hasCart && (
                            <span
                              className="shrink-0 rounded-full bg-amber-100 px-1.5 py-px text-[9px] font-bold uppercase text-amber-700 dark:bg-amber-950 dark:text-amber-300"
                              title={`${cartQty} unsent — lands on the ticket with the next Update Order`}
                            >
                              {isPureNew ? 'new' : `+${cartQty} new`}
                            </span>
                          )}
                          {qtyPending && (
                            <span
                              className="shrink-0 rounded-full bg-amber-100 px-1.5 py-px text-[8.5px] font-bold uppercase tracking-wide text-amber-700 dark:bg-amber-950 dark:text-amber-300"
                              title="Unsaved qty edit — commit it with Update Order"
                            >
                              pending
                            </span>
                          )}
                        </p>
                        {/* renamed bill label — the invoice prints this name;
                            KOT/BOT keep the original */}
                        {firstServer?.displayName && firstServer.displayName !== row.name && (
                          <p className="truncate text-[10px] italic text-blue-600 dark:text-blue-400" title={`Invoice bill prints “${firstServer.displayName}” · KOT/BOT keeps “${row.name}”`}>
                            bill: {firstServer.displayName}
                          </p>
                        )}
                        {/* chosen modifiers — the deltas are already folded
                            into the unit price; shown for the kitchen's
                            "no onion"-style instructions */}
                        {row.modifiers && row.modifiers.length > 0 && (
                          <p
                            className="truncate text-[10px] text-muted-foreground"
                            title={row.modifiers.map((m) => m.name).join(' · ')}
                          >
                            {row.modifiers.map((m) => m.name + (m.priceDelta ? ` (+${fmt(m.priceDelta)})` : '')).join(' · ')}
                          </p>
                        )}
                        {row.notes && (
                          <p className="truncate text-[10px] italic text-muted-foreground" title={row.notes}>
                            ↳ {row.notes}
                          </p>
                        )}
                        <p className="text-[11px] tabular-nums text-muted-foreground">
                          {fmt(row.unitPrice)}{shownQty > 1 ? ` × ${shownQty} = ${fmt(round2(row.unitPrice * shownQty))}` : ''}
                        </p>
                      </div>
                      <QtyBox
                        value={shownQty}
                        disabled={busy}
                        allowZero={isPureNew}
                        label={row.name}
                        onCommit={(n) => { if (n !== shownQty) commitMergedRowQty(row, n) }}
                      />
                      {/* bill-name rename (user request: the missing
                          edit-item-name function) — the pencil opens the
                          Rename dialog focused on this row: saved rows edit
                          the invoice label (KOT/BOT keep the kitchen name),
                          unsent rows rename the line outright. Cancellation
                          stays one click. */}
                      <button
                        className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        aria-label={`Edit bill name of ${row.name}`}
                        title={firstServer ? `Edit bill name — the invoice prints it (KOT/BOT keep “${row.name}”)` : "Rename this line before it's sent"}
                        disabled={busy}
                        onClick={() => {
                          if (firstServer) { setRenameFocus(firstServer.id); setRenameDlg(true) }
                          else if (firstCart) { setRenameCartLine(firstCart); setRenameCartValue(firstCart.name) }
                        }}
                      >
                        <Pencil className="size-3.5" />
                      </button>
                      <button
                        className="flex size-7 shrink-0 items-center justify-center rounded-md text-rose-500 transition-colors hover:bg-rose-50 dark:hover:bg-rose-950"
                        aria-label={firstServer ? `Cancel ${row.name}` : `Remove ${row.name}`}
                        disabled={busy}
                        onClick={() => {
                          // the unsent portion always drops outright
                          for (const l of row.cartLines) bumpCart(lineId(l), -l.quantity)
                          if (firstServer) setCancelItem(firstServer)
                        }}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  )
                })}

                {itemCount === 0 && (
                  <div className="rounded-xl bg-muted/40 p-5 text-center">
                    <UtensilsCrossed className="mx-auto size-6 text-muted-foreground/50" aria-hidden />
                    <p className="mt-2 text-[13px] font-medium text-foreground">No items yet</p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ── totals + primary actions (mock footer) ──
              Total always visible; the VAT / Discount / Sub Total breakdown
              lives behind the dropdown chevron (compact rows — user request:
              reduce the subtotal spacing). */}
          <div className="space-y-1.5 border-t border-border bg-card px-4 py-2">
            <div className="space-y-1 text-[13px]">
              {/* dropdown — expand to view Sub Total · Discount · VAT */}
              <button
                type="button"
                onClick={() => setTotalsOpen((v) => !v)}
                aria-expanded={totalsOpen}
                aria-controls="pos-totals-breakdown"
                className="flex w-full items-center gap-1.5 text-muted-foreground transition-colors hover:text-foreground"
              >
                <ChevronDown
                  className={cn('size-4 shrink-0 transition-transform', totalsOpen && 'rotate-180')}
                  aria-hidden
                />
                <span className="text-[11px] font-semibold uppercase tracking-wider">
                  Subtotal · Discount · VAT
                </span>
                <span className="ml-auto text-[12px] font-semibold tabular-nums text-muted-foreground">
                  {fmt(baseSubtotal)}
                </span>
              </button>

              {totalsOpen && (
                <div id="pos-totals-breakdown" className="space-y-1 rounded-lg bg-muted/40 px-2.5 py-1.5">
                  <div className="flex items-center justify-between py-px">
                    <span className="text-muted-foreground">Sub Total</span>
                    <span className="font-semibold text-foreground">{fmt(baseSubtotal)}</span>
                  </div>
                  {(activeOrder?.serviceCharge ?? 0) + totals.serviceCharge > 0 && (
                    <div className="flex items-center justify-between py-px">
                      <span className="text-muted-foreground">Service Charge ({settings?.serviceChargeRate ?? 10}%)</span>
                      <span className="font-semibold text-foreground">
                        {fmt(round2((activeOrder?.serviceCharge ?? 0) + totals.serviceCharge))}
                      </span>
                    </div>
                  )}
                  {/* Discount — ONE row (user request, re-confirmed): the
                      "Discount by amount (Rs)" box FIRST, the "Discount by
                      percent (%)" box SECOND, and the "✕ Discount" element
                      AFTER BOTH — the clear-✕ + label + applied value read
                      as one cluster trailing the two inputs. There is NO
                      Apply button — the amount lands on the ticket with
                      Punch Order / Update Order. Editing either box derives
                      the other from the live subtotal. */}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 py-0.5">
                    <span className="flex min-w-0 items-center gap-1" title="Discount by amount (Rs)">
                      <span className="text-[10px] font-bold uppercase text-muted-foreground">Rs</span>
                      <input
                        type="number"
                        min={0}
                        inputMode="decimal"
                        value={discountAmt || ''}
                        onChange={(e) => changeDiscountAmt(Number(e.target.value) || 0)}
                        placeholder="0"
                        aria-label="Discount amount"
                        aria-invalid={discountAmtError ? true : undefined}
                        aria-describedby={discountAmtError ? 'pos-discount-amt-error' : undefined}
                        className="w-14 min-w-0 rounded-md border border-border bg-card px-1 py-0.5 text-center text-[11px] font-semibold tabular-nums text-foreground focus-visible:border-blue-500/40 focus-visible:ring-blue-500/20 sm:w-16"
                      />
                    </span>
                    <span className="flex min-w-0 items-center gap-1" title="Discount by percent">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        inputMode="decimal"
                        value={discountPct || ''}
                        onChange={(e) => changeDiscountPct(Number(e.target.value) || 0)}
                        placeholder="0"
                        aria-label="Discount percent"
                        aria-invalid={discountPctError ? true : undefined}
                        aria-describedby={discountPctError ? 'pos-discount-pct-error' : undefined}
                        className="w-11 min-w-0 rounded-md border border-border bg-card px-1 py-0.5 text-center text-[11px] font-semibold tabular-nums text-foreground focus-visible:border-blue-500/40 focus-visible:ring-blue-500/20"
                      />
                      <span className="text-[10px] font-bold uppercase text-muted-foreground">%</span>
                    </span>
                    {/* the "✕ Discount" element — AFTER the two boxes: the
                        clear-✕ removes a staged or saved discount, the
                        label names the row, the value rides INLINE (not
                        pushed to the far edge) so the cluster reads as one
                        applied-discount chip trailing the inputs */}
                    <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                      <button
                        type="button"
                        onClick={clearDiscount}
                        disabled={busy || (discountAmt <= 0 && (activeOrder?.discountAmount ?? 0) <= 0)}
                        aria-label="Clear discount"
                        title="Clear discount"
                        className="flex size-5 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600 transition-colors hover:bg-red-200 disabled:opacity-40 dark:bg-red-950/50 dark:text-red-400 dark:hover:bg-red-900/50"
                      >
                        <X className="size-3" strokeWidth={2.5} />
                      </button>
                      <span className="shrink-0">Discount</span>
                      <span className={cn('shrink-0 font-semibold tabular-nums', shownDiscount > 0 ? 'text-rose-600' : 'text-foreground')}>
                        {shownDiscount > 0 ? `−${fmt(shownDiscount)}` : fmt(0)}
                      </span>
                    </span>
                    {pendingDiscount && (
                      <span className="w-full shrink-0 text-[9.5px] font-bold uppercase tracking-wide text-amber-600 dark:text-amber-400" title="The discount lands on the ticket with the next send">
                        on {alreadyPunched ? 'Update Order' : 'Punch Order'}
                      </span>
                    )}
                  </div>
                  {/* ⑩ Form Validation — inline errors under the discount boxes */}
                  {(discountAmtError || discountPctError) && (
                    <div className="space-y-1 pb-1 pl-6">
                      {discountAmtError && (
                        <FieldError id="pos-discount-amt-error">{discountAmtError}</FieldError>
                      )}
                      {discountPctError && (
                        <FieldError id="pos-discount-pct-error">{discountPctError}</FieldError>
                      )}
                    </div>
                  )}
                  <div className="flex items-center justify-between py-px">
                    <span className="text-muted-foreground">
                      VAT ({vatRate}%)
                    </span>
                    <span className="font-semibold text-foreground">{fmt(round2((activeOrder?.taxAmount ?? 0) + totals.tax))}</span>
                  </div>
                </div>
              )}

              {/* grand total — always visible */}
              <div className="flex items-baseline justify-between border-t border-border pt-2">
                <span className="text-sm font-bold text-foreground">Total Amount</span>
                <span className="text-lg font-extrabold tracking-tight text-foreground">{fmt(grandTotal)}</span>
              </div>
            </div>

            {/* ── bottom action row (user request): ONE row — Generate Bill
                on the LEFT, the ticket's contextual action on the RIGHT:
                · fully synced punched ticket → Confirm Payment
                · punched ticket with ANY pending change (new lines, qty
                  edits, discount, waiter, customer details) → Update
                  Order — syncs everything in one click
                · fresh ticket with items → Punch Order stands alone
                The standalone Preview Bill button is GONE from this row —
                the printable bill preview stays reachable from the ⋯
                menus. Generate Bill is the FINAL customer bill / invoice:
                it proceeds straight into the LOCKED settlement popup (no
                going backward — the bill settles on that page) and stays
                DISABLED while there are unsent changes — the green action
                on the right clears them and re-enables the bill. ── */}
            <div className="flex items-center gap-2">
              {activeOrder && alreadyPunched && (
                <Button
                  className="h-10 min-w-0 flex-1 gap-1.5 rounded-lg bg-blue-600 px-2 text-[11px] font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50 sm:px-4 sm:text-[12px]"
                  disabled={busy || itemCount === 0 || pendingOrderChanges || pendingCustomerChanges}
                  onClick={() => generateBillSettlement(activeOrder)}
                  title={pendingOrderChanges || pendingCustomerChanges
                    ? 'Update the order first — there are unsent changes'
                    : 'Final bill — opens the locked settlement page; the bill settles there'}
                >
                  <FileText className="size-4 shrink-0" />
                  Generate Bill
                </Button>
              )}
              {primaryAction === 'punch' && (
                <Button
                  className="h-10 flex-1 gap-1.5 rounded-lg border border-emerald-600 bg-emerald-600 font-semibold text-white shadow-sm hover:bg-emerald-700 hover:text-white disabled:opacity-50"
                  onClick={() => sendOrder()}
                  disabled={busy || !ticketReady}
                  title="Punch the order — the kitchen ticket (KOT) is issued; print it any time from the ⋯ menu"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                  Punch Order
                </Button>
              )}
              {primaryAction === 'update' && (
                <Button
                  className="h-10 min-w-0 flex-1 gap-1.5 rounded-lg border border-emerald-600 bg-emerald-600 px-2 font-semibold text-white shadow-sm hover:bg-emerald-700 hover:text-white disabled:opacity-50 sm:px-4"
                  onClick={handleUpdateTicket}
                  disabled={busy}
                  title="Sync the ticket — new items ship to the kitchen as a fresh KOT/BOT round; qty edits, the discount, the waiter and the customer details all land on the ticket"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                  Update Order
                </Button>
              )}
              {primaryAction === 'confirm' && (
                <Button
                  className="h-10 min-w-0 flex-1 gap-1.5 rounded-lg bg-blue-600 px-2 text-[11px] font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50 sm:px-4 sm:text-[12px]"
                  onClick={confirmPayment}
                  disabled={itemCount === 0 || busy}
                  title="Open the payment sheet — the ticket is punched and every change is synced"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Banknote className="size-4" />}
                  Confirm Payment
                </Button>
              )}
              {activeOrder && alreadyPunched && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="outline"
                      size="icon"
                      className="size-9 shrink-0 rounded-lg"
                      aria-label="Ticket actions"
                      title="Ticket actions — print, split, merge, transfer, cancel"
                    >
                      <EllipsisVertical className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52">
                    <DropdownMenuItem onClick={() => { setRenameFocus(null); setRenameDlg(true) }}>
                      <Pencil className="size-4" /> Edit Item Name
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setSplitDlg(true)}>
                      <Scissors className="size-4" /> Table Splitting
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setMergeDlg(true)}>
                      <Merge className="size-4" /> Table Merging
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setTransferDlg(true)}>
                      <ArrowRightLeft className="size-4" /> Transfer
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => setCompDlg(true)}>
                      <Gift className="size-4" /> Complimentary
                    </DropdownMenuItem>
                    <DropdownMenuItem className="text-rose-600 focus:text-rose-600" onClick={() => setCancelOrderDlg(true)}>
                      <XCircle className="size-4" /> Cancel order
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => openBillPrint(activeOrder, 'kot')}>
                      <ChefHat className="size-4" /> Print KOT
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => openBillPrint(activeOrder, 'bill')}>
                      <ReceiptText className="size-4" /> Preview Bill
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => generateBillSettlement(activeOrder)}
                      disabled={busy || itemCount === 0 || pendingOrderChanges || pendingCustomerChanges}
                    >
                      <FileText className="size-4" /> Generate Bill
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* ── mobile order bar (user request): mounts ONLY while a ticket
          context is open — a table was clicked (draft on an empty table,
          or its newest bill loaded) / a running TA/RS ticket picked —
          putting the total + the SAME contextual action as the Order
          Details panel (Punch Order / Update Order / Confirm Payment —
          user request) within thumb reach while the cashier browses.
          Unmounts again when scrolled to the bottom, where the Order
          Details panel's own row takes over (and the flow then ends
          flush at the content — no dead band). Unmounted (not faded)
          when hidden so it takes NO space in the flow at all. ── */}
      {(activeTable != null || activeOrder != null) && !barNearBottom && (
        <div
          className="sticky bottom-0 z-20 -mx-3 pb-2 pt-2 animate-in fade-in slide-in-from-bottom-6 duration-300 lg:hidden"
          style={{ background: 'linear-gradient(to top, var(--background) 60%, transparent)' }}
        >
        <div className="flex items-center gap-3 rounded-2xl border border-border bg-card/95 px-3.5 py-2.5 shadow-lg backdrop-blur">
          <button className="min-w-0 flex-1 text-left" onClick={scrollToOrder} aria-label="View order details">
            <p className="truncate text-[11px] text-muted-foreground">
              {itemCount} item{itemCount === 1 ? '' : 's'}
              {activeOrder
                ? ` · ${ticketTitle(activeOrder)}`
                : activeTable != null
                  ? ` · Table ${activeTable}`
                  : ` · ${ORDER_TYPE_LABEL[orderType]}`}
            </p>
            <p className="text-[15px] font-extrabold tracking-tight text-foreground">{fmt(grandTotal)}</p>
          </button>
          {primaryAction === 'update' ? (
            <Button
              className="h-9 shrink-0 gap-1.5 rounded-lg bg-emerald-600 px-4 text-[12px] font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
              onClick={handleUpdateTicket}
              disabled={busy}
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
              Update Order
            </Button>
          ) : primaryAction === 'punch' ? (
            <Button
              className="h-9 shrink-0 gap-1.5 rounded-lg bg-emerald-600 px-4 text-[12px] font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
              onClick={() => sendOrder()}
              disabled={busy || !ticketReady}
              title={missingFields.length > 0
                ? `Cannot punch yet — add: ${missingFields.join(', ')}`
                : 'Punch the order — the kitchen ticket (KOT) is issued'}
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
              Punch Order
            </Button>
          ) : (
            primaryAction === 'confirm' && (
              <Button
                className="h-9 shrink-0 gap-1.5 rounded-lg bg-blue-600 px-4 text-[12px] font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50"
                onClick={confirmPayment}
                disabled={itemCount === 0 || busy}
              >
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Banknote className="size-3.5" />}
                Confirm Payment
              </Button>
            )
          )}
        </div>
        </div>
      )}

      {/* ── dialogs ── */}
      <PaymentSheet
        open={payOpen}
        onOpenChange={(v) => { setPayOpen(v); if (!v) { setPayOrder(null); setPayGenerateBill(false) } }}
        order={payOrder}
        inHouseGuests={inHouseGuests}
        presetGuest={guest}
        busy={busy}
        cashierName={serverName}
        generateBill={payGenerateBill}
        onViewPayments={() => { setPayOpen(false); setPayGenerateBill(false); navigateTo('pos', 'payments') }}
        onGenerateBill={(o) => { if (!payGenerateBill) setPayOpen(false); openBillPrint(o, 'bill') }}
        onSettle={(payload, onSuccess) =>
          action.mutate(payload, {
            onSuccess: (res) => { onSuccess(res); resetTicket() },
            onError: (e: Error) => toast.error(e.message || 'Settlement failed'),
          })
        }
      />

      {/* ── Customer info popup (user request) — the ⋯ menu's "Guest
          details & notes": EVERY Customer Info option in one popup (table,
          waiter, pax, delivery person, room/guest, CRM name, phone,
          PAN/VAT, address, company, notes) — the same field set the right
          column's collapsible panel carries while the table column is
          collapsed, so nothing is lost when the column is expanded and
          the panel is hidden. Drafts write the pre-order details
          directly; saved tickets buffer edits → "Update Details". ── */}
      <Dialog open={custInfoDlg} onOpenChange={setCustInfoDlg}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <UserRound className="size-4 text-orange-600" /> Guest details &amp; notes
            </DialogTitle>
            <DialogDescription className="text-xs">
              Every customer detail of this ticket — the same options as the terminal's Customer Info tab.
            </DialogDescription>
          </DialogHeader>
          <div className="grid max-h-[62dvh] grid-cols-2 gap-2 overflow-y-auto p-1">
            {renderCustomerInfoFields('pos-cust-info')}
          </div>
        </DialogContent>
      </Dialog>

      {/* ── WIDE pick-a-table popup (user request) — the terminal's big
          pick surface, opened by the header "New ticket" for EVERY order
          type (user request: dine-in, room service AND take-away): dine-in
          picks a table (occupied → open its bill, free → new ticket /
          transfer the loaded one), room service picks a ROOM from the
          in-house guests (running room-service bill → open it, free room
          → new ticket with the guest's details), take-away lists the
          running tickets plus a "new take-away ticket" card. The outlet
          chips + search work for every type. ── */}
      <Dialog open={tablePickerOpen} onOpenChange={(v) => { setTablePickerOpen(v); if (!v) setTablePickerQuery('') }}>
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              {orderType === 'room_service' ? (
                <><BedDouble className="size-4 text-violet-500" /> Pick a room — Room Service</>
              ) : orderType === 'take_away' ? (
                <><ShoppingBag className="size-4 text-amber-500" /> Take-away tickets</>
              ) : (
                <><Armchair className="size-4 text-orange-500" /> Pick a table — {outlet?.name ?? 'Outlet'}</>
              )}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {orderType === 'room_service'
                ? 'Tap a room to start the room-service ticket with its in-house guest, or open that room\'s running bill.'
                : orderType === 'take_away'
                  ? 'Tap a running take-away ticket to open its bill, or start a new one (delivery person + customer details follow).'
                  : activeOrder
                    ? `Tap an occupied table to open its ticket, or a free one to move the loaded ticket (${ticketTitle(activeOrder)}) there.`
                    : 'Tap a free table to start the new ticket, or an occupied one to open its running bill.'}
            </DialogDescription>
          </DialogHeader>

          {/* outlet switcher (user request) — change the outlet right here
              in the wide popup: every outlet of the property as one-tap
              chips. Picking another outlet resets the draft ticket (same
              behaviour as the terminal's outlet select) so the picked
              table belongs to the outlet being ordered from. */}
          {outlets.length > 1 && (
            <div
              className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1"
              role="group"
              aria-label="Outlets"
            >
              <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Outlet</span>
              {outlets.map((o) => {
                const Icon = OUTLET_ICONS[o.type] ?? UtensilsCrossed
                const active = outlet?.id === o.id
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => { if (!active) { pickOutlet(o.id); setTablePickerQuery('') } }}
                    aria-pressed={active}
                    title={`Switch the terminal to ${o.name}`}
                    className={cn(
                      'flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors',
                      active
                        ? 'border-orange-500 bg-orange-50 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300'
                        : 'border-border bg-card text-muted-foreground hover:bg-muted',
                    )}
                  >
                    <Icon className={cn('size-3.5', active ? 'text-orange-600' : 'text-blue-600')} />
                    {o.name}
                  </button>
                )
              })}
            </div>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              value={tablePickerQuery}
              onChange={(e) => setTablePickerQuery(e.target.value)}
              placeholder={
                orderType === 'room_service'
                  ? 'Find a room or guest… (e.g. 101)'
                  : orderType === 'take_away'
                    ? 'Find a take-away ticket…'
                    : 'Find a table… (e.g. 12)'
              }
              aria-label={
                orderType === 'room_service' ? 'Find a room or guest'
                  : orderType === 'take_away' ? 'Find a take-away ticket'
                    : 'Find a table'
              }
              className="h-9 rounded-full border-transparent bg-muted/70 pl-9 text-[13px]"
            />
          </div>

          {/* ROOM SERVICE — the in-house rooms grid: running room-service
              bills read as occupied (violet) cards, free rooms start the
              ticket with the guest's details auto-filled. */}
          {orderType === 'room_service' ? (
            (() => {
              const q = tablePickerQuery.trim().toLowerCase()
              const rooms = q
                ? inHouseGuests.filter((g) =>
                    g.roomNumber.toLowerCase().includes(q) ||
                    g.guestName.toLowerCase().includes(q))
                : inHouseGuests
              if (rooms.length === 0) {
                return (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    {inHouseGuests.length === 0
                      ? 'No in-house guests right now — room service needs a checked-in room.'
                      : 'No rooms match that search.'}
                  </p>
                )
              }
              return (
                <div className="grid max-h-[56dvh] grid-cols-2 gap-2 overflow-y-auto p-1 sm:grid-cols-3 md:grid-cols-4">
                  {rooms.map((g) => {
                    const running = roomServiceByReservation.get(g.reservationId)
                    const isCurrent = activeOrder?.reservationId === g.reservationId
                    return (
                      <button
                        key={g.reservationId}
                        type="button"
                        onClick={() => pickRoomFromPicker(g)}
                        aria-label={`Room ${g.roomNumber}, ${g.guestName}${running ? `, running bill ${fmt(running.totalAmount)}` : ', free'}`}
                        className={cn(
                          'flex min-h-[86px] flex-col rounded-xl border p-2.5 text-left transition-all hover:-translate-y-px hover:shadow-md',
                          isCurrent && 'ring-2 ring-violet-500/60',
                          running
                            ? 'border-violet-300 bg-violet-50/60 hover:border-violet-400 dark:border-violet-800 dark:bg-violet-950/30'
                            : 'border-border bg-card hover:border-violet-300 hover:bg-muted/40',
                        )}
                      >
                        <span className="flex items-center justify-between gap-1">
                          <span className="text-[13px] font-bold text-foreground">Room {g.roomNumber}</span>
                          <span
                            className={cn(
                              'whitespace-nowrap rounded-full px-1.5 py-px text-[10px] font-bold uppercase tracking-tight',
                              running
                                ? 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300'
                                : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
                            )}
                          >
                            {running ? 'running' : 'free'}
                          </span>
                        </span>
                        <span className="mt-1 flex min-w-0 items-center gap-1 text-[11px] font-semibold text-foreground">
                          <BedDouble className="size-3 shrink-0 text-violet-600" />
                          <span className="truncate" title={g.guestName}>{g.guestName}</span>
                        </span>
                        {running ? (
                          <span className="flex items-center gap-1 text-[10px] tabular-nums text-muted-foreground">
                            <Timer className="size-3 shrink-0" />
                            {elapsedMinutes(running.createdAt)}m · {fmt(running.totalAmount)}
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                            <Users className="size-3 shrink-0" /> start room-service ticket
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              )
            })()
          ) : orderType === 'take_away' ? (
            (() => {
              // TAKE-AWAY — the fresh-ticket card always leads, then the
              // running take-away tickets (chronological TA numbering)
              const q = tablePickerQuery.trim().toLowerCase()
              const taRunning = runningTypeOrders.filter((o) =>
                !q ||
                (o.guestName ?? '').toLowerCase().includes(q) ||
                (o.billNo ?? '').toLowerCase().includes(q))
              return (
                <div className="grid max-h-[56dvh] grid-cols-2 gap-2 overflow-y-auto p-1 sm:grid-cols-3 md:grid-cols-4">
                  <button
                    type="button"
                    onClick={() => { setTablePickerOpen(false); setPreSetup('take_away') }}
                    aria-label="Start a new take-away ticket"
                    className="flex min-h-[86px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-amber-400 bg-amber-50/40 p-2.5 text-center transition-all hover:-translate-y-px hover:border-amber-500 hover:shadow-md dark:border-amber-700 dark:bg-amber-950/20"
                  >
                    <span className="flex size-8 items-center justify-center rounded-full bg-gradient-to-br from-amber-500 to-orange-500 text-white">
                      <Plus className="size-4" />
                    </span>
                    <span className="text-[12px] font-bold text-amber-700 dark:text-amber-300">New take-away ticket</span>
                    <span className="text-[10px] text-muted-foreground">delivery person + customer details</span>
                  </button>
                  {taRunning.map((o, i) => (
                    <RunningTicketCard
                      key={o.id}
                      order={o}
                      index={i + 1}
                      className="w-auto"
                      onPick={() => pickTakeawayFromPicker(o)}
                    />
                  ))}
                  {taRunning.length === 0 && (
                    <p className="col-span-2 py-6 text-center text-sm text-muted-foreground sm:col-span-3">
                      No running take-away tickets — start a new one.
                    </p>
                  )}
                </div>
              )
            })()
          ) : (
            (() => {
              // DINE-IN — the tables grid
              const q = tablePickerQuery.trim()
            const list = q
              ? liveTables.filter((t) => String(t.number).includes(q))
              : liveTables
            if (list.length === 0) {
              return (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  {liveTables.length === 0 ? 'No tables at this outlet yet.' : 'No tables match that search.'}
                </p>
              )
            }
            return (
              <div className="grid max-h-[56dvh] grid-cols-2 gap-2 overflow-y-auto p-1 sm:grid-cols-3 md:grid-cols-4">
                {list.map((t) => {
                  const occ = occupiedByTable.get(t.number)
                  const isOccupied = !!occ && occ.length > 0
                  const resv = todayBookedByTable.get(t.number)
                  const isOoo = t.status === 'out_of_order'
                  const status = tableStatusMeta(t)
                  const newest = isOccupied && occ
                    ? occ.reduce((a, b) => new Date(a.createdAt).getTime() >= new Date(b.createdAt).getTime() ? a : b)
                    : null
                  const isCurrent = activeOrder?.tableNumber === t.number || (!activeOrder && tableNumber === t.number)
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => pickTableFromPicker(t)}
                      aria-label={`Table ${t.number}, ${status.label}${isOccupied ? `, ${fmt(occ!.reduce((s, o) => s + o.totalAmount, 0))}` : ''}`}
                      className={cn(
                        'flex min-h-[86px] flex-col rounded-xl border p-2.5 text-left transition-all hover:-translate-y-px hover:shadow-md',
                        isCurrent && 'ring-2 ring-blue-500/60',
                        isOccupied
                          ? 'border-amber-300 bg-amber-50/60 hover:border-amber-400 dark:border-amber-800 dark:bg-amber-950/30'
                          : isOoo
                            ? 'border-rose-300 bg-rose-50/60 dark:border-rose-800 dark:bg-rose-950/30'
                            : resv
                              ? 'border-violet-300 bg-violet-50/60 hover:border-violet-400 dark:border-violet-800 dark:bg-violet-950/30'
                              : t.status === 'dirty'
                                ? 'border-border bg-muted/30 opacity-70'
                                : 'border-border bg-card hover:border-blue-300 hover:bg-muted/40',
                      )}
                    >
                      <span className="flex items-center justify-between gap-1">
                        <span className="text-[13px] font-bold text-foreground">T{t.number}</span>
                        <span className={cn('whitespace-nowrap rounded-full px-1.5 py-px text-[10px] font-bold uppercase tracking-tight', status.cls)}>
                          {status.label}
                        </span>
                      </span>
                      {isOccupied && occ ? (
                        <span className="mt-1 block space-y-0.5">
                          <span className="flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                            <Users className="size-3 shrink-0" /> {occ[0]?.guestCount ?? '—'} pax{occ.length > 1 && <span className="opacity-70">· {occ.length} bills</span>}
                          </span>
                          <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                            <Timer className="size-3 shrink-0" />
                            {newest ? elapsedMinutes(newest.createdAt) : 0}m · {fmt(occ.reduce((s, o) => s + o.totalAmount, 0))}
                          </span>
                        </span>
                      ) : resv ? (
                        <span className="mt-1 flex items-center gap-1 text-[10px] font-semibold text-violet-600 dark:text-violet-400">
                          <CalendarClock className="size-3 shrink-0" />
                          <span className="truncate">
                            {displayGuestNames ? resv.guestName : 'Booking'} · {resv.partySize}p ·{' '}
                            {new Date(resv.reservedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </span>
                      ) : (
                        <span className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground">
                          <Armchair className="size-3 shrink-0" /> {t.seats} seats
                          {t.zone ? <span className="truncate">· {t.zone}</span> : null}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            )
          })()
          )}
          {displayFloorLegend && <StatusLegend className="pt-1" />}
        </DialogContent>
      </Dialog>

      {/* pre-order setup — the FIRST step of a new ticket (user request):
          DINE-IN opens with TWO tabs — "Dine-in Tables" (waiter + pax,
          opens on table pick — or STRAIGHT on the bookings tab via the
          Table tab's ⋯ "Book Reservation" entry, user request) and
          "Table Reservation" (the reserve function's ONLY home now, user
          request — the old toolbar Reserve button is gone; create / seat /
          cancel / no-show bookings).
          Room service (room/guest + assigned waiter — opens when the TYPE
          is chosen / a new ticket starts — same one-popup logic as
          take-away — or on a Customer Info tab room pick) and take-away
          (delivery person + customer details — opens when the ticket
          starts) get NO reservation tab. The items are ordered AFTER this
          popup confirms. */}
      <PreOrderSetupDialog
        open={preSetup != null}
        onOpenChange={(v) => {
          if (!v) {
            setPreSetup(null)
            // back to the default opening tab — only the ⋯ menu's
            // "Book Reservation" re-arms the bookings landing
            setPreSetupTab('tables')
          }
        }}
        mode={preSetup ?? 'dine_in'}
        tableNumber={tableNumber}
        roomLabel={guest ? `Room ${guest.roomNumber} · ${guest.guestName}` : null}
        guests={inHouseGuests}
        waiters={waiters}
        deliveryPersons={deliveryPersons}
        initial={{
          waiter: waiterName,
          pax: preGuestDetails?.guestCount ?? guestCount,
          deliveryPersonId,
          // seed the Room/Guest picker from the guest picked behind the
          // popup (Customer Info tab), if any
          reservationId: guest?.reservationId ?? activeOrder?.reservationId ?? '',
          customerName: preGuestDetails?.guestName ?? '',
          customerPhone: preGuestDetails?.guestPhone ?? '',
          customerAddress,
        }}
        onConfirm={handlePreSetupConfirm}
        onAddWaiter={() => setAddWaiterDlg(true)}
        onAddDeliveryPerson={() => setAddDeliveryDlg(true)}
        /* tab 2 — Table Reservation (dine-in only, user request) */
        outletName={outlet?.name ?? ''}
        outletId={outlet?.id ?? ''}
        tables={liveTables}
        reservations={allReservations}
        resvBusy={busy}
        onCreateReservation={handleCreateReservation}
        onUpdateReservationStatus={handleUpdateReservationStatus}
        onSeatReservation={handleSeatReservation}
        /* the popup's opening tab (user request): 'resv' when opened via
           the ⋯ menu's direct "Book Reservation" entry, 'tables' for the
           normal table pick */
        initialTab={preSetupTab}
      />

      <TransferTableDialog
        open={transferDlg}
        onOpenChange={setTransferDlg}
        order={activeOrder}
        tables={liveTables}
        inHouseGuests={inHouseGuests}
        deliveryPersons={deliveryPersons}
        openOrders={outletOrders}
        busy={busy}
        onTransfer={handleTransfer}
        onTransferToRoom={handleTransferToRoom}
        onTransferToTakeAway={handleTransferToTakeAway}
        onTransferToBanquet={handleTransferToBanquet}
        onTransferItemsMulti={handleTransferItemsMulti}
      />

      <SplitBillDialog
        open={splitDlg}
        onOpenChange={setSplitDlg}
        order={activeOrder}
        tables={liveTables}
        busy={busy}
        onSplitMulti={handleSplitMulti}
      />

      <MergeBillsDialog
        open={mergeDlg}
        onOpenChange={setMergeDlg}
        order={activeOrder}
        openOrders={outletOrders}
        busy={busy}
        onMerge={handleMerge}
        onMergeItemsMulti={handleMergeItemsMulti}
      />

      {/* Edit Item Name — the bill label of a punched line (user request:
          the rename function was missing; one pencil per line) */}
      <RenameItemsDialog
        open={renameDlg}
        onOpenChange={setRenameDlg}
        order={activeOrder}
        busy={busy}
        onRename={handleRenameItem}
        focusItemId={renameFocus}
      />

      <CompDialog
        open={compDlg}
        onOpenChange={setCompDlg}
        order={activeOrder}
        busy={busy}
        onComp={handleComp}
      />

      {/* quick-add waiter — '+' beside the Waiter picker; after the add
          the dialog flips to the waiter's CRM Staff profile (user request) */}
      <AddWaiterDialog
        open={addWaiterDlg}
        onOpenChange={(v) => { setAddWaiterDlg(v); if (!v) setWaiterProfile(null) }}
        busy={busy}
        onAdd={handleAddWaiter}
        profile={waiterProfile}
        onViewProfile={() => navigateTo('crm', 'profiles')}
      />

      {/* quick-add delivery person — CRM-linked picker: find a Guest/
          Company Profile by 3+ characters (or pick a rider from the
          roster); nothing found → create through the SAME shared profile
          form, then the rider is raised and assigned — the dialog flips
          to the CRM profile card (category “Delivery Person”, user
          request) */}
      <DeliveryPersonLinkDialog
        open={addDeliveryDlg}
        onOpenChange={(v) => { setAddDeliveryDlg(v); if (!v) setDeliveryProfile(null) }}
        deliveryPersons={deliveryPersons}
        busy={busy}
        profile={deliveryProfile}
        onViewProfile={() => navigateTo('crm', 'profiles')}
        onPickProfile={handleDeliveryProfile}
        onPickRoster={(d) => {
          setDeliveryPersonId(d.id)
          toast.success(`Delivery person assigned — ${d.name}`)
        }}
      />

      {/* Open Order — manual (ad-hoc) item popup; "Add Order" drops the rows
          into the Order Details column and the typed rows autosave as a
          draft when the popup closes (user request) */}
      <ManualItemsDialog
        open={manualDlg}
        onOpenChange={setManualDlg}
        contextTitle={
          activeOrder
            ? ticketTitle(activeOrder)
            : `New ticket · ${ORDER_TYPE_LABEL[orderType] ?? orderType}${outlet ? ` · ${outlet.name}` : ''}`
        }
        vatRate={vatRate}
        onAdd={addManualRowsToCart}
      />

      {/* Cancel Order — TWO tabs (user request): "Items Wise" picks the
          surplus / changed lines (qty per line, one CANCEL KOT/BOT round);
          "Cancel Table" kills every running ticket on the table at once,
          each with its own CANCEL KOT/BOT round for the kitchen / bar. */}
      <CancelOrderDialog
        open={cancelOrderDlg}
        onOpenChange={setCancelOrderDlg}
        order={activeOrder}
        tableOrders={outletOrders}
        busy={busy}
        onCancelItems={handleCancelItems}
        onCancelTable={handleCancelTable}
      />

      <CancelItemDialog
        open={cancelItem != null}
        onOpenChange={(v) => { if (!v) setCancelItem(null) }}
        itemName={cancelItem?.name ?? 'item'}
        busy={busy}
        onCancel={handleCancelItem}
      />

      <BillPrintDialog
        open={billPrint.open}
        onOpenChange={(v) => setBillPrint((s) => ({ ...s, open: v }))}
        order={billPrintOrder}
        settings={settings}
        outletType={billPrintOutletType}
        mode={billPrint.mode}
        cancelInfo={billPrint.cancelInfo}
        onPrinted={handlePrinted}
      />

      {/* Cart-line rename — unsent lines only (punched items are locked,
          user request); the new name travels with the punch */}
      <Dialog open={renameCartLine != null} onOpenChange={(v) => { if (!v) { setRenameCartLine(null); setRenameCartValue('') } }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Rename item</DialogTitle>
            <DialogDescription>
              Renames the unsent line before it goes to the kitchen — the bill and the KOT print this name.
            </DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            value={renameCartValue}
            maxLength={80}
            onChange={(e) => setRenameCartValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') commitCartRename() }}
            aria-label="New item name"
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => { setRenameCartLine(null); setRenameCartValue('') }}>
              Cancel
            </Button>
            <Button size="sm" className="bg-emerald-600 text-white hover:bg-emerald-700" disabled={!renameCartValue.trim()} onClick={commitCartRename}>
              Save name
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* modifier picker — an item with modifier groups configures its line
          here before it lands in the cart (same item + different options =
          separate lines; the effective price + deltas ride on the line) */}
      <ModifierDialog
        open={modifierItem != null}
        onOpenChange={(v) => { if (!v) setModifierItem(null) }}
        item={modifierItem}
        basePrice={modifierItem ? effItemPrice(modifierItem) : 0}
        format={fmt}
        onConfirm={handleModifierConfirm}
      />

      {/* Menu manager (user request) — the FULL console from POS Settings
          (menus, categories, items, modifiers, pricing, QR digital menus)
          in a wide popup, no longer the old mini add/toggle list. It
          renders the same MenuManagerView and writes the same caches, so
          the terminal's menu grid refreshes with it. */}
      <Dialog open={menuMgrOpen} onOpenChange={setMenuMgrOpen}>
        <DialogContent className="flex h-[88dvh] w-[calc(100vw-2rem)] max-w-6xl flex-col gap-0 p-0 sm:max-w-6xl">
          <DialogHeader className="shrink-0 border-b border-border px-5 py-3.5">
            <DialogTitle className="text-base">Menu manager</DialogTitle>
            <DialogDescription className="text-xs">
              The full menu console — menus, categories, items, modifiers, pricing and QR digital menus. Changes sync to the terminal menu list.
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 p-4">
            <MenuManagerView />
          </div>
        </DialogContent>
      </Dialog>

      {/* left-column dialogs — table merge, company create */}
      <MergeTablesDialog
        open={mergeTablesDlg}
        onOpenChange={setMergeTablesDlg}
        tables={liveTables}
        occupiedByTable={occupiedByTable}
        todayBookedByTable={todayBookedByTable}
        busy={busy}
        onMerge={handleMergeTables}
      />

      {/* Company create — the SHARED Guest/Company Profile popup form
          (user request: the POS customer-info search box inputs linked CRM
          profiles through the same form page — title, category, VAT/PAN,
          contacts); saving mirrors the profile into the bill-to company
          and selects it */}
      <GuestProfileFormDialog
        open={createCompanyDlg}
        onOpenChange={(v) => { setCreateCompanyDlg(v); if (!v) setCreateCompanyPrefill({}) }}
        presetName={createCompanyPrefill.name}
        presetVatPan={createCompanyPrefill.panVatNo}
        presetCategory="Company"
        onSaved={handleProfileToCompany}
      />
      {/* all open bills at one table — double-click / second click on a table */}
      <TableOrdersDialog
        open={tableOrdersFor != null}
        onOpenChange={(v) => { if (!v) setTableOrdersFor(null) }}
        tableNumber={tableOrdersFor}
        orders={tableOrdersFor != null ? occupiedByTable.get(tableOrdersFor) ?? [] : []}
        onOpen={(o) => { loadTicket(o); setTableOrdersFor(null) }}
        onPrint={(o) => { setTableOrdersFor(null); openBillPrint(o, 'bill') }}
        onPay={(o) => { setTableOrdersFor(null); setPayOrder(o); setPayOpen(true) }}
      />

      {/* booking detail — DOUBLE-CLICK a reserved table card (user request):
          the reserved guest's details, the table's amount/billing summary,
          and Seat / View / Edit / More (Cancel Reservation, Forcefully Take
          Table, All Reservations and Report live in the More menu — user
          request) */}
      <ReservationDetailDialog
        open={resvDetailId != null}
        onOpenChange={(v) => { if (!v) setResvDetailId(null) }}
        reservation={resvDetailId != null ? allReservations.find((r) => r.id === resvDetailId) ?? null : null}
        tables={liveTables}
        occupiedByTable={occupiedByTable}
        todayBookedByTable={todayBookedByTable}
        inHouseGuests={inHouseGuests}
        outletName={outlet?.name ?? 'Outlet'}
        busy={busy}
        onUpdate={handleUpdateReservation}
        onUpdateStatus={handleUpdateReservationStatus}
        onSeat={(id, table) => { setResvDetailId(null); handleSeatReservation(id, table) }}
        onForceTake={(r) => handleForceTakeTable(r)}
        onExpandToBanquet={handleExpandToBanquet}
        onLinkStay={handleLinkStay}
        onUnlinkStay={handleUnlinkStay}
        onViewAllReservations={() => {
          setResvDetailId(null)
          setAllOrdersTab('reserved')
          setAllOrdersOpen(true)
        }}
        onViewBookings={() => {
          setResvDetailId(null)
          // straight to the bookings tab — the ⋯ "Book Reservation" landing
          setPreSetupTab('resv')
          setPreSetup('dine_in')
        }}
        onOpenOrder={(o) => { setResvDetailId(null); loadTicket(o) }}
        onPrintOrder={(o) => { setResvDetailId(null); openBillPrint(o, 'bill') }}
        onPayOrder={(o) => { setResvDetailId(null); setPayOrder(o); setPayOpen(true) }}
      />

      {/* every open order in this outlet — Table tab double-click / re-click */}
      <AllOrdersDialog
        open={allOrdersOpen}
        onOpenChange={setAllOrdersOpen}
        orders={openOrders.filter((o) => o.outletId === outlet?.id)}
        tables={liveTables}
        reservations={todayAllReservations}
        inHouseGuests={inHouseGuests}
        tab={allOrdersTab}
        onTabChange={setAllOrdersTab}
        onOpen={(o) => { loadTicket(o); setAllOrdersOpen(false) }}
        onPrint={(o) => { setAllOrdersOpen(false); openBillPrint(o, 'bill') }}
        onPay={(o) => { setAllOrdersOpen(false); setPayOrder(o); setPayOpen(true) }}
        onPickTable={(n) => { setAllOrdersOpen(false); selectTable(n) }}
        onPickReservation={(id) => { setAllOrdersOpen(false); setResvDetailId(id) }}
      />

      {/* floor-plan layout manager — three-dots → Table Layout */}
      <TableLayoutDialog
        open={tableLayoutOpen}
        onOpenChange={setTableLayoutOpen}
        outletName={outlet?.name}
        tables={liveTables}
        occupiedByTable={occupiedByTable}
        todayBookedByTable={todayBookedByTable}
        busy={settingsAction.isPending}
        onAddTable={(payload) =>
          settingsAction.mutate(
            { action: 'add_table', outletId: outlet?.id, ...payload },
            {
              onSuccess: () => toast.success(`Table ${payload.number} added`),
              onError: (e: Error) => toast.error(e.message || 'Could not add table'),
            },
          )
        }
        onUpdateTable={(tableId, status) =>
          settingsAction.mutate(
            { action: 'update_table', tableId, status },
            {
              onSuccess: () => toast.success('Table status updated'),
              onError: (e: Error) => toast.error(e.message || 'Could not update table'),
            },
          )
        }
      />
    </div>
  )
}

// ─── Open Order — manual (ad-hoc) item creation popup ─────────────
//
// Three-dots → Open Order: create any number of one-off items by hand
// (NOT from the menu database — user request). "Add Order" (user request)
// drops the rows into the Order Details column as NEW ticket lines — no
// waiter or table is required here; the mandatory context is enforced when
// the ticket is sent. The server materializes every row as a throwaway
// 'Custom' MenuItem so KOT/BOT, bills and reports keep working; the curated
// menu grid is untouched (custom items are search-only) and every line
// carries the "Open Order" label in the ticket column + KOT/BOT.
//
// VAT (user request): an EXCLUSIVE row bills the typed rate + VAT on top;
// an INCLUSIVE row's typed rate already contains the VAT (113 at 13% =
// Rs 100 net + Rs 13 VAT) — all of it lands in the ticket subtotal.
//
// DRAFT AUTOSAVE (user request): closing the popup — accidentally or not —
// keeps the typed rows; reopening restores them until they are added.

interface ManualItemRowState {
  key: number
  name: string
  price: string
  qty: number
  vatable: boolean
}

let manualRowSeq = 0
function blankManualRow(): ManualItemRowState {
  return { key: ++manualRowSeq, name: '', price: '', qty: 1, vatable: true }
}

/** Draft persistence — per signed-in user, survives popup close & remounts. */
function manualDraftKey(userId?: string | null): string {
  return `meridian-pos-open-order-draft:${userId || 'anon'}`
}
function readManualDraft(userId?: string | null): ManualItemRowState[] | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(manualDraftKey(userId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as ManualItemRowState[]
    if (!Array.isArray(parsed) || parsed.length === 0) return null
    const rows = parsed
      .filter((r) => r && typeof r.name === 'string' && typeof r.price === 'string')
      .map((r) => ({
        ...blankManualRow(),
        name: r.name,
        price: r.price,
        qty: Math.max(1, Math.min(9999, Math.floor(Number(r.qty) || 1))),
        vatable: r.vatable !== false,
      }))
    return rows.length > 0 ? rows : null
  } catch {
    return null
  }
}
function writeManualDraft(userId: string | null | undefined, rows: ManualItemRowState[]): void {
  if (typeof window === 'undefined') return
  try {
    const hasContent = rows.some((r) => r.name.trim() || r.price.trim())
    if (hasContent) window.localStorage.setItem(manualDraftKey(userId), JSON.stringify(rows))
    else window.localStorage.removeItem(manualDraftKey(userId))
  } catch {
    // quota / private mode — the draft is best-effort only
  }
}

function ManualItemsDialog({
  open,
  onOpenChange,
  contextTitle,
  vatRate,
  onAdd,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  /** where the batch lands — e.g. "Table 5 · Anna Jones" */
  contextTitle: string
  /** outlet VAT percent */
  vatRate: number
  /** Add Order — drop the rows into the Order Details column */
  onAdd: (rows: { name: string; price: number; taxRate: number; quantity: number; vatable: boolean }[]) => void
}) {
  const { user } = useAuthStore()
  const [rows, setRows] = React.useState<ManualItemRowState[]>([blankManualRow()])
  const [restoredCount, setRestoredCount] = React.useState(0)

  // open → restore the autosaved draft (if any); the rows keep their keys
  React.useEffect(() => {
    if (open) {
      const draft = readManualDraft(user?.id)
      if (draft) {
        setRows(draft)
        setRestoredCount(draft.filter((r) => r.name.trim() || r.price.trim()).length)
      } else {
        setRows([blankManualRow()])
        setRestoredCount(0)
      }
    }
  }, [open, user?.id])

  // DRAFT AUTOSAVE — every edit refreshes the draft so an accidental close
  // (X, overlay click, Esc) never loses the typed rows (user request)
  React.useEffect(() => {
    if (open) writeManualDraft(user?.id, rows)
  }, [rows, open, user?.id])

  function patchRow(key: number, patch: Partial<ManualItemRowState>) {
    setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)))
  }
  function removeRow(key: number) {
    setRows((r) => (r.length > 1 ? r.filter((x) => x.key !== key) : r))
  }

  // tolerant parse — cashiers type "1,200" or "450."
  // EXCLUSIVE row: typed rate is the NET — VAT is added on top.
  // INCLUSIVE row: typed rate already contains the VAT — the net is
  // extracted (113 at 13% → Rs 100 net) and the full amount reaches the
  // ticket (net + contained VAT = typed rate).
  const parsed = rows.map((r) => {
    const gross = Number(r.price.replace(/[,_\sRs]/gi, ''))
    const net = !r.vatable && Number.isFinite(gross) && gross > 0
      ? round2(gross / (1 + vatRate / 100))
      : gross
    return {
      name: r.name.trim(),
      price: gross,
      net,
      qty: Math.max(1, Math.floor(r.qty) || 1),
      vatable: r.vatable,
    }
  })
  const filled = parsed.filter((r) => r.name && Number.isFinite(r.price) && r.price >= 0)
  const hasInvalid = parsed.some((r) => r.name && (!Number.isFinite(r.price) || r.price < 0))
  // line total uses the EFFECTIVE net; every row contributes VAT (exclusive
  // rows add it on top, inclusive rows carry it inside the typed rate)
  const lineTotal = filled.reduce((s, r) => s + r.net * r.qty, 0)
  const vatTotal = filled.reduce((s, r) => s + r.net * r.qty * (vatRate / 100), 0)

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (filled.length === 0) {
      toast.error('Enter at least one item name and price')
      return
    }
    if (hasInvalid) {
      toast.error('Fix the highlighted prices — enter a valid amount')
      return
    }
    // the rows are on the ticket now — drop the autosaved draft
    writeManualDraft(user?.id, [])
    onAdd(filled.map((r) => ({
      name: r.name,
      price: round2(r.net),
      taxRate: vatRate / 100,
      quantity: r.qty,
      vatable: r.vatable,
    })))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* expanded sheet (user request: fit + expand the Open Order popup) —
          3xl wide with a taller rows area so a full batch of manual items
          breathes without scrolling the controls away */}
      <DialogContent className="max-h-[88dvh] sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <BookOpen className="size-4 text-blue-600" /> Open Order
            {/* ⓘ — the special character that carries the details (user
                request: drop the long explanation, keep it one tap away) */}
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="About Open Order and VAT"
                  className="flex size-5 items-center justify-center rounded-full text-[13px] font-bold text-blue-600 transition-colors hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950"
                >
                  ⓘ
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-72 text-xs" side="bottom">
                <p className="font-semibold text-foreground">Open Order — one-off items</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-muted-foreground">
                  <li>Typed items drop into the Order Details column — nothing comes from the menu database.</li>
                  <li><span className="font-semibold text-foreground">VAT {vatRate}% +</span> (exclusive): the rate is the net; VAT is added on top.</li>
                  <li><span className="font-semibold text-foreground">VAT Incl.</span> (inclusive): the rate already contains the VAT — 113 at {vatRate}% = Rs 100 net + Rs 13 VAT, so the full amount reaches the subtotal.</li>
                  <li>Qty: type it or step with +/−. Closing this popup keeps a draft of the typed rows.</li>
                </ul>
              </PopoverContent>
            </Popover>
          </DialogTitle>
          <DialogDescription className="text-xs">
            Into <span className="font-semibold text-foreground">{contextTitle}</span>
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="flex min-h-0 flex-col gap-3">
          {restoredCount > 0 && (
            <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
              Draft restored — {restoredCount} item{restoredCount === 1 ? '' : 's'} kept from last time.
            </p>
          )}

          {/* column captions (desktop) */}
          <div className="hidden grid-cols-[minmax(0,1fr)_104px_124px_112px_104px_34px] gap-2 px-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground sm:grid">
            <span>Item name</span>
            <span className="text-right">Price</span>
            <span className="text-center">Qty</span>
            <span className="text-center">VAT</span>
            <span className="text-right">Amount</span>
            <span />
          </div>

          <div className="max-h-[45dvh] space-y-2 overflow-y-auto p-0.5 sm:max-h-[55vh] sm:p-0">
            {rows.map((row, idx) => {
              const p = parsed[idx]
              const priceBad = row.name.length > 0 && (!Number.isFinite(p.price) || p.price < 0)
              const rowVat = p.net > 0 ? round2(p.net * p.qty * (vatRate / 100)) : 0
              // inclusive rows: the VAT carried INSIDE the typed rate
              const vatInside = !p.vatable && p.price > 0 ? round2(p.price - p.net) : 0
              return (
                <div
                  key={row.key}
                  className="grid grid-cols-[minmax(0,1fr)_84px_112px] items-center gap-1.5 rounded-xl border border-border bg-card p-2 sm:grid-cols-[minmax(0,1fr)_104px_124px_112px_104px_34px] sm:gap-2"
                >
                  <Input
                    value={row.name}
                    onChange={(e) => patchRow(row.key, { name: e.target.value })}
                    placeholder="e.g. Special Party Platter"
                    className="h-9 rounded-lg bg-muted/40 text-[13px]"
                    autoFocus={idx === 0}
                    aria-label={`Item ${idx + 1} name`}
                  />
                  <Input
                    value={row.price}
                    onChange={(e) => patchRow(row.key, { price: e.target.value })}
                    inputMode="decimal"
                    placeholder="0"
                    className={cn(
                      'h-9 rounded-lg bg-muted/40 text-right text-[13px] tabular-nums',
                      priceBad && 'border-rose-400 focus-visible:ring-rose-500/30',
                    )}
                    aria-label={`Item ${idx + 1} price`}
                  />
                  {/* qty — direct input box + plus/minus steppers (user
                      request: type the qty or arrange it with +/−) */}
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-foreground transition-colors hover:bg-muted/70"
                      onClick={() => patchRow(row.key, { qty: Math.max(1, row.qty - 1) })}
                      aria-label={`Item ${idx + 1} fewer`}
                    >
                      <Minus className="size-3" />
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={row.qty}
                      onChange={(e) => {
                        const n = Math.floor(Number(e.target.value.replace(/\D/g, '')) || 0)
                        patchRow(row.key, { qty: Math.max(1, Math.min(9999, n || 1)) })
                      }}
                      onFocus={(e) => e.target.select()}
                      aria-label={`Item ${idx + 1} quantity — type or step`}
                      className="h-8 w-11 rounded-md border border-border bg-card text-center text-[13px] font-bold tabular-nums text-foreground focus-visible:border-blue-500/40 focus-visible:ring-blue-500/20"
                    />
                    <button
                      type="button"
                      className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-foreground transition-colors hover:bg-muted/70"
                      onClick={() => patchRow(row.key, { qty: Math.min(9999, row.qty + 1) })}
                      aria-label={`Item ${idx + 1} more`}
                    >
                      <Plus className="size-3.5" />
                    </button>
                  </div>
                  {/* VAT exclusive / inclusive toggle (user request: the two
                      states are Exclusive VAT vs Inclusive VAT — no more
                      "non-VAT" wording) */}
                  <div className="col-span-3 flex items-center gap-2 sm:col-span-1 sm:justify-center">
                    <Switch
                      checked={row.vatable}
                      onCheckedChange={(v) => patchRow(row.key, { vatable: v })}
                      aria-label={`Item ${idx + 1} price excludes VAT`}
                    />
                    <span
                      className={cn(
                        'whitespace-nowrap text-[10px] font-bold uppercase tracking-wide',
                        row.vatable ? 'text-blue-600 dark:text-blue-400' : 'text-violet-600 dark:text-violet-400',
                      )}
                      title={row.vatable
                        ? `Exclusive VAT — the typed rate is the net; ${vatRate}% VAT is added on top`
                        : `Inclusive VAT — the typed rate already contains the ${vatRate}% VAT`}
                    >
                      {row.vatable ? `VAT ${vatRate}% +` : 'VAT Incl.'}
                    </span>
                  </div>
                  {/* line amount — the effective NET the ticket bills for this
                      row plus the VAT that travels with it (added on top for
                      exclusive rows, inside the rate for inclusive rows) */}
                  <div className="col-span-2 flex flex-col items-end justify-center pr-1 sm:col-span-1">
                    <span className="text-[13px] font-bold tabular-nums text-foreground">
                      {fmt(round2((Number.isFinite(p.net) ? p.net : 0) * p.qty))}
                    </span>
                    <span className="text-[9px] font-semibold uppercase tracking-wide tabular-nums text-muted-foreground">
                      {rowVat > 0
                        ? vatInside > 0
                          ? `incl. VAT ${fmt(round2(vatInside * p.qty))}`
                          : `+ VAT ${fmt(rowVat)}`
                        : 'no VAT'}
                    </span>
                  </div>
                  {/* remove row */}
                  <button
                    type="button"
                    className="col-span-1 flex size-7 items-center justify-center justify-self-end rounded-md text-rose-500 transition-colors hover:bg-rose-50 disabled:opacity-30 dark:hover:bg-rose-950"
                    onClick={() => removeRow(row.key)}
                    disabled={rows.length === 1}
                    aria-label={`Remove item row ${idx + 1}`}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              )
            })}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 w-full gap-1.5 rounded-lg border-dashed text-[12px] font-semibold"
            onClick={() => setRows((r) => [...r, blankManualRow()])}
          >
            <Plus className="size-3.5" /> Add another item
          </Button>

          {/* batch summary — nets, the VAT traveling with them, and the grand
              total the ticket will carry */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl bg-muted/40 px-3 py-1.5 text-[12px]">
            <span className="text-muted-foreground">
              {filled.length} item{filled.length === 1 ? '' : 's'}
            </span>
            <span className="font-semibold text-foreground">Net {fmt(round2(lineTotal))}</span>
            <span className="text-muted-foreground">VAT {fmt(round2(vatTotal))}</span>
            <span className="font-bold text-foreground">Total {fmt(round2(lineTotal + vatTotal))}</span>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" className="h-9 rounded-lg" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button
              type="submit"
              disabled={filled.length === 0 || hasInvalid}
              className="h-9 gap-1.5 rounded-lg border border-emerald-600 bg-emerald-600 font-semibold text-white hover:bg-emerald-700 hover:text-white disabled:opacity-50"
            >
              <Plus className="size-4" />
              Add Order
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// Menu manager now opens the FULL console (MenuManagerView) in a
// wide popup — same features as POS Settings (user request); the
// old mini add/toggle dialog was removed.

// ─── Table Orders dialog (double-click / second click on a table) ──

/**
 * ONE bill row — the exact "table summary" row shared by the table-orders
 * popup AND the reservation detail popup's billing section (user request:
 * the reservation popup's item orders render 1:1 like the table summary
 * rows of the other table pop-up and can never drift apart — same sizes,
 * same structure, same stable createdAt-desc order).
 */
function OrderBillRow({
  o, onOpen, onPrint, onPay,
}: {
  o: PosOrder
  onOpen: (order: PosOrder) => void
  onPrint: (order: PosOrder) => void
  onPay: (order: PosOrder) => void
}) {
  const badge = queueBadge(o.status)
  return (
    <div className="flex min-h-16 items-center gap-2.5 rounded-xl border border-border bg-card p-3 shadow-sm">
      <button
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        onClick={() => onOpen(o)}
        title="Open this ticket"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-foreground">
            {o.billNo ?? 'Unbilled'} · {o.guestName || 'Walk-in'}
          </span>
          <span className="block truncate text-[11px] text-muted-foreground">
            {o.items.length} item{o.items.length === 1 ? '' : 's'} · {fmt(o.totalAmount)} · {elapsedMinutes(o.createdAt)}m
          </span>
        </span>
        <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold', badge.cls)}>
          {badge.label}
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label={`Print bill ${o.billNo ?? ''}`}
          title="Print bill"
          onClick={() => onPrint(o)}
        >
          <ReceiptText className="size-4" />
        </button>
        <button
          className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label={`Take payment for ${o.billNo ?? ''}`}
          title="Take payment"
          onClick={() => onPay(o)}
        >
          <Banknote className="size-4" />
        </button>
      </div>
    </div>
  )
}

/**
 * Every open bill sitting at one table. Opens on table double-click or on a
 * second click of the already-active table — replacing the old "All Orders"
 * toolbar button with a per-table view (the search box covers take-away /
 * room-service tickets, the header navigator reaches the Orders audit page).
 */
function TableOrdersDialog({
  open, onOpenChange, tableNumber, orders, onOpen, onPrint, onPay,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  tableNumber: number | null
  orders: PosOrder[]
  onOpen: (order: PosOrder) => void
  onPrint: (order: PosOrder) => void
  onPay: (order: PosOrder) => void
}) {
  const sorted = [...orders].sort((a, b) =>
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Armchair className="size-4 text-blue-600" />
            Table T{tableNumber ?? '—'} — all orders
          </DialogTitle>
          <DialogDescription className="text-xs">
            {sorted.length} open bill{sorted.length === 1 ? '' : 's'} at this table ·
            {' '}{fmt(sorted.reduce((s, o) => s + o.totalAmount, 0))} combined
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
          {sorted.map((o) => (
            <OrderBillRow key={o.id} o={o} onOpen={onOpen} onPrint={onPrint} onPay={onPay} />
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Booking report (user request: "Report" lives in the double-click
 *  booking popup's More menu) — a printable slip of the reservation:
 *  guest, timing, status, cross-module links and the table's billing rows
 *  with the combined total. Prints through the shared hidden-iframe
 *  engine (pop-up blocker-proof). */
function printReservationReport(
  reservation: PosReservation,
  orders: PosOrder[],
  combined: number,
  outletName: string,
) {
  const row = (label: string, value: string) =>
    `<tr><th>${label}</th><td>${value}</td></tr>`
  const rows = orders.length === 0
    ? '<tr><td colspan="4" class="empty">No bill yet — the party has not been seated.</td></tr>'
    : orders.map((o) => `
        <tr>
          <td>${o.billNo ?? o.id.slice(-6)}</td>
          <td>${new Date(o.createdAt).toLocaleString([], { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' })}</td>
          <td class="r">${o.items.length} items</td>
          <td class="r">${fmt(o.totalAmount)}</td>
        </tr>`).join('')
  const html = `<!DOCTYPE html>
<html><head><title>Booking report — ${reservation.guestName}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:ui-sans-serif,system-ui,sans-serif;color:#111827;padding:28px 32px}
  h1{font-size:17px;margin-bottom:2px}
  .sub{font-size:11px;color:#6b7280;margin-bottom:14px}
  .badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:10px;font-weight:700;background:#ede9fe;color:#6d28d9;text-transform:uppercase}
  table{width:100%;border-collapse:collapse;margin-top:10px}
  th,td{font-size:12px;padding:6px 8px;text-align:left;border-bottom:1px solid #e5e7eb}
  .details th{width:34%;color:#6b7280;font-weight:600;vertical-align:top}
  .bills th{background:#f9fafb;font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:#6b7280}
  .r{text-align:right}
  .empty{text-align:center;color:#9ca3af;padding:14px}
  .total{display:flex;justify-content:space-between;margin-top:10px;padding:8px 10px;background:#f3f4f6;border-radius:8px;font-weight:700;font-size:13px}
  footer{margin-top:18px;font-size:10px;color:#9ca3af;text-align:center}
</style></head><body>
<h1>Reservation Report — ${reservation.guestName} <span class="badge">${reservation.status.replace('_', ' ')}</span></h1>
<p class="sub">${outletName} · printed ${new Date().toLocaleString()}</p>
<table class="details">
  ${row('Guest', `${reservation.guestName} · ${reservation.partySize} pax`)}
  ${reservation.guestPhone ? row('Phone', reservation.guestPhone) : ''}
  ${row('Table', reservation.tableNumber != null ? `T${reservation.tableNumber}` : '—')}
  ${row('Booked for', new Date(reservation.reservedAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' }))}
  ${reservation.banquetEvent ? row('Banquet', `${reservation.banquetEvent.name} · ${reservation.banquetEvent.expectedPax} pax (${reservation.banquetEvent.status})`) : ''}
  ${reservation.stay ? row('Stay', `Room ${reservation.stay.roomNumber} · ${reservation.stay.guestName} · ${reservation.stay.confirmationNo}`) : ''}
  ${reservation.notes ? row('Notes', reservation.notes) : ''}
</table>
<table class="bills">
  <thead><tr><th>Bill</th><th>Opened</th><th class="r">Items</th><th class="r">Amount</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
<div class="total"><span>Bill total</span><span>${fmt(combined)}</span></div>
<footer>Reservation report · ${reservation.id.slice(-6).toUpperCase()}</footer>
</body></html>`
  if (!printHtml(html)) toast.error('Popup blocked — could not open the print dialog')
}

// ─── Reservation detail dialog (double-click a RESERVED table card) ──

/** The booked table's full picture (user request): the reserved guest's
 *  details with the live countdown (red "guest not in" alert once the
 *  fixed time is overdue), the table's amount summary with its running
 *  billing (the SAME shared bill rows as the table-orders popup, user
 *  request — item orders never drift from the table summary), the
 *  cross-module LINKS (banquet pax-expansion + in-house stay), and the
 *  actions — Seat · View · Edit · More. Per the user's request the More
 *  menu carries Cancel Reservation, Forcefully Take Table, All
 *  Reservations, Report (plus No-Show / table orders / the banquet and
 *  stay links). The Edit form re-uses the booking fields; a party that
 *  outgrows its table seats is nudged into "Expand to Banquet". Purely
 *  presentational — mutations run in the terminal through usePosAction. */
function ReservationDetailDialog({
  open, onOpenChange, reservation, tables, occupiedByTable, todayBookedByTable,
  inHouseGuests, outletName, busy,
  onUpdate, onUpdateStatus, onSeat, onViewBookings, onForceTake,
  onExpandToBanquet, onLinkStay, onUnlinkStay,
  onViewAllReservations, onOpenOrder, onPrintOrder, onPayOrder,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  reservation: PosReservation | null
  tables: PosTable[]
  occupiedByTable: Map<number, PosOrder[]>
  todayBookedByTable: Map<number, PosReservation>
  inHouseGuests: InHouseGuest[]
  outletName: string
  busy: boolean
  onUpdate: (payload: ReservationUpdatePayload) => void
  onUpdateStatus: (reservationId: string, status: ReservationStatus) => void
  onSeat: (reservationId: string, tableNumber?: number) => void
  onViewBookings: () => void
  onForceTake: (reservation: PosReservation) => void
  onExpandToBanquet: (
    reservationId: string,
    payload: { expectedPax: number; eventType: string; venue: string; name: string },
  ) => void
  onLinkStay: (reservationId: string, stayReservationId: string, roomNumber: string) => void
  onUnlinkStay: (reservationId: string) => void
  onViewAllReservations: () => void
  onOpenOrder: (order: PosOrder) => void
  onPrintOrder: (order: PosOrder) => void
  onPayOrder: (order: PosOrder) => void
}) {
  // mode: 'view' — the detail card; 'edit' — the booking fields form;
  // 'banquet' — the Expand-to-Banquet form (user request: a guest that
  // EXPANDED the pax organises a banquet and the booking links with it)
  const [mode, setMode] = React.useState<'view' | 'edit' | 'banquet'>('view')
  const [editName, setEditName] = React.useState('')
  const [editPhone, setEditPhone] = React.useState('')
  const [editParty, setEditParty] = React.useState(2)
  const [editWhen, setEditWhen] = React.useState('')
  const [editTable, setEditTable] = React.useState('none')
  const [editNotes, setEditNotes] = React.useState('')
  // banquet form state
  const [banquetPax, setBanquetPax] = React.useState(10)
  const [banquetType, setBanquetType] = React.useState('corporate')
  const [banquetName, setBanquetName] = React.useState('')
  const [banquetVenue, setBanquetVenue] = React.useState('')
  const seededId = React.useRef<string | null>(null)
  // PERF: dialog-internal clock — ticks only while OPEN (the countdown /
  // force-take gate math below), so the main tree never re-renders for it
  const nowMs = useNowMs(open)

  React.useEffect(() => {
    if (!open || !reservation) return
    if (seededId.current !== reservation.id) {
      seededId.current = reservation.id
      setMode('view')
    }
    setEditName(reservation.guestName)
    setEditPhone(reservation.guestPhone ?? '')
    setEditParty(reservation.partySize)
    setEditWhen(toLocalInputValue(new Date(reservation.reservedAt)))
    setEditTable(reservation.tableNumber != null ? String(reservation.tableNumber) : 'none')
    setEditNotes(reservation.notes ?? '')
    // banquet form re-seeds from the live booking (a fresh pax-expansion
    // pre-fills with the CURRENT party, not a stale one)
    setBanquetPax(Math.max(reservation.partySize, 10))
    setBanquetType('corporate')
    setBanquetName(`${reservation.guestName} — Banquet`)
    setBanquetVenue(`${outletName} · T${reservation.tableNumber ?? '—'}`)
  }, [open, reservation, outletName])

  if (!reservation) return null

  const tableNumber = reservation.tableNumber
  const orders = tableNumber != null ? occupiedByTable.get(tableNumber) ?? [] : []
  const sorted = [...orders].sort((a, b) =>
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  const combined = sorted.reduce((s, o) => s + o.totalAmount, 0)
  const msUntil = new Date(reservation.reservedAt).getTime() - nowMs
  const arriving = reservation.status === 'booked' && msUntil > 0 && msUntil <= RESV_ARRIVING_MS
  const overdue = reservation.status === 'booked' && msUntil <= 0
  // "Forcefully Take Table" gate (user request): the booked slot must be
  // 30+ minutes OVERDUE before the committed table can be taken back for
  // other guests — before that the More menu only counts down to the unlock
  const overdueMs = overdue ? Math.abs(msUntil) : 0
  const forceReady = overdue && overdueMs >= RESV_FORCE_TAKE_MS
  // the booked table's seats — the pax-expansion hint fires when the
  // party outgrows the table it committed to
  const tableSeats = tables.find((t) => t.number === tableNumber)?.seats ?? null
  const partyExceeds = tableSeats != null && editParty > tableSeats

  // Edit-form table options: the booking's own table + free tables (not
  // occupied, no other booking, not out of order) — moving the commitment
  // is a first-class edit
  const editableTables = tables.filter(
    (t) =>
      t.number === tableNumber ||
      (
        !occupiedByTable.has(t.number) &&
        !todayBookedByTable.has(t.number) &&
        t.status !== 'out_of_order' &&
        t.status !== 'reserved'
      ),
  )

  function submitEdit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!reservation) return
    const name = editName.trim()
    if (!name) { toast.error('Guest name is required'); return }
    const party = Math.floor(Number(editParty) || 0)
    if (party < 1) { toast.error('Party size must be at least 1'); return }
    const when = new Date(editWhen)
    if (Number.isNaN(when.getTime())) { toast.error('Pick a date and time'); return }
    onUpdate({
      reservationId: reservation.id,
      guestName: name,
      guestPhone: editPhone.trim() || undefined,
      partySize: party,
      reservedAt: when.toISOString(),
      tableNumber: editTable !== 'none' ? Number(editTable) : undefined,
      notes: editNotes.trim() || undefined,
    })
    setMode('view')
  }

  function submitBanquet(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!reservation) return
    const pax = Math.floor(Number(banquetPax) || 0)
    if (pax < 1) { toast.error('Expected pax must be at least 1'); return }
    onExpandToBanquet(reservation.id, {
      expectedPax: pax,
      eventType: banquetType,
      venue: banquetVenue.trim() || `${outletName} · T${tableNumber ?? '—'}`,
      name: banquetName.trim() || `${reservation.guestName} — Banquet`,
    })
    setMode('view')
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) { onOpenChange(false); setMode('view') } }}>
      <DialogContent className="sm:max-w-md md:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2 text-base">
            <CalendarClock className="size-4 text-violet-600" />
            {tableNumber != null ? `T${tableNumber}` : 'Table —'} · {reservation.guestName}
            <span className={cn(
              'rounded-full px-2 py-0.5 text-[10px] font-bold capitalize',
              reservation.status === 'booked' && 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
              // seated = "Re. Occupied" — violet, matching the all-violet
              // card the table carries while the booking's party runs its bill
              reservation.status === 'seated' && 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300',
              reservation.status === 'cancelled' && 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
              reservation.status === 'no_show' && 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
              reservation.status === 'completed' && 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
            )}>
              {reservation.status.replace('_', ' ')}
            </span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            Reserved booking{tableNumber != null ? ` for table T${tableNumber}` : ''} — details, billing summary and actions.
          </DialogDescription>
        </DialogHeader>

        {mode === 'view' ? (
          <>
            {/* ── guest details + live countdown ── */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div className="col-span-2 rounded-xl bg-muted/30 p-2.5 sm:col-span-3">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-[13px] font-bold text-foreground">{reservation.guestName}</span>
                  <span className="flex items-center gap-0.5 text-[11px] text-muted-foreground">
                    <Users className="size-3" />{reservation.partySize} pax
                  </span>
                  {reservation.guestPhone && (
                    <span className="flex items-center gap-0.5 text-[11px] text-muted-foreground">
                      <Phone className="size-3" />{reservation.guestPhone}
                    </span>
                  )}
                  <span className="flex items-center gap-0.5 text-[11px] font-semibold text-violet-600 dark:text-violet-400">
                    <CalendarClock className="size-3" />
                    {new Date(reservation.reservedAt).toLocaleString([], {
                      weekday: 'short', hour: '2-digit', minute: '2-digit',
                    })}
                  </span>
                </p>
                {/* live countdown with SECONDS (user request) — "in Xm YYs"
                    inside the window, a red "guest not in" alert once the
                    fixed time is overdue */}
                {reservation.status === 'booked' && (arriving || overdue) && (
                  <p className={cn(
                    'mt-1.5 flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold tabular-nums',
                    overdue
                      ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                      : 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300',
                  )}>
                    <TriangleAlert className={cn('size-3.5 shrink-0', overdue && 'animate-pulse')} />
                    {overdue
                      ? `Guest not in — due ${resvCountdownLabel(-msUntil)} ago. Call / chase the booking.`
                      : `Arriving in ${resvCountdownLabel(msUntil)}.`}
                  </p>
                )}
                {reservation.notes && (
                  <p className="mt-1 text-[11px] italic text-muted-foreground">{reservation.notes}</p>
                )}
                {/* ── cross-module LINKS (user request: table reservations
                    are logically linked with the Banquet module and the
                    Front Desk stay) — chips trace both directions ── */}
                {(reservation.banquetEvent || reservation.stay) && (
                  <p className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {reservation.banquetEvent && (
                      <span
                        title={`Banquet · ${reservation.banquetEvent.venue ?? ''} · ${reservation.banquetEvent.status}`}
                        className="inline-flex items-center gap-1 rounded-full border border-violet-300 bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-700 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-300"
                      >
                        <UtensilsCrossed className="size-3 shrink-0" />
                        <span className="max-w-[180px] truncate">{reservation.banquetEvent.name} · {reservation.banquetEvent.expectedPax} pax</span>
                      </span>
                    )}
                    {reservation.stay && (
                      <span
                        title={`In-house stay · ${reservation.stay.guestName} · ${reservation.stay.confirmationNo}`}
                        className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                      >
                        <BedDouble className="size-3 shrink-0" />
                        Stay · Room {reservation.stay.roomNumber}
                      </span>
                    )}
                  </p>
                )}
              </div>
            </div>

            {/* ── amount summary with billing — the SAME shared bill rows
                as the table-orders popup (user request: the reservation
                popup's item orders match the table summary 1:1 and keep
                their stable createdAt-desc order) ── */}
            <section aria-label="Table amount summary">
              <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Amount summary · billing
              </h4>
              {sorted.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
                  No bill yet — the party has not been seated. Seat them to open their ticket.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {sorted.map((o) => (
                    <OrderBillRow
                      key={o.id}
                      o={o}
                      onOpen={onOpenOrder}
                      onPrint={onPrintOrder}
                      onPay={onPayOrder}
                    />
                  ))}
                  <p className="flex items-center justify-between rounded-lg bg-muted/50 px-2.5 py-1.5 text-xs font-bold">
                    <span className="text-muted-foreground">
                      {sorted.length > 1 ? `${sorted.length} bills combined` : 'Bill total'}
                    </span>
                    <span className="text-foreground">{fmt(combined)}</span>
                  </p>
                </div>
              )}
            </section>

            {/* ── force-take eligibility (user request): once the booked slot
                is 30+ minutes overdue the committed table can be taken
                back for other guests; before that the countdown shows how
                long until the unlock ── */}
            {reservation.status === 'booked' && overdue && (
              <p className={cn(
                'flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold',
                forceReady
                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                  : 'bg-muted text-muted-foreground',
              )}>
                <Hourglass className="size-3.5 shrink-0" />
                {forceReady
                  ? `Booking ${Math.floor(overdueMs / 60000)}m overdue — the table can be taken back for other guests.`
                  : `Force-take unlocks in ${resvCountdownLabel(RESV_FORCE_TAKE_MS - overdueMs)} (currently ${Math.floor(overdueMs / 60000)}m overdue).`}
              </p>
            )}

            {/* ── actions (user request): Seat · View · Edit stay on the
                card; Cancel Reservation, Forcefully Take Table, All
                Reservations and Report relocated into the More menu ── */}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                className="gap-1 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                disabled={busy || reservation.status !== 'booked'}
                onClick={() => onSeat(reservation.id, reservation.tableNumber ?? undefined)}
              >
                <Users className="size-3.5" /> Seat
              </Button>
              <Button size="sm" variant="outline" className="gap-1 text-xs" onClick={onViewBookings}>
                <BookOpen className="size-3.5" /> View
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="gap-1 text-xs"
                disabled={busy || reservation.status !== 'booked'}
                onClick={() => setMode('edit')}
              >
                <Pencil className="size-3.5" /> Edit
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="ghost" className="gap-1 text-xs" disabled={busy}>
                    More <ChevronDown className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  {/* ALL RESERVATIONS (user request — relocated here): every
                      table's bookings for the outlet, every status */}
                  <DropdownMenuItem onClick={onViewAllReservations}>
                    <CalendarRange className="size-3.5" /> All Reservations
                  </DropdownMenuItem>
                  {/* REPORT (user request — relocated here): printable
                      booking slip with the billing rows */}
                  <DropdownMenuItem
                    onClick={() => printReservationReport(reservation, sorted, combined, outletName)}
                  >
                    <FileText className="size-3.5" /> Report
                  </DropdownMenuItem>
                  {/* ── cross-module links (user request) ── */}
                  {!reservation.banquetEvent && (
                    <DropdownMenuItem onClick={() => setMode('banquet')}>
                      <PartyPopper className="size-3.5" /> Expand to Banquet…
                    </DropdownMenuItem>
                  )}
                  {!reservation.stay && (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>
                        <span className="flex items-center gap-2">
                          <BedDouble className="size-3.5" /> Link in-house stay
                        </span>
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="max-h-64 w-64 overflow-y-auto">
                        {inHouseGuests.length === 0 ? (
                          <p className="px-2 py-1.5 text-[11px] text-muted-foreground">
                            No in-house guests right now
                          </p>
                        ) : inHouseGuests.slice(0, 30).map((g) => (
                          <DropdownMenuItem
                            key={g.reservationId}
                            onClick={() => onLinkStay(reservation.id, g.reservationId, g.roomNumber)}
                          >
                            <BedDouble className="size-3.5" />
                            <span className="flex min-w-0 flex-col">
                              <span className="truncate text-xs font-semibold">Room {g.roomNumber} · {g.guestName}</span>
                              <span className="truncate text-[10px] text-muted-foreground">
                                {g.guestPhone ?? '—'} · folio {fmt(g.folioBalance)}
                              </span>
                            </span>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  )}
                  {reservation.stay && (
                    <DropdownMenuItem onClick={() => onUnlinkStay(reservation.id)}>
                      <X className="size-3.5" /> Unlink stay (Room {reservation.stay.roomNumber})
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={busy || reservation.status !== 'booked'}
                    onClick={() => { onUpdateStatus(reservation.id, 'no_show'); onOpenChange(false) }}
                  >
                    <UserX className="size-3.5" /> No-Show
                  </DropdownMenuItem>
                  {sorted.length > 0 && tableNumber != null && (
                    <DropdownMenuItem onClick={() => { onOpenOrder(sorted[0]); }}>
                      <ReceiptText className="size-3.5" /> Open table orders
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  {/* CANCEL RESERVATION (user request — relocated here) */}
                  <DropdownMenuItem
                    disabled={busy || reservation.status !== 'booked'}
                    className="text-rose-600 focus:text-rose-700 dark:text-rose-400"
                    onClick={() => { onUpdateStatus(reservation.id, 'cancelled'); onOpenChange(false) }}
                  >
                    <X className="size-3.5" /> Cancel Reservation
                  </DropdownMenuItem>
                  {/* FORCEFULLY TAKE TABLE (user request — relocated here):
                      enabled only once the booking is 30+ minutes overdue;
                      the countdown tooltip shows the wait before that */}
                  <DropdownMenuItem
                    disabled={busy || !forceReady}
                    className="text-rose-600 focus:text-rose-700 dark:text-rose-400"
                    title={forceReady
                      ? `Mark ${reservation.guestName} no-show and free T${tableNumber ?? '—'} for other guests`
                      : `Unlocks ${resvCountdownLabel(RESV_FORCE_TAKE_MS - overdueMs)} after the booked time (currently ${Math.floor(overdueMs / 60000)}m overdue)`}
                    onClick={() => { onForceTake(reservation); onOpenChange(false) }}
                  >
                    <Hand className="size-3.5" /> Forcefully Take Table
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </>
        ) : mode === 'banquet' ? (
          /* ── EXPAND TO BANQUET (user request): the guest expanded the pax
              beyond a table booking and organises a banquet — a tentative
              Event is created for the same guest/time and LINKED with this
              booking (both modules trace each other) ── */
          <form onSubmit={submitBanquet} className="space-y-2.5">
            <p className="rounded-lg bg-violet-50 px-2.5 py-2 text-[11px] font-semibold text-violet-700 dark:bg-violet-950 dark:text-violet-300">
              <PartyPopper className="mr-1 inline size-3.5" />
              Expanded pax → banquet — the booking links with Events &amp; Banquet (tentative event, same guest &amp; time).
            </p>
            <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="banquet-pax">
                  Expected pax <span className="text-rose-500">*</span>
                </Label>
                <Input inputMode="numeric"
                  id="banquet-pax"
                  type="number"
                  min={1}
                  value={banquetPax}
                  onChange={(e) => setBanquetPax(Number(e.target.value) || 0)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Event type</Label>
                <Select value={banquetType} onValueChange={setBanquetType} disabled={busy}>
                  <SelectTrigger className="h-8 text-xs" aria-label="Event type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="corporate">Corporate</SelectItem>
                    <SelectItem value="wedding">Wedding</SelectItem>
                    <SelectItem value="birthday">Birthday</SelectItem>
                    <SelectItem value="conference">Conference</SelectItem>
                    <SelectItem value="meeting">Meeting</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="banquet-name">Event name</Label>
                <Input
                  id="banquet-name"
                  value={banquetName}
                  onChange={(e) => setBanquetName(e.target.value)}
                  placeholder={`${reservation.guestName} — Banquet`}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="banquet-venue">Venue</Label>
                <Input
                  id="banquet-venue"
                  value={banquetVenue}
                  onChange={(e) => setBanquetVenue(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" className="text-xs" onClick={() => setMode('view')}>
                Back
              </Button>
              <Button type="submit" size="sm" className="gap-1 bg-violet-600 text-xs text-white hover:bg-violet-700" disabled={busy}>
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <PartyPopper className="size-3.5" />}
                Expand to Banquet
              </Button>
            </div>
          </form>
        ) : (
          /* ── EDIT FORM (user request) — name / phone / pax / fixed time /
                table / notes, saved through the update_reservation action ── */
          <form onSubmit={submitEdit} className="space-y-2.5">
            <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="resv-edit-name">
                  Guest name <span className="text-rose-500">*</span>
                </Label>
                <Input
                  id="resv-edit-name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="resv-edit-phone">Phone</Label>
                <Input
                  id="resv-edit-phone"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  placeholder="98…"
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="resv-edit-party">
                  Party size <span className="text-rose-500">*</span>
                </Label>
                <Input inputMode="numeric"
                  id="resv-edit-party"
                  type="number"
                  min={1}
                  value={editParty}
                  onChange={(e) => setEditParty(Number(e.target.value) || 0)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="resv-edit-when">
                  Date &amp; time <span className="text-rose-500">*</span>
                </Label>
                <Input
                  id="resv-edit-when"
                  type="datetime-local"
                  value={editWhen}
                  onChange={(e) => setEditWhen(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Table</Label>
                <Select value={editTable} onValueChange={setEditTable} disabled={busy}>
                  <SelectTrigger className="h-8 text-xs" aria-label="Table for booking">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {editableTables.length === 0 && (
                      <SelectItem value="none">Not assigned</SelectItem>
                    )}
                    {editableTables.map((t) => (
                      <SelectItem key={t.id} value={String(t.number)}>
                        T{t.number} · {t.seats} seats{t.number === tableNumber ? ' · current' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="resv-edit-notes">Notes</Label>
                <Input
                  id="resv-edit-notes"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Birthday, high chair…"
                  className="h-8 text-xs"
                />
              </div>
            </div>
            {/* PAX-EXPANSION NUDGE (user request: "if some incase guest
                expanded of pax to organise banquet"): a party that
                outgrows its table's seats is pointed at the banquet link */}
            {partyExceeds && (
              <p className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-violet-50 px-2.5 py-2 text-[11px] font-semibold text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                <span>
                  <PartyPopper className="mr-1 inline size-3.5" />
                  {editParty} pax exceed T{tableNumber}&apos;s {tableSeats} seats — organise a banquet instead?
                </span>
                <button
                  type="button"
                  onClick={() => { setBanquetPax(Math.max(editParty, 10)); setMode('banquet') }}
                  className="rounded-md bg-violet-600 px-2 py-1 text-[10px] font-bold text-white transition-colors hover:bg-violet-700"
                >
                  Expand to Banquet
                </button>
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" className="text-xs" onClick={() => setMode('view')}>
                Discard changes
              </Button>
              <Button type="submit" size="sm" className="gap-1 bg-violet-600 text-xs text-white hover:bg-violet-700" disabled={busy}>
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                Save changes
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ─── All Orders dialog (Table tab double-click) ─────────────

/** Status chip for the All-Reservations rows — "seated" carries the
 *  violet "Re. Occupied" identity like the floor card (user request). */
const ALL_RESV_CHIP: Record<string, string> = {
  booked: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  seated: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300',
  completed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  cancelled: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
  no_show: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
}

/**
 * Floor overview with filter pages — opens on a DOUBLE-CLICK of the
 * "Table" tab. Pages: All Orders (default — every open ticket: dine-in,
 * take-away, room service), Open (free tables), Occupied (tables with
 * running bills), All Reservations (today's bookings, every status) and
 * Out of Service (tables pulled from the floor — cleaning / maintenance).
 */
function AllOrdersDialog({
  open, onOpenChange, orders, tables, reservations, inHouseGuests,
  tab, onTabChange, onOpen, onPrint, onPay, onPickTable, onPickReservation,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  orders: PosOrder[]
  tables: PosTable[]
  reservations: PosReservation[]
  inHouseGuests: InHouseGuest[]
  /** the ACTIVE page (user request: "All Reservations" opens the dialog on
   *  the Reservation page) — fully controlled by the caller, which sets
   *  the landing tab on every open trigger, so no internal reset state */
  tab: 'all' | 'open' | 'occupied' | 'reserved' | 'oos'
  onTabChange: (tab: 'all' | 'open' | 'occupied' | 'reserved' | 'oos') => void
  onOpen: (order: PosOrder) => void
  onPrint: (order: PosOrder) => void
  onPay: (order: PosOrder) => void
  onPickTable: (tableNumber: number) => void
  onPickReservation?: (reservationId: string) => void
}) {
  // PERF: dialog-internal clock — ticks only while OPEN, so the main
  // terminal tree never re-renders for the dialog's live countdowns
  const nowMs = useNowMs(open)
  const sorted = [...orders].sort((a, b) =>
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  const combined = sorted.reduce((s, o) => s + o.totalAmount, 0)

  const ordersByTable = new Map<number, PosOrder[]>()
  for (const o of orders) {
    if (o.tableNumber == null) continue
    ordersByTable.set(o.tableNumber, [...(ordersByTable.get(o.tableNumber) ?? []), o])
  }
  const openTables = tables.filter((t) =>
    !ordersByTable.has(t.number) && t.status !== 'reserved' && t.status !== 'dirty')
  const occupiedTables = tables.filter((t) => ordersByTable.has(t.number))
  const oosTables = tables.filter((t) => t.status === 'dirty')

  // roomy cards — the dialog is 2xl wide and every row is a proper card
  // (p-3, size-10 icon tiles); table lists flow in a 2-col grid so cards
  // keep an even, comfortable size (user request: fix the card size).
  const listCls = 'max-h-[26rem] space-y-2.5 overflow-y-auto pr-1'
  const gridCls = 'max-h-[26rem] grid gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2'
  const emptyCls = 'rounded-lg bg-muted/40 p-5 text-center text-xs text-muted-foreground'

  function OrderRow({ o }: { o: PosOrder }) {
    const badge = queueBadge(o.status)
    const meta = TYPE_META[o.orderType] ?? TYPE_META.dine_in
    const TypeIcon = meta.icon
    const room = o.reservationId
      ? inHouseGuests.find((g) => g.reservationId === o.reservationId)?.roomNumber
      : undefined
    return (
      <div className="flex min-h-16 items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-sm">
        <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white', meta.tile)}>
          <TypeIcon className="size-5" />
        </span>
        <button
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
          onClick={() => onOpen(o)}
          title="Open this ticket"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13.5px] font-semibold text-foreground">
              {o.tableNumber != null ? `T${o.tableNumber}` : room ? `Room ${room}` : ORDER_TYPE_LABEL[o.orderType] ?? o.orderType}
              {' · '}{o.guestName || 'Walk-in'}
            </span>
            <span className="mt-0.5 block truncate text-[11.5px] text-muted-foreground">
              {o.billNo ?? 'Unbilled'} · {o.items.length} item{o.items.length === 1 ? '' : 's'} · {fmt(o.totalAmount)} · {elapsedMinutes(o.createdAt)}m
              {o.serverName ? ` · ${o.serverName}` : ''}
              {o.orderType === 'take_away' && o.deliveryPersonName ? ` · Delivery: ${o.deliveryPersonName}` : ''}
            </span>
          </span>
          <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold', badge.cls)}>
            {badge.label}
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <button
            className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label={`Print bill ${o.billNo ?? ''}`}
            title="Print bill"
            onClick={() => onPrint(o)}
          >
            <ReceiptText className="size-4" />
          </button>
          <button
            className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label={`Take payment for ${o.billNo ?? ''}`}
            title="Take payment"
            onClick={() => onPay(o)}
          >
            <Banknote className="size-4" />
          </button>
        </div>
      </div>
    )
  }

  function TableRow({ t, right, onClick }: { t: PosTable; right?: React.ReactNode; onClick?: () => void }) {
    return (
      <button
        className="flex min-h-16 w-full items-center gap-3 rounded-xl border border-border bg-card p-3 text-left shadow-sm transition-colors hover:border-blue-300 hover:bg-muted/40"
        onClick={onClick}
        title={onClick ? 'Seat / open this table' : undefined}
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300">
          <Armchair className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-semibold text-foreground">
            T{t.number}
            {t.zone ? <span className="font-normal text-muted-foreground"> · {t.zone}</span> : null}
          </span>
          <span className="mt-0.5 block truncate text-[11.5px] text-muted-foreground">
            {t.seats} seats
          </span>
        </span>
        {right}
      </button>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <UtensilsCrossed className="size-4 text-blue-600" />
            All orders — {sorted.length} open ticket{sorted.length === 1 ? '' : 's'}
          </DialogTitle>
          <DialogDescription className="text-xs">
            Every open bill in this outlet · {fmt(combined)} combined
          </DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => onTabChange(v as typeof tab)} className="gap-3">
          <TabsList className="h-auto w-full justify-start gap-1 bg-muted/40 p-1">
            <TabsTrigger value="all" className="gap-1 rounded-lg px-2.5 text-[11px] font-semibold">
              All Orders
              <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-blue-500 px-1 text-[9px] font-bold leading-none text-white">{sorted.length}</span>
            </TabsTrigger>
            <TabsTrigger value="open" className="gap-1 rounded-lg px-2.5 text-[11px] font-semibold">
              Open
              <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-sky-500 px-1 text-[9px] font-bold leading-none text-white">{openTables.length}</span>
            </TabsTrigger>
            <TabsTrigger value="occupied" className="gap-1 rounded-lg px-2.5 text-[11px] font-semibold">
              Occupied
              <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold leading-none text-white">{occupiedTables.length}</span>
            </TabsTrigger>
            <TabsTrigger value="reserved" className="gap-1 rounded-lg px-2.5 text-[11px] font-semibold">
              {/* every today booking, every status — the badge counts the
                  list below it, not the floor rows (user request) */}
              All Reservations
              <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-violet-500 px-1 text-[9px] font-bold leading-none text-white">{reservations.length}</span>
            </TabsTrigger>
            <TabsTrigger value="oos" className="gap-1 rounded-lg px-2.5 text-[11px] font-semibold">
              Out of Service
              <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold leading-none text-white">{oosTables.length}</span>
            </TabsTrigger>
          </TabsList>

          {/* page 1 — every open ticket (default) */}
          <TabsContent value="all" className="mt-0">
            <div className={listCls}>
              {sorted.map((o) => <OrderRow key={o.id} o={o} />)}
              {sorted.length === 0 && (
                <p className={emptyCls}>No open orders in this outlet</p>
              )}
            </div>
          </TabsContent>

          {/* page 2 — free tables, ready to seat */}
          <TabsContent value="open" className="mt-0">
            <div className={gridCls}>
              {openTables.map((t) => (
                <TableRow
                  key={t.id}
                  t={t}
                  onClick={() => onPickTable(t.number)}
                  right={(
                    <span className="shrink-0 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:bg-sky-950 dark:text-sky-300">
                      Available
                    </span>
                  )}
                />
              ))}
              {openTables.length === 0 && (
                <p className={cn(emptyCls, 'sm:col-span-2')}>No free tables — every table is occupied, booked or out of service</p>
              )}
            </div>
          </TabsContent>

          {/* page 3 — occupied tables with running bills */}
          <TabsContent value="occupied" className="mt-0">
            <div className={gridCls}>
              {occupiedTables.map((t) => {
                const occ = ordersByTable.get(t.number) ?? []
                const total = occ.reduce((s, o) => s + o.totalAmount, 0)
                const pax = occ.reduce((m, o) => Math.max(m, o.guestCount), 0)
                const oldest = occ.reduce((a, b) =>
                  new Date(a.createdAt).getTime() <= new Date(b.createdAt).getTime() ? a : b)
                return (
                  <TableRow
                    key={t.id}
                    t={t}
                    onClick={() => onPickTable(t.number)}
                    right={(
                      <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                        {occ.length > 1 ? `${occ.length} bills` : fmt(total)} · {elapsedMinutes(oldest.createdAt)}m · {pax} pax
                      </span>
                    )}
                  />
                )
              })}
              {occupiedTables.length === 0 && (
                <p className={cn(emptyCls, 'sm:col-span-2')}>No occupied tables right now</p>
              )}
            </div>
          </TabsContent>

          {/* page 4 — ALL today table reservations (user request: "All
              Reservations" — every booking, every status; a row opens the
              booking's detail popup) */}
          <TabsContent value="reserved" className="mt-0">
            <div className={gridCls}>
              {[...reservations]
                .sort((a, b) => new Date(a.reservedAt).getTime() - new Date(b.reservedAt).getTime())
                .map((r) => {
                  // live countdown / due tag with SECONDS (user request) —
                  // matches the blinking card's "in Xm YYs" ticking
                  const ms = new Date(r.reservedAt).getTime() - nowMs
                  const liveTag = r.status === 'booked'
                    ? ms > 0
                      ? ms <= RESV_ARRIVING_MS ? ` · in ${resvCountdownLabel(ms)}` : ''
                      : ` · due ${resvCountdownLabel(-ms)} ago`
                    : ''
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => onPickReservation?.(r.id)}
                      title="Open the booking details"
                      className="flex min-h-16 items-center gap-3 rounded-xl border border-border bg-card p-3 text-left shadow-sm transition-colors hover:border-violet-300 hover:bg-muted/40"
                    >
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                        <CalendarClock className="size-5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-semibold text-foreground">
                          {r.tableNumber != null ? `T${r.tableNumber} · ` : ''}{r.guestName}
                        </span>
                        <span className="mt-0.5 block truncate text-[11.5px] text-muted-foreground">
                          {new Date(r.reservedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {r.partySize} pax
                          {r.guestPhone ? ` · ${r.guestPhone}` : ''}
                          {liveTag && (
                            <span className={cn(
                              'font-bold tabular-nums',
                              ms <= 0 ? 'text-rose-600 dark:text-rose-400' : 'text-violet-600 dark:text-violet-400',
                            )}>
                              {liveTag}
                            </span>
                          )}
                        </span>
                        {/* cross-module link mini-chips (user request):
                            the banquet this booking expanded into + the
                            in-house stay it belongs to */}
                        {(r.banquetEvent || r.stay) && (
                          <span className="mt-1 flex flex-wrap items-center gap-1">
                            {r.banquetEvent && (
                              <span
                                title={`Banquet · ${r.banquetEvent.name} · ${r.banquetEvent.expectedPax} pax (${r.banquetEvent.status})`}
                                className="inline-flex items-center gap-0.5 rounded-full border border-violet-300 bg-violet-50 px-1.5 py-px text-[9px] font-bold text-violet-700 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-300"
                              >
                                <UtensilsCrossed className="size-2.5 shrink-0" />Banquet · {r.banquetEvent.expectedPax} pax
                              </span>
                            )}
                            {r.stay && (
                              <span
                                title={`In-house stay · ${r.stay.guestName} · ${r.stay.confirmationNo}`}
                                className="inline-flex items-center gap-0.5 rounded-full border border-emerald-300 bg-emerald-50 px-1.5 py-px text-[9px] font-bold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                              >
                                <BedDouble className="size-2.5 shrink-0" />Room {r.stay.roomNumber}
                              </span>
                            )}
                          </span>
                        )}
                      </span>
                      <span className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold capitalize',
                        ALL_RESV_CHIP[r.status] ?? 'bg-muted text-muted-foreground',
                      )}>
                        {r.status === 'seated' ? 'Re. Occupied' : r.status.replace('_', ' ')}
                      </span>
                    </button>
                  )
                })}
              {reservations.length === 0 && (
                <p className={cn(emptyCls, 'sm:col-span-2')}>No reservations for this outlet</p>
              )}
            </div>
          </TabsContent>

          {/* page 5 — tables pulled from the floor */}
          <TabsContent value="oos" className="mt-0">
            <div className={gridCls}>
              {oosTables.map((t) => (
                <TableRow
                  key={t.id}
                  t={t}
                  right={(
                    <span className="shrink-0 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                      Out of Service
                    </span>
                  )}
                />
              ))}
              {oosTables.length === 0 && (
                <p className={cn(emptyCls, 'sm:col-span-2')}>All tables are in service</p>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}

// ─── Table Layout dialog (three-dots → Table Layout) ──────────────

/**
 * The outlet's floor plan grouped by zone — every table card shows its live
 * status (Open · Occupied · Room Served · Reserved · Cleaning · Out of
 * Order), seats and features. Quick actions: add a table, flip a table's
 * status (dirty ↔ available ↔ reserved ↔ out-of-order). Shared with POS
 * Settings' floor manager via the same /api/pos/settings actions.
 */
function TableLayoutDialog({
  open, onOpenChange, outletName, tables, occupiedByTable, todayBookedByTable, busy, onAddTable, onUpdateTable,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  outletName?: string
  tables: PosTable[]
  occupiedByTable: Map<number, PosOrder[]>
  todayBookedByTable: Map<number, PosReservation>
  busy: boolean
  onAddTable: (payload: { number: number; seats: number; zone?: string | null }) => void
  onUpdateTable: (tableId: string, status: string) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <TableLayoutForm
          key={String(open)}
          outletName={outletName}
          tables={tables}
          occupiedByTable={occupiedByTable}
          todayBookedByTable={todayBookedByTable}
          busy={busy}
          onAddTable={onAddTable}
          onUpdateTable={onUpdateTable}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function TableLayoutForm({
  outletName, tables, occupiedByTable, todayBookedByTable, busy, onAddTable, onUpdateTable, onCancel,
}: {
  outletName?: string
  tables: PosTable[]
  occupiedByTable: Map<number, PosOrder[]>
  todayBookedByTable: Map<number, PosReservation>
  busy: boolean
  onAddTable: (payload: { number: number; seats: number; zone?: string | null }) => void
  onUpdateTable: (tableId: string, status: string) => void
  onCancel: () => void
}) {
  const [number, setNumber] = React.useState('')
  const [seats, setSeats] = React.useState('4')
  const [zone, setZone] = React.useState('')
  const [numErr, setNumErr] = React.useState<string>()

  // group tables by zone — unzoned first ("Main Hall" label), then A→Z
  const zones = React.useMemo(() => {
    const map = new Map<string, PosTable[]>()
    for (const t of tables) {
      const key = t.zone?.trim() || 'Main Hall'
      const list = map.get(key) ?? []
      list.push(t)
      map.set(key, list)
    }
    return Array.from(map.entries())
      .sort((a, b) => (a[0] === 'Main Hall' ? -1 : b[0] === 'Main Hall' ? 1 : a[0].localeCompare(b[0])))
      .map(([name, list]) => [name, list.sort((a, b) => a.number - b.number)] as const)
  }, [tables])

  function add() {
    const n = Number(number)
    if (!Number.isInteger(n) || n < 1) {
      setNumErr('Enter a table number (1 or higher)')
      jumpToInvalidFields()
      return
    }
    setNumErr(undefined)
    const s = Math.max(1, Math.floor(Number(seats) || 4))
    onAddTable({ number: n, seats: s, zone: zone.trim() || null })
    setNumber(''); setSeats('4'); setZone('')
  }

  function tableStatus(t: PosTable): { label: string; cls: string } {
    const occ = occupiedByTable.get(t.number)
    if (occ && occ.length > 0) {
      const allServed = occ.every((o) => o.status === 'served')
      return allServed
        ? { label: 'Room Served', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' }
        : { label: 'Occupied', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' }
    }
    if (t.status === 'out_of_order') {
      return { label: 'Out of Order', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300' }
    }
    if (todayBookedByTable.has(t.number) || t.status === 'reserved') {
      return { label: 'Reserved', cls: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300' }
    }
    if (t.status === 'dirty') return { label: 'Cleaning', cls: 'bg-muted text-muted-foreground' }
    return { label: 'Open', cls: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300' }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 text-base">
          <LayoutPanelLeft className="size-4 text-blue-600" /> Table layout
          {outletName ? <span className="truncate text-xs font-normal text-muted-foreground">· {outletName}</span> : null}
        </DialogTitle>
        <DialogDescription className="text-xs">
          {tables.length} table{tables.length === 1 ? '' : 's'} across {zones.length} zone{zones.length === 1 ? '' : 's'} —
          flip a table&apos;s status or add tables to the floor.
        </DialogDescription>
      </DialogHeader>

      {/* add-table inline form */}
      <div className="space-y-1">
      <div className="grid grid-cols-[70px_60px_1fr_auto] gap-1.5">
        <Input
          value={number}
          onChange={(e) => { setNumber(e.target.value.replace(/\D/g, '')); if (numErr) setNumErr(undefined) }}
          placeholder="No."
          inputMode="numeric"
          aria-label="Table number"
          aria-invalid={numErr ? true : undefined}
          aria-describedby={numErr ? 'layout-quick-number-error' : undefined}
          className="h-8 text-xs"
        />
        <Input
          value={seats}
          onChange={(e) => setSeats(e.target.value.replace(/\D/g, ''))}
          placeholder="Seats"
          inputMode="numeric"
          aria-label="Seats"
          className="h-8 text-xs"
        />
        <Input
          value={zone}
          onChange={(e) => setZone(e.target.value)}
          placeholder="Zone (Terrace, VIP…)"
          aria-label="Zone"
          className="h-8 text-xs"
        />
        <Button size="sm" className="h-8 gap-1 text-xs" onClick={add} disabled={busy}>
          {busy ? <Loader2 className="size-3 animate-spin" /> : <Plus className="size-3" />} Add
        </Button>
      </div>
      {numErr && <FieldError id="layout-quick-number-error">{numErr}</FieldError>}
      </div>

      {/* zones */}
      <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
        {zones.map(([zoneName, list]) => (
          <div key={zoneName}>
            <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              {zoneName} · {list.length}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {list.map((t) => {
                const st = tableStatus(t)
                const featureList = (t.features ?? '').split(',').map((s) => s.trim()).filter(Boolean)
                return (
                  <div key={t.id} className="rounded-xl border border-border bg-card p-2">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[13px] font-bold text-foreground">T{t.number}</span>
                      <span className={cn('rounded-full px-1.5 py-px text-[8.5px] font-bold uppercase tracking-wide', st.cls)}>
                        {st.label}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                      {t.seats} seats{featureList.length > 0 ? ` · ${featureList[0]}` : ''}
                    </p>
                    {/* status flip — skip live-occupied tables (the order feed owns those) */}
                    {!occupiedByTable.has(t.number) && (
                      <div className="mt-1.5 flex gap-1">
                        {(['available', 'dirty', 'reserved', 'out_of_order'] as const).map((s) => (
                          <button
                            key={s}
                            type="button"
                            disabled={busy || t.status === s}
                            onClick={() => onUpdateTable(t.id, s)}
                            className={cn(
                              'flex-1 rounded-md border px-1 py-0.5 text-[8.5px] font-semibold transition-colors hover:bg-muted disabled:opacity-40',
                              s === 'out_of_order'
                                ? 'border-rose-200 text-rose-600 hover:border-rose-400 dark:border-rose-900 dark:text-rose-400'
                                : 'border-border text-muted-foreground',
                            )}
                          >
                            {s === 'available' ? 'Open' : s === 'dirty' ? 'Clean' : s === 'reserved' ? 'Resv' : 'OOO'}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        ))}
        {tables.length === 0 && (
          <p className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
            No tables yet — add the first one above.
          </p>
        )}
      </div>

      <div className="flex justify-end">
        <Button variant="outline" size="sm" className="h-9" onClick={onCancel}>
          Close
        </Button>
      </div>
    </>
  )
}

// ─── Table Merge dialog (Table tab) ──────────────────────────────

function MergeTablesDialog({
  open, onOpenChange, tables, occupiedByTable, todayBookedByTable, busy, onMerge,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  tables: PosTable[]
  occupiedByTable: Map<number, PosOrder[]>
  todayBookedByTable: Map<number, PosReservation>
  busy: boolean
  onMerge: (primaryTableNumber: number, sourceTableNumbers: number[]) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {/* inner form — remounts each open (Radix unmounts closed content),
            so the primary/source picks reset automatically */}
        <MergeTablesForm
          tables={tables}
          occupiedByTable={occupiedByTable}
          todayBookedByTable={todayBookedByTable}
          busy={busy}
          onMerge={onMerge}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function MergeTablesForm({
  tables, occupiedByTable, todayBookedByTable, busy, onMerge, onCancel,
}: {
  tables: PosTable[]
  occupiedByTable: Map<number, PosOrder[]>
  todayBookedByTable: Map<number, PosReservation>
  busy: boolean
  onMerge: (primaryTableNumber: number, sourceTableNumbers: number[]) => void
  onCancel: () => void
}) {
  const [primary, setPrimary] = React.useState<number | null>(null)
  const [sources, setSources] = React.useState<number[]>([])

  function togglePrimary(n: number) {
    setSources((s) => s.filter((x) => x !== n))
    setPrimary((p) => (p === n ? null : n))
  }
  function toggleSource(n: number) {
    if (n === primary) return
    setSources((s) => (s.includes(n) ? s.filter((x) => x !== n) : [...s, n]))
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 text-base">
          <Link2 className="size-4 text-blue-600" /> Table grouping
        </DialogTitle>
        <DialogDescription className="text-xs">
          Join tables into one group for a big party — open bills on the grouped tables fold into the
          primary table&apos;s bill.
        </DialogDescription>
      </DialogHeader>

      <p className="text-[11px] leading-snug text-muted-foreground">
        <span className="font-semibold text-foreground">Tap once</span> to set the primary table (where the party
        sits), <span className="font-semibold text-foreground">tap again on others</span> to group them in.
      </p>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {tables.map((t) => {
          const occ = occupiedByTable.get(t.number)
          const isOccupied = !!occ && occ.length > 0
          const resv = todayBookedByTable.get(t.number)
          const isPrimary = primary === t.number
          const isSource = sources.includes(t.number)
          return (
            <button
              key={t.id}
              onClick={() => (isPrimary ? togglePrimary(t.number) : isSource ? toggleSource(t.number) : primary == null ? togglePrimary(t.number) : toggleSource(t.number))}
              aria-pressed={isPrimary || isSource}
              className={cn(
                'rounded-xl border p-2 text-left transition-all',
                isPrimary
                  ? 'border-blue-500 bg-blue-600 text-white shadow-sm'
                  : isSource
                    ? 'border-blue-400 bg-blue-50/70 ring-1 ring-blue-400/60 dark:bg-blue-950/40'
                    : 'border-border bg-card hover:border-blue-300',
              )}
            >
              <span className="flex items-center justify-between gap-1">
                <span className={cn('text-[13px] font-bold', isPrimary ? 'text-white' : 'text-foreground')}>T{t.number}</span>
                {isPrimary && <span className="text-[9px] font-bold uppercase tracking-wide">Primary</span>}
                {isSource && <span className="text-[9px] font-bold uppercase tracking-wide text-blue-600 dark:text-blue-400">Group</span>}
              </span>
              <span className={cn('mt-0.5 block truncate text-[10px]', isPrimary ? 'text-blue-100' : 'text-muted-foreground')}>
                {isOccupied && occ
                  ? `Pax ${occ.reduce((m, o) => Math.max(m, o.guestCount), 0)} · ${occ.length > 1 ? `${occ.length} bills` : 'occupied'}`
                  : resv
                    ? `Reserved · ${resv.guestName}`
                    : `${t.seats} seats`}
              </span>
            </button>
          )
        })}
      </div>

      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" className="h-9" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          size="sm"
          className="h-9 gap-1.5 bg-blue-600 font-semibold text-white hover:bg-blue-700"
          disabled={busy || primary == null || sources.length === 0}
          onClick={() => primary != null && onMerge(primary, sources)}
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />}
          {primary != null && sources.length > 0
            ? `Group T${sources.join(', T')} → T${primary}`
            : 'Group tables'}
        </Button>
      </div>
    </>
  )
}

// ─── Company search combobox (name or PAN/VAT) with quick-create ──

/**
 * The Customer Info tab's company picker — a searchable combobox that
 * matches on company name OR PAN/VAT number. When the query matches
 * nothing, the footer row opens the create-profile popup with the query
 * prefilled (digits → PAN field, otherwise the name); the "+" button next
 * to it opens the same popup empty.
 */
// ─── CRM profile link (Customer Info tab) ─────────────────────────

// ─── Marquee chip text (user request) ─────────────────────────────
// A long customer name (with VAT/PAN + phone chips beside it) slides
// left-to-right inside its chip so the whole text is readable without
// wrapping the summary row. Static while it fits; animates only when
// the text actually overflows its box (ResizeObserver keeps the shift
// distance in sync with the real overflow).
function MarqueeText({ text, className }: { text: string; className?: string }) {
  const outerRef = React.useRef<HTMLSpanElement>(null)
  const [shift, setShift] = React.useState(0)
  React.useEffect(() => {
    const el = outerRef.current
    if (!el) return
    const measure = () => {
      const inner = el.firstElementChild
      if (!inner) return
      const overflow = inner.scrollWidth - el.clientWidth
      setShift(overflow > 2 ? overflow + 6 : 0)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [text])
  return (
    <span ref={outerRef} className={cn('relative block min-w-0 max-w-full overflow-hidden', className)}>
      <span
        className={cn('block whitespace-nowrap', shift > 0 && 'pos-marquee')}
        style={shift > 0 ? ({ '--marquee-shift': `${-shift}px` } as React.CSSProperties) : undefined}
      >
        {text}
      </span>
    </span>
  )
}

// ─── Running-ticket card — Room Service / Take-away (user request) ──
// The Table tab and the double-click switcher's RUNNING row list ONLY the
// occupied tickets of the ACTIVE order type. Card layout:
//   · room service  → Room no. + customer name, below: no. of items,
//                     total amount, running time + the assigned waiter
//                     (user request: after the punch the Table tab shows
//                     who serves the ticket)
//   · take-away     → TA count no. + customer name, below: items, total,
//                     running time + delivery person — the rider name
//                     SLIDES (marquee) when the card is too narrow to
//                     show it in full.
// Clicking the card loads that ticket into the terminal.
function RunningTicketCard({
  order,
  index,
  roomNumber,
  onPick,
  className,
}: {
  order: PosOrder
  /** 1-based running count — the take-away "TA n" label */
  index: number
  /** room-service: the in-house guest's room number */
  roomNumber?: string
  onPick: () => void
  className?: string
}) {
  const rs = order.orderType === 'room_service'
  const Icon = rs ? BedDouble : ShoppingBag
  const qty = (order.items ?? [])
    .filter((i) => i.status !== 'voided')
    .reduce((s, i) => s + i.quantity, 0)
  const who = order.guestName?.trim() || (rs ? 'In-house guest' : 'Walk-in')
  const minutes = elapsedMinutes(order.createdAt)
  return (
    <button
      type="button"
      onClick={onPick}
      title={`${rs ? `Room ${roomNumber ?? '—'}` : `Take-away ${index}`} · ${who} · ${qty} item${qty === 1 ? '' : 's'} · ${fmt(order.totalAmount)} · running ${minutes}m${rs && order.serverName ? ` · waiter ${order.serverName}` : ''}${!rs && order.deliveryPersonName ? ` · rider ${order.deliveryPersonName}` : ''}`}
      className={cn(
        'flex w-[158px] shrink-0 flex-col gap-1 rounded-xl border p-2 text-left transition-all hover:shadow-md',
        rs
          ? 'border-violet-200 bg-violet-50/60 hover:border-violet-400 dark:border-violet-900 dark:bg-violet-950/30'
          : 'border-amber-200 bg-amber-50/60 hover:border-amber-400 dark:border-amber-900 dark:bg-amber-950/30',
        className,
      )}
    >
      {/* identifier — Room no. (room service) / TA count (take-away) */}
      <span className="flex items-center gap-1.5">
        <span
          className={cn(
            'flex size-6 shrink-0 items-center justify-center rounded-md bg-gradient-to-br text-white',
            rs ? 'from-violet-500 to-purple-500' : 'from-amber-500 to-orange-500',
          )}
        >
          <Icon className="size-3.5" />
        </span>
        <span className={cn('truncate text-[12px] font-bold', rs ? 'text-violet-700 dark:text-violet-300' : 'text-amber-700 dark:text-amber-300')}>
          {rs ? (roomNumber ? `Room ${roomNumber}` : 'Room —') : `TA ${index}`}
        </span>
      </span>
      {/* customer name */}
      <span className="truncate text-[11px] font-semibold text-foreground" title={who}>
        {who}
      </span>
      {/* below — items · total · running time. WRAPS (user request): the
          half-width grid cards are too narrow for one line, and truncating
          cut the amount/time ("Rs 4,8…") — the text now flows to a second
          line so every figure stays readable. */}
      <span className="flex items-start gap-1 text-[10px] font-medium tabular-nums text-muted-foreground">
        <Timer className="mt-px size-3 shrink-0" />
        <span className="min-w-0 break-words">
          {qty} item{qty === 1 ? '' : 's'} · {fmt(order.totalAmount)} · {minutes}m
        </span>
      </span>
      {/* room service only — the assigned waiter (user request: after the
          order is punched the Table tab shows who serves the ticket; the
          waiter picker itself left the Table tab — the pre-order popup
          captures it). The name slides on narrow cards, same as the
          take-away rider. */}
      {rs && (
        <span className="flex items-center gap-1 border-t border-border pt-1">
          <ConciergeBell className="size-3 shrink-0 text-violet-600 dark:text-violet-400" />
          <MarqueeText
            text={order.serverName?.trim() || 'No waiter assigned'}
            className="min-w-0 flex-1 text-[10px] font-semibold text-foreground/80"
          />
        </span>
      )}
      {/* take-away only — the delivery person; the name slides when the
          card is too narrow (MarqueeText measures the real overflow) */}
      {!rs && (
        <span className="flex items-center gap-1 border-t border-border pt-1">
          <Bike className="size-3 shrink-0 text-amber-600 dark:text-amber-400" />
          <MarqueeText
            text={order.deliveryPersonName?.trim() || 'No rider assigned'}
            className="min-w-0 flex-1 text-[10px] font-semibold text-foreground/80"
          />
        </span>
      )}
    </button>
  )
}

// ─── Customer Name — inline CRM Profile autocomplete (user request) ──
// Typing 3+ CHARACTERS of text (or 6+ DIGITS — a phone/VAT lookup) surfaces
// the matching Guest/Company Profiles from the CRM database in a plain list
// under the input: no dropdown arrow, no "+" inside the input box. Picking a
// profile auto-fills the ticket's contact fields; when nothing matches, a
// create row opens the SAME shared profile popup form the CRM uses.
function CrmNameAutocomplete({
  inputId,
  value,
  onChange,
  onPick,
  invalid,
  ariaDescribedBy,
}: {
  inputId: string
  value: string
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void
  onPick: (g: GuestProfileInput) => void
  /** ⑩ Form Validation — inline error wiring on the inner input */
  invalid?: boolean
  ariaDescribedBy?: string
}) {
  const [focused, setFocused] = React.useState(false)
  const [debounced, setDebounced] = React.useState('')
  const [createOpen, setCreateOpen] = React.useState(false)
  // the picked/escaped value — the panel stays hidden until the text moves on
  const [hiddenFor, setHiddenFor] = React.useState<string | null>(null)

  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(value), 350)
    return () => clearTimeout(t)
  }, [value])

  const q = debounced.trim()
  const allDigits = /^\d+$/.test(q)
  // CRM lookup threshold (user request): three characters of text, or a
  // six-plus-digit number input
  const enough = allDigits ? q.length >= 6 : q.length >= 3

  const { data, isFetching } = useQuery({
    queryKey: ['crm-guests', 'inline', debounced],
    queryFn: () => apiFetch<{ guests: GuestProfileInput[] }>(`/api/guests?search=${encodeURIComponent(debounced)}`),
    enabled: enough,
  })
  const guests = data?.guests ?? []
  const show = focused && enough && hiddenFor !== value

  return (
    <div className="relative">
      <UserRound className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        id={inputId}
        placeholder="Anna Jones"
        autoComplete="off"
        aria-autocomplete="list"
        className="h-9 rounded-lg bg-muted/40 pl-8 text-[13px]"
        value={value}
        onChange={onChange}
        onFocus={() => { setFocused(true); setHiddenFor(null) }}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => { if (e.key === 'Escape') setHiddenFor(value) }}
        aria-invalid={invalid || undefined}
        aria-describedby={ariaDescribedBy}
      />
      {show && (
        <div
          role="listbox"
          aria-label="CRM Guest/Company Profile matches"
          className="absolute left-0 right-0 top-full z-30 mt-1 overflow-hidden rounded-lg border border-border bg-card shadow-lg"
        >
          {isFetching ? (
            <p className="flex items-center justify-center gap-1.5 px-3 py-3 text-[11px] text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> Searching CRM profiles…
            </p>
          ) : guests.length === 0 ? (
            <div className="px-2.5 py-2">
              <p className="text-[11px] text-muted-foreground">No profile matches “{q}”.</p>
              <Button
                size="sm"
                variant="outline"
                className="mt-1.5 h-7 w-full gap-1 rounded-lg text-[11px] font-semibold"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setCreateOpen(true)}
              >
                <Plus className="size-3" /> Create “{q}”
              </Button>
            </div>
          ) : (
            <ul className="max-h-56 overflow-y-auto overscroll-y-auto p-1">
              {guests.slice(0, 8).map((g) => {
                const fullName = `${g.firstName ?? ''} ${g.lastName ?? ''}`.trim()
                return (
                  <li key={g.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={false}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        onPick(g)
                        setHiddenFor(fullName)
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-muted/60"
                    >
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-bold">
                        {(g.firstName ?? '?')[0]}{(g.lastName ?? '?')[0]}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] font-semibold text-foreground">
                          {g.title ? <span className="text-muted-foreground">{g.title} </span> : null}
                          {fullName}
                        </span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {[g.category, g.companyName, g.phone, g.vatPanNumber].filter(Boolean).slice(0, 3).join(' · ') || 'No contact'}
                        </span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
      {/* nothing matched → create through the SAME shared profile form */}
      <GuestProfileFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        presetName={q || undefined}
        onSaved={(p) => {
          onPick(p)
          setHiddenFor(`${p.firstName ?? ''} ${p.lastName ?? ''}`.trim())
        }}
      />
    </div>
  )
}

// ─── Delivery person — CRM-linked picker (user request) ────────────
// Creating a delivery person uses the SAME shared Guest/Company Profile
// form, linked to the CRM Profile database: find a profile by typing three
// or more characters; when nothing is found, the create row opens the
// shared form. Saving a profile hands it back so the terminal can raise the
// rider on the property roster and assign them to the ticket.
function DeliveryPersonLinkDialog({
  open,
  onOpenChange,
  deliveryPersons,
  busy,
  onPickProfile,
  onPickRoster,
  profile,
  onViewProfile,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  deliveryPersons: PosDeliveryPerson[]
  busy: boolean
  /** a CRM profile (picked or just created) → raise the rider from it */
  onPickProfile: (p: GuestProfileInput) => void
  /** an existing rider on the property roster */
  onPickRoster: (d: PosDeliveryPerson) => void
  /** CRM profile linked/raised for the rider (user request) — when set the
   *  dialog flips from the search form to the profile view */
  profile: WaiterCrmProfile | null
  /** "View in CRM" — jumps to CRM ▸ Guest/Company Profiles */
  onViewProfile: () => void
}) {
  const [q, setQ] = React.useState('')
  const [debounced, setDebounced] = React.useState('')
  const [createOpen, setCreateOpen] = React.useState(false)

  // reset the search when the dialog opens/closes — React's "adjust state
  // during rendering" pattern (no effect needed)
  const [wasOpen, setWasOpen] = React.useState(open)
  if (wasOpen !== open) {
    setWasOpen(open)
    if (open) { setQ(''); setDebounced('') }
    setCreateOpen(false)
  }

  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 300)
    return () => clearTimeout(t)
  }, [q])

  const query = q.trim()
  const queryLower = query.toLowerCase()
  // find-through-typed-three-characters threshold (user request)
  const enough = query.length >= 3

  const { data, isFetching } = useQuery({
    queryKey: ['crm-guests', 'delivery', debounced],
    queryFn: () => apiFetch<{ guests: GuestProfileInput[] }>(`/api/guests?search=${encodeURIComponent(debounced)}`),
    enabled: open && enough,
  })
  const profiles = data?.guests ?? []
  const rosterMatches = query
    ? deliveryPersons.filter(
        (d) => d.name.toLowerCase().includes(queryLower) || (d.phone ?? '').includes(query),
      )
    : deliveryPersons

  // ── profile view (user request) — the rider was linked and their CRM
  // profile raised/carried; show it HERE before the dialog closes so the
  // cashier sees exactly what landed in CRM (category “Delivery Person”).
  if (profile) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Bike className="size-4 text-amber-600" /> Delivery person — CRM profile ready
            </DialogTitle>
            <DialogDescription className="text-xs">
              <span className="font-semibold text-foreground">{profile.name}</span> is on the
              delivery roster and carries a CRM profile — raised automatically from this flow and
              searchable by name / phone / email in CRM ▸ Guest/Company Profiles.
            </DialogDescription>
          </DialogHeader>

          <CrmProfileCard
            profile={profile}
            badge="On delivery roster"
            onViewProfile={() => { onOpenChange(false); onViewProfile() }}
            onClose={() => onOpenChange(false)}
          />
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Bike className="size-4 text-amber-600" /> Delivery person
            </DialogTitle>
            <DialogDescription className="text-xs">
              Linked to the CRM Guest/Company Profile database — type three or more characters to find a
              profile; if nothing is found, create one through the same shared form. The rider joins the
              property roster and is assigned to this ticket straight away.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search profile by name, company, phone…"
                className="h-9 rounded-lg bg-muted/40 pl-8 text-[13px]"
                autoFocus
              />
            </div>

            <div className="max-h-72 space-y-3 overflow-y-auto overscroll-y-auto">
              {/* property roster */}
              <div>
                <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Delivery roster ({rosterMatches.length})
                </p>
                {rosterMatches.length === 0 ? (
                  <p className="px-0.5 text-[11px] text-muted-foreground">
                    {query ? 'No rider on the roster matches.' : 'No riders yet — pick or create a profile below.'}
                  </p>
                ) : (
                  <div className="space-y-1">
                    {rosterMatches.slice(0, 6).map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        disabled={busy}
                        onClick={() => { onPickRoster(d); onOpenChange(false) }}
                        className="flex w-full items-center gap-2 rounded-lg border border-border px-2 py-1.5 text-left transition-colors hover:border-amber-300 hover:bg-amber-50/50 disabled:opacity-50 dark:hover:border-amber-800 dark:hover:bg-amber-950/20"
                      >
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                          <Bike className="size-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12px] font-semibold text-foreground">{d.name}</span>
                          <span className="block truncate text-[10px] text-muted-foreground">
                            {d.phone || 'On the delivery roster'}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* CRM profiles — the 3+ character search */}
              <div>
                <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  CRM profiles
                </p>
                {!enough ? (
                  <p className="px-0.5 text-[11px] text-muted-foreground">Type three or more characters to search the profile database.</p>
                ) : isFetching ? (
                  <p className="flex items-center gap-1.5 px-0.5 py-1.5 text-[11px] text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" /> Searching CRM profiles…
                  </p>
                ) : profiles.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border p-2.5">
                    <p className="text-[11px] text-muted-foreground">No profile found for “{query}”.</p>
                    <Button
                      size="sm"
                      className="mt-1.5 h-7 w-full gap-1 rounded-lg bg-amber-600 text-[11px] font-semibold text-white hover:bg-amber-700"
                      onClick={() => setCreateOpen(true)}
                    >
                      <Plus className="size-3" /> Create “{query}” profile
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-1">
                    {profiles.slice(0, 8).map((p) => {
                      const fullName = `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim()
                      return (
                        <button
                          key={p.id}
                          type="button"
                          disabled={busy}
                          onClick={() => onPickProfile(p)}
                          className="flex w-full items-center gap-2 rounded-lg border border-border px-2 py-1.5 text-left transition-colors hover:border-amber-300 hover:bg-amber-50/50 disabled:opacity-50 dark:hover:border-amber-800 dark:hover:bg-amber-950/20"
                        >
                          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-bold">
                            {(p.firstName ?? '?')[0]}{(p.lastName ?? '?')[0]}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12px] font-semibold text-foreground">
                              {p.title ? <span className="text-muted-foreground">{p.title} </span> : null}
                              {fullName}
                            </span>
                            <span className="block truncate text-[10px] text-muted-foreground">
                              {[p.category, p.companyName, p.phone].filter(Boolean).slice(0, 3).join(' · ') || 'No contact'}
                            </span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* the SAME shared Guest/Company Profile form the CRM uses (user
          request) — creating a rider starts from a linked profile; the
          category presets to “Delivery Person” (user request) */}
      <GuestProfileFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        presetName={query || undefined}
        presetCategory="Delivery Person"
        onSaved={(p) => onPickProfile(p)}
      />
    </>
  )
}

/**
 * "Link profile" + "+" buttons beside Customer Name (user request): pick a
 * Guest/Company Profile from the CRM to auto-fill the contact fields, or
 * create a new one through the shared popup form — the SAME form the CRM,
 * front desk and the banquet organizer use.
 */
function ProfileLinkButtons({
  onPick,
}: {
  onPick: (g: GuestProfileInput) => void
}) {
  const [open, setOpen] = React.useState(false)
  const [q, setQ] = React.useState('')
  const [createOpen, setCreateOpen] = React.useState(false)
  const [debounced, setDebounced] = React.useState('')
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 300)
    return () => clearTimeout(t)
  }, [q])

  const { data, isFetching } = useQuery({
    queryKey: ['crm-guests', debounced],
    queryFn: () => apiFetch<{ guests: GuestProfileInput[] }>(`/api/guests?search=${encodeURIComponent(debounced)}`),
    enabled: open && debounced.trim().length > 0,
  })
  const guests = data?.guests ?? []

  return (
    <div className="flex items-center gap-1">
      <Popover open={open} onOpenChange={(v) => { setOpen(v); if (!v) setQ('') }}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title="Pick a Guest/Company Profile to auto-fill"
            aria-haspopup="listbox"
            aria-expanded={open}
          >
            <Link2 className="size-3" /> Link profile
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[300px] p-0">
          <Command shouldFilter={false}>
            <CommandInput
              placeholder="Search Guest/Company Profile…"
              value={q}
              onValueChange={setQ}
            />
            <CommandList>
              {isFetching ? (
                <div className="flex items-center justify-center gap-1.5 py-6 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" /> Searching…
                </div>
              ) : debounced.trim().length === 0 ? (
                <p className="px-3 py-4 text-center text-xs text-muted-foreground">Type a name, company, phone or VAT/PAN</p>
              ) : guests.length === 0 ? (
                <div className="px-2 py-1.5">
                  <p className="text-xs text-muted-foreground">No profile matches.</p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-1.5 h-7 w-full gap-1 rounded-lg text-[11px] font-semibold"
                    onClick={() => { setCreateOpen(true); setOpen(false) }}
                  >
                    <Plus className="size-3" /> Create “{debounced.trim()}”
                  </Button>
                </div>
              ) : (
                <CommandGroup heading="Guest/Company Profiles">
                  {guests.slice(0, 8).map((g) => (
                    <CommandItem
                      key={g.id}
                      value={g.id ?? g.firstName}
                      onSelect={() => { onPick(g); setOpen(false); setQ('') }}
                      className="gap-2"
                    >
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-bold">
                        {(g.firstName ?? '?')[0]}{(g.lastName ?? '?')[0]}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold">
                          {g.title ? <span className="text-muted-foreground">{g.title} </span> : null}
                          {g.firstName} {g.lastName}
                        </span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {[g.category, g.companyName, g.phone, g.email].filter(Boolean).slice(0, 3).join(' · ') || 'No contact'}
                        </span>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      <button
        type="button"
        className="inline-flex size-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        title="Create a new Guest/Company Profile"
        aria-label="Create a new Guest/Company Profile"
        onClick={() => setCreateOpen(true)}
      >
        <Plus className="size-3.5" />
      </button>

      <GuestProfileFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        presetName={debounced.trim() || undefined}
        onSaved={(p) => onPick(p)}
      />
    </div>
  )
}

function CompanySearchCombo({
  companies,
  selectedId,
  onPick,
  onClear,
  onOpenCreate,
}: {
  companies: PosCompany[]
  selectedId: string
  onPick: (c: PosCompany) => void
  onClear: () => void
  onOpenCreate: (prefill: { name?: string; panVatNo?: string }) => void
}) {
  const [open, setOpen] = React.useState(false)
  const [q, setQ] = React.useState('')

  const selected = companies.find((c) => c.id === selectedId)
  const query = q.trim()
  const queryLower = query.toLowerCase()
  // match by company name OR PAN/VAT number (digits contains)
  const matches = query
    ? companies.filter(
        (c) =>
          c.name.toLowerCase().includes(queryLower) ||
          (c.panVatNo ?? '').includes(query),
      )
    : companies
  const exactExists =
    query.length > 0 && companies.some((c) => c.name.toLowerCase() === queryLower)

  return (
    <>
      <Popover open={open} onOpenChange={(v) => { setOpen(v); if (!v) setQ('') }}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-haspopup="listbox"
            aria-expanded={open}
            className="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-lg bg-muted/40 px-2.5 text-[13px] font-medium text-foreground transition-colors hover:bg-muted/70"
          >
            <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className={cn('truncate', !selected && 'text-muted-foreground')}>
              {selected ? selected.name : 'Search company / PAN no.'}
            </span>
            {selected ? (
              <span
                role="button"
                tabIndex={0}
                aria-label="Clear company"
                className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                onClick={(e) => { e.stopPropagation(); onClear() }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); onClear() } }}
              >
                <X className="size-3" />
              </span>
            ) : null}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 p-0" onOpenAutoFocus={(e) => e.preventDefault()}>
          <Command shouldFilter={false}>
            <CommandInput
              placeholder="Company name or PAN/VAT no."
              value={q}
              onValueChange={setQ}
            />
            <CommandList>
              {!query && matches.length === 0 && (
                <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                  No companies yet — create a profile below.
                </p>
              )}
              {query && matches.length === 0 && (
                <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                  No company matches “{query}”.
                </p>
              )}
              {matches.length > 0 && (
                <CommandGroup>
                  {matches.map((c) => (
                    <CommandItem
                      key={c.id}
                      value={c.id}
                      onSelect={() => {
                        onPick(c)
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
                      {selectedId === c.id && <span className="size-2 shrink-0 rounded-full bg-blue-600" aria-hidden />}
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {/* create-profile row — prefills from the query when it is
                  not an exact existing name */}
              <div className="border-t border-border">
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-2.5 py-2.5 text-left text-[12px] font-semibold text-blue-700 transition-colors hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
                  onClick={() => {
                    onOpenCreate(
                      query && !exactExists
                        ? (/^\d+$/.test(query) ? { panVatNo: query } : { name: query })
                        : {},
                    )
                  }}
                >
                  <Plus className="size-3.5 shrink-0" />
                  {query && !exactExists
                    ? `Create “${query}” profile`
                    : 'New company profile…'}
                </button>
              </div>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {/* direct create-profile "+" button */}
      <Button
        variant="outline"
        size="icon"
        className="size-9 shrink-0 rounded-lg"
        aria-label="Create company profile"
        title="Create company profile"
        onClick={() => onOpenCreate({})}
      >
        <Plus className="size-4" />
      </Button>
    </>
  )
}

