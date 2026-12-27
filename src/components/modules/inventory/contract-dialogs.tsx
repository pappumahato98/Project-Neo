'use client'

/*
 * Contract (MOU) management dialogs — shared by the Contracts tab and
 * the purchase form's contract field menu.
 *
 *  • ContractFormDialog   — Add OR Edit a contract (title, vendor,
 *    validity via the modern calendar, notes, fixed rate lines).
 *  • ContractStatusDialog — Hold / Suspend with a MANDATORY solid
 *    reason (min 10 chars, enforced here AND on the server), or
 *    Resume (reactivate).
 *
 * Contracts are never deleted — hold/suspend with a recorded reason
 * keeps the full audit history.
 */

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cn, formatNPR } from '@/lib/utils'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import { SearchableSelect } from '@/components/shared/searchable-select'
import { AdDateField } from '@/components/shared/miti-date-picker'
import { FieldError } from '@/components/shared/states'
import { FileSignature, PackagePlus, MinusCircle, PauseCircle, Ban, PlayCircle } from 'lucide-react'

// ── Shared types ─────────────────────────────────────────────
export interface ContractRef {
  id: string
  title: string
  vendorId: string
  vendorName: string
  startDate: string | null
  endDate: string | null
  status: string
  statusReason?: string | null
  statusUpdatedAt?: string | null
  notes: string | null
  lines: { id: string; inventoryItemId: string; itemName: string; unit: string | null; rate: number }[]
}

export interface VendorRefLite {
  id: string
  name: string
  status?: string
}

export interface ItemRefLite {
  id: string
  name: string
  unit: string | null
  unitCost: number
  active?: boolean
}

export const MIN_CONTRACT_REASON = 10

/** badge classes for every contract status (shared by all views) */
export const CONTRACT_STATUS_BADGE: Record<string, string> = {
  active: 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300',
  held: 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300',
  suspended: 'border-violet-300 bg-violet-50 text-violet-700 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-300',
  expired: 'border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-300',
  cancelled: 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300',
}

// ═════════════════════════════════════════════════════════════
// Add / Edit dialog
// ═════════════════════════════════════════════════════════════
export function ContractFormDialog({
  open,
  onOpenChange,
  editing, // contract being edited (null = Add mode)
  defaultVendorId, // prefill vendor (purchase form's selected vendor)
  vendors,
  inventoryItems,
  pid,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing: ContractRef | null
  defaultVendorId?: string
  vendors: VendorRefLite[]
  inventoryItems: ItemRefLite[]
  pid: string | undefined
  onSaved?: (contract: ContractRef) => void
}) {
  const queryClient = useQueryClient()
  const [formTouched, setFormTouched] = useState(false)

  const [title, setTitle] = useState('')
  const [vendorId, setVendorId] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [notes, setNotes] = useState('')
  const [rateLines, setRateLines] = useState<{ inventoryItemId: string; rate: number }[]>([{ inventoryItemId: '', rate: 0 }])

  // (re)initialize whenever the dialog opens for a given contract
  useEffect(() => {
    if (!open) return
    setFormTouched(false)
    if (editing) {
      setTitle(editing.title)
      setVendorId(editing.vendorId)
      setStartDate(editing.startDate?.slice(0, 10) ?? '')
      setEndDate(editing.endDate?.slice(0, 10) ?? '')
      setNotes(editing.notes ?? '')
      setRateLines(
        editing.lines.length > 0
          ? editing.lines.map((l) => ({ inventoryItemId: l.inventoryItemId, rate: l.rate }))
          : [{ inventoryItemId: '', rate: 0 }],
      )
    } else {
      setTitle('')
      setVendorId(defaultVendorId ?? '')
      setStartDate('')
      setEndDate('')
      setNotes('')
      setRateLines([{ inventoryItemId: '', rate: 0 }])
    }
  }, [open, editing, defaultVendorId])

  const titleMissing = !title.trim()
  const vendorMissing = !vendorId
  const linesInvalid = rateLines.filter((l) => l.inventoryItemId).length === 0
    || rateLines.some((l) => l.inventoryItemId && !(l.rate > 0))
  const formValid = !titleMissing && !vendorMissing && !linesInvalid

  const vendorOptions = vendors
    .filter((v) => !v.status || v.status === 'active')
    .map((v) => ({ value: v.id, label: v.name }))
  const itemOptions = inventoryItems
    .filter((i) => i.active !== false)
    .map((i) => ({ value: i.id, label: i.name, hint: i.unit ?? undefined }))

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        ...(editing ? { id: editing.id } : {}),
        title,
        vendorId,
        startDate: startDate || null,
        endDate: endDate || null,
        notes,
        lines: rateLines.filter((l) => l.inventoryItemId && l.rate > 0),
      }
      return apiFetch<{ contract: ContractRef }>('/api/vendors/contracts', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['vendor-contracts', pid] })
      toast.success(editing ? 'Contract updated' : 'Contract (MOU) created')
      onOpenChange(false)
      onSaved?.(res.contract)
    },
    onError: (err: Error) => toast.error(err.message || `Failed to ${editing ? 'update' : 'create'} contract`),
  })

  const submit = () => {
    setFormTouched(true)
    if (!formValid) {
      toast.error('Please add a title, vendor and at least one item rate')
      return
    }
    saveMutation.mutate()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSignature className="size-4" /> {editing ? 'Edit Contract (MOU)' : 'Add Contract (MOU)'}
          </DialogTitle>
          <DialogDescription>
            Fixed supply rates — the item costs auto-fill in the purchase form when this contract is used.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Contract Title *</Label>
            <Input
              placeholder="e.g., FY 2083/84 Fresh Vegetable Rates"
              className="h-8 text-xs"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            {formTouched && titleMissing && <FieldError>Title is required</FieldError>}
          </div>

          <div className="space-y-1.5">
            <Label>Vendor *</Label>
            <SearchableSelect
              options={vendorOptions}
              value={vendorId}
              onValueChange={setVendorId}
              placeholder="Type to find a vendor…"
              emptyText="No active vendors found"
              aria-label="Select vendor"
            />
            {formTouched && vendorMissing && <FieldError>Vendor is required</FieldError>}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label>Valid From</Label>
              <AdDateField value={startDate} onChange={setStartDate} aria-label="Contract valid from" />
            </div>
            <div className="space-y-1.5">
              <Label>Valid To</Label>
              <AdDateField value={endDate} onChange={setEndDate} aria-label="Contract valid to" />
            </div>
          </div>

          {/* Rate lines */}
          <div className="space-y-2 sm:col-span-2">
            <div className="flex items-center justify-between">
              <Label>Fixed Item Rates *</Label>
              <Button
                type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs"
                onClick={() => setRateLines((ls) => [...ls, { inventoryItemId: '', rate: 0 }])}
              >
                Add Rate
              </Button>
            </div>
            <div className="space-y-1.5">
              {rateLines.map((l, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <SearchableSelect
                    className="flex-1"
                    options={itemOptions}
                    value={l.inventoryItemId}
                    onValueChange={(v) => setRateLines((ls) => ls.map((x, i) => (i === idx ? { ...x, inventoryItemId: v } : x)))}
                    placeholder="Type to find an item…"
                    emptyText="No item matches"
                    triggerClassName="h-8"
                    aria-label={`Item for rate ${idx + 1}`}
                  />
                  <div className="flex items-center gap-1">
                    <span className="text-[10px] text-muted-foreground">Rs</span>
                    <Input
                      type="number" min={0} step={0.01} className="h-8 w-24 text-xs"
                      value={l.rate || ''}
                      onChange={(e) => setRateLines((ls) => ls.map((x, i) => (i === idx ? { ...x, rate: Number(e.target.value) } : x)))}
                      aria-label={`Rate for line ${idx + 1}`}
                    />
                  </div>
                  <Button
                    type="button" variant="ghost" size="icon" className="size-7 shrink-0 text-red-500"
                    disabled={rateLines.length <= 1}
                    onClick={() => setRateLines((ls) => ls.length > 1 ? ls.filter((_, i) => i !== idx) : ls)}
                    aria-label="Remove rate line"
                  >
                    <MinusCircle className="size-3.5" />
                  </Button>
                </div>
              ))}
            </div>
            {formTouched && linesInvalid && (
              <FieldError>Add at least one item with a rate greater than 0</FieldError>
            )}
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label>Notes</Label>
            <Textarea
              placeholder="Payment terms, delivery schedule…"
              className="min-h-[52px] text-xs"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={saveMutation.isPending}>
            {saveMutation.isPending
              ? (editing ? 'Saving…' : 'Creating…')
              : (<><PackagePlus className="size-4" /> {editing ? 'Save Changes' : 'Create Contract'}</>)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ═════════════════════════════════════════════════════════════
// Hold / Suspend (solid reason) / Resume dialog
// ═════════════════════════════════════════════════════════════
export type ContractStatusAction = 'hold' | 'suspend' | 'resume'

export function ContractStatusDialog({
  open,
  onOpenChange,
  contract,
  action,
  pid,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  contract: ContractRef | null
  action: ContractStatusAction
  pid: string | undefined
}) {
  const queryClient = useQueryClient()
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)

  const isHold = action === 'hold'
  const isSuspend = action === 'suspend'
  const needsReason = isHold || isSuspend
  const reasonMissing = needsReason && reason.trim().length < MIN_CONTRACT_REASON

  useEffect(() => {
    if (open) {
      setReason('')
      setTouched(false)
    }
  }, [open])

  const statusMutation = useMutation({
    mutationFn: async () => apiFetch('/api/vendors/contracts', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: contract!.id,
        status: isHold ? 'held' : isSuspend ? 'suspended' : 'active',
        reason: needsReason ? reason.trim() : undefined,
      }),
    }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['vendor-contracts', pid] })
      toast.success(
        isHold ? 'Contract put on hold' : isSuspend ? 'Contract suspended' : 'Contract resumed (active)',
      )
      onOpenChange(false)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to update contract status'),
  })

  const submit = () => {
    setTouched(true)
    if (reasonMissing) return
    statusMutation.mutate()
  }

  if (!contract) return null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isHold && (<><PauseCircle className="size-4 text-amber-500" /> Hold Contract?</>)}
            {isSuspend && (<><Ban className="size-4 text-violet-500" /> Suspend Contract?</>)}
            {action === 'resume' && (<><PlayCircle className="size-4 text-green-500" /> Resume Contract?</>)}
          </DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-1">
              <p>
                <span className="font-medium text-foreground">{contract.title}</span> — {contract.vendorName}
              </p>
              <p>
                {isHold && 'Holding pauses this MOU: its fixed rates stop auto-filling on new purchases until it is resumed. The contract and its history are kept.'}
                {isSuspend && 'Suspending blocks this MOU completely: rates stop auto-filling and the contract is flagged suspended. It stays on record and can be resumed later.'}
                {action === 'resume' && 'The contract becomes active again and its fixed rates resume auto-filling on new purchases for this vendor.'}
              </p>
            </div>
          </DialogDescription>
        </DialogHeader>

        {needsReason ? (
          <div className="space-y-1.5">
            <Label>
              Reason (mandatory) *
            </Label>
            <Textarea
              placeholder={
                isHold
                  ? 'e.g., Vendor requested a rate revision while new prices are negotiated…'
                  : 'e.g., Vendor failed three consecutive deliveries — suspended pending review…'
              }
              className={cn('min-h-[76px] text-xs', touched && reasonMissing && 'border-red-400 focus-visible:ring-red-400/50')}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              aria-label={`Reason to ${action} the contract`}
            />
            <div className="flex items-center justify-between">
              {touched && reasonMissing
                ? <FieldError>Write a solid reason (at least {MIN_CONTRACT_REASON} characters)</FieldError>
                : <span className="text-[10px] text-muted-foreground">The reason is recorded with your name &amp; time on the contract.</span>}
              <Badge variant="outline" className={cn('shrink-0 text-[10px]', reason.trim().length >= MIN_CONTRACT_REASON ? CONTRACT_STATUS_BADGE.active : 'text-muted-foreground')}>
                {reason.trim().length}/{MIN_CONTRACT_REASON}
              </Badge>
            </div>
          </div>
        ) : (
          contract.statusReason && (
            <div className="rounded-md bg-muted/60 p-2.5 text-xs">
              <p className="mb-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Previously {contract.status} because
              </p>
              <p className="italic text-foreground">&ldquo;{contract.statusReason}&rdquo;</p>
            </div>
          )
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            onClick={submit}
            disabled={statusMutation.isPending}
            className={cn(
              isHold && 'bg-amber-600 hover:bg-amber-700',
              isSuspend && 'bg-violet-600 hover:bg-violet-700',
              action === 'resume' && 'bg-green-600 hover:bg-green-700',
            )}
          >
            {statusMutation.isPending
              ? 'Saving…'
              : (isHold ? 'Hold Contract' : isSuspend ? 'Suspend Contract' : 'Resume Contract')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
