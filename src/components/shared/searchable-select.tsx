'use client'

/*
 * SearchableSelect — a type-to-find dropdown (combobox).
 *
 * The typed search text lives IN THE FIELD BOX ITSELF: clicking the box
 * opens the list immediately and turns the same box into a filter input
 * (no separate search field below the box). Built for the inventory
 * purchase sheet but usable for any field with many options.
 *
 *  • Single-select, controlled via value / onValueChange.
 *  • `allowFreeText` lets the user pick a typed value that is not in the
 *    list (rendered as: Use “<typed>”).
 *  • `footerLabel` renders a pinned custom row at the end of the list
 *    (e.g. “Create new item…”).
 *  • Starts blank — pass value="" for an empty field.
 *
 * The popup is positioned imperatively (fixed positioning from the
 * trigger rect, flipped above when there is no room below).
 */

import * as React from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronsUpDown, X } from 'lucide-react'
import { cn } from '@/lib/utils'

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
  /** kept for API compat — the search input now lives inside the field box */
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

function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim()
}

function optionMatches(o: SearchableOption, query: string): boolean {
  const q = norm(query)
  if (!q) return true
  const haystack = norm(`${o.label} ${o.hint ?? ''} ${o.keywords?.join(' ') ?? ''} ${o.value}`)
  return q.split(' ').every((t) => t.length > 0 && haystack.includes(t))
}

export function SearchableSelect({
  options,
  value,
  onValueChange,
  placeholder = 'Select…',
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
  const [highlighted, setHighlighted] = React.useState<string | null>(null)

  const wrapRef = React.useRef<HTMLDivElement>(null)
  const listRef = React.useRef<HTMLDivElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const listId = React.useId().replace(/:/g, '')

  const selected = options.find((o) => o.value === value)
  // free-text value that is not among the options — still display it
  const display = selected?.label ?? (allowFreeText && value ? value : '')

  const filtered = React.useMemo(
    () => options.filter((o) => optionMatches(o, search)),
    [options, search]
  )
  const showFreeText =
    allowFreeText && norm(search).length > 0 && !options.some((o) => o.value === search.trim())

  // derived: the highlight that is actually valid for the current filter
  const effectiveHighlighted =
    highlighted && filtered.some((o) => o.value === highlighted) ? highlighted : null

  const close = React.useCallback(() => {
    setOpen(false)
    setSearch('')
  }, [])

  const openList = React.useCallback(() => {
    if (disabled) return
    setSearch('')
    setHighlighted(value || (options[0]?.value ?? null))
    setOpen(true)
     
  }, [disabled, value, options])

  const pick = (v: string) => {
    onValueChange(v)
    close()
  }

  const move = (dir: 1 | -1) => {
    const ids = filtered.map((o) => o.value)
    if (ids.length === 0) return
    const idx = ids.indexOf(effectiveHighlighted ?? '')
    let next: string
    if (idx === -1) {
      next = dir === 1 ? ids[0] : ids[ids.length - 1]
    } else {
      next = ids[(idx + dir + ids.length) % ids.length]
    }
    setHighlighted(next)
  }

  const commit = () => {
    if (effectiveHighlighted) {
      pick(effectiveHighlighted)
    } else if (showFreeText) {
      pick(search.trim())
    } else if (filtered.length > 0) {
      pick(filtered[0].value)
    }
  }

  // while open: focus the in-box input, position the popup imperatively,
  // reposition on scroll / resize, close on outside pointer-down
  React.useEffect(() => {
    if (!open) return

    const el = inputRef.current
    if (el && document.activeElement !== el) el.focus()

    let raf = 0
    const position = () => {
      const list = listRef.current
      const wrap = wrapRef.current
      if (!list || !wrap) return
      const rect = wrap.getBoundingClientRect()
      const listH = list.offsetHeight
      const spaceBelow = window.innerHeight - rect.bottom - 8
      let top = rect.bottom + 4
      if (spaceBelow < listH && rect.top - 8 > listH) {
        top = rect.top - listH - 4
      }
      list.style.position = 'fixed'
      list.style.top = `${Math.max(4, top)}px`
      list.style.left = `${Math.max(4, Math.min(rect.left, window.innerWidth - rect.width - 4))}px`
      list.style.minWidth = `${rect.width}px`
      list.style.maxWidth = 'calc(100vw - 16px)'
      list.style.visibility = 'visible'
    }
    const reposition = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(position)
    }
    position()
    window.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', reposition)

    const onDocMouseDown = (e: MouseEvent) => {
      const t = e.target as Node | null
      if (!t) return
      if (wrapRef.current?.contains(t) || listRef.current?.contains(t)) return
      close()
    }
    document.addEventListener('mousedown', onDocMouseDown)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', reposition)
      document.removeEventListener('mousedown', onDocMouseDown)
    }
  }, [open, close])

  return (
    <div ref={wrapRef} className={cn('relative w-full', className)}>
      <div
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? `searchable-list-${listId}` : undefined}
        aria-label={ariaLabel}
        aria-disabled={disabled || undefined}
        tabIndex={disabled ? -1 : 0}
        data-placeholder={display ? undefined : ''}
        onClick={() => {
          if (disabled) return
          if (!open) openList()
        }}
        onKeyDown={(e) => {
          if (disabled) return
          // Typed inside the in-box input while open? The input has its
          // own handler — without this guard the bubbled event would
          // OVERWRITE the accumulated search with just this one letter
          // (the "one letter" type-to-find bug).
          if (e.target !== e.currentTarget) return
          if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            if (!open) openList()
          } else if (e.key === 'Escape' && open) {
            e.preventDefault()
            close()
          } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== ' ') {
            e.preventDefault()
            if (!open) openList()
            setSearch(e.key)
          }
        }}
        className={cn(
          // text-foreground MUST be explicit — muted/near-white text on a
          // light field background is what made selected values invisible
          'flex h-8 w-full cursor-pointer items-center justify-between gap-1 rounded-md border border-input bg-background px-2.5 text-xs font-normal text-foreground shadow-xs transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:border-ring hover:bg-background data-[placeholder]:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50',
          triggerClassName,
        )}
      >
        {open ? (
          <input
            ref={inputRef}
            type="text"
            aria-label={ariaLabel}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                move(1)
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                move(-1)
              } else if (e.key === 'Enter') {
                e.preventDefault()
                commit()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                close()
              } else if (e.key === 'Tab') {
                close()
              }
            }}
            placeholder={display || placeholder}
            className="h-full w-full min-w-0 flex-1 border-0 bg-transparent p-0 text-xs text-foreground caret-primary outline-none placeholder:text-muted-foreground"
          />
        ) : (
          <span className="min-w-0 flex-1 truncate">{display || placeholder}</span>
        )}
        <span className="flex shrink-0 items-center gap-0.5">
          {allowClear && !!value && !open && (
            <span
              role="button"
              tabIndex={-1}
              aria-label="Clear selection"
              onClick={(e) => {
                e.stopPropagation()
                onValueChange('')
              }}
              className="inline-flex size-4 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="size-3" />
            </span>
          )}
          <ChevronsUpDown className="size-3.5 opacity-50" />
        </span>
      </div>

      {open &&
        createPortal(
          <div
            ref={listRef}
            id={`searchable-list-${listId}`}
            role="listbox"
            aria-label={ariaLabel}
            style={{ visibility: 'hidden' }}
            className={cn(
              'z-[60] max-h-60 origin-top animate-in fade-in-0 zoom-in-95 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border',
            )}
          >
            {filtered.length === 0 && !showFreeText ? (
              <div className="px-2 py-4 text-center text-xs text-muted-foreground">{emptyText}</div>
            ) : (
              <>
                {filtered.map((o) => {
                  const isSel = o.value === value
                  const isHi = o.value === effectiveHighlighted
                  return (
                    <div
                      key={o.value}
                      role="option"
                      aria-selected={isSel}
                      data-highlighted={isHi ? '' : undefined}
                      ref={isHi ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                      onMouseEnter={() => setHighlighted(o.value)}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(o.value)}
                      className="flex w-full cursor-pointer items-center gap-1.5 rounded-sm px-2 py-1.5 text-xs outline-none select-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                    >
                      <Check
                        className={cn('size-3.5 shrink-0', isSel ? 'opacity-100' : 'opacity-0')}
                      />
                      <span className="min-w-0 flex-1 truncate">{o.label}</span>
                      {o.hint && (
                        <span className="shrink-0 text-[10px] text-muted-foreground">{o.hint}</span>
                      )}
                    </div>
                  )
                })}
                {showFreeText && (
                  <div
                    role="option"
                    aria-selected={false}
                    onMouseEnter={() => setHighlighted(null)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(search.trim())}
                    className="flex w-full cursor-pointer items-center gap-1.5 rounded-sm px-2 py-1.5 text-xs outline-none select-none hover:bg-accent hover:text-accent-foreground"
                  >
                    <span className="text-muted-foreground">Use</span>
                    <span className="font-medium">&ldquo;{search.trim()}&rdquo;</span>
                  </div>
                )}
              </>
            )}
            {footerLabel && onFooterSelect && (
              <div className="border-t border-border p-1">
                <button
                  type="button"
                  className="flex w-full items-center gap-1.5 rounded-sm px-2 py-1.5 text-xs font-medium text-cyan-700 transition-colors hover:bg-accent dark:text-cyan-400"
                  onClick={() => {
                    close()
                    onFooterSelect()
                  }}
                >
                  {footerLabel}
                </button>
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  )
}
