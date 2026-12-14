'use client'

/**
 * ModifierDialog — the options picker that opens when a POS terminal menu
 * item carries modifier groups (size / spice level / add-ons / "no onion"
 * style choices). Instead of adding the item directly to the cart, the
 * cashier configures the line here first:
 *
 *   · one group per modifierGroup — single-select (radio) when
 *     maxSelection === 1, multi-select (checkbox) above that,
 *     isRequired / minSelection / maxSelection gating the Add button
 *   · a quantity stepper (default 1) and a per-line notes input
 *   · live total = (effective base price + Σ selected deltas) × qty
 *
 * The dialog is purely presentational — it hands the selection back via
 * onConfirm and the TERMINAL builds the cart line (identity = menuItemId +
 * the chosen modifiers, so the same item with different modifier sets
 * coexists as separate lines; see cartLineKey in pos-data.ts).
 *
 * Deltas are display-only here: the caller folds them into the line's
 * final per-unit price (server-authoritative pricing re-checks on punch).
 */

import * as React from 'react'
import { Check, Minus, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { PosMenuItem } from './pos-data'

export interface ModifierSelection {
  quantity: number
  notes: string
  /** flat list of chosen options across every group (group order kept) */
  modifiers: { name: string; priceDelta: number }[]
}

export interface ModifierDialogProps {
  open: boolean
  onOpenChange: (v: boolean) => void
  item: PosMenuItem | null
  /** effective base price for the current outlet + service type (price
   *  overrides already resolved — the dialog only adds deltas on top) */
  basePrice: number
  /** Rs formatter (POS fmt) */
  format?: (n: number) => string
  onConfirm: (item: PosMenuItem, selection: ModifierSelection) => void
}

/** Required-pick / range hint for a group header. */
function groupHint(min: number, max: number): string {
  if (min >= max) return min === 1 ? 'Pick 1' : `Pick ${min}`
  if (min <= 0) return `Pick up to ${max}`
  return `Pick ${min}–${max}`
}

export function ModifierDialog({
  open,
  onOpenChange,
  item,
  basePrice,
  format,
  onConfirm,
}: ModifierDialogProps) {
  const fmt = format ?? ((n: number) => n.toFixed(2))
  // active groups with at least one option (the API pre-filters active
  // groups/options, but guard anyway — an empty group never renders)
  const groups = React.useMemo(
    () => (item?.modifierGroups ?? []).filter((g) => g.options.length > 0),
    [item],
  )

  const [selected, setSelected] = React.useState<Record<string, string[]>>({})
  const [qty, setQty] = React.useState(1)
  const [notes, setNotes] = React.useState('')

  // reseed on every open / item change: defaults pre-selected, qty 1, no
  // notes. State adjustment during render (no effect, no extra paint) —
  // the seed key flips the moment the dialog opens for a different item.
  const seedKey = open && item ? item.id : null
  const [seeded, setSeeded] = React.useState<string | null>(null)
  if (seeded !== seedKey) {
    setSeeded(seedKey)
    setSelected(() => {
      const seed: Record<string, string[]> = {}
      for (const g of groups) seed[g.id] = g.options.filter((o) => o.isDefault).map((o) => o.id)
      return seed
    })
    setQty(1)
    setNotes('')
  }

  function toggle(groupId: string, optionId: string, max: number) {
    setSelected((prev) => {
      const sel = prev[groupId] ?? []
      if (sel.includes(optionId)) {
        return { ...prev, [groupId]: sel.filter((id) => id !== optionId) }
      }
      // single-select groups swap the pick; multi-select groups cap at max
      if (max <= 1) return { ...prev, [groupId]: [optionId] }
      if (sel.length >= max) return prev
      return { ...prev, [groupId]: [...sel, optionId] }
    })
  }

  // per-group validation: min (isRequired forces at least 1) ≤ picks ≤ max
  const groupState = groups.map((g) => {
    const sel = selected[g.id] ?? []
    const min = g.isRequired ? Math.max(1, g.minSelection) : g.minSelection
    const max = Math.max(1, g.maxSelection)
    return { group: g, sel, min, max, valid: sel.length >= min && sel.length <= max }
  })
  const allValid = groupState.every((s) => s.valid)

  const deltaTotal = groupState.reduce(
    (s, st) => s + st.sel.reduce((d, id) => d + (st.group.options.find((o) => o.id === id)?.priceDelta ?? 0), 0),
    0,
  )
  const unitPrice = basePrice + deltaTotal
  const lineTotal = unitPrice * qty

  function confirm() {
    if (!item || !allValid) return
    const modifiers = groupState.flatMap((st) =>
      st.sel.map((id) => {
        const o = st.group.options.find((x) => x.id === id)
        return { name: o?.name ?? '', priceDelta: o?.priceDelta ?? 0 }
      }),
    )
    onConfirm(item, { quantity: qty, notes: notes.trim(), modifiers })
    onOpenChange(false)
  }

  if (!item) return null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-4rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span>{item.name}</span>
            <span className="text-sm font-semibold tabular-nums text-muted-foreground">{fmt(basePrice)}</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            {item.description?.trim() ||
              'Choose the options for this item — the line total updates live below.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {groupState.map(({ group: g, sel, min, max, valid }) => (
            <fieldset key={g.id} className="rounded-xl border bg-card p-2.5">
              <legend className="sr-only">{g.name}</legend>
              <div className="mb-1.5 flex items-center justify-between gap-2 px-0.5">
                <p className="text-[12px] font-bold text-foreground">
                  {g.name}
                  {g.isRequired && <span className="ml-1 text-rose-500">*</span>}
                </p>
                <span
                  className={cn(
                    'rounded-full px-1.5 py-px text-[9.5px] font-bold uppercase tracking-wide',
                    valid
                      ? 'bg-muted text-muted-foreground'
                      : 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
                  )}
                >
                  {groupHint(min, max)}
                </span>
              </div>
              <div className="grid gap-1" role={max <= 1 ? 'radiogroup' : 'group'} aria-label={g.name}>
                {g.options.map((o) => {
                  const on = sel.includes(o.id)
                  return (
                    <button
                      key={o.id}
                      type="button"
                      role={max <= 1 ? 'radio' : 'checkbox'}
                      aria-checked={on}
                      onClick={() => toggle(g.id, o.id, max)}
                      className={cn(
                        'flex min-h-11 w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors',
                        on
                          ? 'border-emerald-500 bg-emerald-50/70 dark:border-emerald-600 dark:bg-emerald-950/40'
                          : 'border-border bg-card hover:border-emerald-300/70 hover:bg-muted/40',
                      )}
                    >
                      <span
                        className={cn(
                          'flex size-4.5 shrink-0 items-center justify-center border transition-colors',
                          max <= 1 ? 'rounded-full' : 'rounded-[5px]',
                          on
                            ? 'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500'
                            : 'border-border bg-card',
                        )}
                        aria-hidden
                      >
                        {on && <Check className="size-3" strokeWidth={3} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold text-foreground">{o.name}</span>
                      </span>
                      {o.priceDelta !== 0 && (
                        <span
                          className={cn(
                            'shrink-0 text-[11.5px] font-bold tabular-nums',
                            o.priceDelta > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400',
                          )}
                        >
                          {o.priceDelta > 0 ? `+${fmt(o.priceDelta)}` : `−${fmt(-o.priceDelta)}`}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </fieldset>
          ))}

          {/* quantity + notes */}
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold text-muted-foreground" id="modifier-qty-label">Qty</span>
            <div className="flex items-center gap-1" role="group" aria-labelledby="modifier-qty-label">
              <button
                type="button"
                className="flex size-8 items-center justify-center rounded-full bg-muted font-bold text-foreground transition-colors hover:bg-muted/70 disabled:opacity-40"
                aria-label="Reduce quantity"
                disabled={qty <= 1}
                onClick={() => setQty((q) => Math.max(1, q - 1))}
              >
                <Minus className="size-3.5" />
              </button>
              <input
                type="text"
                inputMode="numeric"
                value={qty}
                aria-label="Line quantity"
                onChange={(e) => setQty(Math.max(1, Math.min(9999, Math.floor(Number(e.target.value.replace(/\D/g, '')) || 1))))}
                className="h-8 w-12 rounded-md border border-border bg-card text-center text-[13px] font-bold tabular-nums text-foreground"
              />
              <button
                type="button"
                className="flex size-8 items-center justify-center rounded-full bg-muted font-bold text-foreground transition-colors hover:bg-muted/70 disabled:opacity-40"
                aria-label="Increase quantity"
                disabled={qty >= 9999}
                onClick={() => setQty((q) => Math.min(9999, q + 1))}
              >
                <Plus className="size-4" />
              </button>
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor="modifier-notes" className="text-[11px] font-semibold text-muted-foreground">
              Line notes (kitchen)
            </label>
            <Input
              id="modifier-notes"
              value={notes}
              maxLength={120}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. less spicy, no onion…"
              className="h-9 rounded-lg bg-muted/40 text-[13px]"
            />
          </div>
        </div>

        {/* live total + add */}
        <div className="flex items-center justify-between gap-2 rounded-xl border bg-muted/30 px-3 py-2.5">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Line total
            </p>
            <p className="truncate text-[13px] font-bold tabular-nums text-foreground">
              {fmt(unitPrice)}{qty > 1 ? ` × ${qty} = ${fmt(lineTotal)}` : ''}
            </p>
          </div>
          <Button
            size="sm"
            className="h-10 shrink-0 gap-1.5 rounded-lg bg-emerald-600 px-4 text-[12px] font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
            disabled={!allValid}
            title={allValid ? 'Add the configured line to the order' : 'Pick the required options first'}
            onClick={confirm}
          >
            <Plus className="size-4" />
            Add to order
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
