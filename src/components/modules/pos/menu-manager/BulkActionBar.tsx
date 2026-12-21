'use client'

/**
 * BulkActionBar — Menu Manager bulk operations.
 *
 * Floating bar shown when bulk-select mode has a selection. Actions:
 *   • Set category (legacy category string, bulk patch)
 *   • Set availability (bulk patch available)
 *   • Adjust price ±% (client computes per-item prices, then PATCHes each)
 *   • 86 / clear 86 (bulk patch isSoldOut)
 *   • Copy to outlets (dialog with outlet checkboxes → copy_to_outlets)
 *   • Delete (confirm; honours soft-delete responses for items with history)
 */

import * as React from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  ArrowUpDown, Ban, CheckSquare, Copy, Eye, EyeOff, Loader2, Percent,
  Trash2, X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatNPR } from '@/lib/nepal-standards'
import type { MenuItemDTO } from '@/lib/pos-admin-types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { mmFetch, OutletOption, tolerantNumber, toastApiError, useMenuInvalidation } from './menu-manager-lib'

async function patchBulk(ids: string[], patch: Record<string, unknown>) {
  return mmFetch<{ ok: boolean; updated: number }>('/api/pos/menu', 'POST', {
    action: 'bulk',
    ids,
    patch,
  })
}

// ─── Copy to outlets dialog ─────────────────────────────────────

function CopyDialog({
  open,
  onOpenChange,
  items,
  outlets,
  pid,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  items: MenuItemDTO[]
  outlets: OutletOption[]
  pid: string | undefined
}) {
  const invalidate = useMenuInvalidation(pid)
  const [picked, setPicked] = React.useState<Set<string>>(new Set())

  React.useEffect(() => {
    if (open) setPicked(new Set())
  }, [open])

  const copy = useMutation({
    mutationFn: async () =>
      mmFetch<{ ok: boolean; created: number }>('/api/pos/menu', 'POST', {
        action: 'copy_to_outlets',
        ids: items.map((i) => i.id),
        outletIds: [...picked],
      }),
    onSuccess: (res) => {
      toast.success(`Copied ${res.created} item${res.created === 1 ? '' : 's'} to ${picked.size} outlet${picked.size === 1 ? '' : 's'}`)
      invalidate()
      onOpenChange(false)
    },
    onError: (e) => toastApiError(e, 'Could not copy items'),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Copy {items.length} item{items.length === 1 ? '' : 's'} to outlets</DialogTitle>
          <DialogDescription>
            Duplicates (prices, recipes, images) are created in each picked outlet — modifier
            groups and price overrides stay unique to the originals.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-64 space-y-1.5 overflow-y-auto">
          {outlets.length === 0 ? (
            <p className="text-xs text-muted-foreground">No outlets available.</p>
          ) : (
            outlets.map((o) => {
              const sourceIds = new Set(items.map((i) => i.outletId))
              const isSource = sourceIds.has(o.id)
              return (
                <label
                  key={o.id}
                  className={cn(
                    'flex cursor-pointer items-center gap-2.5 rounded-lg border border-border px-3 py-2 text-xs transition-colors hover:bg-muted/50',
                    isSource && 'opacity-60',
                  )}
                >
                  <Checkbox
                    checked={picked.has(o.id)}
                    disabled={isSource}
                    onCheckedChange={(v) =>
                      setPicked((prev) => {
                        const next = new Set(prev)
                        if (v === true) next.add(o.id)
                        else next.delete(o.id)
                        return next
                      })
                    }
                  />
                  <span className="flex-1 font-medium">{o.name}</span>
                  {isSource ? <span className="text-[10px] text-muted-foreground">source outlet</span> : null}
                </label>
              )
            })
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={copy.isPending}>Cancel</Button>
          <Button
            onClick={() => copy.mutate()}
            disabled={copy.isPending || picked.size === 0}
            className="gap-1.5"
          >
            {copy.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Copy className="size-3.5" />}
            Copy ({picked.size})
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Set category dialog ───────────────────────────────────────

function CategoryDialog({
  open,
  onOpenChange,
  items,
  categoryStrings,
  pid,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  items: MenuItemDTO[]
  categoryStrings: string[]
  pid: string | undefined
}) {
  const invalidate = useMenuInvalidation(pid)
  const [value, setValue] = React.useState('')

  React.useEffect(() => {
    if (open) setValue('')
  }, [open])

  const save = useMutation({
    mutationFn: () => patchBulk(items.map((i) => i.id), { category: value.trim() || 'General' }),
    onSuccess: (res) => {
      toast.success(`${res.updated} item${res.updated === 1 ? '' : 's'} moved to "${value.trim() || 'General'}"`)
      invalidate()
      onOpenChange(false)
    },
    onError: (e) => toastApiError(e, 'Could not set the category'),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader>
          <DialogTitle>Set category</DialogTitle>
          <DialogDescription>
            Sets the plain category label used by the terminal grid and reports.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="mm-bulk-cat" className="text-xs">Category name</Label>
          <Input
            id="mm-bulk-cat"
            list="mm-bulk-cat-options"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="e.g. Starters"
            className="h-9 text-xs"
          />
          <datalist id="mm-bulk-cat-options">
            {categoryStrings.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          {categoryStrings.length > 0 ? (
            <div className="flex flex-wrap gap-1 pt-1">
              {categoryStrings.slice(0, 8).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setValue(c)}
                  className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-amber-100 hover:text-amber-900"
                >
                  {c}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !value.trim()} className="gap-1.5">
            {save.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <CheckSquare className="size-3.5" />}
            Apply to {items.length}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Adjust price dialog ───────────────────────────────────────

function PriceDialog({
  open,
  onOpenChange,
  items,
  pid,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  items: MenuItemDTO[]
  pid: string | undefined
}) {
  const invalidate = useMenuInvalidation(pid)
  const [pct, setPct] = React.useState('10')
  const [dir, setDir] = React.useState<'up' | 'down'>('up')
  const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null)

  React.useEffect(() => {
    if (open) {
      setPct('10')
      setDir('up')
      setProgress(null)
    }
  }, [open])

  const factor = (dir === 'up' ? 1 : -1) * (Math.abs(tolerantNumber(pct)) || 0) / 100
  const preview = items
    .slice(0, 3)
    .map((i) => ({ name: i.name, from: i.price, to: Math.max(0, Math.round(i.price * (1 + factor) * 100) / 100) }))

  async function apply() {
    const total = items.length
    let done = 0
    let failed = 0
    setProgress({ done: 0, total })
    try {
      for (const item of items) {
        const next = Math.max(0, Math.round(item.price * (1 + factor) * 100) / 100)
        try {
          await mmFetch(`/api/pos/menu?id=${item.id}`, 'PATCH', { price: next })
        } catch {
          failed++
        }
        done++
        setProgress({ done, total })
      }
      if (failed === 0) {
        toast.success(`Prices ${dir === 'up' ? 'raised' : 'lowered'} ${Math.abs(tolerantNumber(pct))}% for ${done} item${done === 1 ? '' : 's'}`)
      } else {
        toast.warning(`${done - failed} updated, ${failed} failed — see toast history or retry`)
      }
      invalidate()
      onOpenChange(false)
    } catch (e) {
      toastApiError(e, 'Price adjustment failed')
    } finally {
      setProgress(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Adjust price for {items.length} item{items.length === 1 ? '' : 's'}</DialogTitle>
          <DialogDescription>
            Each item&apos;s own price is scaled — a Rs 200 and a Rs 450 item both move by the
            percentage, never the same flat amount.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="mm-bulk-pct" className="text-xs">Percentage</Label>
              <Input inputMode="numeric"
                id="mm-bulk-pct"
                type="number"
                min={0}
                step="0.5"
                value={pct}
                onChange={(e) => setPct(e.target.value)}
                className="h-9 text-xs"
              />
            </div>
            <div className="flex items-end gap-1">
              <Button
                type="button"
                size="sm"
                variant={dir === 'up' ? 'default' : 'outline'}
                className="h-9 gap-1"
                onClick={() => setDir('up')}
              >
                <ArrowUpDown className="size-3 rotate-180" /> Raise
              </Button>
              <Button
                type="button"
                size="sm"
                variant={dir === 'down' ? 'default' : 'outline'}
                className="h-9 gap-1"
                onClick={() => setDir('down')}
              >
                <ArrowUpDown className="size-3" /> Lower
              </Button>
            </div>
          </div>
          {preview.length > 0 ? (
            <div className="rounded-lg bg-muted/50 p-2.5">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Preview
              </p>
              {preview.map((p) => (
                <p key={p.name} className="truncate text-[11px] text-muted-foreground">
                  {p.name}: <span className="font-medium text-foreground">{formatNPR(p.from, { noSuffix: true })}</span>
                  {' → '}
                  <span className="font-semibold text-amber-700 dark:text-amber-400">{formatNPR(p.to, { noSuffix: true })}</span>
                </p>
              ))}
              {items.length > 3 ? (
                <p className="mt-0.5 text-[10px] text-muted-foreground">+{items.length - 3} more…</p>
              ) : null}
            </div>
          ) : null}
          {progress ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> Updating {progress.done}/{progress.total}…
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={!!progress}>Cancel</Button>
          <Button onClick={() => void apply()} disabled={!!progress || !Number.isFinite(tolerantNumber(pct))} className="gap-1.5">
            {progress ? <Loader2 className="size-3.5 animate-spin" /> : <Percent className="size-3.5" />}
            Apply
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── The floating bar ──────────────────────────────────────────

export function BulkActionBar({
  items,
  outlets,
  categoryStrings,
  onClear,
  pid,
}: {
  items: MenuItemDTO[]
  outlets: OutletOption[]
  categoryStrings: string[]
  onClear: () => void
  pid: string | undefined
}) {
  const invalidate = useMenuInvalidation(pid)
  const [catOpen, setCatOpen] = React.useState(false)
  const [priceOpen, setPriceOpen] = React.useState(false)
  const [copyOpen, setCopyOpen] = React.useState(false)
  const [deleteOpen, setDeleteOpen] = React.useState(false)
  const [busy, setBusy] = React.useState(false)

  const ids = items.map((i) => i.id)

  const bulk = useMutation({
    mutationFn: async ({ patch, message }: { patch: Record<string, unknown>; message: string }) => {
      setBusy(true)
      const res = await patchBulk(ids, patch)
      return { res, message }
    },
    onSuccess: ({ res, message }) => {
      toast.success(`${message} — ${res.updated} item${res.updated === 1 ? '' : 's'} updated`)
      invalidate()
    },
    onError: (e) => toastApiError(e, 'Bulk update failed'),
    onSettled: () => setBusy(false),
  })

  async function doDelete() {
    setBusy(true)
    let deleted = 0
    let soft = 0
    let failed = 0
    for (const id of ids) {
      try {
        const res = await mmFetch<{ ok: boolean; softDeleted?: boolean }>(`/api/pos/menu?id=${id}`, 'DELETE')
        if (res.softDeleted) soft++
        else deleted++
      } catch {
        failed++
      }
    }
    setBusy(false)
    if (failed === 0 && soft === 0) {
      toast.success(`${deleted} item${deleted === 1 ? '' : 's'} deleted`)
    } else if (failed === 0) {
      toast.info(`${deleted} deleted · ${soft} with order history hidden instead (re-enable anytime)`)
    } else {
      toast.warning(`${deleted} deleted · ${soft} hidden · ${failed} failed`)
    }
    invalidate()
    setDeleteOpen(false)
    onClear()
  }

  if (items.length === 0) return null

  return (
    <>
      <div
        role="toolbar"
        aria-label="Bulk item actions"
        className="absolute inset-x-3 bottom-3 z-20 flex flex-wrap items-center gap-1.5 rounded-2xl border border-amber-300/60 bg-background/95 p-2 shadow-xl backdrop-blur dark:border-amber-500/30"
      >
        <span className="ml-1 mr-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {items.length} selected
        </span>

        <Button variant="outline" size="sm" className="h-7 gap-1 text-[11px]" onClick={() => setCatOpen(true)} disabled={busy}>
          <CheckSquare className="size-3" /> Set category
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-7 gap-1 text-[11px]" disabled={busy}>
              {items.every((i) => i.available) ? <Eye className="size-3" /> : <EyeOff className="size-3" />}
              Availability
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="text-xs">
            <DropdownMenuItem onClick={() => bulk.mutate({ patch: { available: true }, message: 'Shown' })}>
              <Eye className="size-3.5" /> Show on terminal
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => bulk.mutate({ patch: { available: false }, message: 'Hidden' })}>
              <EyeOff className="size-3.5" /> Hide from terminal
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <Button variant="outline" size="sm" className="h-7 gap-1 text-[11px]" onClick={() => setPriceOpen(true)} disabled={busy}>
          <Percent className="size-3" /> Price ±%
        </Button>

        <Button
          variant="outline"
          size="sm"
          className="h-7 gap-1 text-[11px] hover:border-rose-300 hover:text-rose-600"
          onClick={() => bulk.mutate({ patch: { isSoldOut: true }, message: 'Marked 86' })}
          disabled={busy}
        >
          <Ban className="size-3" /> 86 today
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1 text-[11px] text-muted-foreground"
          onClick={() => bulk.mutate({ patch: { isSoldOut: false }, message: '86 cleared' })}
          disabled={busy}
        >
          Clear 86
        </Button>

        <Button variant="outline" size="sm" className="h-7 gap-1 text-[11px]" onClick={() => setCopyOpen(true)} disabled={busy}>
          <Copy className="size-3" /> Copy to…
        </Button>

        <Button
          variant="outline"
          size="sm"
          className="h-7 gap-1 border-rose-300 text-[11px] text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/40"
          onClick={() => setDeleteOpen(true)}
          disabled={busy}
        >
          {busy ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />} Delete
        </Button>

        <Button
          variant="ghost"
          size="icon"
          className="ml-auto size-7"
          onClick={onClear}
          aria-label="Clear selection"
        >
          <X className="size-3.5" />
        </Button>
      </div>

      <CategoryDialog open={catOpen} onOpenChange={setCatOpen} items={items} categoryStrings={categoryStrings} pid={pid} />
      <PriceDialog open={priceOpen} onOpenChange={setPriceOpen} items={items} pid={pid} />
      <CopyDialog open={copyOpen} onOpenChange={setCopyOpen} items={items} outlets={outlets} pid={pid} />

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {items.length} item{items.length === 1 ? '' : 's'}?</AlertDialogTitle>
            <AlertDialogDescription>
              Items with order history are hidden (marked unavailable) instead of hard-deleted, so
              past bills stay intact. Everything else is permanently removed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="gap-1.5 bg-rose-600 text-white hover:bg-rose-700"
              onClick={(e) => {
                e.preventDefault()
                void doDelete()
              }}
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
              Delete {items.length}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
