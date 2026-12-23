'use client'

/**
 * SettingsView — POS configuration.
 *
 * Top tab row + detail pane (user request: "pos setting tab are
 * rearrange in top in one row") — the section headings sit in ONE
 * horizontal row above the content, scrollable sideways with chevron
 * affordances when they overflow; the active section renders below in
 * the full-width pane. On phone the same row simply scrolls.
 *
 *   • Billing & Receipts — bill/KOT prefixes, bill counter (reset),
 *     service charge, rounding, receipt header/footer
 *   • Tables & Floor    — per-outlet table registry with live status
 *     and open-ticket markers
 *   • Tax Setup         — tax rates applied to new orders (ported
 *     from TaxConfigView)
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  Loader2, Percent, Plus, Pencil, Trash2, Save, RotateCcw, ReceiptText,
  Armchair, Hash, Store, BookOpen, LayoutGrid, ChefHat, Map, ChevronLeft, ChevronRight, type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { EmptyState, ErrorState, FieldError, type FieldRule } from '@/components/shared/states'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import {
  usePosSettings, useSettingsAction, useTerminalData, useTaxConfigs,
  type PosOutlet, type PosTable, type PosMenuItem, type TaxConfig,
} from './pos-data'
import { FloorPlanView } from './floor-manager/FloorPlanView'
import { MenuManagerView } from './menu-manager/MenuManagerView'
import { usePropertyStore, useAuthStore } from '@/lib/store'
import { getPosPrefs, setPosPrefs, resolveShowIcons, type PosIconStyle } from '@/lib/pos-prefs'
import { TriangleAlert } from 'lucide-react'

// ─────────────────────────────────────────────────────────────────
// Section boundary — a render crash in ONE settings section (e.g. a
// bad record shape in Menu & Categories) used to take the whole POS
// module down with a white screen. The boundary contains the blast
// radius to the section pane: the rail and the other sections keep
// working, and a Retry re-mounts just this section.
// ─────────────────────────────────────────────────────────────────
class SectionBoundary extends React.Component<
  { label: string; children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error) {
    // surfaced in dev; harmless in prod
    console.error('[pos-settings] section crashed:', error)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="p-6">
          <ErrorState
            title="This section hit a snag"
            message={`${this.props.label} could not render — ${this.state.error.message || 'an unexpected error'}. Retrying re-mounts the section; the rest of the POS keeps working.`}
            retryLabel="Retry"
            onRetry={() => this.setState({ error: null })}
          />
        </div>
      )
    }
    return this.props.children
  }
}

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

// ── settings sections: left heading rail → right detail pane ──
type SectionId = 'billing' | 'terminal' | 'outlets' | 'menu' | 'menu-manager' | 'tables' | 'floor-plan' | 'tax'

type SectionMeta = {
  label: string
  icon: LucideIcon
  desc: string
  node: React.ReactNode
}

/** Section order — the two relocated full consoles (Floor Plan, Menu
 *  Manager) lead as dedicated tabs (user request) so they're the first
 *  thing cashiers/admins see when they open POS Settings. */
const SECTION_ORDER: SectionId[] = ['floor-plan', 'menu-manager', 'billing', 'terminal', 'outlets', 'menu', 'tables', 'tax']

/** Sections that embed a full-height console (Floor Plan / Menu Manager) —
 *  their detail pane drops the page padding + scroll so the embedded view
 *  manages its own internal scrolling. */
const FULL_HEIGHT_SECTIONS: SectionId[] = ['floor-plan', 'menu-manager']

export function SettingsView() {
  const { activeProperty } = usePropertyStore()
  const pid = activeProperty?.id
  const settingsQ = usePosSettings(pid)
  const terminal = useTerminalData(pid)
  const mutation = useSettingsAction(pid)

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

  // ── terminal preferences (per user, this device) ──
  const { user } = useAuthStore()
  const [defaultOutletId, setDefaultOutletId] = React.useState('')
  const [collapseSidebar, setCollapseSidebar] = React.useState(true)
  const [iconStyle, setIconStyle] = React.useState<PosIconStyle>('auto')
  React.useEffect(() => {
    if (!user?.id) return
    const prefs = getPosPrefs(user.id)
    setDefaultOutletId(prefs.defaultOutletId)
    setCollapseSidebar(prefs.collapseSidebar)
    setIconStyle(prefs.iconStyle)
    // one-shot init from localStorage — setState here is intentional
     
  }, [user?.id])

  function saveDefaultOutlet(v: string) {
    // "none" = follow the property default (first outlet) — stored as ''
    const outletId = v === 'none' ? '' : v
    setDefaultOutletId(outletId)
    setPosPrefs(user?.id, { defaultOutletId: outletId })
    toast.success(outletId ? 'Default outlet saved — the terminal opens with it' : 'Default outlet cleared — the property default applies')
  }

  function saveCollapseSidebar(v: boolean) {
    setCollapseSidebar(v)
    setPosPrefs(user?.id, { collapseSidebar: v })
  }

  /** Menu icon density (user request) — touch screens show category/item
   *  icons; non-touch screens hide them for a compact text layout. */
  function saveIconStyle(v: PosIconStyle) {
    setIconStyle(v)
    setPosPrefs(user?.id, { iconStyle: v })
    toast.success(
      v === 'touch' ? 'Touch screen — menu icons shown'
      : v === 'standard' ? 'Non-touch — menu icons hidden'
      : `Auto-detect — ${resolveShowIcons('auto') ? 'touch screen, icons shown' : 'non-touch, icons hidden'}`,
    )
  }

  // ── top tab row: which settings section is active — the relocated
  // consoles lead the row, so Floor Plan opens first ──
  const [section, setSection] = React.useState<SectionId>('floor-plan')

  // ── tab-row scroll affordance (user report: a cut-off row looked like
  //    the sections were missing). A white gradient fade is invisible on
  //    the white page background — explicit chevron pills at the cut
  //    edges instead, at EVERY size (the row is horizontal everywhere
  //    now), only while the row can scroll that way. ──
  const railRef = React.useRef<HTMLElement | null>(null)
  const [railEdge, setRailEdge] = React.useState<'start' | 'middle' | 'end'>('start')
  const syncRailEdge = React.useCallback(() => {
    const el = railRef.current
    if (!el) return
    const canScroll = el.scrollWidth - el.clientWidth > 2
    if (!canScroll) { setRailEdge('start'); return }
    const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2
    setRailEdge(atEnd ? 'end' : el.scrollLeft > 2 ? 'middle' : 'start')
  }, [])
  React.useEffect(() => {
    const el = railRef.current
    if (!el) return
    syncRailEdge()
    el.addEventListener('scroll', syncRailEdge, { passive: true })
    const ro = new ResizeObserver(syncRailEdge)
    ro.observe(el)
    return () => { el.removeEventListener('scroll', syncRailEdge); ro.disconnect() }
  }, [syncRailEdge])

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

  const outletTables = tables.filter((t) => t.outletId === tableOutlet)
  const openTickets = terminal.data?.openOrders ?? []
  const hasOpenTicket = (t: PosTable) =>
    openTickets.some((o) => o.outletId === t.outletId && o.tableNumber === t.number)

  const busy = mutation.isPending

  function saveSettings() {
    if (!form) return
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
        onSuccess: () => toast.success('Billing settings saved'),
        onError: (e: Error) => toast.error(e.message || 'Save failed'),
      },
    )
  }

  function resetCounter() {
    const n = Number(counterInput)
    if (!Number.isInteger(n) || n < 1) { toast.error('Enter a positive whole number'); return }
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

  // ⑨ Form Validation — add-table inline form rules
  const tableRules: Record<'number' | 'seats', FieldRule> = {
    number: {
      required: 'Table number is required',
      pattern: [/^[1-9]\d*$/, 'Table number must be a positive whole number'],
    },
    seats: {
      validate: (v) => {
        if (v.trim() === '') return undefined // defaults to 2
        const n = Number(v)
        if (!Number.isInteger(n) || n < 1) return 'Seats must be a positive whole number'
        if (n > 50) return 'Max 50 seats per table'
        return undefined
      },
    },
  }
  const [tableErrors, setTableErrors] = React.useState<{ number?: string; seats?: string }>({})

  // ⑨ Form Validation — service charge inline rule (shown under the field)
  const serviceChargeError = (() => {
    if (!form?.enableServiceCharge) return undefined
    const n = Number(form.serviceChargeRate)
    if (form.serviceChargeRate.trim() === '' || Number.isNaN(n) || n < 0) return 'Enter a valid rate'
    if (n > 100) return 'Service charge cannot exceed 100%'
    return undefined
  })()

  function addTable() {
    // ⑨ Form Validation — validate before mutating; show inline errors
    const errs: { number?: string; seats?: string } = {}
    for (const key of ['number', 'seats'] as const) {
      const rule = tableRules[key]
      const value = key === 'number' ? newTable.number : newTable.seats
      const v = value.trim()
      if (rule.required !== undefined && v === '') errs[key] = rule.required === true ? 'This field is required' : rule.required
      else if (v !== '' && rule.pattern && !rule.pattern[0].test(v)) errs[key] = rule.pattern[1]
      else if (v !== '' && rule.validate) {
        const m = rule.validate(v, {})
        if (m) errs[key] = m
      }
    }
    if (Object.keys(errs).length > 0) {
      setTableErrors(errs)
      return
    }
    setTableErrors({})
    const n = Number(newTable.number)
    if (!tableOutlet) { toast.error('Select an outlet first'); return }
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

  if (settingsQ.isError) {
    // ③ Error State — settings failed to load
    return (
      <div className="flex h-full min-h-64 items-center justify-center p-6">
        <ErrorState
          message={settingsQ.error instanceof Error ? settingsQ.error.message : undefined}
          onRetry={() => void settingsQ.refetch()}
          retryLabel="Reload settings"
          className="w-full max-w-md"
        />
      </div>
    )
  }

  if (settingsQ.isLoading) {
    return (
      <div className="space-y-4 lg:h-full">
        <Skeleton className="h-72 rounded-2xl" />
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-80 rounded-2xl" />
          <Skeleton className="h-80 rounded-2xl" />
        </div>
      </div>
    )
  }

  // ── two-column layout — heading rail (left) ↔ active section detail (right) ──
  const sections: Record<SectionId, SectionMeta> = {
    billing: {
      label: 'Billing & Receipts',
      icon: ReceiptText,
      desc: 'Bill & KOT numbering, service charge, rounding, receipt header/footer',
      node: (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <ReceiptText className="size-4 text-orange-600" /> Billing &amp; Receipts
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5">
                <Label className="text-xs">Bill prefix</Label>
                <Input
                  value={form?.billPrefix ?? ''}
                  onChange={(e) => form && setForm({ ...form, billPrefix: e.target.value.toUpperCase() })}
                  placeholder="INV"
                  className="h-9 font-mono text-xs uppercase"
                  disabled={!form}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">KOT prefix</Label>
                <Input
                  value={form?.kotPrefix ?? ''}
                  onChange={(e) => form && setForm({ ...form, kotPrefix: e.target.value.toUpperCase() })}
                  placeholder="KOT"
                  className="h-9 font-mono text-xs uppercase"
                  disabled={!form}
                />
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
                <Input inputMode="numeric"
                  type="number"
                  min={0}
                  step="0.5"
                  value={form?.serviceChargeRate ?? ''}
                  onChange={(e) => form && setForm({ ...form, serviceChargeRate: e.target.value })}
                  placeholder="10"
                  className="h-9 text-xs"
                  disabled={!form || !form.enableServiceCharge}
                />
                <p className="text-[10px] text-muted-foreground">% on (subtotal − discount), added before VAT</p>
                {/* ⑨ Form Validation — inline field error */}
                {serviceChargeError && <FieldError>{serviceChargeError}</FieldError>}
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
              <Button size="sm" className="gap-1.5 bg-orange-500 text-white hover:bg-orange-600" onClick={saveSettings} disabled={busy || !form || !!serviceChargeError}>
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} Save settings
              </Button>
            </div>
          </CardContent>
        </Card>
      ),
    },
    terminal: {
      label: 'Terminal Preferences',
      icon: Store,
      desc: 'Your default outlet and POS sidebar behaviour',
      node: (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Store className="size-4 text-orange-600" /> Terminal preferences
              <Badge variant="secondary" className="text-[9px]">you · this device</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs">Default point of sale (outlet)</Label>
              <Select value={defaultOutletId || 'none'} onValueChange={saveDefaultOutlet}>
                <SelectTrigger className="h-9 text-xs" aria-label="Default outlet">
                  <SelectValue placeholder="Property default (first outlet)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none" className="text-xs">Property default (first outlet)</SelectItem>
                  {outlets.map((o) => (
                    <SelectItem key={o.id} value={o.id} className="text-xs" disabled={o.active === false}>
                      {o.name}{o.active === false ? ' (inactive)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10px] text-muted-foreground">
                Your POS Terminal opens with this outlet. Picking an outlet in the terminal also saves it here.
              </p>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/40 px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-xs font-semibold">Collapse sidebar on POS</p>
                <p className="text-[10px] leading-snug text-muted-foreground">
                  The sidebar folds away whenever you open the POS module, giving the terminal the full screen width.
                </p>
              </div>
              <Switch
                checked={collapseSidebar}
                onCheckedChange={saveCollapseSidebar}
                aria-label="Collapse sidebar when POS opens"
              />
            </div>

            {/* menu icon density — touch vs non-touch (user request) */}
            <div className="space-y-1.5">
              <Label className="text-xs">Menu icons (touch screen)</Label>
              <div className="grid grid-cols-3 gap-1.5">
                {([
                  { v: 'touch' as const, label: 'Touch', hint: 'Icons shown' },
                  { v: 'standard' as const, label: 'Non-touch', hint: 'Icons hidden' },
                  { v: 'auto' as const, label: 'Auto', hint: resolveShowIcons('auto') ? 'Touch detected' : 'Non-touch detected' },
                ]).map((opt) => (
                  <button
                    key={opt.v}
                    type="button"
                    onClick={() => saveIconStyle(opt.v)}
                    aria-pressed={iconStyle === opt.v}
                    className={cn(
                      'rounded-xl border px-2 py-2 text-center transition-colors',
                      iconStyle === opt.v
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40'
                        : 'border-border hover:bg-muted/60',
                    )}
                  >
                    <span className={cn('block text-xs font-semibold', iconStyle === opt.v && 'text-blue-700 dark:text-blue-300')}>{opt.label}</span>
                    <span className="block text-[9px] text-muted-foreground">{opt.hint}</span>
                  </button>
                ))}
              </div>
              <p className="text-[10px] text-muted-foreground">
                Touch screen terminals show category &amp; item icons; non-touch screens hide them for a compact layout. Also switchable from the Menu List ⋯ menu.
              </p>
            </div>
          </CardContent>
        </Card>
      ),
    },
    outlets: {
      label: 'Outlets',
      icon: LayoutGrid,
      desc: 'Restaurant, bar, spa and other points of sale',
      node: (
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
      ),
    },
    menu: {
      label: 'Menu & Categories',
      icon: BookOpen,
      desc: 'Food items and category management per outlet',
      node: (
        <MenuCard
          outlets={outlets}
          menuItems={terminal.data?.menuItems ?? []}
          busy={busy}
        />
      ),
    },
    'menu-manager': {
      label: 'Menu Manager',
      icon: BookOpen,
      desc: 'Full menu console — menus, categories, items, modifiers, pricing, QR menus (relocated from the POS pages)',
      node: (
        // fills the visible screen instead of a fixed 68dvh box (user
        // report: content stopped short with dead space below) — lg keeps
        // the locked-frame full height
        <div className="h-[calc(100dvh-215px)] min-h-[420px] lg:h-full">
          <MenuManagerView />
        </div>
      ),
    },
    tables: {
      label: 'Tables & Floor',
      icon: Armchair,
      desc: 'Floor plan registry with live table status',
      node: (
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
                  <div key={t.id} className="flex items-center gap-2 rounded-xl bg-muted/40 px-3 py-2">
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
                // ① Empty State — no tables for this outlet yet
                <EmptyState
                  size="sm"
                  icon={Armchair}
                  title="No tables for this outlet"
                  description="Add the first table with the form below — statuses sync live with the terminal."
                />
              )}
            </div>

            {/* add table inline form */}
            <div className="rounded-xl border border-dashed border-border p-3">
              <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
                <Plus className="size-3.5" /> Add table
              </p>
              {/* 2 columns on phones keeps the tiny number/capacity inputs usable */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <div className="space-y-1">
                  <Input inputMode="numeric"
                    type="number" min={1}
                    value={newTable.number}
                    onChange={(e) => { setNewTable((f) => ({ ...f, number: e.target.value })); setTableErrors((x) => ({ ...x, number: undefined })) }}
                    placeholder="No."
                    className="h-8 text-xs"
                    aria-label="Table number"
                    aria-invalid={!!tableErrors.number || undefined}
                  />
                  {/* ⑨ Form Validation — inline field error */}
                  {tableErrors.number && <FieldError>{tableErrors.number}</FieldError>}
                </div>
                <div className="space-y-1">
                  <Input inputMode="numeric"
                    type="number" min={1}
                    value={newTable.seats}
                    onChange={(e) => { setNewTable((f) => ({ ...f, seats: e.target.value })); setTableErrors((x) => ({ ...x, seats: undefined })) }}
                    placeholder="Seats"
                    className="h-8 text-xs"
                    aria-label="Seats"
                    aria-invalid={!!tableErrors.seats || undefined}
                  />
                  {tableErrors.seats && <FieldError>{tableErrors.seats}</FieldError>}
                </div>
                <Input
                  value={newTable.zone}
                  onChange={(e) => setNewTable((f) => ({ ...f, zone: e.target.value }))}
                  placeholder="Zone"
                  className="h-8 text-xs"
                  aria-label="Zone"
                />
              </div>
              <Button size="sm" variant="outline" className="mt-2 w-full gap-1.5" onClick={addTable} disabled={busy || !tableOutlet}>
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} Add table
              </Button>
            </div>
          </CardContent>
        </Card>
      ),
    },
    'floor-plan': {
      label: 'Floor Plan',
      icon: Map,
      desc: 'Drag-and-drop floor designer, live floor status and table reports (relocated from the POS pages)',
      node: (
        <div className="h-[calc(100dvh-215px)] min-h-[420px] lg:h-full">
          <FloorPlanView />
        </div>
      ),
    },
    tax: {
      label: 'Tax Setup',
      icon: Percent,
      desc: 'Tax rates applied to new orders',
      node: <TaxSetupCard pid={pid} />,
    },
  }

  const activeSection = sections[section]
  const ActiveIcon = activeSection.icon

  return (
    <>
      <div className="flex min-h-0 flex-col gap-3 lg:h-full">
        {/* TOP — the section tabs in ONE horizontal row (user request:
            "pos setting tab are rearrange in top in one row"): every
            heading chip sits inline, the row scrolls sideways when the
            labels don't fit, and the chevron pills mark the cut edges. */}
        <div className="relative min-w-0 shrink-0">
        <nav
          ref={railRef}
          role="tablist"
          aria-label="POS settings sections"
          className="flex shrink-0 gap-1 overflow-x-auto scroll-smooth pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {SECTION_ORDER.map((id) => {
            const s = sections[id]
            const Icon = s.icon
            const isActive = id === section
            return (
              <button
                key={id}
                type="button"
                role="tab"
                id={`pos-settings-tab-${id}`}
                aria-selected={isActive}
                aria-current={isActive ? 'true' : undefined}
                aria-controls="pos-settings-panel"
                onClick={() => setSection(id)}
                className={cn(
                  'flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-orange-500/40',
                  isActive
                    ? 'bg-orange-50 text-orange-700 ring-1 ring-orange-500/40 dark:bg-orange-950/40 dark:text-orange-300'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <Icon className="size-4 shrink-0" />
                {s.label}
              </button>
            )
          })}
        </nav>
          {/* scroll affordance — chevron pills at the cut edges while the
              tab row can scroll that way (every size — the row is always
              horizontal now) */}
          {railEdge !== 'start' && (
            <button
              type="button"
              aria-label="Scroll sections left"
              onClick={() => railRef.current?.scrollBy({ left: -260, behavior: 'smooth' })}
              className="absolute left-0 top-1/2 z-10 flex size-7 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm transition-colors hover:text-foreground"
            >
              <ChevronLeft className="size-4" />
            </button>
          )}
          {railEdge !== 'end' && (
            <button
              type="button"
              aria-label="Scroll sections right"
              onClick={() => railRef.current?.scrollBy({ left: 260, behavior: 'smooth' })}
              className="absolute right-0 top-1/2 z-10 flex size-7 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm transition-colors hover:text-foreground"
            >
              <ChevronRight className="size-4" />
            </button>
          )}
        </div>

        {/* BELOW — active section detail, scrolls under the pinned header */}
        <div
          role="tabpanel"
          id="pos-settings-panel"
          aria-labelledby={`pos-settings-tab-${section}`}
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card"
        >
          {/* The full-height consoles (Floor Plan / Menu Manager) SKIP this
              outer header — their embedded views carry their own title +
              action buttons, so a second header here only duplicated the
              same words and ate vertical space (user report: “not screen
              wise visual show”). */}
          {!FULL_HEIGHT_SECTIONS.includes(section) && (
            <div className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-orange-100 text-orange-600 dark:bg-orange-950/60 dark:text-orange-400">
                <ActiveIcon className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold leading-tight">{activeSection.label}</h2>
                <p className="truncate text-xs text-muted-foreground">{activeSection.desc}</p>
              </div>
            </div>
          )}
          {/* full-height consoles (Floor Plan / Menu Manager) drop the page
              padding + scroll — the embedded view manages its own overflow */}
          <div
            className={cn(
              'min-h-0 flex-1',
              FULL_HEIGHT_SECTIONS.includes(section) ? 'overflow-hidden p-0' : 'overflow-y-auto p-4',
            )}
          >
            {/* crash containment — one bad section can never white-screen
                the whole POS module again (user report: Menu & Categories
                crashing took the settings page down with it) */}
            <SectionBoundary key={section} label={activeSection.label}>
              {activeSection.node}
            </SectionBoundary>
          </div>
        </div>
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
            <Label className="text-xs">Next number</Label>
            <Input inputMode="numeric"
              type="number" min={1}
              value={counterInput}
              onChange={(e) => setCounterInput(e.target.value)}
              placeholder="e.g. 100"
              className="text-xs"
            />
            <p className="text-[10px] text-muted-foreground">
              The next settled bill will be numbered{' '}
              <span className="font-mono">{nextBillNo(form?.billPrefix ?? settings?.billPrefix ?? 'INV', Number(counterInput) || 0)}</span>
            </p>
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
    </>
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
              <div key={o.id} className={cn('flex items-center gap-2 rounded-xl bg-muted/40 px-3 py-2', o.active === false && 'opacity-60')}>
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
            <div className="flex flex-col items-center gap-2 py-10 text-muted-foreground">
              <Store className="size-7 opacity-40" />
              <p className="text-xs">No outlets — create the first revenue center</p>
            </div>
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
          <div className="max-h-72 overflow-y-auto rounded-xl bg-muted/30 pr-1">
            {configs.map((c, i) => (
              <React.Fragment key={c.id}>
                {i > 0 && <Separator className="ml-14" />}
                <div className="flex items-center gap-3 px-3 py-2.5">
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
              </React.Fragment>
            ))}
            {configs.length === 0 && (
              <div className="flex flex-col items-center gap-2 py-12 text-muted-foreground">
                <Percent className="size-7 opacity-40" />
                <p className="text-xs">No taxes configured — orders will be created with each item&apos;s saved VAT rate</p>
              </div>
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
              <Input inputMode="numeric" type="number" value={rate} onChange={(e) => setRate(e.target.value)} className="h-9 text-xs" />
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
          <div className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2">
            <span className="text-xs font-medium">Active</span>
            <Switch checked={isActive} onCheckedChange={setIsActive} aria-label="Active" />
          </div>
          <div className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2">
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

// ─── Menu & Categories card ─────────────────────────────────────────

/** Brief recipe shape consumed by the menu manager's recipe picker
 *  (subset of GET /api/inventory/recipes rows). */
interface RecipeBrief {
  id: string
  name: string
  servings: number
  isActive: boolean
  outletId: string | null
  costPerServing: number
}

function MenuCard({
  outlets,
  menuItems,
  busy,
}: {
  outlets: PosOutlet[]
  menuItems: PosMenuItem[]
  busy: boolean
}) {
  const queryClient = useQueryClient()
  const pid = usePropertyStore((s) => s.activeProperty?.id)
  const [outletId, setOutletId] = React.useState('')
  const [tab, setTab] = React.useState<'items' | 'categories'>('items')
  const [saving, setSaving] = React.useState(false)
  const [editItem, setEditItem] = React.useState<PosMenuItem | null>(null)
  const [deleteItem, setDeleteItem] = React.useState<PosMenuItem | null>(null)
  const [deleteCat, setDeleteCat] = React.useState<string | null>(null)
  const [newItem, setNewItem] = React.useState({ name: '', category: '', price: '' })

  React.useEffect(() => {
    if (!outletId && outlets.length > 0) setOutletId(outlets[0].id)
  }, [outlets, outletId])

  const items = React.useMemo(
    () => menuItems.filter((m) => m.outletId === outletId),
    [menuItems, outletId],
  )
  const categories = React.useMemo(() => {
    // NOTE: do NOT name this `new Map(...)` — the lucide-react `Map` icon
    // import above shadows the global constructor inside this file.
    const byCategory = new globalThis.Map<string, number>()
    for (const m of items) {
      const cat = (m.category ?? 'General').trim() || 'General'
      byCategory.set(cat, (byCategory.get(cat) ?? 0) + 1)
    }
    return Array.from(byCategory.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [items])

  // Recipes for the picker (shared with the Inventory module's recipe list)
  const recipesQuery = useQuery({
    queryKey: ['inventory-recipes', pid],
    queryFn: () => apiFetch<{ recipes: RecipeBrief[] }>('/api/inventory/recipes'),
    staleTime: 30000,
    enabled: !!pid,
  })
  const recipes = recipesQuery.data?.recipes ?? []
  // Pickable for the selected outlet: active + outlet-scoped or global. The
  // edited item's current link stays listed even if inactive/out-of-scope.
  const pickableRecipes = recipes.filter(
    (r) =>
      (r.isActive && (!r.outletId || r.outletId === outletId)) ||
      (editItem?.recipeId != null && r.id === editItem.recipeId),
  )

  function onChanged() {
    void queryClient.invalidateQueries({ queryKey: ['pos'] })
  }

  function onRecipesChanged() {
    void queryClient.invalidateQueries({ queryKey: ['inventory-recipes', pid] })
  }

  async function api(url: string, init: RequestInit): Promise<Record<string, unknown>> {
    // apiFetch attaches the Bearer token + property headers — a raw fetch
    // here returned 401 “Authentication required” for non-admin sessions
    const res = await apiFetch<Record<string, unknown>>(url, init)
    return res
  }

  async function addItem() {
    // tolerant price — "1,200" / "450." / "Rs 800" all parse
    const priceValue = Number(newItem.price.replace(/[,_\sRs]/gi, ''))
    if (!newItem.name.trim() || !Number.isFinite(priceValue) || priceValue < 0) {
      toast.error('Enter an item name and a valid price (e.g. 450 or 1,200)')
      return
    }
    if (!outletId) {
      toast.error('Select an outlet first')
      return
    }
    setSaving(true)
    try {
      await api('/api/pos/menu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outletId,
          name: newItem.name.trim(),
          category: newItem.category.trim() || 'General',
          price: priceValue,
        }),
      })
      toast.success(`${newItem.name.trim()} added`)
      setNewItem({ name: '', category: '', price: '' })
      onChanged()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not add item')
    } finally {
      setSaving(false)
    }
  }

  async function patchItem(item: PosMenuItem, body: Record<string, unknown>) {
    try {
      await api(`/api/pos/menu?id=${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      onChanged()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not update item')
    }
  }

  async function removeItem(item: PosMenuItem) {
    try {
      const res = await api(`/api/pos/menu?id=${item.id}`, { method: 'DELETE' })
      if (res.softDeleted) {
        toast.info(`${item.name} has order history — marked unavailable instead. Re-enable anytime with the toggle.`)
      } else {
        toast.success(`${item.name} deleted`)
      }
      setDeleteItem(null)
      onChanged()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not delete item')
    }
  }

  async function renameCategory(from: string) {
    const to = window.prompt(`Rename category "${from}" to:`, from)
    if (!to || to.trim() === '' || to === from) return
    const targets = items.filter((m) => m.category === from)
    setSaving(true)
    try {
      for (const m of targets) {
        await api(`/api/pos/menu?id=${m.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ category: to.trim() }),
        })
      }
      toast.success(`Category "${from}" renamed to "${to.trim()}" (${targets.length} items)`)
      onChanged()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not rename category')
    } finally {
      setSaving(false)
    }
  }

  async function removeCategory(cat: string) {
    const targets = items.filter((m) => m.category === cat)
    setSaving(true)
    try {
      for (const m of targets) {
        await api(`/api/pos/menu?id=${m.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ category: 'General' }),
        })
      }
      toast.success(`Category "${cat}" deleted — ${targets.length} item(s) moved to "General"`)
      setDeleteCat(null)
      onChanged()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not delete category')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="flex flex-col">
      {/* compact toolbar — NO duplicate heading (the section pane above
          already carries "Menu & Categories" + its description; the old
          inner CardHeader repeated both and pushed the list halfway
          down the pane). Outlet pick + the Food Items / Categories
          switch share one row so the list starts near the top. */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <Tabs value={tab} onValueChange={(v) => setTab(v as 'items' | 'categories')}>
          <TabsList className="h-8">
            <TabsTrigger value="items" className="px-3 text-xs">Food Items</TabsTrigger>
            <TabsTrigger value="categories" className="px-3 text-xs">Categories</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="ml-auto w-full sm:w-56">
          <Select value={outletId} onValueChange={setOutletId}>
            <SelectTrigger className="h-8 text-xs" aria-label="Outlet"><SelectValue placeholder="Outlet" /></SelectTrigger>
            <SelectContent>
              {outlets.map((o) => (
                <SelectItem key={o.id} value={o.id} disabled={o.active === false}>
                  {o.name}{o.active === false ? ' (inactive)' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <CardContent className="flex min-h-0 flex-1 flex-col gap-3 pt-3">
        <p className="text-[11px] text-muted-foreground">
          Items with order history are hidden (marked unavailable) instead of hard-deleted — flip the
          toggle to bring them back anytime. Categories are per-outlet; the full console (menus,
          modifiers, QR) lives in Menu Manager.
        </p>

        {tab === 'items' ? (
          <>
            <div className="max-h-[52dvh] space-y-2 overflow-y-auto overflow-x-hidden pr-1">
              {items.map((m) => (
                <div key={m.id} className={cn('flex items-center gap-2 rounded-xl bg-muted/40 px-3 py-2', !m.available && 'opacity-60')}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold">
                      {m.name}
                      {!m.available && <Badge variant="secondary" className="ml-1.5 text-[9px]">hidden</Badge>}
                    </p>
                    <p className="truncate text-[10px] text-muted-foreground">
                      {(m.category ?? 'General').trim() || 'General'} · Rs {(m.price ?? 0).toLocaleString('en-IN')} · VAT {Math.round(((m.taxRate ?? 0.13) * 100))}%
                    </p>
                    {m.recipeName ? (
                      <p className="mt-0.5 flex items-center gap-1 truncate text-[10px] text-muted-foreground">
                        <ChefHat className="size-3 shrink-0 text-cyan-600" aria-hidden />
                        <span className="truncate">
                          Recipe: {m.recipeName} · Cost Rs {(m.recipeCostPerServing ?? 0).toLocaleString('en-IN')} ·
                          Margin {m.price > 0 ? Math.round((1 - (m.recipeCostPerServing ?? 0) / m.price) * 100) : 0}%
                        </span>
                      </p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Switch
                      checked={m.available}
                      onCheckedChange={(v) => patchItem(m, { available: v })}
                      aria-label={`Show ${m.name}`}
                      disabled={busy || saving}
                    />
                    <button
                      onClick={() => setEditItem(m)}
                      className="rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:text-foreground"
                      aria-label={`Edit ${m.name}`}
                    >
                      <Pencil className="size-3" />
                    </button>
                    <button
                      onClick={() => setDeleteItem(m)}
                      className="rounded-md border border-border p-1.5 text-rose-500 transition-colors hover:bg-rose-50 dark:hover:bg-rose-950"
                      aria-label={`Delete ${m.name}`}
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                </div>
              ))}
              {items.length === 0 && (
                <EmptyState
                  size="sm"
                  icon={BookOpen}
                  title="No menu items"
                  description="Add the first item with the form below — it appears in the terminal immediately."
                />
              )}
            </div>

            {/* add item inline form */}
            <div className="rounded-xl border border-dashed border-border p-3">
              <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
                <Plus className="size-3.5" /> Add food item
              </p>
              <div className="grid grid-cols-[1fr_1fr_90px_auto] gap-2">
                <Input
                  value={newItem.name}
                  onChange={(e) => setNewItem((f) => ({ ...f, name: e.target.value }))}
                  placeholder="Item name"
                  className="h-8 text-xs"
                  aria-label="Item name"
                />
                <Input
                  value={newItem.category}
                  onChange={(e) => setNewItem((f) => ({ ...f, category: e.target.value }))}
                  placeholder="Category"
                  className="h-8 text-xs"
                  aria-label="Category"
                />
                <Input inputMode="decimal"
                  type="number" min={0}
                  value={newItem.price}
                  onChange={(e) => setNewItem((f) => ({ ...f, price: e.target.value }))}
                  placeholder="Price"
                  className="h-8 text-xs"
                  aria-label="Price"
                />
                <Button size="sm" className="h-8 gap-1 text-xs" onClick={addItem} disabled={saving || busy || !outletId}>
                  {saving ? <Loader2 className="size-3 animate-spin" /> : <Plus className="size-3" />} Add
                </Button>
              </div>
            </div>
          </>
        ) : (
          <div className="max-h-[52dvh] space-y-2 overflow-y-auto overflow-x-hidden pr-1">
            {categories.map(([cat, count]) => (
              <div key={cat} className="flex items-center gap-2 rounded-xl bg-muted/40 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold">{cat}</p>
                  <p className="text-[10px] text-muted-foreground">{count} item{count === 1 ? '' : 's'}</p>
                </div>
                <button
                  onClick={() => renameCategory(cat)}
                  className="rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:text-foreground"
                  aria-label={`Rename ${cat}`}
                  disabled={saving}
                >
                  <Pencil className="size-3" />
                </button>
                <button
                  onClick={() => setDeleteCat(cat)}
                  className="rounded-md border border-border p-1.5 text-rose-500 transition-colors hover:bg-rose-50 dark:hover:bg-rose-950"
                  aria-label={`Delete ${cat}`}
                  disabled={saving}
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
            ))}
            {categories.length === 0 && (
              <EmptyState
                size="sm"
                icon={BookOpen}
                title="No categories"
                description="Categories appear here once the outlet has menu items."
              />
            )}
          </div>
        )}
      </CardContent>

      {/* edit item dialog */}
      <Dialog open={!!editItem} onOpenChange={(v) => !v && setEditItem(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Edit item</DialogTitle>
            <DialogDescription>Update the name, category or price.</DialogDescription>
          </DialogHeader>
          {editItem && (
            <EditMenuItemForm
              item={editItem}
              recipes={pickableRecipes}
              onDone={() => setEditItem(null)}
              onSaved={() => { setEditItem(null); onChanged() }}
              onRecipesChanged={onRecipesChanged}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* delete item confirm */}
      <Dialog open={!!deleteItem} onOpenChange={(v) => !v && setDeleteItem(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete {deleteItem?.name}?</DialogTitle>
            <DialogDescription>
              If the item has order history it will be hidden (unavailable) instead — re-enable it
              anytime with the toggle. Otherwise it is permanently removed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteItem(null)} disabled={busy}>Cancel</Button>
            <Button
              className="gap-1.5 bg-rose-600 text-white hover:bg-rose-700"
              disabled={busy}
              onClick={() => { if (deleteItem) void removeItem(deleteItem) }}
            >
              <Trash2 className="size-4" /> Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* delete category confirm */}
      <Dialog open={!!deleteCat} onOpenChange={(v) => !v && setDeleteCat(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete category &quot;{deleteCat}&quot;?</DialogTitle>
            <DialogDescription>
              The category is removed and its items move to &quot;General&quot; — no items are deleted.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteCat(null)} disabled={busy}>Cancel</Button>
            <Button
              className="gap-1.5 bg-rose-600 text-white hover:bg-rose-700"
              disabled={busy}
              onClick={() => { if (deleteCat) void removeCategory(deleteCat) }}
            >
              <Trash2 className="size-4" /> Delete category
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

function EditMenuItemForm({
  item,
  recipes,
  onDone,
  onSaved,
  onRecipesChanged,
}: {
  item: PosMenuItem
  recipes: RecipeBrief[]
  onDone: () => void
  onSaved: () => void
  onRecipesChanged: () => void
}) {
  const [name, setName] = React.useState(item.name)
  const [category, setCategory] = React.useState(item.category)
  const [price, setPrice] = React.useState(String(item.price))
  const [recipePick, setRecipePick] = React.useState(item.recipeId ?? 'none')
  const [saving, setSaving] = React.useState(false)

  async function save() {
    setSaving(true)
    try {
      await apiFetch(`/api/pos/menu?id=${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          category: category.trim() || 'General',
          price: Number(price.replace(/[,_\sRs]/gi, '')),
          recipeId: recipePick === 'none' ? '' : recipePick,
        }),
      })
      toast.success(`${name.trim()} updated`)
      onSaved()
      onRecipesChanged()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not update item')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label className="text-xs">Name</Label>
        <Input value={name} onChange={(e) => setName(e.target.value)} className="h-9 text-xs" />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1.5">
          <Label className="text-xs">Category</Label>
          <Input value={category} onChange={(e) => setCategory(e.target.value)} className="h-9 text-xs" />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Price (Rs)</Label>
          <Input inputMode="numeric" type="number" min={0} value={price} onChange={(e) => setPrice(e.target.value)} className="h-9 text-xs" />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Recipe (inventory)</Label>
        <Select value={recipePick} onValueChange={setRecipePick} disabled={saving}>
          <SelectTrigger className="h-9 text-xs"><SelectValue placeholder="Select a recipe" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No recipe (no stock deduction)</SelectItem>
            {recipes.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.name} · Rs {r.costPerServing.toLocaleString('en-IN')}/serving
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[10px] text-muted-foreground">
          Linked recipes deduct ingredients from Inventory stock automatically when the ticket settles (per serving).
        </p>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone} disabled={saving}>Cancel</Button>
        <Button className="bg-orange-500 text-white hover:bg-orange-600" onClick={save} disabled={saving || !name.trim() || !price}>
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
        </Button>
      </DialogFooter>
    </div>
  )
}
