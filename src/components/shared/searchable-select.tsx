'use client'

/*
 * SearchableSelect — a type-to-find dropdown (combobox).
 *
 * Built on Popover + cmdk Command so the user can TYPE to find an entry
 * fast instead of scrolling a long dropdown list. Used as the standard
 * dropdown for every field with many options (vendors, items, stores…).
 *
 *  • Single-select, controlled via value / onValueChange.
 *  • `allowFreeText` lets the user pick a typed value that is not in the
 *    list (rendered as: Use “<typed>”).
 *  • `extraFooter` renders a pinned custom row at the end of the list
 *    (e.g. “Create new item…”).
 *  • Starts blank — pass value="" for an empty field.
 */

import * as React from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem,
} from '@/components/ui/command'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Check, ChevronsUpDown, X } from 'lucide-react'

export interface SearchableOption {
  value: string
  label: string
  /** secondary text shown next to the label inside the list */
  hint?: string
  /** extra search terms (matched while typing) */
  keywords?: string[]
}

interface SearchableSelectProps {
  options: SearchableOption[]
  value: string
  onValueChange: (value: string) => void
  placeholder?: string
  searchPlaceholder?: string
  emptyText?: string
  allowFreeText?: boolean
  /** shows a small × in the trigger to blank the field */
  allowClear?: boolean
  /** pinned action row at the bottom of the list (always visible) */
  footerLabel?: string
  onFooterSelect?: () => void
  disabled?: boolean
  className?: string
  triggerClassName?: string
  id?: string
  'aria-label'?: string
}

export function SearchableSelect({
  options,
  value,
  onValueChange,
  placeholder = 'Select…',
  searchPlaceholder = 'Type to search…',
  emptyText = 'No matches found.',
  allowFreeText = false,
  allowClear = false,
  footerLabel,
  onFooterSelect,
  disabled = false,
  className,
  triggerClassName,
  id,
  'aria-label': ariaLabel,
}: SearchableSelectProps) {
  const [open, setOpen] = React.useState(false)
  const [search, setSearch] = React.useState('')

  const selected = options.find((o) => o.value === value)
  // free-text value that is not among the options — still display it
  const display = selected?.label ?? (allowFreeText && value ? value : '')

  const pick = (v: string) => {
    onValueChange(v)
    setOpen(false)
    setSearch('')
  }

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (disabled) return
        setOpen(o)
        if (!o) setSearch('')
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn(
            // text-foreground MUST be explicit — the default button variant
            // applies text-primary-foreground (near-white), which left the
            // selected value invisible on the white field background
            'h-8 w-full justify-between gap-1 rounded-md border border-input bg-background px-2.5 text-xs font-normal text-foreground shadow-xs transition-colors hover:bg-background',
            !display && 'text-muted-foreground',
            triggerClassName,
          )}
        >
          <span className="min-w-0 truncate">{display || placeholder}</span>
          <span className="flex shrink-0 items-center gap-0.5">
            {allowClear && !!value && (
              <span
                role="button" tabIndex={-1}
                aria-label="Clear selection"
                className="inline-flex size-4 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                onClick={(e) => {
                  e.stopPropagation()
                  onValueChange('')
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault(); e.stopPropagation(); onValueChange('')
                  }
                }}
              >
                <X className="size-3" />
              </span>
            )}
            <ChevronsUpDown className="size-3.5 opacity-50" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className={cn('w-[var(--radix-popover-trigger-width)] min-w-[180px] p-0', className)}
        align="start"
      >
        <Command shouldFilter>
          <CommandInput
            value={search}
            onValueChange={setSearch}
            placeholder={searchPlaceholder}
            className="text-xs"
          />
          <CommandList className="max-h-[240px]">
            {options.length === 0 && !(allowFreeText && search.trim()) ? (
              <CommandEmpty>{emptyText}</CommandEmpty>
            ) : (
              <>
                <CommandEmpty>{emptyText}</CommandEmpty>
                <CommandGroup>
                  {options.map((o) => (
                    <CommandItem
                      key={o.value}
                      value={`${o.label} ${o.hint ?? ''} ${o.keywords?.join(' ') ?? ''} ${o.value}`}
                      onSelect={() => pick(o.value)}
                      className="gap-1.5 text-xs"
                    >
                      <Check
                        className={cn('size-3.5 shrink-0', o.value === value ? 'opacity-100' : 'opacity-0')}
                      />
                      <span className="min-w-0 flex-1 truncate">{o.label}</span>
                      {o.hint && (
                        <span className="shrink-0 text-[10px] text-muted-foreground">{o.hint}</span>
                      )}
                    </CommandItem>
                  ))}
                </CommandGroup>
                {allowFreeText && search.trim() && (
                  <CommandGroup>
                    <CommandItem
                      value={`use ${search}`}
                      onSelect={() => pick(search.trim())}
                      className="gap-1.5 text-xs"
                    >
                      <span className="text-muted-foreground">Use</span>
                      <span className="font-medium">&ldquo;{search.trim()}&rdquo;</span>
                    </CommandItem>
                  </CommandGroup>
                )}
              </>
            )}
          </CommandList>
          {footerLabel && onFooterSelect && (
            <div className="border-t border-border p-1">
              <button
                type="button"
                className="flex w-full items-center gap-1.5 rounded-sm px-2 py-1.5 text-xs font-medium text-cyan-700 transition-colors hover:bg-accent dark:text-cyan-400"
                onClick={() => {
                  setOpen(false)
                  setSearch('')
                  onFooterSelect()
                }}
              >
                {footerLabel}
              </button>
            </div>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  )
}
