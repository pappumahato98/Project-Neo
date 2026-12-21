'use client'

/**
 * ItemEditor — Menu Manager right column (or Editor tab below lg).
 *
 * Five-tab form for the selected item:
 *   Basics — identity, outlet (read-only), menu + category link, sku,
 *            code, description, image URL (live preview), sort order
 *   Pricing — base price/tax, outlet/service override matrix with the
 *             computed effective prices per service type (effectivePrice)
 *   Modifiers — ModifierBuilder (inline groups + options)
 *   Kitchen — KitchenTab (routing, availability, schedule, chips, combo)
 *   Recipe — recipe link, cost per serving, margin
 */

import * as React from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  Boxes, ChefHat, CircleDollarSign, ImageIcon, Layers, Loader2, Pencil, Save,
  Trash2, UtensilsCrossed,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { apiFetch } from '@/lib/api'
import { formatNPR } from '@/lib/nepal-standards'
import type {
  MenuCategoryDTO, MenuDTO, MenuItemDTO, PriceOverrideDTO, ServiceType,
} from '@/lib/pos-admin-types'
import { effectivePrice, SERVICE_TYPE_LABEL } from '@/lib/pos-admin-types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { EmptyState } from '@/components/shared/states'
import { FieldError } from '@/components/shared/states/form-validation'
import { jumpToInvalidFields } from '@/components/shared/form-field'
import {
  flattenCategoryTree, marginPct, mmFetch, OutletOption, RecipeBrief,
  SERVICE_TYPE_LIST, toastApiError, tolerantNumber, useMenuInvalidation,
} from './menu-manager-lib'
import { ModifierBuilder } from './ModifierBuilder'
import { KitchenTab } from './KitchenTab'

// ─── Add override dialog ───────────────────────────────────────

function AddOverrideDialog({
  open,
  onOpenChange,
  item,
  outlets,
  pid,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  item: MenuItemDTO
  outlets: OutletOption[]
  pid: string | undefined
}) {
  const invalidate = useMenuInvalidation(pid)
  const [form, setForm] = React.useState({ outletId: 'any', serviceType: 'any', price: '' })
  // ⑩ Form Validation — inline price error (label above, error under)
  const [priceError, setPriceError] = React.useState<string | undefined>(undefined)

  React.useEffect(() => {
    if (open) {
      setForm({ outletId: 'any', serviceType: 'any', price: '' })
      setPriceError(undefined)
    }
  }, [open])

  const create = useMutation({
    mutationFn: async () => {
      const outletId = form.outletId === 'any' ? '' : form.outletId
      const serviceType = form.serviceType === 'any' ? '' : form.serviceType
      if (!outletId && !serviceType) {
        throw new Error('Pick an outlet, a service type, or both — otherwise edit the base price')
      }
      const price = tolerantNumber(form.price)
      if (!Number.isFinite(price) || price < 0) throw new Error('Enter a valid price')
      return mmFetch<{ override: PriceOverrideDTO }>('/api/pos/menu/pricing', 'POST', {
        menuItemId: item.id,
        outletId,
        serviceType,
        price,
      })
    },
    onSuccess: () => {
      toast.success('Price override added')
      invalidate()
      onOpenChange(false)
    },
    onError: (e) => toastApiError(e, 'Could not add the override'),
  })

  function submitOverride() {
    const p = tolerantNumber(form.price)
    const next = !Number.isFinite(p) || p < 0 ? 'Enter a valid price — e.g. 620' : undefined
    setPriceError(next)
    if (next) {
      jumpToInvalidFields()
      return
    }
    create.mutate()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader>
          <DialogTitle>Add price override</DialogTitle>
          <DialogDescription>
            Scope the price to an outlet, a service type, or both — most specific wins at the terminal.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Outlet</Label>
            <Select value={form.outletId} onValueChange={(v) => setForm((f) => ({ ...f, outletId: v }))}>
              <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Any outlet</SelectItem>
                {outlets.map((o) => (
                  <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Service type</Label>
            <Select value={form.serviceType} onValueChange={(v) => setForm((f) => ({ ...f, serviceType: v }))}>
              <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Any service</SelectItem>
                {SERVICE_TYPE_LIST.map((st) => (
                  <SelectItem key={st} value={st}>{SERVICE_TYPE_LABEL[st]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="mm-ov-price" className="text-xs">Price (Rs)</Label>
            <Input
              id="mm-ov-price"
              inputMode="decimal"
              value={form.price}
              onChange={(e) => {
                setForm((f) => ({ ...f, price: e.target.value }))
                if (priceError) setPriceError(undefined)
              }}
              placeholder="620"
              className="h-9 text-xs"
              aria-invalid={priceError ? true : undefined}
              aria-describedby={priceError ? 'mm-ov-price-field-error' : undefined}
            />
            {priceError && <FieldError id="mm-ov-price-field-error">{priceError}</FieldError>}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending}>Cancel</Button>
          <Button onClick={submitOverride} disabled={create.isPending} className="gap-1.5">
            {create.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <CircleDollarSign className="size-3.5" />}
            Add override
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Override row ──────────────────────────────────────────────

function OverrideRow({ override, pid }: { override: PriceOverrideDTO; pid: string | undefined }) {
  const invalidate = useMenuInvalidation(pid)
  const [price, setPrice] = React.useState(String(override.price))
  const [dirty, setDirty] = React.useState(false)
  // ⑩ Form Validation — inline error under the row's price box
  const [priceErr, setPriceErr] = React.useState<string | undefined>(undefined)

  React.useEffect(() => {
    setPrice(String(override.price))
    setDirty(false)
  }, [override.price])

  const patch = useMutation({
    mutationFn: async (body: Record<string, unknown>) =>
      mmFetch(`/api/pos/menu/pricing?id=${override.id}`, 'PATCH', body),
    onSuccess: () => {
      setDirty(false)
      invalidate()
    },
    onError: (e) => toastApiError(e, 'Could not update the override'),
  })

  const remove = useMutation({
    mutationFn: async () => mmFetch(`/api/pos/menu/pricing?id=${override.id}`, 'DELETE'),
    onSuccess: () => {
      toast.success('Override removed')
      invalidate()
    },
    onError: (e) => toastApiError(e, 'Could not remove the override'),
  })

  return (
    <>
      <div className={cn('flex items-center gap-2 rounded-lg bg-muted/40 px-2.5 py-2', !override.isActive && 'opacity-50')}>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12px] font-medium">
            {override.outletName ?? 'Any outlet'}
            <span className="text-muted-foreground"> · {override.serviceType ? SERVICE_TYPE_LABEL[override.serviceType] : 'Any service'}</span>
          </p>
          <p className="text-[10px] text-muted-foreground">
            was {formatNPR(override.price, { noSuffix: true })} · {override.isActive ? 'active' : 'paused'}
          </p>
        </div>
        <Input
          value={price}
          onChange={(e) => {
            setPrice(e.target.value)
            setDirty(e.target.value !== String(override.price))
            if (priceErr) setPriceErr(undefined)
          }}
          inputMode="decimal"
          aria-label={`Override price for ${override.outletName ?? 'any outlet'}`}
          aria-invalid={priceErr ? true : undefined}
          aria-describedby={priceErr ? `mm-ov-row-${override.id}-price-error` : undefined}
          className="h-7 w-[86px] border-border bg-background px-1.5 text-right text-[11px] tabular-nums"
        />
        {dirty ? (
          <Button
            variant="outline"
            size="icon"
            className="size-7"
            aria-label="Save override price"
            disabled={patch.isPending}
            onClick={() => {
              const value = tolerantNumber(price)
              if (!Number.isFinite(value) || value < 0) {
                setPriceErr('Enter a valid price')
                jumpToInvalidFields()
                return
              }
              patch.mutate({ price: value })
            }}
          >
            {patch.isPending ? <Loader2 className="size-3 animate-spin" /> : <Save className="size-3" />}
          </Button>
        ) : null}
        <Switch
          checked={override.isActive}
          onCheckedChange={(v) => patch.mutate({ isActive: v })}
          disabled={patch.isPending}
          aria-label="Toggle override active"
        />
        <button
          type="button"
          aria-label="Delete override"
          disabled={remove.isPending}
          onClick={() => remove.mutate()}
          className="shrink-0 rounded-md p-1 text-muted-foreground/70 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
        >
          {remove.isPending ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
        </button>
      </div>
      {priceErr && <FieldError id={`mm-ov-row-${override.id}-price-error`}>{priceErr}</FieldError>}
    </>
  )
}

// ─── Basics tab ─────────────────────────────────────────────────

function BasicsTab({
  item,
  menus,
  pid,
}: {
  item: MenuItemDTO
  menus: MenuDTO[]
  pid: string | undefined
}) {
  const invalidate = useMenuInvalidation(pid)

  const [form, setForm] = React.useState(() => ({
    name: item.name,
    nameNp: item.nameNp ?? '',
    menuId: item.menuId ?? 'none',
    categoryId: item.categoryId ?? 'none',
    category: item.category,
    sku: item.sku ?? '',
    code: item.code ?? '',
    description: item.description ?? '',
    imageUrl: item.imageUrl ?? '',
    sortOrder: String(item.sortOrder),
  }))

  React.useEffect(() => {
    setForm({
      name: item.name,
      nameNp: item.nameNp ?? '',
      menuId: item.menuId ?? 'none',
      categoryId: item.categoryId ?? 'none',
      category: item.category,
      sku: item.sku ?? '',
      code: item.code ?? '',
      description: item.description ?? '',
      imageUrl: item.imageUrl ?? '',
      sortOrder: String(item.sortOrder),
    })
  }, [item])

  // Category options follow the FORM's menu (fetches per menu, cached).
  const menuChanged = form.menuId !== (item.menuId ?? 'none')
  const categoriesQuery = useQuery({
    queryKey: ['pos', pid, 'menu-manager', 'categories', form.menuId],
    queryFn: () => apiFetch<{ categories: MenuCategoryDTO[] }>(`/api/pos/menu/categories?menuId=${form.menuId}`),
    enabled: !!pid && form.menuId !== 'none',
    staleTime: 15_000,
  })
  const categoryOptions = React.useMemo(
    () => flattenCategoryTree(categoriesQuery.data?.categories ?? []),
    [categoriesQuery.data],
  )

  // Reset the section link only when the user CHANGES the menu (not on
  // mount) — a category from another menu would be an invalid link.
  const prevMenuRef = React.useRef(form.menuId)
  React.useEffect(() => {
    if (prevMenuRef.current !== form.menuId) {
      prevMenuRef.current = form.menuId
      setForm((f) => ({ ...f, categoryId: 'none' }))
    }
  }, [form.menuId])

  const save = useMutation({
    mutationFn: async () => {
      if (!form.name.trim()) throw new Error('Item name cannot be empty')
      const body: Record<string, unknown> = {
        name: form.name.trim(),
        nameNp: form.nameNp.trim(),
        menuId: form.menuId === 'none' ? '' : form.menuId,
        // Always send the section link — '' clears it. When the menu changed,
        // the form reset categoryId, so the new pick belongs to the new menu
        // (also validated server-side).
        categoryId: form.categoryId === 'none' ? '' : form.categoryId,
        category: form.category.trim() || 'General',
        sku: form.sku.trim(),
        code: form.code.trim(),
        description: form.description.trim(),
        imageUrl: form.imageUrl.trim(),
        sortOrder: Number(form.sortOrder) || 0,
      }
      return mmFetch(`/api/pos/menu?id=${item.id}`, 'PATCH', body)
    },
    onSuccess: () => {
      toast.success('Basics saved')
      invalidate()
    },
    onError: (e) => toastApiError(e, 'Could not save the item'),
  })

  // ⑩ Form Validation — the name check lands INLINE under the field (the
  // mutationFn throw stays as the server-side safety net)
  const [nameError, setNameError] = React.useState<string | undefined>(undefined)
  function submitBasics() {
    const next = form.name.trim() ? undefined : 'Item name is required'
    setNameError(next)
    if (next) {
      jumpToInvalidFields()
      return
    }
    save.mutate()
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-[11px] text-muted-foreground">
          Identity, links and what guests see. Outlet: <span className="font-medium text-foreground">{item.outletName || item.outletId}</span>
        </p>
        <Button size="sm" className="h-8 gap-1.5 text-xs" onClick={submitBasics} disabled={save.isPending}>
          {save.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} Save
        </Button>
      </div>

      <div className="grid grid-cols-[1fr_1fr] gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="mm-b-name" className="text-xs">Name</Label>
          <Input
            id="mm-b-name"
            value={form.name}
            onChange={(e) => {
              setForm((f) => ({ ...f, name: e.target.value }))
              if (nameError) setNameError(undefined)
            }}
            className="h-9 text-xs"
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? 'mm-b-name-field-error' : undefined}
          />
          {nameError && <FieldError id="mm-b-name-field-error">{nameError}</FieldError>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mm-b-np" className="text-xs">Nepali name</Label>
          <Input id="mm-b-np" value={form.nameNp} onChange={(e) => setForm((f) => ({ ...f, nameNp: e.target.value }))} placeholder="दाल भात" className="h-9 text-xs" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1.5">
          <Label className="text-xs">Menu</Label>
          <Select value={form.menuId} onValueChange={(v) => setForm((f) => ({ ...f, menuId: v }))}>
            <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No menu</SelectItem>
              {menus.map((m) => (
                <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Menu section</Label>
          <Select
            value={form.categoryId}
            onValueChange={(v) => setForm((f) => ({ ...f, categoryId: v }))}
            disabled={form.menuId === 'none'}
          >
            <SelectTrigger className="h-9 text-xs">
              <SelectValue placeholder={form.menuId === 'none' ? 'Pick a menu first' : 'Uncategorized'} />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              <SelectItem value="none">Uncategorized</SelectItem>
              {categoryOptions.map((c) => (
                <SelectItem key={c.node.id} value={c.node.id}>{c.path.join(' › ')}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {menuChanged && form.categoryId !== 'none' ? (
            <p className="text-[10px] text-amber-600">Changing menu clears the section link — re-pick it.</p>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="mm-b-cat" className="text-xs">Category label</Label>
          <Input id="mm-b-cat" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))} className="h-9 text-xs" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mm-b-sort" className="text-xs">Sort order</Label>
          <Input id="mm-b-sort" type="number" inputMode="numeric" value={form.sortOrder} onChange={(e) => setForm((f) => ({ ...f, sortOrder: e.target.value }))} className="h-9 text-xs" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="mm-b-sku" className="text-xs">SKU</Label>
          <Input id="mm-b-sku" value={form.sku} onChange={(e) => setForm((f) => ({ ...f, sku: e.target.value }))} placeholder="FD-DBS-001" className="h-9 text-xs" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mm-b-code" className="text-xs">POS code</Label>
          <Input id="mm-b-code" value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} placeholder="DBS" className="h-9 text-xs" />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="mm-b-desc" className="text-xs">Description</Label>
        <Textarea
          id="mm-b-desc"
          value={form.description}
          onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
          placeholder="Short line shown on the QR menu"
          className="min-h-16 text-xs"
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="mm-b-img" className="text-xs">Image URL</Label>
        <Input id="mm-b-img" value={form.imageUrl} onChange={(e) => setForm((f) => ({ ...f, imageUrl: e.target.value }))} placeholder="https://…" className="h-9 text-xs" />
        {form.imageUrl.trim() !== '' ? (
          <div className="overflow-hidden rounded-lg border border-border">
            <img src={form.imageUrl} alt="Item preview" className="h-28 w-full bg-muted object-cover" />
          </div>
        ) : (
          <div className="flex h-14 items-center justify-center gap-1.5 rounded-lg border border-dashed border-border text-[10.5px] text-muted-foreground">
            <ImageIcon className="size-3.5" /> Live image preview appears here
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Pricing tab ───────────────────────────────────────────────

function PricingTab({
  item,
  outlets,
  pid,
}: {
  item: MenuItemDTO
  outlets: OutletOption[]
  pid: string | undefined
}) {
  const invalidate = useMenuInvalidation(pid)
  const [addOpen, setAddOpen] = React.useState(false)
  const [price, setPrice] = React.useState(String(item.price))
  const [taxRate, setTaxRate] = React.useState(String(Math.round(item.taxRate * 1000) / 10))
  const [dirty, setDirty] = React.useState(false)
  // ⑩ Form Validation — inline price / VAT errors (cleared as you type)
  const [errors, setErrors] = React.useState<{ price?: string; taxRate?: string }>({})

  React.useEffect(() => {
    setPrice(String(item.price))
    setTaxRate(String(Math.round(item.taxRate * 1000) / 10))
    setDirty(false)
  }, [item.price, item.taxRate])

  const saveBase = useMutation({
    mutationFn: async () => {
      const p = tolerantNumber(price)
      const t = tolerantNumber(taxRate)
      if (!Number.isFinite(p) || p < 0) throw new Error('Enter a valid price')
      if (!Number.isFinite(t) || t < 0) throw new Error('Enter a valid VAT %')
      return mmFetch(`/api/pos/menu?id=${item.id}`, 'PATCH', { price: p, taxRate: t / 100 })
    },
    onSuccess: () => {
      toast.success('Base price saved')
      setDirty(false)
      invalidate()
    },
    onError: (e) => toastApiError(e, 'Could not save the price'),
  })

  function submitBase() {
    const next: typeof errors = {}
    const p = tolerantNumber(price)
    if (!Number.isFinite(p) || p < 0) next.price = 'Enter a valid price — e.g. 450'
    const t = tolerantNumber(taxRate)
    if (!Number.isFinite(t) || t < 0 || t > 100) next.taxRate = 'VAT % must be a number between 0 and 100'
    setErrors(next)
    if (Object.keys(next).length > 0) {
      jumpToInvalidFields()
      return
    }
    saveBase.mutate()
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[1fr_110px_auto] items-end gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="mm-p-price" className="text-xs">Base price (Rs)</Label>
          <Input
            id="mm-p-price"
            inputMode="decimal"
            value={price}
            onChange={(e) => {
              setPrice(e.target.value)
              setDirty(true)
              if (errors.price) setErrors((prev) => ({ ...prev, price: undefined }))
            }}
            className="h-9 text-xs"
            aria-invalid={errors.price ? true : undefined}
            aria-describedby={errors.price ? 'mm-p-price-field-error' : undefined}
          />
          {errors.price && <FieldError id="mm-p-price-field-error">{errors.price}</FieldError>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mm-p-vat" className="text-xs">VAT %</Label>
          <Input
            id="mm-p-vat"
            inputMode="decimal"
            value={taxRate}
            onChange={(e) => {
              setTaxRate(e.target.value)
              setDirty(true)
              if (errors.taxRate) setErrors((prev) => ({ ...prev, taxRate: undefined }))
            }}
            className="h-9 text-xs"
            aria-invalid={errors.taxRate ? true : undefined}
            aria-describedby={errors.taxRate ? 'mm-p-vat-field-error' : undefined}
          />
          {errors.taxRate && <FieldError id="mm-p-vat-field-error">{errors.taxRate}</FieldError>}
        </div>
        <Button
          size="sm"
          className="h-9 gap-1.5 text-xs"
          disabled={saveBase.isPending || !dirty}
          onClick={submitBase}
        >
          {saveBase.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} Save
        </Button>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <Label className="text-xs">Overrides ({item.priceOverrides.length})</Label>
          <Button size="sm" variant="outline" className="h-7 gap-1 text-[11px]" onClick={() => setAddOpen(true)}>
            <Pencil className="size-3" /> Add override
          </Button>
        </div>
        <div className="space-y-1.5">
          {item.priceOverrides.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-2 py-2 text-center text-[10.5px] text-muted-foreground">
              No overrides — every service type uses the base price.
            </p>
          ) : (
            item.priceOverrides.map((o) => <OverrideRow key={o.id} override={o} pid={pid} />)
          )}
        </div>
      </div>

      <div>
        <Label className="mb-1.5 text-xs">Effective prices — this outlet ({item.outletName || '…'})</Label>
        <div className="overflow-hidden rounded-xl border border-border">
          {SERVICE_TYPE_LIST.map((st: ServiceType) => {
            const effective = effectivePrice(item.price, item.priceOverrides, item.outletId, st)
            const overridden = effective !== item.price
            return (
              <div
                key={st}
                className="flex items-center justify-between border-b border-border px-3 py-1.5 text-xs last:border-b-0"
              >
                <span className="text-muted-foreground">{SERVICE_TYPE_LABEL[st]}</span>
                <span className={cn('font-semibold tabular-nums', overridden && 'text-amber-700 dark:text-amber-400')}>
                  {formatNPR(effective, { noSuffix: true })}
                  {overridden ? <span className="ml-1.5 text-[9.5px] font-normal text-muted-foreground">override</span> : null}
                </span>
              </div>
            )
          })}
        </div>
      </div>

      <AddOverrideDialog open={addOpen} onOpenChange={setAddOpen} item={item} outlets={outlets} pid={pid} />
    </div>
  )
}

// ─── Recipe tab ─────────────────────────────────────────────────

function RecipeTab({
  item,
  recipes,
  pid,
}: {
  item: MenuItemDTO
  recipes: RecipeBrief[]
  pid: string | undefined
}) {
  const invalidate = useMenuInvalidation(pid)
  const [pick, setPick] = React.useState(item.recipeId ?? 'none')

  React.useEffect(() => {
    setPick(item.recipeId ?? 'none')
  }, [item.recipeId])

  const pickable = recipes.filter(
    (r) => (r.isActive && (!r.outletId || r.outletId === item.outletId)) || r.id === item.recipeId,
  )
  const selected = recipes.find((r) => r.id === pick)
  const cost = item.recipeCostPerServing
  const margin = marginPct(item.price, item.recipeCostPerServing)

  const save = useMutation({
    mutationFn: async () =>
      mmFetch(`/api/pos/menu?id=${item.id}`, 'PATCH', { recipeId: pick === 'none' ? '' : pick }),
    onSuccess: () => {
      toast.success(pick === 'none' ? 'Recipe unlinked' : `Linked to "${selected?.name ?? 'recipe'}"`)
      invalidate()
    },
    onError: (e) => toastApiError(e, 'Could not link the recipe'),
  })

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label className="text-xs">Linked recipe (inventory)</Label>
        <Select value={pick} onValueChange={(v) => setPick(v)}>
          <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent className="max-h-64">
            <SelectItem value="none">No recipe (no stock deduction)</SelectItem>
            {pickable.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.name} · {formatNPR(r.costPerServing, { noSuffix: true })}/serving
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2 pt-1">
          <Button size="sm" className="h-8 gap-1.5 text-xs" onClick={() => save.mutate()} disabled={save.isPending || pick === (item.recipeId ?? 'none')}>
            {save.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} Save link
          </Button>
          <p className="text-[10.5px] text-muted-foreground">Settling tickets deducts one serving per portion sold.</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-border p-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Cost / serving</p>
          <p className="mt-0.5 text-lg font-bold tabular-nums">
            {cost != null ? formatNPR(cost, { noSuffix: true }) : '—'}
          </p>
          {item.recipeServings != null ? (
            <p className="text-[10px] text-muted-foreground">{item.recipeServings} servings per batch</p>
          ) : null}
        </div>
        <div className="rounded-xl border border-border p-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Gross margin</p>
          <p className={cn(
            'mt-0.5 text-lg font-bold tabular-nums',
            margin == null ? 'text-muted-foreground' : margin < 30 ? 'text-rose-600' : margin < 50 ? 'text-amber-600' : 'text-emerald-600',
          )}>
            {margin != null ? `${margin}%` : '—'}
          </p>
          <p className="text-[10px] text-muted-foreground">on {formatNPR(item.price, { noSuffix: true })} base price</p>
        </div>
      </div>

      {item.recipeName && item.recipeActive === false ? (
        <p className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-[10.5px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          The linked recipe is inactive in Inventory — activate it there for stock deduction to run.
        </p>
      ) : null}

      <p className="rounded-lg bg-muted/50 px-2.5 py-2 text-[10.5px] leading-relaxed text-muted-foreground">
        <span className="font-semibold text-foreground">Full recipe editing lives in Inventory → Recipes.</span>{' '}
        Change ingredients, batch sizes and instructions there — costs here update automatically.
      </p>
    </div>
  )
}

// ─── Editor shell ───────────────────────────────────────────────

export function ItemEditor({
  item,
  menus,
  outlets,
  outletItems,
  recipes,
  pid,
}: {
  item: MenuItemDTO | null
  menus: MenuDTO[]
  outlets: OutletOption[]
  outletItems: MenuItemDTO[]
  recipes: RecipeBrief[]
  pid: string | undefined
}) {
  if (!item) {
    return (
      <div className="flex h-full items-center justify-center p-4">
        <EmptyState
          size="sm"
          icon={UtensilsCrossed}
          title="No item selected"
          description="Pick an item from the list to edit its pricing, modifiers, kitchen routing and more."
        />
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* header */}
      <div className="shrink-0 border-b px-3 py-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold leading-tight">{item.name}</p>
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {item.outletName || '…'} · {item.category}
              {item.nameNp ? ` · ${item.nameNp}` : ''}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-sm font-bold tabular-nums text-amber-700 dark:text-amber-400">
              {formatNPR(item.price, { noSuffix: true })}
            </p>
            <p className="text-[10px] text-muted-foreground">base · VAT {(item.taxRate * 100).toFixed(0)}%</p>
          </div>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1">
          {item.modifierGroups.length > 0 ? (
            <Badge variant="secondary" className="h-5 px-1.5 text-[9.5px]">
              <Layers className="mr-0.5 size-2.5" /> {item.modifierGroups.length} mod group{item.modifierGroups.length === 1 ? '' : 's'}
            </Badge>
          ) : null}
          {item.priceOverrides.length > 0 ? (
            <Badge variant="secondary" className="h-5 px-1.5 text-[9.5px]">
              <CircleDollarSign className="mr-0.5 size-2.5" /> {item.priceOverrides.length} override{item.priceOverrides.length === 1 ? '' : 's'}
            </Badge>
          ) : null}
          {item.recipeName ? (
            <Badge variant="secondary" className="h-5 px-1.5 text-[9.5px]">
              <ChefHat className="mr-0.5 size-2.5" /> {item.recipeName}
            </Badge>
          ) : null}
          {item.stockTracked ? (
            <Badge variant="secondary" className="h-5 px-1.5 text-[9.5px]">
              <Boxes className="mr-0.5 size-2.5" /> stock-tracked
            </Badge>
          ) : null}
        </div>
      </div>

      {/* tabs */}
      <Tabs defaultValue="basics" className="flex min-h-0 flex-1 flex-col gap-0">
        <TabsList className="h-9 w-full shrink-0 justify-start overflow-x-auto rounded-none border-b bg-transparent p-0 px-2">
          {[
            ['basics', 'Basics'],
            ['pricing', 'Pricing'],
            ['modifiers', 'Modifiers'],
            ['kitchen', 'Kitchen'],
            ['recipe', 'Recipe'],
          ].map(([value, label]) => (
            <TabsTrigger
              key={value}
              value={value}
              className="h-9 rounded-none border-b-2 border-transparent px-2.5 text-[11px] data-[state=active]:border-amber-500 data-[state=active]:bg-transparent data-[state=active]:shadow-none sm:data-[state=active]:shadow-none"
            >
              {label}
            </TabsTrigger>
          ))}
        </TabsList>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <TabsContent value="basics" className="m-0 p-3">
            <BasicsTab item={item} menus={menus} pid={pid} />
          </TabsContent>
          <TabsContent value="pricing" className="m-0 p-3">
            <PricingTab item={item} outlets={outlets} pid={pid} />
          </TabsContent>
          <TabsContent value="modifiers" className="m-0 p-3">
            <ModifierBuilder groups={item.modifierGroups} menuItemId={item.id} pid={pid} />
          </TabsContent>
          <TabsContent value="kitchen" className="m-0 p-3">
            <KitchenTab item={item} outletItems={outletItems} pid={pid} />
          </TabsContent>
          <TabsContent value="recipe" className="m-0 p-3">
            <RecipeTab item={item} recipes={recipes} pid={pid} />
          </TabsContent>
        </div>
      </Tabs>
    </div>
  )
}

// Re-exported skeleton for the parent's loading state.
export function ItemEditorSkeleton() {
  return (
    <div className="space-y-3 p-4" aria-busy="true">
      <Skeleton className="h-5 w-40" />
      <Skeleton className="h-3 w-56" />
      <div className="flex gap-1 pt-1">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-8 w-16" />
        ))}
      </div>
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-2/3" />
      <Skeleton className="h-24 w-full" />
    </div>
  )
}
