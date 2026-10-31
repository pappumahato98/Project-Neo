'use client'

/**
 * SettingsView — POS configuration.
 *
 *   • Billing & Receipts — bill/KOT prefixes, bill counter (reset),
 *     service charge, rounding, receipt header/footer
 *   • Tables & Floor    — per-outlet table registry with live status
 *     and open-ticket markers
 *   • Tax Setup         — tax rates applied to new orders (ported
 *     from TaxConfigView)
 *
 * State coverage: permission-denied gate (staff get read-onlyPOS —
 * managers+ configure), loading skeleton, error-with-retry, inline
 * form validation (FieldMessage + ValidationSummary) and empty
 * states for tables/outlets/taxes.
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  Loader2, Percent, Plus, Pencil, Trash2, Save, RotateCcw, ReceiptText,
  Armchair, Hash, Store,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import {
  usePosSettings, useSettingsAction, useTerminalData, useTaxConfigs,
  type PosOutlet, type PosTable, type TaxConfig,
} from './pos-data'
import { usePropertyStore, useNavigationStore } from '@/lib/store'
import { usePermissions } from '@/hooks/use-permissions'
import {
  EmptyState, ErrorState, FieldMessage, PermissionDeniedState, ValidationSummary,
  type FieldIssue,
} from '@/components/states/ui-states'

const TABLE_STATUSES: { id: string; label: string; dot: string }[] = [
  { id: 'available', label: 'Available', dot: 'bg-emerald-500' },
  { id: 'occupied', label: 'Occupied', dot: 'bg-amber-500' },
  { id: 'reserved', label: 'Reserved', dot: 'bg-violet-500' },
  { id: 'dirty', label: 'Dirty', dot: 'bg-slate-400' },
]

function nextBillNo(prefix: string, n: number): string {
  const p = prefix || 'INV'
  return `${p}${p.endsWith('-') ? '' : '-'}${String(n).padStart(4, '0')}`
}

export function SettingsView() {
  const { activeProperty } = usePropertyStore()
  const { navigateTo } = useNavigationStore()
  const { getPermissionLevelForSubModule, role } = usePermissions()
  const pid = activeProperty?.id
  const settingsQ = usePosSettings(pid)
  const terminal = useTerminalData(pid)
  const mutation = useSettingsAction(pid)

  // Permission gate — staff have view-only POS; configuration needs a
  // manager-level (full) permission on the Restaurant feature.
  const canConfigure = getPermissionLevelForSubModule('pos', 'settings') === 'full'

  const settings = settingsQ.data?.settings
  const tables = settingsQ.data?.tables ?? []
  const outlets = React.useMemo(
    () => settingsQ.data?.outlets ?? [],
    [settingsQ.data?.outlets],
  )

  // ── billing form ──
  const [form, setForm] = React.useState<{
    billPrefix: string
    kotPrefix: string
    enableServiceCharge: boolean
    serviceChargeRate: string
    roundTo: string
    printHeader: string
    printFooter: string
  } | null>(null)

  React.useEffect(() => {
    if (settings && !form) {
      setForm({
        billPrefix: settings.billPrefix,
        kotPrefix: settings.kotPrefix,
        enableServiceCharge: settings.enableServiceCharge,
        serviceChargeRate: String(settings.serviceChargeRate),
        roundTo: String(settings.roundTo),
        printHeader: settings.printHeader ?? '',
        printFooter: settings.printFooter ?? '',
      })
    }
  }, [settings, form])

  // ── bill counter reset ──
  const [resetOpen, setResetOpen] = React.useState(false)
  const [counterInput, setCounterInput] = React.useState('')

  // ── tables ──
  const [tableOutlet, setTableOutlet] = React.useState('')
  React.useEffect(() => {
    if (!tableOutlet && outlets.length > 0) setTableOutlet(outlets[0].id)
  }, [outlets, tableOutlet])

  const [newTable, setNewTable] = React.useState({ number: '', seats: '', zone: '' })
  const [deleteTable, setDeleteTable] = React.useState<PosTable | null>(null)

  // ── form validation (billing + add-table + counter) ──
  const [showBillingIssues, setShowBillingIssues] = React.useState(false)
  const billingIssues: FieldIssue[] = []
  if (form) {
    if (form.billPrefix.trim().length < 1 || form.billPrefix.trim().length > 12)
      billingIssues.push({ fieldId: 'set-bill-prefix', message: 'Bill prefix must be 1–12 characters' })
    if (form.kotPrefix.trim().length < 1 || form.kotPrefix.trim().length > 12)
      billingIssues.push({ fieldId: 'set-kot-prefix', message: 'KOT prefix must be 1–12 characters' })
    if (form.enableServiceCharge) {
      const rate = Number(form.serviceChargeRate)
      if (!Number.isFinite(rate) || rate < 0 || rate > 100)
        billingIssues.push({ fieldId: 'set-service-charge', message: 'Service charge must be between 0 and 100%' })
    }
    if ((form.printHeader ?? '').length > 300 || (form.printFooter ?? '').length > 300)
      billingIssues.push({ fieldId: 'set-print-header', message: 'Receipt header/footer must be 300 characters or fewer' })
  }
  const tableNum = Number(newTable.number)
  const tableSeats = Number(newTable.seats)
  const tableNumInvalid = newTable.number !== '' && (!Number.isInteger(tableNum) || tableNum < 1)
  const tableSeatsInvalid = newTable.seats !== '' && (!Number.isInteger(tableSeats) || tableSeats < 1 || tableSeats > 99)
  const counterNum = Number(counterInput)
  const counterInvalid = counterInput !== '' && (!Number.isInteger(counterNum) || counterNum < 1)

  const outletTables = tables.filter((t) => t.outletId === tableOutlet)
  const openTickets = terminal.data?.openOrders ?? []
  const hasOpenTicket = (t: PosTable) =>
    openTickets.some((o) => o.outletId === t.outletId && o.tableNumber === t.number)

  const busy = mutation.isPending

  function saveSettings() {
    if (!form) return
    setShowBillingIssues(true)
    if (billingIssues.length > 0) {
      toast.error(`Fix ${billingIssues.length} field${billingIssues.length > 1 ? 's' : ''} before saving`)
      return
    }
    mutation.mutate(
      {
        action: 'save_settings',
        billPrefix: form.billPrefix.trim() || 'INV',
        kotPrefix: form.kotPrefix.trim() || 'KOT',
        enableServiceCharge: form.enableServiceCharge,
        serviceChargeRate: Number(form.serviceChargeRate) || 0,
        roundTo: Number(form.roundTo) || 0,
        printHeader: form.printHeader || null,
        printFooter: form.printFooter || null,
      },
      {
        onSuccess: () => { toast.success('Billing settings saved'); setShowBillingIssues(false) },
        onError: (e: Error) => toast.error(e.message || 'Save failed'),
      },
    )
  }

  function resetCounter() {
    const n = Number(counterInput)
    if (!Number.isInteger(n) || n < 1) {
      toast.error('Enter a positive whole number')
      return
    }
    mutation.mutate(
      { action: 'reset_counter', billNextNo: n },
      {
        onSuccess: () => {
          toast.success(`Bill counter set — next bill ${nextBillNo(form?.billPrefix ?? settings?.billPrefix ?? 'INV', n)}`)
          setResetOpen(false)
          setCounterInput('')
        },
        onError: (e: Error) => toast.error(e.message || 'Reset failed'),
      },
    )
  }

  function addTable() {
    const n = Number(newTable.number)
    if (!tableOutlet) { toast.error('Select an outlet first'); return }
    if (!Number.isInteger(n) || n < 1) { toast.error('Table number must be a positive whole number'); return }
    if (tableSeatsInvalid) { toast.error('Seats must be between 1 and 99'); return }
    mutation.mutate(
      {
        action: 'add_table',
        outletId: tableOutlet,
        number: n,
        seats: Number(newTable.seats) || 2,
        zone: newTable.zone.trim() || null,
      },
      {
        onSuccess: () => {
          toast.success(`Table ${n} added`)
          setNewTable({ number: '', seats: '', zone: '' })
        },
        onError: (e: Error) => toast.error(e.message || 'Could not add table'),
      },
    )
  }

  function updateTableStatus(t: PosTable, status: string) {
    mutation.mutate(
      { action: 'update_table', tableId: t.id, status },
      {
        onSuccess: () => toast.success(`Table ${t.number} marked ${status}`),
        onError: (e: Error) => toast.error(e.message || 'Update failed'),
      },
    )
  }

  function confirmDeleteTable() {
    if (!deleteTable) return
    mutation.mutate(
      { action: 'delete_table', tableId: deleteTable.id },
      {
        onSuccess: () => { toast.success(`Table ${deleteTable.number} deleted`); setDeleteTable(null) },
        onError: (e: Error) => toast.error(e.message || 'Delete failed'),
      },
    )
  }

  // ── render ──
  // Permission-denied state — staff can sell, managers configure
  if (!canConfigure) {
    return (
      <PermissionDeniedState
        size="page"
        module="POS Settings"
        requires="a manager role or above"
        onNavigateHome={() => navigateTo('dashboard')}
        description={`Signed in as ${role} — view-only POS access. Outlets, floor plans, taxes and billing are configured by managers.`}
      />
    )
  }

  // Loading state — shaped skeleton matching the settings grid
  if (settingsQ.isLoading) {
    return (
      <div className="h-full space-y-4">
        <Skeleton className="h-72 rounded-2xl" />
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-80 rounded-2xl" />
          <Skeleton className="h-80 rounded-2xl" />
        </div>
      </div>
    )
  }

  // Error state — settings couldn't be fetched; retry keeps the page usable
  if (settingsQ.isError && !settingsQ.data) {
    return (
      <ErrorState
        size="page"
        title="Couldn't load POS settings"
        message={settingsQ.error instanceof Error ? settingsQ.error.message : 'The settings, floor plan and outlets could not be fetched.'}
        onRetry={() => settingsQ.refetch()}
        code="POS · SETTINGS"
      />
    )
  }

  return (
    <ScrollArea className="h-full">
      <div className="grid gap-4 pb-4 lg:grid-cols-2">
        {/* ── Billing & Receipts ── */}
        <Card className="lg:col-span-2">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <ReceiptText className="size-4 text-orange-600" /> Billing &amp; Receipts
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {showBillingIssues && billingIssues.length > 0 && (
              <ValidationSummary issues={billingIssues} title="Fix these fields to save the billing settings" />
            )}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="set-bill-prefix">Bill prefix</Label>
                <Input
                  id="set-bill-prefix"
                  value={form?.billPrefix ?? ''}
                  onChange={(e) => form && setForm({ ...form, billPrefix: e.target.value.toUpperCase() })}
                  placeholder="INV"
                  className={cn('h-9 font-mono text-xs uppercase', showBillingIssues && billingIssues.some((i) => i.fieldId === 'set-bill-prefix') && 'border-red-400 focus-visible:ring-red-300')}
                  disabled={!form}
                />
                <FieldMessage error={showBillingIssues && billingIssues.some((i) => i.fieldId === 'set-bill-prefix') ? '1–12 characters' : undefined} hint="Printed on every settled bill" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="set-kot-prefix">KOT prefix</Label>
                <Input
                  id="set-kot-prefix"
                  value={form?.kotPrefix ?? ''}
                  onChange={(e) => form && setForm({ ...form, kotPrefix: e.target.value.toUpperCase() })}
                  placeholder="KOT"
                  className={cn('h-9 font-mono text-xs uppercase', showBillingIssues && billingIssues.some((i) => i.fieldId === 'set-kot-prefix') && 'border-red-400 focus-visible:ring-red-300')}
                  disabled={!form}
                />
                <FieldMessage error={showBillingIssues && billingIssues.some((i) => i.fieldId === 'set-kot-prefix') ? '1–12 characters' : undefined} hint="Kitchen order tickets" />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs">Bill counter — next number</Label>
                <div className="flex items-center gap-2">
                  <div className="flex h-9 flex-1 items-center gap-2 rounded-lg border border-border bg-muted/40 px-3">
                    <Hash className="size-3.5 text-muted-foreground" />
                    <span className="font-mono text-sm font-bold tracking-wide">
                      {settings ? nextBillNo(form?.billPrefix ?? settings.billPrefix, settings.billNextNo) : '—'}
                    </span>
                  </div>
                  <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setResetOpen(true)} disabled={busy}>
                    <RotateCcw className="size-3.5" /> Reset
                  </Button>
                </div>
                <p className="text-[10px] text-muted-foreground">Counters increment on each settled bill</p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs">Service charge</Label>
                  <Switch
                    checked={form?.enableServiceCharge ?? false}
                    onCheckedChange={(v) => form && setForm({ ...form, enableServiceCharge: v })}
                    aria-label="Enable service charge"
                    disabled={!form}
                  />
                </div>
                <Input
                  id="set-service-charge"
                  type="number"
                  min={0}
                  step="0.5"
                  value={form?.serviceChargeRate ?? ''}
                  onChange={(e) => form && setForm({ ...form, serviceChargeRate: e.target.value })}
                  placeholder="10"
                  aria-invalid={showBillingIssues && billingIssues.some((i) => i.fieldId === 'set-service-charge') || undefined}
                  className={cn('h-9 text-xs', showBillingIssues && billingIssues.some((i) => i.fieldId === 'set-service-charge') && 'border-red-400 focus-visible:ring-red-300')}
                  disabled={!form || !form.enableServiceCharge}
                />
                <FieldMessage
                  error={showBillingIssues && billingIssues.some((i) => i.fieldId === 'set-service-charge') ? 'Must be between 0 and 100%' : undefined}
                  hint="% on (subtotal − discount), added before VAT"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Rounding</Label>
                <Select
                  value={form?.roundTo ?? '0'}
                  onValueChange={(v) => form && setForm({ ...form, roundTo: v })}
                  disabled={!form}
                >
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">Off — keep exact amount</SelectItem>
                    <SelectItem value="1">Nearest rupee</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-[10px] text-muted-foreground">Rounding and service charge apply to new tickets</p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Receipt header</Label>
                <Textarea
                  value={form?.printHeader ?? ''}
                  onChange={(e) => form && setForm({ ...form, printHeader: e.target.value })}
                  placeholder={'MERIDIAN GRAND\nKathmandu, Nepal'}
                  className="min-h-20 font-mono text-xs"
                  disabled={!form}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Receipt footer</Label>
                <Textarea
                  value={form?.printFooter ?? ''}
                  onChange={(e) => form && setForm({ ...form, printFooter: e.target.value })}
                  placeholder="Thank you for dining with us!"
                  className="min-h-20 font-mono text-xs"
                  disabled={!form}
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
              <p className="text-[10px] text-muted-foreground">Rounding and service charge apply to new tickets</p>
              <Button size="sm" className="gap-1.5 bg-orange-500 text-white hover:bg-orange-600" onClick={saveSettings} disabled={busy || !form}>
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} Save settings
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* ── Outlets ── */}
        <OutletsCard
          outlets={outlets}
          busy={busy}
          onAction={(payload, opts) =>
            mutation.mutate(payload, {
              onSuccess: () => toast.success(opts.success),
              onError: (e: Error) => toast.error(e.message || opts.error),
            })
          }
        />

        {/* ── Tables & Floor ── */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Armchair className="size-4 text-teal-600" /> Tables &amp; Floor
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Select value={tableOutlet} onValueChange={setTableOutlet}>
              <SelectTrigger className="h-9 text-xs"><SelectValue placeholder="Outlet" /></SelectTrigger>
              <SelectContent>
                {outlets.map((o) => (
                  <SelectItem key={o.id} value={o.id} disabled={o.active === false}>
                    {o.name}{o.active === false ? ' (inactive)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {outletTables.map((t) => {
                const meta = TABLE_STATUSES.find((s) => s.id === t.status) ?? TABLE_STATUSES[0]
                const open = hasOpenTicket(t)
                return (
                  <div key={t.id} className="flex items-center gap-2 rounded-xl border border-border px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 text-xs font-semibold">
                        Table {t.number}
                        {open && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" title="This table has an open ticket">
                            <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" /> open ticket
                          </span>
                        )}
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        {t.seats} seats{t.zone ? ` · ${t.zone}` : ''}
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-[10px] text-muted-foreground">
                      <span className={cn('size-2 rounded-full', meta.dot)} /> {meta.label}
                    </span>
                    <Select value={t.status} onValueChange={(v) => updateTableStatus(t, v)} disabled={busy}>
                      <SelectTrigger className="h-7 w-[104px] text-[11px]" aria-label={`Table ${t.number} status`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TABLE_STATUSES.map((s) => (
                          <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <button
                      onClick={() => setDeleteTable(t)}
                      className="rounded-md border border-border p-1.5 text-rose-500 transition-colors hover:bg-rose-50 dark:hover:bg-rose-950"
                      aria-label={`Delete table ${t.number}`}
                      title="Delete table"
                      disabled={busy}
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                )
              })}
              {outletTables.length === 0 && (
                <EmptyState
                  size="inline"
                  icon={Armchair}
                  title="No tables for this outlet"
                  description="Add the first table below — it appears on the terminal floor plan instantly."
                />
              )}
            </div>

            {/* add table inline form */}
            <div className="rounded-xl border border-dashed border-border p-3">
              <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
                <Plus className="size-3.5" /> Add table
              </p>
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <Input
                    id="set-table-number"
                    type="number" min={1}
                    value={newTable.number}
                    onChange={(e) => setNewTable((f) => ({ ...f, number: e.target.value }))}
                    placeholder="No."
                    aria-invalid={tableNumInvalid || undefined}
                    className={cn('h-8 text-xs', tableNumInvalid && 'border-red-400 focus-visible:ring-red-300')}
                    aria-label="Table number"
                  />
                  <FieldMessage error={tableNumInvalid ? 'Whole number ≥ 1' : undefined} />
                </div>
                <div className="space-y-1">
                  <Input
                    id="set-table-seats"
                    type="number" min={1}
                    value={newTable.seats}
                    onChange={(e) => setNewTable((f) => ({ ...f, seats: e.target.value }))}
                    placeholder="Seats"
                    aria-invalid={tableSeatsInvalid || undefined}
                    className={cn('h-8 text-xs', tableSeatsInvalid && 'border-red-400 focus-visible:ring-red-300')}
                    aria-label="Seats"
                  />
                  <FieldMessage error={tableSeatsInvalid ? '1–99' : undefined} hint={newTable.seats === '' ? 'Default 4' : undefined} />
                </div>
                <div className="space-y-1">
                  <Input
                    id="set-table-zone"
                    value={newTable.zone}
                    onChange={(e) => setNewTable((f) => ({ ...f, zone: e.target.value }))}
                    placeholder="Zone"
                    className="h-8 text-xs"
                    aria-label="Zone"
                  />
                  <FieldMessage hint="e.g. Terrace" />
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="mt-2 w-full gap-1.5"
                onClick={addTable}
                disabled={busy || !tableOutlet || newTable.number === '' || tableNumInvalid || tableSeatsInvalid}
              >
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} Add table
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* ── Tax Setup (ported from TaxConfigView) ── */}
        <TaxSetupCard pid={pid} />
      </div>

      {/* ── reset counter dialog ── */}
      <Dialog open={resetOpen} onOpenChange={setResetOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Reset bill counter</DialogTitle>
            <DialogDescription>
              Set the next bill number. Current:{' '}
              <span className="font-mono font-semibold">
                {settings ? nextBillNo(settings.billPrefix, settings.billNextNo) : '—'}
              </span>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="set-counter">Next number</Label>
            <Input
              id="set-counter"
              type="number" min={1}
              value={counterInput}
              onChange={(e) => setCounterInput(e.target.value)}
              placeholder="e.g. 100"
              aria-invalid={counterInvalid || undefined}
              className={cn('text-xs', counterInvalid && 'border-red-400 focus-visible:ring-red-300')}
            />
            <FieldMessage
              error={counterInvalid ? 'Enter a positive whole number' : undefined}
              hint={`The next settled bill will be numbered ${nextBillNo(form?.billPrefix ?? settings?.billPrefix ?? 'INV', Number(counterInput) || 0)}`}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetOpen(false)} disabled={busy}>Cancel</Button>
            <Button className="gap-1.5 bg-orange-500 text-white hover:bg-orange-600" onClick={resetCounter} disabled={busy || !counterInput.trim()}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />} Reset counter
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── delete table confirm ── */}
      <Dialog open={!!deleteTable} onOpenChange={(v) => !v && setDeleteTable(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete table {deleteTable?.number}?</DialogTitle>
            <DialogDescription>
              This removes the table from the floor plan. Historical orders keep their table number.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTable(null)} disabled={busy}>Cancel</Button>
            <Button className="gap-1.5 bg-rose-600 text-white hover:bg-rose-700" onClick={confirmDeleteTable} disabled={busy}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />} Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ScrollArea>
  )
}

// ─── Outlets card ───────────────────────────────────────────────

const OUTLET_TYPES = [
  { value: 'restaurant', label: 'Restaurant' },
  { value: 'bar', label: 'Bar' },
  { value: 'cafe', label: 'Café' },
  { value: 'spa', label: 'Spa' },
  { value: 'laundry', label: 'Laundry' },
  { value: 'business_center', label: 'Business Center' },
  { value: 'gift_shop', label: 'Gift Shop' },
  { value: 'other', label: 'Other' },
]

function OutletsCard({
  outlets, busy, onAction,
}: {
  outlets: PosOutlet[]
  busy: boolean
  onAction: (
    payload: Record<string, unknown>,
    opts: { success: string; error: string },
  ) => void
}) {
  const [dialog, setDialog] = React.useState<{ outlet: PosOutlet | null } | null>(null)
  const [deleteOutlet, setDeleteOutlet] = React.useState<PosOutlet | null>(null)

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Store className="size-4 text-orange-600" /> Outlets
        </CardTitle>
        <Button size="sm" className="gap-1.5 bg-orange-500 text-xs text-white hover:bg-orange-600" onClick={() => setDialog({ outlet: null })}>
          <Plus className="size-3.5" /> New outlet
        </Button>
      </CardHeader>
      <CardContent>
        <p className="mb-3 text-[11px] text-muted-foreground">
          Revenue centers that appear in the terminal — deactivate to hide an outlet without losing its history.
        </p>
        <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
          {outlets.map((o) => {
            const typeMeta = OUTLET_TYPES.find((t) => t.value === o.type)
            return (
              <div key={o.id} className={cn('flex items-center gap-2 rounded-xl border border-border px-3 py-2', o.active === false && 'opacity-60')}>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 text-xs font-semibold">
                    {o.name}
                    <Badge variant="outline" className="font-mono text-[9px]">{o.code}</Badge>
                    {o.active === false && <Badge variant="secondary" className="text-[9px]">inactive</Badge>}
                  </p>
                  <p className="truncate text-[10px] text-muted-foreground">
                    {typeMeta?.label ?? o.type}{o.location ? ` · ${o.location}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Switch
                    checked={o.active !== false}
                    onCheckedChange={(v) =>
                      onAction(
                        { action: 'toggle_outlet', outletId: o.id, active: v },
                        { success: `${o.name} ${v ? 'activated' : 'deactivated'}`, error: 'Could not update outlet' },
                      )
                    }
                    aria-label={`Toggle ${o.name}`}
                    disabled={busy}
                  />
                  <button
                    onClick={() => setDialog({ outlet: o })}
                    className="rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:text-foreground"
                    aria-label={`Edit ${o.name}`}
                  >
                    <Pencil className="size-3" />
                  </button>
                  <button
                    onClick={() => setDeleteOutlet(o)}
                    className="rounded-md border border-border p-1.5 text-rose-500 transition-colors hover:bg-rose-50 dark:hover:bg-rose-950"
                    aria-label={`Delete ${o.name}`}
                  >
                    <Trash2 className="size-3" />
                  </button>
                </div>
              </div>
            )
          })}
          {outlets.length === 0 && (
            <EmptyState
              size="inline"
              icon={Store}
              title="No outlets yet"
              description="Create the first revenue center — it powers the sales terminal, kitchen and reports."
            />
          )}
        </div>
      </CardContent>

      {dialog && (
        <OutletDialog
          initial={dialog.outlet}
          busy={busy}
          onClose={() => setDialog(null)}
          onSave={(payload, opts) => { onAction(payload, opts); setDialog(null) }}
        />
      )}

      <Dialog open={!!deleteOutlet} onOpenChange={(v) => !v && setDeleteOutlet(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete {deleteOutlet?.name}?</DialogTitle>
            <DialogDescription>
              This removes the outlet, its floor plan and its menu items. Historical orders keep their records —
              the outlet cannot be deleted while orders reference it (deactivate instead).
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteOutlet(null)} disabled={busy}>Cancel</Button>
            <Button
              className="gap-1.5 bg-rose-600 text-white hover:bg-rose-700"
              disabled={busy}
              onClick={() => {
                if (!deleteOutlet) return
                onAction(
                  { action: 'delete_outlet', outletId: deleteOutlet.id },
                  { success: `${deleteOutlet.name} deleted`, error: 'Could not delete outlet' },
                )
                setDeleteOutlet(null)
              }}
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />} Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

function OutletDialog({
  initial, busy, onClose, onSave,
}: {
  initial: PosOutlet | null
  busy: boolean
  onClose: () => void
  onSave: (payload: Record<string, unknown>, opts: { success: string; error: string }) => void
}) {
  const [name, setName] = React.useState(initial?.name ?? '')
  const [code, setCode] = React.useState(initial?.code ?? '')
  const [type, setType] = React.useState(initial?.type ?? 'restaurant')
  const [description, setDescription] = React.useState(initial?.description ?? '')
  const [location, setLocation] = React.useState(initial?.location ?? '')

  function save() {
    if (!name.trim() || !code.trim()) {
      toast.error('Name and code are required')
      return
    }
    onSave(
      {
        action: 'save_outlet',
        outletId: initial?.id,
        name: name.trim(),
        code: code.trim().toUpperCase(),
        type,
        description: description.trim() || undefined,
        location: location.trim() || undefined,
      },
      { success: initial ? `${name} updated` : `${name} created`, error: 'Could not save outlet' },
    )
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{initial ? 'Edit outlet' : 'New outlet'}</DialogTitle>
          <DialogDescription>Revenue centers appear in the sales terminal outlet switcher</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Rooftop Bar" className="h-9 text-xs" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Code</Label>
              <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="RTB" className="h-9 font-mono text-xs uppercase" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Type</Label>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {OUTLET_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Location (optional)</Label>
            <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Rooftop, 5th floor" className="h-9 text-xs" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Description (optional)</Label>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Short description" className="h-9 text-xs" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button className="bg-orange-500 text-white hover:bg-orange-600" onClick={save} disabled={busy}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Tax Setup card (ported from TaxConfigView) ───────────────────

const TAX_TYPES = [
  { value: 'vat', label: 'VAT' },
  { value: 'service_charge', label: 'Service Charge' },
  { value: 'tourist_tax', label: 'Tourist Tax' },
  { value: 'other', label: 'Other' },
]

function TaxSetupCard({ pid }: { pid: string | undefined }) {
  const { data, isLoading } = useTaxConfigs(pid)
  const queryClient = useQueryClient()
  const [dialog, setDialog] = React.useState<{ config: TaxConfig | null } | null>(null)

  const configs = data?.configs ?? []

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ['pos', pid] })
  }

  async function remove(config: TaxConfig) {
    try {
      await apiFetch(`/api/pos/tax-config?id=${config.id}`, { method: 'DELETE' })
      toast.success(`${config.name} deleted`)
      refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Delete failed')
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Percent className="size-4 text-violet-600" /> Tax Setup
        </CardTitle>
        <Button size="sm" className="gap-1.5 bg-orange-500 text-xs text-white hover:bg-orange-600" onClick={() => setDialog({ config: null })}>
          <Plus className="size-3.5" /> New tax
        </Button>
      </CardHeader>
      <CardContent>
        <p className="mb-3 text-[11px] text-muted-foreground">
          Tax rates applied to new orders. Defaults flow into each menu item&apos;s VAT rate.
        </p>

        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-14 rounded-xl" />)}
          </div>
        ) : (
          <div className="max-h-72 divide-y divide-border overflow-y-auto rounded-xl border border-border pr-1">
            {configs.map((c) => (
              <div key={c.id} className="flex items-center gap-3 px-3 py-2.5">
                <div className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-full',
                  c.isActive ? 'bg-orange-100 text-orange-600 dark:bg-orange-950 dark:text-orange-400' : 'bg-muted text-muted-foreground',
                )}>
                  <Percent className="size-3.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-xs font-medium">
                    {c.name}
                    {c.isDefault && <Badge variant="secondary" className="text-[9px]">default</Badge>}
                  </p>
                  <p className="text-[10px] capitalize text-muted-foreground">
                    {c.type.replace('_', ' ')} · applies to {c.appliesTo ?? 'all'}
                  </p>
                </div>
                <span className="text-xs font-bold">{c.rate}%</span>
                <Badge variant={c.isActive ? 'default' : 'outline'} className="text-[10px]">
                  {c.isActive ? 'active' : 'inactive'}
                </Badge>
                <div className="flex gap-1">
                  <button
                    onClick={() => setDialog({ config: c })}
                    className="rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:text-foreground"
                    aria-label={`Edit ${c.name}`}
                  >
                    <Pencil className="size-3" />
                  </button>
                  <button
                    onClick={() => remove(c)}
                    className="rounded-md border border-border p-1.5 text-rose-500 transition-colors hover:bg-rose-50 dark:hover:bg-rose-950"
                    aria-label={`Delete ${c.name}`}
                  >
                    <Trash2 className="size-3" />
                  </button>
                </div>
              </div>
            ))}
            {configs.length === 0 && (
              <EmptyState
                size="inline"
                icon={Percent}
                title="No taxes configured"
                description="Orders use each item's saved VAT rate until a tax is added here."
              />
            )}
          </div>
        )}
      </CardContent>

      {dialog && (
        <TaxDialog
          initial={dialog.config}
          onClose={() => setDialog(null)}
          onSaved={() => { setDialog(null); refresh() }}
        />
      )}
    </Card>
  )
}

function TaxDialog({ initial, onClose, onSaved }: { initial: TaxConfig | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = React.useState(initial?.name ?? '')
  const [type, setType] = React.useState(initial?.type ?? 'vat')
  const [rate, setRate] = React.useState(initial ? String(initial.rate) : '13')
  const [isActive, setIsActive] = React.useState(initial?.isActive ?? true)
  const [isDefault, setIsDefault] = React.useState(initial?.isDefault ?? false)
  const [appliesTo, setAppliesTo] = React.useState(initial?.appliesTo ?? 'all')
  const [saving, setSaving] = React.useState(false)

  async function save() {
    if (!name || rate === '') { toast.error('Name and rate are required'); return }
    setSaving(true)
    try {
      const body = { name, type, rate: Number(rate), isActive, isDefault, appliesTo }
      if (initial) {
        await apiFetch(`/api/pos/tax-config?id=${initial.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      } else {
        await apiFetch('/api/pos/tax-config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      }
      toast.success(initial ? `${name} updated` : `${name} created`)
      onSaved()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{initial ? 'Edit tax' : 'New tax'}</DialogTitle>
          <DialogDescription>Applied when building new orders in the terminal</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. VAT 13%" className="h-9 text-xs" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Type</Label>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TAX_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Rate (%)</Label>
              <Input type="number" value={rate} onChange={(e) => setRate(e.target.value)} className="h-9 text-xs" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Applies to</Label>
            <Select value={appliesTo} onValueChange={setAppliesTo}>
              <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {['all', 'food', 'beverage', 'spa', 'services'].map((a) => (
                  <SelectItem key={a} value={a} className="capitalize">{a}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
            <span className="text-xs font-medium">Active</span>
            <Switch checked={isActive} onCheckedChange={setIsActive} aria-label="Active" />
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
            <span className="text-xs font-medium">Default for new items</span>
            <Switch checked={isDefault} onCheckedChange={setIsDefault} aria-label="Default" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button className="bg-orange-500 text-white hover:bg-orange-600" onClick={save} disabled={saving}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
