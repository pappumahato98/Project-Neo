'use client'

/**
 * MenuManagerView — enterprise menu manager (POS module).
 *
 * Three-column master layout (full height, internal scrolls):
 *   left  (~280px) menus list — drives the rest of the view
 *   middle         category tree + grouped item list + bulk operations
 *   right  (~400px) tabbed item editor (Basics/Pricing/Modifiers/Kitchen/Recipe)
 *
 * Top-right: QR Digital Menu console and a Reports mode (date range +
 * outlet-filtered menu performance). Below `lg` the columns collapse into
 * Menus / Items / Editor tabs (tablet-first). All writes invalidate both
 * ['pos', pid, 'menu-manager'] and ['pos', pid] so the terminal grid
 * refreshes too.
 */

import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeft, BarChart3, BookOpenText, CheckSquare, Pencil, Plus, QrCode, Search, UtensilsCrossed,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { apiFetch } from '@/lib/api'
import { usePropertyStore } from '@/lib/store'
import type { MenuCategoryDTO, MenuDTO, MenuItemDTO } from '@/lib/pos-admin-types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ErrorState } from '@/components/shared/states'
import {
  ALL_ITEMS_SCOPE, allCategoryIds, deriveOutlets, flattenCategoryTree, itemMatchesSearch, itemsInMenu,
  RecipeBrief, subtreeIds,
} from './menu-manager-lib'
import { MenusPanel } from './MenusPanel'
import { CategoryTree, type CategoryFilter } from './CategoryTree'
import { ItemsList, type ItemGroup } from './ItemsList'
import { BulkActionBar } from './BulkActionBar'
import { AddItemDialog } from './AddItemDialog'
import { ItemEditor, ItemEditorSkeleton } from './ItemEditor'
import { QrMenuDialog } from './QrMenuDialog'
import { MenuReports } from './MenuReports'

type MobileTab = 'menus' | 'items' | 'editor'

function findNode(roots: MenuCategoryDTO[], id: string): MenuCategoryDTO | null {
  for (const root of roots) {
    if (root.id === id) return root
    const child = findNode(root.children, id)
    if (child) return child
  }
  return null
}

export function MenuManagerView() {
  const pid = usePropertyStore((s) => s.activeProperty?.id)

  // ─── selection state ───────────────────────────────────────────
  const [selectedMenuId, setSelectedMenuId] = React.useState<string | null>(null)
  const [categoryFilter, setCategoryFilter] = React.useState<CategoryFilter>('all')
  const [search, setSearch] = React.useState('')
  const [bulkMode, setBulkMode] = React.useState(false)
  const [bulkIds, setBulkIds] = React.useState<Set<string>>(new Set())
  const [selectedItemId, setSelectedItemId] = React.useState<string | null>(null)
  const [addOpen, setAddOpen] = React.useState(false)
  const [qrOpen, setQrOpen] = React.useState(false)
  const [qrMenuId, setQrMenuId] = React.useState<string | null>(null)
  const [reportsMode, setReportsMode] = React.useState(false)
  const [mobileTab, setMobileTab] = React.useState<MobileTab>('menus')

  // ─── data ─────────────────────────────────────────────────────
  const menusQuery = useQuery({
    queryKey: ['pos', pid, 'menu-manager', 'menus'],
    queryFn: () => apiFetch<{ menus: MenuDTO[] }>('/api/pos/menus'),
    enabled: !!pid,
  })
  const itemsQuery = useQuery({
    queryKey: ['pos', pid, 'menu-manager', 'items'],
    queryFn: () => apiFetch<{ items: MenuItemDTO[] }>('/api/pos/menu'),
    enabled: !!pid,
  })
  const menus = React.useMemo(() => menusQuery.data?.menus ?? [], [menusQuery.data])
  const items = React.useMemo(() => itemsQuery.data?.items ?? [], [itemsQuery.data])

  const selectedMenu = React.useMemo(
    () => menus.find((m) => m.id === selectedMenuId) ?? null,
    [menus, selectedMenuId],
  )

  const categoriesQuery = useQuery({
    queryKey: ['pos', pid, 'menu-manager', 'categories', selectedMenuId],
    queryFn: () =>
      apiFetch<{ categories: MenuCategoryDTO[] }>(
        `/api/pos/menu/categories?menuId=${encodeURIComponent(selectedMenuId ?? '')}`,
      ),
    enabled: !!pid && !!selectedMenuId && selectedMenuId !== ALL_ITEMS_SCOPE,
  })
  const categories = React.useMemo(
    () => categoriesQuery.data?.categories ?? [],
    [categoriesQuery.data],
  )

  const recipesQuery = useQuery({
    queryKey: ['inventory-recipes', pid],
    queryFn: () => apiFetch<{ recipes: RecipeBrief[] }>('/api/inventory/recipes'),
    enabled: !!pid,
    staleTime: 30_000,
  })
  const recipes = React.useMemo(() => recipesQuery.data?.recipes ?? [], [recipesQuery.data])

  const outlets = React.useMemo(() => deriveOutlets(items, menus), [items, menus])

  // all-items scope — the virtual "every item in every outlet" view. The
  // default selection (and the fallback whenever nothing valid is picked)
  // so the manager never hides items that exist but are not linked to a
  // menu (a fresh property with 0 menus used to show a dead-empty list).
  const allItemsMode = selectedMenuId === ALL_ITEMS_SCOPE || selectedMenuId == null

  // ─── auto-selection effects ────────────────────────────────────
  React.useEffect(() => {
    const valid = selectedMenuId === ALL_ITEMS_SCOPE || menus.some((m) => m.id === selectedMenuId)
    if (!valid) {
      // default to the all-items scope — every item is visible on first
      // load; picking a menu card scopes the middle column as before
      setSelectedMenuId(ALL_ITEMS_SCOPE)
    }
  }, [menus, selectedMenuId])

  // Menu switch → reset the middle column filters + bulk selection.
  const prevMenuRef = React.useRef(selectedMenuId)
  React.useEffect(() => {
    if (prevMenuRef.current !== selectedMenuId) {
      prevMenuRef.current = selectedMenuId
      setCategoryFilter('all')
      setBulkIds(new Set())
    }
  }, [selectedMenuId])

  // ─── scoping & filtering ───────────────────────────────────────
  const categoryIds = React.useMemo(() => allCategoryIds(categories), [categories])
  const scopedItems = React.useMemo(
    () =>
      selectedMenuId === ALL_ITEMS_SCOPE
        ? items
        : itemsInMenu(items, selectedMenu, categoryIds),
    [items, selectedMenuId, selectedMenu, categoryIds],
  )

  const searched = React.useMemo(
    () => scopedItems.filter((it) => itemMatchesSearch(it, search)),
    [scopedItems, search],
  )

  const flatCats = React.useMemo(() => flattenCategoryTree(categories), [categories])
  const byId = React.useMemo(() => new Map(flatCats.map((f) => [f.node.id, f])), [flatCats])

  const uncategorizedItems = React.useMemo(
    () =>
      allItemsMode
        ? scopedItems.filter((it) => it.categoryId == null)
        : scopedItems.filter((it) => it.categoryId == null || !byId.has(it.categoryId)),
    [allItemsMode, scopedItems, byId],
  )

  /** Root category node of a category id (walks up the tree), or null. */
  const topAncestor = React.useCallback(
    (id: string): MenuCategoryDTO | null => {
      let current: MenuCategoryDTO | null = byId.get(id)?.node ?? null
      while (current) {
        const parentId: string | null = current.parentId
        if (!parentId) return current
        current = byId.get(parentId)?.node ?? null
      }
      return null
    },
    [byId],
  )

  /** Group items for the list: 'all' groups by top-level section; a node
   * with children groups by child; a leaf is a single flat group.
   * In the all-items scope the tree is empty, so items group by OUTLET. */
  const groups: ItemGroup[] = React.useMemo(() => {
    const sorter = (a: MenuItemDTO, b: MenuItemDTO) =>
      a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)

    if (allItemsMode) {
      if (categoryFilter === 'uncategorized') {
        return [{ key: 'uncategorized', label: 'Uncategorized', items: [...uncategorizedItems].sort(sorter) }]
      }
      const buckets = new Map<string, { key: string; label: string; items: MenuItemDTO[] }>()
      for (const item of searched) {
        const bucket =
          buckets.get(item.outletId) ?? { key: item.outletId, label: item.outletName || 'Outlet', items: [] }
        bucket.items.push(item)
        buckets.set(item.outletId, bucket)
      }
      return [...buckets.values()]
        .sort((a, b) => a.label.localeCompare(b.label))
        .map((g) => ({ ...g, items: [...g.items].sort(sorter) }))
    }

    if (categoryFilter === 'uncategorized') {
      return [{ key: 'uncategorized', label: 'Uncategorized', items: [...uncategorizedItems].sort(sorter) }]
    }

    if (categoryFilter === 'all') {
      const buckets = new Map<string, { label: string; order: number; items: MenuItemDTO[] }>()
      const uncategorized: MenuItemDTO[] = []
      for (const item of searched) {
        const top = item.categoryId != null ? topAncestor(item.categoryId) : null
        if (!top) {
          uncategorized.push(item)
          continue
        }
        const order = flatCats.findIndex((f) => f.node.id === top.id)
        const bucket = buckets.get(top.id) ?? { label: top.name, order, items: [] }
        bucket.items.push(item)
        buckets.set(top.id, bucket)
      }
      const out = [...buckets.entries()]
        .sort((a, b) => a[1].order - b[1].order)
        .map(([key, bucket]) => ({ key, label: bucket.label, items: bucket.items.sort(sorter) }))
      if (uncategorized.length > 0) {
        out.push({ key: 'uncategorized', label: 'Uncategorized', items: uncategorized.sort(sorter) })
      }
      return out
    }

    const node = findNode(categories, categoryFilter)
    if (!node) return []
    const ids = subtreeIds(node)
    const subtree = searched.filter((it) => it.categoryId != null && ids.has(it.categoryId))
    if (node.children.length === 0) {
      return [{ key: node.id, label: node.name, items: [...subtree].sort(sorter) }]
    }
    const childGroups: ItemGroup[] = []
    const direct = subtree.filter((it) => it.categoryId === node.id)
    if (direct.length > 0) {
      childGroups.push({ key: `${node.id}-direct`, label: node.name, items: direct.sort(sorter) })
    }
    for (const child of node.children) {
      const childIds = subtreeIds(child)
      const childItems = subtree.filter((it) => it.categoryId != null && childIds.has(it.categoryId))
      if (childItems.length > 0) {
        childGroups.push({ key: child.id, label: child.name, items: childItems.sort(sorter) })
      }
    }
    return childGroups
  }, [categoryFilter, categories, searched, flatCats, topAncestor, uncategorizedItems, allItemsMode])

  const selectedItem = React.useMemo(
    () => items.find((it) => it.id === selectedItemId) ?? null,
    [items, selectedItemId],
  )

  const outletItems = React.useMemo(
    () => (selectedItem ? items.filter((it) => it.outletId === selectedItem.outletId) : []),
    [items, selectedItem],
  )

  const bulkItems = React.useMemo(
    () => scopedItems.filter((it) => bulkIds.has(it.id)),
    [scopedItems, bulkIds],
  )

  const categoryStrings = React.useMemo(
    () => [...new Set(items.map((it) => it.category))].filter(Boolean).sort((a, b) => a.localeCompare(b)),
    [items],
  )

  function toggleBulkItem(item: MenuItemDTO, checked: boolean) {
    setBulkIds((prev) => {
      const next = new Set(prev)
      if (checked) next.add(item.id)
      else next.delete(item.id)
      return next
    })
  }

  function clearBulk() {
    setBulkIds(new Set())
  }

  // ─── error / loading (whole view) ──────────────────────────────
  if (menusQuery.isError) {
    return (
      <div className="flex h-full min-h-64 items-center justify-center p-6">
        <ErrorState
          message={(menusQuery.error as Error)?.message}
          onRetry={() => void menusQuery.refetch()}
          retryLabel="Reload menus"
          className="w-full max-w-md"
        />
      </div>
    )
  }

  const loading = menusQuery.isLoading || itemsQuery.isLoading

  // breadcrumb label for the active category filter
  const filterCrumb =
    categoryFilter === 'all'
      ? null
      : categoryFilter === 'uncategorized'
        ? 'Uncategorized'
        : byId.get(categoryFilter)?.path.join(' › ') ?? null

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400">
            <BookOpenText className="size-4" />
          </span>
          <div>
            <h2 className="text-sm font-bold leading-tight">Menu Manager</h2>
            <p className="text-[11px] text-muted-foreground">
              Menus, categories, items, modifiers, pricing and QR digital menus
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {reportsMode ? (
            <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs" onClick={() => setReportsMode(false)}>
              <ArrowLeft className="size-3.5" /> Back to menu builder
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => setReportsMode(true)}
              >
                <BarChart3 className="size-3.5" /> Reports
              </Button>
              <Button
                size="sm"
                className="h-8 gap-1.5 bg-amber-600 text-xs text-white hover:bg-amber-700"
                onClick={() => {
                  setQrMenuId(allItemsMode ? menus[0]?.id ?? null : selectedMenuId)
                  setQrOpen(true)
                }}
                disabled={menus.length === 0}
              >
                <QrCode className="size-3.5" /> QR Digital Menu
              </Button>
            </>
          )}
        </div>
      </div>

      {reportsMode ? (
        <MenuReports outlets={outlets} pid={pid} />
      ) : (
        <>
          {/* mobile / tablet tabs */}
          <Tabs
            value={mobileTab}
            onValueChange={(v) => setMobileTab(v as MobileTab)}
            className="shrink-0 lg:hidden"
          >
            <TabsList className="grid h-9 w-full grid-cols-3">
              <TabsTrigger value="menus" className="gap-1 text-xs">
                <BookOpenText className="size-3.5" /> Menus
              </TabsTrigger>
              <TabsTrigger value="items" className="gap-1 text-xs">
                <UtensilsCrossed className="size-3.5" /> Items
              </TabsTrigger>
              <TabsTrigger value="editor" className="gap-1 text-xs">
                <Pencil className="size-3.5" /> Editor
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {/* 3-column master layout (grid on lg, single tab on mobile) */}
          <div className="flex min-h-0 flex-1 flex-col gap-3 lg:grid lg:grid-cols-[280px_minmax(0,1fr)_minmax(0,400px)]">
            {/* left — menus */}
            <section
              aria-label="Menus"
              className={cn(
                'min-h-0 flex-1 flex-col overflow-hidden rounded-2xl bg-card shadow-sm',
                mobileTab === 'menus' ? 'flex' : 'hidden',
                'lg:flex',
              )}
            >
              <MenusPanel
                menus={menus}
                loading={loading}
                selectedMenuId={selectedMenuId}
                onSelectMenu={setSelectedMenuId}
                allItemsCount={items.length}
                allSelected={allItemsMode}
                outlets={outlets}
                pid={pid}
                onOpenQr={(menu) => {
                  setQrMenuId(menu.id)
                  setQrOpen(true)
                }}
              />
            </section>

            {/* middle — categories + items */}
            <section
              aria-label="Categories and items"
              className={cn(
                'relative min-h-0 flex-1 flex-col overflow-hidden rounded-2xl bg-card shadow-sm',
                mobileTab === 'items' ? 'flex' : 'hidden',
                'lg:flex',
              )}
            >
              {/* top bar */}
              <div className="shrink-0 space-y-2 border-b p-2.5">
                <div className="flex items-center gap-1.5">
                  <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search items — name, SKU, POS code…"
                      aria-label="Search items"
                      className="h-8 pl-8 text-xs"
                    />
                  </div>
                  <Button
                    size="sm"
                    variant={bulkMode ? 'default' : 'outline'}
                    className={cn('h-8 gap-1 text-xs', bulkMode && 'bg-amber-600 hover:bg-amber-700')}
                    onClick={() => {
                      setBulkMode((v) => !v)
                      setBulkIds(new Set())
                    }}
                    aria-pressed={bulkMode}
                  >
                    <CheckSquare className="size-3.5" />
                    <span className="hidden sm:inline">{bulkMode ? 'Bulk on' : 'Bulk'}</span>
                  </Button>
                  <Button
                    size="sm"
                    className="h-8 gap-1 text-xs"
                    onClick={() => setAddOpen(true)}
                    disabled={outlets.length === 0}
                  >
                    <Plus className="size-3.5" />
                    <span className="hidden sm:inline">Add item</span>
                    <span className="sm:hidden">Item</span>
                  </Button>
                </div>
                {filterCrumb ? (
                  <button
                    type="button"
                    onClick={() => setCategoryFilter('all')}
                    className="inline-flex max-w-full items-center gap-1 truncate rounded-full bg-amber-100 px-2.5 py-1 text-[10.5px] font-medium text-amber-900 transition-colors hover:bg-amber-200 dark:bg-amber-950/60 dark:text-amber-200 dark:hover:bg-amber-900/60"
                    aria-label="Clear category filter"
                  >
                    {filterCrumb}
                    <span aria-hidden>×</span>
                  </button>
                ) : null}
                {bulkMode && bulkIds.size > 0 ? (
                  <p className="text-[10.5px] text-muted-foreground">
                    {bulkIds.size} item{bulkIds.size === 1 ? '' : 's'} ticked — use the bar below the list.
                  </p>
                ) : null}
              </div>

              {/* category tree */}
              <div className="max-h-56 shrink-0 overflow-hidden border-b">
                <CategoryTree
                  categories={categories}
                  loading={categoriesQuery.isLoading}
                  menuName={allItemsMode ? 'All items — every outlet' : selectedMenu?.name ?? ''}
                  selected={categoryFilter}
                  onSelect={setCategoryFilter}
                  allCount={scopedItems.length}
                  uncategorizedCount={uncategorizedItems.length}
                  pid={pid}
                />
              </div>

              {/* items */}
              <div className="min-h-0 flex-1 overflow-y-auto">
                {itemsQuery.isError ? (
                  <div className="p-3">
                    <ErrorState
                      message={(itemsQuery.error as Error)?.message}
                      onRetry={() => void itemsQuery.refetch()}
                      retryLabel="Reload items"
                    />
                  </div>
                ) : (
                  <ItemsList
                    groups={groups}
                    loading={loading || (!allItemsMode && !!selectedMenuId && categoriesQuery.isLoading)}
                    noMenuSelected={!allItemsMode && !selectedMenu && !loading}
                    bulkMode={bulkMode}
                    selectedIds={bulkIds}
                    onToggleBulk={toggleBulkItem}
                    selectedItemId={selectedItemId}
                    onSelectItem={(id) => {
                      setSelectedItemId(id)
                      setMobileTab('editor')
                    }}
                    pid={pid}
                  />
                )}
              </div>

              {/* bulk floating bar */}
              {bulkMode && bulkItems.length > 0 ? (
                <BulkActionBar
                  items={bulkItems}
                  outlets={outlets}
                  categoryStrings={categoryStrings}
                  onClear={clearBulk}
                  pid={pid}
                />
              ) : null}
            </section>

            {/* right — item editor */}
            <section
              aria-label="Item editor"
              className={cn(
                'min-h-0 flex-1 flex-col overflow-hidden rounded-2xl bg-card shadow-sm',
                mobileTab === 'editor' ? 'flex' : 'hidden',
                'lg:flex',
              )}
            >
              {itemsQuery.isLoading ? (
                <ItemEditorSkeleton />
              ) : (
                <ItemEditor
                  key={selectedItem?.id ?? 'none'}
                  item={selectedItem}
                  menus={menus}
                  outlets={outlets}
                  outletItems={outletItems}
                  recipes={recipes}
                  pid={pid}
                />
              )}
            </section>
          </div>
        </>
      )}

      <QrMenuDialog
        open={qrOpen}
        onOpenChange={setQrOpen}
        menus={menus}
        initialMenuId={qrMenuId}
        pid={pid}
      />

      <AddItemDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        outlets={outlets}
        menus={menus}
        categories={categories}
        defaultMenuId={allItemsMode ? null : selectedMenuId}
        defaultOutletId={selectedMenu?.outletId ?? outlets[0]?.id ?? null}
        categoryStrings={categoryStrings}
        pid={pid}
        onCreated={(item) => {
          setSelectedItemId(item.id)
          setMobileTab('editor')
        }}
      />
    </div>
  )
}
