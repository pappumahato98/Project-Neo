'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Percent, Tag, Settings2, Plus, UserCircle2, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState, ErrorState, LoadingState, PermissionDeniedState } from '@/components/shared/states'
import { formatNPR } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'

interface RatePlan {
  id: string
  name: string
  roomType: string
  baseRate: number
  channel: string
  active: boolean
  minStay: number
  maxStay: number
  createdBy?: string | null
}

interface PricingRule {
  id: string
  name: string
  type: string
  value: number
  appliesTo: string
  dates: string
  active: boolean
  createdBy?: string | null
}

interface RoomTypeOption {
  id: string
  name: string
  roomCount?: number
}

function fetchRevenue() {
  return apiFetch('/api/revenue')
}

const CHANNELS = [
  { value: 'direct', label: 'Direct' },
  { value: 'ota', label: 'OTA' },
  { value: 'corporate', label: 'Corporate' },
  { value: 'group', label: 'Group' },
] as const

export function PricingView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [form, setForm] = useState({
    name: '',
    roomTypeId: 'all',
    channel: 'direct',
    baseRate: '',
  })

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['revenue-pricing', pid],
    queryFn: fetchRevenue,
  })

  // Room types for the dialog select
  const { data: roomTypes } = useQuery<RoomTypeOption[]>({
    queryKey: ['room-types-list', pid],
    queryFn: async () => apiFetch('/api/room-types'),
    enabled: dialogOpen,
    staleTime: 60_000,
  })

  const createRatePlan = useMutation({
    mutationFn: async () => {
      return apiFetch('/api/revenue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_rate_plan',
          name: form.name.trim(),
          roomTypeId: form.roomTypeId === 'all' ? null : form.roomTypeId,
          channel: form.channel,
          baseRate: Number(form.baseRate) || 0,
        }),
      })
    },
    onSuccess: () => {
      toast.success('Rate plan created', {
        description: 'Synced automatically to Operations, POS & Front Desk.',
      })
      setDialogOpen(false)
      setForm({ name: '', roomTypeId: 'all', channel: 'direct', baseRate: '' })
      // Local refresh; other modules refresh via the revenue:changed
      // realtime push + server-side cache fan-out.
      void queryClient.invalidateQueries({ queryKey: ['revenue-pricing', pid] })
      void queryClient.invalidateQueries({ queryKey: ['revenue', pid] })
    },
    onError: (err: Error) => {
      toast.error('Failed to create rate plan', {
        description: err.message || 'Please try again.',
      })
    },
  })

  const errorMsg = (error as Error)?.message ?? ''
  const isForbidden = /403|forbidden|permission/i.test(errorMsg)

  const submit = () => {
    if (!form.name.trim()) {
      toast.error('Rate plan name is required')
      return
    }
    if (!form.baseRate || Number(form.baseRate) <= 0) {
      toast.error('Enter a valid base rate')
      return
    }
    createRatePlan.mutate()
  }

  return (
    <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4 md:p-6 overflow-y-auto">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200">Pricing Rules</h1>
          <p className="text-xs text-muted-foreground">
            Rate plans and pricing configuration — changes sync automatically to Operations, POS &amp; Front Desk
          </p>
        </div>
        <Button
          size="sm"
          className="h-8 gap-1.5 text-xs"
          onClick={() => setDialogOpen(true)}
        >
          <Plus className="h-3.5 w-3.5" />
          Add Rate Plan
        </Button>
      </div>

      {isError && (
        isForbidden ? (
          <PermissionDeniedState
            moduleLabel="Pricing Rules"
            message="Pricing and rate plan configuration is restricted to managers and administrators. Your changes would affect every channel, so only senior roles can view these rules."
          />
        ) : (
          <ErrorState
            message={errorMsg}
            onRetry={() => void refetch()}
            retryLabel="Retry"
          />
        )
      )}

      {/* Rate Plans */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <Tag className="h-4 w-4 text-muted-foreground" />
            <CardTitle className="text-sm">Active Rate Plans</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="max-h-[400px]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                <TableRow>
                  <TableHead>Rate Plan</TableHead>
                  <TableHead>Room Type</TableHead>
                  <TableHead className="hidden md:table-cell">Channel</TableHead>
                  <TableHead className="text-right">Base Rate</TableHead>
                  <TableHead className="hidden lg:table-cell">Created By</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-4">
                      <LoadingState variant="table" rows={6} columns={5} />
                    </TableCell>
                  </TableRow>
                ) : isError ? null : data?.ratePlans?.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="p-0">
                      <EmptyState
                        size="sm"
                        icon={Tag}
                        title="No rate plans yet"
                        description="Rate plans created for your room types and channels will be listed here. Use 'Add Rate Plan' to create the first one."
                      />
                    </TableCell>
                  </TableRow>
                ) : data?.ratePlans?.map((plan: RatePlan) => (
                  <TableRow key={plan.id}>
                    <TableCell className="font-medium">{plan.name}</TableCell>
                    <TableCell className="text-sm">{plan.roomType}</TableCell>
                    <TableCell className="hidden md:table-cell text-sm">
                      <Badge variant="outline" className="capitalize">{plan.channel}</Badge>
                    </TableCell>
                    <TableCell className="text-right font-bold">{formatNPR(plan.baseRate)}</TableCell>
                    <TableCell className="hidden lg:table-cell">
                      {plan.createdBy ? (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <UserCircle2 className="h-3.5 w-3.5" />
                          {plan.createdBy}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground/60">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={
                        plan.active
                          ? 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300'
                          : 'border-gray-300 bg-gray-50 text-gray-500 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-400'
                      }>
                        {plan.active ? 'Active' : 'Inactive'}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* Pricing Rules */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <Settings2 className="h-4 w-4 text-muted-foreground" />
            <CardTitle className="text-sm">Pricing Rules</CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            {isLoading ? (
              <LoadingState variant="table" rows={4} columns={3} />
            ) : !isError && data?.pricingRules?.length === 0 ? (
              <EmptyState
                size="sm"
                icon={Percent}
                title="No pricing rules configured"
                description="Seasonal adjustments, discounts, and surcharges will appear here once configured."
              />
            ) : data?.pricingRules?.map((rule: PricingRule) => (
              <div key={rule.id} className="rounded-lg border p-2.5 flex items-center justify-between flex-wrap gap-2">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <p className="font-medium">{rule.name}</p>
                    <Badge variant="outline" className={
                      rule.active
                        ? 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300'
                        : 'border-gray-300 bg-gray-50 text-gray-500 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-400'
                    }>
                      {rule.active ? 'Active' : 'Inactive'}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap gap-2 text-sm text-muted-foreground">
                    <span>Type: <span className="capitalize font-medium text-foreground">{rule.type}</span></span>
                    <span>Applies: <span className="font-medium text-foreground">{rule.appliesTo}</span></span>
                    <span>When: <span className="font-medium text-foreground">{rule.dates}</span></span>
                    {rule.createdBy && (
                      <span>By: <span className="font-medium text-foreground">{rule.createdBy}</span></span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Percent className="h-4 w-4 text-muted-foreground" />
                  <span className={rule.type === 'discount' ? 'text-green-600' : 'text-red-600'}>
                    {rule.type === 'discount' ? '-' : '+'}{rule.value}%
                  </span>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Add Rate Plan dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New Rate Plan</DialogTitle>
            <DialogDescription>
              Created under your user account — recorded user-wise and synced automatically to Operations, POS &amp; Front Desk.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="rp-name">Rate plan name</Label>
              <Input
                id="rp-name"
                placeholder="e.g. Summer Deluxe Promo"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Room type</Label>
                <Select
                  value={form.roomTypeId}
                  onValueChange={(v) => setForm((f) => ({ ...f, roomTypeId: v }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All room types</SelectItem>
                    {(roomTypes ?? []).map((rt) => (
                      <SelectItem key={rt.id} value={rt.id}>
                        {rt.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Channel</Label>
                <Select
                  value={form.channel}
                  onValueChange={(v) => setForm((f) => ({ ...f, channel: v }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CHANNELS.map((c) => (
                      <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rp-rate">Base rate (NPR)</Label>
              <Input
                id="rp-rate"
                type="number"
                min="0"
                step="0.01"
                placeholder="e.g. 5500"
                value={form.baseRate}
                onChange={(e) => setForm((f) => ({ ...f, baseRate: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={submit} disabled={createRatePlan.isPending}>
              {createRatePlan.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Create Rate Plan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
