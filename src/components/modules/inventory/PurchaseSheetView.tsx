'use client'

/*
 * Purchase Sheet — direct vendor purchase bills (no PO needed).
 *
 *  • List of previous purchase bill entries with a per-row action menu
 *    (View / Print / Delete) — sortable, filterable, paginated, exportable.
 *  • "Add New Purchase" — a proper form page (in-tab page, not a cramped
 *    dialog): vendor, bill/invoice no, date, payment, itemised lines that
 *    link straight to inventory items (with inline "create new item"),
 *    discount/tax and live totals.
 *  • After every successful save a print popup ALWAYS appears with two
 *    print options: Normal Print (80mm slip) and Detailed Print (A4/A5
 *    full-page bill with amount-in-words and signature lines).
 */

import { toast } from 'sonner'
import { useMemo, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { formatNPR, cn } from '@/lib/utils'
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
} from 'lucide-react'
import { EmptyState, ErrorState, LoadingState, NoResultsState, FieldError } from '@/components/shared/states'
import {
  SortProvider, SortHeader, useTableSort, sortRows,
  usePagination, PaginationBar, ExportButton, FilterChip, ClearFiltersButton, useDebounced,
} from './inventory-table'
import { printHtml } from '@/lib/print'
import {
  buildPurchaseBillNormalHtml, buildPurchaseBillDetailedHtml,
  type PurchaseBillPrintData,
} from './purchase-print'
import { usePropertyStore } from '@/lib/store'

// ── Types ────────────────────────────────────────────────────
interface PurchaseBillLine {
  id: string
  inventoryItemId: string | null
  itemName: string
  quantity: number
  unit: string | null
  unitCost: number
  amount: number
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
  subtotal: number
  discountAmount: number
  taxAmount: number
  totalAmount: number
  paymentStatus: string
  paymentMethod: string | null
  receivedBy: string | null
  notes: string | null
  status: string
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

const PAYMENT_STATUSES = ['paid', 'unpaid', 'partial'] as const
const PAYMENT_METHODS = ['Cash', 'Credit', 'Bank Transfer', 'Cheque', 'eSewa', 'Khalti', 'Other']

const PAYMENT_BADGE: Record<string, string> = {
  paid: 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300',
  unpaid: 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300',
  partial: 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300',
}

// ── Form state ───────────────────────────────────────────────
const EMPTY_LINE = { inventoryItemId: '', quantity: 1, unitCost: 0 }

const todayISO = () => new Date().toISOString().slice(0, 10)

const EMPTY_PURCHASE_FORM = {
  vendorId: '',
  invoiceNumber: '',
  billDate: todayISO(),
  receivedBy: '',
  paymentStatus: 'paid',
  paymentMethod: 'Cash',
  discountAmount: 0,
  taxAmount: 0,
  notes: '',
  lines: [{ ...EMPTY_LINE }],
}

type PurchaseForm = typeof EMPTY_PURCHASE_FORM

const EMPTY_NEW_ITEM = { name: '', category: '', unit: 'pcs', unitCost: 0 }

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
    taxAmount: bill.taxAmount,
    totalAmount: bill.totalAmount,
  }
}

// ═════════════════════════════════════════════════════════════
// Purchase Sheet View
// ═════════════════════════════════════════════════════════════
export function PurchaseSheetView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()

  // list | form (in-tab "Add New Purchase" form page)
  const [mode, setMode] = useState<'list' | 'form'>('list')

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
  const [form, setForm] = useState<PurchaseForm>(EMPTY_PURCHASE_FORM)
  const [formTouched, setFormTouched] = useState(false)
  const [newItemOpen, setNewItemOpen] = useState(false)
  const [newItem, setNewItem] = useState(EMPTY_NEW_ITEM)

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

  const bills = useMemo(() => data?.bills ?? [], [data])
  const vendors = useMemo(() => (vendorsData?.vendors ?? []).filter(v => v.status === 'active'), [vendorsData])
  const inventoryItems = useMemo(() => (inventoryData?.items ?? []).filter(i => i.active), [inventoryData])
  const itemCategories = useMemo(() => inventoryData?.categories ?? [], [inventoryData])

  const itemById = useMemo(() => {
    const m = new Map<string, InventoryItemRef>()
    inventoryItems.forEach((i) => m.set(i.id, i))
    return m
  }, [inventoryItems])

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
    mutationFn: async (body: PurchaseForm) => apiFetch<{ bill: PurchaseBill }>('/api/inventory/purchase-bills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    onSuccess: ({ bill }) => {
      void queryClient.invalidateQueries({ queryKey: ['purchase-bills', pid] })
      void queryClient.invalidateQueries({ queryKey: ['inventory', pid] })
      void queryClient.invalidateQueries({ queryKey: ['stock-movements', pid] })
      void queryClient.invalidateQueries({ queryKey: ['vendors', pid] })
      toast.success(`Purchase ${bill.billNumber} saved`)
      setForm(EMPTY_PURCHASE_FORM)
      setFormTouched(false)
      setMode('list')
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
            ? { inventoryItemId: item.id, quantity: 1, unitCost: item.unitCost || Number(newItem.unitCost) || 0 }
            : l),
      }))
      setNewItem(EMPTY_NEW_ITEM)
      setNewItemOpen(false)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to create item'),
  })

  // ── Form helpers ──
  const updateLine = (idx: number, patch: Partial<typeof EMPTY_LINE>) =>
    setForm((f) => ({ ...f, lines: f.lines.map((l, i) => (i === idx ? { ...l, ...patch } : l)) }))

  const addLine = () =>
    setForm((f) => ({ ...f, lines: [...f.lines, { ...EMPTY_LINE }] }))

  const removeLine = (idx: number) =>
    setForm((f) => ({ ...f, lines: f.lines.length > 1 ? f.lines.filter((_, i) => i !== idx) : f.lines }))

  const onItemChange = (idx: number, itemId: string) => {
    const item = itemById.get(itemId)
    updateLine(idx, {
      inventoryItemId: itemId,
      unitCost: item?.unitCost ?? 0,
    })
  }

  const subtotal = useMemo(
    () => form.lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unitCost) || 0), 0),
    [form.lines],
  )
  const grandTotal = Math.max(0, subtotal - (Number(form.discountAmount) || 0) + (Number(form.taxAmount) || 0))

  const formVendorMissing = !form.vendorId
  const formLinesInvalid = form.lines.length === 0 || form.lines.some((l) =>
    !l.inventoryItemId || (Number(l.quantity) || 0) <= 0 || (Number(l.unitCost) || 0) < 0)
  const formValid = !formVendorMissing && !formLinesInvalid

  const startNewPurchase = () => {
    setForm(EMPTY_PURCHASE_FORM)
    setFormTouched(false)
    setMode('form')
  }

  const submitPurchase = () => {
    setFormTouched(true)
    if (!formValid) {
      toast.error('Please select a vendor and complete all item lines (qty > 0)')
      return
    }
    saveMutation.mutate(form)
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
  // "ADD NEW PURCHASE" — the form page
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
          <Badge variant="outline" className="text-[11px] w-fit">Direct Entry &middot; No PO</Badge>
        </div>

        <div className="grid gap-2 lg:grid-cols-3">
          {/* ── Left: bill details + items ── */}
          <div className="space-y-2 lg:col-span-2">
            <Card className="p-3">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Bill Details</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Vendor *</Label>
                  <Select value={form.vendorId} onValueChange={(v) => setForm((f) => ({ ...f, vendorId: v }))}>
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
                  <Label>Vendor Invoice / Bill No.</Label>
                  <Input
                    placeholder="e.g., INV-2045"
                    className="h-8 text-xs"
                    value={form.invoiceNumber}
                    onChange={(e) => setForm((f) => ({ ...f, invoiceNumber: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Bill Date *</Label>
                  <Input
                    type="date"
                    className="h-8 text-xs"
                    value={form.billDate}
                    onChange={(e) => setForm((f) => ({ ...f, billDate: e.target.value }))}
                  />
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
                  <Label>Payment Method</Label>
                  <Select value={form.paymentMethod} onValueChange={(v) => setForm((f) => ({ ...f, paymentMethod: v }))}>
                    <SelectTrigger size="sm" className="h-8 text-xs" aria-label="Payment method"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {PAYMENT_METHODS.map((m) => (
                        <SelectItem key={m} value={m} className="text-xs">{m}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Notes</Label>
                  <Textarea
                    placeholder="Delivery remarks, due date…"
                    className="min-h-[52px] text-xs"
                    value={form.notes}
                    onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                    rows={2}
                  />
                </div>
              </div>
            </Card>

            {/* Items */}
            <Card className="p-3">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Items Received</h3>
                <Badge variant="secondary" className="text-[11px]">{form.lines.length} line{form.lines.length !== 1 ? 's' : ''}</Badge>
              </div>

              {/* Desktop table */}
              <div className="hidden sm:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-xs">Inventory Item</TableHead>
                      <TableHead className="w-[110px] text-xs">Qty</TableHead>
                      <TableHead className="w-[70px] text-xs">Unit</TableHead>
                      <TableHead className="w-[120px] text-xs">Unit Cost</TableHead>
                      <TableHead className="w-[110px] text-right text-xs">Amount</TableHead>
                      <TableHead className="w-[40px]" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {form.lines.map((line, idx) => {
                      const item = itemById.get(line.inventoryItemId)
                      const amt = (Number(line.quantity) || 0) * (Number(line.unitCost) || 0)
                      const bad = formTouched && (!line.inventoryItemId || (Number(line.quantity) || 0) <= 0)
                      return (
                        <TableRow key={idx} className={cn(bad && 'bg-red-50/50 dark:bg-red-950/20')}>
                          <TableCell>
                            <div className="flex items-center gap-1.5">
                              <Select value={line.inventoryItemId || undefined} onValueChange={(v) => v === '__new__' ? setNewItemOpen(true) : onItemChange(idx, v)}>
                                <SelectTrigger size="sm" className="h-7 w-full min-w-[180px] text-xs" aria-label={`Item for line ${idx + 1}`}>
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
                            </div>
                          </TableCell>
                          <TableCell>
                            <Input
                              type="number" min={0} step={0.01}
                              className="h-7 text-xs"
                              value={line.quantity || ''}
                              onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })}
                            />
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">{item?.unit ?? '—'}</TableCell>
                          <TableCell>
                            <Input
                              type="number" min={0} step={0.01}
                              className="h-7 text-xs"
                              value={line.unitCost || ''}
                              onChange={(e) => updateLine(idx, { unitCost: Number(e.target.value) })}
                            />
                          </TableCell>
                          <TableCell className="text-right text-xs font-medium">{formatNPR(amt)}</TableCell>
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
              </div>

              {/* Mobile cards */}
              <div className="space-y-2 sm:hidden">
                {form.lines.map((line, idx) => {
                  const item = itemById.get(line.inventoryItemId)
                  const amt = (Number(line.quantity) || 0) * (Number(line.unitCost) || 0)
                  return (
                    <div key={idx} className="rounded-lg border border-border p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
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
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <Label className="text-[10px] text-muted-foreground">Qty{item ? ` (${item.unit})` : ''}</Label>
                          <Input type="number" min={0} step={0.01} className="h-7 text-xs" value={line.quantity || ''} onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })} />
                        </div>
                        <div>
                          <Label className="text-[10px] text-muted-foreground">Unit Cost</Label>
                          <Input type="number" min={0} step={0.01} className="h-7 text-xs" value={line.unitCost || ''} onChange={(e) => updateLine(idx, { unitCost: Number(e.target.value) })} />
                        </div>
                        <div>
                          <Label className="text-[10px] text-muted-foreground">Amount</Label>
                          <p className="pt-1.5 text-xs font-semibold">{formatNPR(amt)}</p>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>

              <Button variant="outline" size="sm" className="mt-2 h-7 gap-1 text-xs" onClick={addLine}>
                <Plus className="size-3.5" /> Add Item Line
              </Button>
              {formTouched && formLinesInvalid && (
                <p className="mt-2"><FieldError>Every line needs an item and a quantity greater than 0</FieldError></p>
              )}
            </Card>
          </div>

          {/* ── Right: totals + save ── */}
          <div className="space-y-2">
            <Card className="p-3 lg:sticky lg:top-2">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Bill Summary</h3>
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span className="font-medium">{formatNPR(subtotal)}</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">Discount (Rs.)</span>
                  <Input
                    type="number" min={0} step={0.01} className="h-7 w-28 text-right text-xs"
                    value={form.discountAmount || ''}
                    onChange={(e) => setForm((f) => ({ ...f, discountAmount: Number(e.target.value) }))}
                    aria-label="Discount amount"
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">Tax (Rs.)</span>
                  <Input
                    type="number" min={0} step={0.01} className="h-7 w-28 text-right text-xs"
                    value={form.taxAmount || ''}
                    onChange={(e) => setForm((f) => ({ ...f, taxAmount: Number(e.target.value) }))}
                    aria-label="Tax amount"
                  />
                </div>
                <div className="flex items-center justify-between border-t border-border pt-2.5">
                  <span className="text-xs font-semibold">Grand Total</span>
                  <span className="text-base font-bold text-cyan-700 dark:text-cyan-400">{formatNPR(grandTotal)}</span>
                </div>
                <p className="rounded-md bg-cyan-50 p-2 text-[11px] leading-snug text-cyan-800 dark:bg-cyan-950/50 dark:text-cyan-300">
                  On save, stock for each item is increased, a purchase movement is posted to the
                  ledger and the vendor&rsquo;s stats are updated — then the print popup opens.
                </p>
                <div className="flex flex-col gap-2">
                  <Button className="w-full gap-1" disabled={saveMutation.isPending} onClick={submitPurchase}>
                    {saveMutation.isPending ? 'Saving…' : (<><CheckCircle2 className="size-4" /> Save Purchase</>)}
                  </Button>
                  <Button variant="outline" className="w-full" onClick={() => setMode('list')} disabled={saveMutation.isPending}>
                    Cancel
                  </Button>
                </div>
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
            headers={['Bill No', 'Date', 'Vendor', 'Invoice', 'Items', 'Subtotal', 'Discount', 'Tax', 'Total', 'Payment', 'Method', 'Status']}
            rows={sortedBills.map((b) => [
              b.billNumber,
              new Date(b.billDate).toLocaleDateString('en-GB'),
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
        <div className="relative min-w-[200px] flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search bill no, vendor, item…"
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
                    </TableCell>
                    <TableCell className="text-xs">
                      {new Date(bill.billDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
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
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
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
              {' · '}Vendor: {viewBill?.vendorName}
            </DialogDescription>
          </DialogHeader>
          {viewBill && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                {[
                  { label: 'Invoice No.', value: viewBill.invoiceNumber || '—' },
                  { label: 'Received By', value: viewBill.receivedBy || '—' },
                  { label: 'Payment', value: `${viewBill.paymentStatus}${viewBill.paymentMethod ? ` · ${viewBill.paymentMethod}` : ''}` },
                  { label: 'Status', value: viewBill.status },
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
                      <TableHead className="text-right text-xs">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {viewBill.lines?.map((l) => (
                      <TableRow key={l.id}>
                        <TableCell className="text-xs">{l.itemName}</TableCell>
                        <TableCell className="text-right text-xs">{l.quantity} {l.unit}</TableCell>
                        <TableCell className="text-right text-xs">{formatNPR(l.unitCost)}</TableCell>
                        <TableCell className="text-right text-xs font-medium">{formatNPR(l.amount)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="ml-auto w-full max-w-[240px] space-y-1 text-xs">
                <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span>{formatNPR(viewBill.subtotal)}</span></div>
                {viewBill.discountAmount > 0 && <div className="flex justify-between"><span className="text-muted-foreground">Discount</span><span>-{formatNPR(viewBill.discountAmount)}</span></div>}
                {viewBill.taxAmount > 0 && <div className="flex justify-between"><span className="text-muted-foreground">Tax</span><span>{formatNPR(viewBill.taxAmount)}</span></div>}
                <div className="flex justify-between border-t border-border pt-1 text-sm font-bold">
                  <span>Total</span><span className="text-cyan-700 dark:text-cyan-400">{formatNPR(viewBill.totalAmount)}</span>
                </div>
              </div>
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
