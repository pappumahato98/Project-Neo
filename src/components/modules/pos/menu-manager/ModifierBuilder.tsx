'use client'

/**
 * ModifierBuilder — item editor Modifiers tab.
 *
 * Fast inline builder (not a maze of dialogs): each group is an expandable
 * card with inline option rows (price delta, default star, sort arrows,
 * delete) and an inline "add option" row. Only "Add group" is a dialog.
 * Every write hits /api/pos/menu/modifiers immediately, then invalidates
 * the menu queries so the enriched item payload (options included) refetches.
 */

import * as React from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  ArrowDown, ArrowUp, ChevronDown, ChevronRight, Loader2, Pencil, Plus, Star, Trash2,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatNPR } from '@/lib/nepal-standards'
import type { ModifierGroupDTO, ModifierOptionDTO } from '@/lib/pos-admin-types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { mmFetch, toastApiError, tolerantNumber } from './menu-manager-lib'
import { FieldError } from '@/components/shared/states'
import { jumpToInvalidFields } from '@/components/shared/form-field'

// ─── Add-group dialog ─────────────────────────────────────────

function AddGroupDialog({
  open,
  onOpenChange,
  menuItemId,
  nextSort,
  pid,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  menuItemId: string
  nextSort: number
  pid: string | undefined
}) {
  const queryClient = useQueryClient()
  const [form, setForm] = React.useState({ name: '', nameNp: '', min: '0', max: '1', required: false })
  // Inline per-field validation (shown after a failed submit)
  const [errors, setErrors] = React.useState<{ name?: string; max?: string }>({})

  React.useEffect(() => {
    if (open) {
      setForm({ name: '', nameNp: '', min: '0', max: '1', required: false })
      setErrors({})
    }
  }, [open])

  const create = useMutation({
    mutationFn: async () => {
      const body = {
        kind: 'group' as const,
        menuItemId,
        name: form.name.trim(),
        nameNp: form.nameNp.trim(),
        minSelection: Number(form.min) || 0,
        maxSelection: Number(form.max) || 1,
        isRequired: form.required,
        sortOrder: nextSort,
      }
      return mmFetch<{ group: ModifierGroupDTO }>('/api/pos/menu/modifiers', 'POST', body)
    },
    onSuccess: (res) => {
      toast.success(`Group "${res.group.name}" added`)
      void queryClient.invalidateQueries({ queryKey: ['pos', pid, 'menu-manager'] })
      void queryClient.invalidateQueries({ queryKey: ['pos', pid] })
      onOpenChange(false)
    },
    onError: (e) => toastApiError(e, 'Could not add the group'),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader>
          <DialogTitle>Add modifier group</DialogTitle>
          <DialogDescription>
            Sizes, add-ons, spice choices — guests pick from these at the terminal.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-[1fr_1fr] gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="mm-mg-name" className="text-xs">Group name</Label>
              <Input
                id="mm-mg-name"
                value={form.name}
                onChange={(e) => { setForm((f) => ({ ...f, name: e.target.value })); setErrors((er) => ({ ...er, name: undefined })) }}
                placeholder="Add-ons"
                className="h-9 text-xs"
                aria-invalid={!!errors.name || undefined}
                aria-describedby={errors.name ? 'mm-mg-name-field-error' : undefined}
              />
              {errors.name && <FieldError id="mm-mg-name-field-error">{errors.name}</FieldError>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mm-mg-np" className="text-xs">Nepali name</Label>
              <Input
                id="mm-mg-np"
                value={form.nameNp}
                onChange={(e) => setForm((f) => ({ ...f, nameNp: e.target.value }))}
                placeholder="थप"
                className="h-9 text-xs"
              />
            </div>
          </div>
          <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="mm-mg-min" className="text-xs">Min picks</Label>
              <Input
                id="mm-mg-min"
                type="number"
                min={0}
                inputMode="numeric"
                value={form.min}
                onChange={(e) => { setForm((f) => ({ ...f, min: e.target.value })); setErrors((er) => ({ ...er, max: undefined })) }}
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mm-mg-max" className="text-xs">Max picks</Label>
              <Input
                id="mm-mg-max"
                type="number"
                min={1}
                inputMode="numeric"
                value={form.max}
                onChange={(e) => { setForm((f) => ({ ...f, max: e.target.value })); setErrors((er) => ({ ...er, max: undefined })) }}
                className="h-9 text-xs"
                aria-invalid={!!errors.max || undefined}
                aria-describedby={errors.max ? 'mm-mg-max-field-error' : undefined}
              />
              {errors.max && <FieldError id="mm-mg-max-field-error">{errors.max}</FieldError>}
            </div>
            <label className="flex h-9 cursor-pointer items-center gap-1.5 text-xs">
              <Switch
                checked={form.required}
                onCheckedChange={(v) => setForm((f) => ({ ...f, required: v }))}
                aria-label="Required group"
              />
              Required
            </label>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending}>Cancel</Button>
          <Button
            onClick={() => {
              const next: { name?: string; max?: string } = {}
              if (!form.name.trim()) next.name = 'Group name is required'
              if ((Number(form.min) || 0) > (Number(form.max) || 1)) next.max = 'Max picks must be at least the min picks'
              setErrors(next)
              if (Object.keys(next).length > 0) {
                jumpToInvalidFields()
                return
              }
              create.mutate()
            }}
            disabled={create.isPending}
            className="gap-1.5"
          >
            {create.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
            Add group
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Option row ────────────────────────────────────────────────

function OptionRow({
  option,
  index,
  count,
  pid,
}: {
  option: ModifierOptionDTO
  index: number
  count: number
  pid: string | undefined
}) {
  const queryClient = useQueryClient()
  const [delta, setDelta] = React.useState(String(option.priceDelta))
  // Inline validation for the price delta (shown after a failed save)
  const [deltaError, setDeltaError] = React.useState('')
  const [dirty, setDirty] = React.useState(false)

  React.useEffect(() => {
    setDelta(String(option.priceDelta))
    setDeltaError('')
    setDirty(false)
  }, [option.priceDelta])

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ['pos', pid, 'menu-manager'] })
    void queryClient.invalidateQueries({ queryKey: ['pos', pid] })
  }

  const saveDelta = useMutation({
    mutationFn: async (value: number) =>
      mmFetch(`/api/pos/menu/modifiers?kind=option&id=${option.id}`, 'PATCH', { priceDelta: value }),
    onSuccess: () => {
      toast.success(`"${option.name}" price updated`)
      setDirty(false)
      invalidate()
    },
    onError: (e) => toastApiError(e, 'Could not update the option'),
  })

  const patchOption = useMutation({
    mutationFn: async (body: Record<string, unknown>) =>
      mmFetch(`/api/pos/menu/modifiers?kind=option&id=${option.id}`, 'PATCH', body),
    onSuccess: () => invalidate(),
    onError: (e) => toastApiError(e, 'Could not update the option'),
  })

  const removeOption = useMutation({
    mutationFn: async () => mmFetch(`/api/pos/menu/modifiers?kind=option&id=${option.id}`, 'DELETE'),
    onSuccess: () => {
      toast.success(`"${option.name}" removed`)
      invalidate()
    },
    onError: (e) => toastApiError(e, 'Could not remove the option'),
  })

  const moveOption = useMutation({
    mutationFn: async (direction: 1 | -1) => {
      // swap sort orders with the neighbour, then let the list re-render
      await mmFetch(`/api/pos/menu/modifiers?kind=option&id=${option.id}`, 'PATCH', {
        sortOrder: option.sortOrder + direction,
      })
    },
    onSuccess: () => invalidate(),
    onError: (e) => toastApiError(e, 'Could not move the option'),
  })

  return (
    <div className="flex items-center gap-1.5 rounded-lg bg-muted/40 px-2 py-1.5">
      <button
        type="button"
        aria-label={`Toggle default for ${option.name}`}
        title={option.isDefault ? 'Default (pre-selected)' : 'Make default (pre-selected)'}
        onClick={() => patchOption.mutate({ isDefault: !option.isDefault })}
        disabled={patchOption.isPending}
        className={cn(
          'shrink-0 rounded-md p-1 transition-colors',
          option.isDefault
            ? 'bg-amber-100 text-amber-600 dark:bg-amber-950 dark:text-amber-400'
            : 'text-muted-foreground/40 hover:text-amber-500',
        )}
      >
        <Star className={cn('size-3.5', option.isDefault && 'fill-current')} />
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12px] font-medium leading-tight">{option.name}</p>
        {option.nameNp ? <p className="truncate text-[10px] text-muted-foreground">{option.nameNp}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <div className="flex flex-col items-end">
          <Input
            value={delta}
            onChange={(e) => {
              setDelta(e.target.value)
              setDeltaError('')
              setDirty(e.target.value !== String(option.priceDelta))
            }}
            inputMode="decimal"
            aria-label={`Price delta for ${option.name}`}
            aria-invalid={!!deltaError || undefined}
            aria-describedby={deltaError ? `modifier-option-${option.id}-delta-field-error` : undefined}
            className="h-7 w-[68px] border-border bg-background px-1.5 text-right text-[11px] tabular-nums"
          />
          {deltaError && (
            <FieldError id={`modifier-option-${option.id}-delta-field-error`} className="mt-0.5">{deltaError}</FieldError>
          )}
        </div>
        {dirty ? (
          <Button
            variant="outline"
            size="icon"
            className="size-7"
            aria-label={`Save price for ${option.name}`}
            disabled={saveDelta.isPending}
            onClick={() => {
              const value = tolerantNumber(delta)
              if (!Number.isFinite(value)) {
                setDeltaError('Enter a valid amount')
                jumpToInvalidFields()
                return
              }
              saveDelta.mutate(value)
            }}
          >
            {saveDelta.isPending ? <Loader2 className="size-3 animate-spin" /> : <Pencil className="size-3" />}
          </Button>
        ) : (
          <span className="w-7 text-right text-[10.5px] tabular-nums text-muted-foreground" aria-hidden>
            {option.priceDelta >= 0 ? '+' : ''}
            {formatNPR(option.priceDelta, { noSuffix: true }).replace('Rs. ', '')}
          </span>
        )}
        <div className="flex flex-col">
          <button
            type="button"
            aria-label={`Move ${option.name} up`}
            disabled={index === 0 || moveOption.isPending}
            onClick={() => moveOption.mutate(-1)}
            className="text-muted-foreground/60 transition-colors hover:text-foreground disabled:opacity-25"
          >
            <ArrowUp className="size-3" />
          </button>
          <button
            type="button"
            aria-label={`Move ${option.name} down`}
            disabled={index === count - 1 || moveOption.isPending}
            onClick={() => moveOption.mutate(1)}
            className="text-muted-foreground/60 transition-colors hover:text-foreground disabled:opacity-25"
          >
            <ArrowDown className="size-3" />
          </button>
        </div>
        <button
          type="button"
          aria-label={`Delete ${option.name}`}
          disabled={removeOption.isPending}
          onClick={() => removeOption.mutate()}
          className="shrink-0 rounded-md p-1 text-muted-foreground/70 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
        >
          {removeOption.isPending ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
        </button>
      </div>
    </div>
  )
}

// ─── Group card ─────────────────────────────────────────────────

function GroupCard({
  group,
  index,
  count,
  pid,
}: {
  group: ModifierGroupDTO
  index: number
  count: number
  pid: string | undefined
}) {
  const queryClient = useQueryClient()
  const [open, setOpen] = React.useState(index === 0)
  const [editing, setEditing] = React.useState(false)
  const [form, setForm] = React.useState({
    name: group.name,
    nameNp: group.nameNp ?? '',
    min: String(group.minSelection),
    max: String(group.maxSelection),
    required: group.isRequired,
  })
  // Inline per-field validation for the inline edit form (shown after a failed save)
  const [formErrors, setFormErrors] = React.useState<{ name?: string; max?: string }>({})
  const [newOption, setNewOption] = React.useState({ name: '', delta: '0' })

  React.useEffect(() => {
    setForm({
      name: group.name,
      nameNp: group.nameNp ?? '',
      min: String(group.minSelection),
      max: String(group.maxSelection),
      required: group.isRequired,
    })
    setFormErrors({})
  }, [group.name, group.nameNp, group.minSelection, group.maxSelection, group.isRequired])

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ['pos', pid, 'menu-manager'] })
    void queryClient.invalidateQueries({ queryKey: ['pos', pid] })
  }

  const patchGroup = useMutation({
    mutationFn: async (body: Record<string, unknown>) =>
      mmFetch(`/api/pos/menu/modifiers?kind=group&id=${group.id}`, 'PATCH', body),
    onSuccess: () => {
      invalidate()
    },
    onError: (e) => toastApiError(e, 'Could not update the group'),
  })

  const removeGroup = useMutation({
    mutationFn: async () => mmFetch(`/api/pos/menu/modifiers?kind=group&id=${group.id}`, 'DELETE'),
    onSuccess: () => {
      toast.success(`Group "${group.name}" deleted`)
      invalidate()
    },
    onError: (e) => toastApiError(e, 'Could not delete the group'),
  })

  const addOption = useMutation({
    mutationFn: async () =>
      mmFetch<{ option: ModifierOptionDTO }>('/api/pos/menu/modifiers', 'POST', {
        kind: 'option',
        groupId: group.id,
        name: newOption.name.trim(),
        priceDelta: tolerantNumber(newOption.delta) || 0,
        sortOrder: group.options.length,
      }),
    onSuccess: () => {
      setNewOption({ name: '', delta: '0' })
      invalidate()
    },
    onError: (e) => toastApiError(e, 'Could not add the option'),
  })

  const moveGroup = useMutation({
    mutationFn: async (direction: 1 | -1) => {
      await mmFetch(`/api/pos/menu/modifiers?kind=group&id=${group.id}`, 'PATCH', {
        sortOrder: group.sortOrder + direction,
      })
    },
    onSuccess: () => invalidate(),
    onError: (e) => toastApiError(e, 'Could not move the group'),
  })

  return (
    <div className="rounded-xl border border-border bg-card">
      <div className="flex items-center gap-1.5 px-2.5 py-2">
        <button
          type="button"
          aria-label={open ? `Collapse ${group.name}` : `Expand ${group.name}`}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
        >
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold">
            {group.name}
            {group.nameNp ? <span className="ml-1.5 font-normal text-muted-foreground">{group.nameNp}</span> : null}
          </p>
          <div className="mt-0.5 flex flex-wrap items-center gap-1">
            <Badge variant="secondary" className="h-4 px-1 text-[9.5px]">
              {group.maxSelection === 1 ? 'Pick 1' : `Pick ${group.minSelection}–${group.maxSelection}`}
            </Badge>
            {group.isRequired ? (
              <Badge className="h-4 bg-rose-100 px-1 text-[9.5px] text-rose-700 hover:bg-rose-100 dark:bg-rose-950 dark:text-rose-300">
                Required
              </Badge>
            ) : (
              <Badge variant="outline" className="h-4 px-1 text-[9.5px] text-muted-foreground">Optional</Badge>
            )}
            <span className="text-[9.5px] text-muted-foreground">{group.options.length} option{group.options.length === 1 ? '' : 's'}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <div className="flex flex-col">
            <button
              type="button"
              aria-label={`Move group ${group.name} up`}
              disabled={index === 0 || moveGroup.isPending}
              onClick={() => moveGroup.mutate(-1)}
              className="text-muted-foreground/60 transition-colors hover:text-foreground disabled:opacity-25"
            >
              <ArrowUp className="size-3" />
            </button>
            <button
              type="button"
              aria-label={`Move group ${group.name} down`}
              disabled={index === count - 1 || moveGroup.isPending}
              onClick={() => moveGroup.mutate(1)}
              className="text-muted-foreground/60 transition-colors hover:text-foreground disabled:opacity-25"
            >
              <ArrowDown className="size-3" />
            </button>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label={`Edit group ${group.name}`}
            onClick={() => setEditing((v) => !v)}
          >
            <Pencil className="size-3" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-6 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
            aria-label={`Delete group ${group.name}`}
            disabled={removeGroup.isPending}
            onClick={() => {
              if (window.confirm(`Delete group "${group.name}" and its ${group.options.length} option(s)?`)) {
                removeGroup.mutate()
              }
            }}
          >
            {removeGroup.isPending ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
          </Button>
        </div>
      </div>

      {editing ? (
        <div className="space-y-2 border-t border-border bg-muted/30 px-2.5 py-2.5">
          <div className="grid grid-cols-[1fr_1fr] gap-2">
            <div className="space-y-1">
              <Input
                value={form.name}
                onChange={(e) => { setForm((f) => ({ ...f, name: e.target.value })); setFormErrors((er) => ({ ...er, name: undefined })) }}
                aria-label="Group name"
                className="h-8 text-xs"
                aria-invalid={!!formErrors.name || undefined}
                aria-describedby={formErrors.name ? `modifier-group-${group.id}-name-field-error` : undefined}
              />
              {formErrors.name && <FieldError id={`modifier-group-${group.id}-name-field-error`}>{formErrors.name}</FieldError>}
            </div>
            <Input
              value={form.nameNp}
              onChange={(e) => setForm((f) => ({ ...f, nameNp: e.target.value }))}
              aria-label="Group Nepali name"
              placeholder="नेपाली"
              className="h-8 text-xs"
            />
          </div>
          <div className="flex items-center gap-2">
            <Input
              type="number"
              min={0}
              inputMode="numeric"
              value={form.min}
              onChange={(e) => { setForm((f) => ({ ...f, min: e.target.value })); setFormErrors((er) => ({ ...er, max: undefined })) }}
              aria-label="Minimum picks"
              className="h-8 w-16 text-xs"
            />
            <span className="text-[10px] text-muted-foreground">to</span>
            <div className="flex flex-col">
              <Input
                type="number"
                min={1}
                inputMode="numeric"
                value={form.max}
                onChange={(e) => { setForm((f) => ({ ...f, max: e.target.value })); setFormErrors((er) => ({ ...er, max: undefined })) }}
                aria-label="Maximum picks"
                className="h-8 w-16 text-xs"
                aria-invalid={!!formErrors.max || undefined}
                aria-describedby={formErrors.max ? `modifier-group-${group.id}-max-field-error` : undefined}
              />
              {formErrors.max && <FieldError id={`modifier-group-${group.id}-max-field-error`}>{formErrors.max}</FieldError>}
            </div>
            <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-[11px]">
              <Switch
                checked={form.required}
                onCheckedChange={(v) => setForm((f) => ({ ...f, required: v }))}
                aria-label="Required group"
              />
              Required
            </label>
            <Button
              size="sm"
              className="h-8 gap-1 text-[11px]"
              disabled={patchGroup.isPending}
              onClick={() => {
                const min = Number(form.min) || 0
                const max = Number(form.max) || 1
                const next: { name?: string; max?: string } = {}
                if (!form.name.trim()) next.name = 'Group name cannot be empty'
                if (max < min) next.max = 'Max picks must be at least the min picks'
                setFormErrors(next)
                if (Object.keys(next).length > 0) {
                  jumpToInvalidFields()
                  return
                }
                patchGroup.mutate(
                  { name: form.name.trim(), nameNp: form.nameNp.trim(), minSelection: min, maxSelection: max, isRequired: form.required },
                  { onSuccess: () => { toast.success('Group updated'); setEditing(false) } },
                )
              }}
            >
              {patchGroup.isPending ? <Loader2 className="size-3 animate-spin" /> : null} Save
            </Button>
          </div>
        </div>
      ) : null}

      {open ? (
        <div className="space-y-1.5 border-t border-border px-2.5 py-2.5">
          {group.options.map((option, i) => (
            <OptionRow key={option.id} option={option} index={i} count={group.options.length} pid={pid} />
          ))}
          {group.options.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-2 py-2 text-center text-[10.5px] text-muted-foreground">
              No options yet — add the first one below.
            </p>
          ) : null}

          {/* inline add-option row */}
          <div className="flex items-center gap-1.5 rounded-lg border border-dashed border-border px-2 py-1.5">
            <Input
              value={newOption.name}
              onChange={(e) => setNewOption((f) => ({ ...f, name: e.target.value }))}
              placeholder="New option name"
              aria-label={`New option in ${group.name}`}
              className="h-7 flex-1 border-0 bg-transparent px-1 text-[11px] shadow-none focus-visible:ring-0"
            />
            <Input
              value={newOption.delta}
              onChange={(e) => setNewOption((f) => ({ ...f, delta: e.target.value }))}
              inputMode="decimal"
              placeholder="+0"
              aria-label="New option price delta"
              className="h-7 w-[60px] border-0 bg-transparent px-1 text-right text-[11px] tabular-nums shadow-none focus-visible:ring-0"
            />
            <Button
              variant="outline"
              size="icon"
              className="size-7 shrink-0"
              aria-label={`Add option to ${group.name}`}
              disabled={addOption.isPending || !newOption.name.trim()}
              onClick={() => addOption.mutate()}
            >
              {addOption.isPending ? <Loader2 className="size-3 animate-spin" /> : <Plus className="size-3.5" />}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

// ─── Builder ────────────────────────────────────────────────────

export function ModifierBuilder({
  groups,
  menuItemId,
  pid,
}: {
  groups: ModifierGroupDTO[]
  menuItemId: string
  pid: string | undefined
}) {
  const [addOpen, setAddOpen] = React.useState(false)

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-[11px] text-muted-foreground">
          {groups.length === 0
            ? 'No modifier groups — sizes and add-ons chosen by guests at the terminal.'
            : `${groups.length} group${groups.length === 1 ? '' : 's'} · edits save instantly`}
        </p>
        <Button size="sm" variant="outline" className="h-7 gap-1 text-[11px]" onClick={() => setAddOpen(true)}>
          <Plus className="size-3" /> Add group
        </Button>
      </div>

      {groups.map((group, i) => (
        <GroupCard key={group.id} group={group} index={i} count={groups.length} pid={pid} />
      ))}

      <AddGroupDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        menuItemId={menuItemId}
        nextSort={groups.length}
        pid={pid}
      />
    </div>
  )
}
