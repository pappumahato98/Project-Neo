'use client'

/*
 * Purchase Sheet — direct vendor purchase bills (no PO needed).
 *
 *  • List of previous purchase bill entries with a per-row action menu
 *    (View / Print / Delete) — sortable, filterable, paginated, exportable.
 *  • "Add New Purchase" — a full-form page (module tabs hide while open):
 *      – Bill Details: fiscal year, AD date with Miti (BS) auto-sync
 *        (bidirectional), vendor, invoice no., payment mode with "+"
 *        (Cash / Credit / Bank / Wallet / custom ledgers), With Contract
 *        (MOU) fixed-rate auto-fill, payment status, received by.
 *      – Items Received: sn, item, qty, auto unit, unit cost, VAT 13%
 *        per-line toggle, per-line discount (amount or %). Enter/Tab on a
 *        line opens the next line for adding.
 *      – Items Description: all added items with VAT, overall discount
 *        (amount or %) and a note section.
 *      – Billing Summary: subtotal, discount, non-taxable, vatable,
 *        VAT 13%, grand total + amount in words (also on hardcopy print).
 *      – Saving: attachment (≤ 1 MB) with view/remove badge, and one row
 *        of Hold / View Hold / Save / Save + New with keyboard shortcuts.
 *  • After every successful save a print popup ALWAYS appears with two
 *    print options: Normal Print (80mm slip) and Detailed Print (A4/A5
 *    full-page bill with amount-in-words and signature lines).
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
import { Switch } from '@/components/ui/switch'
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
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  Search, Plus, X, MoreHorizontal, Eye, Printer, Trash2, ArrowLeft, ReceiptText,
  ShoppingCart, CalendarDays, Wallet, FileWarning, MinusCircle, PackagePlus, CheckCircle2,
  PauseCircle, FolderOpen, Paperclip, FileSignature, Save, FilePlus2,
} from 'lucide-react'
import { EmptyState, ErrorState, LoadingState, NoResultsState, FieldError } from '@/components/shared/states'
import {
  SortProvider, SortHeader, useTableSort, sortRows,
  usePagination, PaginationBar, ExportButton, FilterChip, ClearFiltersButton, useDebounced,
} from './inventory-table'
import { printHtml } from '@/lib/print'
import {
  buildPurchaseBillNormalHtml, buildPurchaseBillDetailedHtml, amountInWords,
  type PurchaseBillPrintData,
} from './purchase-print'
import { usePropertyStore } from '@/lib/store'
import { useInventoryUiStore } from './inventory-ui'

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
  notes: string | null
  status: string
  withContract?: boolean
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
  notes: string | null
  lines: { id: string; inventoryItemId: string; itemName: string; unit: string | null; rate: number }[]
}

const PAYMENT_STATUSES = ['paid', 'unpaid', 'partial'] as const

const PAYMENT_BADGE: Record<string, string> = {
  paid: 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300',
  unpaid: 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300',
  partial: 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300',
}

// ── Nepali fiscal year / Miti (BS) helpers ───────────────────
const pad2 = (v: number) => String(v).padStart(2, '0')

/** Nepali fiscal year (Shrawan 1 → Ashadh end): "2083/84" */
function fiscalYearOf(date: Date): string {
  const bs = adToBS(date)
  const startYear = bs.month >= 4 ? bs.year : bs.year - 1
  return `${startYear}/${pad2((startYear + 1) % 100)}`
}

const FY_OPTIONS: string[] = (() => {
  const currentStart = parseInt(fiscalYearOf(new Date()).split('/')[0], 10)
  const opts: string[] = []
  for (let y = currentStart - 4; y <= currentStart + 2; y++) {
    opts.push(`${y}/${pad2((y + 1) % 100)}`)
  }
  return opts
})()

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

interface PurchaseFormState {
  fiscalYear: string
  billDate: string
  mitiBS: string
  vendorId: string
  invoiceNumber: string
  paymentMode: string
  paymentStatus: string
  receivedBy: string
  withContract: boolean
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
    billDate: today,
    mitiBS: adToMitiString(today),
    vendorId: '',
    invoiceNumber: '',
    paymentMode: 'Cash',
    paymentStatus: 'paid',
    receivedBy: '',
    withContract: false,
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

const VAT_RATE = 0.13
const MAX_ATTACHMENT_BYTES = 1024 * 1024 // 1 MB
const HOLDS_KEY = 'neo-purchase-holds-v1'

interface PurchaseHold {
  id: string
  savedAt: string
  label: string
  form: PurchaseFormState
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
    mitiBS: bill.mitiBS ?? null,
    fiscalYear: bill.fiscalYear ?? null,
    receivedBy: bill.receivedBy,
    paymentStatus: bill.paymentStatus,
    paymentMethod: bill.paymentMethod,
    notes: bill.notes,
    lines: bill.lines?.map((l) => ({
      itemName: l.itemName,
      quantity: l.quantity,
      unit: l.unit,
      unitCost: l.unitCost,
      amount: l.amount,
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

/** Open a base64 data URL in a new tab (via blob — direct data: navigation is blocked). */
async function openDataUrl(data: string) {
  const res = await fetch(data)
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  window.open(url, '_blank')
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

// ═════════════════════════════════════════════════════════════
// Purchase Sheet View
// ═════════════════════════════════════════════════════════════
export function PurchaseSheetView() {
  const activeProperty = usePropertyStore((s) => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const setPurchaseFormOpen = useInventoryUiStore((s) => s.setPurchaseFormOpen)

  // list | form (full-form "Add New Purchase" page — module tabs hide)
  const [mode, setMode] = useState<'list' | 'form'>('list')

  // Tell the module shell to hide its sub-tabs while the form is open
  useEffect(() => {
    setPurchaseFormOpen(mode === 'form')
    return () => setPurchaseFormOpen(false)
  }, [mode, setPurchaseFormOpen])

  // ── List state ──
  const [searchInput, setSearchInput] = useState('')
  const searchQuery = useDebounced(searchInput, 200)
  const [filterVendor, setFilterVendor] = useState('')
  const [filterPayment, setFilterPayment] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')

  const [viewBill, setViewBill] = useState<PurchaseBill | null>(null)
  const [printBill, setPrintBill] = useState<PurchaseBill | null>(null)
  const [printFromSave, setPrintFromSave] = useState(false)
  const [deleteBill, setDeleteBill] = useState<PurchaseBill | null>(null)

  // ── Form state ──
  const [form, setForm] = useState<PurchaseFormState>(() => freshForm())
  const [formTouched, setFormTouched] = useState(false)
  const [newItemOpen, setNewItemOpen] = useState(false)
  const [newItem, setNewItem] = useState(EMPTY_NEW_ITEM)
  const [payModeOpen, setPayModeOpen] = useState(false)
  const [newPayMode, setNewPayMode] = useState({ name: '', kind: 'ledger' })
  const [holdsOpen, setHoldsOpen] = useState(false)
  const [holds, setHolds] = useState<PurchaseHold[]>([])
  const saveActionRef = useRef<'save' | 'new'>('save')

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

  const bills = useMemo(() => data?.bills ?? [], [data])
  const vendors = useMemo(() => (vendorsData?.vendors ?? []).filter((v) => v.status === 'active'), [vendorsData])
  const inventoryItems = useMemo(() => (inventoryData?.items ?? []).filter((i) => i.active), [inventoryData])
  const itemCategories = useMemo(() => inventoryData?.categories ?? [], [inventoryData])
  const paymentModes = useMemo(() => payModesData?.modes ?? [], [payModesData])
  const activeContracts = useMemo(
    () => (contractsData?.contracts ?? []).filter((c) => c.status === 'active' && c.vendorId === form.vendorId),
    [contractsData, form.vendorId],
  )

  const itemById = useMemo(() => {
    const m = new Map<string, InventoryItemRef>()
    inventoryItems.forEach((i) => m.set(i.id, i))
    return m
  }, [inventoryItems])

  /** Contract (MOU) rate map for the selected contract */
  const contractRates = useMemo(() => {
    const m = new Map<string, number>()
    if (!form.withContract || !form.contractId) return m
    const c = (contractsData?.contracts ?? []).find((x) => x.id === form.contractId)
    c?.lines.forEach((l) => m.set(l.inventoryItemId, l.rate))
    return m
  }, [contractsData, form.withContract, form.contractId])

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
    mutationFn: async (body: PurchaseFormState) => apiFetch<{ bill: PurchaseBill }>('/api/inventory/purchase-bills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vendorId: body.vendorId,
        invoiceNumber: body.invoiceNumber,
        billDate: body.billDate,
        mitiBS: body.mitiBS,
        fiscalYear: body.fiscalYear,
        receivedBy: body.receivedBy,
        paymentStatus: body.paymentStatus,
        paymentMode: body.paymentMode,
        withContract: body.withContract,
        contractId: body.withContract ? body.contractId : null,
        overallDiscountType: body.overallDiscountType,
        overallDiscountValue: body.overallDiscountValue,
        notes: body.notes,
        attachment: body.attachment,
        lines: body.lines
          .filter((l) => l.inventoryItemId)
          .map((l) => ({
            inventoryItemId: l.inventoryItemId,
            quantity: l.quantity,
            unitCost: l.unitCost,
            vatEnabled: l.vatEnabled,
            discountType: l.discountType,
            discountValue: l.discountValue,
          })),
      }),
    }),
    onSuccess: ({ bill }) => {
      void queryClient.invalidateQueries({ queryKey: ['purchase-bills', pid] })
      void queryClient.invalidateQueries({ queryKey: ['inventory', pid] })
      void queryClient.invalidateQueries({ queryKey: ['stock-movements', pid] })
      void queryClient.invalidateQueries({ queryKey: ['vendors', pid] })
      toast.success(`Purchase ${bill.billNumber} saved`)
      const action = saveActionRef.current
      if (action === 'new') {
        // stay on the form, ready for the next bill (vendor / payment mode kept)
        setForm(freshForm({ vendorId: form.vendorId, paymentMode: form.paymentMode }))
      } else {
        setForm(freshForm())
        setMode('list')
      }
      setFormTouched(false)
      // ALWAYS show the print popup after a successful save
      setPrintFromSave(true)
      setPrintBill(bill)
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
        location: '',
        barcode: '',
        active: true,
      }),
    }),
    onSuccess: ({ item }) => {
      void queryClient.invalidateQueries({ queryKey: ['inventory', pid] })
      toast.success(`Item "${item.name}" created`)
      // auto-select the fresh item on the current line
      setForm((f) => ({
        ...f,
        lines: f.lines.map((l, i) =>
          i === f.lines.length - 1
            ? { ...l, inventoryItemId: item.id, quantity: 1, unitCost: item.unitCost || Number(newItem.unitCost) || 0 }
            : l),
      }))
      setNewItem(EMPTY_NEW_ITEM)
      setNewItemOpen(false)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to create item'),
  })

  const createPayModeMutation = useMutation({
    mutationFn: async () => apiFetch<{ mode: PaymentModeRef }>('/api/payment-modes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newPayMode.name.trim(), kind: newPayMode.kind }),
    }),
    onSuccess: ({ mode: m }) => {
      void queryClient.invalidateQueries({ queryKey: ['payment-modes', pid] })
      toast.success(`Payment mode "${m.name}" added`)
      setForm((f) => ({ ...f, paymentMode: m.name }))
      setNewPayMode({ name: '', kind: 'ledger' })
      setPayModeOpen(false)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to add payment mode'),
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
    // With Contract (MOU): the fixed rate wins over the default unit cost
    const mouRate = contractRates.get(itemId)
    if (form.withContract && mouRate != null) unitCost = mouRate
    updateLine(idx, { inventoryItemId: itemId, unitCost })
  }

  const onVendorChange = (vendorId: string) =>
    setForm((f) => ({ ...f, vendorId, contractId: '' })) // contracts are vendor-scoped

  const onContractToggle = (withContract: boolean) =>
    setForm((f) => ({ ...f, withContract, contractId: withContract ? f.contractId : '' }))

  const onContractChange = (contractId: string) => {
    const c = (contractsData?.contracts ?? []).find((x) => x.id === contractId)
    const rates = new Map(c?.lines.map((l) => [l.inventoryItemId, l.rate]) ?? [])
    setForm((f) => ({
      ...f,
      contractId,
      // auto re-rate existing lines from the new contract
      lines: rates.size > 0
        ? f.lines.map((l) => (rates.has(l.inventoryItemId) ? { ...l, unitCost: rates.get(l.inventoryItemId)! } : l))
        : f.lines,
    }))
  }

  // ── Form: AD ↔ BS bidirectional sync ──
  const onBillDateChange = (adDate: string) =>
    setForm((f) => ({ ...f, billDate: adDate, mitiBS: adToMitiString(adDate) }))

  const onMitiChange = (miti: string) => {
    const ad = mitiToAdString(miti)
    setForm((f) => ({ ...f, mitiBS: miti, ...(ad ? { billDate: ad } : {}) }))
  }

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

  // ── Form: validation ──
  const formVendorMissing = !form.vendorId
  const formInvoiceMissing = !form.invoiceNumber.trim()
  const formModeMissing = !form.paymentMode
  const formFyMissing = !form.fiscalYear
  const formDateMissing = !form.billDate
  const formMitiInvalid = mitiInvalid
  const formLinesInvalid = form.lines.length === 0 || form.lines.some((l) =>
    !l.inventoryItemId || (Number(l.quantity) || 0) <= 0 || (Number(l.unitCost) || 0) < 0)
  const formValid = !formVendorMissing && !formInvoiceMissing && !formModeMissing
    && !formFyMissing && !formDateMissing && !formMitiInvalid && !formLinesInvalid

  const startNewPurchase = () => {
    setForm(freshForm())
    setFormTouched(false)
    setMode('form')
  }

  const submitPurchase = useCallback((action: 'save' | 'new') => {
    setFormTouched(true)
    if (!formValid) {
      toast.error('Please complete the required bill details and item lines (qty > 0)')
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
    toast.success('Purchase held — resume it any time from "View Hold"')
  }, [form, holds, vendors])

  const resumeHold = (hold: PurchaseHold) => {
    setForm(hold.form)
    setFormTouched(false)
    setMode('form')
    setHoldsOpen(false)
    toast.success('Held purchase resumed')
  }

  const deleteHold = (id: string) => persistHolds(holds.filter((h) => h.id !== id))

  // ── Form: keyboard shortcuts (Hold / View Hold / Save / Save + New) ──
  useEffect(() => {
    if (mode !== 'form') return
    const handler = (e: KeyboardEvent) => {
      if (newItemOpen || payModeOpen || holdsOpen) return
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
  }, [mode, newItemOpen, payModeOpen, holdsOpen, holdPurchase, submitPurchase])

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

  // ── Form: attachment (≤ 1 MB) ──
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
    }
    reader.onerror = () => toast.error('Could not read the file')
    reader.readAsDataURL(file)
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
      await openDataUrl(bill.attachment.data)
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
    const html = kind === 'normal'
      ? buildPurchaseBillNormalHtml(data)
      : buildPurchaseBillDetailedHtml(data, paper)
    const ok = printHtml(html)
    if (!ok) toast.error('Could not open the print dialog')
  }

  // ═════════════════════════════════════════════════════════
  // "ADD NEW PURCHASE" — the full form page (module tabs hidden)
  // ═════════════════════════════════════════════════════════
  if (mode === 'form') {
    return (
      <div className="space-y-2">
        {/* Form header */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={() => setMode('list')}>
              <ArrowLeft className="size-3.5" /> Purchase Sheet
            </Button>
            <div>
              <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Add New Purchase</h1>
              <p className="text-xs text-muted-foreground">Record goods received directly from a vendor — stock is added instantly, no purchase order needed</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <Badge variant="outline" className="text-[11px]">Direct Entry · No PO</Badge>
            <Badge variant="secondary" className="hidden text-[10px] md:inline-flex">
              <span className="mr-1 font-mono">Ctrl+S</span> save ·
              <span className="mx-1 font-mono">Ctrl+Shift+S</span> save+new ·
              <span className="mx-1 font-mono">Alt+H</span> hold ·
              <span className="ml-1 font-mono">Alt+V</span> holds
            </Badge>
          </div>
        </div>

        <div className="grid gap-2 lg:grid-cols-3">
          {/* ── Left: bill details + items + description ── */}
          <div className="space-y-2 lg:col-span-2">
            {/* ── Bill Details ── */}
            <Card className="p-3">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Bill Details</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-1.5">
                  <Label>Fiscal Year *</Label>
                  <Select value={form.fiscalYear} onValueChange={(v) => setForm((f) => ({ ...f, fiscalYear: v }))}>
                    <SelectTrigger size="sm" className="h-8 text-xs" aria-label="Fiscal year">
                      <SelectValue placeholder="Select fiscal year" />
                    </SelectTrigger>
                    <SelectContent>
                      {FY_OPTIONS.map((fy) => (
                        <SelectItem key={fy} value={fy} className="text-xs">{fy}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {formTouched && formFyMissing && <FieldError>Fiscal year is required</FieldError>}
                </div>
                <div className="space-y-1.5">
                  <Label>Date (AD) <span className="text-[10px] font-normal text-muted-foreground">(Actual Bill Date) *</span></Label>
                  <Input
                    type="date"
                    className="h-8 text-xs"
                    value={form.billDate}
                    onChange={(e) => onBillDateChange(e.target.value)}
                  />
                  {formTouched && formDateMissing && <FieldError>Date is required</FieldError>}
                </div>
                <div className="space-y-1.5">
                  <Label>Miti (BS) <span className="text-[10px] font-normal text-muted-foreground">(auto-syncs with AD)</span></Label>
                  <Input
                    placeholder="2083-09-15"
                    className={cn('h-8 text-xs', mitiInvalid && 'border-red-400 focus-visible:ring-red-400')}
                    value={form.mitiBS}
                    onChange={(e) => onMitiChange(e.target.value)}
                    aria-label="Miti in Bikram Sambat"
                  />
                  {mitiInvalid && <FieldError>Enter a valid BS date (e.g., 2083-09-15)</FieldError>}
                </div>
                <div className="space-y-1.5">
                  <Label>Vendor / Suppliers *</Label>
                  <Select value={form.vendorId} onValueChange={onVendorChange}>
                    <SelectTrigger size="sm" className="h-8 text-xs" aria-label="Select vendor">
                      <SelectValue placeholder="Select vendor" />
                    </SelectTrigger>
                    <SelectContent>
                      {vendors.length === 0 ? (
                        <div className="px-3 py-2 text-xs text-muted-foreground">No active vendors — add one in the Vendors tab</div>
                      ) : vendors.map((v) => (
                        <SelectItem key={v.id} value={v.id} className="text-xs">
                          {v.name} <span className="text-muted-foreground">· {v.category}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {formTouched && formVendorMissing && <FieldError>Vendor is required</FieldError>}
                </div>
                <div className="space-y-1.5">
                  <Label>Vendor Invoice / Bill No. *</Label>
                  <Input
                    placeholder="e.g., INV-2045"
                    className="h-8 text-xs"
                    value={form.invoiceNumber}
                    onChange={(e) => setForm((f) => ({ ...f, invoiceNumber: e.target.value }))}
                  />
                  {formTouched && formInvoiceMissing && <FieldError>Invoice / bill no. is required</FieldError>}
                </div>
                <div className="space-y-1.5">
                  <Label>Payment Mode *</Label>
                  <div className="flex items-center gap-1.5">
                    <Select value={form.paymentMode} onValueChange={(v) => setForm((f) => ({ ...f, paymentMode: v }))}>
                      <SelectTrigger size="sm" className="h-8 flex-1 text-xs" aria-label="Payment mode">
                        <SelectValue placeholder="Select mode" />
                      </SelectTrigger>
                      <SelectContent>
                        {paymentModes.length === 0 ? (
                          <div className="px-3 py-2 text-xs text-muted-foreground">Loading modes…</div>
                        ) : paymentModes.map((m) => (
                          <SelectItem key={m.id} value={m.name} className="text-xs">
                            {m.name}
                            {m.kind === 'ledger' && !m.isSystem && <span className="ml-1 text-muted-foreground">(ledger)</span>}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      type="button" variant="outline" size="icon" className="size-8 shrink-0"
                      onClick={() => setPayModeOpen(true)}
                      aria-label="Add new payment mode"
                      title="Add new payment mode / ledger"
                    >
                      <Plus className="size-4" />
                    </Button>
                  </div>
                  {formTouched && formModeMissing && <FieldError>Payment mode is required</FieldError>}
                </div>
                <div className="space-y-1.5">
                  <Label>Payment Status</Label>
                  <Select value={form.paymentStatus} onValueChange={(v) => setForm((f) => ({ ...f, paymentStatus: v }))}>
                    <SelectTrigger size="sm" className="h-8 text-xs" aria-label="Payment status"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {PAYMENT_STATUSES.map((s) => (
                        <SelectItem key={s} value={s} className="text-xs capitalize">{s}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Received By</Label>
                  <Input
                    placeholder="Staff name"
                    className="h-8 text-xs"
                    value={form.receivedBy}
                    onChange={(e) => setForm((f) => ({ ...f, receivedBy: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>With Contract <span className="text-[10px] font-normal text-muted-foreground">(fixed MOU rates)</span></Label>
                  <div className="flex h-8 items-center gap-2">
                    <Switch
                      checked={form.withContract}
                      onCheckedChange={onContractToggle}
                      aria-label="Toggle contract (MOU) rates"
                    />
                    <span className="text-[11px] text-muted-foreground">
                      {form.withContract ? 'Rates auto-filled from contract' : 'Manual rates'}
                    </span>
                  </div>
                </div>
                {form.withContract && (
                  <div className="space-y-1.5 sm:col-span-2 lg:col-span-3">
                    <Label>Contract (MOU) <span className="text-[10px] font-normal text-muted-foreground">— active contracts for this vendor</span></Label>
                    <Select value={form.contractId} onValueChange={onContractChange}>
                      <SelectTrigger size="sm" className="h-8 text-xs" aria-label="Select contract">
                        <SelectValue placeholder={activeContracts.length === 0 ? 'No active contracts for this vendor' : 'Select contract'} />
                      </SelectTrigger>
                      <SelectContent>
                        {activeContracts.map((c) => (
                          <SelectItem key={c.id} value={c.id} className="text-xs">
                            {c.title} <span className="text-muted-foreground">· {c.lines.length} fixed rates</span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-[10px] text-muted-foreground">
                      When a contract is selected, item rates fill automatically from it. Manage contracts in the
                      <span className="mx-1 font-medium text-foreground">Contract (MOU)</span> tab.
                    </p>
                  </div>
                )}
              </div>
            </Card>

            {/* ── Items Received ── */}
            <Card className="p-3">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Items Received</h3>
                <div className="flex items-center gap-2">
                  <Badge variant="secondary" className="text-[11px]">{form.lines.length} line{form.lines.length !== 1 ? 's' : ''}</Badge>
                  <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={addLine}>
                    <Plus className="size-3.5" /> Add
                  </Button>
                </div>
              </div>

              {/* Desktop table */}
              <div className="hidden sm:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[32px] text-xs">Sn</TableHead>
                      <TableHead className="text-xs">Items</TableHead>
                      <TableHead className="w-[80px] text-xs">Quantity</TableHead>
                      <TableHead className="w-[56px] text-xs">Unit</TableHead>
                      <TableHead className="w-[92px] text-xs">Unit Cost</TableHead>
                      <TableHead className="w-[78px] text-center text-xs">VAT 13%</TableHead>
                      <TableHead className="w-[118px] text-xs">Discount</TableHead>
                      <TableHead className="w-[96px] text-right text-xs">Amount</TableHead>
                      <TableHead className="w-[36px]" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {form.lines.map((line, idx) => {
                      const item = itemById.get(line.inventoryItemId)
                      const computed = lineComputeds[idx]
                      const mouRate = contractRates.get(line.inventoryItemId)
                      const isMouRate = form.withContract && mouRate != null && line.unitCost === mouRate
                      const bad = formTouched && (!line.inventoryItemId || (Number(line.quantity) || 0) <= 0)
                      return (
                        <TableRow key={line.key} className={cn(bad && 'bg-red-50/50 dark:bg-red-950/20')}>
                          <TableCell className="text-xs text-muted-foreground">{idx + 1}</TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1.5">
                              <Select value={line.inventoryItemId || undefined} onValueChange={(v) => v === '__new__' ? setNewItemOpen(true) : onItemChange(idx, v)}>
                                <SelectTrigger size="sm" className="h-7 w-full min-w-[150px] text-xs" aria-label={`Item for line ${idx + 1}`}>
                                  <SelectValue placeholder="Select item…" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="__new__" className="gap-1 font-medium text-cyan-700 dark:text-cyan-400">
                                    <PackagePlus className="size-3.5" /> Create new item…
                                  </SelectItem>
                                  {inventoryItems.map((i) => (
                                    <SelectItem key={i.id} value={i.id} className="text-xs">
                                      {i.name} <span className="text-muted-foreground">· {i.category}</span>
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              {item && (
                                <span className="whitespace-nowrap text-[10px] text-muted-foreground">
                                  in stock: {item.currentStock} {item.unit}
                                </span>
                              )}
                              {isMouRate && (
                                <Badge variant="outline" className="gap-1 border-cyan-300 bg-cyan-50 px-1.5 text-[9px] text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300">
                                  <FileSignature className="size-2.5" /> MOU
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Input
                              type="number" min={0} step={0.01}
                              className="h-7 text-xs" data-lf={`${idx}:qty`}
                              value={line.quantity || ''}
                              onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })}
                              onKeyDown={(e) => onLineKeyDown(e, idx, 'qty')}
                            />
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">{item?.unit ?? '—'}</TableCell>
                          <TableCell>
                            <Input
                              type="number" min={0} step={0.01}
                              className="h-7 text-xs" data-lf={`${idx}:cost`}
                              value={line.unitCost || ''}
                              onChange={(e) => updateLine(idx, { unitCost: Number(e.target.value) })}
                              onKeyDown={(e) => onLineKeyDown(e, idx, 'cost')}
                            />
                          </TableCell>
                          <TableCell className="text-center">
                            <button
                              type="button" role="switch" aria-checked={line.vatEnabled}
                              aria-label={`VAT 13% for line ${idx + 1}`}
                              onClick={() => updateLine(idx, { vatEnabled: !line.vatEnabled })}
                              className={cn(
                                'inline-flex h-7 items-center rounded-md border px-2 text-[11px] font-semibold transition-colors',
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
                                className="h-7 w-9 shrink-0 rounded-md border border-input text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-muted/50"
                              >
                                {line.discountType === 'amount' ? 'Rs' : '%'}
                              </button>
                              <Input
                                type="number" min={0} step={0.01}
                                className="h-7 text-xs" data-lf={`${idx}:discount`}
                                value={line.discountValue || ''}
                                onChange={(e) => updateLine(idx, { discountValue: Number(e.target.value) })}
                                onKeyDown={(e) => onLineKeyDown(e, idx, 'discount')}
                                aria-label={`Discount for line ${idx + 1}`}
                              />
                            </div>
                          </TableCell>
                          <TableCell className="text-right text-xs font-medium">
                            {formatNPR(computed?.net ?? 0)}
                          </TableCell>
                          <TableCell>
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
                <p className="mt-1.5 text-[10px] text-muted-foreground">
                  Press <span className="font-mono">Enter</span> or <span className="font-mono">Tab</span> on the discount field to open the next item line.
                </p>
              </div>

              {/* Mobile cards */}
              <div className="space-y-2 sm:hidden">
                {form.lines.map((line, idx) => {
                  const item = itemById.get(line.inventoryItemId)
                  const computed = lineComputeds[idx]
                  const mouRate = contractRates.get(line.inventoryItemId)
                  const isMouRate = form.withContract && mouRate != null && line.unitCost === mouRate
                  return (
                    <div key={line.key} className="space-y-2 rounded-lg border border-border p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold text-muted-foreground">#{idx + 1}</span>
                        <Select value={line.inventoryItemId || undefined} onValueChange={(v) => v === '__new__' ? setNewItemOpen(true) : onItemChange(idx, v)}>
                          <SelectTrigger size="sm" className="h-8 flex-1 text-xs" aria-label={`Item for line ${idx + 1}`}>
                            <SelectValue placeholder="Select item…" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__new__" className="gap-1 font-medium text-cyan-700 dark:text-cyan-400">
                              <PackagePlus className="size-3.5" /> Create new item…
                            </SelectItem>
                            {inventoryItems.map((i) => (
                              <SelectItem key={i.id} value={i.id} className="text-xs">{i.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button variant="ghost" size="icon" className="size-7 shrink-0 text-red-500" onClick={() => removeLine(idx)} disabled={form.lines.length <= 1} aria-label="Remove line">
                          <MinusCircle className="size-3.5" />
                        </Button>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <Label className="text-[10px] text-muted-foreground">Qty{item ? ` (${item.unit})` : ''}</Label>
                          <Input
                            type="number" min={0} step={0.01} className="h-7 text-xs" data-lf={`${idx}:qty`}
                            value={line.quantity || ''} onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })}
                            onKeyDown={(e) => onLineKeyDown(e, idx, 'qty')}
                          />
                        </div>
                        <div>
                          <Label className="text-[10px] text-muted-foreground">Unit Cost</Label>
                          <Input
                            type="number" min={0} step={0.01} className="h-7 text-xs" data-lf={`${idx}:cost`}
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
                            'h-7 shrink-0 rounded-md border px-2 text-[11px] font-semibold transition-colors',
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
                            className="h-7 w-9 shrink-0 rounded-md border border-input text-[11px] font-semibold text-muted-foreground"
                          >
                            {line.discountType === 'amount' ? 'Rs' : '%'}
                          </button>
                          <Input
                            type="number" min={0} step={0.01} className="h-7 text-xs" data-lf={`${idx}:discount`}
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
                <Button variant="outline" size="sm" className="h-7 w-full gap-1 text-xs" onClick={addLine}>
                  <Plus className="size-3.5" /> Add Item Line
                </Button>
              </div>

              {formTouched && formLinesInvalid && (
                <p className="mt-2"><FieldError>Every line needs an item and a quantity greater than 0</FieldError></p>
              )}
            </Card>

            {/* ── Items Description ── */}
            <Card className="p-3">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Items Description</h3>
              <div className="overflow-hidden rounded-lg border border-border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[36px] text-xs">Sn</TableHead>
                      <TableHead className="text-xs">Item</TableHead>
                      <TableHead className="text-right text-xs">Qty</TableHead>
                      <TableHead className="text-right text-xs">Rate</TableHead>
                      <TableHead className="text-right text-xs">Discount</TableHead>
                      <TableHead className="text-right text-xs">Amount</TableHead>
                      <TableHead className="text-right text-xs">VAT 13%</TableHead>
                      <TableHead className="text-right text-xs">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {lineComputeds.filter((c) => c.line.inventoryItemId).length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="py-6 text-center text-xs text-muted-foreground">
                          Items you add above appear here with VAT applied
                        </TableCell>
                      </TableRow>
                    ) : lineComputeds.filter((c) => c.line.inventoryItemId).map((c, i, arr) => {
                      // keep S.N. aligned with the entry table only for filled lines
                      const sn = i + 1
                      const vatAmt = c.line.vatEnabled ? c.net * VAT_RATE : 0
                      return (
                        <TableRow key={c.line.inventoryItemId + i}>
                          <TableCell className="text-xs text-muted-foreground">{sn}</TableCell>
                          <TableCell className="text-xs font-medium">
                            {itemById.get(c.line.inventoryItemId)?.name ?? '—'}
                            {!c.line.vatEnabled && <span className="ml-1 text-[10px] text-muted-foreground">(non-taxable)</span>}
                          </TableCell>
                          <TableCell className="text-right text-xs">{c.line.quantity} {itemById.get(c.line.inventoryItemId)?.unit ?? ''}</TableCell>
                          <TableCell className="text-right text-xs">{formatNPR(c.line.unitCost)}</TableCell>
                          <TableCell className="text-right text-xs text-red-600">{c.discount > 0 ? `−${formatNPR(c.discount)}` : '—'}</TableCell>
                          <TableCell className="text-right text-xs">{formatNPR(c.net)}</TableCell>
                          <TableCell className="text-right text-xs">{c.line.vatEnabled ? formatNPR(vatAmt) : '—'}</TableCell>
                          <TableCell className="text-right text-xs font-semibold">{formatNPR(c.net + vatAmt)}</TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>

              {/* Overall discount (amount or percent) */}
              <div className="mt-3 flex flex-wrap items-center gap-2">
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
                  className="h-7 w-28 text-xs"
                  value={form.overallDiscountValue || ''}
                  onChange={(e) => setForm((f) => ({ ...f, overallDiscountValue: Number(e.target.value) }))}
                  aria-label="Overall discount value"
                />
                {overallDiscount > 0 && (
                  <span className="text-[11px] text-muted-foreground">= {formatNPR(overallDiscount)}</span>
                )}
              </div>

              {/* Note section */}
              <div className="mt-3 space-y-1.5">
                <Label>Note <span className="text-[10px] font-normal text-muted-foreground">(any related purchase description)</span></Label>
                <Textarea
                  placeholder="Delivery remarks, due date…"
                  className="min-h-[52px] text-xs"
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  rows={2}
                />
              </div>
            </Card>
          </div>

          {/* ── Right: billing summary + save ── */}
          <div className="space-y-2">
            <Card className="p-3 lg:sticky lg:top-2">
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
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Amount in words (printed on hardcopy)</p>
                  <p className="text-[11px] italic leading-snug">{amountInWords(grandTotal)}</p>
                </div>

                {/* ── Last saving part ── */}
                <div className="space-y-2 border-t border-border pt-2.5">
                  <Label className="text-xs">Attachment <span className="text-[10px] font-normal text-muted-foreground">(bill scan / photo, ≤ 1 MB)</span></Label>
                  {form.attachment ? (
                    <div className="flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-1.5">
                      <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate text-[11px] font-medium">{form.attachment.name}</span>
                      <span className="shrink-0 text-[10px] text-muted-foreground">{(form.attachment.size / 1024).toFixed(0)} KB</span>
                      <Button
                        type="button" variant="ghost" size="icon" className="size-6"
                        aria-label="View attachment" title="View attachment"
                        onClick={() => void openDataUrl(form.attachment!.data)}
                      >
                        <Eye className="size-3.5" />
                      </Button>
                      <Button
                        type="button" variant="ghost" size="icon" className="size-6 text-red-500"
                        aria-label="Remove attachment" title="Remove attachment"
                        onClick={() => setForm((f) => ({ ...f, attachment: null }))}
                      >
                        <X className="size-3.5" />
                      </Button>
                    </div>
                  ) : (
                    <label
                      className="flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-dashed border-border px-3 py-2.5 text-xs text-muted-foreground transition-colors hover:border-cyan-400 hover:bg-cyan-50/40 hover:text-cyan-700 dark:hover:bg-cyan-950/20"
                    >
                      <Paperclip className="size-3.5" />
                      Attach File
                      <input
                        type="file" className="hidden" accept="image/*,.pdf"
                        onChange={(e) => { onAttachmentSelected(e.target.files?.[0] ?? null); e.target.value = '' }}
                        aria-label="Attach purchase file"
                      />
                    </label>
                  )}
                </div>

                <p className="rounded-md bg-cyan-50 p-2 text-[11px] leading-snug text-cyan-800 dark:bg-cyan-950/50 dark:text-cyan-300">
                  On save, stock for each item is increased, a purchase movement is posted to the
                  ledger and the vendor&rsquo;s stats are updated — then the print popup opens.
                </p>

                {/* Save actions — one row, with shortcuts */}
                <div className="grid grid-cols-2 gap-2 xl:grid-cols-4 lg:grid-cols-2">
                  <Button
                    type="button" variant="outline" className="h-9 gap-1.5 px-2 text-xs"
                    onClick={holdPurchase}
                    title="Hold this draft (Alt+H)"
                  >
                    <PauseCircle className="size-4 shrink-0" /> Hold
                    <kbd className="pointer-events-none ml-auto hidden rounded border bg-muted px-1 font-mono text-[9px] sm:inline">Alt+H</kbd>
                  </Button>
                  <Button
                    type="button" variant="outline" className="h-9 gap-1.5 px-2 text-xs"
                    onClick={() => setHoldsOpen(true)}
                    title="View held drafts (Alt+V)"
                  >
                    <FolderOpen className="size-4 shrink-0" /> Hold{holds.length > 0 ? ` (${holds.length})` : ''}
                    <kbd className="pointer-events-none ml-auto hidden rounded border bg-muted px-1 font-mono text-[9px] sm:inline">Alt+V</kbd>
                  </Button>
                  <Button
                    className="h-9 gap-1.5 px-2 text-xs" disabled={saveMutation.isPending}
                    onClick={() => submitPurchase('save')}
                    title="Save purchase (Ctrl+S)"
                  >
                    <Save className="size-4 shrink-0" /> {saveMutation.isPending ? 'Saving…' : 'Save'}
                    <kbd className="pointer-events-none ml-auto hidden rounded border bg-muted px-1 font-mono text-[9px] sm:inline">Ctrl+S</kbd>
                  </Button>
                  <Button
                    className="h-9 gap-1.5 bg-cyan-600 px-2 text-xs hover:bg-cyan-700" disabled={saveMutation.isPending}
                    onClick={() => submitPurchase('new')}
                    title="Save and start a new purchase (Ctrl+Shift+S)"
                  >
                    <FilePlus2 className="size-4 shrink-0" /> Save + New
                    <kbd className="pointer-events-none ml-auto hidden rounded border bg-muted px-1 font-mono text-[9px] sm:inline">Ctrl+⇧S</kbd>
                  </Button>
                </div>
                <Button variant="ghost" className="w-full text-xs text-muted-foreground" onClick={() => setMode('list')} disabled={saveMutation.isPending}>
                  Cancel
                </Button>
              </div>
            </Card>
          </div>
        </div>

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

        {/* ── Add payment mode dialog (the "+") ── */}
        <Dialog open={payModeOpen} onOpenChange={setPayModeOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Add Payment Mode</DialogTitle>
              <DialogDescription>Create a dedicated ledger or wallet (e.g., &ldquo;eSewa Wallet&rdquo;, &ldquo;HBL Bank&rdquo;).</DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label>Name *</Label>
                <Input
                  placeholder="e.g., Nabil Bank Ledger" className="h-8 text-xs"
                  value={newPayMode.name}
                  onChange={(e) => setNewPayMode((f) => ({ ...f, name: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Type</Label>
                <Select value={newPayMode.kind} onValueChange={(v) => setNewPayMode((f) => ({ ...f, kind: v }))}>
                  <SelectTrigger size="sm" className="h-8 text-xs" aria-label="Payment mode type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {['cash', 'credit', 'bank', 'wallet', 'ledger'].map((k) => (
                      <SelectItem key={k} value={k} className="text-xs capitalize">{k}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPayModeOpen(false)}>Cancel</Button>
              <Button onClick={() => createPayModeMutation.mutate()} disabled={!newPayMode.name.trim() || createPayModeMutation.isPending}>
                {createPayModeMutation.isPending ? 'Adding…' : 'Add'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ── Print popup — shown after Save + New while staying on the form ── */}
        <PrintPopup
          bill={printBill}
          open={!!printBill}
          fromSave={printFromSave}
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
      </div>
    )
  }

  // ═════════════════════════════════════════════════════════
  // LIST — previous purchase bill entries
  // ═════════════════════════════════════════════════════════
  return (
    <div className="space-y-2">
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
            headers={['Bill No', 'Date (AD)', 'Miti (BS)', 'Fiscal Year', 'Vendor', 'Invoice', 'Items', 'Subtotal', 'Discount', 'VAT 13%', 'Total', 'Payment', 'Mode', 'Status']}
            rows={sortedBills.map((b) => [
              b.billNumber,
              new Date(b.billDate).toLocaleDateString('en-GB'),
              b.mitiBS ?? '',
              b.fiscalYear ?? '',
              b.vendorName,
              b.invoiceNumber ?? '',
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
        <Input type="date" className="h-7 w-[130px] text-xs" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} aria-label="From date" />
        <Input type="date" className="h-7 w-[130px] text-xs" value={dateTo} onChange={(e) => setDateTo(e.target.value)} aria-label="To date" />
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

      {/* Bills table */}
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
                        description="Save a direct vendor purchase — every entry appears here with print and action menu."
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
                  <TableRow key={bill.id} className="cursor-pointer hover:bg-muted/50" onClick={() => setViewBill(bill)}>
                    <TableCell>
                      <p className="font-medium">{bill.billNumber}</p>
                      {bill.invoiceNumber && <p className="text-[10px] text-muted-foreground">Inv: {bill.invoiceNumber}</p>}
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
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <div className="flex justify-center">
                        {/* Action menu */}
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="size-7" aria-label={`Actions for ${bill.billNumber}`}>
                              <MoreHorizontal className="size-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-44">
                            <DropdownMenuItem className="gap-2 text-xs" onClick={() => setViewBill(bill)}>
                              <Eye className="size-3.5" /> View Details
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

      {/* ── View bill dialog ── */}
      <Dialog open={!!viewBill} onOpenChange={(o) => !o && setViewBill(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">
              Purchase Bill {viewBill?.billNumber}
              {viewBill && (
                <Badge variant="outline" className={cn('text-[11px] capitalize', PAYMENT_BADGE[viewBill.paymentStatus] ?? '')}>
                  {viewBill.paymentStatus}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription>
              {viewBill && new Date(viewBill.billDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })}
              {viewBill?.mitiBS ? ` · Miti: ${viewBill.mitiBS} BS` : ''}
              {' · '}Vendor: {viewBill?.vendorName}
            </DialogDescription>
          </DialogHeader>
          {viewBill && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                {[
                  { label: 'Invoice No.', value: viewBill.invoiceNumber || '—' },
                  { label: 'Fiscal Year', value: viewBill.fiscalYear || '—' },
                  { label: 'Received By', value: viewBill.receivedBy || '—' },
                  { label: 'Payment', value: `${viewBill.paymentStatus}${viewBill.paymentMethod ? ` · ${viewBill.paymentMethod}` : ''}` },
                ].map((f) => (
                  <div key={f.label} className="rounded-lg bg-muted/50 p-2.5">
                    <p className="text-[10px] text-muted-foreground">{f.label}</p>
                    <p className="font-medium capitalize">{f.value}</p>
                  </div>
                ))}
              </div>
              <div className="overflow-hidden rounded-lg border border-border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-xs">Item</TableHead>
                      <TableHead className="text-right text-xs">Qty</TableHead>
                      <TableHead className="text-right text-xs">Unit Cost</TableHead>
                      <TableHead className="text-center text-xs">VAT</TableHead>
                      <TableHead className="text-right text-xs">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {viewBill.lines?.map((l) => (
                      <TableRow key={l.id}>
                        <TableCell className="text-xs">{l.itemName}</TableCell>
                        <TableCell className="text-right text-xs">{l.quantity} {l.unit}</TableCell>
                        <TableCell className="text-right text-xs">{formatNPR(l.unitCost)}</TableCell>
                        <TableCell className="text-center text-xs">{l.vatEnabled ? '13%' : '—'}</TableCell>
                        <TableCell className="text-right text-xs font-medium">{formatNPR(l.amount)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="ml-auto w-full max-w-[280px] space-y-1 text-xs">
                <div className="flex justify-between"><span className="text-muted-foreground">Subtotal Amount</span><span>{formatNPR(viewBill.subtotal)}</span></div>
                {viewBill.discountAmount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Discount{viewBill.discountType === 'percent' && viewBill.discountValue ? ` (${viewBill.discountValue}%)` : ''}</span>
                    <span>-{formatNPR(viewBill.discountAmount)}</span>
                  </div>
                )}
                {(viewBill.nonTaxableAmount ?? 0) > 0 && (
                  <div className="flex justify-between"><span className="text-muted-foreground">Non-taxable Amount</span><span>{formatNPR(viewBill.nonTaxableAmount ?? 0)}</span></div>
                )}
                {(viewBill.taxableAmount ?? 0) > 0 && (
                  <div className="flex justify-between"><span className="text-muted-foreground">Vatable Amount</span><span>{formatNPR(viewBill.taxableAmount ?? 0)}</span></div>
                )}
                {viewBill.taxAmount > 0 && (
                  <div className="flex justify-between"><span className="text-muted-foreground">VAT 13%</span><span>{formatNPR(viewBill.taxAmount)}</span></div>
                )}
                <div className="flex justify-between border-t border-border pt-1 text-sm font-bold">
                  <span>Grand Total</span><span className="text-cyan-700 dark:text-cyan-400">{formatNPR(viewBill.totalAmount)}</span>
                </div>
                <p className="pt-1 text-[11px] italic text-muted-foreground">{amountInWords(viewBill.totalAmount)}</p>
              </div>
              {viewBill.attachment && (
                <button
                  type="button"
                  onClick={() => void viewBillAttachment(viewBill.id)}
                  className="flex w-full items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-left text-xs transition-colors hover:border-cyan-400 hover:bg-cyan-50/40 dark:hover:bg-cyan-950/20"
                >
                  <Paperclip className="size-3.5 text-muted-foreground" />
                  <span className="flex-1 truncate font-medium">{viewBill.attachment.name}</span>
                  {viewBill.attachment.size != null && (
                    <span className="text-[10px] text-muted-foreground">{(viewBill.attachment.size / 1024).toFixed(0)} KB</span>
                  )}
                  <Eye className="size-3.5 text-muted-foreground" />
                </button>
              )}
              {viewBill.notes && <p className="rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">Note: {viewBill.notes}</p>}
            </div>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setViewBill(null)}>Close</Button>
            <Button className="gap-1" onClick={() => { setPrintFromSave(false); setPrintBill(viewBill); setViewBill(null) }}>
              <Printer className="size-4" /> Print
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Print popup — always after save, and from the action menu ── */}
      <PrintPopup
        bill={printBill}
        open={!!printBill}
        fromSave={printFromSave}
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
// Print popup — Normal Print + A4/A5 Detailed Print
// ═════════════════════════════════════════════════════════════
function PrintPopup({
  bill, open, fromSave, onOpenChange, onPrint,
}: {
  bill: PurchaseBill | null
  open: boolean
  fromSave: boolean
  onOpenChange: (open: boolean) => void
  onPrint: (bill: PurchaseBill, kind: 'normal' | 'detailed', paper: 'a4' | 'a5') => void
}) {
  const [paper, setPaper] = useState<'a4' | 'a5'>('a4')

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
              className="flex w-full items-center gap-3 rounded-lg border border-border p-3 text-left transition-colors hover:border-cyan-400 hover:bg-cyan-50/50 dark:hover:bg-cyan-950/20"
            >
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-cyan-100 dark:bg-cyan-950">
                <ReceiptText className="size-4.5 text-cyan-700 dark:text-cyan-400" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-semibold">Normal Print</p>
                <p className="text-xs text-muted-foreground">Compact 80&nbsp;mm thermal slip — quick counter copy</p>
              </div>
              <Printer className="size-4 text-muted-foreground" />
            </button>

            {/* Option 2 — Detailed A4/A5 print */}
            <div className="rounded-lg border border-border p-3">
              <button
                type="button"
                onClick={() => onPrint(bill, 'detailed', paper)}
                className="flex w-full items-center gap-3 text-left"
              >
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-purple-100 dark:bg-purple-950">
                  <Wallet className="size-4.5 text-purple-700 dark:text-purple-400" />
                </div>
                <div className="flex-1">
                  <p className="text-sm font-semibold">Detailed Print</p>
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
