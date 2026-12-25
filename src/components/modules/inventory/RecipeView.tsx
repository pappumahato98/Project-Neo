'use client'

import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  ChefHat, Search, Plus, Pencil, Trash2, DollarSign, Package,
  Calculator, X, UtensilsCrossed, GlassWater, Sparkles,
} from 'lucide-react'
import { formatNPR, cn } from '@/lib/utils'
import {
  FilterChip, ClearFiltersButton, ExportButton, useDebounced,
} from './inventory-table'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState, NoResultsState, FieldError } from '@/components/shared/states'

// ── Types ────────────────────────────────────────────────────
interface InventoryItemBrief {
  id: string
  name: string
  unit: string
  unitCost: number
  category: string
  currentStock: number
}

interface IngredientInfo {
  id: string
  inventoryItemId: string
  inventoryItem: InventoryItemBrief
  quantity: number
  unit: string | null
  notes: string | null
}

interface OutletBrief {
  id: string
  name: string
  code: string
}

/** Menu items linked to a recipe (GET /api/inventory/recipes → menuItems). */
interface RecipeMenuItemBrief {
  id: string
  name: string
  price: number
  outlet: { name: string } | null
}

/** Outlet menu item row (GET /api/pos/menu) — for the link-menu-item action. */
interface MenuBrief {
  id: string
  name: string
  price: number
  outletId: string
  recipeId: string | null
}

interface RecipeData {
  id: string
  name: string
  category: string | null
  outletId: string | null
  outlet: OutletBrief | null
  servings: number
  instructions: string | null
  isActive: boolean
  createdAt: string
  updatedAt: string
  ingredients: IngredientInfo[]
  totalCost: number
  costPerServing: number
  menuItems?: RecipeMenuItemBrief[]
}

// ── Constants ────────────────────────────────────────────────
const CATEGORIES = [
  { value: 'food', label: 'Food', icon: UtensilsCrossed },
  { value: 'beverage', label: 'Beverage', icon: GlassWater },
  { value: 'housekeeping', label: 'Housekeeping', icon: Sparkles },
]

// ── Form ingredient row ──────────────────────────────────────
interface FormIngredient {
  inventoryItemId: string
  quantity: number
  unit: string
  notes: string
}

// ── Link-menu-item select (per recipe card) ──────────────────
/** Action select: choosing an option immediately PATCHes the menu item's
 *  recipe link. Controlled with a blank value so it always shows the
 *  "Link menu item…" placeholder after firing (no per-card state leakage). */
function LinkMenuSelect({
  menuItems,
  recipeId,
  disabled,
  onLink,
}: {
  menuItems: MenuBrief[]
  recipeId: string
  disabled: boolean
  onLink: (item: MenuBrief) => void
}) {
  const [value, setValue] = useState('')
  return (
    <div onClick={e => e.stopPropagation()}>
      <Select
        value={value}
        onValueChange={(v) => {
          const item = menuItems.find(m => m.id === v)
          if (item) onLink(item)
          setValue('')
        }}
      >
        <SelectTrigger className="text-xs h-7 w-[160px]" disabled={disabled}>
          <SelectValue placeholder="Link menu item…" />
        </SelectTrigger>
        <SelectContent>
          {menuItems.length === 0 ? (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">No menu items</p>
          ) : (
            menuItems.map(m => (
              <SelectItem key={m.id} value={m.id}>
                {m.name} — Rs {m.price}
                {m.recipeId && m.recipeId !== recipeId ? ' · linked' : ''}
              </SelectItem>
            ))
          )}
        </SelectContent>
      </Select>
    </div>
  )
}

// ── Component ────────────────────────────────────────────────
export function RecipeView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const queryClient = useQueryClient()

  // Filters (search is debounced — no query per keystroke)
  const [searchInput, setSearchInput] = useState('')
  const search = useDebounced(searchInput, 300)
  const [categoryFilter, setCategoryFilter] = useState('')
  const [outletFilter, setOutletFilter] = useState('')
  const [activeFilter, setActiveFilter] = useState('')
  const [sortMode, setSortMode] = useState('name')

  // Dialog state
  const [createOpen, setCreateOpen] = useState(false)
  const [editRecipe, setEditRecipe] = useState<RecipeData | null>(null)
  const [deleteRecipe, setDeleteRecipe] = useState<RecipeData | null>(null)
  const [viewRecipe, setViewRecipe] = useState<RecipeData | null>(null)

  // Form state
  const [formName, setFormName] = useState('')
  const [formCategory, setFormCategory] = useState('')
  const [formOutletId, setFormOutletId] = useState('')
  const [formServings, setFormServings] = useState(1)
  const [formInstructions, setFormInstructions] = useState('')
  const [formIsActive, setFormIsActive] = useState(true)
  const [formIngredients, setFormIngredients] = useState<FormIngredient[]>([])
  // ⑨ live form validation — track touched fields
  const [nameTouched, setNameTouched] = useState(false)
  const [ingredientsTouched, setIngredientsTouched] = useState(false)

  // Query recipes
  const queryParams = new URLSearchParams()
  if (search) queryParams.set('search', search)
  if (categoryFilter) queryParams.set('category', categoryFilter)
  if (outletFilter) queryParams.set('outletId', outletFilter)
  if (activeFilter) queryParams.set('isActive', activeFilter === 'active')

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['recipes', pid, search, categoryFilter, outletFilter, activeFilter],
    queryFn: () => apiFetch<{ recipes: RecipeData[]; outlets: OutletBrief[] }>(`/api/inventory/recipes?${queryParams.toString()}`),
  })

  // Query inventory items for ingredient selection
  const { data: inventoryData } = useQuery({
    queryKey: ['inventory-items-for-recipes', pid],
    queryFn: async () => {
      const json = await apiFetch<Record<string, unknown>>('/api/inventory?pageSize=200')
      return (json.items ?? json ?? []) as InventoryItemBrief[]
    },
  })

  // Query POS menu items (all outlets) for the "Link menu item" action
  const { data: menuData } = useQuery({
    queryKey: ['pos', pid, 'menu'],
    queryFn: () => apiFetch<{ items: MenuBrief[] }>('/api/pos/menu'),
    enabled: !!pid,
  })
  const menuItems = menuData?.items ?? []

  const inventoryItems = useMemo(() => inventoryData ?? [], [inventoryData])
  const recipes = useMemo(() => data?.recipes ?? [], [data])
  const outlets = useMemo(() => data?.outlets ?? [], [data])

  // Card-grid sorting (server always returns name asc — the sort select is
  // the user's override: cost per serving, portions makeable, ingredients)
  const sortedRecipes = useMemo(() => {
    const arr = [...recipes]
    switch (sortMode) {
      case 'cost-desc': return arr.sort((a, b) => b.costPerServing - a.costPerServing)
      case 'cost-asc': return arr.sort((a, b) => a.costPerServing - b.costPerServing)
      case 'total-desc': return arr.sort((a, b) => b.totalCost - a.totalCost)
      case 'servings-desc': return arr.sort((a, b) => b.servings - a.servings)
      case 'ingredients-desc': return arr.sort((a, b) => b.ingredients.length - a.ingredients.length)
      default: return arr // name asc (server default)
    }
  }, [recipes, sortMode])

  // ⑨ computed form errors (live inline validation)
  const recipeNameError = !formName.trim() ? 'Recipe name is required' : undefined
  const ingredientsError = formIngredients.length === 0
    ? 'At least one ingredient is required'
    : formIngredients.some(ing => !ing.inventoryItemId || ing.quantity <= 0)
      ? 'Every ingredient needs an inventory item and a quantity greater than 0'
      : undefined
  const recipeFormHasErrors = !!recipeNameError || !!ingredientsError

  // Create mutation
  const createMutation = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      return apiFetch('/api/inventory/recipes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    },
    onSuccess: () => {
      toast.success('Recipe created successfully')
      queryClient.invalidateQueries({ queryKey: ['recipes', pid] })
      closeForm()
    },
    onError: () => toast.error('Failed to create recipe'),
  })

  // Update mutation
  const updateMutation = useMutation({
    mutationFn: async ({ id, ...payload }: Record<string, unknown>) => {
      return apiFetch(`/api/inventory/recipes/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    },
    onSuccess: () => {
      toast.success('Recipe updated successfully')
      queryClient.invalidateQueries({ queryKey: ['recipes', pid] })
      closeForm()
    },
    onError: () => toast.error('Failed to update recipe'),
  })

  // Delete mutation
  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/inventory/recipes/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Recipe deleted successfully')
      queryClient.invalidateQueries({ queryKey: ['recipes', pid] })
      setDeleteRecipe(null)
    },
    onError: () => toast.error('Failed to delete recipe'),
  })

  // Link a menu item to a recipe (PATCH /api/pos/menu → recipeId)
  const linkMutation = useMutation({
    mutationFn: async ({ item, recipeId }: { item: MenuBrief; recipeId: string }) => {
      return apiFetch(`/api/pos/menu?id=${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipeId }),
      })
    },
    onSuccess: (_res, vars) => {
      toast.success(`Recipe linked to ${vars.item.name}`)
      queryClient.invalidateQueries({ queryKey: ['recipes', pid] })
      queryClient.invalidateQueries({ queryKey: ['pos', pid] })
      queryClient.invalidateQueries({ queryKey: ['inventory-recipes', pid] })
    },
    onError: () => toast.error('Failed to link menu item'),
  })

  // ── Form helpers ────────────────────────────────────────────
  function openCreate() {
    setFormName('')
    setFormCategory('')
    setFormOutletId('')
    setFormServings(1)
    setFormInstructions('')
    setFormIsActive(true)
    setFormIngredients([])
    setEditRecipe(null)
    setCreateOpen(true)
  }

  function openEdit(recipe: RecipeData) {
    setFormName(recipe.name)
    setFormCategory(recipe.category || '')
    setFormOutletId(recipe.outletId || '')
    setFormServings(recipe.servings)
    setFormInstructions(recipe.instructions || '')
    setFormIsActive(recipe.isActive)
    setFormIngredients(
      recipe.ingredients.map(ing => ({
        inventoryItemId: ing.inventoryItemId,
        quantity: ing.quantity,
        unit: ing.unit || ing.inventoryItem.unit || '',
        notes: ing.notes || '',
      }))
    )
    setEditRecipe(recipe)
    setCreateOpen(true)
  }

  function closeForm() {
    setCreateOpen(false)
    setEditRecipe(null)
  }

  function addIngredientRow() {
    setIngredientsTouched(true)
    setFormIngredients(prev => [...prev, { inventoryItemId: '', quantity: 0, unit: '', notes: '' }])
  }

  function removeIngredientRow(idx: number) {
    setIngredientsTouched(true)
    setFormIngredients(prev => prev.filter((_, i) => i !== idx))
  }

  function updateIngredientRow(idx: number, field: keyof FormIngredient, value: string | number) {
    setIngredientsTouched(true)
    setFormIngredients(prev => {
      const next = [...prev]
      next[idx] = { ...next[idx], [field]: value }
      // Auto-fill unit when inventory item selected
      if (field === 'inventoryItemId' && typeof value === 'string') {
        const item = inventoryItems.find(i => i.id === value)
        if (item) {
          next[idx].unit = item.unit
        }
      }
      return next
    })
  }

  function calculateFormCost() {
    return formIngredients.reduce((sum, ing) => {
      if (!ing.inventoryItemId) return sum
      const item = inventoryItems.find(i => i.id === ing.inventoryItemId)
      if (!item) return sum
      return sum + (ing.quantity * item.unitCost)
    }, 0)
  }

  function handleSave() {
    // ⑨ validation is live (FieldError) — the submit button is disabled while
    // errors exist; these guards remain as a safety net for programmatic calls.
    if (!formName.trim()) {
      setNameTouched(true)
      return
    }
    if (formIngredients.length === 0 || formIngredients.some(ing => !ing.inventoryItemId || ing.quantity <= 0)) {
      setIngredientsTouched(true)
      return
    }

    const payload = {
      name: formName,
      category: formCategory || null,
      outletId: formOutletId || null,
      servings: formServings,
      instructions: formInstructions || null,
      isActive: formIsActive,
      ingredients: formIngredients.map(ing => ({
        inventoryItemId: ing.inventoryItemId,
        quantity: ing.quantity,
        unit: ing.unit || null,
        notes: ing.notes || null,
      })),
    }

    if (editRecipe) {
      updateMutation.mutate({ id: editRecipe.id, ...payload })
    } else {
      createMutation.mutate(payload)
    }
  }

  // ── Render ──────────────────────────────────────────────────
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <div className="flex size-9 items-center justify-center rounded-lg bg-cyan-100 dark:bg-cyan-950">
            <ChefHat className="size-5 text-cyan-700 dark:text-cyan-400" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Recipe / BOM Management</h2>
            <p className="text-xs text-muted-foreground">Manage F&amp;B recipes &amp; bill of materials</p>
          </div>
        </div>
        <Button size="sm" onClick={openCreate} className="gap-1">
          <Plus className="h-3.5 w-3.5" />
          New Recipe
        </Button>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                placeholder="Search recipes..."
                value={searchInput}
                onChange={e => setSearchInput(e.target.value)}
                className="pl-8 text-xs h-8"
              />
            </div>
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="text-xs h-8"><SelectValue placeholder="All Categories" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="">All Categories</SelectItem>
                {CATEGORIES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={outletFilter} onValueChange={setOutletFilter}>
              <SelectTrigger className="text-xs h-8"><SelectValue placeholder="All Outlets" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="">All Outlets</SelectItem>
                {outlets.map(o => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={activeFilter || 'all-active'} onValueChange={(v) => setActiveFilter(v === 'all-active' ? '' : v)}>
              <SelectTrigger className="text-xs h-8"><SelectValue placeholder="Active" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all-active">Active &amp; Inactive</SelectItem>
                <SelectItem value="active">Active Only</SelectItem>
                <SelectItem value="inactive">Inactive Only</SelectItem>
              </SelectContent>
            </Select>
            <Select value={sortMode} onValueChange={setSortMode}>
              <SelectTrigger className="text-xs h-8"><SelectValue placeholder="Sort" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="name">Sort: Name (A–Z)</SelectItem>
                <SelectItem value="cost-desc">Sort: Cost/Serving ↓</SelectItem>
                <SelectItem value="cost-asc">Sort: Cost/Serving ↑</SelectItem>
                <SelectItem value="total-desc">Sort: Total Cost ↓</SelectItem>
                <SelectItem value="servings-desc">Sort: Servings ↓</SelectItem>
                <SelectItem value="ingredients-desc">Sort: Ingredients ↓</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(search || categoryFilter || outletFilter || activeFilter) ? (
                <>
                  {search && <FilterChip label={`Search: ${search}`} onClear={() => setSearchInput('')} />}
                  {categoryFilter && <FilterChip label={`Category: ${CATEGORIES.find(c => c.value === categoryFilter)?.label ?? categoryFilter}`} onClear={() => setCategoryFilter('')} />}
                  {outletFilter && <FilterChip label={`Outlet: ${outlets.find(o => o.id === outletFilter)?.name ?? outletFilter}`} onClear={() => setOutletFilter('')} />}
                  {activeFilter && <FilterChip label={activeFilter === 'active' ? 'Active only' : 'Inactive only'} onClear={() => setActiveFilter('')} />}
                  <ClearFiltersButton
                    count={(search ? 1 : 0) + (categoryFilter ? 1 : 0) + (outletFilter ? 1 : 0) + (activeFilter ? 1 : 0)}
                    onClear={() => { setSearchInput(''); setCategoryFilter(''); setOutletFilter(''); setActiveFilter('') }}
                  />
                </>
              ) : (
                <span className="text-xs text-muted-foreground">{recipes.length} recipes</span>
              )}
            </div>
            <ExportButton
              filename="recipes-bom" label="Export"
              headers={['Recipe', 'Category', 'Outlet', 'Servings', 'Ingredients', 'Ingredient Detail', 'Total Cost', 'Cost/Serving', 'Status']}
              rows={sortedRecipes.map((r) => [
                r.name,
                r.category ?? '',
                r.outlet?.name ?? '',
                r.servings,
                r.ingredients.length,
                r.ingredients.map((i) => `${i.inventoryItem?.name ?? i.name} (${i.quantity}${i.unit ? ` ${i.unit}` : ''})`).join('; '),
                r.totalCost.toFixed(2),
                r.costPerServing.toFixed(2),
                r.isActive ? 'Active' : 'Inactive',
              ])}
            />
          </div>
        </CardContent>
      </Card>

      {/* Recipe List */}
      {isError ? (
        // ③ Error State — recipes query failed
        <Card>
          <CardContent className="p-4">
            <ErrorState
              message={(error as Error)?.message}
              onRetry={() => void refetch()}
              retryLabel="Reload recipes"
            />
          </CardContent>
        </Card>
      ) : isLoading ? (
        <LoadingState variant="table" rows={6} columns={4} />
      ) : recipes.length === 0 ? (
        (search || categoryFilter || outletFilter) ? (
          // ⑥ No Results — server-side search/filters matched nothing
          <Card>
            <CardContent className="p-4">
              <NoResultsState
                query={search || undefined}
                searchLabel="recipes"
                filterNote={[
                  categoryFilter ? `Category: ${CATEGORIES.find(c => c.value === categoryFilter)?.label ?? categoryFilter}` : null,
                  outletFilter ? `Outlet: ${outlets.find(o => o.id === outletFilter)?.name ?? outletFilter}` : null,
                ].filter(Boolean).join(' · ') || undefined}
                onClear={() => { setSearch(''); setCategoryFilter(''); setOutletFilter('') }}
              />
            </CardContent>
          </Card>
        ) : (
          // ① Empty — no recipes at all
          <Card>
            <CardContent className="p-4">
              <EmptyState
                icon={ChefHat}
                title="No recipes yet"
                description="Create your first recipe or bill of materials to start costing dishes."
                action={
                  <Button size="sm" className="gap-1" onClick={openCreate}>
                    <Plus className="h-3.5 w-3.5" />
                    New Recipe
                  </Button>
                }
              />
            </CardContent>
          </Card>
        )
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {sortedRecipes.map(recipe => {
            const catConfig = CATEGORIES.find(c => c.value === recipe.category)
            const CatIcon = catConfig?.icon ?? ChefHat
            // Per-serving ingredient need vs stock on hand → portions makeable
            const perServing = (i: IngredientInfo) => i.quantity / Math.max(1, recipe.servings)
            const rawPortions = recipe.ingredients.length
              ? Math.min(...recipe.ingredients.map(i => (perServing(i) > 0 ? Math.floor(i.inventoryItem.currentStock / perServing(i)) : Infinity)))
              : null
            const portions = rawPortions != null && Number.isFinite(rawPortions) ? rawPortions : null
            return (
              <Card
                key={recipe.id}
                className={cn('cursor-pointer transition-all hover:shadow-md', !recipe.isActive && 'opacity-60')}
                onClick={() => setViewRecipe(recipe)}
              >
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="flex size-8 items-center justify-center rounded-md bg-cyan-50 dark:bg-cyan-950 shrink-0">
                        <CatIcon className="h-4 w-4 text-cyan-600" />
                      </div>
                      <div className="min-w-0">
                        <CardTitle className="text-sm truncate">{recipe.name}</CardTitle>
                        <p className="text-[10px] text-muted-foreground">
                          {catConfig?.label ?? recipe.category ?? 'Uncategorized'}
                          {recipe.outlet ? ` · ${recipe.outlet.name}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button variant="ghost" size="icon" className="h-6 w-6" onClick={e => { e.stopPropagation(); openEdit(recipe) }}>
                        <Pencil className="h-3 w-3" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive" onClick={e => { e.stopPropagation(); setDeleteRecipe(recipe) }}>
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="pt-0 pb-3">
                  <div className="flex items-center gap-3 text-xs">
                    <div className="flex items-center gap-1">
                      <Package className="h-3 w-3 text-muted-foreground" />
                      <span>{recipe.ingredients.length} items</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <DollarSign className="h-3 w-3 text-muted-foreground" />
                      <span className="font-medium">{formatNPR(recipe.totalCost)}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <Calculator className="h-3 w-3 text-muted-foreground" />
                      <span>{formatNPR(recipe.costPerServing)}/srv</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 mt-1.5">
                    <Badge variant="secondary" className="text-[10px]">{recipe.servings} servings</Badge>
                    {!recipe.isActive && <Badge variant="outline" className="text-[10px]">Inactive</Badge>}
                  </div>

                  {/* Menu linkage + portions makeable from stock on hand */}
                  <div className="mt-2 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1">
                      {recipe.menuItems && recipe.menuItems.length > 0 ? (
                        <>
                          <span className="text-[10px] font-medium text-muted-foreground">Used by:</span>
                          {recipe.menuItems.map(mi => (
                            <Badge key={mi.id} variant="secondary" className="text-[10px]">
                              {mi.name} (Rs {mi.price}){mi.outlet ? ` · ${mi.outlet.name}` : ''}
                            </Badge>
                          ))}
                        </>
                      ) : (
                        <span className="text-[10px] text-muted-foreground">Not linked to any menu item</span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2" onClick={e => e.stopPropagation()}>
                      {portions != null ? (
                        portions > 0 ? (
                          <span className="text-[10px] text-muted-foreground">Portions in stock: can make ~{portions} serving(s)</span>
                        ) : (
                          <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 text-[10px]">
                            Out of stock for this recipe
                          </Badge>
                        )
                      ) : (
                        <span />
                      )}
                      <LinkMenuSelect
                        menuItems={menuItems}
                        recipeId={recipe.id}
                        disabled={linkMutation.isPending}
                        onLink={item => linkMutation.mutate({ item, recipeId: recipe.id })}
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* Create / Edit Dialog */}
      <Dialog open={createOpen} onOpenChange={v => { if (!v) closeForm(); setCreateOpen(v) }}>
        <DialogContent className="sm:max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-sm">
              {editRecipe ? 'Edit Recipe' : 'New Recipe'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Define the recipe and its ingredients for cost management
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6">
            {/* Recipe Details */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="space-y-1 col-span-2">
                <Label className="text-xs">Recipe Name *</Label>
                <Input
                  value={formName}
                  onChange={e => setFormName(e.target.value)}
                  onBlur={() => setNameTouched(true)}
                  aria-invalid={(nameTouched && !!recipeNameError) || undefined}
                  placeholder="e.g. Chicken Tikka Masala"
                  className="text-xs h-8"
                />
                {nameTouched && <FieldError>{recipeNameError}</FieldError>}
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Category</Label>
                <Select value={formCategory} onValueChange={setFormCategory}>
                  <SelectTrigger className="text-xs h-8"><SelectValue placeholder="Select" /></SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Outlet</Label>
                <Select value={formOutletId} onValueChange={setFormOutletId}>
                  <SelectTrigger className="text-xs h-8"><SelectValue placeholder="None" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">None</SelectItem>
                    {outlets.map(o => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Servings</Label>
                <Input inputMode="numeric" type="number" min={1} value={formServings} onChange={e => setFormServings(Math.max(1, parseInt(e.target.value) || 1))} className="text-xs h-8" />
              </div>
              <div className="space-y-1 flex items-end gap-2">
                <Label className="text-xs">Active</Label>
                <Switch checked={formIsActive} onCheckedChange={setFormIsActive} />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Instructions</Label>
              <Textarea value={formInstructions} onChange={e => setFormInstructions(e.target.value)} placeholder="Cooking / preparation instructions..." rows={3} className="text-xs" />
            </div>

            {/* Ingredients */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold">Ingredients *</Label>
                <Button variant="outline" size="sm" onClick={addIngredientRow} className="gap-1 text-xs h-7">
                  <Plus className="h-3 w-3" /> Add Item
                </Button>
              </div>
              {ingredientsTouched && <FieldError>{ingredientsError}</FieldError>}

              {formIngredients.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-4">No ingredients added yet</p>
              ) : (
                <Table scrollClassName="max-h-64 overflow-y-auto">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-[10px]">Inventory Item</TableHead>
                        <TableHead className="text-[10px] w-20">Qty</TableHead>
                        <TableHead className="text-[10px] w-20">Unit</TableHead>
                        <TableHead className="text-[10px] w-24">Unit Cost</TableHead>
                        <TableHead className="text-[10px] w-24">Line Cost</TableHead>
                        <TableHead className="w-8" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {formIngredients.map((ing, idx) => {
                        const item = inventoryItems.find(i => i.id === ing.inventoryItemId)
                        const lineCost = item ? ing.quantity * item.unitCost : 0
                        return (
                          <TableRow key={idx}>
                            <TableCell className="py-1">
                              <Select value={ing.inventoryItemId} onValueChange={v => updateIngredientRow(idx, 'inventoryItemId', v)}>
                                <SelectTrigger className="text-xs h-7"><SelectValue placeholder="Select item" /></SelectTrigger>
                                <SelectContent>
                                  {inventoryItems.map(i => (
                                    <SelectItem key={i.id} value={i.id}>{i.name} ({i.unit})</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell className="py-1">
                              <Input inputMode="numeric"
                                type="number"
                                min={0}
                                step="0.01"
                                value={ing.quantity || ''}
                                onChange={e => updateIngredientRow(idx, 'quantity', parseFloat(e.target.value) || 0)}
                                aria-invalid={(ingredientsTouched && ing.inventoryItemId && ing.quantity <= 0) || undefined}
                                className="text-xs h-7 w-16"
                              />
                            </TableCell>
                            <TableCell className="py-1">
                              <Input value={ing.unit} onChange={e => updateIngredientRow(idx, 'unit', e.target.value)} className="text-xs h-7 w-16" />
                            </TableCell>
                            <TableCell className="py-1 text-xs text-right font-mono">
                              {item ? formatNPR(item.unitCost) : '-'}
                            </TableCell>
                            <TableCell className="py-1 text-xs text-right font-mono font-medium">
                              {formatNPR(lineCost)}
                            </TableCell>
                            <TableCell className="py-1">
                              <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive" onClick={() => removeIngredientRow(idx)}>
                                <X className="h-3 w-3" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                </Table>
              )}

              {/* Cost summary */}
              <div className="flex items-center justify-between bg-muted/50 rounded-md px-3 py-2">
                <span className="text-xs font-medium">Total Recipe Cost:</span>
                <span className="text-sm font-bold">{formatNPR(calculateFormCost())}</span>
              </div>
              <div className="flex items-center justify-between px-3">
                <span className="text-xs text-muted-foreground">Cost per Serving ({formServings} srv):</span>
                <span className="text-xs font-semibold">{formatNPR(formServings > 0 ? calculateFormCost() / formServings : 0)}</span>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={closeForm}>Cancel</Button>
            <Button
              size="sm"
              onClick={handleSave}
              disabled={createMutation.isPending || updateMutation.isPending || recipeFormHasErrors}
            >
              {createMutation.isPending || updateMutation.isPending ? 'Saving...' : editRecipe ? 'Update Recipe' : 'Create Recipe'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* View Detail Dialog */}
      <Dialog open={!!viewRecipe} onOpenChange={() => setViewRecipe(null)}>
        <DialogContent className="sm:max-w-lg max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-sm flex items-center gap-2">
              <ChefHat className="h-4 w-4 text-cyan-600" />
              {viewRecipe?.name}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {CATEGORIES.find(c => c.value === viewRecipe?.category)?.label ?? viewRecipe?.category ?? 'Uncategorized'}
              {viewRecipe?.outlet ? ` · ${viewRecipe.outlet.name}` : ''}
              {viewRecipe && !viewRecipe.isActive && ' · Inactive'}
            </DialogDescription>
          </DialogHeader>
          {viewRecipe && (
            <div className="space-y-3">
              {/* Meta */}
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="bg-muted/50 rounded-md p-2 text-center">
                  <div className="text-muted-foreground">Servings</div>
                  <div className="font-semibold">{viewRecipe.servings}</div>
                </div>
                <div className="bg-muted/50 rounded-md p-2 text-center">
                  <div className="text-muted-foreground">Total Cost</div>
                  <div className="font-semibold">{formatNPR(viewRecipe.totalCost)}</div>
                </div>
                <div className="bg-muted/50 rounded-md p-2 text-center">
                  <div className="text-muted-foreground">Per Serving</div>
                  <div className="font-semibold">{formatNPR(viewRecipe.costPerServing)}</div>
                </div>
              </div>

              {viewRecipe.instructions && (
                <div>
                  <Label className="text-xs font-medium">Instructions</Label>
                  <p className="text-xs mt-1 whitespace-pre-wrap bg-muted/30 rounded-md p-2">{viewRecipe.instructions}</p>
                </div>
              )}

              {/* Ingredients table */}
              <div>
                <Label className="text-xs font-medium mb-1 block">Ingredients ({viewRecipe.ingredients.length})</Label>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-[10px]">Item</TableHead>
                      <TableHead className="text-[10px]">Qty</TableHead>
                      <TableHead className="text-[10px]">Unit</TableHead>
                      <TableHead className="text-[10px] text-right">Cost</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {viewRecipe.ingredients.map(ing => (
                      <TableRow key={ing.id}>
                        <TableCell className="py-1 text-xs">{ing.inventoryItem.name}</TableCell>
                        <TableCell className="py-1 text-xs">{ing.quantity}</TableCell>
                        <TableCell className="py-1 text-xs">{ing.unit || ing.inventoryItem.unit}</TableCell>
                        <TableCell className="py-1 text-xs text-right font-mono">
                          {formatNPR(ing.quantity * (ing.inventoryItem.unitCost ?? 0))}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" size="sm" onClick={() => { setViewRecipe(null); openEdit(viewRecipe) }}>Edit</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <AlertDialog open={!!deleteRecipe} onOpenChange={() => setDeleteRecipe(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-sm">Delete Recipe</AlertDialogTitle>
            <AlertDialogDescription className="text-xs">
              Are you sure you want to delete &quot;{deleteRecipe?.name}&quot;? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => deleteRecipe && deleteMutation.mutate(deleteRecipe.id)}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
