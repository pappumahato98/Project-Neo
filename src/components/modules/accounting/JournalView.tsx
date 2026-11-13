'use client'

import { useState, useMemo, useCallback, Fragment, useRef, useEffect, type ReactNode } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { apiFetch } from '@/lib/api'
import { formatNPR, cn } from '@/lib/utils'
import { getTodayString, formatDateShort, formatDateTime } from '@/lib/format'
import { format } from 'date-fns'
import {
  Plus, Search, X, Trash2, ChevronRight, ChevronLeft,
  CheckCircle2, XCircle, Eye, Pencil, Upload, Ban,
  Building2, UtensilsCrossed, Users, Package, PartyPopper,
  Moon, Receipt, ArrowRightLeft, Filter, FileText,
  ChevronDown, ChevronUp, Loader2, Paperclip, File, Rows3,
  GripVertical, Printer, Calendar as CalendarIcon,
} from 'lucide-react'

import { AccountingError } from './AccountingErrorBoundary'
import { EmptyState, LoadingState, NoResultsState, SuccessDialog } from '@/components/shared/states'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription,
} from '@/components/ui/sheet'
import {
  Popover, PopoverContent, PopoverTrigger,
} from '@/components/ui/popover'
import {
  Collapsible, CollapsibleContent, CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogFooter,
  AlertDialogTitle, AlertDialogDescription, AlertDialogAction, AlertDialogCancel,
} from '@/components/ui/alert-dialog'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import { Calendar } from '@/components/ui/calendar'
import { usePropertyStore } from '@/lib/store'

// ── Types ────────────────────────────────────────────────────────
interface Account {
  id: string; code: string; name: string; type: string; parentId?: string | null;
}

interface JournalLine {
  id: string
  account: Account
  subAccount?: Account | null
  ledgerFolio?: string | null
  debit: number
  credit: number
  narration?: string | null
  remarks?: string | null
}

interface JournalEntry {
  id: string
  date: string
  description: string
  reference?: string | null
  fiscalYear?: string | null
  voucherType?: string | null
  voucherNo?: string | null
  narration?: string | null
  attachments?: string | null
  status: string
  sourceModule?: string | null
  createdBy?: string | null
  postedBy?: string | null
  postedAt?: string | null
  createdAt: string
  lines: JournalLine[]
  totalDebit?: number
  totalCredit?: number
}

interface Pagination {
  page: number; limit: number; total: number; totalPages: number;
}

interface EntryFormLine {
  tempId: string
  lineId?: string
  accountId: string
  subAccountId: string
  ledgerFolio: string
  debit: string
  credit: string
  remarks: string
}

// ── Constants ────────────────────────────────────────────────────
const SOURCE_MODULES = [
  { value: 'all', label: 'All Modules' },
  { value: 'manual', label: 'Manual' },
  { value: 'front_desk', label: 'Front Desk' },
  { value: 'pos', label: 'POS (F&B)' },
  { value: 'payroll', label: 'Payroll' },
  { value: 'inventory', label: 'Inventory' },
  { value: 'events', label: 'Events' },
  { value: 'night_audit', label: 'Night Audit' },
  { value: 'invoice_payment', label: 'Invoice Payment' },
  { value: 'folio_settlement', label: 'Folio Settlement' },
] as const

const SOURCE_MODULE_LABELS: Record<string, string> = {
  manual: 'Manual', front_desk: 'Front Desk', pos: 'POS', payroll: 'Payroll',
  inventory: 'Inventory', events: 'Events', night_audit: 'Night Audit',
  invoice_payment: 'Invoice', folio_settlement: 'Folio Settlement',
}

const AUTO_POST_MODULES = [
  { key: 'front_desk', label: 'Room Revenue', icon: Building2, color: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' },
  { key: 'pos', label: 'F&B', icon: UtensilsCrossed, color: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300' },
  { key: 'payroll', label: 'Payroll', icon: Users, color: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300' },
  { key: 'inventory', label: 'Inventory', icon: Package, color: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' },
  { key: 'events', label: 'Events', icon: PartyPopper, color: 'bg-pink-100 text-pink-700 dark:bg-pink-950 dark:text-pink-300' },
  { key: 'night_audit', label: 'Night Audit', icon: Moon, color: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300' },
] as const

const VOUCHER_TYPES = [
  { value: 'Journal', label: 'Journal' },
  { value: 'Payment', label: 'Payment' },
  { value: 'Receipt', label: 'Receipt' },
  { value: 'Contra', label: 'Contra' },
  { value: 'Sales', label: 'Sales' },
  { value: 'Purchase', label: 'Purchase' },
] as const

const FISCAL_YEARS = [
  { value: '2082/83', label: '2082/83' },
  { value: '2081/82', label: '2081/82' },
] as const

// Voucher prefix mapping: Journal→JV, Payment→PV, Receipt→RV, Sales→SV, Contra→CV, Purchase→PV
const VOUCHER_PREFIX_MAP: Record<string, string> = {
  Journal: 'JV',
  Payment: 'PV',
  Receipt: 'RV',
  Sales: 'SV',
  Contra: 'CV',
  Purchase: 'PV',
}

// Fiscal year start dates (Baisakh 1 of that FY in AD)
const FY_START_DATES: Record<string, string> = {
  '2082/83': '2025-04-14', // Baisakh 1, 2082 BS ≈ April 14, 2025
  '2081/82': '2024-04-13', // Baisakh 1, 2081 BS ≈ April 13, 2024
}

// Fiscal year end dates (Chaitra end of that FY in AD)
const FY_END_DATES: Record<string, string> = {
  '2082/83': '2026-04-13',
  '2081/82': '2025-04-13',
}

// Attachment constraints
const MAX_ATTACHMENT_SIZE = 1 * 1024 * 1024 // 1MB
const ACCEPTED_FILE_TYPES = '.pdf,.jpeg,.jpg,.png,.xlsx,.xls,.doc,.docx,.txt'
const ACCEPTED_EXTENSIONS = ['pdf', 'jpeg', 'jpg', 'png', 'xlsx', 'xls', 'doc', 'docx', 'txt']

function createEmptyLine(): EntryFormLine {

  return {
    tempId: crypto.randomUUID(),
    accountId: '',
    subAccountId: '',
    ledgerFolio: '',
    debit: '',
    credit: '',
    remarks: '',
  }
}

// ── StatusBadge ─────────────────────────────────────────────────
function StatusBadge({ status }: { status: string }) {
  const config: Record<string, string> = {
    draft: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-950 dark:text-yellow-300',
    posted: 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300',
    voided: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
  }
  return (
    <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium capitalize', config[status] || 'bg-gray-100 text-gray-800')}>
      {status}
    </span>
  )
}

// ── Source Module Badge ──────────────────────────────────────────
function SourceBadge({ module }: { module?: string | null }) {
  if (!module) return <span className="text-xs text-muted-foreground">—</span>
  return (
    <Badge variant="outline" className="text-[10px] font-normal gap-1">
      {SOURCE_MODULE_LABELS[module] || module}
    </Badge>
  )
}

// ── Main Component ───────────────────────────────────────────────
export function JournalView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()

  // Filter state
  const [statusFilter, setStatusFilter] = useState('all')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [sourceModule, setSourceModule] = useState('all')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const limit = 25

  // UI state
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [editingEntry, setEditingEntry] = useState<JournalEntry | null>(null)
  const [viewingEntry, setViewingEntry] = useState<JournalEntry | null>(null)
  const [postSuccess, setPostSuccess] = useState<{ title: string; description?: string; details?: { label: string; value: ReactNode }[] } | null>(null)
  const [autoPostOpen, setAutoPostOpen] = useState(false)

  // Form state (correction 2: no formDesc, no formRef)
  const [formDate, setFormDate] = useState(getTodayString())
  const [formSource, setFormSource] = useState('manual')
  const [formStatus, setFormStatus] = useState<'draft' | 'posted'>('draft')
  const [formFiscalYear, setFormFiscalYear] = useState('2082/83')
  const [formVoucherType, setFormVoucherType] = useState('Journal')
  const [formVoucherNo, setFormVoucherNo] = useState('')
  const [formNarration, setFormNarration] = useState('')
  const [formAttachments, setFormAttachments] = useState<string[]>([])
  const [formLines, setFormLines] = useState<EntryFormLine[]>([
    createEmptyLine(), createEmptyLine(),
  ])

  // Correction 4: Print dialog state
  const [showPrintDialog, setShowPrintDialog] = useState(false)
  const [savedEntry, setSavedEntry] = useState<JournalEntry | null>(null)

  // Correction 6: Delete confirmation state
  const [deleteLineId, setDeleteLineId] = useState<string | null>(null)

  // Correction 6: Drag-and-drop state
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null)

  // Correction 10: RF Popover state
  const [rfPopoverLineId, setRfPopoverLineId] = useState<string | null>(null)

  // Correction 11: Date popover open state
  const [datePopoverOpen, setDatePopoverOpen] = useState(false)

  // Refs for focus management (correction 3)
  const narrationRef = useRef<HTMLTextAreaElement>(null)
  const saveButtonRef = useRef<HTMLButtonElement>(null)
  const prevFormFiscalYear = useRef(formFiscalYear)
  const prevFormVoucherType = useRef(formVoucherType)

  const isFormOpen = showCreate || !!editingEntry

  // ── Queries ─────────────────────────────────────────────────
  const queryParams = useMemo(() => {
    const p = new URLSearchParams()
    if (statusFilter !== 'all') p.set('status', statusFilter)
    if (startDate) p.set('startDate', startDate)
    if (endDate) p.set('endDate', endDate)
    if (sourceModule !== 'all') p.set('sourceModule', sourceModule)
    if (search) p.set('search', search)
    p.set('page', String(page))
    p.set('limit', String(limit))
    return p.toString()
  }, [statusFilter, startDate, endDate, sourceModule, search, page])

  const { data, isLoading, isError, error } = useQuery<{ entries: JournalEntry[]; pagination: Pagination }>({
    queryKey: ['journal-entries', pid, queryParams],
    queryFn: () => apiFetch(`/api/accounting?${queryParams}`),
  })

  const { data: accountsData } = useQuery<{ accounts: Account[] }>({
    queryKey: ['accounts-list', pid, 'active'],
    queryFn: () => apiFetch('/api/accounts?active=true'),
    staleTime: 5 * 60 * 1000,
  })
  const accounts = accountsData?.accounts ?? []

  const entries = data?.entries ?? []
  const pagination = data?.pagination

  // Auto-posting summary
  const autoPostSummary = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const e of entries) {
      if (e.sourceModule && e.sourceModule !== 'manual') {
        counts[e.sourceModule] = (counts[e.sourceModule] || 0) + 1
      }
    }
    return counts
  }, [entries])

  // ── Balance computation for form ──────────────────────────
  const totalDebit = formLines.reduce((s, l) => s + (parseFloat(l.debit) || 0), 0)
  const totalCredit = formLines.reduce((s, l) => s + (parseFloat(l.credit) || 0), 0)
  const balanceDiff = Math.abs(totalDebit - totalCredit)
  const isBalanced = balanceDiff <= 0.01

  // ── Line helpers ──────────────────────────────────────────
  const addLine = useCallback(() => setFormLines(prev => [...prev, createEmptyLine()]), [])
  const removeLine = useCallback((tempId: string) => {
    // Correction 3: prevent going below 2 lines
    setFormLines(prev => prev.length <= 2 ? prev : prev.filter(l => l.tempId !== tempId))
  }, [])
  const updateLine = useCallback((tempId: string, field: keyof EntryFormLine, value: string) => {
    setFormLines(prev => prev.map(l => l.tempId === tempId ? { ...l, [field]: value } : l))
  }, [])

  // When ledger account changes, clear sub-ledger
  const handleAccountChange = useCallback((tempId: string, accountId: string) => {
    setFormLines(prev => prev.map(l => l.tempId === tempId ? { ...l, accountId, subAccountId: '' } : l))
  }, [])

  // ── Sub-accounts filtered by selected ledger account ────────
  const getSubAccounts = useCallback((parentId: string) => {
    return accounts.filter(a => a.parentId === parentId)
  }, [accounts])

  const resetForm = useCallback(() => {
    setFormDate(getTodayString())
    setFormSource('manual')
    setFormStatus('draft')
    setFormFiscalYear('2082/83')
    setFormVoucherType('Journal')
    setFormVoucherNo('')
    setFormNarration('')
    setFormAttachments([])
    setFormLines([createEmptyLine(), createEmptyLine()])
  }, [])

  const populateFormFromEntry = useCallback((entry: JournalEntry) => {
    setFormDate(entry.date ? entry.date.split('T')[0] : getTodayString())
    setFormSource(entry.sourceModule || 'manual')
    setFormStatus('draft')
    setFormFiscalYear(entry.fiscalYear || '2082/83')
    setFormVoucherType(entry.voucherType || 'Journal')
    setFormVoucherNo(entry.voucherNo || '')
    setFormNarration(entry.narration || '')
    try {
      setFormAttachments(entry.attachments ? JSON.parse(entry.attachments) : [])
    } catch {
      setFormAttachments([])
    }
    setFormLines(entry.lines.map(l => ({
      tempId: l.id,
      lineId: l.id,
      accountId: l.account?.id,
      subAccountId: l.subAccount?.id || '',
      ledgerFolio: l.ledgerFolio || '',
      debit: l.debit > 0 ? String(l.debit) : '',
      credit: l.credit > 0 ? String(l.credit) : '',
      remarks: l.remarks || '',
    })))
  }, [])

  // ── Correction 7: Fiscal year & date sync ───────────────────
  const handleFiscalYearChange = useCallback((fy: string) => {
    setFormFiscalYear(fy)
    // Auto-fix date to start of the fiscal year
    const startDateForFY = FY_START_DATES[fy]
    if (startDateForFY) {
      setFormDate(startDateForFY)
    }
  }, [])

  const handleDateChange = useCallback((date: string) => {
    setFormDate(date)
    // Check if date matches fiscal year range and auto-update FY
    if (date) {
      const dateObj = new Date(date)
      for (const [fy, startStr] of Object.entries(FY_START_DATES)) {
        const endStr = FY_END_DATES[fy]
        if (endStr) {
          const start = new Date(startStr)
          const end = new Date(endStr)
          if (dateObj >= start && dateObj <= end) {
            setFormFiscalYear(fy)
            break
          }
        }
      }
    }
  }, [])

  // ── Correction 8: Voucher & voucher no sync ──────────────────
  useEffect(() => {
    const fyChanged = prevFormFiscalYear.current !== formFiscalYear
    const vtChanged = prevFormVoucherType.current !== formVoucherType

    if (fyChanged || vtChanged) {
      prevFormFiscalYear.current = formFiscalYear
      prevFormVoucherType.current = formVoucherType

      // Fetch new voucher number from API
      const fetchVoucherNo = async () => {
        try {
          const prefix = VOUCHER_PREFIX_MAP[formVoucherType] || 'JV'
          const fyShort = formFiscalYear.replace('/', '')
          const res = await apiFetch<{ voucherNo: string }>(
            `/api/accounting/voucher-no?voucherType=${formVoucherType}&fiscalYear=${formFiscalYear}`
          )
          if (res?.voucherNo) {
            setFormVoucherNo(res.voucherNo)
          } else {
            // Fallback format: "RV-82/83-01"
            const fyParts = formFiscalYear.split('/')
            setFormVoucherNo(`${prefix}-${fyParts[0].slice(-2)}/${fyParts[1]}-01`)
          }
        } catch {
          // Fallback format on error
          const prefix = VOUCHER_PREFIX_MAP[formVoucherType] || 'JV'
          const fyParts = formFiscalYear.split('/')
          setFormVoucherNo(`${prefix}-${fyParts[0].slice(-2)}/${fyParts[1]}-01`)
        }
      }
      fetchVoucherNo()
    }
  }, [formFiscalYear, formVoucherType])

  // ── Mutations ─────────────────────────────────────────────
  const createMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiFetch<JournalEntry>('/api/accounting', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: (newEntry) => {
      toast.success('Journal entry created')
      queryClient.invalidateQueries({ queryKey: ['journal-entries', pid] })
      if (formStatus === 'posted' && newEntry?.id) {
        return apiFetch(`/api/accounting/${newEntry.id}`, { method: 'POST' })
          .then(() => { toast.success('Entry posted') })
          .catch(() => toast.error('Entry created but posting failed'))
      }
      // Correction 4: Show print dialog after save
      setSavedEntry(newEntry)
      setShowPrintDialog(true)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to create entry'),
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      apiFetch<JournalEntry>(`/api/accounting/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: (updatedEntry) => {
      toast.success('Journal entry updated')
      queryClient.invalidateQueries({ queryKey: ['journal-entries', pid] })
      // Correction 4: Show print dialog after save
      setSavedEntry(updatedEntry)
      setShowPrintDialog(true)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to update entry'),
  })

  const postMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/accounting/${id}`, { method: 'POST' }),
    onSuccess: () => {
      setPostSuccess({
        title: 'Journal entry posted',
        description: 'The entry has been posted to the ledger.',
        details: viewingEntry
          ? [
              { label: 'Voucher', value: viewingEntry.voucherNo || '—' },
              { label: 'Date', value: formatDateShort(viewingEntry.date) },
              { label: 'Amount', value: formatNPR(viewingEntry.totalDebit ?? viewingEntry.lines.reduce((s, l) => s + l.debit, 0)) },
            ]
          : undefined,
      })
      setViewingEntry(null)
      queryClient.invalidateQueries({ queryKey: ['journal-entries', pid] })
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to post entry'),
  })

  const voidMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/accounting/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Journal entry voided')
      setViewingEntry(null)
      queryClient.invalidateQueries({ queryKey: ['journal-entries', pid] })
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to void entry'),
  })

  // ── Build body for save (correction 2: no formDesc, no formRef) ──
  const buildBody = useCallback((forceDraft = false) => {
    const validLines = formLines.filter(l => l.accountId && (parseFloat(l.debit) > 0 || parseFloat(l.credit) > 0))
    if (validLines.length < 2) { toast.error('At least 2 lines with account and amount required'); return null }
    if (!isBalanced) { toast.error(`Entry unbalanced (off by Rs ${balanceDiff.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`); return null }

    // Correction 11: Narration is compulsory
    if (!formNarration.trim()) { toast.error('Narration is required'); return null }

    const lines = validLines.map(l => ({
      ...(l.lineId ? { id: l.lineId } : {}),
      accountId: l.accountId,
      subAccountId: l.subAccountId || null,
      ledgerFolio: l.ledgerFolio || null,
      debit: parseFloat(l.debit) || 0,
      credit: parseFloat(l.credit) || 0,
      remarks: l.remarks || null,
    }))

    return {
      date: formDate,
      description: formNarration, // Use narration as description since we removed Description field
      reference: null,
      sourceModule: formSource,
      fiscalYear: formFiscalYear,
      voucherType: formVoucherType,
      voucherNo: formVoucherNo,
      narration: formNarration || null,
      attachments: formAttachments.length > 0 ? JSON.stringify(formAttachments) : null,
      status: forceDraft ? 'draft' : formStatus,
      lines,
    }
  }, [formLines, formDate, formSource, formFiscalYear, formVoucherType, formVoucherNo, formNarration, formAttachments, formStatus, isBalanced, balanceDiff])

  // ── Handlers ──────────────────────────────────────────────
  const handleSave = useCallback(() => {
    const body = buildBody()
    if (!body) return

    if (editingEntry) {
      updateMutation.mutate({ id: editingEntry.id, body }, { onSuccess: () => { setEditingEntry(null); resetForm() } })
    } else {
      createMutation.mutate(body, { onSuccess: () => { setShowCreate(false); resetForm() } })
    }
  }, [editingEntry, buildBody, createMutation, updateMutation, resetForm])

  const handleSaveAndNew = useCallback(() => {
    const body = buildBody()
    if (!body) return

    if (editingEntry) {
      updateMutation.mutate({ id: editingEntry.id, body }, { onSuccess: () => { setEditingEntry(null); resetForm(); setShowCreate(true) } })
    } else {
      createMutation.mutate(body, { onSuccess: () => { resetForm(); setShowCreate(true) } })
    }
  }, [editingEntry, buildBody, createMutation, updateMutation, resetForm])

  const handleDraft = useCallback(() => {
    const body = buildBody(true)
    if (!body) return

    if (editingEntry) {
      updateMutation.mutate({ id: editingEntry.id, body }, { onSuccess: () => { setEditingEntry(null); resetForm() } })
    } else {
      createMutation.mutate(body, { onSuccess: () => { setShowCreate(false); resetForm() } })
    }
  }, [editingEntry, buildBody, createMutation, updateMutation, resetForm])

  const handleEdit = useCallback((entry: JournalEntry) => {
    setEditingEntry(entry)
    populateFormFromEntry(entry)
  }, [populateFormFromEntry])

  const handleAutoPostFilter = useCallback((mod: string) => {
    setSourceModule(mod)
    setPage(1)
  }, [])

  const clearFilters = useCallback(() => {
    setStatusFilter('all'); setStartDate(''); setEndDate(''); setSourceModule('all'); setSearch(''); setPage(1)
  }, [])

  const hasActiveFilters = statusFilter !== 'all' || startDate || endDate || sourceModule !== 'all' || !!search

  // ── Attachment helpers (correction 5: validate size & type) ────
  const handleFileSelect = useCallback(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.accept = ACCEPTED_FILE_TYPES
    input.onchange = () => {
      if (input.files) {
        const validNames: string[] = []
        for (const f of Array.from(input.files)) {
          // Validate size
          if (f.size > MAX_ATTACHMENT_SIZE) {
            toast.error(`${f.name} exceeds 1MB limit`)
            continue
          }
          // Validate extension
          const ext = f.name.split('.').pop()?.toLowerCase()
          if (!ext || !ACCEPTED_EXTENSIONS.includes(ext)) {
            toast.error(`${f.name}: Unsupported file type`)
            continue
          }
          validNames.push(f.name)
        }
        if (validNames.length > 0) {
          setFormAttachments(prev => [...prev, ...validNames])
        }
      }
    }
    input.click()
  }, [])

  const removeAttachment = useCallback((idx: number) => {
    setFormAttachments(prev => prev.filter((_, i) => i !== idx))
  }, [])

  const openCreate = useCallback(() => {
    resetForm()
    // Trigger voucher number fetch
    const fetchInitialVoucherNo = async () => {
      try {
        const res = await apiFetch<{ voucherNo: string }>(
          `/api/accounting/voucher-no?voucherType=Journal&fiscalYear=2082/83`
        )
        if (res?.voucherNo) {
          setFormVoucherNo(res.voucherNo)
        } else {
          setFormVoucherNo('JV-82/83-01')
        }
      } catch {
        setFormVoucherNo('JV-82/83-01')
      }
    }
    fetchInitialVoucherNo()
    // Set date to start of default FY
    setFormDate(FY_START_DATES['2082/83'] || getTodayString())
    setShowCreate(true)
  }, [resetForm])

  const closeForm = useCallback(() => {
    setShowCreate(false)
    setEditingEntry(null)
    resetForm()
  }, [resetForm])

  // ── Correction 3: Keyboard handler for debit/credit inputs ────
  const handleLineKeyDown = useCallback((e: React.KeyboardEvent, line: EntryFormLine, idx: number) => {
    if (e.key === 'Enter' || e.key === 'Tab') {
      const hasAccount = !!line.accountId
      const hasAmount = (parseFloat(line.debit) > 0) || (parseFloat(line.credit) > 0)

      if (hasAccount && hasAmount) {
        // Check if minimum 2 lines have data — if yes, add new line
        const linesWithData = formLines.filter(l => l.accountId && (parseFloat(l.debit) > 0 || parseFloat(l.credit) > 0))
        if (linesWithData.length >= 2) {
          // Only auto-add if this is the last line
          if (idx === formLines.length - 1) {
            e.preventDefault()
            addLine()
          }
        }
      } else {
        // No input — jump focus to narration textarea
        e.preventDefault()
        if (narrationRef.current) {
          narrationRef.current.focus()
        }
      }
    }
  }, [formLines, addLine])

  // ── Correction 3: Narration keydown — Tab to Save button ──────
  const handleNarrationKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault()
      if (saveButtonRef.current) {
        saveButtonRef.current.focus()
      }
    }
  }, [])

  // ── Correction 6: Drag-and-drop handlers ──────────────────────
  const handleDragStart = useCallback((idx: number) => {
    setDragIndex(idx)
  }, [])

  const handleDragOver = useCallback((e: React.DragEvent, idx: number) => {
    e.preventDefault()
    setDragOverIndex(idx)
  }, [])

  const handleDrop = useCallback((e: React.DragEvent, dropIdx: number) => {
    e.preventDefault()
    if (dragIndex !== null && dragIndex !== dropIdx) {
      setFormLines(prev => {
        const newLines = [...prev]
        const [moved] = newLines.splice(dragIndex, 1)
        newLines.splice(dropIdx, 0, moved)
        return newLines
      })
    }
    setDragIndex(null)
    setDragOverIndex(null)
  }, [dragIndex])

  const handleDragEnd = useCallback(() => {
    setDragIndex(null)
    setDragOverIndex(null)
  }, [])

  // ── Correction 6: Delete line with confirmation ──────────────
  const confirmDeleteLine = useCallback(() => {
    if (deleteLineId) {
      removeLine(deleteLineId)
      setDeleteLineId(null)
    }
  }, [deleteLineId, removeLine])

  // ── Correction 10: RF Popover data query ──────────────────────
  const { data: rfStatementData } = useQuery<{ entries: Array<{ date: string; description: string; debit: number; credit: number }> }>({
    queryKey: ['account-statement', pid, rfPopoverLineId],
    queryFn: () => {
      const line = formLines.find(l => l.tempId === rfPopoverLineId)
      if (!line?.accountId) return Promise.resolve({ entries: [] })
      return apiFetch(`/api/accounting/statement?accountId=${line.accountId}`)
    },
    enabled: !!rfPopoverLineId && !!formLines.find(l => l.tempId === rfPopoverLineId)?.accountId,
  })

  // ── Render ────────────────────────────────────────────────
  const isSaving = createMutation.isPending || updateMutation.isPending

  return (
    <TooltipProvider delayDuration={300}>
    <div className="flex flex-1 flex-col gap-4 p-4 md:p-6 overflow-y-auto">
      {/* ── Header ────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold tracking-tight">Journal Entries</h1>
          <p className="text-xs text-muted-foreground">Double-entry bookkeeping journal</p>
        </div>
        <Button size="sm" className="h-8 text-xs gap-1.5" onClick={openCreate}>
          <Plus className="h-3.5 w-3.5" /> New Journal Entry
        </Button>
      </div>

      {/* ── Filter Bar ────────────────────────────────────── */}
      <Card className="py-0">
        <CardContent className="p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={statusFilter} onValueChange={v => { setStatusFilter(v); setPage(1) }}>
              <SelectTrigger className="w-[120px] h-8 text-xs"><SelectValue placeholder="Status" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="draft">Draft</SelectItem>
                <SelectItem value="posted">Posted</SelectItem>
                <SelectItem value="voided">Voided</SelectItem>
              </SelectContent>
            </Select>

            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm" className={cn('h-8 text-xs gap-1.5', startDate && 'border-primary/50 bg-primary/5')}>
                  <Filter className="h-3 w-3" />
                  {startDate ? formatDateShort(startDate) : 'Date Range'}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-3" align="start">
                <div className="space-y-2">
                  <Label className="text-xs">Start Date</Label>
                  <Input type="date" className="h-8 text-xs" value={startDate} onChange={e => { setStartDate(e.target.value); setPage(1) }} />
                  <Label className="text-xs">End Date</Label>
                  <Input type="date" className="h-8 text-xs" value={endDate} onChange={e => { setEndDate(e.target.value); setPage(1) }} />
                  {(startDate || endDate) && (
                    <Button variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => { setStartDate(''); setEndDate(''); setPage(1) }}>Clear dates</Button>
                  )}
                </div>
              </PopoverContent>
            </Popover>

            <Select value={sourceModule} onValueChange={v => { setSourceModule(v); setPage(1) }}>
              <SelectTrigger className="w-[140px] h-8 text-xs"><SelectValue placeholder="Source" /></SelectTrigger>
              <SelectContent>
                {SOURCE_MODULES.map(m => (
                  <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search voucher no / narration..."
                value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}
                className={cn('pl-8 h-8 text-xs', search && 'pr-6')}
              />
              {search && (
                <button type="button" className="absolute right-1.5 top-1/2 -translate-y-1/2 size-5 inline-flex items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50 text-red-600 hover:bg-red-200 transition-colors" onClick={() => { setSearch(''); setPage(1) }}>
                  <X className="size-3" strokeWidth={2.5} />
                </button>
              )}
            </div>

            {hasActiveFilters && (
              <Button variant="ghost" size="sm" className="h-8 text-[11px] text-muted-foreground" onClick={clearFilters}>
                <X className="h-3 w-3 mr-1" /> Clear
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ── Auto-Posting Integration Panel ─────────────────── */}
      <Collapsible open={autoPostOpen} onOpenChange={setAutoPostOpen}>
        <CollapsibleTrigger asChild>
          <Button variant="ghost" size="sm" className="h-7 text-[11px] gap-1 text-muted-foreground hover:text-foreground w-fit">
            {autoPostOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            Auto-Posted by Module
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="flex flex-wrap gap-2 mt-1 mb-1">
            {AUTO_POST_MODULES.map(m => {
              const count = autoPostSummary[m.key] || 0
              if (count === 0) return null
              const Icon = m.icon
              return (
                <Tooltip key={m.key}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={() => handleAutoPostFilter(m.key)}
                      className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors hover:ring-2 hover:ring-primary/30', m.color)}
                    >
                      <Icon className="h-3 w-3" />
                      {m.label}
                      <Badge variant="secondary" className="ml-1 h-4 min-w-[18px] text-[10px] px-1 justify-center">{count}</Badge>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Filter by {m.label}</TooltipContent>
                </Tooltip>
              )
            })}
            {Object.keys(autoPostSummary).length === 0 && (
              <p className="text-xs text-muted-foreground py-1">No auto-posted entries in current view</p>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>

      {/* ── Entries Table ──────────────────────────────────── */}
      <Card className="py-0">
        <CardContent className="p-0">
          <ScrollArea className="max-h-[calc(100vh-380px)]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                <TableRow>
                  <TableHead className="w-8" />
                  <TableHead className="text-xs">Date</TableHead>
                  <TableHead className="text-xs">Voucher No.</TableHead>
                  <TableHead className="text-xs">Narration</TableHead>
                  <TableHead className="text-xs text-right">Total Debit</TableHead>
                  <TableHead className="text-xs text-right">Total Credit</TableHead>
                  <TableHead className="text-xs">Status</TableHead>
                  <TableHead className="text-xs w-[80px]">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-4">
                      <LoadingState variant="table" rows={8} columns={6} />
                    </TableCell>
                  </TableRow>
                ) : isError ? (
                  <TableRow>
                    <TableCell colSpan={8}>
                      <AccountingError error={error} onRetry={() => queryClient.invalidateQueries({ queryKey: ['journal-entries', pid] })} title="Failed to load journal entries" />
                    </TableCell>
                  </TableRow>
                ) : entries.length === 0 ? (
                  hasActiveFilters ? (
                    // ⑥ No Results — filters matched nothing
                    <TableRow>
                      <TableCell colSpan={8} className="p-0">
                        <NoResultsState
                          query={search || undefined}
                          searchLabel="journal entries"
                          filterNote={[
                            statusFilter !== 'all' ? `Status: ${statusFilter}` : null,
                            sourceModule !== 'all' ? `Source: ${sourceModule}` : null,
                            (startDate || endDate) ? `Period: ${startDate || '…'} → ${endDate || '…'}` : null,
                          ].filter(Boolean).join(' · ') || undefined}
                          onClear={clearFilters}
                        />
                      </TableCell>
                    </TableRow>
                  ) : (
                    // ① Empty — no journal entries at all
                    <TableRow>
                      <TableCell colSpan={8} className="p-0">
                        <EmptyState
                          icon={FileText}
                          title="No journal entries yet"
                          description="Manual and automatic journal entries will appear here."
                        />
                      </TableCell>
                    </TableRow>
                  )
                ) : (
                  entries.map(entry => {
                    const isExpanded = expandedId === entry.id
                    const tDebit = entry.totalDebit ?? entry.lines.reduce((s, l) => s + l.debit, 0)
                    const tCredit = entry.totalCredit ?? entry.lines.reduce((s, l) => s + l.credit, 0)
                    return (
                      <Fragment key={entry.id}>
                        <TableRow className={cn('cursor-pointer hover:bg-muted/50', isExpanded && 'bg-muted/30')}>
                          <TableCell className="w-8" onClick={() => setExpandedId(isExpanded ? null : entry.id)}>
                            <span className={cn('inline-block transition-transform text-[10px] text-muted-foreground', isExpanded && 'rotate-90')}>▶</span>
                          </TableCell>
                          <TableCell className="text-xs whitespace-nowrap" onClick={() => setViewingEntry(entry)}>
                            {formatDateShort(entry.date)}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground font-mono" onClick={() => setViewingEntry(entry)}>
                            {entry.voucherNo || '—'}
                          </TableCell>
                          <TableCell className="font-medium text-xs max-w-[200px] truncate" onClick={() => setViewingEntry(entry)}>
                            {entry.narration || entry.description}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs whitespace-nowrap" onClick={() => setViewingEntry(entry)}>
                            Rs {tDebit.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs whitespace-nowrap" onClick={() => setViewingEntry(entry)}>
                            Rs {tCredit.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </TableCell>
                          <TableCell onClick={() => setViewingEntry(entry)}><StatusBadge status={entry.status} /></TableCell>
                          <TableCell>
                            <div className="flex items-center gap-0.5">
                              <Tooltip><TooltipTrigger asChild>
                                <Button variant="ghost" size="icon" className="size-7" onClick={() => setViewingEntry(entry)}><Eye className="h-3.5 w-3.5" /></Button>
                              </TooltipTrigger><TooltipContent>View details</TooltipContent></Tooltip>
                              {entry.status === 'draft' && (
                                <Tooltip><TooltipTrigger asChild>
                                  <Button variant="ghost" size="icon" className="size-7" onClick={() => handleEdit(entry)}><Pencil className="h-3.5 w-3.5" /></Button>
                                </TooltipTrigger><TooltipContent>Edit</TooltipContent></Tooltip>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>

                        {/* Expanded row: inline lines preview (correction 10: renamed labels) */}
                        {isExpanded && (
                          <TableRow className="bg-muted/20">
                            <TableCell colSpan={8} className="px-6 py-3">
                              <div className="rounded-lg border bg-background">
                                <Table>
                                  <TableHeader>
                                    <TableRow>
                                      <TableHead className="text-[11px]">SN</TableHead>
                                      <TableHead className="text-[11px]">Ledger Account</TableHead>
                                      <TableHead className="text-[11px] hidden sm:table-cell">Sub Ledger</TableHead>
                                      <TableHead className="text-[11px] hidden md:table-cell">RF</TableHead>
                                      <TableHead className="text-[11px] text-right">Debit</TableHead>
                                      <TableHead className="text-[11px] text-right">Credit</TableHead>
                                      <TableHead className="text-[11px] hidden lg:table-cell">Remarks</TableHead>
                                    </TableRow>
                                  </TableHeader>
                                  <TableBody>
                                    {entry.lines.map((line, idx) => (
                                      <TableRow key={line.id}>
                                        <TableCell className="text-[11px] text-center">{idx + 1}</TableCell>
                                        <TableCell className="font-mono text-[11px]">
                                          {line.account?.code ?? ''} — {line.account?.name ?? ''}
                                        </TableCell>
                                        <TableCell className="text-[11px] text-muted-foreground hidden sm:table-cell">
                                          {line.subAccount ? `${line.subAccount.code} — ${line.subAccount.name}` : '—'}
                                        </TableCell>
                                        <TableCell className="text-[11px] text-muted-foreground hidden md:table-cell">
                                          {line.ledgerFolio || '—'}
                                        </TableCell>
                                        <TableCell className="text-right font-mono text-[11px]">
                                          {line.debit > 0 ? `Rs ${line.debit.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                                        </TableCell>
                                        <TableCell className="text-right font-mono text-[11px]">
                                          {line.credit > 0 ? `Rs ${line.credit.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                                        </TableCell>
                                        <TableCell className="text-[11px] text-muted-foreground hidden lg:table-cell">
                                          {line.remarks || '—'}
                                        </TableCell>
                                      </TableRow>
                                    ))}
                                  </TableBody>
                                </Table>
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </Fragment>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </ScrollArea>

          {/* ── Pagination ─────────────────────────────────── */}
            {pagination && pagination.totalPages > 1 && (
              <div className="flex items-center justify-between px-4 py-2.5 border-t">
                <p className="text-[11px] text-muted-foreground">
                  Showing {((pagination.page - 1) * pagination.limit) + 1}–{Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total}
                </p>
                <div className="flex items-center gap-1">
                  <Button variant="outline" size="icon" className="size-7" disabled={pagination.page <= 1} onClick={() => setPage(p => p - 1)}>
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </Button>
                  <span className="text-xs px-2">Page {pagination.page} / {pagination.totalPages}</span>
                  <Button variant="outline" size="icon" className="size-7" disabled={pagination.page >= pagination.totalPages} onClick={() => setPage(p => p + 1)}>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

      {/* ═══════════════════════════════════════════════════════════════
          Correction 1: SOLO FULL PAGE (not Sheet) — state-based overlay
          ═══════════════════════════════════════════════════════════════ */}
      {isFormOpen && (
        <div className="fixed inset-0 z-50 bg-background overflow-y-auto">
          <div className="mx-auto max-w-5xl w-full p-4 md:p-6 space-y-4">
            {/* Header — Correction 9: Single Close button with red circle X */}
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold tracking-tight">
                  {editingEntry ? 'Edit Journal Entries' : 'New Journal Entries'}
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {editingEntry ? 'Modify the journal entry details and lines' : 'Create a new double-entry journal entry'}
                </p>
              </div>
              <button
                type="button"
                onClick={closeForm}
                className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50 transition-colors"
              >
                <span className="inline-flex items-center justify-center size-5 rounded-full bg-red-500 text-white">
                  <X className="size-3" strokeWidth={2.5} />
                </span>
                Close
              </button>
            </div>

            <Separator />

            {/* Row 1: Metadata Fields — Correction 11: Compulsory * markers */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* Fiscal Year * */}
              <div className="space-y-1.5">
                <Label className="text-xs">Fiscal Year <span className="text-red-500">*</span></Label>
                <Select value={formFiscalYear} onValueChange={handleFiscalYearChange}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select fiscal year" /></SelectTrigger>
                  <SelectContent>
                    {FISCAL_YEARS.map(fy => (
                      <SelectItem key={fy.value} value={fy.value}>{fy.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Date * — Correction 11: Calendar popover with react-day-picker */}
              <div className="space-y-1.5">
                <Label className="text-xs">Date <span className="text-red-500">*</span></Label>
                <Popover open={datePopoverOpen} onOpenChange={setDatePopoverOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      className={cn(
                        "h-8 text-xs w-full justify-start text-left font-normal",
                        !formDate && "text-muted-foreground"
                      )}
                    >
                      <CalendarIcon className="mr-2 h-3.5 w-3.5" />
                      {formDate ? format(new Date(formDate), "dd MMM yyyy") : "Pick a date"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={formDate ? new Date(formDate) : undefined}
                      onSelect={(date) => {
                        if (date) {
                          handleDateChange(format(date, "yyyy-MM-dd"))
                        }
                        setDatePopoverOpen(false)
                      }}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
              </div>

              {/* Voucher Type * */}
              <div className="space-y-1.5">
                <Label className="text-xs">Voucher Type <span className="text-red-500">*</span></Label>
                <Select value={formVoucherType} onValueChange={setFormVoucherType}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select type" /></SelectTrigger>
                  <SelectContent>
                    {VOUCHER_TYPES.map(vt => (
                      <SelectItem key={vt.value} value={vt.value}>{vt.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Voucher No. (auto-generated) */}
              <div className="space-y-1.5">
                <Label className="text-xs">Voucher No.</Label>
                <Input className="h-8 text-xs font-mono bg-muted/50" value={formVoucherNo} readOnly />
              </div>
            </div>

            {/* Correction 2: Description and Reference fields REMOVED */}

            {/* Row 2: Entry Lines Table — Correction 10: Renamed labels, Correction 6: Drag-and-drop, Correction 11: * marker */}
            <div className="rounded-md border">
              <div className="flex items-center justify-between px-3 py-2 border-b bg-muted/30">
                <div className="flex items-center gap-2">
                  <p className="text-xs font-semibold">Entry Lines <span className="text-red-500">*</span></p>
                  <Badge variant="secondary" className="h-5 text-[10px] px-1.5 gap-1">
                    <Rows3 className="h-3 w-3" />
                    {formLines.length} Rows
                  </Badge>
                </div>
                <Button size="sm" variant="ghost" className="h-6 text-[11px] gap-1" onClick={addLine}>
                  <Plus className="h-3 w-3" /> Add Row
                </Button>
              </div>
              <ScrollArea className="max-h-[340px]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-[11px] w-[32px]" /> {/* Drag handle */}
                      <TableHead className="text-[11px] w-[40px] text-center">SN</TableHead>
                      <TableHead className="text-[11px]">Ledger Account</TableHead>
                      <TableHead className="text-[11px] hidden sm:table-cell">Sub Ledger</TableHead>
                      <TableHead className="text-[11px] hidden md:table-cell w-[70px]">RF</TableHead>
                      <TableHead className="text-[11px] text-right w-[100px]">Debit</TableHead>
                      <TableHead className="text-[11px] text-right w-[100px]">Credit</TableHead>
                      <TableHead className="text-[11px] hidden lg:table-cell">Remarks</TableHead>
                      <TableHead className="w-8" /> {/* Delete */}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {formLines.map((line, idx) => {
                      const subAccounts = line.accountId ? getSubAccounts(line.accountId) : []
                      const isDragging = dragIndex === idx
                      const isDragOver = dragOverIndex === idx
                      return (
                        <TableRow
                          key={line.tempId}
                          className={cn(
                            isDragging && 'opacity-50',
                            isDragOver && 'border-t-2 border-t-primary',
                          )}
                          draggable
                          onDragStart={() => handleDragStart(idx)}
                          onDragOver={(e) => handleDragOver(e, idx)}
                          onDrop={(e) => handleDrop(e, idx)}
                          onDragEnd={handleDragEnd}
                        >
                          {/* Correction 6: GripVertical drag handle */}
                          <TableCell className="p-1.5">
                            <GripVertical className="h-3.5 w-3.5 text-muted-foreground cursor-grab active:cursor-grabbing" />
                          </TableCell>
                          <TableCell className="p-1.5 text-center text-[11px] text-muted-foreground">
                            {idx + 1}
                          </TableCell>
                          {/* Ledger Account (renamed from Account Head) */}
                          <TableCell className="p-1.5">
                            <Select value={line.accountId} onValueChange={v => handleAccountChange(line.tempId, v)}>
                              <SelectTrigger className="h-7 text-[11px]"><SelectValue placeholder="Select ledger" /></SelectTrigger>
                              <SelectContent>
                                {accounts.map(acc => (
                                  <SelectItem key={acc.id} value={acc.id}>
                                    {acc.code} — {acc.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </TableCell>
                          {/* Sub Ledger (renamed from Sub Account) */}
                          <TableCell className="p-1.5 hidden sm:table-cell">
                            <Select value={line.subAccountId} onValueChange={v => updateLine(line.tempId, 'subAccountId', v)} disabled={!line.accountId || subAccounts.length === 0}>
                              <SelectTrigger className="h-7 text-[11px]"><SelectValue placeholder={subAccounts.length === 0 ? 'No sub-ledgers' : 'Select sub'} /></SelectTrigger>
                              <SelectContent>
                                {subAccounts.map(acc => (
                                  <SelectItem key={acc.id} value={acc.id}>
                                    {acc.code} — {acc.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </TableCell>
                          {/* RF (renamed from LF) — Correction 10: Popover with previous entries */}
                          <TableCell className="p-1.5 hidden md:table-cell">
                            <Popover
                              open={rfPopoverLineId === line.tempId}
                              onOpenChange={(open) => {
                                if (open && line.accountId) {
                                  setRfPopoverLineId(line.tempId)
                                } else {
                                  setRfPopoverLineId(null)
                                }
                              }}
                            >
                              <PopoverTrigger asChild>
                                <Input
                                  placeholder="RF"
                                  className="h-7 text-[11px] w-[60px] cursor-pointer"
                                  value={line.ledgerFolio}
                                  onChange={e => updateLine(line.tempId, 'ledgerFolio', e.target.value)}
                                  onClick={() => {
                                    if (line.accountId) {
                                      setRfPopoverLineId(line.tempId)
                                    }
                                  }}
                                />
                              </PopoverTrigger>
                              <PopoverContent className="w-72 p-0" align="start">
                                <div className="p-2">
                                  <p className="text-[11px] font-semibold mb-2">Previous Entries for this Account</p>
                                  {rfStatementData?.entries && rfStatementData.entries.length > 0 ? (
                                    <div className="max-h-40 overflow-y-auto space-y-1">
                                      {rfStatementData.entries.map((entry, eIdx) => (
                                        <div key={eIdx} className="text-[10px] border-b border-border/50 pb-1 last:border-0">
                                          <div className="flex justify-between">
                                            <span className="text-muted-foreground">{formatDateShort(entry.date)}</span>
                                            <span className="font-medium truncate ml-2">{entry.description}</span>
                                          </div>
                                          <div className="flex justify-between mt-0.5 font-mono">
                                            {entry.debit > 0 && <span className="text-green-600">Dr: Rs {entry.debit.toLocaleString('en-IN')}</span>}
                                            {entry.credit > 0 && <span className="text-red-600">Cr: Rs {entry.credit.toLocaleString('en-IN')}</span>}
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    <p className="text-[10px] text-muted-foreground">No previous entries found</p>
                                  )}
                                </div>
                              </PopoverContent>
                            </Popover>
                          </TableCell>
                          {/* Debit — Correction 3: keyboard handler */}
                          <TableCell className="p-1.5">
                            <Input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="0.00"
                              className="h-7 text-[11px] text-right font-mono"
                              value={line.debit}
                              onChange={e => updateLine(line.tempId, 'debit', e.target.value)}
                              onKeyDown={(e) => handleLineKeyDown(e, line, idx)}
                            />
                          </TableCell>
                          {/* Credit — Correction 3: keyboard handler */}
                          <TableCell className="p-1.5">
                            <Input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="0.00"
                              className="h-7 text-[11px] text-right font-mono"
                              value={line.credit}
                              onChange={e => updateLine(line.tempId, 'credit', e.target.value)}
                              onKeyDown={(e) => handleLineKeyDown(e, line, idx)}
                            />
                          </TableCell>
                          <TableCell className="p-1.5 hidden lg:table-cell">
                            <Input placeholder="Remarks" className="h-7 text-[11px]" value={line.remarks} onChange={e => updateLine(line.tempId, 'remarks', e.target.value)} />
                          </TableCell>
                          {/* Correction 6: Delete with AlertDialog confirmation */}
                          <TableCell className="p-1.5">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-6 text-red-500 hover:text-red-700 hover:bg-red-50 disabled:opacity-30 dark:hover:bg-red-950/50"
                              onClick={() => setDeleteLineId(line.tempId)}
                              disabled={formLines.length <= 2}
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </ScrollArea>

              {/* Totals Section */}
              <div className="flex items-center justify-between px-3 py-2.5 border-t">
                <div className="flex items-center gap-4 text-[11px]">
                  <span>Total Debit: <strong className="font-mono">Rs {totalDebit.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></span>
                  <span>Total Credit: <strong className="font-mono">Rs {totalCredit.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></span>
                </div>
                <div className="flex items-center gap-2 text-[11px]">
                  <span>Balance: </span>
                  {isBalanced ? (
                    <Badge variant="outline" className="text-[11px] gap-1 text-green-700 border-green-300 bg-green-50 dark:text-green-400 dark:border-green-800 dark:bg-green-950">
                      <CheckCircle2 className="h-3 w-3" /> Rs 0.00
                    </Badge>
                  ) : (
                    <Badge variant="destructive" className="text-[11px] gap-1">
                      <XCircle className="h-3 w-3" /> Rs {balanceDiff.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </Badge>
                  )}
                </div>
              </div>
            </div>

            {/* Row 4: Narration — Correction 11: Compulsory * marker */}
            <div className="space-y-1.5">
              <Label className="text-xs">Narration <span className="text-red-500">*</span></Label>
              <Textarea
                ref={narrationRef}
                placeholder="Write about entries (compulsory)"
                className="min-h-[80px] text-xs"
                value={formNarration}
                onChange={e => setFormNarration(e.target.value)}
                onKeyDown={handleNarrationKeyDown}
              />
            </div>

            {/* Row 5: Attachments — Correction 5: 1MB limit & supported types */}
            <div className="space-y-2">
              <Label className="text-xs">Attached documents:</Label>
              <div className="rounded-md border border-dashed p-4">
                {formAttachments.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mb-3">
                    {formAttachments.map((name, idx) => (
                      <span key={idx} className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium">
                        <File className="h-3 w-3 text-muted-foreground" />
                        {name}
                        <button
                          type="button"
                          className="ml-0.5 inline-flex items-center justify-center rounded-full size-4 hover:bg-red-100 dark:hover:bg-red-950 text-muted-foreground hover:text-red-600 transition-colors"
                          onClick={() => removeAttachment(idx)}
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <Button variant="outline" size="sm" className="h-7 text-[11px] gap-1.5" onClick={handleFileSelect}>
                  <Paperclip className="h-3 w-3" /> Add Files
                </Button>
                <p className="text-[10px] text-muted-foreground mt-2">
                  Max 1MB per file. Supported: PDF, JPEG, JPG, PNG, Excel (.xlsx, .xls), Word (.doc, .docx), Text (.txt)
                </p>
              </div>
            </div>

            <Separator />

            {/* Footer Buttons */}
            <div className="flex items-center justify-end gap-2">
              <Button variant="outline" className="h-8 text-xs gap-1" onClick={handleDraft} disabled={isSaving}>
                {isSaving && <Loader2 className="h-3 w-3 animate-spin" />}
                Draft+
              </Button>
              <Button variant="outline" className="h-8 text-xs" onClick={handleSaveAndNew} disabled={isSaving || !isBalanced}>
                Save & New
              </Button>
              <Button ref={saveButtonRef} className="h-8 text-xs" onClick={handleSave} disabled={isSaving || !isBalanced}>
                {isSaving && <Loader2 className="h-3 w-3 mr-1.5 animate-spin" />}
                Save
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          Correction 4: Print popup dialog after save
          ═══════════════════════════════════════════════════════════════ */}
      <Dialog open={showPrintDialog} onOpenChange={setShowPrintDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Printer className="h-4 w-4" />
              Journal Entry Saved
            </DialogTitle>
            <DialogDescription>
              The journal entry has been saved successfully. You can print it now.
            </DialogDescription>
          </DialogHeader>
          {savedEntry && (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <p className="text-[10px] text-muted-foreground">Voucher No.</p>
                  <p className="font-mono font-medium">{savedEntry.voucherNo || '—'}</p>
                </div>
                <div>
                  <p className="text-[10px] text-muted-foreground">Date</p>
                  <p className="font-medium">{formatDateShort(savedEntry.date)}</p>
                </div>
                <div>
                  <p className="text-[10px] text-muted-foreground">Fiscal Year</p>
                  <p className="font-medium">{savedEntry.fiscalYear || '—'}</p>
                </div>
                <div>
                  <p className="text-[10px] text-muted-foreground">Status</p>
                  <StatusBadge status={savedEntry.status} />
                </div>
              </div>
              {savedEntry.narration && (
                <div>
                  <p className="text-[10px] text-muted-foreground">Narration</p>
                  <p>{savedEntry.narration}</p>
                </div>
              )}
              <div className="rounded-md border overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-[10px]">Ledger</TableHead>
                      <TableHead className="text-[10px] text-right">Debit</TableHead>
                      <TableHead className="text-[10px] text-right">Credit</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {savedEntry.lines.map((line, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="text-[10px] font-mono">{line.account?.code ?? ''} — {line.account?.name ?? ''}</TableCell>
                        <TableCell className="text-[10px] text-right font-mono">
                          {line.debit > 0 ? `Rs ${line.debit.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                        </TableCell>
                        <TableCell className="text-[10px] text-right font-mono">
                          {line.credit > 0 ? `Rs ${line.credit.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowPrintDialog(false)}>Close</Button>
            <Button onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5 mr-1.5" />
              Print
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ═══════════════════════════════════════════════════════════════
          Correction 6: Delete line confirmation AlertDialog
          ═══════════════════════════════════════════════════════════════ */}
      <AlertDialog open={!!deleteLineId} onOpenChange={(open) => { if (!open) setDeleteLineId(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this entry line?</AlertDialogTitle>
            <AlertDialogDescription>
              This action cannot be undone. The entry line will be permanently removed from the journal entry.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 text-white hover:bg-red-700 focus:ring-red-600"
              onClick={confirmDeleteLine}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── View Detail Sheet (correction 10: renamed labels) ── */}
      <Sheet open={!!viewingEntry} onOpenChange={open => { if (!open) setViewingEntry(null) }}>
        <SheetContent side="right" className="sm:max-w-lg w-full overflow-y-auto p-0">
          {viewingEntry && (
            <>
              <SheetHeader className="p-4 pb-0">
                <div className="flex items-center justify-between">
                  <SheetTitle className="text-sm">Journal Entry Detail</SheetTitle>
                  <StatusBadge status={viewingEntry.status} />
                </div>
                <SheetDescription className="text-xs">
                  {formatDateShort(viewingEntry.date)}
                  {viewingEntry.voucherNo && <span className="ml-2 font-mono">Voucher: {viewingEntry.voucherNo}</span>}
                </SheetDescription>
              </SheetHeader>

              <div className="p-4 space-y-4">
                {/* Description & metadata */}
                <div>
                  <p className="text-sm font-medium">{viewingEntry.description}</p>
                  <div className="flex items-center gap-2 mt-1 flex-wrap">
                    {viewingEntry.fiscalYear && (
                      <Badge variant="outline" className="text-[10px] gap-1">
                        FY: {viewingEntry.fiscalYear}
                      </Badge>
                    )}
                    {viewingEntry.voucherType && (
                      <Badge variant="outline" className="text-[10px] gap-1">
                        {viewingEntry.voucherType}
                      </Badge>
                    )}
                    <SourceBadge module={viewingEntry.sourceModule} />
                    <span className="text-[11px] text-muted-foreground">by {viewingEntry.createdBy || 'Unknown'}</span>
                  </div>
                </div>

                {/* Narration */}
                {viewingEntry.narration && (
                  <div className="rounded-md border bg-muted/20 px-3 py-2">
                    <p className="text-[10px] font-medium text-muted-foreground mb-0.5">Narration</p>
                    <p className="text-xs">{viewingEntry.narration}</p>
                  </div>
                )}

                <Separator />

                {/* Lines table — Correction 10: renamed labels */}
                <div className="rounded-md border overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-[11px] w-[30px] text-center">SN</TableHead>
                        <TableHead className="text-[11px]">Ledger Account</TableHead>
                        <TableHead className="text-[11px] hidden sm:table-cell">Sub Ledger</TableHead>
                        <TableHead className="text-[11px] hidden md:table-cell">RF</TableHead>
                        <TableHead className="text-[11px] text-right">Debit</TableHead>
                        <TableHead className="text-[11px] text-right">Credit</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {viewingEntry.lines.map((line, idx) => (
                        <TableRow key={line.id}>
                          <TableCell className="text-[11px] text-center text-muted-foreground">{idx + 1}</TableCell>
                          <TableCell>
                            <div className="text-[11px] font-mono">{line.account?.code ?? ''}</div>
                            <div className="text-[11px]">{line.account?.name ?? ''}</div>
                            {line.remarks && <div className="text-[10px] text-muted-foreground mt-0.5 italic">{line.remarks}</div>}
                          </TableCell>
                          <TableCell className="text-[11px] hidden sm:table-cell">
                            {line.subAccount ? `${line.subAccount.code} — ${line.subAccount.name}` : '—'}
                          </TableCell>
                          <TableCell className="text-[11px] hidden md:table-cell">
                            {line.ledgerFolio || '—'}
                          </TableCell>
                          <TableCell className="text-right font-mono text-[11px]">
                            {line.debit > 0 ? `Rs ${line.debit.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                          </TableCell>
                          <TableCell className="text-right font-mono text-[11px]">
                            {line.credit > 0 ? `Rs ${line.credit.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                {/* Totals */}
                <div className="flex items-center justify-between rounded-md border bg-muted/30 px-3 py-2">
                  <div className="space-y-0.5">
                    <p className="text-[11px]">Total Debit: <strong className="font-mono">Rs {(viewingEntry.totalDebit ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></p>
                    <p className="text-[11px]">Total Credit: <strong className="font-mono">Rs {(viewingEntry.totalCredit ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></p>
                  </div>
                  {(viewingEntry.totalDebit ?? 0) === (viewingEntry.totalCredit ?? 0) ? (
                    <Badge variant="outline" className="text-[11px] gap-1 text-green-700 border-green-300 bg-green-50 dark:text-green-400 dark:border-green-800 dark:bg-green-950">
                      <CheckCircle2 className="h-3 w-3" /> Balanced
                    </Badge>
                  ) : (
                    <Badge variant="destructive" className="text-[11px] gap-1">
                      <XCircle className="h-3 w-3" /> Imbalanced
                    </Badge>
                  )}
                </div>

                {/* Attachments */}
                {viewingEntry.attachments && (() => {
                  try {
                    const files: string[] = JSON.parse(viewingEntry.attachments)
                    if (files.length === 0) return null
                    return (
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-medium text-muted-foreground">Attachments</p>
                        <div className="flex flex-wrap gap-1.5">
                          {files.map((name, idx) => (
                            <span key={idx} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px]">
                              <Paperclip className="h-3 w-3" />
                              {name}
                            </span>
                          ))}
                        </div>
                      </div>
                    )
                  } catch { return null }
                })()}

                {/* Posting audit info */}
                {viewingEntry.postedBy && (
                  <div className="rounded-md border bg-muted/20 px-3 py-2 space-y-0.5">
                    <p className="text-[11px] text-muted-foreground">Posted by: <span className="font-medium text-foreground">{viewingEntry.postedBy}</span></p>
                    {viewingEntry.postedAt && (
                      <p className="text-[11px] text-muted-foreground">Posted at: <span className="font-medium text-foreground">{formatDateTime(viewingEntry.postedAt)}</span></p>
                    )}
                  </div>
                )}

                <Separator />

                {/* Actions */}
                <div className="flex items-center gap-2 flex-wrap">
                  {viewingEntry.status === 'draft' && (
                    <>
                      <Tooltip><TooltipTrigger asChild>
                        <Button size="sm" variant="default" className="h-8 text-xs gap-1.5" disabled={postMutation.isPending} onClick={() => postMutation.mutate(viewingEntry.id)}>
                          {postMutation.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                          Post Entry
                        </Button>
                      </TooltipTrigger><TooltipContent>Post this entry to the ledger</TooltipContent></Tooltip>
                      <Tooltip><TooltipTrigger asChild>
                        <Button size="sm" variant="outline" className="h-8 text-xs gap-1.5" onClick={() => { setViewingEntry(null); handleEdit(viewingEntry) }}>
                          <Pencil className="h-3.5 w-3.5" /> Edit
                        </Button>
                      </TooltipTrigger><TooltipContent>Edit this draft entry</TooltipContent></Tooltip>
                    </>
                  )}
                  {viewingEntry.status === 'posted' && (
                    <Tooltip><TooltipTrigger asChild>
                      <Button size="sm" variant="destructive" className="h-8 text-xs gap-1.5" disabled={voidMutation.isPending} onClick={() => voidMutation.mutate(viewingEntry.id)}>
                        {voidMutation.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                        Void Entry
                      </Button>
                    </TooltipTrigger><TooltipContent>Void this posted entry</TooltipContent></Tooltip>
                  )}
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Post success confirmation */}
      <SuccessDialog
        open={!!postSuccess}
        onOpenChange={(o) => !o && setPostSuccess(null)}
        title={postSuccess?.title ?? ''}
        description={postSuccess?.description}
        details={postSuccess?.details}
      />
    </div>
    </TooltipProvider>
  )
}
