'use client'

/**
 * AddItemDialog — "+ Add Item" from the Menu Manager middle column.
 *
 * Creates an outlet item with the menu-manager extras (menu + category
 * link, sku/code, Nepali name, image, spice, station, prep, dietary).
 * MULTIPLE OUTLETS: check several branches (or Select all) and the same item
 * is created once per outlet in a single request — POST /api/pos/menu
 * → { item, items, created }.
 */

import * as React from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Flame, Loader2, Plus, Store, UtensilsCrossed } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { MenuCategoryDTO, MenuDTO, MenuItemDTO } from '@/lib/pos-admin-types'
import { DIETARY_OPTIONS, STATION_LABEL } from '@/lib/pos-admin-types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { FieldError } from '@/components/shared/states/form-validation'
import { jumpToInvalidFields } from '@/components/shared/form-field'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  flattenCategoryTree, mmFetch, OutletOption, prettyLabel, STATION_LIST, toastApiError,
  tolerantNumber, useMenuInvalidation,
} from './menu-manager-lib'

export function AddItemDialog({
  open,
  onOpenChange,
  outlets,
  menus,
  categories,
  defaultMenuId,
  defaultOutletId,
  categoryStrings,
  pid,
  onCreated,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  outlets: OutletOption[]
  menus: MenuDTO[]
  /** category tree of the currently selected menu */
  categories: MenuCategoryDTO[]
  defaultMenuId: string | null
  defaultOutletId: string | null
  categoryStrings: string[]
  pid: string | undefined
  onCreated?: (item: MenuItemDTO) => void
}) {
  const invalidate = useMenuInvalidation(pid)

  // ⑩ Form Validation — inline per-field errors (label above, error under,
  // jump + shake on a failed submit). Cleared per field as the user types.
  const [errors, setErrors] = React.useState<{ name?: string; category?: string; price?: string; taxRate?: string }>({})

  const [form, setForm] = React.useState({
    outletIds: [] as string[],
    name: '',
    nameNp: '',
    price: '',
    taxRate: '13',
    category: '',
    menuId: 'none',
    categoryId: 'none',
    sku: '',
    code: '',
    description: '',
    imageUrl: '',
    spiceLevel: 0,
    station: 'none',
    prepMinutes: '',
    dietary: [] as string[],
    available: true,
  })

  React.useEffect(() => {
    if (!open) return
    setForm({
      outletIds: defaultOutletId ? [defaultOutletId] : outlets[0] ? [outlets[0].id] : [],
      name: '',
      nameNp: '',
      price: '',
      taxRate: '13',
      category: '',
      menuId: defaultMenuId ?? 'none',
      categoryId: 'none',
      sku: '',
      code: '',
      description: '',
      imageUrl: '',
      spiceLevel: 0,
      station: 'none',
      prepMinutes: '',
      dietary: [],
      available: true,
    })
  }, [open, defaultOutletId, defaultMenuId, outlets])

  // When the menu changes, the category link must reset (categories are per-menu).
  React.useEffect(() => {
    setForm((f) => ({ ...f, categoryId: 'none' }))
  }, [form.menuId])

  const categoryOptions = React.useMemo(() => flattenCategoryTree(categories), [categories])

  const create = useMutation({
    mutationFn: async () => {
      const price = tolerantNumber(form.price)
      if (!Number.isFinite(price) || price < 0) throw new Error('Enter a valid price — e.g. 450 or 1,200')
      // dedupe while preserving order
      const outletIds = [...new Set(form.outletIds)]
      if (outletIds.length === 0) throw new Error('Pick at least one outlet (branch)')
      const menuId = form.menuId === 'none' ? '' : form.menuId
      const body: Record<string, unknown> = {
        outletIds,
        name: form.name.trim(),
        price,
        category: form.category.trim() || 'General',
        taxRate: (tolerantNumber(form.taxRate) || 0) / 100,
        available: form.available,
        menuId,
        categoryId: form.categoryId === 'none' ? '' : form.categoryId,
        sku: form.sku.trim(),
        code: form.code.trim(),
        description: form.description.trim(),
        imageUrl: form.imageUrl.trim(),
        nameNp: form.nameNp.trim(),
        spiceLevel: form.spiceLevel,
        station: form.station === 'none' ? '' : form.station,
        prepMinutes: form.prepMinutes.trim(),
        dietary: form.dietary,
      }
      return mmFetch<{ item: MenuItemDTO; items: MenuItemDTO[]; created: number }>('/api/pos/menu', 'POST', body)
    },
    onSuccess: (res) => {
      const n = res.created ?? res.items?.length ?? 1
      toast.success(
        n > 1
          ? `"${res.item?.name ?? 'Item'}" added to ${n} outlets`
          : `"${res.item?.name ?? res.items?.[0]?.name ?? 'Item'}" added`,
      )
      invalidate()
      onCreated?.(res.item ?? res.items?.[0])
      onOpenChange(false)
    },
    onError: (e) => toastApiError(e, 'Could not add the item'),
  })

  function submit() {
    // multi-outlet pick is NOT a text field — it keeps its toast guard
    if (form.outletIds.length === 0) {
      toast.error('Pick at least one outlet (branch)')
      return
    }
    // client-side checks land INLINE under the fields (form-UX overhaul);
    // the jump scrolls to + shakes the first invalid field
    const next: typeof errors = {}
    if (!form.name.trim()) next.name = 'Item name is required'
    if (!form.category.trim()) next.category = 'Category is required'
    const price = tolerantNumber(form.price)
    if (!form.price.trim()) next.price = 'Base price is required'
    else if (!Number.isFinite(price) || price <= 0) next.price = 'Enter a valid price greater than 0 — e.g. 450'
    const vat = tolerantNumber(form.taxRate)
    if (form.taxRate.trim() !== '' && (!Number.isFinite(vat) || vat < 0 || vat > 100)) {
      next.taxRate = 'VAT % must be a number between 0 and 100'
    }
    setErrors(next)
    if (Object.keys(next).length > 0) {
      jumpToInvalidFields()
      return
    }
    create.mutate()
  }

  function toggleOutlet(id: string) {
    setForm((f) => ({
      ...f,
      outletIds: f.outletIds.includes(id) ? f.outletIds.filter((x) => x !== id) : [...f.outletIds, id],
    }))
  }

  const allOutletsSelected = form.outletIds.length === outlets.length && outlets.length > 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UtensilsCrossed className="size-4 text-amber-600" /> Add menu item
          </DialogTitle>
          <DialogDescription>
            A new item for the outlet — everything except name, price and outlet can be edited
            later in the item editor.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-2">
          {/* OUTLETS — multi-select branches (user request): the same item can
              be created in every checked outlet with one submit */}
          <div className="space-y-1.5 sm:col-span-2">
            <div className="flex items-center justify-between">
              <Label className="text-xs">Outlets (branches)</Label>
              {outlets.length > 1 && (
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, outletIds: allOutletsSelected ? [] : outlets.map((o) => o.id) }))}
                  className="text-[11px] font-semibold text-primary underline-offset-2 hover:underline"
                >
                  {allOutletsSelected ? 'Clear all' : 'Select all'}
                </button>
              )}
            </div>
            <div className="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-border p-2">
              {outlets.map((o) => {
                const on = form.outletIds.includes(o.id)
                return (
                  <label
                    key={o.id}
                    className={cn(
                      'flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs transition-colors',
                      on ? 'bg-primary/10 font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/50',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => toggleOutlet(o.id)}
                      className="size-3.5 accent-[hsl(var(--primary))]"
                      aria-label={`Add to ${o.name}`}
                    />
                    <Store className="size-3.5 shrink-0" aria-hidden />
                    <span className="truncate">{o.name}</span>
                    {on && <span className="ml-auto text-[10px] font-semibold text-primary">added</span>}
                  </label>
                )
              })}
            </div>
            <p className="text-[10px] text-muted-foreground">
              {form.outletIds.length === 0
                ? 'Pick at least one outlet — or Select all for every branch'
                : `${form.outletIds.length} of ${outlets.length} selected`}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="mm-add-name" className="text-xs">Item name</Label>
            <Input
              id="mm-add-name"
              value={form.name}
              onChange={(e) => {
                setForm((f) => ({ ...f, name: e.target.value }))
                if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }))
              }}
              placeholder="e.g. Chicken Momo"
              className="h-9 text-xs"
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? 'mm-add-name-field-error' : undefined}
            />
            {errors.name && <FieldError id="mm-add-name-field-error">{errors.name}</FieldError>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="mm-add-np" className="text-xs">Nepali name</Label>
            <Input
              id="mm-add-np"
              value={form.nameNp}
              onChange={(e) => setForm((f) => ({ ...f, nameNp: e.target.value }))}
              placeholder="चिकन मोमो"
              className="h-9 text-xs"
            />
          </div>
          <div className="grid grid-cols-[1fr_110px] gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="mm-add-price" className="text-xs">Base price (Rs)</Label>
              <Input
                id="mm-add-price"
                inputMode="decimal"
                value={form.price}
                onChange={(e) => {
                  setForm((f) => ({ ...f, price: e.target.value }))
                  if (errors.price) setErrors((prev) => ({ ...prev, price: undefined }))
                }}
                placeholder="450"
                className="h-9 text-xs"
                aria-invalid={errors.price ? true : undefined}
                aria-describedby={errors.price ? 'mm-add-price-field-error' : undefined}
              />
              {errors.price && <FieldError id="mm-add-price-field-error">{errors.price}</FieldError>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mm-add-vat" className="text-xs">VAT %</Label>
              <Input
                id="mm-add-vat"
                inputMode="decimal"
                value={form.taxRate}
                onChange={(e) => {
                  setForm((f) => ({ ...f, taxRate: e.target.value }))
                  if (errors.taxRate) setErrors((prev) => ({ ...prev, taxRate: undefined }))
                }}
                placeholder="13"
                className="h-9 text-xs"
                aria-invalid={errors.taxRate ? true : undefined}
                aria-describedby={errors.taxRate ? 'mm-add-vat-field-error' : undefined}
              />
              {errors.taxRate && <FieldError id="mm-add-vat-field-error">{errors.taxRate}</FieldError>}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="mm-add-cat" className="text-xs">Category (label)</Label>
            <Input
              id="mm-add-cat"
              list="mm-add-cat-options"
              value={form.category}
              onChange={(e) => {
                setForm((f) => ({ ...f, category: e.target.value }))
                if (errors.category) setErrors((prev) => ({ ...prev, category: undefined }))
              }}
              placeholder="Starters"
              className="h-9 text-xs"
              aria-invalid={errors.category ? true : undefined}
              aria-describedby={errors.category ? 'mm-add-cat-field-error' : undefined}
            />
            {errors.category && <FieldError id="mm-add-cat-field-error">{errors.category}</FieldError>}
            <datalist id="mm-add-cat-options">
              {categoryStrings.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="mm-add-station" className="text-xs">Kitchen station</Label>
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
            <Label className="text-xs">Menu</Label>
            <Select value={form.menuId} onValueChange={(v) => setForm((f) => ({ ...f, menuId: v }))}>
              <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No menu (outlet item only)</SelectItem>
                {menus.map((m) => (
                  <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Menu section (category)</Label>
            <Select
              value={form.categoryId}
              onValueChange={(v) => setForm((f) => ({ ...f, categoryId: v }))}
              disabled={form.menuId === 'none' || categoryOptions.length === 0}
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue placeholder={form.menuId === 'none' ? 'Pick a menu first' : 'Uncategorized'} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Uncategorized</SelectItem>
                {categoryOptions.map((c) => (
                  <SelectItem key={c.node.id} value={c.node.id}>
                    {c.path.join(' › ')}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="mm-add-sku" className="text-xs">SKU</Label>
            <Input
              id="mm-add-sku"
              value={form.sku}
              onChange={(e) => setForm((f) => ({ ...f, sku: e.target.value }))}
              placeholder="FD-MOM-002"
              className="h-9 text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="mm-add-code" className="text-xs">POS code</Label>
            <Input
              id="mm-add-code"
              value={form.code}
              onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
              placeholder="CMO"
              className="h-9 text-xs"
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="mm-add-desc" className="text-xs">Description</Label>
            <Input
              id="mm-add-desc"
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Short line shown under the item on menus"
              className="h-9 text-xs"
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="mm-add-img" className="text-xs">Image URL</Label>
            <Input
              id="mm-add-img"
              value={form.imageUrl}
              onChange={(e) => setForm((f) => ({ ...f, imageUrl: e.target.value }))}
              placeholder="https://… (shown on the QR menu)"
              className="h-9 text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Spice level</Label>
            <div className="flex h-9 items-center gap-1">
              {[0, 1, 2, 3].map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, spiceLevel: lvl }))}
                  aria-pressed={form.spiceLevel === lvl}
                  className={cn(
                    'flex h-8 items-center gap-1 rounded-lg border px-2 text-xs transition-colors',
                    form.spiceLevel === lvl
                      ? 'border-amber-400 bg-amber-50 font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
                      : 'border-border text-muted-foreground hover:bg-muted/50',
                  )}
                >
                  {lvl > 0 ? (
                    <>
                      <Flame className="size-3" /> {lvl}
                    </>
                  ) : (
                    'None'
                  )}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="mm-add-prep" className="text-xs">Prep minutes</Label>
            <Input
              id="mm-add-prep"
              type="number"
              min={0}
              inputMode="numeric"
              value={form.prepMinutes}
              onChange={(e) => setForm((f) => ({ ...f, prepMinutes: e.target.value }))}
              placeholder="12"
              className="h-9 text-xs"
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-xs">Dietary</Label>
            <div className="flex flex-wrap gap-1">
              {DIETARY_OPTIONS.map((d) => {
                const on = form.dietary.includes(d)
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      setForm((f) => ({
                        ...f,
                        dietary: on ? f.dietary.filter((x) => x !== d) : [...f.dietary, d],
                      }))
                    }
                    className={cn(
                      'rounded-full border px-2.5 py-1 text-[11px] transition-colors',
                      on
                        ? 'border-emerald-400 bg-emerald-50 font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'border-border text-muted-foreground hover:bg-muted/50',
                    )}
                  >
                    {prettyLabel(d)}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-border px-3 py-2">
            <div>
              <Label htmlFor="mm-add-avail" className="text-xs font-medium">Available on terminal</Label>
              <p className="text-[10px] text-muted-foreground">Off hides the item from ordering</p>
            </div>
            <Switch
              id="mm-add-avail"
              checked={form.available}
              onCheckedChange={(v) => setForm((f) => ({ ...f, available: v }))}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={create.isPending} className="gap-1.5">
            {create.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
            Add item
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
