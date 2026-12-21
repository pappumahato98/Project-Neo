'use client'
import { toast } from 'sonner'

import React, { useState, useMemo } from 'react'
import { apiFetch } from '@/lib/api'
import { useQuery } from '@tanstack/react-query'
import { cn } from '@/lib/utils'
import {
  UtensilsCrossed, Users, DollarSign, ShoppingBag, Plus, Minus,
  Trash2, Search, X, CreditCard, BedDouble, AlertTriangle, Clock, PartyPopper,
  Percent, Scissors, Receipt, Hash, Ban, RotateCcw, ChefHat,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  usePosData, formatNPR, timeAgo,
  type TableItem, type MenuItem, type Order, type GuestReservation,
  type PosData,
} from './pos-types'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { optimisticOptions } from '@/lib/optimistic'
import { useSettingsStore, usePropertyStore } from '@/lib/store'
import { invalidate } from '@/lib/queryKeys'

// ─── Tax Config Hook ────────────────────────────────────────────────
interface TaxConfig {
  id: string
  name: string
  type: string
  rate: number
  isActive: boolean
  isDefault: boolean
  appliesTo: string | null
  outletId: string | null
}

function useTaxRate(outletId?: string): { totalRate: number; label: string } {
  const { settings } = useSettingsStore()
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const { data: taxConfigs } = useQuery<TaxConfig[]>({
    queryKey: ['tax-config', pid],
    queryFn: () => apiFetch('/api/pos/tax-config'),
    staleTime: 60_000,
    enabled: !!pid,
  })

  const activeConfigs = taxConfigs?.filter(c => c.isActive) ?? []

  if (activeConfigs.length > 0) {
    // Group active configs by tax type. For each type, an outlet-specific
    // config (matching the current outlet) REPLACES the general default
    // (outletId === null) of the same type — they must never stack.
    const byType = new Map<string, TaxConfig>()
    for (const c of activeConfigs) {
      if (c.outletId) {
        // Outlet-specific: only applies to its own outlet
        if (outletId && c.outletId === outletId) {
          byType.set(c.type, c)
        }
      } else if (!byType.has(c.type)) {
        // General config: fallback for the type
        byType.set(c.type, c)
      }
    }
    const selected = Array.from(byType.values())
    if (selected.length > 0) {
      const totalRate = selected.reduce((sum, c) => sum + c.rate, 0)
      const label = selected.map(c => `${c.name} (${c.rate}%)`).join(' + ')
      return { totalRate, label }
    }
  }

  return { totalRate: settings.taxRate, label: `Tax (${settings.taxRate}%)` }
}

// ─── Allergen Icons ─────────────────────────────────────────────────
function AllergenBadges({ allergens }: { allergens?: string[] }) {
  if (!allergens || allergens.length === 0) return null
  return (
    <div className="flex flex-wrap gap-1 mt-1">
      {allergens.map((a) => (
        <Badge key={a} variant="outline" className="text-[10px] px-1 py-0 bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300 border-amber-200 dark:border-amber-800">
          {a}
        </Badge>
      ))}
    </div>
  )
}

// ─── Stats Bar ─────────────────────────────────────────────────────
function StatsBar({ stats }: { stats: { openTables: number; totalCovers: number; revenueToday: number } }) {
  const items = [
    { label: 'Open Tables', value: stats.openTables, icon: UtensilsCrossed, color: 'text-emerald-600' },
    { label: 'Total Covers', value: stats.totalCovers, icon: Users, color: 'text-blue-600' },
    { label: "Today's Revenue", value: formatNPR(stats.revenueToday), icon: DollarSign, color: 'text-amber-600' },
  ]

  return (
    <div className="grid grid-cols-3 gap-2">
      {items.map((item) => (
        <Card key={item.label} className="py-3">
          <CardContent className="flex items-center gap-2 px-4 py-0">
            <div className={`rounded-lg p-1.5 bg-muted ${item.color}`}>
              <item.icon className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] text-muted-foreground truncate">{item.label}</p>
              <p className="text-sm font-bold truncate">{item.value}</p>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

// ─── Table Grid ─────────────────────────────────────────────────────
function TableGrid({
  tables,
  selectedTable,
  onSelect,
}: {
  tables: TableItem[]
  selectedTable: number | null
  onSelect: (id: number) => void
}) {
  const statusConfig: Record<TableItem['status'], { bg: string; border: string; label: string; dot: string }> = {
    available: { bg: 'bg-emerald-50 dark:bg-emerald-950/40', border: 'border-emerald-300 dark:border-emerald-700', label: 'Available', dot: 'bg-emerald-500' },
    occupied: { bg: 'bg-blue-50 dark:bg-blue-950/40', border: 'border-blue-300 dark:border-blue-700', label: 'Occupied', dot: 'bg-blue-500' },
    reserved: { bg: 'bg-amber-50 dark:bg-amber-950/40', border: 'border-amber-300 dark:border-amber-700', label: 'Reserved', dot: 'bg-amber-500' },
    needs_cleaning: { bg: 'bg-gray-50 dark:bg-gray-900/40', border: 'border-gray-300 dark:border-gray-600', label: 'Needs Cleaning', dot: 'bg-gray-400' },
  }

  return (
    <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 gap-2.5">
      {tables.map((table) => {
        const config = statusConfig[table.status]
        const isSelected = selectedTable === table.id
        return (
          <button
            key={table.id}
            onClick={() => onSelect(table.id)}
            className={`relative flex flex-col items-center justify-center gap-1 rounded-lg border-2 p-3 transition-all hover:shadow-md ${config.bg} ${config.border} ${
              isSelected ? 'ring-2 ring-primary ring-offset-1 scale-105 shadow-lg' : ''
            }`}
          >
            <span className="text-lg font-bold">{table.id}</span>
            <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
              <PartyPopper className="h-3 w-3" />
              {table.seats}
            </span>
            {table.status === 'occupied' && table.guestCount && (
              <span className="text-[10px] font-medium text-blue-700 dark:text-blue-300">
                {table.guestCount} guests
              </span>
            )}
            <span className={`absolute top-1.5 right-1.5 h-2 w-2 rounded-full ${config.dot}`} />
          </button>
        )
      })}
    </div>
  )
}

// ─── Order Panel ────────────────────────────────────────────────────
function OrderPanel({
  order,
  selectedTable,
  onUpdateQty,
  onRemoveItem,
  onOpenMenu,
  onPay,
  onPostToRoom,
  onOpenDiscount,
  onOpenSplitBill,
  onVoidRefund,
  isRemoving,
  discountAmount,
  outletId,
}: {
  order: Order | null
  selectedTable: number | null
  onUpdateQty: (itemId: string, delta: number) => void
  onRemoveItem: (itemId: string) => void
  onOpenMenu: () => void
  onPay: () => void
  onPostToRoom: () => void
  onOpenDiscount: () => void
  onOpenSplitBill: () => void
  onVoidRefund: () => void
  isRemoving: string | null
  discountAmount: number
  outletId?: string
}) {
  const { totalRate, label: taxLabel } = useTaxRate(outletId)
  const subtotal = order?.items.reduce((sum, item) => sum + item.price * item.quantity, 0) ?? 0
  const tax = Math.round((subtotal - discountAmount) * (totalRate / 100))
  const total = subtotal - discountAmount + tax

  return (
    <Card className="flex h-full flex-col">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm truncate min-w-0">
            {order
              ? `Table ${order.tableId} — ${order.guestName}`
              : selectedTable != null
                ? `Table ${selectedTable}`
                : 'Table —'}
          </CardTitle>
          {order?.rush && (
            <Badge variant="destructive" className="text-[10px]">RUSH</Badge>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {order
            ? `Order ${order.id} · ${timeAgo(order.createdAt)} ago`
            : selectedTable != null
              ? 'No active order — table is available'
              : 'Select a table to view order'}
        </p>
      </CardHeader>

      {order ? (
        <>
          <CardContent className="flex-1 px-3 pb-0">
            <ScrollArea className="h-[240px]">
              <div className="space-y-2 pr-2">
                {order.items.map((item) => (
                  <div key={item.id} className="flex items-center gap-2 rounded-md border p-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{item.name}</p>
                      <p className="text-xs text-muted-foreground">{formatNPR(item.price)}</p>
                      {item.notes && (
                        <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-0.5">Note: {item.notes}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-6 w-6"
                        onClick={() => onUpdateQty(item.id, -1)}
                      >
                        <Minus className="h-3 w-3" />
                      </Button>
                      <span className="w-6 text-center text-sm font-medium">{item.quantity}</span>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-6 w-6"
                        onClick={() => onUpdateQty(item.id, 1)}
                      >
                        <Plus className="h-3 w-3" />
                      </Button>
                    </div>
                    <span className="text-sm font-medium w-16 text-right">{formatNPR(item.price * item.quantity)}</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 text-destructive hover:text-destructive"
                      onClick={() => onRemoveItem(item.id)}
                      disabled={isRemoving === item.id}
                    >
                      {isRemoving === item.id ? (
                        <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
                      ) : (
                        <Trash2 className="h-3 w-3" />
                      )}
                    </Button>
                  </div>
                ))}
              </div>
            </ScrollArea>
          </CardContent>

          <div className="px-3 pt-2">
            <Separator className="mb-2" />
            <div className="space-y-1.5 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span>{formatNPR(subtotal)}</span>
              </div>
              {discountAmount > 0 && (
                <div className="flex justify-between text-emerald-600">
                  <span>Discount</span>
                  <span>-{formatNPR(discountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-muted-foreground">{taxLabel}</span>
                <span>{formatNPR(tax)}</span>
              </div>
              <Separator />
              <div className="flex justify-between font-bold text-sm">
                <span>Total</span>
                <span>{formatNPR(total)}</span>
              </div>
            </div>

            <div className="mt-2 flex flex-wrap gap-1.5">
              <Button onClick={onOpenMenu} variant="outline" className="flex-1 gap-1 text-[11px] h-7">
                <Plus className="h-3.5 w-3.5" /> Add Item
              </Button>
              <Button onClick={onPostToRoom} variant="outline" className="flex-1 gap-1 text-[11px] h-7">
                <BedDouble className="h-3.5 w-3.5" /> Post to Room
              </Button>
              <Button onClick={onOpenDiscount} variant="outline" className="flex-1 gap-1 text-[11px] h-7">
                <Percent className="h-3.5 w-3.5" /> Discount
              </Button>
              <Button onClick={onOpenSplitBill} variant="outline" className="flex-1 gap-1 text-[11px] h-7">
                <Scissors className="h-3.5 w-3.5" /> Split
              </Button>
              <Button onClick={onVoidRefund} variant="outline" className="flex-1 gap-1 text-[11px] h-7 text-destructive hover:text-destructive border-destructive/40 hover:border-destructive">
                <Ban className="h-3.5 w-3.5" /> Void / Refund
              </Button>
              <Button onClick={onPay} className="flex-1 gap-1 text-[11px] h-7">
                <CreditCard className="h-3.5 w-3.5" /> Pay
              </Button>
            </div>
          </div>
        </>
      ) : selectedTable != null ? (
        <CardContent className="flex flex-1 flex-col items-center justify-center gap-3 py-10">
          <div className="rounded-full bg-emerald-50 dark:bg-emerald-950/40 p-3">
            <UtensilsCrossed className="h-6 w-6 text-emerald-600" />
          </div>
          <div className="text-center">
            <p className="text-sm font-medium">Table {selectedTable} is available</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Start an order by adding items from the menu
            </p>
          </div>
          <Button onClick={onOpenMenu} className="gap-1.5">
            <Plus className="h-4 w-4" /> Start Order — Add Items
          </Button>
        </CardContent>
      ) : null}
    </Card>
  )
}

// ─── Menu Browser Sheet ──────────────────────────────────────────────
function MenuBrowserSheet({
  open,
  onClose,
  menuItems,
  onAddItem,
  onLinkRecipe,
}: {
  open: boolean
  onClose: () => void
  menuItems: MenuItem[]
  onAddItem: (item: MenuItem) => void
  onLinkRecipe: (item: MenuItem) => void
}) {
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('all')

  const categories = [
    { id: 'all', label: 'All' },
    { id: 'appetizer', label: 'Appetizers' },
    { id: 'main_course', label: 'Main Course' },
    { id: 'beverage', label: 'Beverages' },
    { id: 'dessert', label: 'Desserts' },
  ]

  const filtered = useMemo(() => {
    return menuItems.filter((item) => {
      if (category !== 'all' && item.category !== category) return false
      if (search && !item.name.toLowerCase().includes(search.toLowerCase())) return false
      return item.available
    })
  }, [menuItems, category, search])

  return (
    <Sheet open={open} onOpenChange={onClose}>
      <SheetContent side="right" className="w-full sm:max-w-lg flex flex-col">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <ShoppingBag className="h-4 w-4" />
            Menu Browser
          </SheetTitle>
        </SheetHeader>

        <div className="mt-4 flex flex-col gap-3 flex-1 min-h-0">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search menu items..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 size-5 inline-flex items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors"
              >
                <X className="size-3" strokeWidth={2.5} />
              </button>
            )}
          </div>

          <Tabs value={category} onValueChange={setCategory}>
            <TabsList className="w-full h-7">
              {categories.map((cat) => (
                <TabsTrigger key={cat.id} value={cat.id} className="text-xs flex-1">
                  {cat.label}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value={category} className="mt-2">
              <ScrollArea className="h-[calc(100vh-320px)]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pr-2">
                  {filtered.map((item) => (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        onAddItem(item)
                        onClose()
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          onAddItem(item)
                          onClose()
                        }
                      }}
                      className="flex items-start gap-2 rounded-lg border p-3 text-left transition-all hover:shadow-md hover:border-primary/30 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="text-sm font-medium truncate">{item.name}</p>
                          {item.recipeId && (
                            <ChefHat className="h-3.5 w-3.5 text-emerald-600 shrink-0" title="Recipe linked" />
                          )}
                        </div>
                        <p className="text-sm font-bold text-primary">{formatNPR(item.price)}</p>
                        {item.recipe && (
                          <p className="text-[10px] text-emerald-600 dark:text-emerald-400">
                            Cost/serving: {formatNPR(item.recipe.costPerServing ?? 0)}
                          </p>
                        )}
                        <AllergenBadges allergens={item.allergens} />
                      </div>
                      <div className="flex flex-col items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-5 w-5"
                          onClick={(e) => {
                            e.stopPropagation()
                            onLinkRecipe(item)
                          }}
                          title={item.recipeId ? 'Manage Recipe Link' : 'Link Recipe'}
                        >
                          <ChefHat className={cn('h-3 w-3', item.recipeId ? 'text-emerald-600' : 'text-muted-foreground/40')} />
                        </Button>
                        <Plus className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                      </div>
                    </div>
                  ))}
                </div>
                {filtered.length === 0 && (
                  <div className="flex flex-col items-center justify-center py-12 text-center">
                    <Search className="h-8 w-8 text-muted-foreground/40" />
                    <p className="mt-2 text-sm text-muted-foreground">No items found</p>
                  </div>
                )}
              </ScrollArea>
            </TabsContent>
          </Tabs>
        </div>
      </SheetContent>
    </Sheet>
  )
}

// ─── Payment Dialog ─────────────────────────────────────────────────
function PaymentDialog({
  open,
  onClose,
  total,
  orderId,
}: {
  open: boolean
  onClose: () => void
  total: number
  orderId: string | null
}) {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const [method, setMethod] = useState('cash')

  const closeMutation = useMutation({
    mutationFn: async () => {
      return apiFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'close_order', orderId, paymentMethod: method }),
      })
    },
    ...optimisticOptions<PosData, undefined>({
      queryClient,
      queryKeys: [['pos', pid, 'restaurant']],
      updateFn: (oldData) => {
        if (!oldData) return oldData
        const order = oldData.orders?.find((o) => o.id === orderId)
        return {
          ...oldData,
          orders: oldData.orders?.map((o) =>
            o.id === orderId ? { ...o, status: 'closed' } : o
          ),
          tables: order
            ? oldData.tables?.map((t) =>
                t.id === order.tableId ? { ...t, status: 'needs_cleaning' as const } : t
              )
            : oldData.tables,
        }
      },
    }),
    onSuccess: () => {
      toast.success('Payment processed successfully')
      queryClient.invalidateQueries({ queryKey: ['pos', pid] })
      onClose()
    },
    onError: () => {
      toast.error('Failed to process payment')
    },
  })

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CreditCard className="h-4 w-4" />
            Process Payment
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="rounded-lg bg-muted p-4 text-center">
            <p className="text-sm text-muted-foreground">Total Amount</p>
            <p className="text-3xl font-bold mt-1">{formatNPR(total)}</p>
          </div>
          <div>
            <label className="text-sm font-medium">Payment Method</label>
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger className="mt-1.5">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="cash">Cash</SelectItem>
                <SelectItem value="card">Credit/Debit Card</SelectItem>
                <SelectItem value="mobile">Mobile Payment (eSewa/Khalti)</SelectItem>
                <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {method === 'cash' && (
            <div>
              <label className="text-sm font-medium">Amount Received</label>
              <Input inputMode="decimal" type="number" placeholder="Enter amount" className="mt-1.5" />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!orderId || closeMutation.isPending} onClick={() => closeMutation.mutate()}>
            {closeMutation.isPending && (
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent mr-1.5" />
            )}
            Complete Payment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Void Reason Dialog ──────────────────────────────────────────────
function VoidDialog({
  open,
  onClose,
  onConfirm,
  itemName,
}: {
  open: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
  itemName: string
}) {
  const [reason, setReason] = useState('')

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) { setReason(''); onClose() } }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-4 w-4" />
            Void Item
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm">
          Are you sure you want to void <strong>{itemName}</strong>? This requires manager approval.
        </p>
        <Input
          placeholder="Reason for void (required)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => { setReason(''); onClose() }}>Cancel</Button>
          <Button variant="destructive" onClick={() => { onConfirm(reason); setReason(''); onClose() }} disabled={!reason.trim()}>
            Void Item
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Void/Refund Order Dialog ───────────────────────────────────────
function VoidRefundDialog({
  open,
  onClose,
  onConfirm,
  orderId,
}: {
  open: boolean
  onClose: () => void
  onConfirm: (action: 'void' | 'refund', reason: string) => void
  orderId: string | null
}) {
  const [action, setAction] = useState<'void' | 'refund'>('void')
  const [reason, setReason] = useState('')

  const handleClose = () => {
    setAction('void')
    setReason('')
    onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) handleClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-4 w-4" />
            Void / Refund Order
          </DialogTitle>
          <DialogDescription>
            Order {orderId ? `#${orderId.slice(-8)}` : ''} — This action cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <RadioGroup value={action} onValueChange={(v) => setAction(v as 'void' | 'refund')} className="space-y-2">
            <div className="flex items-start space-x-2 rounded-lg border p-3 cursor-pointer has-[[data-state=checked]]:border-destructive has-[[data-state=checked]]:bg-red-50 dark:has-[[data-state=checked]]:bg-red-950/30">
              <RadioGroupItem value="void" id="void" className="mt-0.5" />
              <Label htmlFor="void" className="cursor-pointer">
                <span className="font-medium flex items-center gap-1"><Ban className="h-3.5 w-3.5" /> Void (Cancel, no refund)</span>
                <span className="text-xs text-muted-foreground block mt-0.5">Cancel the order and restore stock. No payment reversal.</span>
              </Label>
            </div>
            <div className="flex items-start space-x-2 rounded-lg border p-3 cursor-pointer has-[[data-state=checked]]:border-amber-500 has-[[data-state=checked]]:bg-amber-50 dark:has-[[data-state=checked]]:bg-amber-950/30">
              <RadioGroupItem value="refund" id="refund" className="mt-0.5" />
              <Label htmlFor="refund" className="cursor-pointer">
                <span className="font-medium flex items-center gap-1"><RotateCcw className="h-3.5 w-3.5" /> Refund (Return payment)</span>
                <span className="text-xs text-muted-foreground block mt-0.5">Restore stock and reverse payment. Room charges will be credited.</span>
              </Label>
            </div>
          </RadioGroup>
          <div>
            <Label className="text-sm font-medium">Reason (required)</Label>
            <Textarea
              placeholder="Enter reason for void/refund..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1.5 min-h-[80px]"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={handleClose}>Cancel</Button>
          <Button
            variant="destructive"
            onClick={() => { onConfirm(action, reason.trim()); handleClose() }}
            disabled={!reason.trim()}
          >
            {action === 'void' ? 'Void Order' : 'Refund Order'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Post to Room Dialog ────────────────────────────────────────────
function PostToRoomDialog({
  open,
  onClose,
  reservations,
  amount,
}: {
  open: boolean
  onClose: () => void
  reservations: GuestReservation[]
  amount: number
}) {
  const queryClient = useQueryClient()
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const [selectedReservation, setSelectedReservation] = useState('')

  const chargeMutation = useMutation({
    mutationFn: async () => {
      return apiFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'charge_to_room', reservationId: selectedReservation, amount, description: 'Restaurant charge' }),
      })
    },
    onSuccess: () => {
      invalidate.afterFolioCharge(queryClient, pid)
      queryClient.invalidateQueries({ queryKey: ['pos', pid] })
      toast.success('Charge posted to guest room')
      setSelectedReservation('')
      onClose()
    },
    onError: () => {
      toast.error('Failed to post charge to room')
    },
  })

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) setSelectedReservation(''); onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BedDouble className="h-4 w-4" />
            Post to Room
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">Select the guest reservation to charge this order to:</p>
        <div className="rounded-lg bg-muted p-3 text-center">
          <p className="text-xs text-muted-foreground">Order Total</p>
          <p className="text-lg font-bold">{formatNPR(amount)}</p>
        </div>
        <Select value={selectedReservation} onValueChange={setSelectedReservation}>
          <SelectTrigger>
            <SelectValue placeholder="Select guest..." />
          </SelectTrigger>
          <SelectContent>
            {reservations.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.guestName} — Room {r.roomNumber}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!selectedReservation || chargeMutation.isPending} onClick={() => chargeMutation.mutate()}>
            {chargeMutation.isPending ? (
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent mr-1.5" />
            ) : null}
            Post Charge
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Discount Dialog ─────────────────────────────────────────────────
function DiscountDialog({
  open,
  onClose,
  orderId,
  subtotal,
  discountAmount: currentDiscount,
}: {
  open: boolean
  onClose: () => void
  orderId: string | null
  subtotal: number
  discountAmount: number
}) {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const [discountType, setDiscountType] = useState<'percentage' | 'fixed'>('percentage')
  const [discountValue, setDiscountValue] = useState('')
  const [reason, setReason] = useState('')

  const calculatedDiscount = useMemo(() => {
    const val = parseFloat(discountValue) || 0
    if (discountType === 'percentage') return Math.round(subtotal * (Math.min(val, 100) / 100))
    return Math.min(val, subtotal)
  }, [discountType, discountValue, subtotal])

  const discountMutation = useMutation({
    mutationFn: async (data: { orderId: string; discountType: string; discountValue: number; reason?: string }) => {
      return apiFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'apply_discount', ...data }),
      })
    },
    onSuccess: () => {
      toast.success(`Discount of ${formatNPR(calculatedDiscount)} applied successfully`)
      queryClient.invalidateQueries({ queryKey: ['pos', pid] })
      setDiscountValue('')
      setReason('')
      onClose()
    },
    onError: () => {
      toast.error('Failed to apply discount')
    },
  })

  const handleApply = () => {
    if (!orderId || !discountValue) return
    discountMutation.mutate({
      orderId,
      discountType,
      discountValue: calculatedDiscount,
      reason: reason || undefined,
    })
  }

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Percent className="h-4 w-4" />
            Apply Discount
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="rounded-lg bg-muted p-3 text-sm">
            <span className="text-muted-foreground">Order Subtotal: </span>
            <span className="font-bold">{formatNPR(subtotal)}</span>
          </div>
          <div>
            <label className="text-sm font-medium">Discount Type</label>
            <Select value={discountType} onValueChange={(v) => setDiscountType(v as 'percentage' | 'fixed')}>
              <SelectTrigger className="mt-1.5">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="percentage">Percentage (%)</SelectItem>
                <SelectItem value="fixed">Fixed Amount (NPR)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-sm font-medium">
              Discount Value {discountType === 'percentage' ? '(%)' : '(NPR)'}
            </label>
            <Input inputMode="numeric"
              type="number"
              min="0"
              max={discountType === 'percentage' ? '100' : String(subtotal)}
              step={discountType === 'percentage' ? '0.5' : '1'}
              placeholder={discountType === 'percentage' ? 'e.g. 10' : 'e.g. 500'}
              value={discountValue}
              onChange={(e) => setDiscountValue(e.target.value)}
              className="mt-1.5"
            />
          </div>
          <div>
            <label className="text-sm font-medium">Reason (optional)</label>
            <Input
              placeholder="e.g. Loyalty discount, manager approval..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1.5"
            />
          </div>
          {calculatedDiscount > 0 && (
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 p-3 text-sm">
              <span className="text-emerald-700 dark:text-emerald-300">Discount Amount: </span>
              <span className="font-bold text-emerald-700 dark:text-emerald-300">
                -{formatNPR(calculatedDiscount)}
              </span>
              <span className="text-emerald-600 dark:text-emerald-400 ml-2">
                (Net: {formatNPR(subtotal - calculatedDiscount)})
              </span>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            onClick={handleApply}
            disabled={!orderId || !discountValue || calculatedDiscount <= 0 || discountMutation.isPending}
          >
            {discountMutation.isPending ? (
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent mr-1.5" />
            ) : null}
            Apply Discount
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Split Bill Dialog ────────────────────────────────────────────────
function SplitBillDialog({
  open,
  onClose,
  order,
}: {
  open: boolean
  onClose: () => void
  order: Order | null
}) {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const [splitCount, setSplitCount] = useState(2)
  const [assignments, setAssignments] = useState<Record<string, number>>({})

  const splitSubtotals = useMemo(() => {
    if (!order) return []
    const subs = Array(splitCount).fill(0)
    order.items.forEach((item) => {
      const split = assignments[item.id] ?? 1
      if (split >= 1 && split <= splitCount) {
        subs[split - 1] += item.price * item.quantity
      }
    })
    return subs
  }, [order, splitCount, assignments])

  const splitMutation = useMutation({
    mutationFn: async (data: { orderId: string; assignments: Record<string, number>; splitSubtotals: number[] }) => {
      return apiFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'split_bill', ...data }),
      })
    },
    onSuccess: () => {
      toast.success('Bill split successfully recorded')
      queryClient.invalidateQueries({ queryKey: ['pos', pid] })
      onClose()
    },
    onError: () => {
      toast.error('Failed to split bill')
    },
  })

  const handleApplySplit = () => {
    if (!order) return
    splitMutation.mutate({
      orderId: order.id,
      assignments,
      splitSubtotals,
    })
  }

  const handleReset = () => {
    setAssignments({})
  }

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-2xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Scissors className="h-4 w-4" />
            Split Bill — Order {order?.id}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex items-center gap-4">
            <label className="text-sm font-medium">Number of Splits</label>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() => { setSplitCount(Math.max(2, splitCount - 1)); handleReset() }}
                disabled={splitCount <= 2}
              >
                <Minus className="h-3 w-3" />
              </Button>
              <span className="w-8 text-center font-bold">{splitCount}</span>
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() => { setSplitCount(Math.min(5, splitCount + 1)); handleReset() }}
                disabled={splitCount >= 5}
              >
                <Plus className="h-3 w-3" />
              </Button>
            </div>
            <Button variant="ghost" size="sm" className="text-xs ml-auto" onClick={handleReset}>
              Reset Assignments
            </Button>
          </div>

          {/* Split subtotal cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
            {splitSubtotals.map((sub, idx) => (
              <div key={idx} className="rounded-lg border p-2 text-center">
                <div className="flex items-center justify-center gap-1 text-[10px] text-muted-foreground">
                  <Hash className="h-3 w-3" />
                  Split {idx + 1}
                </div>
                <p className="text-sm font-bold mt-1">{formatNPR(sub)}</p>
              </div>
            ))}
          </div>

          {/* Item assignments */}
          {order && (
            <div className="space-y-2">
              <p className="text-sm font-medium">Assign items to splits:</p>
              {order.items.map((item) => {
                const assigned = assignments[item.id] ?? 1
                return (
                  <div key={item.id} className="flex items-center gap-3 rounded-md border p-2.5">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">
                        {item.name} <span className="text-muted-foreground">×{item.quantity}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">{formatNPR(item.price * item.quantity)}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      {Array.from({ length: splitCount }, (_, idx) => idx + 1).map((n) => (
                        <Button
                          key={n}
                          variant={assigned === n ? 'default' : 'outline'}
                          size="sm"
                          className={`h-7 w-7 text-xs p-0 ${assigned === n ? '' : ''}`}
                          onClick={() => setAssignments((prev) => ({ ...prev, [item.id]: n }))}
                        >
                          {n}
                        </Button>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleApplySplit} disabled={splitMutation.isPending}>
            {splitMutation.isPending ? (
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent mr-1.5" />
            ) : (
              <Receipt className="h-3.5 w-3.5 mr-1.5" />
            )}
            Apply Split
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Link Recipe Dialog ──────────────────────────────────────────────
function LinkRecipeDialog({
  open,
  onClose,
  menuItem,
  onLinked,
}: {
  open: boolean
  onClose: () => void
  menuItem: MenuItem | null
  onLinked: () => void
}) {
  const [recipes, setRecipes] = useState<{ id: string; name: string; category?: string | null; servings: number; totalCost: number; costPerServing: number }[]>([])
  const [loading, setLoading] = useState(false)
  const [linking, setLinking] = useState(false)

  React.useEffect(() => {
    if (open) {
      setLoading(true)
      apiFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get_recipes' }),
      }).then((data: { recipes: typeof recipes }) => {
        setRecipes(data.recipes || [])
      }).catch(() => {
        toast.error('Failed to load recipes')
      }).finally(() => setLoading(false))
    }
  }, [open])

  const handleLink = async (recipeId: string) => {
    if (!menuItem) return
    setLinking(true)
    try {
      await apiFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'link_recipe', menuItemId: menuItem.id, recipeId }),
      })
      toast.success('Recipe linked successfully')
      onLinked()
      onClose()
    } catch {
      toast.error('Failed to link recipe')
    } finally {
      setLinking(false)
    }
  }

  const handleUnlink = async () => {
    if (!menuItem) return
    setLinking(true)
    try {
      await apiFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'link_recipe', menuItemId: menuItem.id, recipeId: null }),
      })
      toast.success('Recipe unlinked')
      onLinked()
      onClose()
    } catch {
      toast.error('Failed to unlink recipe')
    } finally {
      setLinking(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-lg max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ChefHat className="h-4 w-4 text-emerald-600" />
            Link Recipe
          </DialogTitle>
          <DialogDescription>
            {menuItem ? `Link a recipe to "${menuItem.name}" for cost calculation` : ''}
          </DialogDescription>
        </DialogHeader>

        {menuItem?.recipeId && (
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 p-3">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">Currently linked:</p>
                <p className="text-sm font-semibold">{menuItem.recipe?.name || menuItem.recipeId}</p>
                {menuItem.recipe?.costPerServing != null && (
                  <p className="text-xs text-muted-foreground">Cost/serving: {formatNPR(menuItem.recipe.costPerServing)}</p>
                )}
              </div>
              <Button variant="outline" size="sm" onClick={handleUnlink} disabled={linking} className="text-destructive hover:text-destructive">
                Unlink
              </Button>
            </div>
          </div>
        )}

        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">Available Recipes</p>
          {loading ? (
            <div className="space-y-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-12" />
              ))}
            </div>
          ) : recipes.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">No active recipes found. Create recipes in Inventory → Recipes / BOM.</p>
          ) : (
            <div className="space-y-1.5 max-h-[300px] overflow-y-auto">
              {recipes.map((r) => (
                <button
                  key={r.id}
                  onClick={() => handleLink(r.id)}
                  disabled={linking}
                  className={cn(
                    'w-full flex items-center justify-between rounded-lg border p-3 text-left transition-all hover:shadow-sm hover:border-emerald-300',
                    menuItem?.recipeId === r.id && 'border-emerald-400 bg-emerald-50/50 dark:bg-emerald-950/20',
                  )}
                >
                  <div>
                    <p className="text-sm font-medium">{r.name}</p>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      {r.category && <Badge variant="outline" className="text-[9px] px-1 py-0">{r.category}</Badge>}
                      <span>{r.servings} servings</span>
                      <span>Cost/serving: {formatNPR(r.costPerServing)}</span>
                    </div>
                  </div>
                  {menuItem?.recipeId === r.id ? (
                    <Badge className="text-[9px] bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-300">Linked</Badge>
                  ) : (
                    <ChefHat className="h-4 w-4 text-muted-foreground" />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ─── Main RestaurantView ────────────────────────────────────────────
export default function RestaurantView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const { data, isLoading } = usePosData('restaurant')
  const queryClient = useQueryClient()
  const [selectedTable, setSelectedTable] = useState<number | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [paymentOpen, setPaymentOpen] = useState(false)
  const [voidDialog, setVoidDialog] = useState<{ open: boolean; itemName: string; itemId: string }>({ open: false, itemName: '', itemId: '' })
  const [voidRefundOpen, setVoidRefundOpen] = useState(false)
  const [postToRoomOpen, setPostToRoomOpen] = useState(false)
  const [discountOpen, setDiscountOpen] = useState(false)
  const [splitBillOpen, setSplitBillOpen] = useState(false)
  const [isRemoving, setIsRemoving] = useState<string | null>(null)

  const tables = data?.tables ?? []
  const menuItems = data?.menuItems ?? []
  const orders = data?.orders ?? []
  const reservations = data?.guestReservations ?? []
  const stats = data?.stats

  const currentOrder = useMemo(() => {
    if (!selectedTable) return null
    return orders.find((o) => o.tableId === selectedTable) ?? null
  }, [selectedTable, orders])

  // Derive discount from server order data — always in sync after mutations
  const discountAmount = currentOrder?.discountAmount ?? 0



  // Get the first restaurant outlet ID for creating orders
  const restaurantOutletId = useMemo(() => {
    return data?.outlets?.find(o => o.type === 'restaurant')?.id ?? data?.outlets?.[0]?.id ?? ''
  }, [data?.outlets])

  const handleSelectTable = (id: number) => {
    setSelectedTable(selectedTable === id ? null : id)
  }

  // ─── Add Item Mutation ────────────────────────────────────────
  const addItemMutation = useMutation({
    mutationFn: async (params: { menuItemId: string; quantity: number }) => {
      return apiFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'add_item',
          orderId: currentOrder!.id,
          menuItemId: params.menuItemId,
          quantity: params.quantity,
        }),
      })
    },
    onMutate: () => {
      // Visible feedback while the POST is in flight — on slow networks /
      // cold-started servers this can take a while, and without a signal
      // users retry and stack duplicate items.
      toast.loading('Adding item to order…', { id: 'pos-add-item', duration: 120_000 })
    },
    onSuccess: () => {
      toast.success('Item added to order', { id: 'pos-add-item' })
      queryClient.invalidateQueries({ queryKey: ['pos', pid] })
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to add item', { id: 'pos-add-item' })
    },
  })

  // ─── Create Order + Add Item Mutation ────────────────────────
  const createAndAddMutation = useMutation({
    mutationFn: async (params: { menuItemId: string; quantity: number }) => {
      return apiFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_order',
          outletId: restaurantOutletId,
          tableNumber: selectedTable!,
          guestCount: 1,
          items: [{ menuItemId: params.menuItemId, quantity: params.quantity }],
        }),
      })
    },
    onMutate: () => {
      // Creating an order can take 30-60s on a cold-started server — show
      // progress so users never fire blind retries.
      toast.loading(`Opening table ${selectedTable} and adding item…`, { id: 'pos-create-order', duration: 120_000 })
    },
    onSuccess: () => {
      toast.success(`Order started for table ${selectedTable}`, { id: 'pos-create-order' })
      queryClient.invalidateQueries({ queryKey: ['pos', pid] })
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to create order', { id: 'pos-create-order' })
    },
  })

  const updateItemQtyMutation = useMutation({
    mutationFn: async (params: { itemId: string; quantity: number }) => {
      return apiFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_item_qty',
          itemId: params.itemId,
          quantity: params.quantity,
        }),
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pos', pid] })
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to update quantity')
    },
  })

  const handleAddItem = (item: MenuItem) => {
    if (currentOrder) {
      addItemMutation.mutate({ menuItemId: item.id, quantity: 1 })
    } else if (selectedTable) {
      createAndAddMutation.mutate({ menuItemId: item.id, quantity: 1 })
    } else {
      toast.error('Please select a table first')
    }
  }

  const handleUpdateQty = (itemId: string, delta: number) => {
    if (!currentOrder) return
    const existingItem = currentOrder.items.find((i) => i.id === itemId)
    if (!existingItem) return
    const newQty = existingItem.quantity + delta
    if (newQty <= 0) {
      // Trigger void dialog
      handleRemoveItem(itemId)
      return
    }
    updateItemQtyMutation.mutate({ itemId, quantity: newQty })
  }

  const handleRemoveItem = (itemId: string) => {
    const item = currentOrder?.items.find((i) => i.id === itemId)
    if (item) {
      setVoidDialog({ open: true, itemName: item.name, itemId })
    }
  }

  const handleConfirmVoid = (reason: string) => {
    setIsRemoving(voidDialog.itemId)
    // Update item status to voided
    apiFetch('/api/pos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_item_status', itemId: voidDialog.itemId, status: 'voided' }),
    }).then(() => {
      toast.success(`Item "${voidDialog.itemName}" voided. Reason: ${reason}`)
      queryClient.invalidateQueries({ queryKey: ['pos', pid] })
      setIsRemoving(null)
    }).catch(() => {
      toast.error('Failed to void item')
      setIsRemoving(null)
    })
  }

  const { totalRate } = useTaxRate(restaurantOutletId)
  const subtotal = currentOrder?.items.reduce((s, i) => s + i.price * i.quantity, 0) ?? 0
  const tax = Math.round((subtotal - discountAmount) * (totalRate / 100))
  const total = subtotal - discountAmount + tax

  // ── Void/Refund Order Mutation ──────────────────────────────
  const voidRefundMutation = useMutation({
    mutationFn: async (params: { action: 'void' | 'refund'; reason: string }) => {
      return apiFetch(`/api/pos/${currentOrder!.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: params.action, reason: params.reason }),
      })
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['pos', pid] })
      queryClient.invalidateQueries({ queryKey: ['inventory', pid] })
      toast.success(variables.action === 'void' ? 'Order voided successfully' : 'Order refunded successfully')
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to void/refund order')
    },
  })

  if (isLoading || !data) {
    return (
      <div className="space-y-2">
        <div className="grid grid-cols-3 gap-2">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-20 rounded-lg" />
          ))}
        </div>
        <Skeleton className="h-[500px] rounded-lg" />
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {/* Stats Bar */}
      {stats && <StatsBar stats={stats} />}

      {/* Main Layout */}
      <div className="grid gap-2 lg:grid-cols-[1fr_380px]">
        {/* Left: Table Grid */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">Floor Plan</h2>
            <div className="flex items-center gap-3 text-[10px] text-muted-foreground">
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" /> Available</span>
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-blue-500" /> Occupied</span>
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-500" /> Reserved</span>
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-gray-400" /> Cleaning</span>
            </div>
          </div>
          <TableGrid
            tables={tables}
            selectedTable={selectedTable}
            onSelect={handleSelectTable}
          />

          {/* Status summary */}
          <div className="flex gap-2 text-xs text-muted-foreground">
            <span>{tables.filter((t) => t.status === 'available').length} Available</span>
            <span>{tables.filter((t) => t.status === 'occupied').length} Occupied</span>
            <span>{tables.filter((t) => t.status === 'reserved').length} Reserved</span>
            <span>{tables.filter((t) => t.status === 'needs_cleaning').length} Cleaning</span>
          </div>
        </div>

        {/* Right: Order Panel */}
        <OrderPanel
          order={currentOrder}
          selectedTable={selectedTable}
          onUpdateQty={handleUpdateQty}
          onRemoveItem={handleRemoveItem}
          onOpenMenu={() => setMenuOpen(true)}
          onPay={() => setPaymentOpen(true)}
          onPostToRoom={() => setPostToRoomOpen(true)}
          onOpenDiscount={() => setDiscountOpen(true)}
          onOpenSplitBill={() => setSplitBillOpen(true)}
          onVoidRefund={() => setVoidRefundOpen(true)}
          isRemoving={isRemoving}
          discountAmount={discountAmount}
          outletId={restaurantOutletId}
        />
      </div>

      {/* Menu Browser Sheet */}
      <MenuBrowserSheet
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        menuItems={menuItems}
        onAddItem={handleAddItem}
        onLinkRecipe={() => {
          // Recipe linking handled internally by MenuBrowserSheet
        }}
      />

      {/* Payment Dialog */}
      <PaymentDialog
        open={paymentOpen}
        onClose={() => setPaymentOpen(false)}
        total={total}
        orderId={currentOrder?.id ?? null}
      />

      {/* Void Dialog */}
      <VoidDialog
        open={voidDialog.open}
        onClose={() => setVoidDialog({ ...voidDialog, open: false })}
        onConfirm={handleConfirmVoid}
        itemName={voidDialog.itemName}
      />

      {/* Void/Refund Order Dialog */}
      <VoidRefundDialog
        open={voidRefundOpen}
        onClose={() => setVoidRefundOpen(false)}
        onConfirm={(action, reason) => voidRefundMutation.mutate({ action, reason })}
        orderId={currentOrder?.id ?? null}
      />

      {/* Post to Room Dialog */}
      <PostToRoomDialog
        open={postToRoomOpen}
        onClose={() => setPostToRoomOpen(false)}
        reservations={reservations}
        amount={total}
      />

      {/* Discount Dialog */}
      <DiscountDialog
        open={discountOpen}
        onClose={() => setDiscountOpen(false)}
        orderId={currentOrder?.id ?? null}
        subtotal={subtotal}
        discountAmount={discountAmount}
      />

      {/* Split Bill Dialog */}
      <SplitBillDialog
        open={splitBillOpen}
        onClose={() => setSplitBillOpen(false)}
        order={currentOrder}
      />
    </div>
  )
}
