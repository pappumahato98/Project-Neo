'use client'

/**
 * MenusPanel — Menu Manager left column.
 *
 * Master list of menus (name, type, outlet scope, version, publish state,
 * category/item counts) with per-menu actions: publish new version, edit,
 * view QR, activate/deactivate and delete. Selecting a menu drives the
 * middle column (categories + items).
 */

import * as React from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  BookOpen, Boxes, CheckCircle2, CircleDashed, Layers, Loader2, MoreVertical, Pencil,
  Plus, QrCode, Rocket, Store, Trash2, UtensilsCrossed,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { MenuDTO, MenuType } from '@/lib/pos-admin-types'
import { MENU_TYPE_LABEL } from '@/lib/pos-admin-types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { EmptyState } from '@/components/shared/states'
import {
  ALL_ITEMS_SCOPE, MENU_TYPE_LIST, mmFetch, OutletOption, scheduleSummary, toastApiError, useMenuInvalidation,
} from './menu-manager-lib'

// ─── New / Edit menu dialog ────────────────────────────────────

interface MenuFormState {
  name: string
  type: MenuType
  outletId: string
  description: string
  effectiveFrom: string
  effectiveTo: string
}

function toForm(menu: MenuDTO | null): MenuFormState {
  return {
    name: menu?.name ?? '',
    type: menu?.type ?? 'food',
    outletId: menu?.outletId ?? 'property',
    description: menu?.description ?? '',
    effectiveFrom: menu?.effectiveFrom ? menu.effectiveFrom.slice(0, 10) : '',
    effectiveTo: menu?.effectiveTo ? menu.effectiveTo.slice(0, 10) : '',
  }
}

function MenuFormDialog({
  open,
  onOpenChange,
  editing,
  outlets,
  pid,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  editing: MenuDTO | null
  outlets: OutletOption[]
  pid: string | undefined
}) {
  const invalidate = useMenuInvalidation(pid)
  const [form, setForm] = React.useState<MenuFormState>(toForm(editing))

  React.useEffect(() => {
    if (open) setForm(toForm(editing))
  }, [open, editing])

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        name: form.name.trim(),
        type: form.type,
        outletId: form.outletId === 'property' ? '' : form.outletId,
        description: form.description.trim(),
        effectiveFrom: form.effectiveFrom || null,
        effectiveTo: form.effectiveTo || null,
      }
      if (editing) {
        return mmFetch<{ menu: MenuDTO }>(`/api/pos/menus/${editing.id}`, 'PATCH', body)
      }
      return mmFetch<{ menu: MenuDTO }>('/api/pos/menus', 'POST', body)
    },
    onSuccess: (res) => {
      toast.success(editing ? `"${res.menu.name}" updated` : `"${res.menu.name}" created`)
      invalidate()
      onOpenChange(false)
    },
    onError: (e) => toastApiError(e, 'Could not save the menu'),
  })

  function submit() {
    if (!form.name.trim()) {
      toast.error('Give the menu a name')
      return
    }
    save.mutate()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit menu' : 'New menu'}</DialogTitle>
          <DialogDescription>
            {editing
              ? 'Update the menu basics. Publishing and QR live in the menu card menu.'
              : 'Create a menu — categories, items and a QR digital menu come next.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="mm-menu-name" className="text-xs">Menu name</Label>
            <Input
              id="mm-menu-name"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="e.g. A La Carte — Terrace"
              className="h-9 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Type</Label>
              <Select value={form.type} onValueChange={(v) => setForm((f) => ({ ...f, type: v as MenuType }))}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {MENU_TYPE_LIST.map((t) => (
                    <SelectItem key={t} value={t}>{MENU_TYPE_LABEL[t]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Outlet</Label>
              <Select value={form.outletId} onValueChange={(v) => setForm((f) => ({ ...f, outletId: v }))}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="property">Property-wide</SelectItem>
                  {outlets.map((o) => (
                    <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="mm-menu-desc" className="text-xs">Description</Label>
            <Textarea
              id="mm-menu-desc"
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Shown at the top of the QR digital menu"
              className="min-h-16 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="mm-menu-from" className="text-xs">Effective from</Label>
              <Input
                id="mm-menu-from"
                type="date"
                value={form.effectiveFrom}
                onChange={(e) => setForm((f) => ({ ...f, effectiveFrom: e.target.value }))}
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mm-menu-to" className="text-xs">Effective to</Label>
              <Input
                id="mm-menu-to"
                type="date"
                value={form.effectiveTo}
                onChange={(e) => setForm((f) => ({ ...f, effectiveTo: e.target.value }))}
                className="h-9 text-xs"
              />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>Cancel</Button>
          <Button onClick={submit} disabled={save.isPending} className="gap-1.5">
            {save.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
            {editing ? 'Save changes' : 'Create menu'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Menu card ─────────────────────────────────────────────────

function MenuCard({
  menu,
  selected,
  busy,
  onSelect,
  onEdit,
  onPublish,
  onToggleActive,
  onDelete,
  onOpenQr,
}: {
  menu: MenuDTO
  selected: boolean
  busy: boolean
  onSelect: () => void
  onEdit: () => void
  onPublish: () => void
  onToggleActive: () => void
  onDelete: () => void
  onOpenQr: () => void
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect()
        }
      }}
      aria-pressed={selected}
      className={cn(
        'group w-full cursor-pointer rounded-xl border p-3 text-left transition-colors',
        selected
          ? 'border-amber-400/70 bg-amber-50/60 ring-1 ring-amber-300/60 dark:border-amber-500/50 dark:bg-amber-950/20'
          : 'border-border bg-card hover:border-amber-300/60 hover:bg-muted/40',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold leading-tight">{menu.name}</p>
          <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-muted-foreground">
            <Store className="size-3 shrink-0" aria-hidden />
            {menu.outletName ?? 'Property-wide'}
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-6 shrink-0 opacity-60 transition-opacity group-hover:opacity-100 data-[state=open]:opacity-100"
              aria-label={`Actions for ${menu.name}`}
              onClick={(e) => e.stopPropagation()}
            >
              <MoreVertical className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="text-xs" onClick={(e) => e.stopPropagation()}>
            <DropdownMenuItem onClick={onPublish} disabled={busy}>
              <Rocket className="size-3.5" /> Publish new version
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onOpenQr}>
              <QrCode className="size-3.5" /> View QR
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onEdit}>
              <Pencil className="size-3.5" /> Edit details
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onToggleActive} disabled={busy}>
              <CircleDashed className="size-3.5" /> {menu.isActive ? 'Deactivate' : 'Activate'}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onDelete} disabled={busy} className="text-rose-600 focus:text-rose-600">
              <Trash2 className="size-3.5" /> Delete menu
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1">
        <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-medium">
          {MENU_TYPE_LABEL[menu.type]}
        </Badge>
        <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-medium">v{menu.version}</Badge>
        {menu.isActive ? (
          <Badge className="h-5 gap-1 bg-emerald-100 px-1.5 text-[10px] font-medium text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950 dark:text-emerald-300">
            <CheckCircle2 className="size-2.5" /> Active
          </Badge>
        ) : (
          <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-medium text-muted-foreground">
            Inactive
          </Badge>
        )}
      </div>

      <div className="mt-2 flex items-center gap-3 text-[10.5px] text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Layers className="size-3" aria-hidden /> {menu.categoryCount} cat{menu.categoryCount === 1 ? '' : 's'}
        </span>
        <span className="inline-flex items-center gap-1">
          <UtensilsCrossed className="size-3" aria-hidden /> {menu.itemCount} item{menu.itemCount === 1 ? '' : 's'}
        </span>
        {menu.publishedAt ? (
          <span className="ml-auto inline-flex items-center gap-1" title={new Date(menu.publishedAt).toLocaleString()}>
            pub {new Date(menu.publishedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
          </span>
        ) : (
          <span className="ml-auto italic">never published</span>
        )}
      </div>

      {scheduleSummary(menu.schedule) ? (
        <p className="mt-1.5 truncate rounded-md bg-muted/60 px-1.5 py-0.5 text-[10px] text-muted-foreground" title={scheduleSummary(menu.schedule)}>
          {scheduleSummary(menu.schedule)}
        </p>
      ) : null}
    </div>
  )
}

// ─── Panel ──────────────────────────────────────────────────────

// ─── Pinned "All Items" virtual scope ────────────────────────────

/** The virtual every-item scope row pinned above the menu cards — the
 *  default view so items without a menu link (or a property with no
 *  menus at all) are never hidden. */
function AllItemsRow({
  count,
  selected,
  onSelect,
}: {
  count: number
  selected: boolean
  onSelect: () => void
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect()
        }
      }}
      aria-pressed={selected}
      className={cn(
        'flex w-full cursor-pointer items-center gap-2 rounded-xl border p-3 text-left transition-colors',
        selected
          ? 'border-amber-400/70 bg-amber-50/60 ring-1 ring-amber-300/60 dark:border-amber-500/50 dark:bg-amber-950/20'
          : 'border-border bg-card hover:border-amber-300/60 hover:bg-muted/40',
      )}
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
        <Boxes className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold leading-tight">All Items</p>
        <p className="truncate text-[11px] text-muted-foreground">Every item, every outlet — including menu-less items</p>
      </div>
      <Badge variant="secondary" className="h-5 shrink-0 px-1.5 text-[10px] font-medium tabular-nums">
        {count} item{count === 1 ? '' : 's'}
      </Badge>
    </div>
  )
}

export function MenusPanel({
  menus,
  loading,
  selectedMenuId,
  onSelectMenu,
  allItemsCount,
  allSelected,
  outlets,
  pid,
  onOpenQr,
}: {
  menus: MenuDTO[]
  loading: boolean
  selectedMenuId: string | null
  onSelectMenu: (id: string) => void
  /** every item across outlets — the pinned scope row's badge */
  allItemsCount: number
  /** the pinned All Items scope is the active selection */
  allSelected: boolean
  outlets: OutletOption[]
  pid: string | undefined
  onOpenQr: (menu: MenuDTO) => void
}) {
  const invalidate = useMenuInvalidation(pid)
  const [formOpen, setFormOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<MenuDTO | null>(null)
  const [publishing, setPublishing] = React.useState<MenuDTO | null>(null)
  const [deleting, setDeleting] = React.useState<MenuDTO | null>(null)
  const [busyId, setBusyId] = React.useState<string | null>(null)

  const patchMenu = useMutation({
    mutationFn: async ({ menu, body, message }: { menu: MenuDTO; body: Record<string, unknown>; message: string }) => {
      setBusyId(menu.id)
      const res = await mmFetch<{ menu: MenuDTO }>(`/api/pos/menus/${menu.id}`, 'PATCH', body)
      return { res, message }
    },
    onSuccess: ({ res, message }) => {
      toast.success(message.replace('{v}', String(res.menu.version)))
      invalidate()
    },
    onError: (e) => toastApiError(e, 'Could not update the menu'),
    onSettled: () => setBusyId(null),
  })

  const deleteMenu = useMutation({
    mutationFn: async (menu: MenuDTO) => {
      setBusyId(menu.id)
      return mmFetch<{ ok: boolean }>(`/api/pos/menus/${menu.id}`, 'DELETE')
    },
    onSuccess: (_res, menu) => {
      toast.success(`"${menu.name}" deleted — its items were kept and unlinked`)
      invalidate()
      setDeleting(null)
    },
    onError: (e) => toastApiError(e, 'Could not delete the menu'),
    onSettled: () => setBusyId(null),
  })

  if (loading) {
    return (
      <div className="space-y-2 overflow-y-auto p-3" aria-busy="true">
        <Skeleton className="h-8 w-32" />
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-28 w-full rounded-xl" />
        ))}
      </div>
    )
  }

  if (menus.length === 0) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="border-b p-3">
          <Button size="sm" className="h-8 w-full gap-1.5 text-xs" onClick={() => { setEditing(null); setFormOpen(true) }}>
            <Plus className="size-3.5" /> New menu
          </Button>
        </div>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
          {/* the all-items scope stays pickable even with zero menus —
              otherwise the manager looked empty while items exist */}
          <AllItemsRow
            count={allItemsCount}
            selected={allSelected}
            onSelect={() => onSelectMenu(ALL_ITEMS_SCOPE)}
          />
          <div className="flex flex-1 items-center justify-center p-4">
            <EmptyState
              size="sm"
              icon={BookOpen}
              title="No menus yet"
              description="Create your first menu — then add categories, items and a QR digital menu."
            />
          </div>
        </div>
        {/* the form dialog must ALSO render in the empty branch — without it
            the very first "New menu" click set state but nothing opened */}
        <MenuFormDialog
          open={formOpen}
          onOpenChange={setFormOpen}
          editing={editing}
          outlets={outlets}
          pid={pid}
        />
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b p-3">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold text-muted-foreground">
            Menus <span className="font-normal">({menus.length})</span>
          </p>
          <Button
            size="sm"
            className="h-7 gap-1 text-[11px]"
            onClick={() => { setEditing(null); setFormOpen(true) }}
          >
            <Plus className="size-3" /> New menu
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {/* pinned every-item scope — the default view */}
        <AllItemsRow
          count={allItemsCount}
          selected={allSelected}
          onSelect={() => onSelectMenu(ALL_ITEMS_SCOPE)}
        />
        {menus.map((menu) => (
          <MenuCard
            key={menu.id}
            menu={menu}
            selected={menu.id === selectedMenuId}
            busy={busyId === menu.id}
            onSelect={() => onSelectMenu(menu.id)}
            onEdit={() => { setEditing(menu); setFormOpen(true) }}
            onPublish={() => setPublishing(menu)}
            onToggleActive={() =>
              patchMenu.mutate({
                menu,
                body: { isActive: !menu.isActive },
                message: `"${menu.name}" ${menu.isActive ? 'deactivated' : 'activated'}`,
              })
            }
            onDelete={() => setDeleting(menu)}
            onOpenQr={() => onOpenQr(menu)}
          />
        ))}
      </div>

      <MenuFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        editing={editing}
        outlets={outlets}
        pid={pid}
      />

      {/* publish confirm — shows the version bump */}
      <AlertDialog open={!!publishing} onOpenChange={(v) => !v && setPublishing(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Publish "{publishing?.name}"?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>
                Publishing stamps the menu with a new version —
                <span className="font-semibold text-foreground"> v{publishing?.version} → v{(publishing?.version ?? 0) + 1}</span> —
                and updates the published-at time. Guests scanning the QR instantly see the latest items and prices.
                {publishing?.itemCount ? (
                  <> It currently carries {publishing.itemCount} item{publishing.itemCount === 1 ? '' : 's'}.</>
                ) : null}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="gap-1.5 bg-amber-600 text-white hover:bg-amber-700"
              onClick={() => {
                if (publishing) {
                  patchMenu.mutate({
                    menu: publishing,
                    body: { action: 'publish' },
                    message: `"${publishing.name}" published as v{v}`,
                  })
                }
                setPublishing(null)
              }}
            >
              <Rocket className="size-3.5" /> Publish v{(publishing?.version ?? 0) + 1}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* delete confirm */}
      <AlertDialog open={!!deleting} onOpenChange={(v) => !v && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{deleting?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              The menu and its {deleting?.categoryCount ?? 0} categor{deleting?.categoryCount === 1 ? 'y' : 'ies'} are
              removed. Items are kept — they are simply unlinked. Revenue history stays untouched.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="gap-1.5 bg-rose-600 text-white hover:bg-rose-700"
              onClick={() => {
                if (deleting) deleteMenu.mutate(deleting)
              }}
            >
              <Trash2 className="size-3.5" /> Delete menu
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
