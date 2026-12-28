'use client'

import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Package, DollarSign, AlertTriangle, ClipboardList, FileText, Truck,
  Star, Plus, ArrowUpDown, TrendingUp, CalendarClock,
  UtensilsCrossed, BedDouble, Sparkles, Wrench, ShoppingCart, CircleDot, PackageCheck, History, ArrowRight,
  ReceiptText, TrendingDown,
} from 'lucide-react'
import { cn, formatNPR } from '@/lib/utils'
import { usePropertyStore, useNavigationStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/states'

// ── Types ────────────────────────────────────────────────────
interface InventoryItem {
  id: string
  name: string
  category: string
  unit: string
  currentStock: number
  reorderPoint: number
  unitCost: number
  minStock: number
  maxStock: number
  active: boolean
}

interface Vendor {
  id: string
  name: string
  category: string
  rating: number
  totalOrders: number
  lastOrderDate: string
  status: string
}

interface RequisitionsResponse {
  requisitions: { id: string; status: string }[]
  total: number
  summary: { pending: number; approved: number; received: number }
}

interface PurchaseOrderLite {
  id: string
  poNumber: string
  vendor: string
  status: string
  totalAmount: number
  date: string
}

interface PurchaseBillLite {
  id: string
  billNumber: string
  billDate: string
  totalAmount: number
  paymentStatus: string
}

interface ConsumptionEntryLite {
  reference: string
  date: string
  source: 'manual' | 'pos' | 'adjustment'
  totalValue: number
}

interface MovementLite {
  id: string
  type: string
  quantity: number
  createdAt: string
  inventoryItem?: { name: string; unit: string }
}

// ── Category icons & colors ───────────────────────────────────
const CATEGORY_META: Record<string, { icon: typeof Package; color: string; bg: string }> = {
  'F&B': { icon: UtensilsCrossed, color: 'text-orange-600', bg: 'bg-orange-100 dark:bg-orange-950' },
  'F&B Supplies': { icon: UtensilsCrossed, color: 'text-orange-600', bg: 'bg-orange-100 dark:bg-orange-950' },
  'Linen': { icon: BedDouble, color: 'text-blue-600', bg: 'bg-blue-100 dark:bg-blue-950' },
  'Amenities': { icon: Sparkles, color: 'text-purple-600', bg: 'bg-purple-100 dark:bg-purple-950' },
  'HK Supplies': { icon: ShoppingCart, color: 'text-teal-600', bg: 'bg-teal-100 dark:bg-teal-950' },
  'Maintenance': { icon: Wrench, color: 'text-amber-600', bg: 'bg-amber-100 dark:bg-amber-950' },
  'Technology': { icon: TrendingUp, color: 'text-indigo-600', bg: 'bg-indigo-100 dark:bg-indigo-950' },
}

const DEFAULT_CATEGORY_META = { icon: Package, color: 'text-gray-600', bg: 'bg-gray-100 dark:bg-gray-900' }

// ── API helpers ──────────────────────────────────────────────
function fetchInventory() {

  return apiFetch<{ items: InventoryItem[] }>('/api/inventory')
}

function fetchVendors() {
  return apiFetch<{ vendors: Vendor[] }>('/api/vendors')
}

function fetchRequisitions() {
  return apiFetch<RequisitionsResponse>('/api/requisitions')
}

// ── Component ────────────────────────────────────────────────
export function InventoryDashboardView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const navigateTo = useNavigationStore(s => s.navigateTo)
  const go = (tab: string) => navigateTo('inventory', tab)

  // ── Queries ─────────────────────────────────────────────────
  const { data: inventoryData, isLoading: invLoading, isError: invIsError, error: invError, refetch: refetchInventory } = useQuery({
    queryKey: ['inventory', pid],
    queryFn: fetchInventory,
  })

  const { data: vendorsData, isLoading: vendorsLoading, isError: vendorsIsError, error: vendorsError, refetch: refetchVendors } = useQuery({
    queryKey: ['vendors', pid],
    queryFn: fetchVendors,
  })

  // Requisitions feed the KPI counts — a failure degrades gracefully to 0.
  const { data: requisitionsData, isLoading: reqsLoading } = useQuery({
    queryKey: ['requisitions', pid],
    queryFn: fetchRequisitions,
  })

  // Purchase orders power the Open-POs / deliveries KPIs + pipeline card.
  const { data: poData } = useQuery({
    queryKey: ['purchase-orders', pid],
    queryFn: () => apiFetch<{ purchaseOrders: PurchaseOrderLite[] }>('/api/inventory/purchase-orders'),
  })

  // Purchase bills (direct vendor purchases) power the month-purchase KPI card.
  const { data: billsData } = useQuery({
    queryKey: ['purchase-bills', pid],
    queryFn: () => apiFetch<{ bills: PurchaseBillLite[] }>('/api/inventory/purchase-bills'),
  })

  // Consumption entries power the month-consumption KPI card.
  const { data: consumptionData } = useQuery({
    queryKey: ['consumption', pid],
    queryFn: () => apiFetch<{ entries: ConsumptionEntryLite[] }>('/api/inventory/consumption?pageSize=200'),
  })

  // Movements power the Recent Activity feed.
  const { data: movementsData } = useQuery({
    queryKey: ['stock-movements', pid],
    queryFn: () => apiFetch<{ movements: MovementLite[] }>('/api/inventory/movements?pageSize=8'),
  })

  const items: InventoryItem[] = useMemo(() => inventoryData?.items ?? [], [inventoryData])
  const vendors: Vendor[] = useMemo(() => vendorsData?.vendors ?? [], [vendorsData])
  const requisitions = useMemo(() => requisitionsData?.requisitions ?? [], [requisitionsData])
  const purchaseOrders = useMemo(() => poData?.purchaseOrders ?? [], [poData])
  const recentMovements = useMemo(() => movementsData?.movements ?? [], [movementsData])
  const purchaseBills = useMemo(() => billsData?.bills ?? [], [billsData])
  const consumptionEntries = useMemo(() => consumptionData?.entries ?? [], [consumptionData])

  // ── Derived KPIs ────────────────────────────────────────────
  const kpis = useMemo(() => {
    const totalItems = items.length
    const totalValue = items.reduce((sum, item) => sum + item.currentStock * item.unitCost, 0)
    const lowStockItems = items.filter((i) => i.currentStock <= i.reorderPoint)

    // Requisition + purchase-order counts from their own APIs
    const pendingRequisitions = requisitions.filter((r) => r.status === 'pending').length
    // Open POs = everything not yet delivered/cancelled
    const openPOs = purchaseOrders.filter((po) =>
      ['draft', 'pending', 'approved', 'ordered', 'partial'].includes(po.status)).length
    // Pending deliveries = approved/ordered/partial POs still awaiting full receipt
    const pendingDeliveries = purchaseOrders.filter((po) =>
      ['approved', 'ordered', 'partial'].includes(po.status)).length

    // Purchase-sheet & consumption monthly KPIs (connected tabs)
    const now = new Date()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
    const monthPurchaseValue = purchaseBills
      .filter((b) => new Date(b.billDate).getTime() >= monthStart)
      .reduce((s, b) => s + b.totalAmount, 0)
    const monthConsumptionValue = consumptionEntries
      .filter((e) => new Date(e.date).getTime() >= monthStart)
      .reduce((s, e) => s + e.totalValue, 0)

    return { totalItems, totalValue, lowStockAlerts: lowStockItems.length, pendingRequisitions, openPOs, pendingDeliveries, monthPurchaseValue, monthConsumptionValue }
  }, [items, requisitions, purchaseOrders, purchaseBills, consumptionEntries])

  // ── PO pipeline breakdown (replaces the static "Expiring Soon" card) ──
  const poPipeline = useMemo(() => {
    const stages = ['draft', 'pending', 'approved', 'ordered', 'partial', 'delivered', 'cancelled'] as const
    return stages.map((s) => ({
      stage: s,
      count: purchaseOrders.filter((po) => po.status === s).length,
    }))
  }, [purchaseOrders])

  // ── Category distribution ──────────────────────────────────
  const categoryDistribution = useMemo(() => {
    const map = new Map<string, number>()
    items.forEach((item) => {
      map.set(item.category, (map.get(item.category) || 0) + 1)
    })
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
  }, [items])

  // ── Low stock items (sorted by urgency) ──────────────────
  const lowStockItems = useMemo(() => {
    return items
      .filter((i) => i.currentStock <= i.reorderPoint)
      .sort((a, b) => {
        const aRatio = a.maxStock > 0 ? a.currentStock / a.maxStock : 0
        const bRatio = b.maxStock > 0 ? b.currentStock / b.maxStock : 0
        return aRatio - bRatio
      })
  }, [items])

  // ── Top vendors ────────────────────────────────────────────
  const topVendors = useMemo(() => {
    return [...vendors]
      .filter((v) => v.status === 'active')
      .sort((a, b) => b.totalOrders - a.totalOrders)
      .slice(0, 5)
  }, [vendors])

  // ── Loading state ──────────────────────────────────────────
  if (invLoading || vendorsLoading || reqsLoading) {
    return (
      <div className="space-y-1.5">
        <LoadingState variant="cards" count={6} className="gap-2 p-0" />
        <LoadingState variant="detail" className="p-4 pb-6" />
      </div>
    )
  }

  // ③ Error State — the inventory query is fatal for this dashboard
  if (invIsError) {
    return (
      <ErrorState
        message={(invError as Error)?.message}
        onRetry={() => void refetchInventory()}
        retryLabel="Reload dashboard"
      />
    )
  }

  return (
    <div className="space-y-1.5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Inventory Dashboard</h1>
          <p className="text-xs text-muted-foreground">Central overview of inventory, stock levels and activity</p>
        </div>
      </div>

      {/* ── KPI Cards ─────────────────────────────────────────── */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-950">
              <Package className="h-5 w-5 text-blue-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Total Items</p>
              <p className="text-lg font-bold">{kpis.totalItems}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-100 dark:bg-green-950">
              <DollarSign className="h-5 w-5 text-green-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Total Value</p>
              <p className="text-lg font-bold">{formatNPR(kpis.totalValue)}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-100 dark:bg-red-950">
              <AlertTriangle className="h-5 w-5 text-red-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Low Stock Alerts</p>
              <p className="text-lg font-bold text-red-600">{kpis.lowStockAlerts}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950">
              <ClipboardList className="h-5 w-5 text-amber-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Pending Requisitions</p>
              <p className="text-lg font-bold text-amber-600">{kpis.pendingRequisitions}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-purple-100 dark:bg-purple-950">
              <FileText className="h-5 w-5 text-purple-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Open POs</p>
              <p className="text-lg font-bold text-purple-600">{kpis.openPOs}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-cyan-100 dark:bg-cyan-950">
              <Truck className="h-5 w-5 text-cyan-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Pending Deliveries</p>
              <p className="text-lg font-bold text-cyan-600">{kpis.pendingDeliveries}</p>
            </div>
          </div>
        </Card>
        <Card
          className="cursor-pointer p-2.5 transition-colors hover:border-cyan-400 dark:hover:border-cyan-700"
          onClick={() => go('purchase-sheet')}
          role="link"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && go('purchase-sheet')}
        >
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-teal-100 dark:bg-teal-950">
              <ReceiptText className="h-5 w-5 text-teal-600" />
            </div>
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">Purchases This Month</p>
              <p className="truncate text-lg font-bold text-teal-600">{formatNPR(kpis.monthPurchaseValue)}</p>
            </div>
          </div>
        </Card>
        <Card
          className="cursor-pointer p-2.5 transition-colors hover:border-orange-400 dark:hover:border-orange-700"
          onClick={() => go('consumption')}
          role="link"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && go('consumption')}
        >
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-orange-100 dark:bg-orange-950">
              <TrendingDown className="h-5 w-5 text-orange-600" />
            </div>
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">Consumption This Month</p>
              <p className="truncate text-lg font-bold text-orange-600">{formatNPR(kpis.monthConsumptionValue)}</p>
            </div>
          </div>
        </Card>
      </div>

      {/* ── Quick Actions ───────────────────────────────────── */}
      <Card className="p-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">Quick Actions:</span>
          <Button variant="outline" size="sm" className="gap-1" onClick={() => go('stock')}>
            <Plus className="h-3.5 w-3.5" /> Add Item
          </Button>
          <Button variant="outline" size="sm" className="gap-1" onClick={() => go('requisitions')}>
            <ClipboardList className="h-3.5 w-3.5" /> New Requisition
          </Button>
          <Button variant="outline" size="sm" className="gap-1" onClick={() => go('purchase-orders')}>
            <FileText className="h-3.5 w-3.5" /> New PO
          </Button>
          <Button variant="outline" size="sm" className="gap-1" onClick={() => go('purchase-sheet')}>
            <ReceiptText className="h-3.5 w-3.5" /> New Purchase
          </Button>
          <Button variant="outline" size="sm" className="gap-1" onClick={() => go('consumption')}>
            <TrendingDown className="h-3.5 w-3.5" /> Add Consumption
          </Button>
          <Button variant="outline" size="sm" className="gap-1" onClick={() => go('adjustments')}>
            <ArrowUpDown className="h-3.5 w-3.5" /> Stock Adjustment
          </Button>
        </div>
      </Card>

      {/* ── Middle Row: Category Distribution + Low Stock Alerts ── */}
      <div className="grid gap-2 lg:grid-cols-2">
        {/* Category Distribution */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium">Category Distribution</CardTitle>
          </CardHeader>
          <CardContent className="p-2 pt-0">
            <div className="space-y-2">
              {categoryDistribution.length === 0 ? (
                <EmptyState
                  size="sm"
                  icon={Package}
                  title="No items in inventory yet"
                  description="Categories appear here once stock items are added."
                  action={
                    <Button size="sm" variant="outline" className="gap-1" onClick={() => go('stock')}>
                      <Plus className="h-3.5 w-3.5" />
                      Add Item
                    </Button>
                  }
                />
              ) : (
                categoryDistribution.map((cat) => {
                  const meta = CATEGORY_META[cat.name] || DEFAULT_CATEGORY_META
                  const Icon = meta.icon
                  const percentage = kpis.totalItems > 0 ? Math.round((cat.count / kpis.totalItems) * 100) : 0
                  return (
                    <div key={cat.name} className="flex items-center gap-2">
                      <div className={cn('flex h-8 w-8 items-center justify-center rounded-md', meta.bg)}>
                        <Icon className={cn('h-4 w-4', meta.color)} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between text-sm mb-1">
                          <span className="font-medium truncate">{cat.name}</span>
                          <span className="text-muted-foreground text-xs ml-2">
                            {cat.count} items ({percentage}%)
                          </span>
                        </div>
                        <Progress value={percentage} className="h-1.5" />
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </CardContent>
        </Card>

        {/* Low Stock Alerts */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-red-500" />
              Low Stock Alerts
            </CardTitle>
          </CardHeader>
          <CardContent className="p-2 pt-0">
            <ScrollArea className="max-h-[260px]">
              {lowStockItems.length === 0 ? (
                <EmptyState
                  size="sm"
                  icon={PackageCheck}
                  title="All items are above reorder level"
                  description="Low stock alerts will appear here when items fall to their reorder point."
                />
              ) : (
                <div className="space-y-2">
                  {lowStockItems.map((item) => {
                    const percentage = item.maxStock > 0 ? Math.round((item.currentStock / item.maxStock) * 100) : 0
                    const isCritical = item.currentStock <= item.minStock
                    return (
                      <div key={item.id} className={cn(
                        'flex items-center gap-2 p-2 rounded-lg border',
                        isCritical
                          ? 'border-red-200 bg-red-50/50 dark:border-red-900 dark:bg-red-950/30'
                          : 'border-amber-200 bg-amber-50/50 dark:border-amber-900 dark:bg-amber-950/30'
                      )}>
                        <CircleDot className={cn('h-3 w-3 shrink-0', isCritical ? 'text-red-500' : 'text-amber-500')} />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium truncate">{item.name}</p>
                          <p className="text-xs text-muted-foreground">{item.category} &middot; Reorder at {item.reorderPoint} {item.unit}</p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className={cn('text-sm font-bold', isCritical ? 'text-red-600' : 'text-amber-600')}>
                            {item.currentStock} {item.unit}
                          </p>
                          <Progress value={Math.min(100, percentage)} className="h-1 w-16 mt-1" />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </ScrollArea>
          </CardContent>
        </Card>
      </div>

      {/* ── Bottom Row: Recent Activity + Top Vendors + Expiring Soon ── */}
      <div className="grid gap-2 lg:grid-cols-3">
        {/* Recent Activity — live feed from the stock movement ledger */}
        <Card className="lg:col-span-1">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <History className="h-4 w-4 text-cyan-600" />
              Recent Activity
            </CardTitle>
          </CardHeader>
          <CardContent className="p-2 pt-0">
            <ScrollArea className="max-h-[300px]">
              {recentMovements.length === 0 ? (
                <EmptyState
                  size="sm"
                  icon={PackageCheck}
                  title="No recent inventory activity"
                  description="Activity will appear here as stock is received, adjusted, or transferred."
                />
              ) : (
                <div className="space-y-1.5">
                  {recentMovements.map((m) => {
                    const inMotion = m.quantity > 0
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => go('adjustments')}
                        className="flex w-full items-center gap-2 rounded-lg border p-2 text-left transition-colors hover:bg-muted/50"
                        title="Open Stock Adjustments"
                      >
                        <span className={cn(
                          'flex h-7 w-7 shrink-0 items-center justify-center rounded-md',
                          inMotion
                            ? 'bg-green-100 dark:bg-green-950'
                            : 'bg-red-100 dark:bg-red-950',
                        )}>
                          <ArrowRight className={cn('size-3.5', inMotion ? 'rotate-[-90deg] text-green-600' : 'rotate-90 text-red-600')} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium">{m.inventoryItem?.name ?? 'Unknown item'}</p>
                          <p className="text-[11px] text-muted-foreground">
                            <span className="capitalize">{m.type.replace('-', ' ')}</span> ·{' '}
                            {new Date(m.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}{' '}
                            {new Date(m.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                          </p>
                        </div>
                        <span className={cn('shrink-0 text-xs font-bold', inMotion ? 'text-green-600' : 'text-red-600')}>
                          {inMotion ? '+' : ''}{m.quantity}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </ScrollArea>
          </CardContent>
        </Card>

        {/* Top Vendors */}
        <Card className="lg:col-span-1">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium">Top Vendors</CardTitle>
          </CardHeader>
          <CardContent className="p-2 pt-0">
            <Table scrollClassName="max-h-[300px] overflow-y-auto">
                <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                  <TableRow>
                    <TableHead>Vendor</TableHead>
                    <TableHead className="text-center">Rating</TableHead>
                    <TableHead className="text-center">Orders</TableHead>
                    <TableHead className="hidden sm:table-cell">Last Order</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {vendorsIsError ? (
                    // ③ Error State (inline) — vendors query failed, dashboard degrades gracefully
                    <TableRow>
                      <TableCell colSpan={4}>
                        <ErrorState
                          variant="inline"
                          message={(vendorsError as Error)?.message}
                          onRetry={() => void refetchVendors()}
                          retryLabel="Reload vendors"
                        />
                      </TableCell>
                    </TableRow>
                  ) : topVendors.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4}>
                        <EmptyState
                          size="sm"
                          icon={Truck}
                          title="No active vendors yet"
                          description="Add vendors to see your top suppliers here."
                          action={
                            <Button size="sm" variant="outline" onClick={() => go('vendors')}>
                              Add Vendor
                            </Button>
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ) : (
                    topVendors.map((vendor) => (
                      <TableRow key={vendor.id}>
                        <TableCell className="text-xs font-medium truncate max-w-[100px]">{vendor.name}</TableCell>
                        <TableCell className="text-center">
                          <div className="flex items-center justify-center gap-1">
                            <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                            <span className="text-xs font-medium">{vendor.rating.toFixed(1)}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-center text-xs font-medium">{vendor.totalOrders}</TableCell>
                        <TableCell className="hidden sm:table-cell text-xs text-muted-foreground">
                          {vendor.lastOrderDate
                            ? new Date(vendor.lastOrderDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
                            : '—'}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
            </Table>
          </CardContent>
        </Card>

        {/* PO Pipeline — live purchase-order status breakdown (replaces the
            static "Expiring Soon" placeholder; expiry tracking has no schema
            field yet — see Recipes/BOM for batch-level work) */}
        <Card className="lg:col-span-1">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <FileText className="h-4 w-4 text-purple-500" />
              PO Pipeline
            </CardTitle>
          </CardHeader>
          <CardContent className="p-2 pt-0">
            <ScrollArea className="max-h-[300px]">
              {purchaseOrders.length === 0 ? (
                <EmptyState
                  size="sm"
                  icon={FileText}
                  title="No purchase orders yet"
                  description="Raise a PO from a vendor or generate one from an approved requisition."
                  action={
                    <Button size="sm" variant="outline" className="gap-1" onClick={() => go('purchase-orders')}>
                      <Plus className="h-3.5 w-3.5" />
                      New PO
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-2">
                  {poPipeline.map((p) => {
                    const total = purchaseOrders.length
                    const pct = total > 0 ? Math.round((p.count / total) * 100) : 0
                    const stageMeta: Record<string, string> = {
                      draft: 'text-gray-600',
                      pending: 'text-amber-600',
                      approved: 'text-green-600',
                      ordered: 'text-purple-600',
                      partial: 'text-cyan-600',
                      delivered: 'text-teal-600',
                      cancelled: 'text-red-600',
                    }
                    return (
                      <button
                        key={p.stage}
                        type="button"
                        onClick={() => go('purchase-orders')}
                        className="flex w-full items-center gap-2 text-left"
                        title="Open Purchase Orders"
                      >
                        <span className={cn('w-[76px] shrink-0 text-xs font-medium capitalize', stageMeta[p.stage])}>
                          {p.stage}
                        </span>
                        <Progress value={pct} className="h-1.5 flex-1" />
                        <span className="w-[30px] shrink-0 text-right text-xs font-bold">{p.count}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </ScrollArea>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
