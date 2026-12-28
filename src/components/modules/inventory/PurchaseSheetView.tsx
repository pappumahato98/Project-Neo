'use client'

/*
 * Purchase Sheet — direct vendor purchase bills (no PO needed).
 *
 *  • List of previous purchase bill entries with a per-row action menu
 *    (View — full bill summary page in a new tab / Edit / Print / View
 *    Attachment / Delete). Rows do NOT open on click — everything goes
 *    through the action menu.
 *  • "Add New Purchase" — a full-form page (module tabs hide while open),
 *    POS-terminal style. Field order mirrors the paper bill. TWO
 *    arrangements are selectable (Inventory Settings → Purchase Form
 *    Layout — strictly admin only):
 *      – 'sidebar' (default, the wireframe layout): the logo box +
 *        "Inventory" title + the pill-shaped "← Back to purchase sheet"
 *        button live in the TOP GLOBAL HEADER (not in the page body), a
 *        narrow (~250px) sticky LEFT column that is TABBED —
 *        "Vendor" (fiscal year · store · purchase date AD & BS ·
 *        billing date AD & BS — defaults to the purchase date · vendor
 *        → invoice → payment mode, stacked vertically) and
 *        "Contract (MOU)" (the contract logic's own tab page: pick a
 *        contract to apply its fixed rates, create with the yellow
 *        "+", edit / hold / suspend / resume per row, red cross to
 *        deselect) — while the Purchase Items / Items Description /
 *        Attachment + Note / Billing Summary / save actions fill the
 *        RIGHT column;
 *      – 'classic': the previous stacked rows — Vendor Details card (6-box
 *        first row + 4-box second row), then Purchase Items, Items
 *        Description, Attachment + Note / Billing Summary, save actions.
 *      Both layouts: the Store and Vendor fields carry the yellow-circle
 *      "+ Add" (quick-create store / vendor) and the Vendor field the
 *      red-circle cross (remove the selected vendor).
 *      Common rows (both layouts):
 *      – "Purchase Items": sn, item (type to
 *        search), qty, auto unit, unit cost — with the "i" info button
 *        that pops up the item's PREVIOUS unit costs per date, with
 *        the company/vendor and bill number — VAT 13% toggle, discount
 *        (amount or %). The field boxes are extra large (h-9) so the
 *        data is easy to read. There is NO "+ Add" button — picking
 *        an item on the last line automatically opens the next blank
 *        line (the table auto-detects that the user wants to continue
 *        entering), and Enter/Tab on a line moves to the next; empty
 *        open lines never block saving. Below the table: the Total
 *        Amount box, then the Department / Branch field (optional —
 *        when filled the purchase auto-posts a voucher).
 *      – "Items Description": every added item with VAT + the
 *        overall discount box (Rs or %).
 *      – LEFT: drag & drop attachment (≤ 1 MB) with the Note box
 *        BELOW it · RIGHT: "Billing Summary" totals + amount in words.
 *      – Save actions bottom right: Hold / View Hold / Save /
 *        Save + New (with shortcut keys).
 *  • Bill numbers follow the Inventory Settings rules (default
 *    "PU-{fiscal year}-{seq}" e.g. PU-83/84-01) continuing within the
 *    fiscal year; print layout defaults also come from there.
 *  • After every successful save a print popup appears (or the print
 *    dialog directly when auto-print is on) with Normal Print (80mm)
 *    and Detailed Print (A4/A5).
 */

import { toast } from 'sonner'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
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
  Building2, Info,
} from 'lucide-react'
import { EmptyState, ErrorState, LoadingState, NoResultsState, FieldError } from '@/components/shared/states'
import {
  SortProvider, SortHeader, useTableSort, sortRows,
  usePagination, PaginationBar, ExportButton, FilterChip, ClearFiltersButton, useDebounced,
} from './inventory-table'
import { SearchableSelect } from '@/components/shared/searchable-select'
import { AdDateField, BsDateField } from '@/components/shared/miti-date-picker'
import { ContractFormDialog, ContractStatusDialog, CONTRACT_STATUS_BADGE, type ContractStatusAction } from './contract-dialogs'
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
  vatEnabled: boolean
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
  inventoryItemId: '', quantity: 1, unitCost: 0, vatEnabled: false, discountType: 'amount', discountValue: 0,
}

let LINE_SEQ = 0

const newLine = (): FormLine => ({
  key: `l${++LINE_SEQ}`, ...EMPTY_LINE,
})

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
    lines: [newLine()],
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

function UnitCostInfoButton({ item, history }: {
  item: InventoryItemRef | undefined
  history: UnitCostHistoryEntry[]
}) {
  if (!item) return null
  const avg = history.length > 0 ? history.reduce((s, h) => s + h.unitCost, 0) / history.length : 0
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Previous unit costs for ${item.name}`}
          title="i — previous unit costs per date, with the company"
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-cyan-600 transition-colors hover:bg-cyan-50 dark:text-cyan-400 dark:hover:bg-cyan-950"
        >
          <Info className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[300px] p-0">
        <div className="border-b border-border p-2">
          <p className="text-xs font-semibold">Previous unit costs</p>
          <p className="truncate text-[10px] text-muted-foreground" title={item.name}>{item.name}</p>
        </div>
        {history.length === 0 ? (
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
  const [newItemOpen, setNewItemOpen] = useState(false)
  const [newItem, setNewItem] = useState(EMPTY_NEW_ITEM)
  const [vendorOpen, setVendorOpen] = useState(false)
  const [newVendor, setNewVendor] = useState(EMPTY_NEW_VENDOR)
  // quick-create store dialog (the yellow "+" next to the Store field)
  const [storeOpen, setStoreOpen] = useState(false)
  const [newStore, setNewStore] = useState(EMPTY_NEW_STORE)
  // which tab the narrow left "Vendor Details" column shows
  const [vendorTab, setVendorTab] = useState<'vendor' | 'mou'>('vendor')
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

  const sort = useTableSort('billDate', 'desc')
  const sortedBills = useMemo(
    () => sortRows(filteredBills, sort.sortKey, sort.sortDir, (b, k) => {
      switch (k) {
        case 'billNumber': return b.billNumber
        case 'billDate': return new Date(b.billDate).getTime()
        case 'vendorName': return b.vendorName
        case 'items': return b.lines?.length ?? 0
        case 'totalAmount': return b.totalAmount
        case 'paymentStatus': return b.paymentStatus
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
      // auto-select the fresh item on the current line + auto-open the
      // next blank line (same no-"+"-button flow as onItemChange)
      setForm((f) => {
        const lines = f.lines.map((l, i) =>
          i === f.lines.length - 1
            ? { ...l, inventoryItemId: item.id, quantity: 1, unitCost: item.unitCost || Number(newItem.unitCost) || 0 }
            : l)
        if (f.lines.length > 0) lines.push(newLine())
        return { ...f, lines }
      })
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

  // ── Form: line helpers ──
  const updateLine = (idx: number, patch: Partial<FormLine>) =>
    setForm((f) => ({ ...f, lines: f.lines.map((l, i) => (i === idx ? { ...l, ...patch } : l)) }))

  const addLine = () =>
    setForm((f) => ({ ...f, lines: [...f.lines, newLine()] }))

  const removeLine = (idx: number) =>
    setForm((f) => ({ ...f, lines: f.lines.length > 1 ? f.lines.filter((_, i) => i !== idx) : f.lines }))

  const onItemChange = (idx: number, itemId: string) => {
    const item = itemById.get(itemId)
    let unitCost = item?.unitCost ?? 0
    // Contract (MOU): the fixed rate wins over the default unit cost
    const mouRate = contractRates.get(itemId)
    if (mouRate != null) unitCost = mouRate
    // No "+ Add" button anywhere (user request): the moment an item is
    // picked on the LAST line, the table itself opens the next blank
    // line — the user just keeps typing/entering and the row is already
    // there when the cursor moves on from the items field.
    setForm((f) => {
      const lines = f.lines.map((l, i) => (i === idx ? { ...l, inventoryItemId: itemId, unitCost } : l))
      if (itemId && idx === f.lines.length - 1) lines.push(newLine())
      return { ...f, lines }
    })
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
              vatEnabled: l.vatEnabled,
              discountType: l.discountType === 'percent' ? 'percent' : 'amount',
              discountValue: l.discountValue ?? 0,
            }))
          : [newLine()],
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
    toast.success('Purchase held — resume it any time from "View Hold"')
  }, [form, holds, vendors, editId])

  const resumeHold = (hold: PurchaseHold) => {
    // merge over a fresh form so older holds (missing newer fields) work
    setForm({ ...freshForm(), ...hold.form })
    setFormTouched(false)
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

  // ── Form: keyboard line navigation (Enter / Tab → next field / new line) ──
  const focusLineField = (idx: number, field: 'qty' | 'cost' | 'discount') => {
    // the same data-lf exists in the desktop table and the mobile cards —
    // focus whichever one is actually visible
    const els = document.querySelectorAll<HTMLInputElement>(`[data-lf="${idx}:${field}"]`)
    for (const el of els) {
      if (el.offsetParent !== null) {
        el.focus()
        el.select()
        return
      }
    }
    els[0]?.focus()
    els[0]?.select()
  }

  const advanceLine = (idx: number, field: 'qty' | 'cost' | 'discount') => {
    if (field === 'qty') return focusLineField(idx, 'cost')
    if (field === 'cost') return focusLineField(idx, 'discount')
    // from the discount field → open the next line for adding
    const line = form.lines[idx]
    if (!line?.inventoryItemId) return
    if (idx === form.lines.length - 1) {
      // the auto-added trailing blank line usually already exists; only
      // append when this really is the last row (safety net)
      addLine()
      setTimeout(() => focusLineField(form.lines.length, 'qty'), 30)
    } else {
      focusLineField(idx + 1, 'qty')
    }
  }

  const onLineKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, idx: number, field: 'qty' | 'cost' | 'discount') => {
    if (e.key === 'Enter') {
      e.preventDefault()
      advanceLine(idx, field)
    } else if (e.key === 'Tab' && !e.shiftKey && field === 'discount') {
      e.preventDefault()
      advanceLine(idx, field)
    }
  }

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
      <div className="space-y-1.5">
        <Label>Fiscal Year *</Label>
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

    // Store that received the items — with the yellow "+ Add" circle to
    // create a store on the fly (user annotation on the wireframe)
    const storeField = (
      <div className="space-y-1.5">
        <Label>Store</Label>
        <div className="flex items-center gap-1.5">
          <SearchableSelect
            className="min-w-0 flex-1"
            triggerClassName="min-w-0 flex-1"
            options={storeOptionList}
            value={form.store}
            onValueChange={(v) => setForm((f) => ({ ...f, store: v }))}
            placeholder="Type or pick a store…"
            emptyText="No stores yet — use the yellow + to create one"
            allowFreeText
            allowClear
            aria-label="Store that received the items"
          />
          {/* yellow circle "+ Add" — quick-create store */}
          <button
            type="button"
            onClick={() => setStoreOpen(true)}
            aria-label="Add new store"
            title="Add — create a new store"
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-400 text-amber-950 shadow-sm transition-colors hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-amber-400/40 dark:bg-amber-500 dark:text-amber-950"
          >
            <Plus className="size-4" strokeWidth={2.5} />
          </button>
        </div>
      </div>
    )

    // Purchase date — AD (modern calendar) & BS (Nepali calendar)
    const purchaseAdField = (
      <div className="space-y-1.5">
        <Label>Purchase Date (AD) *</Label>
        <AdDateField
          value={form.purchaseDate}
          onChange={onPurchaseDateChange}
          aria-label="Purchase date in AD"
        />
        {formTouched && formDateMissing && <FieldError>Date is required</FieldError>}
      </div>
    )
    const purchaseBsField = (
      <div className="space-y-1.5">
        <Label>Purchase Date (BS)</Label>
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
      <div className="space-y-1.5">
        <Label>Billing Date (AD) *</Label>
        <AdDateField
          value={form.billDate}
          onChange={onBillDateChange}
          aria-label="Billing date in AD"
        />
        {formTouched && formDateMissing && <FieldError>Date is required</FieldError>}
      </div>
    )
    const billBsField = (
      <div className="space-y-1.5">
        <Label>Billing Date (BS)</Label>
        <BsDateField
          miti={form.mitiBS}
          onChange={onMitiChange}
          invalid={mitiInvalid}
          aria-label="Billing miti in Bikram Sambat"
        />
        {mitiInvalid && <FieldError>Valid BS date</FieldError>}
      </div>
    )

    // Vendor — searchable, with the yellow circle "+ Add" (create a new
    // vendor) and the red circle X (remove the selected vendor) — the
    // annotations on the vendor-details wireframe
    const vendorField = (
      <div className="space-y-1.5">
        <Label>Vendor / Suppliers *</Label>
        <div className="flex items-center gap-1.5">
          <SearchableSelect
            className="min-w-0 flex-1"
            triggerClassName="min-w-0 flex-1"
            options={vendorOptions}
            value={form.vendorId}
            onValueChange={onVendorChange}
            placeholder="Type to find a vendor…"
            emptyText="No active vendors — add one with the yellow +"
            aria-label="Select vendor"
          />
          {/* yellow circle "+ Add" — create a new vendor */}
          <button
            type="button"
            onClick={() => setVendorOpen(true)}
            aria-label="Add new vendor"
            title="Add — create a new vendor"
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-400 text-amber-950 shadow-sm transition-colors hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-amber-400/40 dark:bg-amber-500 dark:text-amber-950"
          >
            <Plus className="size-4" strokeWidth={2.5} />
          </button>
          {/* red circle cross — remove the selected vendor */}
          <button
            type="button"
            onClick={() => onVendorChange('')}
            disabled={!form.vendorId}
            aria-label="Remove selected vendor"
            title="Remove — clear the selected vendor"
            className="flex size-8 shrink-0 items-center justify-center rounded-full border border-red-200 bg-red-50 text-red-600 transition-colors hover:bg-red-100 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-red-400/40 disabled:cursor-not-allowed disabled:opacity-40 dark:border-red-900 dark:bg-red-950 dark:text-red-400 dark:hover:bg-red-900"
          >
            <X className="size-4" />
          </button>
        </div>
        {formTouched && formVendorMissing && <FieldError>Vendor is required</FieldError>}
      </div>
    )

    const invoiceField = (
      <div className="space-y-1.5">
        <Label>Invoice No. / Bill No. *</Label>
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
      <div className="space-y-1.5">
        <Label>Payment Mode *</Label>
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
      <div className="space-y-1.5">
        <Label>Contract (MOU)</Label>
        <div className="flex items-center gap-1.5">
          <SearchableSelect
            className="flex-1"
            triggerClassName="flex-1"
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
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button" variant="outline" size="icon" className="size-8 shrink-0"
                disabled={!form.vendorId}
                aria-label="Contract menu — add, edit, hold or suspend"
                title="Contract menu — add, edit, hold or suspend"
              >
                <FileSignature className="size-4" />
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
        {selectedContract?.statusReason && (
          <p className="truncate text-[10px] italic text-muted-foreground" title={`"${selectedContract.statusReason}"`}>
            {selectedContract.status}: &ldquo;{selectedContract.statusReason}&rdquo;
          </p>
        )}
      </div>
    )

    /* ── Contract (MOU) TAB — the contract logic that used to live in
       the Bill-Details dropdown now has its own tab page in the
       Vendor Details column: click a contract to apply its fixed
       rates, create one with the yellow "+" circle, edit / hold /
       suspend / resume from each row's menu, and remove the selection
       with the red cross (user request — replaces the field). ── */
    const vendorName = vendors.find((v) => v.id === form.vendorId)?.name ?? ''
    // plain filter (NOT a hook — this block runs conditionally)
    const vendorContracts = (contractsData?.contracts ?? []).filter((c) => c.vendorId === form.vendorId)
    const mouTab = (
      <div className="space-y-2">
        {!form.vendorId ? (
          <p className="rounded-md bg-muted/40 px-3 py-8 text-center text-xs text-muted-foreground">
            Select a vendor first — their contracts (MOU) appear here.
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-1.5">
              <p className="min-w-0 truncate text-[10px] font-semibold uppercase tracking-wide text-muted-foreground" title={vendorName}>
                {vendorName}
              </p>
              {/* yellow circle "+ Add" — new contract for this vendor */}
              <button
                type="button"
                onClick={() => { setContractEditing(null); setContractFormOpen(true) }}
                aria-label="Add new contract"
                title="Add — create a new contract for this vendor"
                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-amber-400 text-amber-950 shadow-sm transition-colors hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-amber-400/40 dark:bg-amber-500 dark:text-amber-950"
              >
                <Plus className="size-3.5" strokeWidth={2.5} />
              </button>
            </div>
            {vendorContracts.length === 0 ? (
              <p className="rounded-md bg-muted/40 px-3 py-6 text-center text-xs text-muted-foreground">
                No contracts yet — create one with the yellow + button
              </p>
            ) : (
              <ul className="space-y-1.5">
                {vendorContracts.map((c) => {
                  const isSel = c.id === form.contractId
                  return (
                    <li
                      key={c.id}
                      className={cn(
                        'rounded-lg border p-2 transition-colors',
                        isSel
                          ? 'border-cyan-400 bg-cyan-50/60 dark:border-cyan-800 dark:bg-cyan-950/40'
                          : 'border-border hover:bg-muted/40',
                      )}
                    >
                      <div className="flex items-start gap-1">
                        <button
                          type="button"
                          className="min-w-0 flex-1 text-left"
                          onClick={() => onContractChange(isSel ? '' : c.id)}
                          title={isSel ? 'Tap again to remove this contract (manual rates)' : 'Apply this contract\u2019s fixed rates'}
                          aria-pressed={isSel}
                        >
                          <p className="truncate text-xs font-medium">{c.title}</p>
                          <p className="mt-0.5 text-[10px] text-muted-foreground">
                            {c.startDate?.slice(0, 10) ?? '—'} → {c.endDate?.slice(0, 10) ?? '—'} · {c.lines.length} rate{c.lines.length !== 1 ? 's' : ''}
                          </p>
                          {c.status !== 'active' && c.statusReason && (
                            <p className="mt-0.5 truncate text-[10px] italic text-muted-foreground" title={`"${c.statusReason}"`}>
                              {c.status}: &ldquo;{c.statusReason}&rdquo;
                            </p>
                          )}
                        </button>
                        <Badge variant="outline" className={cn('shrink-0 px-1.5 text-[9px] capitalize', CONTRACT_STATUS_BADGE[c.status] ?? '')}>
                          {c.status}
                        </Badge>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button" aria-label={`Contract menu for ${c.title}`}
                              className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
                            >
                              <MoreHorizontal className="size-3.5" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-44">
                            <DropdownMenuItem className="gap-2 text-xs" onClick={() => { setContractEditing(c); setContractFormOpen(true) }}>
                              <Pencil className="size-3.5" /> Edit…
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="gap-2 text-xs"
                              disabled={c.status !== 'active'}
                              onClick={() => setContractStatusAction({ contract: c, action: 'hold' })}
                            >
                              <PauseCircle className="size-3.5 text-amber-500" /> Hold…
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="gap-2 text-xs"
                              disabled={c.status === 'suspended' || c.status === 'held'}
                              onClick={() => setContractStatusAction({ contract: c, action: 'suspend' })}
                            >
                              <Ban className="size-3.5 text-violet-500" /> Suspend…
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="gap-2 text-xs"
                              disabled={c.status !== 'held' && c.status !== 'suspended'}
                              onClick={() => setContractStatusAction({ contract: c, action: 'resume' })}
                            >
                              <PlayCircle className="size-3.5 text-green-600" /> Resume
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
            {selectedContract && (
              <div className="flex items-center justify-between gap-1.5 rounded-md border border-dashed border-border px-2 py-1.5">
                <p className="min-w-0 truncate text-[10px] text-muted-foreground">
                  Applying rates from <span className="font-medium text-foreground">{selectedContract.title}</span>
                </p>
                {/* red circle cross — remove the contract selection */}
                <button
                  type="button"
                  onClick={() => onContractChange('')}
                  aria-label="Remove contract selection"
                  title="Remove — go back to manual rates"
                  className="flex size-6 shrink-0 items-center justify-center rounded-full border border-red-200 bg-red-50 text-red-600 transition-colors hover:bg-red-100 dark:border-red-900 dark:bg-red-950 dark:text-red-400 dark:hover:bg-red-900"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            )}
          </>
        )}
      </div>
    )

    /* ── Purchase Items — full width card with the Total Amount box and
       the Department / Branch field below the table ── */
    const purchaseItemsCard = (
        <Card className="p-2.5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Purchase Items</h3>
            <Badge variant="secondary" className="text-[11px]">{form.lines.length} line{form.lines.length !== 1 ? 's' : ''}</Badge>
          </div>

          {/* Desktop table — larger field boxes (user request) so the
              entered data is easier to see while typing */}
          <div className="hidden sm:block">
            <div className="max-h-[46vh] overflow-auto rounded-lg border border-border">
              <Table className="table-fixed">
                <TableHeader className="sticky top-0 z-10 bg-background">
                  <TableRow>
                    <TableHead className="w-[36px] text-xs">Sn</TableHead>
                    <TableHead className="text-xs">Items</TableHead>
                    <TableHead className="w-[96px] text-xs">Quantity</TableHead>
                    <TableHead className="w-[52px] text-xs">Unit</TableHead>
                    <TableHead className="w-[122px] text-xs">Unit Cost</TableHead>
                    <TableHead className="w-[72px] text-center text-xs">VAT 13%</TableHead>
                    <TableHead className="w-[124px] text-xs">Discount</TableHead>
                    <TableHead className="w-[100px] text-right text-xs">Amount</TableHead>
                    <TableHead className="w-[40px]" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {form.lines.map((line, idx) => {
                    const item = itemById.get(line.inventoryItemId)
                    const computed = lineComputeds[idx]
                    const mouRate = contractRates.get(line.inventoryItemId)
                    const isMouRate = mouRate != null && line.unitCost === mouRate
                    const bad = formTouched && line.inventoryItemId && (Number(line.quantity) || 0) <= 0
                    return (
                      <TableRow key={line.key} className={cn('transition-colors hover:bg-muted/40', bad && 'bg-red-50/50 dark:bg-red-950/20')}>
                        <TableCell className="text-xs text-muted-foreground">{idx + 1}</TableCell>
                        <TableCell>
                          <SearchableSelect
                            options={itemOptions}
                            value={line.inventoryItemId}
                            onValueChange={(v) => onItemChange(idx, v)}
                            placeholder="Type to find an item…"
                            searchPlaceholder="Search item by name / category…"
                            emptyText="No item matches"
                            triggerClassName="h-8"
                            footerLabel="+  Create new item…"
                            onFooterSelect={() => setNewItemOpen(true)}
                            aria-label={`Item for line ${idx + 1}`}
                          />
                          {item && (
                            <p className="mt-1 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                              <span>in stock: {item.currentStock} {item.unit}</span>
                              {isMouRate && (
                                <Badge variant="outline" className="gap-0.5 border-cyan-300 bg-cyan-50 px-1 py-0 text-[9px] text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300">
                                  <FileSignature className="size-2.5" /> MOU rate
                                </Badge>
                              )}
                            </p>
                          )}
                        </TableCell>
                        <TableCell>
                          <Input
                            type="number" min={0} step={0.01}
                            className="h-9 w-full min-w-0 px-2 text-[13px]" data-lf={`${idx}:qty`}
                            value={line.quantity || ''}
                            onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })}
                            onKeyDown={(e) => onLineKeyDown(e, idx, 'qty')}
                          />
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{item?.unit ?? '—'}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-0.5">
                            <Input
                              type="number" min={0} step={0.01}
                              className="h-9 min-w-0 flex-1 px-2 text-[13px]" data-lf={`${idx}:cost`}
                              value={line.unitCost || ''}
                              onChange={(e) => updateLine(idx, { unitCost: Number(e.target.value) })}
                              onKeyDown={(e) => onLineKeyDown(e, idx, 'cost')}
                            />
                            {/* "i" — previous unit costs per date, with the company */}
                            <UnitCostInfoButton item={item} history={unitCostHistory.get(line.inventoryItemId) ?? []} />
                          </div>
                        </TableCell>
                        <TableCell className="text-center">
                          <button
                            type="button" role="switch" aria-checked={line.vatEnabled}
                            aria-label={`VAT 13% for line ${idx + 1}`}
                            onClick={() => updateLine(idx, { vatEnabled: !line.vatEnabled })}
                            className={cn(
                              'inline-flex h-8 items-center rounded-md border px-2 text-[11px] font-semibold transition-colors',
                              line.vatEnabled
                                ? 'border-cyan-400 bg-cyan-50 text-cyan-700 hover:bg-cyan-100 dark:border-cyan-700 dark:bg-cyan-950 dark:text-cyan-300'
                                : 'border-input text-muted-foreground hover:bg-muted/50',
                            )}
                          >
                            13%
                          </button>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-label={`Discount type for line ${idx + 1}`}
                              title={line.discountType === 'amount' ? 'Discount by amount (Rs.)' : 'Discount by percent (%)'}
                              onClick={() => updateLine(idx, { discountType: line.discountType === 'amount' ? 'percent' : 'amount' })}
                              className="h-9 w-10 shrink-0 rounded-md border border-input text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-muted/50"
                            >
                              {line.discountType === 'amount' ? 'Rs' : '%'}
                            </button>
                            <Input
                              type="number" min={0} step={0.01}
                              className="h-9 w-full min-w-0 px-2 text-[13px]" data-lf={`${idx}:discount`}
                              value={line.discountValue || ''}
                              onChange={(e) => updateLine(idx, { discountValue: Number(e.target.value) })}
                              onKeyDown={(e) => onLineKeyDown(e, idx, 'discount')}
                              aria-label={`Discount for line ${idx + 1}`}
                            />
                          </div>
                        </TableCell>
                        <TableCell className="text-right text-[13px] font-semibold">
                          {formatNPR(computed?.net ?? 0)}
                        </TableCell>
                        <TableCell className="p-0 text-center">
                          <Button
                            variant="ghost" size="icon" className="size-7 text-red-500 hover:text-red-600"
                            onClick={() => removeLine(idx)}
                            disabled={form.lines.length <= 1}
                            aria-label="Remove line"
                          >
                            <MinusCircle className="size-3.5" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          </div>

          {/* Mobile cards */}
          <div className="space-y-2 sm:hidden">
            {form.lines.map((line, idx) => {
              const item = itemById.get(line.inventoryItemId)
              const computed = lineComputeds[idx]
              const mouRate = contractRates.get(line.inventoryItemId)
              const isMouRate = mouRate != null && line.unitCost === mouRate
              return (
                <div key={line.key} className="space-y-2 rounded-lg border border-border p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold text-muted-foreground">#{idx + 1}</span>
                    <SearchableSelect
                      className="flex-1"
                      options={itemOptions}
                      value={line.inventoryItemId}
                      onValueChange={(v) => onItemChange(idx, v)}
                      placeholder="Type to find an item…"
                      searchPlaceholder="Search item…"
                      emptyText="No item matches"
                      triggerClassName="h-8 flex-1"
                      footerLabel="+  Create new item…"
                      onFooterSelect={() => setNewItemOpen(true)}
                      aria-label={`Item for line ${idx + 1}`}
                    />
                    <Button variant="ghost" size="icon" className="size-7 shrink-0 text-red-500" onClick={() => removeLine(idx)} disabled={form.lines.length <= 1} aria-label="Remove line">
                      <MinusCircle className="size-3.5" />
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label className="text-[10px] text-muted-foreground">Qty{item ? ` (${item.unit})` : ''}</Label>
                      <Input
                        type="number" min={0} step={0.01} className="h-9 text-[13px]" data-lf={`${idx}:qty`}
                        value={line.quantity || ''} onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })}
                        onKeyDown={(e) => onLineKeyDown(e, idx, 'qty')}
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between">
                        <Label className="text-[10px] text-muted-foreground">Unit Cost</Label>
                        {/* "i" — previous unit costs per date, with the company */}
                        <UnitCostInfoButton item={item} history={unitCostHistory.get(line.inventoryItemId) ?? []} />
                      </div>
                      <Input
                        type="number" min={0} step={0.01} className="h-9 text-[13px]" data-lf={`${idx}:cost`}
                        value={line.unitCost || ''} onChange={(e) => updateLine(idx, { unitCost: Number(e.target.value) })}
                        onKeyDown={(e) => onLineKeyDown(e, idx, 'cost')}
                      />
                    </div>
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="button" role="switch" aria-checked={line.vatEnabled}
                      aria-label={`VAT 13% for line ${idx + 1}`}
                      onClick={() => updateLine(idx, { vatEnabled: !line.vatEnabled })}
                      className={cn(
                        'h-9 shrink-0 rounded-md border px-2.5 text-[11px] font-semibold transition-colors',
                        line.vatEnabled
                          ? 'border-cyan-400 bg-cyan-50 text-cyan-700 dark:border-cyan-700 dark:bg-cyan-950 dark:text-cyan-300'
                          : 'border-input text-muted-foreground',
                      )}
                    >
                      VAT 13%
                    </button>
                    <div className="flex flex-1 items-center gap-1">
                      <button
                        type="button" aria-label="Discount type"
                        onClick={() => updateLine(idx, { discountType: line.discountType === 'amount' ? 'percent' : 'amount' })}
                        className="h-9 w-10 shrink-0 rounded-md border border-input text-[11px] font-semibold text-muted-foreground"
                      >
                        {line.discountType === 'amount' ? 'Rs' : '%'}
                      </button>
                      <Input
                        type="number" min={0} step={0.01} className="h-9 text-[13px]" data-lf={`${idx}:discount`}
                        value={line.discountValue || ''} onChange={(e) => updateLine(idx, { discountValue: Number(e.target.value) })}
                        onKeyDown={(e) => onLineKeyDown(e, idx, 'discount')}
                        aria-label={`Discount for line ${idx + 1}`}
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    {isMouRate && (
                      <Badge variant="outline" className="gap-1 border-cyan-300 bg-cyan-50 px-1.5 text-[9px] text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300">
                        <FileSignature className="size-2.5" /> MOU rate
                      </Badge>
                    )}
                    <span className="ml-auto font-semibold">{formatNPR(computed?.net ?? 0)}</span>
                  </div>
                </div>
              )
            })}
            {/* No "+ Add Item Line" button (user request) — picking an
                item on the last card auto-opens the next blank one. */}
          </div>

          {formTouched && formLinesInvalid && (
            <p className="mt-2"><FieldError>Add at least one item and a quantity greater than 0</FieldError></p>
          )}

          {/* Total Amount box (after all line discounts), then the
              Department / Branch field right after it — when filled the
              purchase auto-posts a voucher for this department */}
          <div className="mt-3 space-y-2.5 border-t border-border pt-3">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <div className="flex items-baseline gap-2 rounded-lg border border-border bg-muted/50 px-3 py-1.5">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Total Amount</span>
                <span className="text-base font-bold text-cyan-700 dark:text-cyan-400">{formatNPR(subtotal)}</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Label className="shrink-0 text-xs">Department / Branch</Label>
              <SearchableSelect
                className="min-w-0 flex-1 sm:max-w-xs"
                triggerClassName="h-8"
                options={departmentOptions}
                value={form.department}
                onValueChange={(v) => setForm((f) => ({ ...f, department: v }))}
                placeholder="Select department / branch…"
                searchPlaceholder="Search department…"
                emptyText="No departments found"
                allowClear
                aria-label="Department or branch for voucher posting"
              />
            </div>
          </div>
        </Card>
    )

    /* ── Items Description — every added item with VAT + the overall
       discount ── */
    const itemsDescriptionCard = (
        <Card className="p-2.5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Items Description</h3>
            <Badge variant="secondary" className="text-[11px]">{filledLines.length} item{filledLines.length !== 1 ? 's' : ''}</Badge>
          </div>
          {filledLines.length === 0 ? (
            <p className="rounded-md bg-muted/40 px-3 py-6 text-center text-xs text-muted-foreground">
              Items added in the Purchase Items table appear here
            </p>
          ) : (
            <ul className="grid gap-x-6 gap-y-2.5 lg:grid-cols-2 lg:divide-y-0 divide-y divide-border">
              {lineComputeds.filter((c) => c.line.inventoryItemId).map((c, i) => {
                const item = itemById.get(c.line.inventoryItemId)
                const vatAmt = c.line.vatEnabled ? c.net * VAT_RATE : 0
                const mouRate = contractRates.get(c.line.inventoryItemId)
                return (
                  <li key={c.line.inventoryItemId + i} className="py-1 lg:py-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium">
                          <span className="mr-1 text-muted-foreground">{i + 1}.</span>
                          {item?.name ?? '—'}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                          {c.line.quantity} {item?.unit ?? ''} × {formatNPR(c.line.unitCost)}
                          {c.discount > 0 && <span className="text-red-600">−{formatNPR(c.discount)}</span>}
                          {c.line.vatEnabled ? (
                            <span className="rounded-sm border border-cyan-300 bg-cyan-50 px-1 text-[9px] font-semibold text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300">VAT 13%</span>
                          ) : (
                            <span className="text-muted-foreground">(non-taxable)</span>
                          )}
                          {mouRate != null && c.line.unitCost === mouRate && (
                            <span className="inline-flex items-center gap-0.5 rounded-sm border border-cyan-300 bg-cyan-50 px-1 text-[9px] font-semibold text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300">
                              <FileSignature className="size-2.5" /> MOU
                            </span>
                          )}
                        </p>
                      </div>
                      <p className="shrink-0 text-right text-xs">
                        <span className="font-semibold">{formatNPR(c.net)}</span>
                        {c.line.vatEnabled && (
                          <span className="block text-[10px] text-muted-foreground">+{formatNPR(vatAmt)} VAT</span>
                        )}
                      </p>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}

          {/* Overall discount (amount or percent) */}
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <Label className="text-xs">Overall Discount</Label>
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
              className="h-7 w-24 text-xs"
              value={form.overallDiscountValue || ''}
              onChange={(e) => setForm((f) => ({ ...f, overallDiscountValue: Number(e.target.value) }))}
              aria-label="Overall discount value"
            />
            {overallDiscount > 0 && (
              <span className="text-[11px] text-muted-foreground">= {formatNPR(overallDiscount)}</span>
            )}
          </div>
        </Card>
    )

    /* ── Bottom area — LEFT: Attachment with the Note box BELOW it ·
       RIGHT: Billing Summary (same arrangement in both layouts; the
       sidebar layout opens the two columns one breakpoint later since
       its content column is already narrower) ── */
    const bottomArea = (
        <div className={cn('grid gap-2', classicLayout ? 'lg:grid-cols-2' : 'xl:grid-cols-2')}>
          <div className="space-y-1.5">
            {/* Attachment — click or drag & drop (≤ 1 MB) */}
            <Card className="p-2.5">
              <div className="space-y-1.5">
                <Label>Attachment <span className="text-[10px] font-normal text-muted-foreground">(bill scan / photo, ≤ 1 MB)</span></Label>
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
                      'flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-dashed px-3 py-3 text-xs transition-colors',
                      dragOver
                        ? 'border-cyan-500 bg-cyan-50 text-cyan-700 dark:bg-cyan-950/40 dark:text-cyan-300'
                        : 'border-border text-muted-foreground hover:border-cyan-400 hover:bg-cyan-50/40 hover:text-cyan-700 dark:hover:bg-cyan-950/20',
                    )}
                  >
                    <Upload className="size-3.5" />
                    Drag &amp; drop a file here, or click to attach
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
            <Card className="p-2.5">
              <div className="space-y-1.5">
                <Label>Note <span className="text-[10px] font-normal text-muted-foreground">(any related purchase description)</span></Label>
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

          {/* Billing Summary */}
          <Card className="p-2.5">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Billing Summary</h3>
            <div className="space-y-2.5">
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
              <div className="flex items-center justify-between border-t border-border pt-2.5">
                <span className="text-xs font-semibold">Grand Total</span>
                <span className="text-base font-bold text-cyan-700 dark:text-cyan-400">{formatNPR(grandTotal)}</span>
              </div>

              <div className="rounded-md bg-muted/50 p-2">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Amount in Words</p>
                <p className="text-[11px] italic leading-snug">{amountInWords(grandTotal)}</p>
              </div>
            </div>
          </Card>
        </div>
    )

    /* ── Save actions (bottom right, with shortcuts) ── */
    const saveRow = (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-2.5">
          <Button
            type="button" variant="outline" className="h-9 gap-1.5 px-2 text-xs"
            onClick={holdPurchase}
            title="Hold this draft (Alt+H)"
          >
            <PauseCircle className="size-4 shrink-0" /> Hold
            <kbd className="pointer-events-none ml-auto hidden rounded border border-black/15 bg-black/5 px-1 font-mono text-[9px] text-current dark:border-white/25 dark:bg-white/10 sm:inline">Alt+H</kbd>
          </Button>
          <Button
            type="button" variant="outline" className="h-9 gap-1.5 px-2 text-xs"
            onClick={() => setHoldsOpen(true)}
            title="View held drafts (Alt+V)"
          >
            <FolderOpen className="size-4 shrink-0" /> View Hold{holds.length > 0 ? ` (${holds.length})` : ''}
            <kbd className="pointer-events-none ml-auto hidden rounded border border-black/15 bg-black/5 px-1 font-mono text-[9px] text-current dark:border-white/25 dark:bg-white/10 sm:inline">Alt+V</kbd>
          </Button>
          <Button
            className="h-9 gap-1.5 px-2 text-xs" disabled={saveMutation.isPending}
            onClick={() => submitPurchase('save')}
            title="Save purchase (Ctrl+S)"
          >
            <Save className="size-4 shrink-0" /> {saveMutation.isPending ? 'Saving…' : editId ? 'Update' : 'Save'}
            <kbd className="pointer-events-none ml-auto hidden rounded border border-black/15 bg-black/5 px-1 font-mono text-[9px] text-current dark:border-white/25 dark:bg-white/10 sm:inline">Ctrl+S</kbd>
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
    )

    /** Right-column content — identical in both layouts. */
    const mainContent = (
      <>
        {purchaseItemsCard}
        {itemsDescriptionCard}
        {bottomArea}
        {saveRow}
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
                contract (MOU) */}
            <Card className="p-2.5">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Vendor Details</h3>
              <div className="grid gap-x-3 gap-y-2.5 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
                {fyField}
                {storeField}
                {purchaseAdField}
                {purchaseBsField}
                {billAdField}
                {billBsField}
              </div>
              <div className="mt-2.5 grid gap-x-3 gap-y-2.5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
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
                a narrow (~250px) sticky LEFT column that is TABBED —
                "Vendor" (all bill/vendor fields stacked vertically) and
                "Contract (MOU)" (the contract logic replaced out of
                Bill Details into its own tab page) — and the Purchase
                Items → Items Description → Attachment + Note / Billing
                Summary → save actions filling the RIGHT column ── */}
            <div className="grid items-start gap-1.5 lg:grid-cols-[250px_minmax(0,1fr)]">
              {/* LEFT — Vendor Details (narrow sticky column with two
                  tabs: Vendor · Contract (MOU)) */}
              <Card className="p-2.5 lg:sticky lg:top-1.5 lg:max-h-[calc(100vh-4.5rem)] lg:overflow-y-auto">
                <Tabs value={vendorTab} onValueChange={(v) => setVendorTab(v === 'mou' ? 'mou' : 'vendor')}>
                  <TabsList className="grid h-7 w-full grid-cols-2 p-0.5">
                    <TabsTrigger value="vendor" className="gap-1 text-[10px]">
                      <Building2 className="size-3" /> Vendor
                    </TabsTrigger>
                    <TabsTrigger value="mou" className="gap-1 text-[10px]">
                      <FileSignature className="size-3" /> Contract (MOU)
                    </TabsTrigger>
                  </TabsList>
                  <TabsContent value="vendor" className="mt-2 space-y-2">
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
                  </TabsContent>
                  <TabsContent value="mou" className="mt-2">
                    {mouTab}
                  </TabsContent>
                </Tabs>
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
            headers={['Bill No', 'Date (AD)', 'Miti (BS)', 'Fiscal Year', 'Vendor', 'Invoice', 'Store', 'Department', 'Items', 'Subtotal', 'Discount', 'VAT 13%', 'Total', 'Payment', 'Mode', 'Status']}
            rows={sortedBills.map((b) => [
              b.billNumber,
              new Date(b.billDate).toLocaleDateString('en-GB'),
              b.mitiBS ?? '',
              b.fiscalYear ?? '',
              b.vendorName,
              b.invoiceNumber ?? '',
              b.store ?? '',
              b.department ?? '',
              b.lines?.length ?? 0,
              b.subtotal, b.discountAmount, b.taxAmount, b.totalAmount,
              b.paymentStatus, b.paymentMethod ?? '', b.status,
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

      {/* Bills table — actions live in the per-row menu (no row click) */}
      <Card className="py-0">
        <CardContent className="p-0">
          <Table scrollClassName="max-h-[500px] overflow-y-auto">
            <SortProvider value={sort}>
              <TableHeader className="sticky top-0 z-10">
                <TableRow>
                  <SortHeader k="billNumber">Bill No.</SortHeader>
                  <SortHeader k="billDate">Date</SortHeader>
                  <SortHeader k="vendorName" className="hidden md:table-cell">Vendor</SortHeader>
                  <SortHeader k="items" align="center">Items</SortHeader>
                  <SortHeader k="totalAmount" align="right">Total</SortHeader>
                  <SortHeader k="paymentStatus" className="hidden sm:table-cell">Payment</SortHeader>
                  <TableHead className="w-[60px] text-center">Actions</TableHead>
                </TableRow>
              </TableHeader>
            </SortProvider>
            <TableBody>
              {isError ? (
                <TableRow>
                  <TableCell colSpan={7}>
                    <ErrorState message={(error as Error)?.message} onRetry={() => void refetch()} retryLabel="Reload purchase bills" />
                  </TableCell>
                </TableRow>
              ) : isLoading ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-4">
                    <LoadingState variant="table" rows={8} columns={6} />
                  </TableCell>
                </TableRow>
              ) : filteredBills.length === 0 ? (
                (searchQuery || filterVendor || filterPayment || dateFrom || dateTo) ? (
                  <TableRow>
                    <TableCell colSpan={7}>
                      <NoResultsState
                        query={searchQuery || undefined}
                        searchLabel="purchase bills"
                        onClear={() => { setSearchInput(''); setFilterVendor(''); setFilterPayment(''); setDateFrom(''); setDateTo('') }}
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  <TableRow>
                    <TableCell colSpan={7}>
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
                pg.slice(sortedBills).map((bill) => (
                  <TableRow key={bill.id} className="transition-colors hover:bg-muted/40">
                    <TableCell>
                      <p className="font-medium">{bill.billNumber}</p>
                      {bill.invoiceNumber && <p className="text-[10px] text-muted-foreground">Inv: {bill.invoiceNumber}</p>}
                      {bill.store && <p className="text-[10px] text-muted-foreground">{bill.store}</p>}
                      {bill.attachment && <p className="mt-0.5 flex items-center gap-0.5 text-[10px] text-muted-foreground"><Paperclip className="size-2.5" /> attached</p>}
                    </TableCell>
                    <TableCell className="text-xs">
                      <p>{new Date(bill.billDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
                      {bill.mitiBS && <p className="text-[10px] text-muted-foreground">{bill.mitiBS} BS</p>}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <p className="text-xs font-medium">{bill.vendorName}</p>
                      {bill.vendor?.phone && <p className="text-[10px] text-muted-foreground">{bill.vendor.phone}</p>}
                    </TableCell>
                    <TableCell className="text-center text-xs">{bill.lines?.length ?? 0}</TableCell>
                    <TableCell className="text-right text-xs font-semibold">{formatNPR(bill.totalAmount)}</TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <Badge variant="outline" className={cn('text-[11px] capitalize', PAYMENT_BADGE[bill.paymentStatus] ?? '')}>
                        {bill.paymentStatus}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-center">
                        {/* Action menu — View (new tab) / Edit / Print / Attachment / Delete */}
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
                ))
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
