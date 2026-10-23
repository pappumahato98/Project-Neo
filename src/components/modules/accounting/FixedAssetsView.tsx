'use client'

import { toast } from 'sonner'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { AccountingError } from './AccountingErrorBoundary'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog'
import {
  Tabs, TabsList, TabsTrigger, TabsContent,
} from '@/components/ui/tabs'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import {
  Building, Truck, Monitor, Sofa, Wrench, Calculator,
  TrendingDown, Plus, Pencil, Trash2, DollarSign, Calendar,
  AlertTriangle, Play, History,
} from 'lucide-react'
import { useState, useMemo } from 'react'
import { formatNPR, cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'

// ── Types ────────────────────────────────────────────────────

type AssetCategory = 'Furniture' | 'Fixtures' | 'Equipment' | 'Vehicles' | 'IT Equipment' | 'Land' | 'Building'
type DepreciationMethod = 'Straight Line' | 'Declining Balance' | 'Units of Production'
type AssetStatus = 'Active' | 'Disposed' | 'Under Review'

interface FixedAsset {
  id: string
  name: string
  category: AssetCategory
  location: string
  purchaseDate: string
  purchaseCost: number
  salvageValue: number
  depreciationMethod: DepreciationMethod
  usefulLifeYears: number
  glAccountId?: string
  glAccountName?: string
  glAccountCode?: string
  accumulatedDepreciation: number
  bookValue: number
  status: AssetStatus
  disposedAt?: string
  disposalValue?: number
  disposalReason?: string
  createdAt: string
  updatedAt: string
}

interface DisposalRecord {
  id: string
  assetId: string
  assetName: string
  originalCost: number
  accumulatedDepAtDisposal: number
  disposalDate: string
  disposalValue: number
  gainLoss: number
  reason: string
}

interface AssetsData {
  assets: FixedAsset[]
  stats: {
    totalAssets: number
    totalBookValue: number
    totalAccumDep: number
    dueForReview: number
  }
}

interface DisposalsData {
  disposals: DisposalRecord[]
}

interface DepreciationEntry {
  id: string
  assetId: string
  asset: {
    id: string
    name: string
    category: string
    purchaseCost: number
    accumulatedDepreciation: number
    bookValue: number
    depreciationMethod: string
  }
  period: string
  amount: number
  method: string
  bookValueBefore: number
  bookValueAfter: number
  createdAt: string
}

interface DepreciationData {
  entries: DepreciationEntry[]
  stats: {
    totalEntries: number
    totalDepreciation: number
    uniqueAssets: number
    periods: string[]
  }
}

interface DepreciationResult {
  period: string
  results: {
    assetId: string
    assetName: string
    method: string
    amount: number
    bookValueBefore: number
    bookValueAfter: number
    skipped: boolean
  }[]
  summary: {
    totalAssets: number
    depreciated: number
    skipped: number
    totalDepreciation: number
  }
}

interface LedgerAccount {
  id: string
  code: string
  name: string
  type: string
  active: boolean
}

// ── Constants ────────────────────────────────────────────────

const ASSET_CATEGORIES: AssetCategory[] = [
  'Furniture', 'Fixtures', 'Equipment', 'Vehicles', 'IT Equipment', 'Land', 'Building',
]

const DEPRECIATION_METHODS: DepreciationMethod[] = [
  'Straight Line', 'Declining Balance', 'Units of Production',
]

const STATUS_OPTIONS: AssetStatus[] = ['Active', 'Disposed', 'Under Review']

const categoryIcons: Record<AssetCategory, React.ReactNode> = {
  Furniture: <Sofa className="h-3.5 w-3.5" />,
  Fixtures: <Wrench className="h-3.5 w-3.5" />,
  Equipment: <Wrench className="h-3.5 w-3.5" />,
  Vehicles: <Truck className="h-3.5 w-3.5" />,
  'IT Equipment': <Monitor className="h-3.5 w-3.5" />,
  Land: <Building className="h-3.5 w-3.5" />,
  Building: <Building className="h-3.5 w-3.5" />,
}

const statusColors: Record<AssetStatus, string> = {
  Active: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 border-green-200 dark:border-green-800',
  Disposed: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border-slate-200 dark:border-slate-700',
  'Under Review': 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-amber-200 dark:border-amber-800',
}

const categoryColors: Record<AssetCategory, string> = {
  Furniture: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400',
  Fixtures: 'bg-teal-100 text-teal-700 dark:bg-teal-900/30 dark:text-teal-400',
  Equipment: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-400',
  Vehicles: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400',
  'IT Equipment': 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-400',
  Land: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
  Building: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400',
}

// ── Depreciation Calculation ─────────────────────────────────

function calculateAnnualDepreciation(asset: FixedAsset): number {

  if (asset.usefulLifeYears <= 0) return 0
  if (asset.depreciationMethod === 'Straight Line') {
    return (asset.purchaseCost - asset.salvageValue) / asset.usefulLifeYears
  }
  if (asset.depreciationMethod === 'Declining Balance') {
    // Double declining balance rate
    const rate = (2 / asset.usefulLifeYears)
    return asset.bookValue * rate
  }
  // Units of Production — simplified as straight-line fallback
  return (asset.purchaseCost - asset.salvageValue) / asset.usefulLifeYears
}

function calculateMonthlyDepreciation(asset: FixedAsset): number {
  return calculateAnnualDepreciation(asset) / 12
}

/** Compute accumulated depreciation up to a given year from purchase */
function accumulatedDepUpToYear(asset: FixedAsset, year: number): number {
  const purchaseYear = new Date(asset.purchaseDate).getFullYear()
  const yearsElapsed = Math.max(0, year - purchaseYear)
  if (asset.depreciationMethod === 'Straight Line') {
    const annual = (asset.purchaseCost - asset.salvageValue) / asset.usefulLifeYears
    return Math.min(annual * yearsElapsed, asset.purchaseCost - asset.salvageValue)
  }
  if (asset.depreciationMethod === 'Declining Balance') {
    // Simplified: use DB formula up to year
    const rate = 2 / asset.usefulLifeYears
    let bookValue = asset.purchaseCost
    let accumDep = 0
    for (let i = 0; i < yearsElapsed; i++) {
      const dep = bookValue * rate
      if (bookValue - dep < asset.salvageValue) {
        accumDep += (bookValue - asset.salvageValue)
        break
      }
      accumDep += dep
      bookValue -= dep
    }
    return Math.min(accumDep, asset.purchaseCost - asset.salvageValue)
  }
  // Units of Production — straight-line fallback
  const annual = (asset.purchaseCost - asset.salvageValue) / asset.usefulLifeYears
  return Math.min(annual * yearsElapsed, asset.purchaseCost - asset.salvageValue)
}

// ── Component ────────────────────────────────────────────────

export function FixedAssetsView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()

  // Tab state
  const [activeTab, setActiveTab] = useState('register')

  // Asset Register filters
  const [categoryFilter, setCategoryFilter] = useState<string>('')
  const [locationFilter, setLocationFilter] = useState<string>('')
  const [statusFilter, setStatusFilter] = useState<string>('')

  // Depreciation schedule filters
  const currentYear = new Date().getFullYear()
  const [depYear, setDepYear] = useState<number>(currentYear)
  const [showMonthly, setShowMonthly] = useState(false)

  // Dialog state
  const [createOpen, setCreateOpen] = useState(false)
  const [editAsset, setEditAsset] = useState<FixedAsset | null>(null)
  const [deleteAsset, setDeleteAsset] = useState<FixedAsset | null>(null)
  const [disposalOpen, setDisposalOpen] = useState(false)

  // Add/Edit form state
  const [formName, setFormName] = useState('')
  const [formCategory, setFormCategory] = useState<AssetCategory>('Equipment')
  const [formLocation, setFormLocation] = useState('')
  const [formPurchaseDate, setFormPurchaseDate] = useState('')
  const [formPurchaseCost, setFormPurchaseCost] = useState('')
  const [formSalvageValue, setFormSalvageValue] = useState('0')
  const [formDepMethod, setFormDepMethod] = useState<DepreciationMethod>('Straight Line')
  const [formUsefulLife, setFormUsefulLife] = useState('')
  const [formGlAccountId, setFormGlAccountId] = useState('')

  // Disposal form state
  const [disposalAssetId, setDisposalAssetId] = useState('')
  const [disposalDate, setDisposalDate] = useState('')
  const [disposalValue, setDisposalValue] = useState('')
  const [disposalReason, setDisposalReason] = useState('')

  // Depreciation run state
  const [depRunOpen, setDepRunOpen] = useState(false)
  const [depPeriod, setDepPeriod] = useState(() => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  })
  const [depPreview, setDepPreview] = useState<DepreciationResult | null>(null)

  // ── Data Fetching ──────────────────────────────────────────

  const assetParams = new URLSearchParams()
  if (categoryFilter) assetParams.set('category', categoryFilter)
  if (locationFilter) assetParams.set('location', locationFilter)
  if (statusFilter) assetParams.set('status', statusFilter)

  const { data: assetsData, isLoading: assetsLoading, error: assetsError, refetch: refetchAssets, isFetching: assetsFetching } = useQuery<AssetsData>({
    queryKey: ['assets', pid, categoryFilter, locationFilter, statusFilter],
    queryFn: () => apiFetch(`/api/assets?${assetParams.toString()}`),
  })

  const { data: disposalsData, isLoading: disposalsLoading, error: disposalsError, refetch: refetchDisposals } = useQuery<DisposalsData>({
    queryKey: ['asset-disposals', pid],
    queryFn: () => apiFetch('/api/assets/disposals'),
  })

  const { data: accountsData } = useQuery<{ accounts: LedgerAccount[] }>({
    queryKey: ['accounts-list', pid],
    queryFn: () => apiFetch('/api/accounts?active=true&limit=500'),
  })

  const { data: depreciationData, isLoading: depreciationLoading, refetch: refetchDepreciation } = useQuery<DepreciationData>({
    queryKey: ['depreciation-entries', pid],
    queryFn: () => apiFetch('/api/fixed-assets/depreciation'),
  })

  const assets = assetsData?.assets ?? []
  const stats = assetsData?.stats
  const disposals = disposalsData?.disposals ?? []
  const accounts = accountsData?.accounts ?? []
  const depEntries = depreciationData?.entries ?? []
  const depStats = depreciationData?.stats

  // Derived lists
  const uniqueLocations = useMemo(
    () => [...new Set(assets.map(a => a.location).filter(Boolean))],
    [assets],
  )

  const activeAssets = useMemo(
    () => assets.filter(a => a.status === 'Active'),
    [assets],
  )

  // ── Depreciation Schedule computed ─────────────────────────

  const depSchedule = useMemo(() => {
    return activeAssets.map(asset => {
      const openingAccumDep = accumulatedDepUpToYear(asset, depYear - 1)
      const closingAccumDep = accumulatedDepUpToYear(asset, depYear)
      const currentYearDep = closingAccumDep - openingAccumDep
      const bookValueEnd = asset.purchaseCost - closingAccumDep
      const monthlyDep = currentYearDep / 12

      return {
        asset,
        purchaseCost: asset.purchaseCost,
        openingAccumDep,
        currentYearDep,
        closingAccumDep,
        bookValueEnd,
        monthlyDep,
        monthlyBreakdown: Array.from({ length: 12 }, (_, i) => ({
          month: new Date(depYear, i).toLocaleString('en', { month: 'short' }),
          depreciation: monthlyDep,
          accumDep: openingAccumDep + monthlyDep * (i + 1),
          bookValue: asset.purchaseCost - (openingAccumDep + monthlyDep * (i + 1)),
        })),
      }
    })
  }, [activeAssets, depYear])

  const depTotals = useMemo(() => ({
    purchaseCost: depSchedule.reduce((s, r) => s + r.purchaseCost, 0),
    openingAccumDep: depSchedule.reduce((s, r) => s + r.openingAccumDep, 0),
    currentYearDep: depSchedule.reduce((s, r) => s + r.currentYearDep, 0),
    closingAccumDep: depSchedule.reduce((s, r) => s + r.closingAccumDep, 0),
    bookValueEnd: depSchedule.reduce((s, r) => s + r.bookValueEnd, 0),
  }), [depSchedule])

  // ── Mutations ─────────────────────────────────────────────

  const createMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/assets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    onSuccess: () => {
      toast.success('Asset created successfully')
      queryClient.invalidateQueries({ queryKey: ['assets', pid] })
      closeForm()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const updateMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/assets', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    onSuccess: () => {
      toast.success('Asset updated successfully')
      queryClient.invalidateQueries({ queryKey: ['assets', pid] })
      setEditAsset(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/assets?id=${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Asset deleted successfully')
      queryClient.invalidateQueries({ queryKey: ['assets', pid] })
      setDeleteAsset(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const disposeMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/fixed-assets/disposals', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    onSuccess: () => {
      toast.success('Asset disposal recorded successfully')
      queryClient.invalidateQueries({ queryKey: ['assets', pid] })
      queryClient.invalidateQueries({ queryKey: ['asset-disposals', pid] })
      closeDisposalForm()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const runDepreciationMutation = useMutation({
    mutationFn: (body: { period: string }) =>
      apiFetch<DepreciationResult>('/api/fixed-assets/depreciation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    onSuccess: (data) => {
      toast.success(`Depreciation posted for ${data.period}: ${data.summary.depreciated} assets depreciated`)
      queryClient.invalidateQueries({ queryKey: ['assets', pid] })
      queryClient.invalidateQueries({ queryKey: ['depreciation-entries', pid] })
      setDepPreview(data)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // ── Form helpers ──────────────────────────────────────────

  const resetForm = () => {
    setFormName(''); setFormCategory('Equipment'); setFormLocation('')
    setFormPurchaseDate(''); setFormPurchaseCost(''); setFormSalvageValue('0')
    setFormDepMethod('Straight Line'); setFormUsefulLife(''); setFormGlAccountId('')
  }

  const closeForm = () => { setCreateOpen(false); setEditAsset(null); resetForm() }

  const openEdit = (asset: FixedAsset) => {
    setEditAsset(asset)
    setFormName(asset.name); setFormCategory(asset.category)
    setFormLocation(asset.location); setFormPurchaseDate(asset.purchaseDate)
    setFormPurchaseCost(String(asset.purchaseCost)); setFormSalvageValue(String(asset.salvageValue))
    setFormDepMethod(asset.depreciationMethod); setFormUsefulLife(String(asset.usefulLifeYears))
    setFormGlAccountId(asset.glAccountId || '')
  }

  const handleCreate = () => {
    if (!formName || !formPurchaseDate || !formPurchaseCost || !formUsefulLife) {
      toast.error('Name, Purchase Date, Purchase Cost, and Useful Life are required')
      return
    }
    const cost = parseFloat(formPurchaseCost)
    const salvage = parseFloat(formSalvageValue) || 0
    const life = parseInt(formUsefulLife)
    if (isNaN(cost) || cost <= 0) { toast.error('Purchase Cost must be a positive number'); return }
    if (salvage >= cost) { toast.error('Salvage Value must be less than Purchase Cost'); return }
    if (isNaN(life) || life <= 0) { toast.error('Useful Life must be a positive number'); return }

    const acct = accounts.find(a => a.id === formGlAccountId)
    createMutation.mutate({
      name: formName,
      category: formCategory,
      location: formLocation || undefined,
      purchaseDate: formPurchaseDate,
      purchaseCost: cost,
      salvageValue: salvage,
      depreciationMethod: formDepMethod,
      usefulLifeYears: life,
      glAccountId: formGlAccountId || undefined,
      glAccountName: acct?.name || undefined,
      glAccountCode: acct?.code || undefined,
    })
  }

  const handleEdit = () => {
    if (!editAsset) return
    if (!formName || !formPurchaseDate || !formPurchaseCost || !formUsefulLife) {
      toast.error('Name, Purchase Date, Purchase Cost, and Useful Life are required')
      return
    }
    const cost = parseFloat(formPurchaseCost)
    const salvage = parseFloat(formSalvageValue) || 0
    const life = parseInt(formUsefulLife)
    if (isNaN(cost) || cost <= 0) { toast.error('Purchase Cost must be a positive number'); return }
    if (salvage >= cost) { toast.error('Salvage Value must be less than Purchase Cost'); return }
    if (isNaN(life) || life <= 0) { toast.error('Useful Life must be a positive number'); return }

    const acct = accounts.find(a => a.id === formGlAccountId)
    updateMutation.mutate({
      id: editAsset.id,
      name: formName,
      category: formCategory,
      location: formLocation || undefined,
      purchaseDate: formPurchaseDate,
      purchaseCost: cost,
      salvageValue: salvage,
      depreciationMethod: formDepMethod,
      usefulLifeYears: life,
      glAccountId: formGlAccountId || undefined,
      glAccountName: acct?.name || undefined,
      glAccountCode: acct?.code || undefined,
    })
  }

  const handleDelete = () => {
    if (!deleteAsset) return
    deleteMutation.mutate(deleteAsset.id)
  }

  // Disposal form
  const closeDisposalForm = () => {
    setDisposalOpen(false); setDisposalAssetId(''); setDisposalDate('')
    setDisposalValue(''); setDisposalReason('')
  }

  const selectedDisposalAsset = useMemo(
    () => activeAssets.find(a => a.id === disposalAssetId),
    [activeAssets, disposalAssetId],
  )

  const disposalGainLoss = useMemo(() => {
    if (!selectedDisposalAsset) return 0
    const dv = parseFloat(disposalValue) || 0
    return dv - selectedDisposalAsset.bookValue
  }, [selectedDisposalAsset, disposalValue])

  const handleDispose = () => {
    if (!disposalAssetId || !disposalDate || !disposalValue) {
      toast.error('Asset, Disposal Date, and Disposal Value are required')
      return
    }
    disposeMutation.mutate({
      assetId: disposalAssetId,
      disposalDate,
      disposalValue: parseFloat(disposalValue),
      reason: disposalReason || undefined,
    })
  }

  const handleRunDepreciation = () => {
    if (!depPeriod) {
      toast.error('Period is required')
      return
    }
    runDepreciationMutation.mutate({ period: depPeriod })
  }

  const closeDepRun = () => {
    setDepRunOpen(false)
    setDepPreview(null)
  }

  // ── Render ─────────────────────────────────────────────────

  return (
    <div className="flex flex-1 flex-col gap-2 p-6 overflow-y-auto">

      {/* ── Header ─────────────────────────────────────────── */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">
            Fixed Assets &amp; Depreciation
          </h1>
          <p className="text-xs text-muted-foreground">
            Manage asset register, depreciation schedules, and disposals
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline" size="sm" className="h-7 text-xs"
            onClick={() => { refetchAssets(); refetchDisposals() }}
            disabled={assetsFetching}
          >
            <Calculator className={cn('h-3 w-3 mr-1', assetsFetching && 'animate-spin')} />
            Refresh
          </Button>
          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setDepRunOpen(true)}>
            <Play className="h-3 w-3 mr-1" />Run Depreciation
          </Button>
          <Button size="sm" className="h-7 text-xs" onClick={() => { resetForm(); setCreateOpen(true) }}>
            <Plus className="h-3.5 w-3.5 mr-1" />Add Asset
          </Button>
        </div>
      </div>

      {/* ── Tabs ───────────────────────────────────────────── */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="h-7">
          <TabsTrigger value="register" className="text-xs h-5 px-3">Asset Register</TabsTrigger>
          <TabsTrigger value="depreciation" className="text-xs h-5 px-3">Depreciation Schedule</TabsTrigger>
          <TabsTrigger value="dep-history" className="text-xs h-5 px-3">
            <History className="h-3 w-3 mr-1" />Dep. History ({depEntries.length})
          </TabsTrigger>
          <TabsTrigger value="disposal" className="text-xs h-5 px-3">Disposal</TabsTrigger>
        </TabsList>

        {/* ══════════════════════════════════════════════════════
            TAB 1 — Asset Register
        ══════════════════════════════════════════════════════ */}
        <TabsContent value="register" className="mt-2 space-y-2">

          {/* KPI Cards */}
          {assetsLoading ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <Card key={i} className="p-3"><Skeleton className="h-14 w-full" /></Card>
              ))}
            </div>
          ) : assetsError ? (
            <AccountingError error={assetsError} onRetry={() => refetchAssets()} title="Failed to load assets" />
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {/* Total Assets */}
              <Card className="p-3">
                <div className="flex items-center gap-2">
                  <div className="rounded-full bg-purple-100 dark:bg-purple-900/30 p-1.5">
                    <Building className="h-3.5 w-3.5 text-purple-600 dark:text-purple-400" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground truncate">Total Assets</p>
                    <p className="text-sm font-semibold truncate">{stats?.totalAssets ?? 0}</p>
                  </div>
                </div>
              </Card>
              {/* Total Book Value */}
              <Card className="p-3">
                <div className="flex items-center gap-2">
                  <div className="rounded-full bg-emerald-100 dark:bg-emerald-900/30 p-1.5">
                    <DollarSign className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground truncate">Total Book Value</p>
                    <p className="text-sm font-semibold truncate">{formatNPR(stats?.totalBookValue ?? 0)}</p>
                  </div>
                </div>
              </Card>
              {/* Total Accumulated Depreciation */}
              <Card className="p-3">
                <div className="flex items-center gap-2">
                  <div className="rounded-full bg-red-100 dark:bg-red-900/30 p-1.5">
                    <TrendingDown className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground truncate">Total Accum. Dep.</p>
                    <p className="text-sm font-semibold truncate">{formatNPR(stats?.totalAccumDep ?? 0)}</p>
                  </div>
                </div>
              </Card>
              {/* Due for Review */}
              <Card className="p-3">
                <div className="flex items-center gap-2">
                  <div className="rounded-full bg-amber-100 dark:bg-amber-900/30 p-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground truncate">Due for Review</p>
                    <p className="text-sm font-semibold truncate">{stats?.dueForReview ?? 0}</p>
                  </div>
                </div>
              </Card>
            </div>
          )}

          {/* Filters */}
          <div className="flex items-center gap-2 flex-wrap">
            <Select value={categoryFilter || 'all'} onValueChange={v => setCategoryFilter(v === 'all' ? '' : v)}>
              <SelectTrigger className="h-7 w-36 text-xs"><SelectValue placeholder="All Categories" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Categories</SelectItem>
                {ASSET_CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={locationFilter || 'all'} onValueChange={v => setLocationFilter(v === 'all' ? '' : v)}>
              <SelectTrigger className="h-7 w-36 text-xs"><SelectValue placeholder="All Locations" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Locations</SelectItem>
                {uniqueLocations.map(l => <SelectItem key={l} value={l}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={statusFilter || 'all'} onValueChange={v => setStatusFilter(v === 'all' ? '' : v)}>
              <SelectTrigger className="h-7 w-28 text-xs"><SelectValue placeholder="All Status" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                {STATUS_OPTIONS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          {/* Asset Register Table */}
          <Card className="p-3">
            {assetsLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}
              </div>
            ) : !assets.length ? (
              <div className="text-center py-8">
                <Building className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
                <p className="text-xs text-muted-foreground">No assets found for the selected filters</p>
                <Button variant="outline" size="sm" className="h-7 text-xs mt-2" onClick={() => { resetForm(); setCreateOpen(true) }}>
                  <Plus className="h-3 w-3 mr-1" />Add First Asset
                </Button>
              </div>
            ) : (
              <ScrollArea className="max-h-96">
                <Table>
                  <TableHeader>
                    <TableRow className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                      <TableHead className="text-xs h-8">Asset Name</TableHead>
                      <TableHead className="text-xs h-8 hidden sm:table-cell">Category</TableHead>
                      <TableHead className="text-xs h-8 hidden md:table-cell">Location</TableHead>
                      <TableHead className="text-xs h-8 hidden lg:table-cell">Purchase Date</TableHead>
                      <TableHead className="text-xs h-8 text-right">Purchase Cost</TableHead>
                      <TableHead className="text-xs h-8 text-right hidden sm:table-cell">Accum. Dep.</TableHead>
                      <TableHead className="text-xs h-8 text-right hidden md:table-cell">Book Value</TableHead>
                      <TableHead className="text-xs h-8 hidden lg:table-cell">Dep. Method</TableHead>
                      <TableHead className="text-xs h-8 hidden xl:table-cell">Useful Life</TableHead>
                      <TableHead className="text-xs h-8">Status</TableHead>
                      <TableHead className="text-xs h-8 w-20">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {assets.map(asset => (
                      <TableRow key={asset.id} className="text-xs">
                        <TableCell className="font-medium py-1.5">{asset.name}</TableCell>
                        <TableCell className="py-1.5 hidden sm:table-cell">
                          <Badge variant="outline" className={cn('text-xs', categoryColors[asset.category])}>
                            {asset.category}
                          </Badge>
                        </TableCell>
                        <TableCell className="py-1.5 text-muted-foreground hidden md:table-cell">{asset.location || '—'}</TableCell>
                        <TableCell className="py-1.5 text-muted-foreground hidden lg:table-cell">{asset.purchaseDate}</TableCell>
                        <TableCell className="py-1.5 text-right">{formatNPR(asset.purchaseCost)}</TableCell>
                        <TableCell className="py-1.5 text-right text-red-600 dark:text-red-400 hidden sm:table-cell">
                          {formatNPR(asset.accumulatedDepreciation)}
                        </TableCell>
                        <TableCell className="py-1.5 text-right font-medium hidden md:table-cell">
                          {formatNPR(asset.bookValue)}
                        </TableCell>
                        <TableCell className="py-1.5 text-muted-foreground hidden lg:table-cell">{asset.depreciationMethod}</TableCell>
                        <TableCell className="py-1.5 text-muted-foreground hidden xl:table-cell">{asset.usefulLifeYears} yr{asset.usefulLifeYears > 1 ? 's' : ''}</TableCell>
                        <TableCell className="py-1.5">
                          <Badge variant="outline" className={cn('text-xs', statusColors[asset.status])}>{asset.status}</Badge>
                        </TableCell>
                        <TableCell className="py-1.5">
                          <div className="flex items-center gap-1">
                            {asset.status !== 'Disposed' && (
                              <button onClick={() => openEdit(asset)} className="p-1 rounded hover:bg-muted" title="Edit">
                                <Pencil className="h-3 w-3 text-muted-foreground" />
                              </button>
                            )}
                            <button onClick={() => setDeleteAsset(asset)} className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-950" title="Delete">
                              <Trash2 className="h-3 w-3 text-muted-foreground" />
                            </button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            )}
          </Card>
        </TabsContent>

        {/* ══════════════════════════════════════════════════════
            TAB 2 — Depreciation Schedule
        ══════════════════════════════════════════════════════ */}
        <TabsContent value="depreciation" className="mt-2 space-y-2">

          {/* Year selector + monthly toggle */}
          <div className="flex items-center gap-2 flex-wrap">
            <Select value={String(depYear)} onValueChange={v => setDepYear(Number(v))}>
              <SelectTrigger className="h-7 w-28 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Array.from({ length: 7 }, (_, i) => currentYear - 3 + i).map(y => (
                  <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant={showMonthly ? 'default' : 'outline'} size="sm" className="h-7 text-xs"
              onClick={() => setShowMonthly(!showMonthly)}
            >
              <Calendar className="h-3 w-3 mr-1" />
              {showMonthly ? 'Yearly View' : 'Monthly Breakdown'}
            </Button>
          </div>

          {assetsLoading ? (
            <Card className="p-3">
              <div className="space-y-2">
                {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}
              </div>
            </Card>
          ) : !depSchedule.length ? (
            <Card className="p-3">
              <div className="text-center py-8">
                <Calculator className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
                <p className="text-xs text-muted-foreground">No active assets to calculate depreciation</p>
              </div>
            </Card>
          ) : !showMonthly ? (
            /* Yearly Depreciation Table */
            <Card className="p-3">
              <ScrollArea className="max-h-[28rem]">
                <Table>
                  <TableHeader>
                    <TableRow className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                      <TableHead className="text-xs h-8">Asset Name</TableHead>
                      <TableHead className="text-xs h-8 hidden sm:table-cell">Category</TableHead>
                      <TableHead className="text-xs h-8 text-right">Purchase Cost</TableHead>
                      <TableHead className="text-xs h-8 text-right hidden md:table-cell">Opening Accum Dep</TableHead>
                      <TableHead className="text-xs h-8 text-right">Current Year Dep</TableHead>
                      <TableHead className="text-xs h-8 text-right hidden lg:table-cell">Closing Accum Dep</TableHead>
                      <TableHead className="text-xs h-8 text-right">Book Value End</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {depSchedule.map(row => (
                      <TableRow key={row.asset.id} className="text-xs">
                        <TableCell className="font-medium py-1.5">{row.asset.name}</TableCell>
                        <TableCell className="py-1.5 hidden sm:table-cell">
                          <Badge variant="outline" className={cn('text-xs', categoryColors[row.asset.category])}>
                            {row.asset.category}
                          </Badge>
                        </TableCell>
                        <TableCell className="py-1.5 text-right">{formatNPR(row.purchaseCost)}</TableCell>
                        <TableCell className="py-1.5 text-right text-red-600 dark:text-red-400 hidden md:table-cell">
                          {formatNPR(row.openingAccumDep)}
                        </TableCell>
                        <TableCell className="py-1.5 text-right font-medium">
                          {formatNPR(row.currentYearDep)}
                        </TableCell>
                        <TableCell className="py-1.5 text-right text-red-600 dark:text-red-400 hidden lg:table-cell">
                          {formatNPR(row.closingAccumDep)}
                        </TableCell>
                        <TableCell className="py-1.5 text-right font-medium">
                          {formatNPR(Math.max(0, row.bookValueEnd))}
                        </TableCell>
                      </TableRow>
                    ))}
                    {/* Total row */}
                    <TableRow className="text-xs font-semibold border-t-2 bg-muted/30">
                      <TableCell className="py-1.5">Total</TableCell>
                      <TableCell className="py-1.5 hidden sm:table-cell" />
                      <TableCell className="py-1.5 text-right">{formatNPR(depTotals.purchaseCost)}</TableCell>
                      <TableCell className="py-1.5 text-right text-red-600 dark:text-red-400 hidden md:table-cell">
                        {formatNPR(depTotals.openingAccumDep)}
                      </TableCell>
                      <TableCell className="py-1.5 text-right">
                        {formatNPR(depTotals.currentYearDep)}
                      </TableCell>
                      <TableCell className="py-1.5 text-right text-red-600 dark:text-red-400 hidden lg:table-cell">
                        {formatNPR(depTotals.closingAccumDep)}
                      </TableCell>
                      <TableCell className="py-1.5 text-right">
                        {formatNPR(Math.max(0, depTotals.bookValueEnd))}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </ScrollArea>
            </Card>
          ) : (
            /* Monthly Breakdown — per asset */
            <div className="space-y-2">
              {depSchedule.map(row => (
                <Card key={row.asset.id} className="p-3">
                  <CardHeader className="p-0 pb-2">
                    <CardTitle className="text-xs font-medium flex items-center gap-2">
                      {categoryIcons[row.asset.category]}
                      {row.asset.name}
                      <Badge variant="outline" className={cn('text-xs ml-auto', categoryColors[row.asset.category])}>
                        {row.asset.category}
                      </Badge>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-0">
                    <ScrollArea className="max-h-64">
                      <Table>
                        <TableHeader>
                          <TableRow className="text-xs">
                            <TableHead className="text-xs h-7">Month</TableHead>
                            <TableHead className="text-xs h-7 text-right">Depreciation</TableHead>
                            <TableHead className="text-xs h-7 text-right hidden sm:table-cell">Accum. Dep</TableHead>
                            <TableHead className="text-xs h-7 text-right">Book Value</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {row.monthlyBreakdown.map((m, i) => (
                            <TableRow key={i} className="text-xs">
                              <TableCell className="py-1 text-muted-foreground">{m.month}</TableCell>
                              <TableCell className="py-1 text-right">{formatNPR(m.depreciation)}</TableCell>
                              <TableCell className="py-1 text-right text-red-600 dark:text-red-400 hidden sm:table-cell">
                                {formatNPR(m.accumDep)}
                              </TableCell>
                              <TableCell className="py-1 text-right font-medium">
                                {formatNPR(Math.max(0, m.bookValue))}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </ScrollArea>
                  </CardContent>
                </Card>
              ))}
              {depSchedule.length === 0 && (
                <Card className="p-3">
                  <div className="text-center py-8">
                    <Calculator className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
                    <p className="text-xs text-muted-foreground">No active assets for monthly breakdown</p>
                  </div>
                </Card>
              )}
            </div>
          )}
        </TabsContent>

        {/* ══════════════════════════════════════════════════════
            TAB 3 — Depreciation History
        ══════════════════════════════════════════════════════ */}
        <TabsContent value="dep-history" className="mt-2 space-y-2">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <p className="text-xs text-muted-foreground">
              {depEntries.length} depreciation entr{depEntries.length !== 1 ? 'ies' : 'y'} on record
              {depStats && ` \u2014 Total: ${formatNPR(depStats.totalDepreciation)}`}
            </p>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => refetchDepreciation()}>
              <Calculator className="h-3 w-3 mr-1" />Refresh
            </Button>
          </div>

          {depreciationLoading ? (
            <Card className="p-3">
              <div className="space-y-2">
                {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}
              </div>
            </Card>
          ) : depEntries.length === 0 ? (
            <Card className="p-3">
              <div className="text-center py-8">
                <History className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
                <p className="text-xs text-muted-foreground">No depreciation entries yet</p>
                <p className="text-xs text-muted-foreground mt-1">Click &quot;Run Depreciation&quot; to post monthly depreciation</p>
              </div>
            </Card>
          ) : (
            <Card className="p-3">
              <ScrollArea className="max-h-96">
                <Table>
                  <TableHeader>
                    <TableRow className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                      <TableHead className="text-xs h-8">Period</TableHead>
                      <TableHead className="text-xs h-8">Asset Name</TableHead>
                      <TableHead className="text-xs h-8 hidden sm:table-cell">Method</TableHead>
                      <TableHead className="text-xs h-8 text-right">Dep. Amount</TableHead>
                      <TableHead className="text-xs h-8 text-right hidden md:table-cell">BV Before</TableHead>
                      <TableHead className="text-xs h-8 text-right hidden md:table-cell">BV After</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {depEntries.map((entry) => (
                      <TableRow key={entry.id} className="text-xs">
                        <TableCell className="py-1.5 font-mono">{entry.period}</TableCell>
                        <TableCell className="py-1.5 font-medium">{entry.asset.name}</TableCell>
                        <TableCell className="py-1.5 text-muted-foreground hidden sm:table-cell">
                          {entry.method === 'straight_line' ? 'Straight Line' : entry.method === 'declining_balance' ? 'Declining Balance' : 'Units of Prod.'}
                        </TableCell>
                        <TableCell className="py-1.5 text-right font-medium">{formatNPR(entry.amount)}</TableCell>
                        <TableCell className="py-1.5 text-right text-muted-foreground hidden md:table-cell">{formatNPR(entry.bookValueBefore)}</TableCell>
                        <TableCell className="py-1.5 text-right hidden md:table-cell">{formatNPR(entry.bookValueAfter)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </Card>
          )}
        </TabsContent>

        {/* ══════════════════════════════════════════════════════
            TAB 4 — Disposal
        ══════════════════════════════════════════════════════ */}
        <TabsContent value="disposal" className="mt-2 space-y-2">

          <div className="flex items-center justify-between flex-wrap gap-2">
            <p className="text-xs text-muted-foreground">
              {disposals.length} disposed asset{disposals.length !== 1 ? 's' : ''} on record
            </p>
            <Button size="sm" className="h-7 text-xs" onClick={() => setDisposalOpen(true)} disabled={activeAssets.length === 0}>
              <Plus className="h-3.5 w-3.5 mr-1" />Record Disposal
            </Button>
          </div>

          {disposalsLoading ? (
            <Card className="p-3">
              <div className="space-y-2">
                {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}
              </div>
            </Card>
          ) : disposalsError ? (
            <AccountingError error={disposalsError} onRetry={() => refetchDisposals()} title="Failed to load disposals" />
          ) : !disposals.length ? (
            <Card className="p-3">
              <div className="text-center py-8">
                <Truck className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
                <p className="text-xs text-muted-foreground">No disposal records found</p>
                <Button variant="outline" size="sm" className="h-7 text-xs mt-2" onClick={() => setDisposalOpen(true)} disabled={activeAssets.length === 0}>
                  <Plus className="h-3 w-3 mr-1" />Record First Disposal
                </Button>
              </div>
            </Card>
          ) : (
            <Card className="p-3">
              <ScrollArea className="max-h-96">
                <Table>
                  <TableHeader>
                    <TableRow className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                      <TableHead className="text-xs h-8">Asset Name</TableHead>
                      <TableHead className="text-xs h-8 text-right hidden sm:table-cell">Original Cost</TableHead>
                      <TableHead className="text-xs h-8 text-right hidden md:table-cell">Accum. Dep at Disposal</TableHead>
                      <TableHead className="text-xs h-8 hidden lg:table-cell">Disposal Date</TableHead>
                      <TableHead className="text-xs h-8 text-right">Disposal Value</TableHead>
                      <TableHead className="text-xs h-8 text-right">Gain/Loss</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {disposals.map(d => (
                      <TableRow key={d.id} className="text-xs">
                        <TableCell className="font-medium py-1.5">{d.assetName}</TableCell>
                        <TableCell className="py-1.5 text-right hidden sm:table-cell">{formatNPR(d.originalCost)}</TableCell>
                        <TableCell className="py-1.5 text-right text-red-600 dark:text-red-400 hidden md:table-cell">
                          {formatNPR(d.accumulatedDepAtDisposal)}
                        </TableCell>
                        <TableCell className="py-1.5 text-muted-foreground hidden lg:table-cell">{d.disposalDate}</TableCell>
                        <TableCell className="py-1.5 text-right">{formatNPR(d.disposalValue)}</TableCell>
                        <TableCell className={cn('py-1.5 text-right font-medium', d.gainLoss >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400')}>
                          {d.gainLoss >= 0 ? '+' : ''}{formatNPR(d.gainLoss)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      {/* ════════════════════════════════════════════════════════
          DIALOG — Add / Edit Asset
      ════════════════════════════════════════════════════════ */}
      <Dialog open={createOpen || !!editAsset} onOpenChange={open => { if (!open) closeForm() }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-sm">{editAsset ? 'Edit Asset' : 'Add Asset'}</DialogTitle>
            <DialogDescription className="text-xs">
              {editAsset ? 'Update fixed asset details' : 'Register a new fixed asset'}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2 max-h-[60vh] overflow-y-auto">
            {/* Name */}
            <div className="grid gap-1.5">
              <Label className="text-xs">Name *</Label>
              <Input className="h-8 text-xs" value={formName} onChange={e => setFormName(e.target.value)} placeholder="e.g. Guest Room AC Unit 301" />
            </div>

            {/* Category + Location */}
            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1.5">
                <Label className="text-xs">Category *</Label>
                <Select value={formCategory} onValueChange={v => setFormCategory(v as AssetCategory)}>
                  <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ASSET_CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label className="text-xs">Location</Label>
                <Input className="h-8 text-xs" value={formLocation} onChange={e => setFormLocation(e.target.value)} placeholder="e.g. Main Building" />
              </div>
            </div>

            {/* Purchase Date + Purchase Cost */}
            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1.5">
                <Label className="text-xs">Purchase Date *</Label>
                <Input className="h-8 text-xs" type="date" value={formPurchaseDate} onChange={e => setFormPurchaseDate(e.target.value)} />
              </div>
              <div className="grid gap-1.5">
                <Label className="text-xs">Purchase Cost (NPR) *</Label>
                <Input className="h-8 text-xs" type="number" value={formPurchaseCost} onChange={e => setFormPurchaseCost(e.target.value)} placeholder="0" />
              </div>
            </div>

            {/* Salvage Value + Useful Life */}
            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1.5">
                <Label className="text-xs">Salvage Value (NPR)</Label>
                <Input className="h-8 text-xs" type="number" value={formSalvageValue} onChange={e => setFormSalvageValue(e.target.value)} placeholder="0" />
              </div>
              <div className="grid gap-1.5">
                <Label className="text-xs">Useful Life (years) *</Label>
                <Input className="h-8 text-xs" type="number" min="1" value={formUsefulLife} onChange={e => setFormUsefulLife(e.target.value)} placeholder="5" />
              </div>
            </div>

            {/* Depreciation Method */}
            <div className="grid gap-1.5">
              <Label className="text-xs">Depreciation Method *</Label>
              <Select value={formDepMethod} onValueChange={v => setFormDepMethod(v as DepreciationMethod)}>
                <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {DEPRECIATION_METHODS.map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            {/* Depreciation Preview */}
            {formPurchaseCost && formUsefulLife && parseInt(formUsefulLife) > 0 && (
              <div className="bg-muted/50 rounded-md p-2 text-xs space-y-1">
                <p className="font-medium text-muted-foreground">Depreciation Preview</p>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Annual Depreciation:</span>
                  <span className="font-medium">
                    {formatNPR(
                      (parseFloat(formPurchaseCost) - (parseFloat(formSalvageValue) || 0)) / parseInt(formUsefulLife)
                    )}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Monthly Depreciation:</span>
                  <span className="font-medium">
                    {formatNPR(
                      ((parseFloat(formPurchaseCost) - (parseFloat(formSalvageValue) || 0)) / parseInt(formUsefulLife)) / 12
                    )}
                  </span>
                </div>
              </div>
            )}

            {/* GL Account */}
            <div className="grid gap-1.5">
              <Label className="text-xs">GL Account</Label>
              <Select value={formGlAccountId || 'none'} onValueChange={v => setFormGlAccountId(v === 'none' ? '' : v)}>
                <SelectTrigger className="h-7 text-xs"><SelectValue placeholder="Select account" /></SelectTrigger>
                <SelectContent className="max-h-48">
                  <SelectItem value="none">None</SelectItem>
                  {accounts
                    .filter(a => a.type === 'Asset' || a.type === 'asset')
                    .slice(0, 100)
                    .map(a => (
                      <SelectItem key={a.id} value={a.id}>
                        <span className="font-mono text-muted-foreground mr-1">{a.code}</span> {a.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={closeForm}>Cancel</Button>
            {editAsset ? (
              <Button size="sm" className="h-7 text-xs" onClick={handleEdit} disabled={updateMutation.isPending}>
                {updateMutation.isPending ? 'Saving...' : 'Save'}
              </Button>
            ) : (
              <Button size="sm" className="h-7 text-xs" onClick={handleCreate} disabled={createMutation.isPending}>
                {createMutation.isPending ? 'Creating...' : 'Create'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ════════════════════════════════════════════════════════
          DIALOG — Delete Confirmation
      ════════════════════════════════════════════════════════ */}
      <Dialog open={!!deleteAsset} onOpenChange={open => { if (!open) setDeleteAsset(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-sm">Delete Asset</DialogTitle>
            <DialogDescription className="text-xs">
              Are you sure you want to delete &quot;{deleteAsset?.name}&quot;? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setDeleteAsset(null)}>Cancel</Button>
            <Button size="sm" variant="destructive" className="h-7 text-xs" onClick={handleDelete} disabled={deleteMutation.isPending}>
              {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ════════════════════════════════════════════════════════
          DIALOG — Record Disposal
      ════════════════════════════════════════════════════════ */}
      <Dialog open={disposalOpen} onOpenChange={open => { if (!open) closeDisposalForm() }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm">Record Asset Disposal</DialogTitle>
            <DialogDescription className="text-xs">
              Dispose of an active asset and calculate gain or loss
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            {/* Select Asset */}
            <div className="grid gap-1.5">
              <Label className="text-xs">Asset *</Label>
              <Select value={disposalAssetId} onValueChange={setDisposalAssetId}>
                <SelectTrigger className="h-7 text-xs"><SelectValue placeholder="Select asset to dispose" /></SelectTrigger>
                <SelectContent className="max-h-48">
                  {activeAssets.map(a => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name} — {formatNPR(a.bookValue)} book value
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Selected Asset Info */}
            {selectedDisposalAsset && (
              <div className="bg-muted/50 rounded-md p-2 text-xs space-y-1">
                <p className="font-medium text-muted-foreground">Asset Details</p>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Purchase Cost:</span>
                  <span>{formatNPR(selectedDisposalAsset.purchaseCost)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Accumulated Depreciation:</span>
                  <span className="text-red-600 dark:text-red-400">{formatNPR(selectedDisposalAsset.accumulatedDepreciation)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Current Book Value:</span>
                  <span className="font-medium">{formatNPR(selectedDisposalAsset.bookValue)}</span>
                </div>
                <Separator className="my-1" />
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Annual Depreciation:</span>
                  <span>{formatNPR(calculateAnnualDepreciation(selectedDisposalAsset))}</span>
                </div>
              </div>
            )}

            {/* Disposal Date + Disposal Value */}
            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1.5">
                <Label className="text-xs">Disposal Date *</Label>
                <Input className="h-8 text-xs" type="date" value={disposalDate} onChange={e => setDisposalDate(e.target.value)} />
              </div>
              <div className="grid gap-1.5">
                <Label className="text-xs">Disposal Value (NPR) *</Label>
                <Input className="h-8 text-xs" type="number" value={disposalValue} onChange={e => setDisposalValue(e.target.value)} placeholder="Sale proceeds" />
              </div>
            </div>

            {/* Reason */}
            <div className="grid gap-1.5">
              <Label className="text-xs">Reason</Label>
              <Input className="h-8 text-xs" value={disposalReason} onChange={e => setDisposalReason(e.target.value)} placeholder="e.g. Sold, Scrapped, Donated" />
            </div>

            {/* Gain/Loss Preview */}
            {selectedDisposalAsset && disposalValue && (
              <div className={cn(
                'rounded-md p-2 text-xs space-y-1',
                disposalGainLoss >= 0
                  ? 'bg-green-50 dark:bg-green-950/30'
                  : 'bg-red-50 dark:bg-red-950/30',
              )}>
                <div className="flex justify-between">
                  <span className={cn('font-medium', disposalGainLoss >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400')}>
                    {disposalGainLoss >= 0 ? 'Gain on Disposal' : 'Loss on Disposal'}:
                  </span>
                  <span className={cn('font-semibold', disposalGainLoss >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400')}>
                    {disposalGainLoss >= 0 ? '+' : ''}{formatNPR(disposalGainLoss)}
                  </span>
                </div>
                <p className="text-muted-foreground">
                  = Disposal Value ({formatNPR(parseFloat(disposalValue) || 0)}) − Book Value ({formatNPR(selectedDisposalAsset.bookValue)})
                </p>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={closeDisposalForm}>Cancel</Button>
            <Button size="sm" className="h-7 text-xs" onClick={handleDispose} disabled={disposeMutation.isPending}>
              {disposeMutation.isPending ? 'Recording...' : 'Record Disposal'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ════════════════════════════════════════════════════════
          DIALOG — Run Depreciation
      ════════════════════════════════════════════════════════ */}
      <Dialog open={depRunOpen} onOpenChange={open => { if (!open) closeDepRun() }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-sm">Run Depreciation</DialogTitle>
            <DialogDescription className="text-xs">
              Calculate and post depreciation for a given period
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            {/* Period Selector */}
            <div className="grid gap-1.5">
              <Label className="text-xs">Period (YYYY-MM) *</Label>
              <Input
                className="h-8 text-xs font-mono"
                type="month"
                value={depPeriod}
                onChange={(e) => setDepPeriod(e.target.value)}
              />
            </div>

            {/* Active Assets Preview */}
            <div className="bg-muted/50 rounded-md p-2 text-xs space-y-2">
              <p className="font-medium text-muted-foreground">
                Assets to Depreciate ({activeAssets.length} active)
              </p>
              <ScrollArea className="max-h-40">
                <Table>
                  <TableHeader>
                    <TableRow className="text-xs">
                      <TableHead className="text-xs h-7">Asset</TableHead>
                      <TableHead className="text-xs h-7 text-right">Book Value</TableHead>
                      <TableHead className="text-xs h-7 text-right">Monthly Dep.</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {activeAssets.map((a) => (
                      <TableRow key={a.id} className="text-xs">
                        <TableCell className="py-1 font-medium">{a.name}</TableCell>
                        <TableCell className="py-1 text-right">{formatNPR(a.bookValue)}</TableCell>
                        <TableCell className="py-1 text-right">
                          {formatNPR(calculateMonthlyDepreciation(a))}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </div>

            {/* Depreciation Results Preview */}
            {depPreview && (
              <div className="bg-green-50 dark:bg-green-950/30 rounded-md p-2 text-xs space-y-2">
                <p className="font-medium text-green-700 dark:text-green-400">
                  Depreciation Posted for {depPreview.period}
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <span className="text-muted-foreground block">Total Assets</span>
                    <span className="font-semibold">{depPreview.summary.totalAssets}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Depreciated</span>
                    <span className="font-semibold text-green-700">{depPreview.summary.depreciated}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Skipped</span>
                    <span className="font-semibold text-amber-600">{depPreview.summary.skipped}</span>
                  </div>
                </div>
                <div className="flex justify-between border-t pt-1 mt-1">
                  <span className="font-medium">Total Depreciation:</span>
                  <span className="font-bold">{formatNPR(depPreview.summary.totalDepreciation)}</span>
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={closeDepRun}>
              {depPreview ? 'Close' : 'Cancel'}
            </Button>
            {!depPreview && (
              <Button
                size="sm"
                className="h-7 text-xs"
                onClick={handleRunDepreciation}
                disabled={runDepreciationMutation.isPending || !depPeriod}
              >
                <Play className="h-3 w-3 mr-1" />
                {runDepreciationMutation.isPending ? 'Running...' : 'Post Depreciation'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
