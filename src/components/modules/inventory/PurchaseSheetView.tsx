'use client'

/*
 * Purchase Sheet — direct vendor purchase bills (no PO needed).
 *
 *  • List of previous purchase bill entries as a PURCHASE REGISTER
 *    table: Store · Purchase Date (BS on top, AD below) · Supplier
 *    Name · Bill No (vendor invoice) · Purchase Code (system number)
 *    · Sub Total · Discount · Non-Vatable · Vatable · VAT Amount ·
 *    Grand Total · # (per-row three-dots action menu — View / Edit /
 *    Print / View Attachment / Delete). The toolkit above the table
 *    (search, vendor/payment filters, date range, CSV export) is
 *    retained. Rows do NOT open on click — everything goes through
 *    the action menu.
 *  • "Add New Purchase" — a full-form page (module tabs hide while
 *    open), POS-terminal style. TWO arrangements are selectable
 *    (Inventory Settings → Purchase Form Layout — strictly admin
 *    only):
 *      – 'sidebar' (default, the wireframe layout): the logo box +
 *        "Inventory" title + the pill-shaped "← Back to purchase
 *        sheet" button live in the TOP GLOBAL HEADER (not in the
 *        page body), a narrow (~250px) sticky LEFT column (fiscal
 *        year · store · purchase date AD & BS · billing date AD &
 *        BS — defaults to the purchase date · vendor → invoice →
 *        payment mode · contract (MOU), stacked vertically — the
 *        contract field sits in its previous position below the
 *        vendor, with its own add / edit / hold / suspend menu);
 *      – 'classic': the previous stacked rows — Vendor Details card (6-box
 *        first row + 4-box second row), then Purchase Items, Billing
 *        Summary + save actions (left) / Attachment + Note (right).
 *      Both layouts share the same content column:
 *      – "Purchase Items Description" — a paper-bill ENTRY ROW (per
 *        the improvement sketch): Product (searchable + yellow
 *        quick-create, inline after the label) · Scheme Yes/No ·
 *        Quantity · Units · Rate (the "i" previous-unit-costs popup
 *        sits inline after the label, always visible) · Total Amount
 *        (auto) · Discount (Rs or %) · VAT 13% · Department / Branch
 *        · Add / Clear. The row always fits row-wise — a controlled
 *        12-column grid, never flex-wrap: on MOBILE the fields stack in
 *        controlled rows — Product / Scheme-Qty-Units / Rate-Total
 *        Amount / Discount-VAT-Department / Add-Clear; at lg two
 *        balanced rows (Product·Scheme·Qty·Units, then Rate·Total·
 *        Discount·VAT·Department) with Add/Clear a full-width footer;
 *        from xl Add/Clear joins the numeric row; from 1800px up every
 *        field sits in ONE paper-bill line. Scheme = Yes locks every
 *        field except Quantity + Department (a free-quantity deal that
 *        adds surplus stock — rate, discount & VAT reset to 0). Added
 *        lines appear in the read-only table below with the per-line
 *        breakdown — Sn · Product · Qty · Scheme · Rate · Amount ·
 *        Discount · Non-Vatable · Vatable · VAT Amount · Total —
 *        each row edited/removed through its # three-dots menu.
 *        Below the table ONE footer row: Overall Discount (Rs / %)
 *        on the left + the Total Amount box on the right.
 *      – Bottom area: Billing Summary + amount in words on the
 *        LEFT, with the save actions (TWO rows: Hold / Save, then View
 *        Hold / Save + New — shortcut keys) directly below it · the
 *        Attachment drop zone with the Note box below it on the RIGHT.
 *  • Bill numbers follow the Inventory Settings rules (default
 *    "PU-{fiscal year}-{seq}" e.g. PU-83/84-01) continuing within the
 *    fiscal year; print layout defaults also come from there.
 *  • After every successful save a print popup appears (or the print
 *    dialog directly when auto-print is on) with Normal Print (80mm)
 *    and Detailed Print (A4/A5).
 */

import { toast } from 'sonner'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { formatNPR, cn } from '@/lib/utils'
import { adToBS, bsToAD, getBsMonthDays } from '@/lib/nepali-calendar'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import {
  Popover, PopoverContent, PopoverTrigger,
} from '@/components/ui/popover'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  Search, Plus, X, MoreHorizontal, Eye, Printer, Trash2, ArrowLeft, ReceiptText,
  ShoppingCart, CalendarDays, Wallet, FileWarning, MinusCircle, PackagePlus, CheckCircle2,
  PauseCircle, FolderOpen, Paperclip, FileSignature, Save, FilePlus2, Pencil, Upload, Ban, PlayCircle,
  Info,
} from 'lucide-react'
import { EmptyState, ErrorState, LoadingState, NoResultsState, FieldError } from '@/components/shared/states'
import {
  SortProvider, SortHeader, useTableSort, sortRows,
  usePagination, PaginationBar, ExportButton, FilterChip, ClearFiltersButton, useDebounced,
} from './inventory-table'
import { SearchableSelect } from '@/components/shared/searchable-select'
import { AdDateField, BsDateField } from '@/components/shared/miti-date-picker'
import { ContractFormDialog, ContractStatusDialog, type ContractStatusAction } from './contract-dialogs'
import { printHtml } from '@/lib/print'
import {
  buildPurchaseBillNormalHtml, buildPurchaseBillDetailedHtml, buildPurchaseBillViewHtml, amountInWords,
  type PurchaseBillPrintData,
} from './purchase-print'
import { usePropertyStore } from '@/lib/store'
import { useSidebar } from '@/components/ui/sidebar'
import { useInventoryUiStore } from './inventory-ui'
import { mergeInventorySettings } from '@/lib/inventory-settings'

// ── Types ────────────────────────────────────────────────────
interface PurchaseBillLine {
  id: string
  inventoryItemId: string | null
  itemName: string
  quantity: number
  unit: string | null
  unitCost: number
  amount: number
  vatEnabled?: boolean
  discountType?: 'amount' | 'percent'
  discountValue?: number
  scheme?: boolean
}

interface VendorSnapshot {
  name: string
  phone?: string | null
  email?: string | null
  address?: string | null
  vatPan?: string | null
}

interface PurchaseBill {
  id: string
  billNumber: string
  invoiceNumber: string | null
  vendorId: string
  vendorName: string
  billDate: string
  purchaseDate?: string
  purchaseMitiBS?: string | null
  fiscalYear?: string | null
  mitiBS?: string | null
  subtotal: number
  discountAmount: number
  discountType?: 'amount' | 'percent'
  discountValue?: number
  nonTaxableAmount?: number
  taxableAmount?: number
  taxAmount: number
  totalAmount: number
  paymentStatus: string
  paymentMethod: string | null
  receivedBy: string | null
  store?: string | null
  department?: string | null
  notes: string | null
  status: string
  withContract?: boolean
  contractId?: string | null
  attachment?: { name: string; type: string | null; size: number | null } | null
  createdAt: string
  lines: PurchaseBillLine[]
  vendor?: VendorSnapshot | null
}

interface InventoryItemRef {
  id: string
  name: string
  category: string
  unit: string
  currentStock: number
  unitCost: number
  location?: string | null
  active?: boolean
}

interface VendorRef {
  id: string
  name: string
  category: string
  phone: string | null
  status: string
}

interface PaymentModeRef {
  id: string
  name: string
  kind: string
  isSystem: boolean
}

interface VendorContractRef {
  id: string
  title: string
  vendorId: string
  vendorName: string
  startDate: string | null
  endDate: string | null
  status: string
  statusReason?: string | null
  statusUpdatedAt?: string | null
  notes: string | null
  lines: { id: string; inventoryItemId: string; itemName: string; unit: string | null; rate: number }[]
}

interface DepartmentRef {
  id: string
  name: string
  code: string
  active: boolean
}

interface PeriodRef {
  id: string
  period: string
  periodType: string
  status: string
  startDate: string
  endDate: string
}

const PAYMENT_STATUSES = ['paid', 'unpaid', 'partial'] as const

const PAYMENT_BADGE: Record<string, string> = {
  paid: 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300',
  unpaid: 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300',
  partial: 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300',
}

// Payment mode ordering — Credit first, then Cash, Bank, Wallet, ledgers
const PAY_KIND_RANK: Record<string, number> = { credit: 0, cash: 1, bank: 2, wallet: 3, ledger: 4 }

// ── Nepali fiscal year / Miti (BS) helpers ───────────────────
const pad2 = (v: number) => String(v).padStart(2, '0')

/** Nepali fiscal year (Shrawan 1 → Ashadh end): "2083/84" */
function fiscalYearOf(date: Date): string {
  const bs = adToBS(date)
  const startYear = bs.month >= 4 ? bs.year : bs.year - 1
  return `${startYear}/${pad2((startYear + 1) % 100)}`
}

const todayISO = () => new Date().toISOString().slice(0, 10)

/** AD (yyyy-mm-dd) → BS string "2083-09-15" */
function adToMitiString(isoDate: string): string {
  if (!isoDate) return ''
  const d = new Date(`${isoDate}T00:00:00`)
  if (Number.isNaN(d.getTime())) return ''
  const bs = adToBS(d)
  return `${bs.year}-${pad2(bs.month)}-${pad2(bs.day)}`
}

/** BS string ("2083-09-15", also accepts / or . separators) → AD yyyy-mm-dd, or null if invalid */
function mitiToAdString(miti: string): string | null {
  const parts = miti.trim().split(/[-/.]/).map((p) => Number(p))
  if (parts.length !== 3 || parts.some((p) => !Number.isFinite(p))) return null
  const [y, m, d] = parts
  if (y < 2000 || y > 2099 || m < 1 || m > 12 || d < 1 || d > getBsMonthDays(y, m)) return null
  const ad = bsToAD(y, m, d)
  return `${ad.getFullYear()}-${pad2(ad.getMonth() + 1)}-${pad2(ad.getDate())}`
}

// ── Form state ───────────────────────────────────────────────
interface FormLine {
  key: string // stable per-line key — forces a clean remount of the line's
  // selects when the form resets (Save + New / Hold), so no stale display
  inventoryItemId: string
  quantity: number
  unitCost: number
  unit: string // per-line unit override (defaults to the item's unit)
  vatEnabled: boolean
  scheme: boolean // vendor scheme / promotional deal (Yes/No)
  discountType: 'amount' | 'percent'
  discountValue: number
}

interface FormAttachment {
  name: string
  type: string
  size: number
  data: string // base64 data URL
}

interface StoreRef {
  id: string
  name: string
  code: string | null
  location: string | null
  manager: string | null
  phone: string | null
  active: boolean
  isDefault: boolean
  itemCount?: number
  billCount?: number
}

interface PurchaseFormState {
  fiscalYear: string
  purchaseDate: string
  purchaseMitiBS: string
  billDate: string
  mitiBS: string
  vendorId: string
  invoiceNumber: string
  paymentMode: string
  store: string
  department: string
  contractId: string
  overallDiscountType: 'amount' | 'percent'
  overallDiscountValue: number
  notes: string
  lines: FormLine[]
  attachment: FormAttachment | null
}

const EMPTY_LINE: Omit<FormLine, 'key'> = {
  inventoryItemId: '', quantity: 1, unitCost: 0, unit: '', vatEnabled: false, scheme: false, discountType: 'amount', discountValue: 0,
}

let LINE_SEQ = 0

const newLine = (): FormLine => ({
  key: `l${++LINE_SEQ}`, ...EMPTY_LINE,
})

/** The entry-row draft — the line being typed into the entry row.
 *  Add commits it into form.lines; Clear resets it. */
type DraftLine = Omit<FormLine, 'key'>

const freshDraft = (): DraftLine => ({ ...EMPTY_LINE })

function freshForm(keep?: Partial<PurchaseFormState>): PurchaseFormState {
  const today = todayISO()
  return {
    fiscalYear: fiscalYearOf(new Date()),
    purchaseDate: today,
    purchaseMitiBS: adToMitiString(today),
    billDate: today, // billing date — defaults to the purchase date
    mitiBS: adToMitiString(today),
    vendorId: '',
    invoiceNumber: '',
    paymentMode: '', // always blank — filled manually on every entry
    store: '',
    department: '',
    contractId: '',
    overallDiscountType: 'amount',
    overallDiscountValue: 0,
    notes: '',
    lines: [],
    attachment: null,
    ...keep,
  }
}

const EMPTY_NEW_ITEM = { name: '', category: '', unit: 'pcs', unitCost: 0 }
const EMPTY_NEW_VENDOR = { name: '', category: '', phone: '' }
const EMPTY_NEW_STORE = { name: '', code: '', location: '' }

const VAT_RATE = 0.13
const MAX_ATTACHMENT_BYTES = 1024 * 1024 // 1 MB
const HOLDS_KEY = 'neo-purchase-holds-v1'

/** Human-readable attachment size — tiny scans show bytes / one decimal
 *  instead of rounding away to "0 KB" (a 300-byte .txt is real data). */
function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 10 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

interface PurchaseHold {
  id: string
  savedAt: string
  label: string
  form: PurchaseFormState
}

/** Bill returned by GET /api/inventory/purchase-bills/[id] (edit loading). */
interface EditableBill extends PurchaseBill {
  attachment?: { name: string; type: string | null; size: number | null; data?: string } | null
}

// ── Print data assembly ─────────────────────────────────────
function toPrintData(
  bill: PurchaseBill,
  hotel: { name: string; address?: string | null; phone?: string | null },
): PurchaseBillPrintData {
  return {
    hotelName: hotel.name,
    hotelAddress: hotel.address,
    hotelPhone: hotel.phone,
    billNumber: bill.billNumber,
    invoiceNumber: bill.invoiceNumber,
    vendorName: bill.vendor?.name ?? bill.vendorName,
    vendorAddress: bill.vendor?.address ?? null,
    vendorPhone: bill.vendor?.phone ?? null,
    vendorEmail: bill.vendor?.email ?? null,
    vendorVatPan: bill.vendor?.vatPan ?? null,
    billDate: bill.billDate,
    purchaseDate: bill.purchaseDate ?? bill.billDate,
    purchaseMitiBS: bill.purchaseMitiBS ?? null,
    mitiBS: bill.mitiBS ?? null,
    fiscalYear: bill.fiscalYear ?? null,
    receivedBy: bill.receivedBy,
    store: bill.store ?? null,
    department: bill.department ?? null,
    paymentStatus: bill.paymentStatus,
    paymentMethod: bill.paymentMethod,
    notes: bill.notes,
    hasAttachment: !!bill.attachment,
    lines: bill.lines?.map((l) => ({
      itemName: l.itemName,
      quantity: l.quantity,
      unit: l.unit,
      unitCost: l.unitCost,
      amount: l.amount,
      vatEnabled: l.vatEnabled,
      discountType: l.discountType,
      discountValue: l.discountValue,
    })) ?? [],
    subtotal: bill.subtotal,
    discountAmount: bill.discountAmount,
    discountType: bill.discountType,
    discountValue: bill.discountValue,
    nonTaxableAmount: bill.nonTaxableAmount ?? 0,
    taxableAmount: bill.taxableAmount ?? 0,
    isVatBreakdown: bill.nonTaxableAmount != null || bill.taxableAmount != null,
    taxAmount: bill.taxAmount,
    totalAmount: bill.totalAmount,
  }
}

/** Open a base64 data URL in a new tab — decodes to a Blob directly (fetch
 *  on data: URLs is blocked in several browsers) with an anchor fallback
 *  when the popup is blocked. */
function openDataUrl(data: string) {
  try {
    const comma = data.indexOf(',')
    if (!data.startsWith('data:') || comma < 0) throw new Error('bad data url')
    const mime = (/data:([^;]+)/.exec(data.slice(0, comma))?.[1]) || 'application/octet-stream'
    const b64 = data.slice(comma + 1)
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    const blob = new Blob([bytes], { type: mime })
    const url = URL.createObjectURL(blob)
    const win = window.open(url, '_blank')
    if (!win) {
      const a = document.createElement('a')
      a.href = url
      a.target = '_blank'
      a.rel = 'noopener'
      document.body.appendChild(a)
      a.click()
      a.remove()
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch {
    toast.error('Could not open the file')
  }
}

/** Open a full HTML document (the detailed bill page) in a new tab. */
function openHtmlInNewTab(html: string) {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const win = window.open(url, '_blank')
  if (!win) {
    const a = document.createElement('a')
    a.href = url
    a.target = '_blank'
    a.rel = 'noopener'
    document.body.appendChild(a)
    a.click()
    a.remove()
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

// ═════════════════════════════════════════════════════════════
// "i" info button beside the Unit Cost box — opens the popup with
// the item's PREVIOUS unit costs per date, with the company/vendor
// and the bill number (user request).
// ═════════════════════════════════════════════════════════════
interface UnitCostHistoryEntry {
  date: string
  miti: string | null
  vendor: string
  billNumber: string
  unitCost: number
  quantity: number
}

function fmtAdDisplay(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${pad2(d.getDate())}-${pad2(d.getMonth() + 1)}-${d.getFullYear()}`
}

/* Uniform label row for the Vendor Details fields. The icon rows (Store
   ⊕, Vendor ⊕/✕, Contract menu) are 28px (size-7) tall; without this,
   plain-label fields start their input 13px higher and the boxes in a
   shared classic-layout row misalign. Every field gets the same fixed
   h-7 label row so all inputs start at the same y in both layouts. */
function FieldLabel({ children }: { children: ReactNode }) {
  return <div className="flex h-7 items-center">{children}</div>
}

function UnitCostInfoButton({ item, history }: {
  item: InventoryItemRef | undefined
  history: UnitCostHistoryEntry[]
}) {
  const avg = history.length > 0 ? history.reduce((s, h) => s + h.unitCost, 0) / history.length : 0
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Previous unit costs"
          title="i — previous unit costs per date, with the company"
          className="flex size-6 shrink-0 items-center justify-center rounded-full text-cyan-600 transition-colors hover:bg-cyan-50 dark:text-cyan-400 dark:hover:bg-cyan-950"
        >
          <Info className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[300px] p-0">
        <div className="border-b border-border p-2">
          <p className="text-xs font-semibold">Previous unit costs</p>
          <p className="truncate text-[10px] text-muted-foreground" title={item?.name}>
            {item?.name ?? 'No product selected yet'}
          </p>
        </div>
        {!item ? (
          <p className="px-3 py-6 text-center text-xs text-muted-foreground">
            Pick a product to see its previous unit costs
          </p>
        ) : history.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-muted-foreground">
            No previous purchases of this item yet
          </p>
        ) : (
          <div className="max-h-64 overflow-y-auto">
            <table className="w-full table-fixed text-[10px]">
              <thead className="sticky top-0 bg-background">
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="w-[96px] px-2 py-1.5 font-medium">Date</th>
                  <th className="px-2 py-1.5 font-medium">Company / Vendor</th>
                  <th className="w-[70px] px-2 py-1.5 text-right font-medium">Cost</th>
                </tr>
              </thead>
              <tbody>
                {history.slice(0, 15).map((h, i) => (
                  <tr key={`${h.billNumber}-${i}`} className="border-b border-border/80 last:border-0">
                    <td className="px-2 py-1.5">
                      <span className="block">{fmtAdDisplay(h.date)}</span>
                      {h.miti && <span className="block text-[9px] text-muted-foreground">{h.miti} BS</span>}
                    </td>
                    <td className="px-2 py-1.5">
                      <span className="block truncate" title={h.vendor}>{h.vendor}</span>
                      <span className="block truncate text-[9px] text-muted-foreground" title={`${h.billNumber} · qty ${h.quantity}`}>
                        {h.billNumber} · qty {h.quantity}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-right font-semibold">{formatNPR(h.unitCost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {history.length > 0 && (
          <div className="border-t border-border px-2 py-1.5 text-[10px] text-muted-foreground">
            Last <span className="font-medium text-foreground">{formatNPR(history[0].unitCost)}</span>
            {' · '}Average <span className="font-medium text-foreground">{formatNPR(Math.round(avg * 100) / 100)}</span>
            {' · '}{history.length} purchase{history.length !== 1 ? 's' : ''}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

// ═════════════════════════════════════════════════════════════
// Purchase Sheet View
// ═════════════════════════════════════════════════════════════
export function PurchaseSheetView() {
  const activeProperty = usePropertyStore((s) => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const setPurchaseFormOpen = useInventoryUiStore((s) => s.setPurchaseFormOpen)
  const setPurchaseFormHeader = useInventoryUiStore((s) => s.setPurchaseFormHeader)
  const purchaseFormBackSignal = useInventoryUiStore((s) => s.purchaseFormBackSignal)

  // list | form (full-form "Add New Purchase" page — module tabs hide)
  const [mode, setMode] = useState<'list' | 'form'>('list')

  // ALWAYS collapse the app sidebar while the purchase entry form is
  // open — the form needs the full viewport width for its 6-field rows
  // (same pattern as the POS terminal). The user can always expand it
  // again from the rail / ⌘B; re-entering the form re-collapses.
  const { setOpen: setSidebarOpen, isMobile } = useSidebar()
  useEffect(() => {
    if (mode === 'form' && !isMobile) setSidebarOpen(false)
  }, [mode, isMobile, setSidebarOpen])

  // Edit mode — the bill being edited (null = create)
  const [editId, setEditId] = useState<string | null>(null)
  const [editNumber, setEditNumber] = useState<string | null>(null)
  const [attachmentTouched, setAttachmentTouched] = useState(false)

  // Tell the module shell to hide its sub-tabs while the form is open
  // (the GLOBAL-header publish effect lives further down, after
  //  invSettings is defined — it needs the active layout.)
  useEffect(() => {
    setPurchaseFormOpen(mode === 'form')
    return () => setPurchaseFormOpen(false)
  }, [mode, setPurchaseFormOpen])

  // The global header's "← Back to purchase sheet" pill bumps the back
  // signal — the form owns the mode state, so it listens here and closes.
  useEffect(() => {
    if (purchaseFormBackSignal > 0) setMode('list')
  }, [purchaseFormBackSignal])

  // ── List state ──
  const [searchInput, setSearchInput] = useState('')
  const searchQuery = useDebounced(searchInput, 200)
  const [filterVendor, setFilterVendor] = useState('')
  const [filterPayment, setFilterPayment] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')

  const [printBill, setPrintBill] = useState<PurchaseBill | null>(null)
  const [printFromSave, setPrintFromSave] = useState(false)
  const [deleteBill, setDeleteBill] = useState<PurchaseBill | null>(null)

  // ── Form state ──
  const [form, setForm] = useState<PurchaseFormState>(() => freshForm())
  const [formTouched, setFormTouched] = useState(false)
  // Entry row (the improvement sketch): the draft line being typed +
  // the key of the line being re-edited (null = Add appends a new line)
  const [draft, setDraft] = useState<DraftLine>(freshDraft)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [newItemOpen, setNewItemOpen] = useState(false)
  const [newItem, setNewItem] = useState(EMPTY_NEW_ITEM)
  const [vendorOpen, setVendorOpen] = useState(false)
  const [newVendor, setNewVendor] = useState(EMPTY_NEW_VENDOR)
  // quick-create store dialog (the yellow "+" next to the Store field)
  const [storeOpen, setStoreOpen] = useState(false)
  const [newStore, setNewStore] = useState(EMPTY_NEW_STORE)
  const [holdsOpen, setHoldsOpen] = useState(false)
  const [holds, setHolds] = useState<PurchaseHold[]>([])
  const [dragOver, setDragOver] = useState(false)
  // Contract (MOU) management from the form — add / edit / hold / suspend
  const [contractFormOpen, setContractFormOpen] = useState(false)
  const [contractEditing, setContractEditing] = useState<VendorContractRef | null>(null)
  const [contractStatusAction, setContractStatusAction] = useState<{ contract: VendorContractRef; action: ContractStatusAction } | null>(null)
  const saveActionRef = useRef<'save' | 'new'>('save')
  // guards applying the configured default store to a fresh entry ONCE
  const defaultStoreApplied = useRef(false)

  // Load held drafts from localStorage
  useEffect(() => {
    try {
      setHolds(JSON.parse(localStorage.getItem(HOLDS_KEY) ?? '[]'))
    } catch { setHolds([]) }
  }, [])

  // ── Queries ──
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['purchase-bills', pid],
    queryFn: () => apiFetch<{ bills: PurchaseBill[] }>('/api/inventory/purchase-bills'),
  })

  const { data: vendorsData } = useQuery({
    queryKey: ['vendors', pid],
    queryFn: () => apiFetch<{ vendors: VendorRef[] }>('/api/vendors'),
  })

  const { data: inventoryData } = useQuery({
    queryKey: ['inventory', pid],
    queryFn: () => apiFetch<{ items: InventoryItemRef[]; categories: string[] }>('/api/inventory'),
  })

  const { data: payModesData } = useQuery({
    queryKey: ['payment-modes', pid],
    queryFn: () => apiFetch<{ modes: PaymentModeRef[] }>('/api/payment-modes'),
    enabled: mode === 'form',
  })

  const { data: contractsData } = useQuery({
    queryKey: ['vendor-contracts', pid],
    queryFn: () => apiFetch<{ contracts: VendorContractRef[] }>('/api/vendors/contracts'),
    enabled: mode === 'form',
  })

  const { data: departmentsData } = useQuery({
    queryKey: ['departments', pid],
    queryFn: () => apiFetch<{ departments: DepartmentRef[] }>('/api/departments'),
    enabled: mode === 'form',
  })

  // Managed stores (Inventory Settings) — offered alongside legacy item
  // locations in the purchase form's store field
  const { data: storesData } = useQuery({
    queryKey: ['inventory-stores', pid],
    queryFn: () => apiFetch<{ stores: StoreRef[] }>('/api/inventory/stores'),
    enabled: mode === 'form',
  })

  // App settings — print layout defaults + default store for new purchases
  const { data: settingsRaw } = useQuery({
    queryKey: ['app-settings', pid],
    queryFn: () => apiFetch<Record<string, unknown>>('/api/settings'),
    staleTime: 30_000,
    retry: false,
  })
  const invSettings = useMemo(() => mergeInventorySettings(settingsRaw), [settingsRaw])

  // Tell the GLOBAL app header what to show while the purchase form is
  // open (user request): the 'sidebar' layout swaps the breadcrumb for
  // the logo box + "Inventory" title + "← Back to purchase sheet" pill;
  // the 'classic' layout keeps the normal breadcrumb and its own small
  // in-form header, exactly as before.
  useEffect(() => {
    setPurchaseFormHeader(
      mode === 'form'
        ? {
            editing: !!editId,
            billNumber: editNumber,
            layout: invSettings.purchaseFormLayout,
          }
        : null,
    )
    return () => setPurchaseFormHeader(null)
  }, [mode, editId, editNumber, invSettings.purchaseFormLayout, setPurchaseFormHeader])

  // Pre-select the configured default store on a fresh entry (once — a
  // resumed hold, an edit, or a manually picked store is never overridden)
  useEffect(() => {
    if (mode !== 'form' || editId || defaultStoreApplied.current) return
    const ds = invSettings.purchaseDefaultStore
    if (ds && !form.store) {
      defaultStoreApplied.current = true
      setForm((f) => (f.store ? f : { ...f, store: ds }))
    }
  }, [mode, editId, invSettings, form.store])

  // Open accounting periods from the finance module — the fiscal years
  // enabled there are selectable on the bill (falls back to just the
  // running year when unavailable)
  const { data: periodsData } = useQuery({
    queryKey: ['accounting-periods-open', pid],
    queryFn: () => apiFetch<{ periods: PeriodRef[] }>('/api/periods?status=open'),
    enabled: mode === 'form',
    retry: false,
  })

  const bills = useMemo(() => data?.bills ?? [], [data])
  const vendors = useMemo(() => (vendorsData?.vendors ?? []).filter((v) => v.status === 'active'), [vendorsData])
  const inventoryItems = useMemo(() => (inventoryData?.items ?? []).filter((i) => i.active), [inventoryData])
  const itemCategories = useMemo(() => inventoryData?.categories ?? [], [inventoryData])
  const paymentModes = useMemo(
    () => [...(payModesData?.modes ?? [])].sort((a, b) =>
      (PAY_KIND_RANK[a.kind] ?? 9) - (PAY_KIND_RANK[b.kind] ?? 9) || a.name.localeCompare(b.name)),
    [payModesData],
  )
  const departments = useMemo(
    () => (departmentsData?.departments ?? []).filter((d) => d.active),
    [departmentsData],
  )
  const activeContracts = useMemo(
    () => (contractsData?.contracts ?? []).filter((c) => c.status === 'active' && c.vendorId === form.vendorId),
    [contractsData, form.vendorId],
  )
  // the contract currently selected in the field (any status — used by the
  // edit / hold / suspend / resume menu)
  const selectedContract = useMemo(
    () => (contractsData?.contracts ?? []).find((c) => c.id === form.contractId) ?? null,
    [contractsData, form.contractId],
  )
  const storeOptions = useMemo(() => {
    // managed stores first, then legacy free-text item locations not
    // already covered by a managed store
    const managed = (storesData?.stores ?? []).filter((s) => s.active).map((s) => s.name)
    const set = new Set<string>(managed)
    for (const i of inventoryItems) {
      const loc = (i.location ?? '').trim()
      if (loc) set.add(loc)
    }
    return [...set].sort()
  }, [storesData, inventoryItems])

  const itemById = useMemo(() => {
    const m = new Map<string, InventoryItemRef>()
    inventoryItems.forEach((i) => m.set(i.id, i))
    return m
  }, [inventoryItems])

  /** Fiscal-year options — the running year plus the years enabled by the
   *  finance module's open accounting periods (and the bill's own FY when
   *  editing an older entry). */
  const fyOptions = useMemo(() => {
    const set = new Set<string>([fiscalYearOf(new Date())])
    for (const p of periodsData?.periods ?? []) {
      if (p.status !== 'open') continue
      const d = new Date(p.startDate)
      if (!Number.isNaN(d.getTime())) set.add(fiscalYearOf(d))
    }
    if (form.fiscalYear) set.add(form.fiscalYear)
    return [...set].sort().reverse()
  }, [periodsData, form.fiscalYear])

  /** Contract (MOU) rate map for the selected contract */
  const contractRates = useMemo(() => {
    const m = new Map<string, number>()
    if (!form.contractId) return m
    const c = (contractsData?.contracts ?? []).find((x) => x.id === form.contractId)
    c?.lines.forEach((l) => m.set(l.inventoryItemId, l.rate))
    return m
  }, [contractsData, form.contractId])

  /** Previous unit costs per item — every earlier purchase line (date +
   *  company + rate), newest first. Powers the "i" info button beside the
   *  Unit Cost box; the bill being edited is excluded. */
  const unitCostHistory = useMemo(() => {
    const m = new Map<string, { date: string; miti: string | null; vendor: string; billNumber: string; unitCost: number; quantity: number }[]>()
    for (const b of bills) {
      if (b.id === editId) continue
      for (const l of b.lines ?? []) {
        if (!l.inventoryItemId) continue
        const arr = m.get(l.inventoryItemId) ?? []
        arr.push({
          date: b.billDate,
          miti: b.mitiBS ?? null,
          vendor: b.vendorName,
          billNumber: b.billNumber,
          unitCost: l.unitCost,
          quantity: l.quantity,
        })
        m.set(l.inventoryItemId, arr)
      }
    }
    for (const arr of m.values()) arr.sort((x, y) => y.date.localeCompare(x.date))
    return m
  }, [bills, editId])

  // ── List: filter → sort → paginate (all connected) ──
  const filterKey = `${searchQuery}|${filterVendor}|${filterPayment}|${dateFrom}|${dateTo}`
  const filteredBills = useMemo(() => {
    const q = searchQuery.toLowerCase()
    return bills.filter((b) => {
      if (filterVendor && b.vendorId !== filterVendor) return false
      if (filterPayment && b.paymentStatus !== filterPayment) return false
      if (dateFrom && new Date(b.billDate) < new Date(`${dateFrom}T00:00:00`)) return false
      if (dateTo && new Date(b.billDate) > new Date(`${dateTo}T23:59:59`)) return false
      if (!q) return true
      return (
        b.billNumber.toLowerCase().includes(q) ||
        (b.invoiceNumber ?? '').toLowerCase().includes(q) ||
        b.vendorName.toLowerCase().includes(q) ||
        (b.receivedBy ?? '').toLowerCase().includes(q) ||
        (b.mitiBS ?? '').toLowerCase().includes(q) ||
        b.lines?.some((l) => l.itemName.toLowerCase().includes(q))
      )
    })
  }, [bills, searchQuery, filterVendor, filterPayment, dateFrom, dateTo])

  const sort = useTableSort('purchaseDate', 'desc')
  const sortedBills = useMemo(
    () => sortRows(filteredBills, sort.sortKey, sort.sortDir, (b, k) => {
      switch (k) {
        case 'store': return b.store ?? ''
        case 'purchaseDate': return new Date(b.purchaseDate ?? b.billDate).getTime()
        case 'vendorName': return b.vendorName
        case 'invoiceNumber': return b.invoiceNumber ?? ''
        case 'billNumber': return b.billNumber
        case 'subtotal': return b.subtotal
        case 'discountAmount': return b.discountAmount
        case 'nonTaxableAmount': return b.nonTaxableAmount ?? 0
        case 'taxableAmount': return b.taxableAmount ?? 0
        case 'taxAmount': return b.taxAmount
        case 'totalAmount': return b.totalAmount
        default: return (b as unknown as Record<string, unknown>)[k]
      }
    }),
    [filteredBills, sort.sortKey, sort.sortDir],
  )
  const pg = usePagination(sortedBills.length, filterKey)

  // ── Summary cards ──
  const summary = useMemo(() => {
    const now = new Date()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
    const monthBills = bills.filter((b) => new Date(b.billDate).getTime() >= monthStart)
    return {
      total: bills.length,
      monthCount: monthBills.length,
      monthValue: monthBills.reduce((s, b) => s + b.totalAmount, 0),
      unpaidValue: bills.filter((b) => b.paymentStatus !== 'paid').reduce((s, b) => s + b.totalAmount, 0),
    }
  }, [bills])

  // ── Mutations ──
  const saveMutation = useMutation({
    mutationFn: async (body: PurchaseFormState) => {
      const filledLines = body.lines.filter((l) => l.inventoryItemId)
      const payload = {
        vendorId: body.vendorId,
        invoiceNumber: body.invoiceNumber,
        purchaseDate: body.purchaseDate,
        purchaseMitiBS: body.purchaseMitiBS,
        billDate: body.billDate,
        mitiBS: body.mitiBS,
        fiscalYear: body.fiscalYear,
        // payment status is derived from the picked payment mode — a credit
        // purchase stays unpaid until settled, everything else is paid now
        paymentStatus: paymentModes.find((m) => m.name === body.paymentMode)?.kind === 'credit'
          ? 'unpaid'
          : 'paid',
        paymentMode: body.paymentMode,
        store: body.store,
        department: body.department,
        withContract: !!body.contractId,
        contractId: body.contractId || null,
        overallDiscountType: body.overallDiscountType,
        overallDiscountValue: body.overallDiscountValue,
        notes: body.notes,
        // while editing, the attachment is only sent when the user changed it
        ...(editId && !attachmentTouched ? {} : { attachment: body.attachment }),
        lines: filledLines.map((l) => ({
          inventoryItemId: l.inventoryItemId,
          quantity: l.quantity,
          unitCost: l.unitCost,
          unit: l.unit,
          scheme: l.scheme,
          vatEnabled: l.vatEnabled,
          discountType: l.discountType,
          discountValue: l.discountValue,
        })),
      }
      return apiFetch<{ bill: PurchaseBill }>(
        editId ? `/api/inventory/purchase-bills/${editId}` : '/api/inventory/purchase-bills',
        {
          method: editId ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
    },
    onSuccess: ({ bill }) => {
      void queryClient.invalidateQueries({ queryKey: ['purchase-bills', pid] })
      void queryClient.invalidateQueries({ queryKey: ['inventory', pid] })
      void queryClient.invalidateQueries({ queryKey: ['stock-movements', pid] })
      void queryClient.invalidateQueries({ queryKey: ['vendors', pid] })
      // a "next number" override may have been consumed on the server —
      // refresh the settings so the Inventory Settings preview stays true
      void queryClient.invalidateQueries({ queryKey: ['app-settings', pid] })
      const wasEdit = !!editId
      toast.success(wasEdit
        ? `Purchase ${bill.billNumber} updated — stock recalculated`
        : `Purchase ${bill.billNumber} saved`)
      const action = saveActionRef.current
      setEditId(null)
      setEditNumber(null)
      setAttachmentTouched(false)
      setBillingEdited(false)
      setDraft(freshDraft())
      setEditingKey(null)
      if (action === 'new') {
        // stay on the form, ready for the next bill (vendor / store kept)
        setForm(freshForm({ vendorId: form.vendorId, store: form.store, department: form.department }))
      } else {
        setForm(freshForm())
        setMode('list')
      }
      setFormTouched(false)
      if (invSettings.purchaseAutoPrint) {
        // auto-print (Inventory Settings): print directly with the saved
        // defaults instead of opening the choice popup
        doPrint(bill, invSettings.purchasePrintDefault, invSettings.purchasePrintPaper)
      } else {
        // ALWAYS show the print popup after a successful save
        setPrintFromSave(true)
        setPrintBill(bill)
      }
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to save purchase'),
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => apiFetch(`/api/inventory/purchase-bills/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['purchase-bills', pid] })
      void queryClient.invalidateQueries({ queryKey: ['inventory', pid] })
      void queryClient.invalidateQueries({ queryKey: ['stock-movements', pid] })
      toast.success('Purchase bill deleted — stock reverted')
      setDeleteBill(null)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to delete purchase bill'),
  })

  const createItemMutation = useMutation({
    mutationFn: async () => apiFetch<{ item: InventoryItemRef }>('/api/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newItem.name.trim(),
        category: newItem.category.trim() || 'General',
        unit: newItem.unit,
        unitCost: Number(newItem.unitCost) || 0,
        currentStock: 0,
        reorderPoint: 0,
        minStock: 0,
        maxStock: 0,
        supplier: vendors.find((v) => v.id === form.vendorId)?.name ?? '',
        location: form.store || '',
        barcode: '',
        active: true,
      }),
    }),
    onSuccess: ({ item }) => {
      void queryClient.invalidateQueries({ queryKey: ['inventory', pid] })
      toast.success(`Item "${item.name}" created`)
      // load the fresh item straight into the ENTRY ROW (the entry
      // row + Add pattern replaces the old auto-appended blank line)
      setDraft((d) => ({
        ...d,
        inventoryItemId: item.id,
        quantity: 1,
        unitCost: item.unitCost || Number(newItem.unitCost) || 0,
        unit: item.unit || '',
      }))
      setNewItem(EMPTY_NEW_ITEM)
      setNewItemOpen(false)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to create item'),
  })

  const createVendorMutation = useMutation({
    mutationFn: async () => apiFetch<VendorRef>('/api/vendors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newVendor.name.trim(),
        category: newVendor.category.trim(),
        phone: newVendor.phone.trim(),
        status: 'active',
      }),
    }),
    onSuccess: (vendor) => {
      void queryClient.invalidateQueries({ queryKey: ['vendors', pid] })
      toast.success(`Vendor "${vendor.name}" added`)
      setForm((f) => ({ ...f, vendorId: vendor.id, contractId: '' }))
      setNewVendor(EMPTY_NEW_VENDOR)
      setVendorOpen(false)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to add vendor'),
  })

  // quick-create store (the yellow "+" beside the Store field — admin /
  // GM / manager role on the server, same as Inventory Settings)
  const createStoreMutation = useMutation({
    mutationFn: async () => apiFetch<StoreRef>('/api/inventory/stores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newStore.name.trim(),
        code: newStore.code.trim(),
        location: newStore.location.trim(),
        active: true,
      }),
    }),
    onSuccess: (store) => {
      void queryClient.invalidateQueries({ queryKey: ['inventory-stores', pid] })
      toast.success(`Store "${store.name}" created`)
      setForm((f) => ({ ...f, store: store.name }))
      setNewStore(EMPTY_NEW_STORE)
      setStoreOpen(false)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to create store'),
  })

  // ── Form: line helpers (entry row + committed lines) ──
  const removeLine = (idx: number) =>
    setForm((f) => ({ ...f, lines: f.lines.filter((_, i) => i !== idx) }))

  /** Pick an item in the ENTRY ROW — prefills unit + rate (the MOU
   *  contract rate wins over the item's default cost). */
  const onDraftItemChange = (itemId: string) => {
    const item = itemById.get(itemId)
    // Contract (MOU): the fixed rate wins over the default unit cost
    const mouRate = contractRates.get(itemId)
    setDraft((d) => ({
      ...d,
      inventoryItemId: itemId,
      unitCost: mouRate ?? item?.unitCost ?? 0,
      unit: item?.unit ?? d.unit,
    }))
  }

  /** Scheme toggle — Yes = a vendor promotional deal: the line is FREE
   *  quantity that adds surplus stock, so every price field locks at 0
   *  (rate, discount, VAT) and only Quantity + Department stay editable.
   *  A blank product is inherited from the last added line (a scheme
   *  usually applies to the item just purchased); No restores the
   *  default / MOU rate so the row is reusable. */
  const onDraftSchemeChange = (v: string) => {
    const yes = v === 'yes'
    setDraft((d) => {
      if (!yes) {
        const rate = contractRates.get(d.inventoryItemId) ?? itemById.get(d.inventoryItemId)?.unitCost ?? 0
        return { ...d, scheme: false, unitCost: rate }
      }
      const inheritFrom = !d.inventoryItemId && form.lines.length > 0
        ? form.lines[form.lines.length - 1]
        : null
      return {
        ...d,
        scheme: true,
        inventoryItemId: d.inventoryItemId || inheritFrom?.inventoryItemId || '',
        unit: d.unit || inheritFrom?.unit || '',
        unitCost: 0,
        discountValue: 0,
        vatEnabled: false,
      }
    })
  }

  /** Add (or Update) the entry row → the committed items table. */
  const addDraftLine = () => {
    if (!draft.inventoryItemId) {
      toast.error('Pick a product first — type to search')
      return
    }
    if (!(Number(draft.quantity) > 0)) {
      toast.error('Enter a quantity greater than 0')
      return
    }
    if (editingKey) {
      setForm((f) => ({ ...f, lines: f.lines.map((l) => (l.key === editingKey ? { ...l, ...draft } : l)) }))
      toast.success('Line updated')
    } else {
      setForm((f) => ({ ...f, lines: [...f.lines, { key: `l${++LINE_SEQ}`, ...draft }] }))
      setFormTouched(true)
    }
    setDraft(freshDraft())
    setEditingKey(null)
  }

  /** Clear the entry row (also cancels an in-progress edit). */
  const clearDraft = () => {
    setDraft(freshDraft())
    setEditingKey(null)
  }

  /** # menu → Edit: load a committed line back into the entry row. */
  const editLine = (idx: number) => {
    const line = form.lines[idx]
    if (!line) return
    setDraft({
      inventoryItemId: line.inventoryItemId,
      quantity: line.quantity,
      unitCost: line.unitCost,
      unit: line.unit,
      vatEnabled: line.vatEnabled,
      scheme: line.scheme,
      discountType: line.discountType,
      discountValue: line.discountValue,
    })
    setEditingKey(line.key)
    document.getElementById('purchase-entry-row')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  const onVendorChange = (vendorId: string) =>
    setForm((f) => ({ ...f, vendorId, contractId: '' })) // contracts are vendor-scoped

  /** Select a contract and re-rate existing lines from its fixed rates.
   *  Accepts the contract OBJECT too — a freshly created contract is not in
   *  the (still-refetching) query cache yet, and looking it up by id alone
   *  would race the refetch and silently skip the re-rate. */
  const applyContract = (c: VendorContractRef | null) => {
    const rates = new Map(c?.lines.map((l) => [l.inventoryItemId, l.rate]) ?? [])
    setForm((f) => ({
      ...f,
      contractId: c?.id ?? '',
      // auto re-rate existing lines from the new contract
      lines: rates.size > 0
        ? f.lines.map((l) => (rates.has(l.inventoryItemId) ? { ...l, unitCost: rates.get(l.inventoryItemId)! } : l))
        : f.lines,
    }))
  }

  const onContractChange = (contractId: string) => {
    const c = (contractsData?.contracts ?? []).find((x) => x.id === contractId)
    applyContract(c ?? null)
  }

  // ── Form: AD ↔ BS bidirectional sync (purchase & billing dates) ──
  // The billing date follows the purchase date until the user edits it
  // directly (billingEdited), then both stay independent.
  const [billingEdited, setBillingEdited] = useState(false)

  const onPurchaseDateChange = (adDate: string) =>
    setForm((f) => {
      const miti = adToMitiString(adDate)
      return {
        ...f,
        purchaseDate: adDate,
        purchaseMitiBS: miti,
        ...(billingEdited ? {} : { billDate: adDate, mitiBS: miti }),
      }
    })

  const onPurchaseMitiChange = (miti: string) => {
    const ad = mitiToAdString(miti)
    setForm((f) => ({
      ...f,
      purchaseMitiBS: miti,
      ...(ad
        ? { purchaseDate: ad, ...(billingEdited ? {} : { billDate: ad, mitiBS: adToMitiString(ad) }) }
        : {}),
    }))
  }

  const onBillDateChange = (adDate: string) => {
    setBillingEdited(true)
    setForm((f) => ({ ...f, billDate: adDate, mitiBS: adToMitiString(adDate) }))
  }

  const onMitiChange = (miti: string) => {
    setBillingEdited(true)
    const ad = mitiToAdString(miti)
    setForm((f) => ({ ...f, mitiBS: miti, ...(ad ? { billDate: ad } : {}) }))
  }

  const purchaseMitiInvalid = form.purchaseMitiBS.trim() !== '' && mitiToAdString(form.purchaseMitiBS) === null
  const mitiInvalid = form.mitiBS.trim() !== '' && mitiToAdString(form.mitiBS) === null

  // ── Form: VAT 13% billing math (mirrors the server) ──
  const lineComputeds = useMemo(() => form.lines.map((l) => {
    const gross = (Number(l.quantity) || 0) * (Number(l.unitCost) || 0)
    const discount = Math.min(gross, l.discountType === 'percent'
      ? (gross * (Number(l.discountValue) || 0)) / 100
      : Number(l.discountValue) || 0)
    return { line: l, gross, discount, net: gross - discount }
  }), [form.lines])

  const subtotal = useMemo(() => lineComputeds.reduce((s, l) => s + l.net, 0), [lineComputeds])
  const nonTaxable = useMemo(() => lineComputeds.filter((l) => !l.line.vatEnabled).reduce((s, l) => s + l.net, 0), [lineComputeds])
  const taxable = useMemo(() => lineComputeds.filter((l) => l.line.vatEnabled).reduce((s, l) => s + l.net, 0), [lineComputeds])
  const vatAmount = Math.round(taxable * VAT_RATE * 100) / 100
  const overallDiscount = Math.min(
    subtotal + vatAmount,
    form.overallDiscountType === 'percent'
      ? (subtotal * (Number(form.overallDiscountValue) || 0)) / 100
      : Number(form.overallDiscountValue) || 0,
  )
  const grandTotal = Math.max(0, nonTaxable + taxable + vatAmount - overallDiscount)

  // ── Form: validation (empty open entry lines never block saving) ──
  const filledLines = useMemo(() => form.lines.filter((l) => l.inventoryItemId), [form.lines])
  const formVendorMissing = !form.vendorId
  const formInvoiceMissing = !form.invoiceNumber.trim()
  const formModeMissing = !form.paymentMode
  const formFyMissing = !form.fiscalYear
  const formDateMissing = !form.billDate || !form.purchaseDate
  const formMitiInvalid = mitiInvalid || purchaseMitiInvalid
  const formLinesInvalid = filledLines.length === 0 || filledLines.some((l) =>
    (Number(l.quantity) || 0) <= 0 || (Number(l.unitCost) || 0) < 0)
  const formValid = !formVendorMissing && !formInvoiceMissing && !formModeMissing
    && !formFyMissing && !formDateMissing && !formMitiInvalid && !formLinesInvalid

  const startNewPurchase = () => {
    setForm(freshForm())
    setFormTouched(false)
    setEditId(null)
    setEditNumber(null)
    setAttachmentTouched(false)
    setBillingEdited(false)
    setDraft(freshDraft())
    setEditingKey(null)
    defaultStoreApplied.current = false // allow the default store to apply
    setMode('form')
  }

  /** Load an existing bill into the form for editing. */
  const loadBillForEdit = async (id: string) => {
    try {
      const { bill } = await apiFetch<{ bill: EditableBill }>(`/api/inventory/purchase-bills/${id}`)
      setForm({
        fiscalYear: bill.fiscalYear || fiscalYearOf(new Date()),
        purchaseDate: (bill.purchaseDate ?? bill.billDate).slice(0, 10),
        purchaseMitiBS: bill.purchaseMitiBS ?? bill.mitiBS ?? '',
        billDate: bill.billDate.slice(0, 10),
        mitiBS: bill.mitiBS ?? '',
        vendorId: bill.vendorId,
        invoiceNumber: bill.invoiceNumber ?? '',
        paymentMode: bill.paymentMethod ?? '',
        store: bill.store ?? '',
        department: bill.department ?? '',
        contractId: bill.contractId ?? '',
        overallDiscountType: bill.discountType === 'percent' ? 'percent' : 'amount',
        overallDiscountValue: bill.discountValue ?? 0,
        notes: bill.notes ?? '',
        lines: bill.lines.length > 0
          ? bill.lines.map((l) => ({
              key: `l${++LINE_SEQ}`,
              inventoryItemId: l.inventoryItemId ?? '',
              quantity: l.quantity,
              unitCost: l.unitCost,
              unit: l.unit ?? '',
              vatEnabled: !!l.vatEnabled,
              scheme: !!l.scheme,
              discountType: l.discountType === 'percent' ? 'percent' : 'amount',
              discountValue: l.discountValue ?? 0,
            }))
          : [],
        attachment: bill.attachment?.data
          ? {
              name: bill.attachment.name,
              type: bill.attachment.type ?? 'application/octet-stream',
              size: bill.attachment.size ?? 0,
              data: bill.attachment.data,
            }
          : null,
      })
      setEditId(id)
      setEditNumber(bill.billNumber)
      setAttachmentTouched(false)
      setFormTouched(false)
      setDraft(freshDraft())
      setEditingKey(null)
      setBillingEdited(true) // an existing bill's dates are explicit
      setMode('form')
    } catch (err) {
      toast.error((err as Error).message || 'Could not load the purchase bill for editing')
    }
  }

  const submitPurchase = useCallback((action: 'save' | 'new') => {
    if (saveMutation.isPending) return
    setFormTouched(true)
    if (!formValid) {
      toast.error('Please complete the required bill details and at least one item line (qty > 0)')
      return
    }
    saveActionRef.current = action
    saveMutation.mutate(form)
  }, [form, formValid, saveMutation])

  // ── Form: hold drafts (localStorage) ──
  const persistHolds = (next: PurchaseHold[]) => {
    setHolds(next)
    try {
      localStorage.setItem(HOLDS_KEY, JSON.stringify(next))
    } catch {
      toast.error('Could not save hold — browser storage is full')
    }
  }

  const holdPurchase = useCallback(() => {
    if (editId) {
      toast.error('Holding is for new entries — use Update to save your changes')
      return
    }
    const hasAny = form.lines.some((l) => l.inventoryItemId)
    if (!hasAny) {
      toast.error('Nothing to hold — add at least one item line')
      return
    }
    const vendorName = vendors.find((v) => v.id === form.vendorId)?.name ?? 'Draft'
    const hold: PurchaseHold = {
      id: String(Date.now()),
      savedAt: new Date().toISOString(),
      label: `${vendorName} · ${form.invoiceNumber || 'no invoice'} · ${form.lines.filter((l) => l.inventoryItemId).length} item(s)`,
      form,
    }
    persistHolds([hold, ...holds].slice(0, 10))
    setForm(freshForm())
    setFormTouched(false)
    setBillingEdited(false)
    setDraft(freshDraft())
    setEditingKey(null)
    toast.success('Purchase held — resume it any time from "View Hold"')
  }, [form, holds, vendors, editId])

  const resumeHold = (hold: PurchaseHold) => {
    // merge over a fresh form so older holds (missing newer fields) work
    setForm({ ...freshForm(), ...hold.form })
    setFormTouched(false)
    setDraft(freshDraft())
    setEditingKey(null)
    setBillingEdited(true) // resumed dates are explicit
    setMode('form')
    setHoldsOpen(false)
    toast.success('Held purchase resumed')
  }

  const deleteHold = (id: string) => persistHolds(holds.filter((h) => h.id !== id))

  // ── Form: keyboard shortcuts (Hold / View Hold / Save / Save + New) ──
  useEffect(() => {
    if (mode !== 'form') return
    const handler = (e: KeyboardEvent) => {
      if (newItemOpen || vendorOpen || holdsOpen) return
      if (e.altKey && !e.ctrlKey && !e.shiftKey) {
        if (e.key === 'h' || e.key === 'H') { e.preventDefault(); holdPurchase() }
        else if (e.key === 'v' || e.key === 'V') { e.preventDefault(); setHoldsOpen(true) }
      } else if (e.ctrlKey && !e.altKey && (e.key === 's' || e.key === 'S')) {
        e.preventDefault()
        submitPurchase(e.shiftKey ? 'new' : 'save')
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [mode, newItemOpen, vendorOpen, holdsOpen, holdPurchase, submitPurchase])

  // ── Form: attachment (≤ 1 MB, click or drag & drop) ──
  const onAttachmentSelected = (file: File | null) => {
    if (!file) return
    if (file.size > MAX_ATTACHMENT_BYTES) {
      toast.error('Attachment is too large — maximum 1 MB')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      setForm((f) => ({
        ...f,
        attachment: {
          name: file.name,
          type: file.type || 'application/octet-stream',
          size: file.size,
          data: String(reader.result),
        },
      }))
      setAttachmentTouched(true)
    }
    reader.onerror = () => toast.error('Could not read the file')
    reader.readAsDataURL(file)
  }

  const removeAttachment = () => {
    setForm((f) => ({ ...f, attachment: null }))
    setAttachmentTouched(true)
  }

  const viewBillAttachment = async (billId: string) => {
    try {
      const { bill } = await apiFetch<{ bill: { attachment: { name: string; type: string | null; data?: string } | null } }>(
        `/api/inventory/purchase-bills/${billId}`,
      )
      if (!bill.attachment?.data) {
        toast.error('This bill has no attachment file')
        return
      }
      openDataUrl(bill.attachment.data)
    } catch (err) {
      toast.error((err as Error).message || 'Could not open attachment')
    }
  }

  const doPrint = (bill: PurchaseBill, kind: 'normal' | 'detailed', paper: 'a4' | 'a5') => {
    const data = toPrintData(bill, {
      name: activeProperty?.name ?? 'Hotel',
      address: [activeProperty?.address, activeProperty?.city].filter(Boolean).join(', ') || null,
      phone: activeProperty?.phone ?? null,
    })
    // print layout toggles come from Inventory Settings
    const opts = {
      showAmountWords: invSettings.purchasePrintAmountWords,
      showSignature: invSettings.purchasePrintSignature,
      showVatBreakdown: invSettings.purchasePrintVatBreakdown,
    }
    const html = kind === 'normal'
      ? buildPurchaseBillNormalHtml(data, opts)
      : buildPurchaseBillDetailedHtml(data, paper, opts)
    const ok = printHtml(html)
    if (!ok) toast.error('Could not open the print dialog')
  }

  /** View — the FULL purchase bill summary (vendor details, items
   *  description, billing summary) opens in a NEW TAB. This is a screen
   *  view, NOT the A4 print layout — printing stays on the Print action. */
  const viewBillSummary = (bill: PurchaseBill) => {
    const data = toPrintData(bill, {
      name: activeProperty?.name ?? 'Hotel',
      address: [activeProperty?.address, activeProperty?.city].filter(Boolean).join(', ') || null,
      phone: activeProperty?.phone ?? null,
    })
    openHtmlInNewTab(buildPurchaseBillViewHtml(data))
  }

  // ── Shared option lists for the searchable dropdowns ──
  const vendorOptions = useMemo(
    () => vendors.map((v) => ({ value: v.id, label: v.name, hint: v.category || undefined })),
    [vendors],
  )
  const payModeOptions = useMemo(
    () => paymentModes.map((m) => ({
      value: m.name,
      label: m.name,
      hint: m.kind === 'ledger' && !m.isSystem ? 'ledger' : undefined,
      keywords: [m.kind],
    })),
    [paymentModes],
  )
  const storeOptionList = useMemo(
    () => storeOptions.map((s) => ({ value: s, label: s })),
    [storeOptions],
  )
  const departmentOptions = useMemo(
    () => departments.map((d) => ({ value: d.name, label: d.name, hint: d.code || undefined })),
    [departments],
  )
  const contractOptions = useMemo(
    () => activeContracts.map((c) => ({
      value: c.id,
      label: c.title,
      hint: `${c.lines.length} rates`,
    })),
    [activeContracts],
  )
  const itemOptions = useMemo(
    () => inventoryItems.map((i) => ({
      value: i.id,
      label: i.name,
      hint: `${i.category} · ${i.currentStock} ${i.unit}`,
      keywords: [i.category, i.unit ?? ''],
    })),
    [inventoryItems],
  )

  // ═════════════════════════════════════════════════════════
  // "ADD NEW PURCHASE" — the full form page (module tabs hidden)
  // ═════════════════════════════════════════════════════════
  if (mode === 'form') {
    // ═════════════════════════════════════════════════════════════
    // Shared field blocks — every vendor/bill field is defined ONCE,
    // then arranged by the active form layout (Inventory Settings →
    // Purchase Form Layout — strictly admin only):
    //   • 'sidebar' (default, the wireframe layout) — a narrow LEFT
    //     "Vendor Details" column with the fields stacked vertically;
    //     Purchase Items / Items Description / Attachment + Note /
    //     Billing Summary / save actions fill the RIGHT column;
    //   • 'classic' — the previous stacked rows (first row = fiscal
    //     year · store · purchase date AD/BS · billing date AD/BS,
    //     second row = vendor → invoice → payment mode → contract).
    // ═════════════════════════════════════════════════════════════

    /** Active layout — 'classic' = the previous stacked arrangement. */
    const classicLayout = invSettings.purchaseFormLayout === 'classic'

    // Fiscal year — the running year + the finance-enabled years
    const fyField = (
      <div className="space-y-1">
        <FieldLabel><Label>Fiscal Year *</Label></FieldLabel>
        <Select value={form.fiscalYear} onValueChange={(v) => setForm((f) => ({ ...f, fiscalYear: v }))}>
          <SelectTrigger size="sm" className="h-8 text-xs" aria-label="Fiscal year">
            <SelectValue placeholder="Select fiscal year" />
          </SelectTrigger>
          <SelectContent>
            {fyOptions.map((fy) => (
              <SelectItem key={fy} value={fy} className="text-xs">{fy}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {formTouched && formFyMissing && <FieldError>Fiscal year is required</FieldError>}
      </div>
    )

    // Store that received the items — the yellow "+ Add" circle sits
    // inline on the LABEL row, immediately AFTER the label text
    // (always visible on the left), leaving the input box below the
    // full field width
    const storeField = (
      <div className="space-y-1">
        <div className="flex items-center gap-1.5">
          <Label>Store</Label>
          {/* yellow circle "+ Add" — quick-create store */}
          <button
            type="button"
            onClick={() => setStoreOpen(true)}
            aria-label="Add new store"
            title="Add — create a new store"
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-amber-400 text-amber-950 shadow-sm transition-colors hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-amber-400/40 dark:bg-amber-500 dark:text-amber-950"
          >
            <Plus className="size-3.5" strokeWidth={2.5} />
          </button>
        </div>
        <SearchableSelect
          options={storeOptionList}
          value={form.store}
          onValueChange={(v) => setForm((f) => ({ ...f, store: v }))}
          placeholder="Type or pick a store…"
          emptyText="No stores yet — use the yellow + to create one"
          allowFreeText
          allowClear
          aria-label="Store that received the items"
        />
      </div>
    )

    // Purchase date — AD (modern calendar) & BS (Nepali calendar)
    const purchaseAdField = (
      <div className="space-y-1">
        <FieldLabel><Label>Purchase Date (AD) *</Label></FieldLabel>
        <AdDateField
          value={form.purchaseDate}
          onChange={onPurchaseDateChange}
          aria-label="Purchase date in AD"
        />
        {formTouched && formDateMissing && <FieldError>Date is required</FieldError>}
      </div>
    )
    const purchaseBsField = (
      <div className="space-y-1">
        <FieldLabel><Label>Purchase Date (BS)</Label></FieldLabel>
        <BsDateField
          miti={form.purchaseMitiBS}
          onChange={onPurchaseMitiChange}
          invalid={purchaseMitiInvalid}
          aria-label="Purchase miti in Bikram Sambat"
        />
        {purchaseMitiInvalid && <FieldError>Valid BS date</FieldError>}
      </div>
    )

    // Billing date — defaults to the purchase date until edited
    const billAdField = (
      <div className="space-y-1">
        <FieldLabel><Label>Billing Date (AD) *</Label></FieldLabel>
        <AdDateField
          value={form.billDate}
          onChange={onBillDateChange}
          aria-label="Billing date in AD"
        />
        {formTouched && formDateMissing && <FieldError>Date is required</FieldError>}
      </div>
    )
    const billBsField = (
      <div className="space-y-1">
        <FieldLabel><Label>Billing Date (BS)</Label></FieldLabel>
        <BsDateField
          miti={form.mitiBS}
          onChange={onMitiChange}
          invalid={mitiInvalid}
          aria-label="Billing miti in Bikram Sambat"
        />
        {mitiInvalid && <FieldError>Valid BS date</FieldError>}
      </div>
    )

    // Vendor — searchable. Per the annotation arrows, the yellow circle
    // "+ Add" (create vendor) AND the red circle cross (remove the
    // selected vendor) sit up on the LABEL row — the search box below
    // gets the full field width
    const vendorField = (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-1.5">
          <Label>Vendor / Suppliers *</Label>
          <div className="flex items-center gap-2">
            {/* yellow circle "+ Add" — create a new vendor */}
            <button
              type="button"
              onClick={() => setVendorOpen(true)}
              aria-label="Add new vendor"
              title="Add — create a new vendor"
              className="flex size-7 shrink-0 items-center justify-center rounded-full bg-amber-400 text-amber-950 shadow-sm transition-colors hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-amber-400/40 dark:bg-amber-500 dark:text-amber-950"
            >
              <Plus className="size-3.5" strokeWidth={2.5} />
            </button>
            {/* red circle cross — remove the selected vendor */}
            <button
              type="button"
              onClick={() => onVendorChange('')}
              disabled={!form.vendorId}
              aria-label="Remove selected vendor"
              title="Remove — clear the selected vendor"
              className="flex size-7 shrink-0 items-center justify-center rounded-full border border-red-200 bg-red-50 text-red-600 transition-colors hover:bg-red-100 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-red-400/40 disabled:cursor-not-allowed disabled:opacity-40 dark:border-red-900 dark:bg-red-950 dark:text-red-400 dark:hover:bg-red-900"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>
        <SearchableSelect
          options={vendorOptions}
          value={form.vendorId}
          onValueChange={onVendorChange}
          placeholder="Type to find a vendor…"
          emptyText="No active vendors — add one with the yellow +"
          aria-label="Select vendor"
        />
        {formTouched && formVendorMissing && <FieldError>Vendor is required</FieldError>}
      </div>
    )

    const invoiceField = (
      <div className="space-y-1">
        <FieldLabel><Label>Invoice No. / Bill No. *</Label></FieldLabel>
        <Input
          placeholder="e.g., INV-2045"
          className="h-8 text-xs"
          value={form.invoiceNumber}
          onChange={(e) => setForm((f) => ({ ...f, invoiceNumber: e.target.value }))}
        />
        {formTouched && formInvoiceMissing && <FieldError>Invoice / bill no. is required</FieldError>}
      </div>
    )

    // Payment mode — always blank, picked manually (Credit first)
    const payModeField = (
      <div className="space-y-1">
        <FieldLabel><Label>Payment Mode *</Label></FieldLabel>
        <SearchableSelect
          options={payModeOptions}
          value={form.paymentMode}
          onValueChange={(v) => setForm((f) => ({ ...f, paymentMode: v }))}
          placeholder="Select mode — Credit, Cash, Bank…"
          emptyText="No payment modes found"
          aria-label="Payment mode"
        />
        {formTouched && formModeMissing && <FieldError>Payment mode is required</FieldError>}
      </div>
    )

    // Contract (MOU) — blank field + management menu (add / edit /
    // hold / suspend — never delete) AFTER it
    const contractField = (
      <div className="space-y-1">
        {/* the FileSignature menu sits on the LABEL row (the same
            label-left / actions-right pattern as the Store ⊕ and
            Vendor ⊕/✕ rows) — beside-the-field it overflowed the
            narrow 250px sidebar card and clipped at its right edge,
            and the select gets the full field width below */}
        <div className="flex items-center justify-between gap-1.5">
          <Label>Contract (MOU)</Label>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button" variant="outline" size="icon" className="size-7 shrink-0"
                disabled={!form.vendorId}
                aria-label="Contract menu — add, edit, hold or suspend"
                title="Contract menu — add, edit, hold or suspend"
              >
                <FileSignature className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem className="gap-2 text-xs" onClick={() => { setContractEditing(null); setContractFormOpen(true) }}>
                <Plus className="size-3.5" /> Add New Contract…
              </DropdownMenuItem>
              <DropdownMenuItem
                className="gap-2 text-xs"
                disabled={!selectedContract}
                onClick={() => { if (selectedContract) { setContractEditing(selectedContract); setContractFormOpen(true) } }}
              >
                <Pencil className="size-3.5" /> Edit Selected Contract
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="gap-2 text-xs"
                disabled={!selectedContract || selectedContract.status !== 'active'}
                onClick={() => selectedContract && setContractStatusAction({ contract: selectedContract, action: 'hold' })}
              >
                <PauseCircle className="size-3.5 text-amber-500" /> Hold Selected…
              </DropdownMenuItem>
              <DropdownMenuItem
                className="gap-2 text-xs"
                disabled={!selectedContract || selectedContract.status === 'suspended' || selectedContract.status === 'held'}
                onClick={() => selectedContract && setContractStatusAction({ contract: selectedContract, action: 'suspend' })}
              >
                <Ban className="size-3.5 text-violet-500" /> Suspend Selected…
              </DropdownMenuItem>
              <DropdownMenuItem
                className="gap-2 text-xs"
                disabled={!selectedContract || (selectedContract.status !== 'held' && selectedContract.status !== 'suspended')}
                onClick={() => selectedContract && setContractStatusAction({ contract: selectedContract, action: 'resume' })}
              >
                <PlayCircle className="size-3.5 text-green-600" /> Resume Selected
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <SearchableSelect
          className="min-w-0"
          triggerClassName="min-w-0"
          options={contractOptions}
          value={form.contractId}
          onValueChange={onContractChange}
          placeholder={form.vendorId
            ? (contractOptions.length === 0 ? 'No active contracts for this vendor' : 'Blank = manual rates')
            : 'Select a vendor first'}
          emptyText="No active contracts for this vendor"
          allowClear
          disabled={!form.vendorId}
          aria-label="Contract (MOU) for fixed rates"
        />
        {selectedContract?.statusReason && (
          <p className="truncate text-[10px] italic text-muted-foreground" title={`"${selectedContract.statusReason}"`}>
            {selectedContract.status}: &ldquo;{selectedContract.statusReason}&rdquo;
          </p>
        )}
      </div>
    )

    /* ── Purchase Items Description (the improvement sketch) —
       1) an ENTRY ROW at the top: Product (searchable + yellow
          quick-create) · Scheme Yes/No · Quantity · Units · Rate (with
          the "i" previous-costs popup) · Total Amount (auto) ·
          Discount (Rs/%) · VAT 13% · Add / Clear buttons;
       2) the committed lines in a read-only table with the per-line
          breakdown: Sn · Product · Qty · Scheme · Rate · Amount ·
          Discount · Non-Vatable · Vatable · VAT Amount · Total —
          each line edited / removed through its # three-dots menu;
       3) one paper-bill footer row below the table: Department /
          Branch on the left, the Total Amount box on the right. ── */

    // Entry-row draft math (mirrors the committed-line math)
    const draftItem = itemById.get(draft.inventoryItemId)
    const draftGross = (Number(draft.quantity) || 0) * (Number(draft.unitCost) || 0)
    const draftDiscount = Math.min(draftGross, draft.discountType === 'percent'
      ? (draftGross * (Number(draft.discountValue) || 0)) / 100
      : Number(draft.discountValue) || 0)
    const draftNet = draftGross - draftDiscount
    const draftMouRate = contractRates.get(draft.inventoryItemId)
    const isDraftMouRate = draftMouRate != null && draft.unitCost === draftMouRate

    const purchaseItemsCard = (
        <Card className="p-2">
          <div className="mb-1.5 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Purchase Items Description</h3>
            <Badge variant="secondary" className="text-[11px]">{form.lines.length} item{form.lines.length !== 1 ? 's' : ''}</Badge>
          </div>

          {/* ── ENTRY ROW — fill and press Add; the line drops into the
              table below. The same row edits an existing line (loaded
              from the table's # menu). Row-wise fit at EVERY width —
              a controlled 12-column grid (never flex-wrap, which broke
              rows at arbitrary points and left orphan boxes):
              • <lg  (mobile/tablet): the improvement-sketch rows —
                Product · Scheme/Qty/Units · Rate/Total Amount ·
                Discount/VAT/Department · Add/Clear;
              • lg   (1024+): row A = Product · Scheme · Qty · Units,
                row B = Rate · Total Amount · Discount · VAT ·
                Department, Add/Clear a full-width footer row;
              • xl   (1536+): Add/Clear joins row B (with the divider);
              • ≥1800px: ONE balanced paper-bill row — every field in a
                single line, the Add/Clear zone fenced off by a divider.
              The Product ⊕ quick-create and the Rate ⓘ sit inline on
              the LEFT after their label text. Scheme = Yes locks every
              field except Quantity and Department (a scheme item is
              free quantity that adds surplus stock — rate, discount &
              VAT reset to 0). ── */}
          <div id="purchase-entry-row" className="rounded-lg border border-border bg-muted/20 p-2">
            <div className="grid grid-cols-6 gap-x-2 gap-y-1 lg:grid-cols-12 lg:items-end lg:gap-x-2.5">
              {/* Product — searchable + quick-create ⊕ inline after the
                  label text; widest cell of row A, narrows to a single
                  paper-bill slot from 1800px up */}
              <div className="col-span-6 space-y-1 lg:col-span-4 3xl:col-span-2">
                <div className="flex items-center gap-1.5">
                  <Label className="text-[10px] font-medium text-muted-foreground">Product</Label>
                  <button
                    type="button"
                    onClick={() => setNewItemOpen(true)}
                    aria-label="Add new item"
                    title="Add — create a new inventory item"
                    className="flex size-6 shrink-0 items-center justify-center rounded-full bg-amber-400 text-amber-950 shadow-sm transition-colors hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-amber-400/40 dark:bg-amber-500 dark:text-amber-950"
                  >
                    <Plus className="size-3" strokeWidth={2.5} />
                  </button>
                </div>
                <SearchableSelect
                  options={itemOptions}
                  value={draft.inventoryItemId}
                  onValueChange={onDraftItemChange}
                  placeholder="Type to find an item…"
                  searchPlaceholder="Search item by name / category…"
                  emptyText="No item matches"
                  triggerClassName="h-9"
                  footerLabel="+  Create new item…"
                  onFooterSelect={() => setNewItemOpen(true)}
                  disabled={draft.scheme && !!draft.inventoryItemId}
                  aria-label="Product for the new line"
                />
                {isDraftMouRate && (
                  <p className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                    <Badge variant="outline" className="gap-0.5 border-cyan-300 bg-cyan-50 px-1 py-0 text-[9px] text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300">
                      <FileSignature className="size-2.5" /> MOU rate
                    </Badge>
                  </p>
                )}
              </div>

              {/* Scheme — vendor promotional deal (Yes / No). Yes locks
                  every field except Qty & Department (surplus stock) */}
              <div className="col-span-2 space-y-1 lg:col-span-2 3xl:col-span-1">
                <Label className="text-[10px] font-medium text-muted-foreground">Scheme</Label>
                <Select value={draft.scheme ? 'yes' : 'no'} onValueChange={onDraftSchemeChange}>
                  <SelectTrigger size="sm" className="h-9 text-xs" aria-label="Vendor scheme for this line">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="no" className="text-xs">No</SelectItem>
                    <SelectItem value="yes" className="text-xs">Yes</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Quantity — stays editable under a scheme */}
              <div className="col-span-2 space-y-1 lg:col-span-3 3xl:col-span-1">
                <Label className="text-[10px] font-medium text-muted-foreground">Quantity</Label>
                <Input
                  type="number" min={0} step={0.01}
                  className="h-9 px-2 text-[13px]"
                  value={draft.quantity || ''}
                  onChange={(e) => setDraft((d) => ({ ...d, quantity: Number(e.target.value) }))}
                  onKeyDown={(e) => e.key === 'Enter' && addDraftLine()}
                  aria-label="Quantity for the new line"
                />
              </div>

              {/* Units — defaults to the item's unit, editable */}
              <div className="col-span-2 space-y-1 lg:col-span-3 3xl:col-span-1">
                <Label className="text-[10px] font-medium text-muted-foreground">Units</Label>
                <Input
                  list="purchase-entry-units"
                  className="h-9 px-2 text-[13px]"
                  value={draft.unit}
                  placeholder={draftItem?.unit ?? 'pcs'}
                  onChange={(e) => setDraft((d) => ({ ...d, unit: e.target.value }))}
                  disabled={draft.scheme}
                  aria-label="Unit for the new line"
                />
                <datalist id="purchase-entry-units">
                  {['pcs', 'kg', 'ltr', 'mtr', 'box', 'pack', 'set', 'bag', 'crate', 'dozen', 'roll'].map((u) => (
                    <option key={u} value={u} />
                  ))}
                </datalist>
              </div>

              {/* Rate — the "i" previous-unit-costs popup sits inline
                  after the label text (always visible, even before a
                  product is picked) */}
              <div className="col-span-3 space-y-1 lg:col-span-2 3xl:col-span-1">
                <div className="flex items-center gap-1">
                  <Label className="text-[10px] font-medium text-muted-foreground">Rate (Rs)</Label>
                  <UnitCostInfoButton item={draftItem} history={unitCostHistory.get(draft.inventoryItemId) ?? []} />
                </div>
                <Input
                  type="number" min={0} step={0.01}
                  className="h-9 px-2 text-[13px]"
                  value={draft.unitCost || ''}
                  onChange={(e) => setDraft((d) => ({ ...d, unitCost: Number(e.target.value) }))}
                  onKeyDown={(e) => e.key === 'Enter' && addDraftLine()}
                  disabled={draft.scheme}
                  aria-label="Unit rate for the new line"
                />
              </div>

              {/* Total Amount — auto (qty × rate − line discount) */}
              <div className="col-span-3 space-y-1 lg:col-span-2 3xl:col-span-1">
                <Label className="text-[10px] font-medium text-muted-foreground">Total Amount</Label>
                <div
                  className="flex h-9 items-center justify-end rounded-md border border-input bg-muted/50 px-2 text-[13px] font-semibold"
                  title={draftDiscount > 0
                    ? `${formatNPR(draftGross)} − ${formatNPR(draftDiscount)} discount`
                    : undefined}
                >
                  {formatNPR(draftNet)}
                </div>
              </div>

              {/* Discount — Rs / % toggle + value */}
              <div className="col-span-2 space-y-1 lg:col-span-3 xl:col-span-2 3xl:col-span-1">
                <Label className="text-[10px] font-medium text-muted-foreground">Discount</Label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Discount type for the new line"
                    title={draft.discountType === 'amount' ? 'Discount by amount (Rs.)' : 'Discount by percent (%)'}
                    onClick={() => setDraft((d) => ({ ...d, discountType: d.discountType === 'amount' ? 'percent' : 'amount' }))}
                    disabled={draft.scheme}
                    className="h-9 w-10 shrink-0 rounded-md border border-input text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-muted/50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {draft.discountType === 'amount' ? 'Rs' : '%'}
                  </button>
                  <Input
                    type="number" min={0} step={0.01}
                    className="h-9 w-full min-w-0 px-2 text-[13px]"
                    value={draft.discountValue || ''}
                    onChange={(e) => setDraft((d) => ({ ...d, discountValue: Number(e.target.value) }))}
                    onKeyDown={(e) => e.key === 'Enter' && addDraftLine()}
                    disabled={draft.scheme}
                    aria-label="Discount for the new line"
                  />
                </div>
              </div>

              {/* VAT 13% toggle */}
              <div className="col-span-2 space-y-1 lg:col-span-2 xl:col-span-1 3xl:col-span-1">
                <Label className="text-[10px] font-medium text-muted-foreground">VAT</Label>
                <button
                  type="button" role="switch" aria-checked={draft.vatEnabled}
                  aria-label="VAT 13% for the new line"
                  onClick={() => setDraft((d) => ({ ...d, vatEnabled: !d.vatEnabled }))}
                  disabled={draft.scheme}
                  className={cn(
                    'inline-flex h-9 w-full items-center justify-center rounded-md border text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                    draft.vatEnabled
                      ? 'border-cyan-400 bg-cyan-50 text-cyan-700 hover:bg-cyan-100 dark:border-cyan-700 dark:bg-cyan-950 dark:text-cyan-300'
                      : 'border-input text-muted-foreground hover:bg-muted/50',
                  )}
                >
                  13%
                </button>
              </div>

              {/* Department / Branch — bill-level (a filled department
                  auto-posts a voucher); relocated into the entry row
                  and stays editable under a scheme */}
              <div className="col-span-2 space-y-1 lg:col-span-3 xl:col-span-2 3xl:col-span-1">
                <Label className="text-[10px] font-medium text-muted-foreground">Department</Label>
                <SearchableSelect
                  options={departmentOptions}
                  value={form.department}
                  onValueChange={(v) => setForm((f) => ({ ...f, department: v }))}
                  placeholder="Depart / branch…"
                  searchPlaceholder="Search department…"
                  emptyText="No departments found"
                  triggerClassName="h-9"
                  allowClear
                  aria-label="Department or branch for voucher posting"
                />
              </div>

              {/* Add / Clear (or Update / Cancel while editing) —
                  fenced off from the fields by a divider so the action
                  buttons read as their own zone, not a glued-on tail.
                  Full-width footer row up to lg, joins row B from xl,
                  single paper-bill slot from 1800px up. */}
              <div className="col-span-6 flex shrink-0 items-center gap-1.5 lg:col-span-12 xl:col-span-3 xl:border-l xl:border-border xl:pb-0.5 xl:pl-2.5 3xl:col-span-2">
                <Button
                  type="button"
                  className="h-9 flex-1 gap-1 px-2.5 text-xs"
                  onClick={addDraftLine}
                  title={editingKey ? 'Apply the changes to this line' : 'Add the line to the purchase (Enter)'}
                >
                  {editingKey ? <CheckCircle2 className="size-3.5" /> : <PackagePlus className="size-3.5" />}
                  {editingKey ? 'Update' : 'Add'}
                </Button>
                <Button
                  type="button" variant="outline"
                  className="h-9 flex-1 gap-1 px-2.5 text-xs"
                  onClick={clearDraft}
                  title={editingKey ? 'Cancel editing this line' : 'Clear the entry row'}
                >
                  <X className="size-3.5" />
                  {editingKey ? 'Cancel' : 'Clear'}
                </Button>
              </div>
            </div>
            {draft.scheme && (
              <p className="mt-1.5 flex items-center gap-1.5 rounded-md border border-cyan-200 bg-cyan-50 px-2 py-1 text-[10px] font-medium text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950/50 dark:text-cyan-300">
                <Info className="size-3 shrink-0" />
                Scheme item — free quantity that adds surplus stock: rate, discount &amp; VAT are locked at 0; only Quantity and Department stay editable.
              </p>
            )}
            {editingKey && (
              <p className="mt-1.5 flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-medium text-amber-700 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-300">
                <Pencil className="size-3" />
                Editing line {form.lines.findIndex((l) => l.key === editingKey) + 1} — press Update to save the changes, or Cancel.
              </p>
            )}
          </div>

          {/* ── Added items — the read-only per-line breakdown table ── */}
          <div className="mt-1.5 rounded-lg border border-border">
            <Table scrollClassName="max-h-[38vh] overflow-y-auto">
              <TableHeader className="sticky top-0 z-10">
                <TableRow>
                  <TableHead className="w-[34px] px-1.5 py-2 text-center text-[10px]">Sn</TableHead>
                  <TableHead className="px-2 py-2 text-[10px]">Product</TableHead>
                  <TableHead className="w-[80px] px-2 py-2 text-[10px]">Qty</TableHead>
                  <TableHead className="w-[60px] px-2 py-2 text-center text-[10px]">Scheme</TableHead>
                  <TableHead className="w-[88px] px-2 py-2 text-right text-[10px]">Rate</TableHead>
                  <TableHead className="w-[96px] px-2 py-2 text-right text-[10px]">Amount</TableHead>
                  <TableHead className="w-[96px] px-2 py-2 text-right text-[10px]">Discount</TableHead>
                  <TableHead className="w-[96px] px-2 py-2 text-right text-[10px]">Non-Vatable</TableHead>
                  <TableHead className="w-[92px] px-2 py-2 text-right text-[10px]">Vatable</TableHead>
                  <TableHead className="w-[88px] px-2 py-2 text-right text-[10px]">VAT Amount</TableHead>
                  <TableHead className="w-[104px] px-2 py-2 text-right text-[10px]">Total</TableHead>
                  <TableHead className="w-[36px] px-1 py-2 text-center text-[10px]">#</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {form.lines.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={12} className="py-6 text-center text-xs text-muted-foreground">
                      No items added yet — fill the entry row above and press <span className="font-medium text-foreground">Add</span>.
                    </TableCell>
                  </TableRow>
                ) : (
                  form.lines.map((line, idx) => {
                    const item = itemById.get(line.inventoryItemId)
                    const computed = lineComputeds[idx]
                    const mouRate = contractRates.get(line.inventoryItemId)
                    const isMouRate = mouRate != null && line.unitCost === mouRate
                    const net = computed?.net ?? 0
                    const lineVat = line.vatEnabled ? Math.round(net * VAT_RATE * 100) / 100 : 0
                    return (
                      <TableRow key={line.key} className="transition-colors hover:bg-muted/40">
                        <TableCell className="px-1.5 py-1.5 text-center text-[11px] text-muted-foreground">{idx + 1}</TableCell>
                        <TableCell className="px-2 py-1.5">
                          <p className="text-xs font-medium">{item?.name ?? '—'}</p>
                          {isMouRate && (
                            <p className="mt-0.5">
                              <Badge variant="outline" className="gap-0.5 border-cyan-300 bg-cyan-50 px-1 py-0 text-[9px] text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300">
                                <FileSignature className="size-2.5" /> MOU rate
                              </Badge>
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="px-2 py-1.5 text-[11px]">
                          <span className="font-medium">{line.quantity}</span>{' '}
                          <span className="text-[10px] text-muted-foreground">{line.unit || item?.unit || ''}</span>
                        </TableCell>
                        <TableCell className="px-2 py-1.5 text-center">
                          {line.scheme ? (
                            <Badge variant="outline" className="border-green-300 bg-green-50 px-1.5 text-[9px] font-semibold text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300">Yes</Badge>
                          ) : (
                            <span className="text-[10px] text-muted-foreground">No</span>
                          )}
                        </TableCell>
                        <TableCell className="px-2 py-1.5 text-right text-[11px]">{formatNPR(line.unitCost)}</TableCell>
                        <TableCell className="px-2 py-1.5 text-right text-[11px]">{formatNPR(computed?.gross ?? 0)}</TableCell>
                        <TableCell className="px-2 py-1.5 text-right text-[11px]">
                          {computed && computed.discount > 0 ? <span className="text-red-600">−{formatNPR(computed.discount)}</span> : '—'}
                        </TableCell>
                        <TableCell className="px-2 py-1.5 text-right text-[11px]">{line.vatEnabled ? '—' : formatNPR(net)}</TableCell>
                        <TableCell className="px-2 py-1.5 text-right text-[11px]">{line.vatEnabled ? formatNPR(net) : '—'}</TableCell>
                        <TableCell className="px-2 py-1.5 text-right text-[11px]">{line.vatEnabled ? formatNPR(lineVat) : '—'}</TableCell>
                        <TableCell className="px-2 py-1.5 text-right text-xs font-semibold">{formatNPR(net + lineVat)}</TableCell>
                        <TableCell className="p-0 text-center">
                          {/* # — per-line action menu: Edit / Remove */}
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="size-7" aria-label={`Actions for line ${idx + 1}`}>
                                <MoreHorizontal className="size-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-40">
                              <DropdownMenuItem className="gap-2 text-xs" onClick={() => editLine(idx)}>
                                <Pencil className="size-3.5" /> Edit
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem className="gap-2 text-xs text-red-600 focus:text-red-600" onClick={() => removeLine(idx)}>
                                <Trash2 className="size-3.5" /> Remove
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>

          {formTouched && formLinesInvalid && (
            <p className="mt-2"><FieldError>Add at least one item and a quantity greater than 0</FieldError></p>
          )}

          {/* ── ONE paper-bill footer row under the table: the Overall
              Discount field (Rs / % — relocated here from the old
              separate Adjustment card) on the left, the bill's GRAND
              TOTAL (lines + VAT − overall discount — matches the
              Billing Summary) on the right. The old Department /
              Branch select moved up into the entry row. ── */}
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border pt-1.5">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <Label className="shrink-0 text-xs">Overall Discount</Label>
              <ToggleGroup
                type="single" value={form.overallDiscountType}
                onValueChange={(v) => v && setForm((f) => ({ ...f, overallDiscountType: v as 'amount' | 'percent' }))}
                className="gap-1 rounded-lg border border-border p-0.5"
                aria-label="Overall discount type"
              >
                <ToggleGroupItem value="amount" className="h-6 rounded-md px-3 text-xs data-[state=on]:bg-muted">
                  Rs
                </ToggleGroupItem>
                <ToggleGroupItem value="percent" className="h-6 rounded-md px-3 text-xs data-[state=on]:bg-muted">
                  %
                </ToggleGroupItem>
              </ToggleGroup>
              <Input
                type="number" min={0} step={0.01}
                className="h-8 w-24 text-xs"
                value={form.overallDiscountValue || ''}
                onChange={(e) => setForm((f) => ({ ...f, overallDiscountValue: Number(e.target.value) }))}
                aria-label="Overall discount value"
              />
              {overallDiscount > 0 && (
                <span className="text-[11px] text-muted-foreground">= {formatNPR(overallDiscount)}</span>
              )}
            </div>
            <div className="flex shrink-0 items-baseline gap-2 rounded-lg border border-border bg-muted/50 px-3 py-1.5">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Total Amount</span>
              <span className="text-base font-bold text-cyan-700 dark:text-cyan-400">{formatNPR(grandTotal)}</span>
            </div>
          </div>
        </Card>
    )

    /* ── Save actions (with shortcuts) — TWO rows per the improvement
       sketch: Hold / Save on the first row, View Hold / Save + New on
       the second. Sits directly BELOW the Billing Summary (the bottom
       left column of the bottom area). ── */
    const saveRow = (
      <div className="space-y-1.5 border-t border-border pt-2">
        {/* first row — Hold / Save */}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button" variant="outline" className="h-9 gap-1.5 px-2 text-xs"
            onClick={holdPurchase}
            title="Hold this draft (Alt+H)"
          >
            <PauseCircle className="size-4 shrink-0" /> Hold
            <kbd className="pointer-events-none ml-auto hidden rounded border border-black/15 bg-black/5 px-1 font-mono text-[9px] text-current dark:border-white/25 dark:bg-white/10 sm:inline">Alt+H</kbd>
          </Button>
          <Button
            className="h-9 gap-1.5 px-2 text-xs" disabled={saveMutation.isPending}
            onClick={() => submitPurchase('save')}
            title="Save purchase (Ctrl+S)"
          >
            <Save className="size-4 shrink-0" /> {saveMutation.isPending ? 'Saving…' : editId ? 'Update' : 'Save'}
            <kbd className="pointer-events-none ml-auto hidden rounded border border-black/15 bg-black/5 px-1 font-mono text-[9px] text-current dark:border-white/25 dark:bg-white/10 sm:inline">Ctrl+S</kbd>
          </Button>
        </div>
        {/* second row — View Hold / Save + New */}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button" variant="outline" className="h-9 gap-1.5 px-2 text-xs"
            onClick={() => setHoldsOpen(true)}
            title="View held drafts (Alt+V)"
          >
            <FolderOpen className="size-4 shrink-0" /> View Hold{holds.length > 0 ? ` (${holds.length})` : ''}
            <kbd className="pointer-events-none ml-auto hidden rounded border border-black/15 bg-black/5 px-1 font-mono text-[9px] text-current dark:border-white/25 dark:bg-white/10 sm:inline">Alt+V</kbd>
          </Button>
          <Button
            className="h-9 gap-1.5 bg-cyan-600 px-2 text-xs hover:bg-cyan-700" disabled={saveMutation.isPending}
            onClick={() => submitPurchase('new')}
            title="Save and start a new purchase (Ctrl+Shift+S)"
          >
            <FilePlus2 className="size-4 shrink-0" /> Save + New
            <kbd className="pointer-events-none ml-auto hidden rounded border border-black/15 bg-black/5 px-1 font-mono text-[9px] text-current dark:border-white/25 dark:bg-white/10 sm:inline">Ctrl+⇧S</kbd>
          </Button>
        </div>
      </div>
    )

    /* ── Bottom area — LEFT: Billing Summary (with the amount in
       words) and the save actions directly BELOW it · RIGHT: the
       Attachment drop zone with the Note box BELOW it (same
       arrangement in both layouts; the sidebar layout opens the two
       columns one breakpoint later since its content column is
       already narrower). The overall discount lives in the ONE footer
       row under the items table. ── */
    const bottomArea = (
        <div className={cn('grid gap-1.5', classicLayout ? 'lg:grid-cols-2' : 'xl:grid-cols-2')}>
          {/* LEFT — Billing Summary, save actions under it */}
          <div className="space-y-1.5">
            <Card className="flex flex-col p-2">
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Billing Summary</h3>
              <div className="flex flex-1 flex-col gap-y-1.5">
                {/* the summary rows spread evenly over the stretched card
                    (justify-between grows the gaps) so extra height from
                    the taller right column doesn't pile up above the
                    Amount-in-words footer */}
                <div className="flex flex-1 flex-col justify-between gap-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Subtotal Amount</span>
                    <span className="font-medium">{formatNPR(subtotal)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Discount Amount</span>
                    <span className="font-medium text-red-600">−{formatNPR(overallDiscount)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Non-taxable Amount</span>
                    <span className="font-medium">{formatNPR(nonTaxable)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Vatable Amount</span>
                    <span className="font-medium">{formatNPR(taxable)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">VAT 13%</span>
                    <span className="font-medium">{formatNPR(vatAmount)}</span>
                  </div>
                  <div className="flex items-center justify-between border-t border-border pt-1.5">
                    <span className="text-xs font-semibold">Grand Total</span>
                    <span className="text-base font-bold text-cyan-700 dark:text-cyan-400">{formatNPR(grandTotal)}</span>
                  </div>
                </div>

                <div className="rounded-md bg-muted/50 p-2">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Amount in Words</p>
                  <p className="text-[11px] italic leading-snug">{amountInWords(grandTotal)}</p>
                </div>
              </div>
            </Card>

            {saveRow}
          </div>

          {/* RIGHT — Attachment, with the Note box below it */}
          <div className="space-y-1.5">
            {/* Attachment — click or drag & drop (≤ 1 MB) */}
            <Card className="p-2">
              <div className="space-y-1">
                <Label>Attachment</Label>
                {form.attachment ? (
                  <div className="flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-1.5">
                    <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-[11px] font-medium">{form.attachment.name}</span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">{formatFileSize(form.attachment.size)}</span>
                    <Button
                      type="button" variant="ghost" size="icon" className="size-6"
                      aria-label="View attachment" title="View attachment"
                      onClick={() => openDataUrl(form.attachment!.data)}
                    >
                      <Eye className="size-3.5" />
                    </Button>
                    <Button
                      type="button" variant="ghost" size="icon" className="size-6 text-red-500"
                      aria-label="Remove attachment" title="Remove attachment"
                      onClick={removeAttachment}
                    >
                      <X className="size-3.5" />
                    </Button>
                  </div>
                ) : (
                  <div
                    role="button" tabIndex={0}
                    aria-label="Attach purchase file — click or drag and drop"
                    onClick={() => document.getElementById('purchase-attachment-input')?.click()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        document.getElementById('purchase-attachment-input')?.click()
                      }
                    }}
                    onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault()
                      setDragOver(false)
                      const file = e.dataTransfer.files?.[0]
                      if (file) onAttachmentSelected(file)
                    }}
                    className={cn(
                      'flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-dashed px-3 py-2.5 text-xs transition-colors',
                      dragOver
                        ? 'border-cyan-500 bg-cyan-50 text-cyan-700 dark:bg-cyan-950/40 dark:text-cyan-300'
                        : 'border-border text-muted-foreground hover:border-cyan-400 hover:bg-cyan-50/40 hover:text-cyan-700 dark:hover:bg-cyan-950/20',
                    )}
                  >
                    <Upload className="size-3.5" />
                    Click or drop a file here (≤ 1 MB)
                    <input
                      id="purchase-attachment-input"
                      type="file" className="hidden" accept="image/*,.pdf"
                      onChange={(e) => { onAttachmentSelected(e.target.files?.[0] ?? null); e.target.value = '' }}
                      aria-label="Attach purchase file"
                    />
                  </div>
                )}
              </div>
            </Card>

            {/* Note — below the attachment field */}
            <Card className="p-2">
              <div className="space-y-1">
                <Label>Note</Label>
                <Textarea
                  placeholder="Delivery remarks, due date…"
                  className="min-h-[52px] text-xs"
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  rows={3}
                />
              </div>
            </Card>
          </div>
        </div>
    )

    /** Right-column content — identical in both layouts. */
    const mainContent = (
      <>
        {purchaseItemsCard}
        {bottomArea}
      </>
    )

    return (
      <div className="space-y-1.5">
        {classicLayout ? (
          <>
            {/* ── CLASSIC layout — the previous stacked rows ── */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={() => setMode('list')}>
                  <ArrowLeft className="size-3.5" /> Purchase Sheet
                </Button>
                <h1 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">
                  {editId ? 'Edit Purchase' : 'Add New Purchase'}
                  {editNumber && <Badge variant="outline" className="font-mono text-[11px]">{editNumber}</Badge>}
                </h1>
              </div>
            </div>

            {/* Vendor Details — first row = the 6 date/store/fiscal
                boxes, second row = vendor → invoice → payment mode →
                contract (MOU). Compact spacing (user request: remove
                the space gapping in the classic layout) — tight grid
                gaps and card padding, no extra row margins */}
            <Card className="p-2">
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Vendor Details</h3>
              <div className="grid gap-x-2 gap-y-1 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
                {fyField}
                {storeField}
                {purchaseAdField}
                {purchaseBsField}
                {billAdField}
                {billBsField}
              </div>
              <div className="mt-1 grid gap-x-2 gap-y-1 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
                {vendorField}
                {invoiceField}
                {payModeField}
                {contractField}
              </div>
            </Card>

            {mainContent}
          </>
        ) : (
          <>
            {/* ── SIDEBAR layout (default) — the wireframe arrangement:
                the logo box + "Inventory" title + the pill-shaped
                "← Back to purchase sheet" button live in the TOP GLOBAL
                HEADER (user request — relocated out of the page body),
                a narrow (~250px) sticky LEFT column (all bill/vendor
                fields stacked vertically — the Contract (MOU) field
                sits in its previous position below the vendor) — and
                the Purchase Items Description (entry row + items
                table) → Billing Summary + save actions on the LEFT
                · Attachment + Note on the RIGHT filling the content
                column ── */}
            <div className="grid items-start gap-1.5 lg:grid-cols-[250px_minmax(0,1fr)]">
              {/* LEFT — Vendor Details (narrow sticky column: fiscal
                  year · store · purchase/billing dates · vendor →
                  invoice → payment mode → contract (MOU) below vendor) */}
              <Card className="p-2 lg:sticky lg:top-1.5 lg:max-h-[calc(100vh-4.5rem)] lg:overflow-y-auto">
                <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Vendor Details</h3>
                <div className="space-y-1.5">
                  {fyField}
                  {storeField}
                  {purchaseAdField}
                  {purchaseBsField}
                  {billAdField}
                  {billBsField}
                  <div className="border-t border-border" aria-hidden />
                  {vendorField}
                  {invoiceField}
                  {payModeField}
                  {contractField}
                </div>
              </Card>

              {/* RIGHT — purchase content column */}
              <div className="min-w-0 space-y-1.5">
                {mainContent}
              </div>
            </div>
          </>
        )}

        {/* ── Inline "create new inventory item" dialog ── */}
        <Dialog open={newItemOpen} onOpenChange={setNewItemOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Create New Inventory Item</DialogTitle>
              <DialogDescription>Add this item to inventory, then it is selected automatically.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Item Name *</Label>
                <Input
                  placeholder="e.g., Tomato Ketchup 1kg" className="h-8 text-xs"
                  value={newItem.name}
                  onChange={(e) => setNewItem((f) => ({ ...f, name: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Category</Label>
                <Input
                  placeholder="e.g., F&B Supplies" className="h-8 text-xs"
                  list="purchase-new-item-cats"
                  value={newItem.category}
                  onChange={(e) => setNewItem((f) => ({ ...f, category: e.target.value }))}
                />
                <datalist id="purchase-new-item-cats">
                  {itemCategories.map((c) => <option key={c} value={c} />)}
                </datalist>
              </div>
              <div className="space-y-1.5">
                <Label>Unit</Label>
                <Select value={newItem.unit} onValueChange={(v) => setNewItem((f) => ({ ...f, unit: v }))}>
                  <SelectTrigger size="sm" className="h-8 text-xs" aria-label="Unit"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {['pcs', 'kg', 'ltr', 'mtr', 'box', 'pack', 'set'].map((u) => (
                      <SelectItem key={u} value={u} className="text-xs">{u}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Unit Cost (Rs.)</Label>
                <Input
                  type="number" min={0} step={0.01} className="h-8 text-xs"
                  value={newItem.unitCost || ''}
                  onChange={(e) => setNewItem((f) => ({ ...f, unitCost: Number(e.target.value) }))}
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setNewItemOpen(false)}>Cancel</Button>
              <Button onClick={() => createItemMutation.mutate()} disabled={!newItem.name.trim() || createItemMutation.isPending}>
                {createItemMutation.isPending ? 'Creating…' : 'Create & Select'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ── Add vendor dialog (the "+" next to the vendor field) ── */}
        <Dialog open={vendorOpen} onOpenChange={setVendorOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Add Vendor / Supplier</DialogTitle>
              <DialogDescription>Create the vendor, then it is selected automatically.</DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label>Vendor Name *</Label>
                <Input
                  placeholder="e.g., Himalayan Traders" className="h-8 text-xs"
                  value={newVendor.name}
                  onChange={(e) => setNewVendor((f) => ({ ...f, name: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Category</Label>
                <Input
                  placeholder="e.g., Groceries" className="h-8 text-xs"
                  value={newVendor.category}
                  onChange={(e) => setNewVendor((f) => ({ ...f, category: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Phone</Label>
                <Input
                  placeholder="e.g., 98XXXXXXXX" className="h-8 text-xs"
                  value={newVendor.phone}
                  onChange={(e) => setNewVendor((f) => ({ ...f, phone: e.target.value }))}
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setVendorOpen(false)}>Cancel</Button>
              <Button onClick={() => createVendorMutation.mutate()} disabled={!newVendor.name.trim() || createVendorMutation.isPending}>
                {createVendorMutation.isPending ? 'Adding…' : 'Add Vendor'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ── Quick-create store dialog (the yellow "+" next to the
            Store field — the same store list as Inventory Settings) ── */}
        <Dialog open={storeOpen} onOpenChange={setStoreOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Add Store</DialogTitle>
              <DialogDescription>Create the store, then it is selected automatically.</DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label>Store Name *</Label>
                <Input
                  placeholder="e.g., Main Godown" className="h-8 text-xs"
                  value={newStore.name}
                  onChange={(e) => setNewStore((f) => ({ ...f, name: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Code</Label>
                <Input
                  placeholder="e.g., ST-01" className="h-8 text-xs"
                  value={newStore.code}
                  onChange={(e) => setNewStore((f) => ({ ...f, code: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Location</Label>
                <Input
                  placeholder="e.g., Building B, Floor 1" className="h-8 text-xs"
                  value={newStore.location}
                  onChange={(e) => setNewStore((f) => ({ ...f, location: e.target.value }))}
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setStoreOpen(false)}>Cancel</Button>
              <Button onClick={() => createStoreMutation.mutate()} disabled={!newStore.name.trim() || createStoreMutation.isPending}>
                {createStoreMutation.isPending ? 'Creating…' : 'Create & Select'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ── Print popup — shown after Save + New while staying on the form ── */}
        <PrintPopup
          bill={printBill}
          open={!!printBill}
          fromSave={printFromSave}
          defaultKind={invSettings.purchasePrintDefault}
          defaultPaper={invSettings.purchasePrintPaper}
          onOpenChange={(o) => { if (!o) { setPrintBill(null); setPrintFromSave(false) } }}
          onPrint={doPrint}
        />

        {/* ── View holds dialog ── */}
        <Dialog open={holdsOpen} onOpenChange={setHoldsOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <FolderOpen className="size-4" /> Held Purchases
              </DialogTitle>
              <DialogDescription>Drafts saved on this device — resume, or discard them.</DialogDescription>
            </DialogHeader>
            {holds.length === 0 ? (
              <p className="rounded-md bg-muted/50 p-4 text-center text-xs text-muted-foreground">
                No held purchases. Use <span className="font-medium">Hold</span> (Alt+H) while entering a bill to park it for later.
              </p>
            ) : (
              <div className="max-h-72 space-y-1.5 overflow-y-auto">
                {holds.map((h) => (
                  <div key={h.id} className="flex items-center gap-2 rounded-lg border border-border p-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium">{h.label}</p>
                      <p className="text-[10px] text-muted-foreground">
                        held {new Date(h.savedAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </p>
                    </div>
                    <Button size="sm" className="h-7 text-xs" onClick={() => resumeHold(h)}>Resume</Button>
                    <Button variant="ghost" size="icon" className="size-7 text-red-500" onClick={() => deleteHold(h.id)} aria-label={`Discard hold ${h.label}`}>
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* ── Contract (MOU) management — add / edit + hold / suspend
            (solid reason) / resume — shared with the Contracts tab.
            There is NO delete: contracts keep their full history. ── */}
        <ContractFormDialog
          open={contractFormOpen}
          onOpenChange={setContractFormOpen}
          editing={contractEditing}
          defaultVendorId={form.vendorId || undefined}
          vendors={vendors}
          inventoryItems={inventoryItems}
          pid={pid}
          onSaved={(contract) => {
            // a contract just created/edited for the selected vendor —
            // select it in the field (applies its rates to the lines).
            // Pass the OBJECT: the query cache is still refetching, so an
            // id-only lookup would miss it and skip the re-rate.
            if (contract.vendorId === form.vendorId) applyContract(contract)
          }}
        />
        {contractStatusAction && (
          <ContractStatusDialog
            open
            onOpenChange={(o) => { if (!o) setContractStatusAction(null) }}
            contract={contractStatusAction.contract}
            action={contractStatusAction.action}
            pid={pid}
          />
        )}
      </div>
    )
  }

  // ═════════════════════════════════════════════════════════
  // LIST — previous purchase bill entries
  // ═════════════════════════════════════════════════════════
  return (
    <div className="space-y-1.5">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Purchase Sheet</h1>
          <p className="text-xs text-muted-foreground">Previous purchase bill entries — direct vendor purchases without a PO</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-[11px]">{bills.length} bill{bills.length !== 1 ? 's' : ''}</Badge>
          <ExportButton
            filename="purchase-bills"
            headers={['Store', 'Purchase Date (BS)', 'Purchase Date (AD)', 'Supplier Name', 'Bill No', 'Purchase Code', 'Sub Total', 'Discount', 'Non-Vatable', 'Vatable', 'VAT Amount', 'Grand Total', 'Payment', 'Status']}
            rows={sortedBills.map((b) => [
              b.store ?? '',
              b.purchaseMitiBS ?? b.mitiBS ?? '',
              new Date(b.purchaseDate ?? b.billDate).toLocaleDateString('en-GB'),
              b.vendorName,
              b.invoiceNumber ?? '',
              b.billNumber,
              b.subtotal,
              b.discountAmount,
              b.nonTaxableAmount ?? 0,
              b.taxableAmount ?? 0,
              b.taxAmount,
              b.totalAmount,
              b.paymentStatus,
              b.status,
            ])}
          />
          <Button className="gap-1" onClick={startNewPurchase}>
            <Plus className="h-4 w-4" /> Add New Purchase
          </Button>
        </div>
      </div>

      {/* Summary */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <ReceiptText className="h-5 w-5 text-cyan-600" />
            <div>
              <p className="text-xs text-muted-foreground">Total Bills</p>
              <p className="text-lg font-bold">{summary.total}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-purple-600" />
            <div>
              <p className="text-xs text-muted-foreground">Purchases This Month</p>
              <p className="text-lg font-bold">{summary.monthCount}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <ShoppingCart className="h-5 w-5 text-green-600" />
            <div>
              <p className="text-xs text-muted-foreground">Month Purchase Value</p>
              <p className="text-lg font-bold">{formatNPR(summary.monthValue)}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <FileWarning className="h-5 w-5 text-red-600" />
            <div>
              <p className="text-xs text-muted-foreground">Unpaid Value</p>
              <p className="text-lg font-bold text-red-600">{formatNPR(summary.unpaidValue)}</p>
            </div>
          </div>
        </Card>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative max-w-sm min-w-[200px] flex-1">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search bill no, vendor, item, miti…"
            className={cn('h-7 text-xs pl-9', searchInput && 'pr-7')}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
          {searchInput && (
            <button
              type="button"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 size-5 inline-flex items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors"
              onClick={() => setSearchInput('')}
              aria-label="Clear search"
            >
              <X className="size-3" strokeWidth={2.5} />
            </button>
          )}
        </div>
        <Select value={filterVendor || 'all-v'} onValueChange={(v) => setFilterVendor(v === 'all-v' ? '' : v)}>
          <SelectTrigger size="sm" className="h-7 w-[150px] text-xs" aria-label="Filter by vendor">
            <SelectValue placeholder="All Vendors" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all-v" className="text-xs">All Vendors</SelectItem>
            {vendors.map((v) => (
              <SelectItem key={v.id} value={v.id} className="text-xs">{v.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filterPayment || 'all-p'} onValueChange={(v) => setFilterPayment(v === 'all-p' ? '' : v)}>
          <SelectTrigger size="sm" className="h-7 w-[120px] text-xs" aria-label="Filter by payment">
            <SelectValue placeholder="All Payments" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all-p" className="text-xs">All Payments</SelectItem>
            {PAYMENT_STATUSES.map((s) => (
              <SelectItem key={s} value={s} className="text-xs capitalize">{s}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <AdDateField
  className="h-7 w-[130px] text-xs"
  value={dateFrom}
  aria-label="From date"
  onChange={(v) => setDateFrom(v)}
/>
        <AdDateField
  className="h-7 w-[130px] text-xs"
  value={dateTo}
  aria-label="To date"
  onChange={(v) => setDateTo(v)}
/>
      </div>

      {/* Active filter chips */}
      {(searchQuery || filterVendor || filterPayment || dateFrom || dateTo) ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {searchQuery && <FilterChip label={`Search: ${searchQuery}`} onClear={() => setSearchInput('')} />}
          {filterVendor && <FilterChip label={`Vendor: ${vendors.find((v) => v.id === filterVendor)?.name ?? ''}`} onClear={() => setFilterVendor('')} />}
          {filterPayment && <FilterChip label={`Payment: ${filterPayment}`} onClear={() => setFilterPayment('')} />}
          {(dateFrom || dateTo) && <FilterChip label={`${dateFrom || '…'} → ${dateTo || '…'}`} onClear={() => { setDateFrom(''); setDateTo('') }} />}
          <ClearFiltersButton
            count={(searchQuery ? 1 : 0) + (filterVendor ? 1 : 0) + (filterPayment ? 1 : 0) + ((dateFrom || dateTo) ? 1 : 0)}
            onClear={() => { setSearchInput(''); setFilterVendor(''); setFilterPayment(''); setDateFrom(''); setDateTo('') }}
          />
        </div>
      ) : null}

      {/* Bills register table — Store · Purchase Date (BS over AD) ·
          Supplier · Bill No · Purchase Code · Sub Total · Discount ·
          Non-Vatable · Vatable · VAT · Grand Total · # menu (no row
          click — actions live in the per-row menu) */}
      <Card className="py-0">
        <CardContent className="p-0">
          <Table className="table-fixed" scrollClassName="max-h-[500px] overflow-y-auto">
            <SortProvider value={sort}>
              <TableHeader className="sticky top-0 z-10">
                <TableRow>
                  <SortHeader k="store" className="hidden w-[110px] md:table-cell">Store</SortHeader>
                  <SortHeader k="purchaseDate" className="w-[146px]">Purchase Date</SortHeader>
                  <SortHeader k="vendorName" className="w-[170px]">Supplier Name</SortHeader>
                  <SortHeader k="invoiceNumber" className="hidden w-[96px] lg:table-cell">Bill No</SortHeader>
                  <SortHeader k="billNumber" className="w-[150px]">Purchase Code</SortHeader>
                  <SortHeader k="subtotal" align="right" className="w-[110px]">Sub Total</SortHeader>
                  <SortHeader k="discountAmount" align="right" className="hidden w-[108px] sm:table-cell">Discount</SortHeader>
                  <SortHeader k="nonTaxableAmount" align="right" className="hidden w-[130px] xl:table-cell">Non-Vatable</SortHeader>
                  <SortHeader k="taxableAmount" align="right" className="hidden w-[96px] xl:table-cell">Vatable</SortHeader>
                  <SortHeader k="taxAmount" align="right" className="hidden w-[126px] lg:table-cell">VAT Amount</SortHeader>
                  <SortHeader k="totalAmount" align="right" className="w-[130px]">Grand Total</SortHeader>
                  <TableHead className="w-[44px] px-2 text-center">#</TableHead>
                </TableRow>
              </TableHeader>
            </SortProvider>
            <TableBody>
              {isError ? (
                <TableRow>
                  <TableCell colSpan={12}>
                    <ErrorState message={(error as Error)?.message} onRetry={() => void refetch()} retryLabel="Reload purchase bills" />
                  </TableCell>
                </TableRow>
              ) : isLoading ? (
                <TableRow>
                  <TableCell colSpan={12} className="py-4">
                    <LoadingState variant="table" rows={8} columns={11} />
                  </TableCell>
                </TableRow>
              ) : filteredBills.length === 0 ? (
                (searchQuery || filterVendor || filterPayment || dateFrom || dateTo) ? (
                  <TableRow>
                    <TableCell colSpan={12}>
                      <NoResultsState
                        query={searchQuery || undefined}
                        searchLabel="purchase bills"
                        onClear={() => { setSearchInput(''); setFilterVendor(''); setFilterPayment(''); setDateFrom(''); setDateTo('') }}
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  <TableRow>
                    <TableCell colSpan={12}>
                      <EmptyState
                        icon={ReceiptText}
                        title="No purchase bills yet"
                        description="Save a direct vendor purchase — every entry appears here with a full action menu."
                        action={
                          <Button size="sm" className="gap-1" onClick={startNewPurchase}>
                            <Plus className="h-3.5 w-3.5" /> Add New Purchase
                          </Button>
                        }
                      />
                    </TableCell>
                  </TableRow>
                )
              ) : (
                pg.slice(sortedBills).map((bill) => {
                  const pDate = bill.purchaseDate ?? bill.billDate
                  const pMiti = bill.purchaseMitiBS ?? bill.mitiBS
                  return (
                  <TableRow key={bill.id} className="transition-colors hover:bg-muted/40">
                    <TableCell className="hidden md:table-cell">
                      <p className="text-xs font-medium">{bill.store || '—'}</p>
                    </TableCell>
                    <TableCell className="text-xs">
                      {/* BS miti on top, AD date below (the register style) */}
                      {pMiti
                        ? <p className="font-medium">{pMiti} <span className="text-[10px] text-muted-foreground">BS</span></p>
                        : <p className="font-medium">—</p>}
                      <p className="text-[10px] text-muted-foreground">
                        {new Date(pDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                      </p>
                    </TableCell>
                    <TableCell>
                      <p className="text-xs font-medium">{bill.vendorName}</p>
                      <Badge variant="outline" className={cn('mt-0.5 px-1.5 py-0 text-[9px] capitalize', PAYMENT_BADGE[bill.paymentStatus] ?? '')}>
                        {bill.paymentStatus}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <p className="text-xs">{bill.invoiceNumber || '—'}</p>
                    </TableCell>
                    <TableCell>
                      <p className="font-mono text-xs font-medium">{bill.billNumber}</p>
                      {bill.attachment && (
                        <p className="mt-0.5 flex items-center gap-0.5 text-[10px] text-muted-foreground"><Paperclip className="size-2.5" /> attached</p>
                      )}
                    </TableCell>
                    <TableCell className="text-right text-[11px]">{formatNPR(bill.subtotal)}</TableCell>
                    <TableCell className="hidden text-right text-[11px] sm:table-cell">
                      {bill.discountAmount > 0 ? <span className="text-red-600">−{formatNPR(bill.discountAmount)}</span> : '—'}
                    </TableCell>
                    <TableCell className="hidden text-right text-[11px] xl:table-cell">
                      {(bill.nonTaxableAmount ?? 0) > 0 ? formatNPR(bill.nonTaxableAmount ?? 0) : '—'}
                    </TableCell>
                    <TableCell className="hidden text-right text-[11px] xl:table-cell">
                      {(bill.taxableAmount ?? 0) > 0 ? formatNPR(bill.taxableAmount ?? 0) : '—'}
                    </TableCell>
                    <TableCell className="hidden text-right text-[11px] lg:table-cell">
                      {bill.taxAmount > 0 ? formatNPR(bill.taxAmount) : '—'}
                    </TableCell>
                    <TableCell className="text-right text-xs font-semibold">{formatNPR(bill.totalAmount)}</TableCell>
                    <TableCell>
                      <div className="flex justify-center">
                        {/* # — Action menu: View (new tab) / Edit / Print / Attachment / Delete */}
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="size-7" aria-label={`Actions for ${bill.billNumber}`}>
                              <MoreHorizontal className="size-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48">
                            <DropdownMenuItem className="gap-2 text-xs" onClick={() => viewBillSummary(bill)}>
                              <Eye className="size-3.5" /> View <span className="ml-auto text-[10px] text-muted-foreground">new tab</span>
                            </DropdownMenuItem>
                            <DropdownMenuItem className="gap-2 text-xs" onClick={() => void loadBillForEdit(bill.id)}>
                              <Pencil className="size-3.5" /> Edit
                            </DropdownMenuItem>
                            <DropdownMenuItem className="gap-2 text-xs" onClick={() => { setPrintFromSave(false); setPrintBill(bill) }}>
                              <Printer className="size-3.5" /> Print Bill
                            </DropdownMenuItem>
                            {bill.attachment && (
                              <DropdownMenuItem className="gap-2 text-xs" onClick={() => void viewBillAttachment(bill.id)}>
                                <Paperclip className="size-3.5" /> View Attachment
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem className="gap-2 text-xs text-red-600 focus:text-red-600" onClick={() => setDeleteBill(bill)}>
                              <Trash2 className="size-3.5" /> Delete (revert stock)
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
          {!isLoading && !isError && sortedBills.length > 0 && (
            <PaginationBar
              page={pg.page} pageSize={pg.pageSize} total={sortedBills.length}
              onPage={pg.onPage} onPageSize={pg.onPageSize} label="bills"
            />
          )}
        </CardContent>
      </Card>

      {/* ── Print popup — always after save, and from the action menu ── */}
      <PrintPopup
        bill={printBill}
        open={!!printBill}
        fromSave={printFromSave}
        defaultKind={invSettings.purchasePrintDefault}
        defaultPaper={invSettings.purchasePrintPaper}
        onOpenChange={(o) => { if (!o) { setPrintBill(null); setPrintFromSave(false) } }}
        onPrint={doPrint}
      />

      {/* ── Delete confirmation ── */}
      <AlertDialog open={!!deleteBill} onOpenChange={(o) => !o && setDeleteBill(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete purchase bill?</AlertDialogTitle>
            <AlertDialogDescription>
              Bill <span className="font-medium text-foreground">{deleteBill?.billNumber}</span> from{' '}
              <span className="font-medium text-foreground">{deleteBill?.vendorName}</span> will be removed and the
              received stock is deducted back from inventory. This also reverses the purchase ledger movements.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              disabled={deleteMutation.isPending}
              onClick={() => deleteBill && deleteMutation.mutate(deleteBill.id)}
            >
              {deleteMutation.isPending ? 'Deleting…' : 'Delete & Revert Stock'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

// ═════════════════════════════════════════════════════════════
// Print popup — Normal Print + A4/A5 Detailed Print.
// The default format + paper size come from Inventory Settings.
// ═════════════════════════════════════════════════════════════
function PrintPopup({
  bill, open, fromSave, defaultKind = 'detailed', defaultPaper = 'a4', onOpenChange, onPrint,
}: {
  bill: PurchaseBill | null
  open: boolean
  fromSave: boolean
  defaultKind?: 'normal' | 'detailed'
  defaultPaper?: 'a4' | 'a5'
  onOpenChange: (open: boolean) => void
  onPrint: (bill: PurchaseBill, kind: 'normal' | 'detailed', paper: 'a4' | 'a5') => void
}) {
  const [paper, setPaper] = useState<'a4' | 'a5'>(defaultPaper)

  // follow the configured default paper (Inventory Settings) for each bill
  useEffect(() => { setPaper(defaultPaper) }, [defaultPaper, bill?.id])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {fromSave ? (
              <><CheckCircle2 className="size-5 text-green-600" /> Purchase Saved — Print Bill</>
            ) : (
              <><Printer className="size-5" /> Print Bill {bill?.billNumber}</>
            )}
          </DialogTitle>
          <DialogDescription>
            {fromSave
              ? 'The purchase entry was recorded successfully. How would you like to print it?'
              : `Choose a print format for ${bill?.billNumber}.`}
          </DialogDescription>
        </DialogHeader>

        {bill && (
          <div className="space-y-3">
            {/* Bill mini-summary */}
            <div className="flex items-center justify-between rounded-lg bg-muted/50 p-3">
              <div>
                <p className="text-xs text-muted-foreground">{bill.billNumber} · {bill.vendorName}</p>
                <p className="text-sm font-semibold">{bill.lines?.length ?? 0} items · {new Date(bill.billDate).toLocaleDateString('en-GB')}</p>
              </div>
              <p className="text-base font-bold text-cyan-700 dark:text-cyan-400">{formatNPR(bill.totalAmount)}</p>
            </div>

            {/* Option 1 — Normal print */}
            <button
              type="button"
              onClick={() => onPrint(bill, 'normal', 'a4')}
              className={cn(
                'flex w-full items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:border-cyan-400 hover:bg-cyan-50/50 dark:hover:bg-cyan-950/20',
                defaultKind === 'normal' ? 'border-cyan-400 ring-1 ring-cyan-300 dark:border-cyan-700' : 'border-border',
              )}
            >
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-cyan-100 dark:bg-cyan-950">
                <ReceiptText className="size-4.5 text-cyan-700 dark:text-cyan-400" />
              </div>
              <div className="flex-1">
                <p className="flex items-center gap-1.5 text-sm font-semibold">
                  Normal Print
                  {defaultKind === 'normal' && (
                    <span className="rounded-full border border-cyan-300 bg-cyan-50 px-1.5 text-[9px] font-semibold uppercase tracking-wide text-cyan-700 dark:border-cyan-700 dark:bg-cyan-950 dark:text-cyan-300">Default</span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">Compact 80&nbsp;mm thermal slip — quick counter copy</p>
              </div>
              <Printer className="size-4 text-muted-foreground" />
            </button>

            {/* Option 2 — Detailed A4/A5 print */}
            <div
              className={cn(
                'rounded-lg border p-3',
                defaultKind === 'detailed' ? 'border-cyan-400 ring-1 ring-cyan-300 dark:border-cyan-700' : 'border-border',
              )}
            >
              <button
                type="button"
                onClick={() => onPrint(bill, 'detailed', paper)}
                className="flex w-full items-center gap-3 text-left"
              >
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-purple-100 dark:bg-purple-950">
                  <Wallet className="size-4.5 text-purple-700 dark:text-purple-400" />
                </div>
                <div className="flex-1">
                  <p className="flex items-center gap-1.5 text-sm font-semibold">
                    Detailed Print
                    {defaultKind === 'detailed' && (
                      <span className="rounded-full border border-cyan-300 bg-cyan-50 px-1.5 text-[9px] font-semibold uppercase tracking-wide text-cyan-700 dark:border-cyan-700 dark:bg-cyan-950 dark:text-cyan-300">Default</span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">Full-page bill — vendor block, amount in words, signatures</p>
                </div>
                <Printer className="size-4 text-muted-foreground" />
              </button>
              <div className="mt-3 flex items-center gap-2 pl-12">
                <span className="text-xs text-muted-foreground">Paper size:</span>
                <ToggleGroup
                  type="single" value={paper} onValueChange={(v) => v && setPaper(v as 'a4' | 'a5')}
                  className="gap-1 rounded-lg border border-border p-0.5"
                  aria-label="Paper size"
                >
                  <ToggleGroupItem value="a4" className="h-6 rounded-md px-3 text-xs data-[state=on]:bg-purple-100 data-[state=on]:text-purple-800 dark:data-[state=on]:bg-purple-950 dark:data-[state=on]:text-purple-300">
                    A4
                  </ToggleGroupItem>
                  <ToggleGroupItem value="a5" className="h-6 rounded-md px-3 text-xs data-[state=on]:bg-purple-100 data-[state=on]:text-purple-800 dark:data-[state=on]:bg-purple-950 dark:data-[state=on]:text-purple-300">
                    A5
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {fromSave ? 'Done' : 'Close'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}