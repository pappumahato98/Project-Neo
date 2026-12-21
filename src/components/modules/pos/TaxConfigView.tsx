'use client'

import * as React from 'react'
import { toast } from 'sonner'
import { Loader2, Percent, Plus, Pencil, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { useTaxConfigs, type TaxConfig } from './pos-data'
import { usePropertyStore } from '@/lib/store'

const TAX_TYPES = [
  { value: 'vat', label: 'VAT' },
  { value: 'service_charge', label: 'Service Charge' },
  { value: 'tourist_tax', label: 'Tourist Tax' },
  { value: 'other', label: 'Other' },
]

export function TaxConfigView() {
  const { activeProperty } = usePropertyStore()
  const pid = activeProperty?.id
  const { data, isLoading } = useTaxConfigs(pid)
  const queryClient = useQueryClient()
  const [dialog, setDialog] = React.useState<{ config: TaxConfig | null } | null>(null)

  const configs = data?.configs ?? []

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ['pos', pid] })
  }

  async function remove(config: TaxConfig) {
    try {
      await apiFetch(`/api/pos/tax-config?id=${config.id}`, { method: 'DELETE' })
      toast.success(`${config.name} deleted`)
      refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Delete failed')
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          Tax rates applied to new orders. Defaults flow into each menu item&apos;s VAT rate.
        </p>
        <Button size="sm" className="gap-1.5 bg-orange-500 text-xs text-white hover:bg-orange-600" onClick={() => setDialog({ config: null })}>
          <Plus className="size-3.5" /> New tax
        </Button>
      </div>

      {isLoading ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-muted-foreground">
          <Loader2 className="size-5 animate-spin" /> Loading tax setup…
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1 rounded-2xl bg-card">
          <div>
            {configs.map((c, i) => (
              <React.Fragment key={c.id}>
                {i > 0 && <Separator className="ml-16" />}
              <div className="flex items-center gap-3 px-4 py-3">
                <div className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-full',
                  c.isActive ? 'bg-orange-100 text-orange-600 dark:bg-orange-950 dark:text-orange-400' : 'bg-muted text-muted-foreground',
                )}>
                  <Percent className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    {c.name}
                    {c.isDefault && <Badge variant="secondary" className="text-[9px]">default</Badge>}
                  </p>
                  <p className="text-[11px] capitalize text-muted-foreground">
                    {c.type.replace('_', ' ')} · applies to {c.appliesTo ?? 'all'}
                  </p>
                </div>
                <span className="text-sm font-bold">{c.rate}%</span>
                <Badge variant={c.isActive ? 'default' : 'outline'} className="text-[10px]">
                  {c.isActive ? 'active' : 'inactive'}
                </Badge>
                <div className="flex gap-1">
                  <button
                    onClick={() => setDialog({ config: c })}
                    className="rounded-md border border-border p-1.5 text-muted-foreground hover:text-foreground"
                    aria-label={`Edit ${c.name}`}
                  >
                    <Pencil className="size-3" />
                  </button>
                  <button
                    onClick={() => remove(c)}
                    className="rounded-md border border-border p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950"
                    aria-label={`Delete ${c.name}`}
                  >
                    <Trash2 className="size-3" />
                  </button>
                </div>
              </div>
              </React.Fragment>
            ))}
            {configs.length === 0 && (
              <div className="flex flex-col items-center gap-2 py-14 text-muted-foreground">
                <Percent className="size-7 opacity-40" />
                <p className="text-xs">No taxes configured — orders will be created with each item&apos;s saved VAT rate</p>
              </div>
            )}
          </div>
        </ScrollArea>
      )}

      {dialog && (
        <TaxDialog
          initial={dialog.config}
          onClose={() => setDialog(null)}
          onSaved={() => { setDialog(null); refresh() }}
        />
      )}
    </div>
  )
}

function TaxDialog({ initial, onClose, onSaved }: { initial: TaxConfig | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = React.useState(initial?.name ?? '')
  const [type, setType] = React.useState(initial?.type ?? 'vat')
  const [rate, setRate] = React.useState(initial ? String(initial.rate) : '13')
  const [isActive, setIsActive] = React.useState(initial?.isActive ?? true)
  const [isDefault, setIsDefault] = React.useState(initial?.isDefault ?? false)
  const [appliesTo, setAppliesTo] = React.useState(initial?.appliesTo ?? 'all')
  const [saving, setSaving] = React.useState(false)

  async function save() {
    if (!name || rate === '') { toast.error('Name and rate are required'); return }
    setSaving(true)
    try {
      const body = { name, type, rate: Number(rate), isActive, isDefault, appliesTo }
      if (initial) {
        await apiFetch(`/api/pos/tax-config?id=${initial.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      } else {
        await apiFetch('/api/pos/tax-config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      }
      toast.success(initial ? `${name} updated` : `${name} created`)
      onSaved()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{initial ? 'Edit tax' : 'New tax'}</DialogTitle>
          <DialogDescription>Applied when building new orders in the terminal</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. VAT 13%" className="h-9 text-xs" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Type</Label>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TAX_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Rate (%)</Label>
              <Input inputMode="numeric" type="number" value={rate} onChange={(e) => setRate(e.target.value)} className="h-9 text-xs" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Applies to</Label>
            <Select value={appliesTo} onValueChange={setAppliesTo}>
              <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {['all', 'food', 'beverage', 'spa', 'services'].map((a) => (
                  <SelectItem key={a} value={a} className="capitalize">{a}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
            <span className="text-xs font-medium">Active</span>
            <Switch checked={isActive} onCheckedChange={setIsActive} aria-label="Active" />
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
            <span className="text-xs font-medium">Default for new items</span>
            <Switch checked={isDefault} onCheckedChange={setIsDefault} aria-label="Default" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button className="bg-orange-500 text-white hover:bg-orange-600" onClick={save} disabled={saving}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
