'use client'

/*
 * Inventory Settings — the configuration hub of the inventory module.
 *
 *  • Stores — create / edit the physical stores (godowns) that receive
 *    purchased goods. One store can be flagged as the default that is
 *    pre-selected on every new purchase entry.
 *  • Departments / Branches — master list reused by the purchase form's
 *    department field; filling it on a purchase auto-posts a voucher.
 *  • Purchase Numbering — bill number rules: prefix, zero-padding,
 *    per-fiscal-year reset and an optional manual next-number override,
 *    with a live preview of the next bill number.
 *  • Purchase Print Layout — default print format, paper size, auto-print
 *    after save and the toggles for the printed blocks (amount in words,
 *    signature lines, VAT breakdown).
 *  • Purchase Form Layout — pick the "Add New Purchase" arrangement:
 *    'sidebar' (the wireframe layout — left Vendor Details column) or
 *    'classic' (the previous stacked rows). STRICTLY ADMIN ONLY — the
 *    control is locked for everyone else and the API rejects layout
 *    changes from non-admins.
 *  • General — default store for new purchases and low-stock alerts.
 */

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { adToBS } from '@/lib/nepali-calendar'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import {
  Settings, Store as StoreIcon, Building2, Hash, Printer, SlidersHorizontal,
  Plus, Pencil, Trash2, Star, Package, ReceiptText, BellRing, LayoutTemplate, Lock, CheckCircle2,
} from 'lucide-react'
import { EmptyState, LoadingState, ErrorState, FieldError } from '@/components/shared/states'
import { usePropertyStore, useAuthStore } from '@/lib/store'
import { mergeInventorySettings, INVENTORY_SETTINGS_DEFAULTS, type InventorySettings } from '@/lib/inventory-settings'

// ── Types ────────────────────────────────────────────────────
interface StoreRec {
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

interface DepartmentRec {
  id: string
  name: string
  code: string
  budget: number
  active: boolean
  headName?: string | null
  parentName?: string | null
}

interface BillNumberRef {
  billNumber: string
  fiscalYear?: string | null
}

const pad2 = (v: number) => String(v).padStart(2, '0')

/** Running Nepali fiscal year, "2083/84" */
function fiscalYearOf(date: Date): string {
  const bs = adToBS(date)
  const startYear = bs.month >= 4 ? bs.year : bs.year - 1
  return `${startYear}/${pad2((startYear + 1) % 100)}`
}

/** Short suffix of a fiscal year — "2083/84" → "83/84" */
function fyShort(fy: string): string {
  const [start, end] = fy.split('/')
  return `${start.slice(-2)}/${(end ?? '').slice(-2).padStart(2, '0')}`
}

/** Compute the next bill number from the draft settings — mirrors the
 *  server-side generateBillNumber exactly so the preview is accurate. */
function previewNextNumber(
  bills: BillNumberRef[],
  s: Pick<InventorySettings, 'purchaseNumberPrefix' | 'purchaseNumberPad' | 'purchaseNumberResetPerFY' | 'purchaseNumberNext'>,
  fy: string,
): string {
  const fyPart = s.purchaseNumberResetPerFY ? `${fyShort(fy)}-` : ''
  const prefix = `${s.purchaseNumberPrefix || 'PU'}-${fyPart}`
  let max = 0
  const taken = new Set<string>()
  for (const b of bills) {
    if (!b.billNumber.startsWith(prefix)) continue
    taken.add(b.billNumber)
    const m = b.billNumber.match(/-(\d+)$/)
    if (m) max = Math.max(max, parseInt(m[1], 10))
  }
  let seq = s.purchaseNumberNext > 0 ? s.purchaseNumberNext : max + 1
  let candidate = `${prefix}${String(seq).padStart(s.purchaseNumberPad, '0')}`
  while (taken.has(candidate)) {
    seq += 1
    candidate = `${prefix}${String(seq).padStart(s.purchaseNumberPad, '0')}`
  }
  return candidate
}

const EMPTY_STORE = { name: '', code: '', location: '', manager: '', phone: '', isDefault: false, active: true }
const EMPTY_DEPT = { name: '', code: '', budget: 0, active: true }

export function InventorySettingsView() {
  const activeProperty = usePropertyStore((s) => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()

  // The purchase form layout is STRICTLY admin-only — non-admins see
  // the current layout but cannot change it (the API rejects the key
  // for them too).
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin')

  // ── Settings draft (numbering + print layout + general) ──
  const [draft, setDraft] = useState<InventorySettings>(INVENTORY_SETTINGS_DEFAULTS)
  const [draftTouched, setDraftTouched] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)

  // ── Store dialog ──
  const [storeOpen, setStoreOpen] = useState(false)
  const [storeEditing, setStoreEditing] = useState<StoreRec | null>(null)
  const [storeForm, setStoreForm] = useState(EMPTY_STORE)

  // ── Department dialog ──
  const [deptOpen, setDeptOpen] = useState(false)
  const [deptEditing, setDeptEditing] = useState<DepartmentRec | null>(null)
  const [deptForm, setDeptForm] = useState(EMPTY_DEPT)

  // ── Delete confirmations ──
  const [storeDeleting, setStoreDeleting] = useState<StoreRec | null>(null)
  const [deptDeleting, setDeptDeleting] = useState<DepartmentRec | null>(null)

  // ── Queries ──
  const { data: storesData, isLoading: storesLoading, isError: storesError, refetch: refetchStores } = useQuery({
    queryKey: ['inventory-stores', pid],
    queryFn: () => apiFetch<{ stores: StoreRec[] }>('/api/inventory/stores'),
  })

  const { data: deptsData, isLoading: deptsLoading, isError: deptsError, refetch: refetchDepts } = useQuery({
    queryKey: ['departments', pid],
    queryFn: () => apiFetch<{ departments: DepartmentRec[] }>('/api/departments'),
  })

  const { data: settingsRaw, isLoading: settingsLoading, isError: settingsError, refetch: refetchSettings } = useQuery({
    queryKey: ['app-settings', pid],
    queryFn: () => apiFetch<Record<string, unknown>>('/api/settings'),
    staleTime: 30_000,
    retry: false,
  })

  // bill numbers — only needed for the next-number preview
  const { data: billsData } = useQuery({
    queryKey: ['purchase-bills', pid],
    queryFn: () => apiFetch<{ bills: BillNumberRef[] }>('/api/inventory/purchase-bills'),
    staleTime: 60_000,
  })

  const stores = useMemo(() => storesData?.stores ?? [], [storesData])
  const departments = useMemo(() => deptsData?.departments ?? [], [deptsData])
  const bills = useMemo(() => billsData?.bills ?? [], [billsData])

  // load the settings into the draft once (and only when not being edited)
  useEffect(() => {
    if (settingsRaw && !draftTouched) setDraft(mergeInventorySettings(settingsRaw))
  }, [settingsRaw, draftTouched])

  const nextNumberPreview = useMemo(
    () => previewNextNumber(bills, draft, fiscalYearOf(new Date())),
    [bills, draft],
  )

  const patch = (p: Partial<InventorySettings>) => {
    setDraft((d) => ({ ...d, ...p }))
    setDraftTouched(true)
  }

  const invalidateSettings = () => {
    void queryClient.invalidateQueries({ queryKey: ['app-settings', pid] })
    void queryClient.invalidateQueries({ queryKey: ['purchase-bills', pid] })
  }

  // ── Mutations: settings save ──
  const saveSettings = useMutation({
    mutationFn: async (s: InventorySettings) => apiFetch<Record<string, unknown>>('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        purchaseNumberPrefix: s.purchaseNumberPrefix,
        purchaseNumberPad: s.purchaseNumberPad,
        purchaseNumberResetPerFY: s.purchaseNumberResetPerFY,
        purchaseNumberNext: s.purchaseNumberNext,
        purchasePrintDefault: s.purchasePrintDefault,
        purchasePrintPaper: s.purchasePrintPaper,
        purchaseAutoPrint: s.purchaseAutoPrint,
        purchasePrintAmountWords: s.purchasePrintAmountWords,
        purchasePrintSignature: s.purchasePrintSignature,
        purchasePrintVatBreakdown: s.purchasePrintVatBreakdown,
        purchaseDefaultStore: s.purchaseDefaultStore,
        inventoryLowStockAlerts: s.inventoryLowStockAlerts,
        // admin-only key — never sent by non-admins (the API would
        // reject a real change with 403)
        ...(isAdmin ? { purchaseFormLayout: s.purchaseFormLayout } : {}),
      }),
    }),
    onSuccess: () => {
      invalidateSettings()
      setDraftTouched(false)
      toast.success('Inventory settings saved')
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to save settings'),
  })

  // ── Mutations: stores ──
  const saveStore = useMutation({
    mutationFn: async ({ editingId, form }: { editingId: string | null; form: typeof EMPTY_STORE }) => {
      const body = {
        name: form.name.trim(),
        code: form.code.trim(),
        location: form.location.trim(),
        manager: form.manager.trim(),
        phone: form.phone.trim(),
        isDefault: form.isDefault,
        active: form.active,
      }
      return editingId
        ? apiFetch<StoreRec>('/api/inventory/stores', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: editingId, ...body }),
          })
        : apiFetch<StoreRec>('/api/inventory/stores', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
    },
    onSuccess: (store, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['inventory-stores', pid] })
      // a new default store also changes the purchase form default
      invalidateSettings()
      toast.success(vars.editingId ? `Store "${store.name}" updated` : `Store "${store.name}" created`)
      setStoreOpen(false)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to save store'),
  })

  const deleteStore = useMutation({
    mutationFn: async (id: string) => apiFetch(`/api/inventory/stores?id=${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['inventory-stores', pid] })
      toast.success('Store deleted')
      setStoreDeleting(null)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to delete store'),
  })

  // ── Mutations: departments ──
  const saveDept = useMutation({
    mutationFn: async ({ editingId, form }: { editingId: string | null; form: typeof EMPTY_DEPT }) => {
      const body = {
        name: form.name.trim(),
        code: form.code.trim(),
        budget: Number(form.budget) || 0,
        active: form.active,
      }
      return editingId
        ? apiFetch<DepartmentRec>('/api/departments', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: editingId, ...body }),
          })
        : apiFetch<DepartmentRec>('/api/departments', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
    },
    onSuccess: (dept, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['departments', pid] })
      toast.success(vars.editingId ? `Department "${dept.name}" updated` : `Department "${dept.name}" created`)
      setDeptOpen(false)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to save department'),
  })

  const deleteDept = useMutation({
    mutationFn: async (id: string) => apiFetch(`/api/departments?id=${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['departments', pid] })
      toast.success('Department deleted')
      setDeptDeleting(null)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to delete department'),
  })

  // ── Dialog openers ──
  const openNewStore = () => {
    setStoreEditing(null)
    setStoreForm(EMPTY_STORE)
    setStoreOpen(true)
  }
  const openEditStore = (s: StoreRec) => {
    setStoreEditing(s)
    setStoreForm({
      name: s.name,
      code: s.code ?? '',
      location: s.location ?? '',
      manager: s.manager ?? '',
      phone: s.phone ?? '',
      isDefault: s.isDefault,
      active: s.active,
    })
    setStoreOpen(true)
  }

  const openNewDept = () => {
    setDeptEditing(null)
    setDeptForm(EMPTY_DEPT)
    setDeptOpen(true)
  }
  const openEditDept = (d: DepartmentRec) => {
    setDeptEditing(d)
    setDeptForm({ name: d.name, code: d.code, budget: d.budget, active: d.active })
    setDeptOpen(true)
  }

  const storeNameMissing = !storeForm.name.trim()
  const deptNameMissing = !deptForm.name.trim()
  const deptCodeMissing = !deptForm.code.trim()

  return (
    <div className="space-y-1.5">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <Settings className="size-4 text-cyan-600" />
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Inventory Settings</h1>
        </div>
        {draftTouched && (
          <Button size="sm" className="h-7 gap-1 text-xs" onClick={() => setSaveOpen(true)} disabled={saveSettings.isPending}>
            {saveSettings.isPending ? 'Saving…' : 'Save Changes'}
          </Button>
        )}
      </div>

      <div className="grid gap-2 xl:grid-cols-2">
        {/* ══════════ Stores ══════════ */}
        <Card className="p-3 xl:col-span-2">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <StoreIcon className="size-3.5 text-cyan-600" />
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Stores</h3>
              <Badge variant="secondary" className="text-[11px]">{stores.length}</Badge>
            </div>
            <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={openNewStore}>
              <Plus className="size-3.5" /> Add Store
            </Button>
          </div>
          {storesError ? (
            <ErrorState message="Could not load stores" onRetry={() => void refetchStores()} retryLabel="Retry" />
          ) : storesLoading ? (
            <LoadingState variant="table" rows={3} columns={5} />
          ) : stores.length === 0 ? (
            <EmptyState
              icon={StoreIcon}
              title="No stores yet"
              description="Add the stores / godowns that receive purchased goods."
            />
          ) : (
            <div className="max-h-72 overflow-y-auto rounded-lg border border-border">
              <Table>
                <TableHeader className="sticky top-0 z-10 bg-background">
                  <TableRow>
                    <TableHead className="text-xs">Store</TableHead>
                    <TableHead className="text-xs">Location</TableHead>
                    <TableHead className="hidden text-xs md:table-cell">Manager</TableHead>
                    <TableHead className="w-[70px] text-center text-xs">Items</TableHead>
                    <TableHead className="w-[70px] text-center text-xs">Bills</TableHead>
                    <TableHead className="w-[70px] text-center text-xs">Default</TableHead>
                    <TableHead className="w-[64px] text-center text-xs">Active</TableHead>
                    <TableHead className="w-[64px] text-center text-xs">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {stores.map((s) => (
                    <TableRow key={s.id} className={cn('transition-colors hover:bg-muted/40', !s.active && 'opacity-60')}>
                      <TableCell>
                        <p className="flex items-center gap-1.5 text-xs font-medium">
                          {s.name}
                          {s.code && <Badge variant="outline" className="px-1 py-0 font-mono text-[9px]">{s.code}</Badge>}
                        </p>
                        {s.phone && <p className="text-[10px] text-muted-foreground">{s.phone}</p>}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{s.location ?? '—'}</TableCell>
                      <TableCell className="hidden text-xs text-muted-foreground md:table-cell">{s.manager ?? '—'}</TableCell>
                      <TableCell className="text-center text-xs">{s.itemCount ?? 0}</TableCell>
                      <TableCell className="text-center text-xs">{s.billCount ?? 0}</TableCell>
                      <TableCell className="text-center">
                        <button
                          type="button" aria-label="Toggle default store" title="Toggle default store"
                          onClick={() => saveStore.mutate({
                            editingId: s.id,
                            form: { name: s.name, code: s.code ?? '', location: s.location ?? '', manager: s.manager ?? '', phone: s.phone ?? '', isDefault: !s.isDefault, active: s.active },
                          })}
                          className="inline-flex size-6 items-center justify-center rounded-md transition-colors hover:bg-muted"
                        >
                          <Star className={cn('size-3.5', s.isDefault ? 'fill-amber-400 text-amber-500' : 'text-muted-foreground')} />
                        </button>
                      </TableCell>
                      <TableCell className="text-center">
                        <Switch
                          checked={s.active}
                          onCheckedChange={() => saveStore.mutate({
                            editingId: s.id,
                            form: { name: s.name, code: s.code ?? '', location: s.location ?? '', manager: s.manager ?? '', phone: s.phone ?? '', isDefault: s.isDefault, active: !s.active },
                          })}
                          aria-label={`Toggle ${s.name} active`}
                        />
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-center gap-0.5">
                          <Button variant="ghost" size="icon" className="size-7" onClick={() => openEditStore(s)} aria-label={`Edit ${s.name}`}>
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="size-7 text-red-500 hover:text-red-600" onClick={() => setStoreDeleting(s)} aria-label={`Delete ${s.name}`}>
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </Card>

        {/* ══════════ Departments / Branches ══════════ */}
        <Card className="p-3 xl:col-span-2">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Building2 className="size-3.5 text-purple-600" />
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Departments / Branches</h3>
              <Badge variant="secondary" className="text-[11px]">{departments.length}</Badge>
            </div>
            <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={openNewDept}>
              <Plus className="size-3.5" /> Add Department
            </Button>
          </div>
          {deptsError ? (
            <ErrorState message="Could not load departments" onRetry={() => void refetchDepts()} retryLabel="Retry" />
          ) : deptsLoading ? (
            <LoadingState variant="table" rows={3} columns={4} />
          ) : departments.length === 0 ? (
            <EmptyState
              icon={Building2}
              title="No departments yet"
              description="Departments filled on a purchase auto-post a voucher for that branch."
            />
          ) : (
            <div className="max-h-72 overflow-y-auto rounded-lg border border-border">
              <Table>
                <TableHeader className="sticky top-0 z-10 bg-background">
                  <TableRow>
                    <TableHead className="text-xs">Department</TableHead>
                    <TableHead className="text-xs">Code</TableHead>
                    <TableHead className="hidden text-right text-xs md:table-cell">Budget</TableHead>
                    <TableHead className="w-[64px] text-center text-xs">Active</TableHead>
                    <TableHead className="w-[64px] text-center text-xs">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {departments.map((d) => (
                    <TableRow key={d.id} className={cn('transition-colors hover:bg-muted/40', !d.active && 'opacity-60')}>
                      <TableCell className="text-xs font-medium">{d.name}</TableCell>
                      <TableCell className="font-mono text-[11px] text-muted-foreground">{d.code}</TableCell>
                      <TableCell className="hidden text-right text-xs text-muted-foreground md:table-cell">
                        {d.budget > 0 ? `Rs. ${d.budget.toLocaleString('en-IN')}` : '—'}
                      </TableCell>
                      <TableCell className="text-center">
                        <Switch
                          checked={d.active}
                          onCheckedChange={() => saveDept.mutate({
                            editingId: d.id,
                            form: { name: d.name, code: d.code, budget: d.budget, active: !d.active },
                          })}
                          aria-label={`Toggle ${d.name} active`}
                        />
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-center gap-0.5">
                          <Button variant="ghost" size="icon" className="size-7" onClick={() => openEditDept(d)} aria-label={`Edit ${d.name}`}>
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="size-7 text-red-500 hover:text-red-600" onClick={() => setDeptDeleting(d)} aria-label={`Delete ${d.name}`}>
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </Card>

        {/* ══════════ Purchase Numbering ══════════ */}
        <Card className="p-2.5">
          <div className="mb-2 flex items-center gap-1.5">
            <Hash className="size-3.5 text-cyan-600" />
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Purchase Numbering</h3>
          </div>
          {settingsError ? (
            <ErrorState message="Could not load settings" onRetry={() => void refetchSettings()} retryLabel="Retry" />
          ) : settingsLoading ? (
            <LoadingState variant="table" rows={4} columns={2} />
          ) : (
            <CardContent className="space-y-2.5 p-0">
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5">
                  <Label>Prefix</Label>
                  <Input
                    className="h-8 font-mono text-xs uppercase"
                    maxLength={8}
                    value={draft.purchaseNumberPrefix}
                    onChange={(e) => patch({ purchaseNumberPrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') || 'PU' })}
                    aria-label="Bill number prefix"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Number Padding</Label>
                  <Select
                    value={String(draft.purchaseNumberPad)}
                    onValueChange={(v) => patch({ purchaseNumberPad: Number(v) })}
                  >
                    <SelectTrigger size="sm" className="h-8 text-xs" aria-label="Number padding">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[2, 3, 4, 5, 6].map((n) => (
                        <SelectItem key={n} value={String(n)} className="text-xs">{n} digits</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Next Number Override</Label>
                <Input
                  type="number" min={0}
                  className="h-8 text-xs"
                  value={draft.purchaseNumberNext || ''}
                  placeholder="0 — automatic"
                  onChange={(e) => patch({ purchaseNumberNext: Math.max(0, Number(e.target.value) || 0) })}
                  aria-label="Next number override"
                />
                {draft.purchaseNumberNext > 0 && (
                  <p className="text-[10px] text-muted-foreground">Used once for the next bill, then the counter continues automatically.</p>
                )}
              </div>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-border px-2.5 py-2">
                <span className="text-xs">Reset each fiscal year <span className="text-muted-foreground">(PU-83/84-01 → PU-84/85-01)</span></span>
                <Switch
                  checked={draft.purchaseNumberResetPerFY}
                  onCheckedChange={(v) => patch({ purchaseNumberResetPerFY: v })}
                  aria-label="Reset numbering each fiscal year"
                />
              </label>
              <div className="flex items-center justify-between rounded-md bg-muted/50 px-2.5 py-2">
                <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                  <ReceiptText className="size-3" /> Next bill number
                </span>
                <span className="font-mono text-sm font-bold text-cyan-700 dark:text-cyan-400">{nextNumberPreview}</span>
              </div>
            </CardContent>
          )}
        </Card>

        {/* ══════════ Purchase Print Layout ══════════ */}
        <Card className="p-2.5">
          <div className="mb-2 flex items-center gap-1.5">
            <Printer className="size-3.5 text-purple-600" />
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Purchase Print Layout</h3>
          </div>
          {settingsError ? (
            <ErrorState message="Could not load settings" onRetry={() => void refetchSettings()} retryLabel="Retry" />
          ) : settingsLoading ? (
            <LoadingState variant="table" rows={4} columns={2} />
          ) : (
            <CardContent className="space-y-2.5 p-0">
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5">
                  <Label>Default Print</Label>
                  <Select
                    value={draft.purchasePrintDefault}
                    onValueChange={(v) => patch({ purchasePrintDefault: v as 'normal' | 'detailed' })}
                  >
                    <SelectTrigger size="sm" className="h-8 text-xs" aria-label="Default print format">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="normal" className="text-xs">Normal (80mm slip)</SelectItem>
                      <SelectItem value="detailed" className="text-xs">Detailed (full page)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Paper Size</Label>
                  <Select
                    value={draft.purchasePrintPaper}
                    onValueChange={(v) => patch({ purchasePrintPaper: v as 'a4' | 'a5' })}
                  >
                    <SelectTrigger size="sm" className="h-8 text-xs" aria-label="Default paper size">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="a4" className="text-xs">A4</SelectItem>
                      <SelectItem value="a5" className="text-xs">A5</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-border px-2.5 py-2">
                <span className="text-xs">Auto-print after save <span className="text-muted-foreground">(skip the choice popup)</span></span>
                <Switch
                  checked={draft.purchaseAutoPrint}
                  onCheckedChange={(v) => patch({ purchaseAutoPrint: v })}
                  aria-label="Auto print after save"
                />
              </label>
              <div className="grid gap-2 sm:grid-cols-3">
                <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-border px-2.5 py-2">
                  <span className="text-xs">Amount in words</span>
                  <Switch
                    checked={draft.purchasePrintAmountWords}
                    onCheckedChange={(v) => patch({ purchasePrintAmountWords: v })}
                    aria-label="Show amount in words on print"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-border px-2.5 py-2">
                  <span className="text-xs">Signature lines</span>
                  <Switch
                    checked={draft.purchasePrintSignature}
                    onCheckedChange={(v) => patch({ purchasePrintSignature: v })}
                    aria-label="Show signature lines on print"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-border px-2.5 py-2">
                  <span className="text-xs">VAT breakdown</span>
                  <Switch
                    checked={draft.purchasePrintVatBreakdown}
                    onCheckedChange={(v) => patch({ purchasePrintVatBreakdown: v })}
                    aria-label="Show VAT breakdown on print"
                  />
                </label>
              </div>
            </CardContent>
          )}
        </Card>

        {/* ══════════ Purchase Form Layout (strictly admin only) ══════════ */}
        <Card className="p-3 xl:col-span-2">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <LayoutTemplate className="size-3.5 text-cyan-600" />
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Purchase Form Layout</h3>
            </div>
            {!isAdmin && (
              <Badge variant="outline" className="gap-1 border-amber-300 bg-amber-50 px-1.5 py-0 text-[10px] text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">
                <Lock className="size-2.5" /> Admin only
              </Badge>
            )}
          </div>
          {settingsError ? (
            <ErrorState message="Could not load settings" onRetry={() => void refetchSettings()} retryLabel="Retry" />
          ) : settingsLoading ? (
            <LoadingState variant="table" rows={2} columns={2} />
          ) : (
            <CardContent className="space-y-2.5 p-0">
              <div className="grid gap-2 sm:grid-cols-2">
                {/* Sidebar (new) */}
                <button
                  type="button"
                  disabled={!isAdmin}
                  onClick={() => patch({ purchaseFormLayout: 'sidebar' })}
                  aria-label="Sidebar form layout — left vendor details column"
                  aria-pressed={draft.purchaseFormLayout === 'sidebar'}
                  className={cn(
                    'rounded-lg border p-2.5 text-left transition-colors',
                    draft.purchaseFormLayout === 'sidebar'
                      ? 'border-cyan-500 bg-cyan-50/50 ring-1 ring-cyan-500/40 dark:bg-cyan-950/30'
                      : 'border-border hover:bg-muted/50',
                    !isAdmin && 'cursor-not-allowed opacity-60 hover:bg-transparent',
                  )}
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold">Sidebar <span className="font-normal text-muted-foreground">(new)</span></span>
                    {draft.purchaseFormLayout === 'sidebar' ? (
                      <CheckCircle2 className="size-4 text-cyan-600" />
                    ) : (
                      <span className="text-[10px] text-muted-foreground">select</span>
                    )}
                  </div>
                  {/* mini preview — narrow vendor column + right content */}
                  <div className="rounded-md border border-border bg-muted/30 p-1.5" aria-hidden>
                    <div className="flex gap-1.5">
                      <div className="flex h-20 w-8 flex-col gap-1 rounded-sm border border-border bg-background p-1">
                        <div className="h-1 rounded-full bg-cyan-600/50" />
                        <div className="h-1 rounded-full bg-muted-foreground/30" />
                        <div className="h-1 rounded-full bg-muted-foreground/30" />
                        <div className="h-1 rounded-full bg-muted-foreground/30" />
                        <div className="h-1 rounded-full bg-muted-foreground/30" />
                        <div className="mt-auto h-1 rounded-full bg-muted-foreground/30" />
                      </div>
                      <div className="flex flex-1 flex-col gap-1">
                        <div className="h-3.5 rounded-sm border border-border bg-background" />
                        <div className="flex-1 rounded-sm border border-border bg-background" />
                        <div className="flex gap-1">
                          <div className="h-3.5 flex-1 rounded-sm border border-border bg-background" />
                          <div className="h-3.5 flex-1 rounded-sm border border-border bg-background" />
                        </div>
                      </div>
                    </div>
                  </div>
                  <p className="mt-1.5 text-[10px] text-muted-foreground">Vendor details in a left column — items, description and billing fill the right.</p>
                </button>

                {/* Classic (previous) */}
                <button
                  type="button"
                  disabled={!isAdmin}
                  onClick={() => patch({ purchaseFormLayout: 'classic' })}
                  aria-label="Classic form layout — stacked rows"
                  aria-pressed={draft.purchaseFormLayout === 'classic'}
                  className={cn(
                    'rounded-lg border p-2.5 text-left transition-colors',
                    draft.purchaseFormLayout === 'classic'
                      ? 'border-cyan-500 bg-cyan-50/50 ring-1 ring-cyan-500/40 dark:bg-cyan-950/30'
                      : 'border-border hover:bg-muted/50',
                    !isAdmin && 'cursor-not-allowed opacity-60 hover:bg-transparent',
                  )}
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold">Classic <span className="font-normal text-muted-foreground">(previous)</span></span>
                    {draft.purchaseFormLayout === 'classic' ? (
                      <CheckCircle2 className="size-4 text-cyan-600" />
                    ) : (
                      <span className="text-[10px] text-muted-foreground">select</span>
                    )}
                  </div>
                  {/* mini preview — stacked full-width rows */}
                  <div className="flex h-20 flex-col gap-1 rounded-md border border-border bg-muted/30 p-1.5" aria-hidden>
                    <div className="grid grid-cols-6 gap-1">
                      {Array.from({ length: 6 }).map((_, i) => (
                        <div key={i} className="h-2 rounded-sm border border-border bg-background" />
                      ))}
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {Array.from({ length: 4 }).map((_, i) => (
                        <div key={i} className="h-2 rounded-sm border border-border bg-background" />
                      ))}
                    </div>
                    <div className="flex-1 rounded-sm border border-border bg-background" />
                    <div className="flex gap-1">
                      <div className="h-2.5 flex-1 rounded-sm border border-border bg-background" />
                      <div className="h-2.5 flex-1 rounded-sm border border-border bg-background" />
                    </div>
                  </div>
                  <p className="mt-1.5 text-[10px] text-muted-foreground">The previous stacked arrangement — full-width rows, six fields per row.</p>
                </button>
              </div>
              <p className="text-[10px] text-muted-foreground">
                Applies to everyone&rsquo;s &ldquo;Add New Purchase&rdquo; form. {!isAdmin && 'Only admin users can change the layout — '}
                {isAdmin ? 'Changed here, applied immediately.' : 'ask an admin to change it.'}
              </p>
            </CardContent>
          )}
        </Card>

        {/* ══════════ General ══════════ */}
        <Card className="p-3 xl:col-span-2">
          <div className="mb-2 flex items-center gap-1.5">
            <SlidersHorizontal className="size-3.5 text-cyan-600" />
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">General</h3>
          </div>
          {settingsError ? (
            <ErrorState message="Could not load settings" onRetry={() => void refetchSettings()} retryLabel="Retry" />
          ) : settingsLoading ? (
            <LoadingState variant="table" rows={2} columns={2} />
          ) : (
            <CardContent className="grid gap-2.5 p-0 lg:grid-cols-2" >
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-2.5 py-2">
                <div className="flex items-center gap-1.5">
                  <Package className="size-3.5 text-muted-foreground" />
                  <div>
                    <p className="text-xs">Default Store on New Purchases</p>
                    <p className="text-[10px] text-muted-foreground">Pre-selected when a purchase entry starts</p>
                  </div>
                </div>
                <div className="w-full sm:w-48">
                  <Select
                    value={draft.purchaseDefaultStore || 'none'}
                    onValueChange={(v) => patch({ purchaseDefaultStore: v === 'none' ? '' : v })}
                  >
                    <SelectTrigger size="sm" className="h-8 text-xs" aria-label="Default store for new purchases">
                      <SelectValue placeholder="None" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none" className="text-xs">None</SelectItem>
                      {stores.filter((s) => s.active).map((s) => (
                        <SelectItem key={s.id} value={s.name} className="text-xs">{s.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-2.5 py-2">
                <div className="flex items-center gap-1.5">
                  <BellRing className="size-3.5 text-muted-foreground" />
                  <div>
                    <p className="text-xs">Low-stock Alerts</p>
                    <p className="text-[10px] text-muted-foreground">Notify when items fall below their reorder point</p>
                  </div>
                </div>
                <Switch
                  checked={draft.inventoryLowStockAlerts}
                  onCheckedChange={(v) => patch({ inventoryLowStockAlerts: v })}
                  aria-label="Low stock alerts"
                />
              </div>
            </CardContent>
          )}
        </Card>
      </div>

      {/* Save bar (only when the draft has unsaved changes) */}
      {draftTouched && (
        <div className="sticky bottom-0 z-10 flex items-center justify-end gap-2 rounded-lg border border-border bg-background/95 p-2 shadow-lg backdrop-blur">
          <Button
            variant="outline" size="sm" className="h-8 text-xs"
            onClick={() => { setDraft(mergeInventorySettings(settingsRaw)); setDraftTouched(false) }}
            disabled={saveSettings.isPending}
          >
            Discard
          </Button>
          <Button size="sm" className="h-8 gap-1 text-xs" onClick={() => setSaveOpen(true)} disabled={saveSettings.isPending}>
            {saveSettings.isPending ? 'Saving…' : 'Save Changes'}
          </Button>
        </div>
      )}

      {/* ── Store dialog ── */}
      <Dialog open={storeOpen} onOpenChange={setStoreOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{storeEditing ? 'Edit Store' : 'Add Store'}</DialogTitle>
            <DialogDescription>
              {storeEditing ? 'Update the store details.' : 'Create a store that receives purchased goods.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2.5">
            <div className="space-y-1.5">
              <Label>Store Name *</Label>
              <Input
                placeholder="e.g., Main Godown" className="h-8 text-xs"
                value={storeForm.name}
                onChange={(e) => setStoreForm((f) => ({ ...f, name: e.target.value }))}
              />
              {storeForm.name.trim() === '' && <p className="text-[10px] text-muted-foreground">Required</p>}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label>Code</Label>
                <Input
                  placeholder="e.g., STR-01" className="h-8 font-mono text-xs"
                  value={storeForm.code}
                  onChange={(e) => setStoreForm((f) => ({ ...f, code: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Phone</Label>
                <Input
                  placeholder="e.g., 98XXXXXXXX" className="h-8 text-xs"
                  value={storeForm.phone}
                  onChange={(e) => setStoreForm((f) => ({ ...f, phone: e.target.value }))}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label>Location</Label>
                <Input
                  placeholder="e.g., Ground floor" className="h-8 text-xs"
                  value={storeForm.location}
                  onChange={(e) => setStoreForm((f) => ({ ...f, location: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Manager</Label>
                <Input
                  placeholder="Store in-charge" className="h-8 text-xs"
                  value={storeForm.manager}
                  onChange={(e) => setStoreForm((f) => ({ ...f, manager: e.target.value }))}
                />
              </div>
            </div>
            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-border px-2.5 py-2">
              <span className="text-xs">Default store <span className="text-muted-foreground">(pre-selected on new purchases)</span></span>
              <Switch
                checked={storeForm.isDefault}
                onCheckedChange={(v) => setStoreForm((f) => ({ ...f, isDefault: v }))}
                aria-label="Default store"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-border px-2.5 py-2">
              <span className="text-xs">Active</span>
              <Switch
                checked={storeForm.active}
                onCheckedChange={(v) => setStoreForm((f) => ({ ...f, active: v }))}
                aria-label="Store active"
              />
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStoreOpen(false)}>Cancel</Button>
            <Button onClick={() => saveStore.mutate({ editingId: storeEditing?.id ?? null, form: storeForm })} disabled={storeNameMissing || saveStore.isPending}>
              {saveStore.isPending ? 'Saving…' : storeEditing ? 'Update' : 'Create'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Department dialog ── */}
      <Dialog open={deptOpen} onOpenChange={setDeptOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{deptEditing ? 'Edit Department' : 'Add Department / Branch'}</DialogTitle>
            <DialogDescription>
              {deptEditing ? 'Update the department details.' : 'Departments filled on a purchase auto-post a voucher.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2.5">
            <div className="space-y-1.5">
              <Label>Department Name *</Label>
              <Input
                placeholder="e.g., Kitchen" className="h-8 text-xs"
                value={deptForm.name}
                onChange={(e) => setDeptForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label>Code *</Label>
                <Input
                  placeholder="e.g., KIT" className="h-8 font-mono text-xs"
                  value={deptForm.code}
                  onChange={(e) => setDeptForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Budget (Rs.)</Label>
                <Input
                  type="number" min={0} className="h-8 text-xs"
                  value={deptForm.budget || ''}
                  onChange={(e) => setDeptForm((f) => ({ ...f, budget: Number(e.target.value) || 0 }))}
                />
              </div>
            </div>
            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-border px-2.5 py-2">
              <span className="text-xs">Active</span>
              <Switch
                checked={deptForm.active}
                onCheckedChange={(v) => setDeptForm((f) => ({ ...f, active: v }))}
                aria-label="Department active"
              />
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeptOpen(false)}>Cancel</Button>
            <Button onClick={() => saveDept.mutate({ editingId: deptEditing?.id ?? null, form: deptForm })} disabled={deptNameMissing || deptCodeMissing || saveDept.isPending}>
              {saveDept.isPending ? 'Saving…' : deptEditing ? 'Update' : 'Create'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Delete store confirmation ── */}
      <AlertDialog open={!!storeDeleting} onOpenChange={(o) => !o && setStoreDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete store "{storeDeleting?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              The store is removed from the purchase form's store list. Purchase bills that already
              reference it keep their history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              disabled={deleteStore.isPending}
              onClick={() => storeDeleting && deleteStore.mutate(storeDeleting.id)}
            >
              {deleteStore.isPending ? 'Deleting…' : 'Delete Store'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── Delete department confirmation ── */}
      <AlertDialog open={!!deptDeleting} onOpenChange={(o) => !o && setDeptDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete department "{deptDeleting?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              The department is removed from the master list. Existing vouchers and purchase bills
              keep their records.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              disabled={deleteDept.isPending}
              onClick={() => deptDeleting && deleteDept.mutate(deptDeleting.id)}
            >
              {deleteDept.isPending ? 'Deleting…' : 'Delete Department'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── Save settings confirmation ── */}
      <AlertDialog open={saveOpen} onOpenChange={setSaveOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Save inventory settings?</AlertDialogTitle>
            <AlertDialogDescription>
              Numbering rules apply to the next saved bill. Print layout defaults are used by the
              purchase print popup and auto-print.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={saveSettings.isPending}
              onClick={() => saveSettings.mutate(draft)}
            >
              {saveSettings.isPending ? 'Saving…' : 'Save Settings'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
