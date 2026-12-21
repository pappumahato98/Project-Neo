'use client'

/**
 * CategoryTree — Menu Manager middle column, tree half.
 *
 * Collapsible category tree for the selected menu with live item counts,
 * virtual "All items" / "Uncategorized" nodes and per-node actions
 * (rename/edit, add subcategory, delete with subtree confirm).
 */

import * as React from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  ChevronDown, ChevronRight, FolderTree, LayoutList, ListTree, Loader2,
  MoreVertical, Pencil, Plus, CircleHelp, Trash2,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { MenuCategoryDTO } from '@/lib/pos-admin-types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  CATEGORY_ICON_KEYS, categoryIconElement, flattenCategoryTree, mmFetch, toastApiError, useMenuInvalidation,
} from './menu-manager-lib'

export type CategoryFilter = 'all' | 'uncategorized' | string

// ─── Category add/edit dialog ───────────────────────────────────

interface CatFormState {
  name: string
  nameNp: string
  parentId: string
  iconKey: string
  sortOrder: string
}

function CategoryFormDialog({
  open,
  onOpenChange,
  menuName,
  categories,
  editing,
  presetParentId,
  pid,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  menuName: string
  categories: MenuCategoryDTO[]
  /** When set, creating a subcategory under this node. */
  editing: MenuCategoryDTO | null
  presetParentId: string | null
  pid: string | undefined
}) {
  const invalidate = useMenuInvalidation(pid)
  const menuId = categories[0]?.menuId ?? ''
  const [form, setForm] = React.useState<CatFormState>({
    name: '', nameNp: '', parentId: 'none', iconKey: 'none', sortOrder: '0',
  })

  React.useEffect(() => {
    if (!open) return
    if (editing) {
      setForm({
        name: editing.name,
        nameNp: editing.nameNp ?? '',
        parentId: editing.parentId ?? 'none',
        iconKey: editing.iconKey ?? 'none',
        sortOrder: String(editing.sortOrder),
      })
    } else {
      setForm({
        name: '',
        nameNp: '',
        parentId: presetParentId ?? 'none',
        iconKey: 'none',
        sortOrder: '0',
      })
    }
  }, [open, editing, presetParentId])

  const flat = React.useMemo(() => flattenCategoryTree(categories), [categories])
  const parentOptions = flat.filter((f) => f.node.id !== editing?.id)

  const save = useMutation({
    mutationFn: async () => {
      const shared = {
        name: form.name.trim(),
        nameNp: form.nameNp.trim(),
        iconKey: form.iconKey === 'none' ? '' : form.iconKey,
        sortOrder: Number(form.sortOrder) || 0,
      }
      if (editing) {
        const body = { ...shared, parentId: form.parentId === 'none' ? '' : form.parentId }
        return mmFetch<{ category: MenuCategoryDTO }>(`/api/pos/menu/categories?id=${editing.id}`, 'PATCH', body)
      }
      const body = { ...shared, menuId, parentId: form.parentId === 'none' ? '' : form.parentId }
      return mmFetch<{ category: MenuCategoryDTO }>('/api/pos/menu/categories', 'POST', body)
    },
    onSuccess: (res) => {
      toast.success(editing ? `"${res.category.name}" updated` : `"${res.category.name}" added to ${menuName}`)
      invalidate()
      onOpenChange(false)
    },
    onError: (e) => toastApiError(e, 'Could not save the category'),
  })

  function submit() {
    if (!form.name.trim()) {
      toast.error('Give the category a name')
      return
    }
    save.mutate()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit category' : presetParentId ? 'Add subcategory' : 'Add category'}</DialogTitle>
          <DialogDescription>
            {editing ? 'Rename, re-parent or re-order the category.' : `New section in "${menuName}".`}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-[1fr_1fr] gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="mm-cat-name" className="text-xs">Name</Label>
              <Input
                id="mm-cat-name"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Starters"
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mm-cat-np" className="text-xs">Nepali name</Label>
              <Input
                id="mm-cat-np"
                value={form.nameNp}
                onChange={(e) => setForm((f) => ({ ...f, nameNp: e.target.value }))}
                placeholder="स्टार्टर"
                className="h-9 text-xs"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Parent (subcategory of)</Label>
            <Select value={form.parentId} onValueChange={(v) => setForm((f) => ({ ...f, parentId: v }))}>
              <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Top level</SelectItem>
                {parentOptions.map((f) => (
                  <SelectItem key={f.node.id} value={f.node.id}>
                    {f.path.join(' › ')}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Icon</Label>
              <Select value={form.iconKey} onValueChange={(v) => setForm((f) => ({ ...f, iconKey: v }))}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent className="max-h-64">
                  <SelectItem value="none">Default folder</SelectItem>
                  {CATEGORY_ICON_KEYS.map((key) => (
                    <SelectItem key={key} value={key}>
                      <span className="inline-flex items-center gap-1.5">
                        {categoryIconElement(key, 'size-3.5')} {key}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mm-cat-sort" className="text-xs">Sort order</Label>
              <Input inputMode="numeric"
                id="mm-cat-sort"
                type="number"
                value={form.sortOrder}
                onChange={(e) => setForm((f) => ({ ...f, sortOrder: e.target.value }))}
                className="h-9 text-xs"
              />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>Cancel</Button>
          <Button onClick={submit} disabled={save.isPending} className="gap-1.5">
            {save.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
            {editing ? 'Save' : 'Add'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Tree node ──────────────────────────────────────────────────

function TreeNode({
  flat,
  childCount,
  selectedId,
  expanded,
  onToggle,
  onSelect,
  onEdit,
  onAddSub,
  onDelete,
}: {
  flat: { node: MenuCategoryDTO; depth: number; path: string[] }
  childCount: number
  selectedId: CategoryFilter
  expanded: Set<string>
  onToggle: (id: string) => void
  onSelect: (id: string) => void
  onEdit: (node: MenuCategoryDTO) => void
  onAddSub: (parentId: string) => void
  onDelete: (node: MenuCategoryDTO) => void
}) {
  const { node, depth } = flat
  const hasChildren = node.children.length > 0
  const isOpen = expanded.has(node.id)
  const selected = selectedId === node.id

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        style={{ paddingLeft: `${depth * 14}px` }}
        onClick={() => onSelect(node.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onSelect(node.id)
          }
        }}
        aria-pressed={selected}
        className={cn(
          'group flex w-full cursor-pointer items-center gap-1 rounded-lg py-1.5 pr-1.5 text-xs transition-colors',
          selected ? 'bg-amber-100 font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200' : 'hover:bg-muted/70',
        )}
      >
        {hasChildren ? (
          <button
            type="button"
            aria-label={isOpen ? `Collapse ${node.name}` : `Expand ${node.name}`}
            aria-expanded={isOpen}
            onClick={(e) => { e.stopPropagation(); onToggle(node.id) }}
            className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
          >
            {isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </button>
        ) : (
          <span className="w-[18px] shrink-0" aria-hidden />
        )}
        {categoryIconElement(node.iconKey, 'size-3.5 shrink-0 text-muted-foreground')}
        <span className="min-w-0 flex-1 truncate">{node.name}</span>
        {!node.isActive ? (
          <Badge variant="secondary" className="h-4 px-1 text-[9px] italic">off</Badge>
        ) : null}
        <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">{childCount}</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 data-[state=open]:opacity-100"
              aria-label={`Actions for ${node.name}`}
              onClick={(e) => e.stopPropagation()}
            >
              <MoreVertical className="size-3" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="text-xs" onClick={(e) => e.stopPropagation()}>
            <DropdownMenuItem onClick={() => onEdit(node)}>
              <Pencil className="size-3.5" /> Edit / rename
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onAddSub(node.id)}>
              <Plus className="size-3.5" /> Add subcategory
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onDelete(node)} className="text-rose-600 focus:text-rose-600">
              <Trash2 className="size-3.5" /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {hasChildren && isOpen ? (
        <div>
          {node.children.map((child) => (
            <TreeNode
              key={child.id}
              flat={{ node: child, depth: depth + 1, path: [...flat.path, child.name] }}
              childCount={child.itemCount}
              selectedId={selectedId}
              expanded={expanded}
              onToggle={onToggle}
              onSelect={onSelect}
              onEdit={onEdit}
              onAddSub={onAddSub}
              onDelete={onDelete}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

// ─── Panel ──────────────────────────────────────────────────────

export function CategoryTree({
  categories,
  loading,
  menuName,
  selected,
  onSelect,
  allCount,
  uncategorizedCount,
  pid,
}: {
  categories: MenuCategoryDTO[]
  loading: boolean
  menuName: string
  selected: CategoryFilter
  onSelect: (id: CategoryFilter) => void
  allCount: number
  uncategorizedCount: number
  pid: string | undefined
}) {
  const invalidate = useMenuInvalidation(pid)
  const [formOpen, setFormOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<MenuCategoryDTO | null>(null)
  const [presetParent, setPresetParent] = React.useState<string | null>(null)
  const [deleting, setDeleting] = React.useState<MenuCategoryDTO | null>(null)
  const [expanded, setExpanded] = React.useState<Set<string>>(new Set())

  // auto-expand roots when categories load, and re-expand when the tree
  // switches to another menu (selected menu changed upstream)
  const treeMenuId = categories[0]?.menuId ?? null
  const expandedForMenuRef = React.useRef<string | null>(null)
  React.useEffect(() => {
    if (categories.length === 0) return
    if (expandedForMenuRef.current !== treeMenuId) {
      expandedForMenuRef.current = treeMenuId
      setExpanded(new Set(categories.map((c) => c.id)))
    }
  }, [categories, treeMenuId])

  const remove = useMutation({
    mutationFn: async (node: MenuCategoryDTO) => mmFetch<{ ok: boolean }>(`/api/pos/menu/categories?id=${node.id}`, 'DELETE'),
    onSuccess: () => {
      toast.success(`"${deleting?.name}" deleted — its items were unlinked, not deleted`)
      invalidate()
      setDeleting(null)
      if (selected !== 'all' && selected !== 'uncategorized') onSelect('all')
    },
    onError: (e) => toastApiError(e, 'Could not delete the category'),
  })

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const virtualRow = (id: CategoryFilter, icon: React.ComponentType<{ className?: string }>, label: string, count: number, muted?: boolean) => {
    const active = selected === id
    return (
      <button
        key={id}
        type="button"
        onClick={() => onSelect(id)}
        aria-pressed={active}
        className={cn(
          'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs transition-colors',
          active ? 'bg-amber-100 font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200' : 'hover:bg-muted/70',
        )}
      >
        {(() => {
          const VIcon = icon
          return (
            <VIcon
              className={cn('size-3.5 shrink-0', muted ? 'text-muted-foreground/70' : 'text-muted-foreground')}
              aria-hidden
            />
          )
        })()}
        <span className="min-w-0 flex-1 truncate text-left">{label}</span>
        <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">{count}</span>
      </button>
    )
  }

  if (loading) {
    return (
      <div className="space-y-2 p-2" aria-busy="true">
        <Skeleton className="h-6 w-40" />
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-6 w-full" style={{ marginLeft: `${(i % 3) * 12}px` }} />
        ))}
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between px-2 pb-1 pt-2">
        <p className="flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
          <FolderTree className="size-3.5" /> Categories · {menuName}
        </p>
        <Button
          size="sm"
          variant="outline"
          className="h-6 gap-1 px-2 text-[11px]"
          onClick={() => { setEditing(null); setPresetParent(null); setFormOpen(true) }}
        >
          <Plus className="size-3" /> Add
        </Button>
      </div>

      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1 pb-2">
        {virtualRow('all', LayoutList, 'All items', allCount)}
        {categories.length > 0 ? (
          <>
            <div className="flex items-center gap-1.5 px-2 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/80">
              <ListTree className="size-3" aria-hidden /> Menu sections
            </div>
            {categories.map((root) => (
              <TreeNode
                key={root.id}
                flat={{ node: root, depth: 0, path: [root.name] }}
                childCount={root.itemCount}
                selectedId={selected}
                expanded={expanded}
                onToggle={toggle}
                onSelect={onSelect}
                onEdit={(node) => { setEditing(node); setPresetParent(null); setFormOpen(true) }}
                onAddSub={(parentId) => { setEditing(null); setPresetParent(parentId); setFormOpen(true) }}
                onDelete={setDeleting}
              />
            ))}
            {virtualRow('uncategorized', CircleHelp, 'Uncategorized', uncategorizedCount, true)}
          </>
        ) : (
          <div className="px-2 py-3">
            <p className="rounded-lg border border-dashed border-border p-2.5 text-[11px] text-muted-foreground">
              No categories in this menu yet — add the first section, or items will fall under Uncategorized.
            </p>
          </div>
        )}
      </div>

      <CategoryFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        menuName={menuName}
        categories={categories}
        editing={editing}
        presetParentId={presetParent}
        pid={pid}
      />

      <AlertDialog open={!!deleting} onOpenChange={(v) => !v && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{deleting?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes the category{deleting && deleting.children.length > 0
                ? ` and its ${deleting.children.length} subcategor${deleting.children.length === 1 ? 'y' : 'ies'}`
                : ''}
              . Items are kept — they just move to Uncategorized. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="gap-1.5 bg-rose-600 text-white hover:bg-rose-700"
              onClick={() => {
                if (deleting) remove.mutate(deleting)
              }}
            >
              <Trash2 className="size-3.5" /> Delete category
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
