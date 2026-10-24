'use client'
import { toast } from 'sonner'

import React, { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import {
  Card, CardContent, CardHeader, CardTitle,
} from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { ScrollArea } from '@/components/ui/scroll-area'
import { usePropertyStore } from '@/lib/store'
import {
  Plus, Pencil, Trash2, Percent, ShieldCheck, Star, Loader2,
} from 'lucide-react'

// ── Types ────────────────────────────────────────────────────
interface TaxConfig {
  id: string
  name: string
  type: string
  rate: number
  isActive: boolean
  isDefault: boolean
  appliesTo: string | null
  outletId: string | null
  createdAt: string
  updatedAt: string
}

const TAX_TYPES = [
  { value: 'vat', label: 'VAT' },
  { value: 'service_charge', label: 'Service Charge' },
  { value: 'tourist_tax', label: 'Tourist Tax' },
  { value: 'other', label: 'Other' },
] as const

const APPLIES_TO_OPTIONS = [
  { value: 'all', label: 'All Items' },
  { value: 'food', label: 'Food Only' },
  { value: 'beverage', label: 'Beverage Only' },
] as const

const TYPE_COLORS: Record<string, string> = {
  vat: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  service_charge: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  tourist_tax: 'bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300',
  other: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
}

function getTypeLabel(type: string): string {

  return TAX_TYPES.find(t => t.value === type)?.label ?? type
}

function getAppliesToLabel(appliesTo: string | null): string {
  if (!appliesTo || appliesTo === 'all') return 'All Items'
  return APPLIES_TO_OPTIONS.find(o => o.value === appliesTo)?.label ?? appliesTo
}

// ── Add/Edit Dialog ──────────────────────────────────────────
function TaxConfigDialog({
  open,
  onOpenChange,
  editing,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  editing: TaxConfig | null
}) {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [type, setType] = useState('vat')
  const [rate, setRate] = useState('13')
  const [isActive, setIsActive] = useState(true)
  const [isDefault, setIsDefault] = useState(false)
  const [appliesTo, setAppliesTo] = useState('all')

  React.useEffect(() => {
    if (open) {
      if (editing) {
        setName(editing.name)
        setType(editing.type)
        setRate(String(editing.rate))
        setIsActive(editing.isActive)
        setIsDefault(editing.isDefault)
        setAppliesTo(editing.appliesTo ?? 'all')
      } else {
        setName('')
        setType('vat')
        setRate('13')
        setIsActive(true)
        setIsDefault(false)
        setAppliesTo('all')
      }
    }
  }, [open, editing])

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = { name, type, rate: parseFloat(rate), isActive, isDefault, appliesTo }
      if (editing) {
        return apiFetch(`/api/pos/tax-config?id=${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        })
      }
      return apiFetch('/api/pos/tax-config', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    },
    onSuccess: () => {
      toast.success(editing ? 'Tax configuration updated' : 'Tax configuration created')
      queryClient.invalidateQueries({ queryKey: ['tax-config', pid] })
      onOpenChange(false)
    },
    onError: () => toast.error('Failed to save tax configuration'),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit Tax Configuration' : 'Add Tax Configuration'}</DialogTitle>
          <DialogDescription>
            {editing ? 'Update tax rate settings' : 'Configure a new tax rate for POS billing'}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="tax-name">Name</Label>
            <Input id="tax-name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. VAT 13%" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label>Type</Label>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TAX_TYPES.map(t => (
                    <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Rate (%)</Label>
              <Input type="number" step="0.1" min="0" max="100" value={rate} onChange={e => setRate(e.target.value)} />
            </div>
          </div>
          <div className="grid gap-2">
            <Label>Applies To</Label>
            <Select value={appliesTo} onValueChange={setAppliesTo}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {APPLIES_TO_OPTIONS.map(o => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor="tax-active">Active</Label>
            <Switch id="tax-active" checked={isActive} onCheckedChange={setIsActive} />
          </div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="tax-default">Default</Label>
              <span className="text-[10px] text-muted-foreground">(auto-applied)</span>
            </div>
            <Switch id="tax-default" checked={isDefault} onCheckedChange={setIsDefault} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} className="text-xs">Cancel</Button>
          <Button
            onClick={() => saveMutation.mutate()}
            disabled={!name || !rate || saveMutation.isPending}
            className="text-xs gap-1.5"
          >
            {saveMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {editing ? 'Update' : 'Create'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ── Main View ────────────────────────────────────────────────
export default function TaxConfigView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<TaxConfig | null>(null)

  const { data: configs, isLoading } = useQuery<TaxConfig[]>({
    queryKey: ['tax-config', pid],
    queryFn: () => apiFetch('/api/pos/tax-config'),
    enabled: !!pid,
  })

  const toggleActiveMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      return apiFetch(`/api/pos/tax-config?id=${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      })
    },
    onSuccess: () => {
      toast.success('Status updated')
      queryClient.invalidateQueries({ queryKey: ['tax-config', pid] })
    },
    onError: () => toast.error('Failed to toggle status'),
  })

  const setDefaultMutation = useMutation({
    mutationFn: async ({ id }: { id: string }) => {
      return apiFetch(`/api/pos/tax-config?id=${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isDefault: true }),
      })
    },
    onSuccess: () => {
      toast.success('Default tax set')
      queryClient.invalidateQueries({ queryKey: ['tax-config', pid] })
    },
    onError: () => toast.error('Failed to set default'),
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiFetch(`/api/pos/tax-config?id=${id}`, { method: 'DELETE' })
    },
    onSuccess: () => {
      toast.success('Tax configuration deleted')
      queryClient.invalidateQueries({ queryKey: ['tax-config', pid] })
    },
    onError: () => toast.error('Failed to delete tax configuration'),
  })

  const handleEdit = (config: TaxConfig) => {
    setEditing(config)
    setDialogOpen(true)
  }

  const handleAdd = () => {
    setEditing(null)
    setDialogOpen(true)
  }

  const activeCount = configs?.filter(c => c.isActive).length ?? 0
  const defaultConfig = configs?.find(c => c.isDefault)

  return (
    <div className="flex flex-1 flex-col gap-4 p-4 md:p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200">Tax Configuration</h1>
          <p className="text-xs text-muted-foreground">Manage tax rates applied to POS billing</p>
        </div>
        <Button size="sm" className="gap-1.5 h-7 text-xs" onClick={handleAdd}>
          <Plus className="h-3.5 w-3.5" />
          Add Tax
        </Button>
      </div>

      {/* Summary Cards */}
      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-3">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-100 dark:bg-emerald-950">
              <Percent className="h-4 w-4 text-emerald-600" />
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground">Total Configs</p>
              <p className="text-lg font-bold">{configs?.length ?? '—'}</p>
            </div>
          </div>
        </Card>
        <Card className="p-3">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950">
              <ShieldCheck className="h-4 w-4 text-amber-600" />
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground">Active</p>
              <p className="text-lg font-bold">{activeCount}</p>
            </div>
          </div>
        </Card>
        <Card className="p-3">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-purple-100 dark:bg-purple-950">
              <Star className="h-4 w-4 text-purple-600" />
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground">Default</p>
              <p className="text-sm font-bold">{defaultConfig ? `${defaultConfig.name} (${defaultConfig.rate}%)` : 'None'}</p>
            </div>
          </div>
        </Card>
      </div>

      {/* Table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Tax Rates</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="max-h-[400px]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Rate</TableHead>
                  <TableHead>Applies To</TableHead>
                  <TableHead className="text-center">Active</TableHead>
                  <TableHead className="text-center">Default</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading
                  ? Array.from({ length: 5 }).map((_, i) => (
                      <TableRow key={i}>
                        {Array.from({ length: 7 }).map((_, j) => (
                          <TableCell key={j}><Skeleton className="h-4 w-[60px]" /></TableCell>
                        ))}
                      </TableRow>
                    ))
                  : configs?.map(config => (
                      <TableRow key={config.id} className={!config.isActive ? 'opacity-50' : undefined}>
                        <TableCell className="font-medium">{config.name}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={`text-[10px] ${TYPE_COLORS[config.type] ?? ''}`}>
                            {getTypeLabel(config.type)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right font-mono">{config.rate}%</TableCell>
                        <TableCell>
                          <Badge variant="secondary" className="text-[10px]">
                            {getAppliesToLabel(config.appliesTo)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-center">
                          <Switch
                            checked={config.isActive}
                            onCheckedChange={(checked) => toggleActiveMutation.mutate({ id: config.id, isActive: checked })}
                            className="scale-75"
                          />
                        </TableCell>
                        <TableCell className="text-center">
                          {config.isDefault ? (
                            <Star className="h-4 w-4 text-amber-500 mx-auto" />
                          ) : (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-6 text-[10px]"
                              onClick={() => setDefaultMutation.mutate({ id: config.id })}
                            >
                              Set
                            </Button>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => handleEdit(config)}>
                              <Pencil className="h-3 w-3" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-6 w-6 p-0 text-red-500 hover:text-red-700"
                              onClick={() => deleteMutation.mutate(config.id)}
                              disabled={deleteMutation.isPending}
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                {!isLoading && configs?.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                      No tax configurations found. Click &quot;Add Tax&quot; to create one.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>

      <TaxConfigDialog open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} />
    </div>
  )
}
