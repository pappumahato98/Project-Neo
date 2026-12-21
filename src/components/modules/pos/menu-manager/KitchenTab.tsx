'use client'

/**
 * KitchenTab — item editor "Kitchen & Availability" tab.
 *
 * Station routing, prep time, availability/86/stock switches, weekly
 * schedule windows editor (days multi-toggle + from/to), seasonal window,
 * allergen chips (preset + free text), dietary chips, nutrition inputs,
 * spice level and the combo component builder.
 */

import * as React from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Boxes, Clock, Flame, Loader2, Plus, Save, Trash2, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { MenuItemDTO, ScheduleWindow } from '@/lib/pos-admin-types'
import {
  ALLERGEN_OPTIONS, DIETARY_OPTIONS, STATION_LABEL,
} from '@/lib/pos-admin-types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  DAY_LABELS, emptyWindow, mmFetch, prettyLabel, SPICE_LABELS, STATION_LIST,
  toastApiError, useMenuInvalidation,
} from './menu-manager-lib'

function Chip({
  label,
  on,
  onToggle,
  tone = 'emerald',
}: {
  label: string
  on: boolean
  onToggle: () => void
  tone?: 'emerald' | 'rose'
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onToggle}
      className={cn(
        'rounded-full border px-2.5 py-1 text-[11px] transition-colors',
        on
          ? tone === 'emerald'
            ? 'border-emerald-400 bg-emerald-50 font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
            : 'border-rose-400 bg-rose-50 font-medium text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
          : 'border-border text-muted-foreground hover:bg-muted/50',
      )}
    >
      {label}
    </button>
  )
}

// ─── Weekly schedule editor ────────────────────────────────────

function ScheduleEditor({
  windows,
  onChange,
}: {
  windows: ScheduleWindow[]
  onChange: (next: ScheduleWindow[]) => void
}) {
  function update(index: number, patch: Partial<ScheduleWindow>) {
    onChange(windows.map((w, i) => (i === index ? { ...w, ...patch } : w)))
  }

  return (
    <div className="space-y-2">
      {windows.map((w, wi) => (
        <div key={wi} className="rounded-xl border border-border p-2.5">
          <div className="flex flex-wrap gap-1">
            {[1, 2, 3, 4, 5, 6, 7].map((d) => {
              const on = w.days.includes(d)
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  aria-label={`${DAY_LABELS[d]} ${on ? 'selected' : 'not selected'}`}
                  onClick={() =>
                    update(wi, { days: on ? w.days.filter((x) => x !== d) : [...w.days, d].sort((a, b) => a - b) })
                  }
                  className={cn(
                    'h-7 w-9 rounded-md border text-[10.5px] font-semibold transition-colors',
                    on
                      ? 'border-amber-400 bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200'
                      : 'border-border text-muted-foreground hover:bg-muted/50',
                  )}
                >
                  {DAY_LABELS[d]}
                </button>
              )
            })}
            <div className="ml-auto flex items-center gap-1">
              <Input
                type="time"
                value={w.from}
                onChange={(e) => update(wi, { from: e.target.value })}
                aria-label={`Window ${wi + 1} start time`}
                className="h-7 w-[104px] px-1.5 text-[11px] tabular-nums"
              />
              <span className="text-[10px] text-muted-foreground">to</span>
              <Input
                type="time"
                value={w.to}
                onChange={(e) => update(wi, { to: e.target.value })}
                aria-label={`Window ${wi + 1} end time`}
                className="h-7 w-[104px] px-1.5 text-[11px] tabular-nums"
              />
              <Button
                variant="ghost"
                size="icon"
                className="size-7 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                aria-label={`Remove window ${wi + 1}`}
                onClick={() => onChange(windows.filter((_, i) => i !== wi))}
              >
                <Trash2 className="size-3" />
              </Button>
            </div>
          </div>
        </div>
      ))}
      {windows.length === 0 ? (
        <p className="text-[10.5px] text-muted-foreground">
          Always available while the item is on — add a window to limit it to certain days and hours.
        </p>
      ) : null}
      <Button
        variant="outline"
        size="sm"
        className="h-7 gap-1 text-[11px]"
        onClick={() => onChange([...windows, emptyWindow()])}
      >
        <Plus className="size-3" /> Add window
      </Button>
    </div>
  )
}

// ─── Combo builder ─────────────────────────────────────────────

interface ComboRow {
  menuItemId: string
  qty: number
}

function ComboBuilder({
  rows,
  outletItems,
  onChange,
}: {
  rows: ComboRow[]
  outletItems: MenuItemDTO[]
  onChange: (next: ComboRow[]) => void
}) {
  const [pick, setPick] = React.useState('')

  return (
    <div className="space-y-1.5">
      {rows.map((row, i) => {
        const item = outletItems.find((it) => it.id === row.menuItemId)
        return (
          <div key={`${row.menuItemId}-${i}`} className="flex items-center gap-1.5 rounded-lg bg-muted/40 px-2 py-1.5">
            <span className="min-w-0 flex-1 truncate text-[12px] font-medium">{item?.name ?? row.menuItemId}</span>
            <div className="flex shrink-0 items-center gap-0.5">
              <Button
                variant="outline"
                size="icon"
                className="size-6"
                aria-label={`Decrease quantity of ${item?.name ?? 'component'}`}
                onClick={() =>
                  onChange(
                    rows.map((r, ri) => (ri === i ? { ...r, qty: Math.max(1, r.qty - 1) } : r)),
                  )
                }
              >
                −
              </Button>
              <span className="w-6 text-center text-xs font-bold tabular-nums">{row.qty}</span>
              <Button
                variant="outline"
                size="icon"
                className="size-6"
                aria-label={`Increase quantity of ${item?.name ?? 'component'}`}
                onClick={() =>
                  onChange(rows.map((r, ri) => (ri === i ? { ...r, qty: r.qty + 1 } : r)))
                }
              >
                +
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-6 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                aria-label={`Remove ${item?.name ?? 'component'} from combo`}
                onClick={() => onChange(rows.filter((_, ri) => ri !== i))}
              >
                <X className="size-3" />
              </Button>
            </div>
          </div>
        )
      })}
      <div className="flex items-center gap-1.5 rounded-lg border border-dashed border-border px-2 py-1.5">
        <Select value={pick} onValueChange={(v) => {
          if (v && !rows.some((r) => r.menuItemId === v)) {
            onChange([...rows, { menuItemId: v, qty: 1 }])
          }
          setPick('')
        }}>
          <SelectTrigger className="h-7 flex-1 border-0 bg-transparent text-[11px] shadow-none focus:ring-0">
            <SelectValue placeholder="Add a component item…" />
          </SelectTrigger>
          <SelectContent className="max-h-64">
            {outletItems
              .filter((it) => !rows.some((r) => r.menuItemId === it.id))
              .map((it) => (
                <SelectItem key={it.id} value={it.id}>{it.name}</SelectItem>
              ))}
          </SelectContent>
        </Select>
      </div>
      {rows.length === 0 ? (
        <p className="text-[10.5px] text-muted-foreground">
          Pick the items this combo bundles. Quantities deplete component stock when tracked.
        </p>
      ) : null}
    </div>
  )
}

// ─── Tab ───────────────────────────────────────────────────────

export function KitchenTab({
  item,
  outletItems,
  pid,
}: {
  item: MenuItemDTO
  outletItems: MenuItemDTO[]
  pid: string | undefined
}) {
  const invalidate = useMenuInvalidation(pid)

  const [form, setForm] = React.useState(() => ({
    station: item.station ?? 'none',
    prepMinutes: item.prepMinutes != null ? String(item.prepMinutes) : '',
    available: item.available,
    isSoldOut: item.isSoldOut,
    stockTracked: item.stockTracked,
    schedule: (item.schedule ?? []) as ScheduleWindow[],
    seasonalFrom: item.seasonalFrom ?? '',
    seasonalTo: item.seasonalTo ?? '',
    allergens: [...item.allergens],
    customAllergen: '',
    dietary: [...item.dietary],
    nutrition: {
      calories: item.nutrition?.calories != null ? String(item.nutrition.calories) : '',
      protein: item.nutrition?.protein != null ? String(item.nutrition.protein) : '',
      carbs: item.nutrition?.carbs != null ? String(item.nutrition.carbs) : '',
      fat: item.nutrition?.fat != null ? String(item.nutrition.fat) : '',
    },
    spiceLevel: item.spiceLevel,
    isCombo: item.isCombo,
    comboRows: (item.comboItems ?? []).map((c) => ({ menuItemId: c.menuItemId, qty: c.qty })) as ComboRow[],
  }))

  React.useEffect(() => {
    setForm({
      station: item.station ?? 'none',
      prepMinutes: item.prepMinutes != null ? String(item.prepMinutes) : '',
      available: item.available,
      isSoldOut: item.isSoldOut,
      stockTracked: item.stockTracked,
      schedule: (item.schedule ?? []) as ScheduleWindow[],
      seasonalFrom: item.seasonalFrom ?? '',
      seasonalTo: item.seasonalTo ?? '',
      allergens: [...item.allergens],
      customAllergen: '',
      dietary: [...item.dietary],
      nutrition: {
        calories: item.nutrition?.calories != null ? String(item.nutrition.calories) : '',
        protein: item.nutrition?.protein != null ? String(item.nutrition.protein) : '',
        carbs: item.nutrition?.carbs != null ? String(item.nutrition.carbs) : '',
        fat: item.nutrition?.fat != null ? String(item.nutrition.fat) : '',
      },
      spiceLevel: item.spiceLevel,
      isCombo: item.isCombo,
      comboRows: (item.comboItems ?? []).map((c) => ({ menuItemId: c.menuItemId, qty: c.qty })),
    })
  }, [item])

  const save = useMutation({
    mutationFn: async () => {
      const nutrition: Record<string, number> = {}
      for (const [key, raw] of Object.entries(form.nutrition)) {
        if (raw.trim() !== '') {
          const n = Number(raw)
          if (!Number.isFinite(n) || n < 0) throw new Error(`Nutrition ${key} must be a non-negative number`)
          nutrition[key] = n
        }
      }
      const body: Record<string, unknown> = {
        station: form.station === 'none' ? '' : form.station,
        prepMinutes: form.prepMinutes.trim(),
        available: form.available,
        isSoldOut: form.isSoldOut,
        stockTracked: form.stockTracked,
        schedule: form.schedule,
        seasonalFrom: form.seasonalFrom.trim(),
        seasonalTo: form.seasonalTo.trim(),
        allergens: form.allergens,
        dietary: form.dietary,
        nutrition,
        spiceLevel: form.spiceLevel,
        isCombo: form.isCombo,
      }
      if (form.isCombo) {
        body.comboItems = form.comboRows.map((r) => ({ menuItemId: r.menuItemId, qty: r.qty }))
      }
      return mmFetch(`/api/pos/menu?id=${item.id}`, 'PATCH', body)
    },
    onSuccess: () => {
      toast.success('Kitchen & availability saved')
      invalidate()
    },
    onError: (e) => toastApiError(e, 'Could not save kitchen settings'),
  })

  function toggleIn(list: string[], value: string): string[] {
    return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-[11px] text-muted-foreground">Routing, availability windows and guest-facing details.</p>
        <Button size="sm" className="h-8 gap-1.5 text-xs" onClick={() => save.mutate()} disabled={save.isPending}>
          {save.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} Save
        </Button>
      </div>

      {/* routing */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1.5">
          <Label className="text-xs">Kitchen station</Label>
          <Select value={form.station} onValueChange={(v) => setForm((f) => ({ ...f, station: v }))}>
            <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Not routed</SelectItem>
              {STATION_LIST.map((s) => (
                <SelectItem key={s} value={s}>{STATION_LABEL[s]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mm-k-prep" className="text-xs">Prep minutes (KDS)</Label>
          <Input inputMode="numeric"
            id="mm-k-prep"
            type="number"
            min={0}
            value={form.prepMinutes}
            onChange={(e) => setForm((f) => ({ ...f, prepMinutes: e.target.value }))}
            placeholder="12"
            className="h-9 text-xs"
          />
        </div>
      </div>

      {/* availability switches */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="flex items-center justify-between rounded-xl border border-border px-3 py-2">
          <div className="min-w-0 pr-2">
            <p className="text-xs font-medium">On terminal</p>
            <p className="truncate text-[10px] text-muted-foreground">Hidden items cannot be ordered</p>
          </div>
          <Switch checked={form.available} onCheckedChange={(v) => setForm((f) => ({ ...f, available: v }))} aria-label="Available on terminal" />
        </div>
        <div className="flex items-center justify-between rounded-xl border border-border px-3 py-2">
          <div className="min-w-0 pr-2">
            <p className="text-xs font-medium">86&apos;d today</p>
            <p className="truncate text-[10px] text-muted-foreground">Temporarily sold out</p>
          </div>
          <Switch checked={form.isSoldOut} onCheckedChange={(v) => setForm((f) => ({ ...f, isSoldOut: v }))} aria-label="Sold out today" />
        </div>
        <div className="flex items-center justify-between rounded-xl border border-border px-3 py-2">
          <div className="min-w-0 pr-2">
            <p className="flex items-center gap-1 text-xs font-medium">
              <Boxes className="size-3" /> Stock-tracked
            </p>
            <p className="truncate text-[10px] text-muted-foreground">
              {item.recipeName ? `${item.recipeName} · ${item.recipeServings ?? '?'} servings/batch` : 'Link a recipe first'}
            </p>
          </div>
          <Switch
            checked={form.stockTracked}
            onCheckedChange={(v) => setForm((f) => ({ ...f, stockTracked: v }))}
            aria-label="Stock tracked"
          />
        </div>
      </div>
      {form.stockTracked ? (
        <p className="rounded-lg bg-muted/50 px-2.5 py-1.5 text-[10.5px] text-muted-foreground">
          Auto-sold-out when the linked recipe&apos;s ingredients run dry. Live serving counts live in
          Inventory — this view shows the recipe and cost link.
        </p>
      ) : null}

      <Separator />

      {/* schedule */}
      <div className="space-y-1.5">
        <Label className="flex items-center gap-1 text-xs">
          <Clock className="size-3.5" /> Weekly schedule
        </Label>
        <ScheduleEditor windows={form.schedule} onChange={(schedule) => setForm((f) => ({ ...f, schedule }))} />
      </div>

      {/* seasonal */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="mm-k-seas-from" className="text-xs">Seasonal from (MM-DD)</Label>
          <Input
            id="mm-k-seas-from"
            value={form.seasonalFrom}
            onChange={(e) => setForm((f) => ({ ...f, seasonalFrom: e.target.value }))}
            placeholder="03-01"
            className="h-9 text-xs"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mm-k-seas-to" className="text-xs">Seasonal to (MM-DD)</Label>
          <Input
            id="mm-k-seas-to"
            value={form.seasonalTo}
            onChange={(e) => setForm((f) => ({ ...f, seasonalTo: e.target.value }))}
            placeholder="05-31"
            className="h-9 text-xs"
          />
        </div>
      </div>

      <Separator />

      {/* allergens + dietary */}
      <div className="space-y-2">
        <Label className="text-xs">Allergens</Label>
        <div className="flex flex-wrap gap-1">
          {ALLERGEN_OPTIONS.map((a) => (
            <Chip
              key={a}
              label={prettyLabel(a)}
              tone="rose"
              on={form.allergens.includes(a)}
              onToggle={() => setForm((f) => ({ ...f, allergens: toggleIn(f.allergens, a) }))}
            />
          ))}
          {form.allergens
            .filter((a) => !(ALLERGEN_OPTIONS as readonly string[]).includes(a))
            .map((a) => (
              <Chip
                key={a}
                label={prettyLabel(a)}
                tone="rose"
                on
                onToggle={() => setForm((f) => ({ ...f, allergens: f.allergens.filter((x) => x !== a) }))}
              />
            ))}
        </div>
        <div className="flex gap-1.5">
          <Input
            value={form.customAllergen}
            onChange={(e) => setForm((f) => ({ ...f, customAllergen: e.target.value }))}
            placeholder="Custom allergen + Add"
            aria-label="Custom allergen"
            className="h-8 text-xs"
          />
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1 text-xs"
            onClick={() => {
              const v = form.customAllergen.trim()
              if (!v) return
              if (!form.allergens.includes(v)) {
                setForm((f) => ({ ...f, allergens: [...f.allergens, v], customAllergen: '' }))
              } else {
                setForm((f) => ({ ...f, customAllergen: '' }))
              }
            }}
          >
            <Plus className="size-3" /> Add
          </Button>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs">Dietary</Label>
        <div className="flex flex-wrap gap-1">
          {DIETARY_OPTIONS.map((d) => (
            <Chip
              key={d}
              label={prettyLabel(d)}
              on={form.dietary.includes(d)}
              onToggle={() => setForm((f) => ({ ...f, dietary: toggleIn(f.dietary, d) }))}
            />
          ))}
        </div>
      </div>

      {/* nutrition + spice */}
      <div className="grid grid-cols-[repeat(4,minmax(0,1fr))_auto] items-end gap-2">
        {(['calories', 'protein', 'carbs', 'fat'] as const).map((key) => (
          <div key={key} className="space-y-1.5">
            <Label htmlFor={`mm-k-${key}`} className="capitalize text-xs">{key === 'calories' ? 'kcal' : key}</Label>
            <Input
              id={`mm-k-${key}`}
              inputMode="decimal"
              value={form.nutrition[key]}
              onChange={(e) => setForm((f) => ({ ...f, nutrition: { ...f.nutrition, [key]: e.target.value } }))}
              className="h-9 text-xs"
            />
          </div>
        ))}
        <div className="space-y-1.5">
          <Label className="text-xs">Spice</Label>
          <div className="flex h-9 items-center gap-0.5">
            {[0, 1, 2, 3].map((lvl) => (
              <button
                key={lvl}
                type="button"
                aria-pressed={form.spiceLevel === lvl}
                aria-label={`Spice: ${SPICE_LABELS[lvl]}`}
                title={SPICE_LABELS[lvl]}
                onClick={() => setForm((f) => ({ ...f, spiceLevel: lvl }))}
                className={cn(
                  'flex h-9 w-8 items-center justify-center rounded-md border transition-colors',
                  form.spiceLevel === lvl
                    ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/40'
                    : 'border-border hover:bg-muted/50',
                )}
              >
                {lvl === 0 ? <span className="text-[10px] text-muted-foreground">0</span> : <Flame className="size-3 text-rose-500" />}
              </button>
            ))}
          </div>
        </div>
      </div>

      <Separator />

      {/* combo */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="mm-k-combo" className="text-xs">Combo / set menu</Label>
          <div className="flex items-center gap-1.5">
            {form.isCombo ? <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 dark:bg-amber-950 dark:text-amber-300">Combo</Badge> : null}
            <Switch
              id="mm-k-combo"
              checked={form.isCombo}
              onCheckedChange={(v) => setForm((f) => ({ ...f, isCombo: v }))}
              aria-label="Treat as combo"
            />
          </div>
        </div>
        {form.isCombo ? (
          <ComboBuilder
            rows={form.comboRows}
            outletItems={outletItems}
            onChange={(comboRows) => setForm((f) => ({ ...f, comboRows }))}
          />
        ) : (
          <p className="text-[10.5px] text-muted-foreground">
            Flip on to bundle other items (e.g. a Family Feast) — components show on the guest menu breakdown.
          </p>
        )}
      </div>
    </div>
  )
}
