"use client"

/*
 * Searchable Select — a drop-in replacement for the Radix-based shadcn
 * Select that keeps the exact same public API (Select, SelectTrigger,
 * SelectValue, SelectContent, SelectItem, SelectGroup, SelectLabel,
 * SelectSeparator, SelectScrollUpButton, SelectScrollDownButton) but
 * behaves as a combobox everywhere in the project:
 *
 *   • clicking the field box opens the dropdown list immediately
 *   • the SAME box becomes a type-to-find input — the typed text shows
 *     in the field box itself (NOT in a separate search field below)
 *     and the list filters as you type
 *   • ArrowUp/ArrowDown move the highlight, Enter picks, Escape closes,
 *     clicking an option picks it
 *   • the closed box always shows the selected label with explicit
 *     text-foreground color (fixes the invisible-selected-text bug)
 *
 * Implementation notes: no ref objects cross component boundaries (that
 * trips the react-hooks/refs compiler rule) — every component owns its
 * DOM node locally and the popup locates its anchor box through a
 * data-select-trigger-for attribute. The popup is positioned
 * imperatively, floating-ui style.
 */

import * as React from "react"
import { createPortal } from "react-dom"
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react"

import { cn } from "@/lib/utils"

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

type ItemDef = { value: string; label: string; disabled: boolean }

/** normalise text for case-insensitive / whitespace-insensitive search */
function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim()
}

/** an item matches when every whitespace-separated query token appears in its label */
function matchesQuery(label: string, query: string): boolean {
  const q = norm(query)
  if (!q) return true
  const l = norm(label)
  return q.split(" ").every((t) => t.length > 0 && l.includes(t))
}

/** extract the visible text out of an arbitrary React children tree */
function nodeText(node: React.ReactNode): string {
  if (node == null || typeof node === "boolean") return ""
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(nodeText).filter(Boolean).join(" ")
  if (React.isValidElement(node)) {
    // @ts-expect-error -- props.children on unknown element
    const kids = node.props?.children
    return nodeText(kids)
  }
  return ""
}

/** walk the children tree and collect every SelectItem definition */
function collectItems(node: React.ReactNode, acc: ItemDef[] = []): ItemDef[] {
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement(child)) return
    if (child.type === SelectItem) {
      const p = child.props as {
        value?: string | number | null
        children?: React.ReactNode
        disabled?: boolean
      }
      const v = p.value === "" || p.value == null ? "__placeholder__" : String(p.value)
      const text = nodeText(p.children).replace(/\s+/g, " ").trim()
      acc.push({ value: v, label: text, disabled: !!p.disabled })
    } else {
      // @ts-expect-error -- props.children on unknown element
      collectItems(child.props?.children, acc)
    }
  })
  return acc
}

/* ------------------------------------------------------------------ */
/* context — plain data + state setters only (no refs!)                */
/* ------------------------------------------------------------------ */

interface SelectContextValue {
  open: boolean
  setOpen: (open: boolean, focusTrigger?: boolean) => void
  /** true when the last close was keyboard-initiated (Enter/Esc) — the box re-focuses itself */
  returnFocus: boolean
  value: string
  hasValue: boolean
  select: (value: string) => void
  query: string
  setQuery: (q: string) => void
  items: ItemDef[]
  matching: ItemDef[]
  highlighted: string | null
  setHighlighted: (v: string | null) => void
  moveHighlight: (dir: 1 | -1) => void
  commitHighlight: () => void
  disabled: boolean
  contentId: string
}

const SelectContext = React.createContext<SelectContextValue | null>(null)

function useSelectContext(name: string): SelectContextValue {
  const ctx = React.useContext(SelectContext)
  if (!ctx) throw new Error(`<${name}> must be used inside <Select>`)
  return ctx
}

/* ------------------------------------------------------------------ */
/* Select (root)                                                       */
/* ------------------------------------------------------------------ */

interface SelectProps {
  value?: string | null
  defaultValue?: string
  onValueChange?: (value: string) => void
  open?: boolean
  onOpenChange?: (open: boolean) => void
  disabled?: boolean
  children: React.ReactNode
}

function Select({
  value: controlledValue,
  defaultValue,
  onValueChange,
  open: controlledOpen,
  onOpenChange,
  disabled = false,
  children,
}: SelectProps) {
  const [internalValue, setInternalValue] = React.useState<string>(defaultValue ?? "")
  const value =
    controlledValue !== undefined && controlledValue !== null ? controlledValue : internalValue
  const [openState, setOpenState] = React.useState(false)
  const open = controlledOpen ?? openState
  const [returnFocus, setReturnFocus] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [highlighted, setHighlighted] = React.useState<string | null>(null)

  const reactId = React.useId()
  const contentId = `select-listbox-${reactId.replace(/:/g, "")}`

  const items = React.useMemo(() => collectItems(children), [children])
  const matching = React.useMemo(
    () => items.filter((i) => matchesQuery(i.label, query)),
    [items, query]
  )

  // derived: the highlight actually valid for the current filter
  const effectiveHighlighted =
    highlighted && matching.some((m) => m.value === highlighted && !m.disabled)
      ? highlighted
      : (matching.find((m) => !m.disabled)?.value ?? null)

  const setOpen = React.useCallback(
    (o: boolean, focusTrigger = false) => {
      if (o === open) {
        if (o) return
      }
      setOpenState(o)
      onOpenChange?.(o)
      setReturnFocus(!o && focusTrigger)
      if (o) {
        // fresh open: clear the filter, highlight the current value (or first)
        setQuery("")
        const firstSelectable = items.find((i) => !i.disabled)
        const current = items.find((i) => i.value === value && !i.disabled)
        setHighlighted(current ? current.value : (firstSelectable?.value ?? null))
      } else {
        setQuery("")
      }
    },
     
    [open, items, value, onOpenChange]
  )

  const select = React.useCallback(
    (v: string) => {
      setInternalValue(v)
      onValueChange?.(v)
      setOpen(false, true)
    },
     
    [onValueChange, setOpen]
  )

  const moveHighlight = React.useCallback(
    (dir: 1 | -1) => {
      const selectable = matching.filter((m) => !m.disabled)
      if (selectable.length === 0) return
      const idx = selectable.findIndex((m) => m.value === effectiveHighlighted)
      let next: string
      if (idx === -1) {
        next = dir === 1 ? selectable[0].value : selectable[selectable.length - 1].value
      } else {
        next = selectable[(idx + dir + selectable.length) % selectable.length].value
      }
      setHighlighted(next)
    },
     
    [matching, effectiveHighlighted]
  )

  const commitHighlight = React.useCallback(() => {
    if (effectiveHighlighted) select(effectiveHighlighted)
     
  }, [effectiveHighlighted, select])

  const ctx = React.useMemo<SelectContextValue>(
    () => ({
      open,
      setOpen,
      returnFocus,
      value,
      hasValue: value !== "",
      select,
      query,
      setQuery,
      items,
      matching,
      highlighted: effectiveHighlighted,
      setHighlighted,
      moveHighlight,
      commitHighlight,
      disabled,
      contentId,
    }),
    [
      open,
      setOpen,
      returnFocus,
      value,
      select,
      query,
      items,
      matching,
      effectiveHighlighted,
      moveHighlight,
      commitHighlight,
      disabled,
      contentId,
    ]
  )

  return <SelectContext.Provider value={ctx}>{children}</SelectContext.Provider>
}

/* ------------------------------------------------------------------ */
/* SelectTrigger                                                       */
/* ------------------------------------------------------------------ */

interface SelectTriggerProps extends Omit<React.ComponentProps<"div">, "size"> {
  size?: "sm" | "default"
}

function SelectTrigger({
  className,
  size = "default",
  children,
  onClick,
  onKeyDown,
  ...props
}: SelectTriggerProps) {
  const ctx = useSelectContext("SelectTrigger")
  const triggerRef = React.useRef<HTMLDivElement | null>(null)

  // re-focus the box after a keyboard-initiated close (Enter / Escape)
  React.useEffect(() => {
    if (!ctx.open && ctx.returnFocus) {
      triggerRef.current?.focus()
    }
     
  }, [ctx.open, ctx.returnFocus])

  return (
    <div
      ref={triggerRef}
      data-slot="select-trigger"
      data-select-trigger-for={ctx.contentId}
      data-size={size}
      data-disabled={ctx.disabled ? "" : undefined}
      data-placeholder={ctx.hasValue ? undefined : ""}
      role="combobox"
      aria-expanded={ctx.open}
      aria-haspopup="listbox"
      aria-controls={ctx.open ? ctx.contentId : undefined}
      aria-disabled={ctx.disabled || undefined}
      tabIndex={ctx.disabled ? -1 : 0}
      onClick={(e) => {
        onClick?.(e)
        if (e.defaultPrevented) return
        if (ctx.disabled) return
        if (!ctx.open) ctx.setOpen(true)
      }}
      onKeyDown={(e) => {
        onKeyDown?.(e)
        if (e.defaultPrevented || ctx.disabled) return
        if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          if (!ctx.open) ctx.setOpen(true)
        } else if (e.key === "Escape" && ctx.open) {
          e.preventDefault()
          ctx.setOpen(false, true)
        } else if (
          e.key.length === 1 &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          e.key !== " "
        ) {
          // typing a printable char on the closed box: open it and seed
          // the filter with the typed char — the character is inserted by
          // us (default prevented) so it never lands twice
          e.preventDefault()
          if (!ctx.open) ctx.setOpen(true)
          ctx.setQuery(e.key)
        }
      }}
      className={cn(
        "border-input data-[placeholder]:text-muted-foreground [&_svg:not([class*='text-'])]:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:bg-input/30 dark:hover:bg-input/50 data-[disabled]:pointer-events-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] data-[size=default]:h-9 data-[size=sm]:h-8 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-2 *:data-[slot=select-value]:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      {children}
      <span
        aria-hidden="true"
        onClick={(e) => {
          // clicking the chevron toggles the dropdown
          e.stopPropagation()
          e.preventDefault()
          if (!ctx.disabled) ctx.setOpen(!ctx.open)
        }}
        className="flex shrink-0 items-center"
      >
        {ctx.open ? (
          <ChevronUpIcon className="size-4 opacity-50" />
        ) : (
          <ChevronDownIcon className="size-4 opacity-50" />
        )}
      </span>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* SelectValue                                                         */
/* ------------------------------------------------------------------ */

interface SelectValueProps {
  placeholder?: string
  className?: string
  children?: React.ReactNode
}

function SelectValue({ placeholder, className, children }: SelectValueProps) {
  const ctx = useSelectContext("SelectValue")
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const selected = ctx.items.find((i) => i.value === ctx.value)
  const display = selected?.label || (ctx.hasValue ? ctx.value : "")

  // focus the in-box search input as soon as the box opens
  React.useEffect(() => {
    if (ctx.open) {
      const el = inputRef.current
      if (el && document.activeElement !== el) el.focus()
    }
     
  }, [ctx.open])

  if (ctx.open) {
    return (
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls={ctx.contentId}
        aria-autocomplete="list"
        aria-haspopup="listbox"
        autoComplete="off"
        spellCheck={false}
        value={ctx.query}
        onChange={(e) => ctx.setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault()
            ctx.moveHighlight(1)
          } else if (e.key === "ArrowUp") {
            e.preventDefault()
            ctx.moveHighlight(-1)
          } else if (e.key === "Home") {
            e.preventDefault()
            const first = ctx.matching.find((m) => !m.disabled)
            if (first) ctx.setHighlighted(first.value)
          } else if (e.key === "End") {
            e.preventDefault()
            const list = ctx.matching.filter((m) => !m.disabled)
            if (list.length > 0) ctx.setHighlighted(list[list.length - 1].value)
          } else if (e.key === "Enter") {
            e.preventDefault()
            ctx.commitHighlight()
          } else if (e.key === "Escape") {
            e.preventDefault()
            ctx.setOpen(false, true)
          } else if (e.key === "Tab") {
            ctx.setOpen(false)
          }
        }}
        placeholder={display || placeholder || "Type to search…"}
        className={cn(
          "h-auto w-full min-w-0 flex-1 cursor-text border-0 bg-transparent p-0 text-sm text-foreground caret-primary outline-none placeholder:text-muted-foreground focus-visible:ring-0 focus-visible:outline-none",
          className
        )}
      />
    )
  }

  return (
    <span
      data-slot="select-value"
      className={cn("line-clamp-1 flex items-center gap-2 truncate text-foreground", className)}
    >
      {display || placeholder}
      {children}
    </span>
  )
}

/* ------------------------------------------------------------------ */
/* SelectContent                                                       */
/* ------------------------------------------------------------------ */

interface SelectContentProps {
  className?: string
  children?: React.ReactNode
  /** accepted for API compatibility — positioning is automatic */
  position?: string
  sideOffset?: number
}

function SelectContent({ className, children, ..._ignored }: SelectContentProps) {
  const ctx = useSelectContext("SelectContent")
  const contentRef = React.useRef<HTMLDivElement | null>(null)

  // while open: position the popup under its anchor box (flipping above
  // when there is no room), keep it positioned on scroll / resize, and
  // close on outside pointer-down
  React.useEffect(() => {
    if (!ctx.open) return

    const content = contentRef.current
    if (!content) return
    // find this popup's anchor box — every trigger carries a
    // data-select-trigger-for attribute with its listbox id
    const trigger = document.querySelector<HTMLElement>(
      `[data-select-trigger-for="${ctx.contentId}"]`
    )

    let raf = 0
    const position = () => {
      if (!trigger) return
      const rect = trigger.getBoundingClientRect()
      const contentH = content.offsetHeight
      const spaceBelow = window.innerHeight - rect.bottom - 8
      let top = rect.bottom + 4
      if (spaceBelow < contentH && rect.top - 8 > contentH) {
        top = rect.top - contentH - 4
      }
      content.style.position = "fixed"
      content.style.top = `${Math.max(4, top)}px`
      content.style.left = `${Math.max(4, Math.min(rect.left, window.innerWidth - rect.width - 4))}px`
      content.style.minWidth = `${rect.width}px`
      content.style.maxWidth = "calc(100vw - 16px)"
      content.style.visibility = "visible"
    }
    const reposition = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(position)
    }
    position()
    window.addEventListener("scroll", reposition, true)
    window.addEventListener("resize", reposition)

    const onDocMouseDown = (e: MouseEvent) => {
      const t = e.target as Node | null
      if (!t) return
      if (content.contains(t) || trigger?.contains(t)) return
      ctx.setOpen(false)
    }
    document.addEventListener("mousedown", onDocMouseDown)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener("scroll", reposition, true)
      window.removeEventListener("resize", reposition)
      document.removeEventListener("mousedown", onDocMouseDown)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.open])

  if (!ctx.open) return null

  return createPortal(
    <div
      ref={contentRef}
      id={ctx.contentId}
      role="listbox"
      aria-multiselectable={false}
      data-state="open"
      data-slot="select-content"
      style={{ visibility: "hidden" }}
      className={cn(
        "bg-popover text-popover-foreground animate-in fade-in-0 zoom-in-95 relative z-[60] max-h-72 min-w-32 origin-top overflow-y-auto rounded-md border p-1 shadow-md [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border [&::-webkit-scrollbar-track]:bg-transparent",
        className
      )}
    >
      {children}
      {ctx.matching.length === 0 && (
        <div className="px-2 py-6 text-center text-xs text-muted-foreground">
          No results found.
        </div>
      )}
    </div>,
    document.body
  )
}

/* ------------------------------------------------------------------ */
/* SelectItem                                                          */
/* ------------------------------------------------------------------ */

interface SelectItemProps {
  value?: string | number | null
  disabled?: boolean
  className?: string
  children?: React.ReactNode
}

function SelectItem({ value, disabled = false, className, children }: SelectItemProps) {
  const ctx = useSelectContext("SelectItem")
  // Radix throws on empty-string values — keep the historical guard
  const safeValue = value === "" || value == null ? "__placeholder__" : String(value)
  const def = ctx.items.find((i) => i.value === safeValue)
  if (def && !matchesQuery(def.label, ctx.query)) return null

  const isSelected = safeValue === ctx.value
  const isHighlighted = safeValue === ctx.highlighted

  return (
    <div
      id={`${ctx.contentId}-opt-${safeValue.replace(/[^a-zA-Z0-9_-]/g, "_")}`}
      role="option"
      aria-selected={isSelected}
      aria-disabled={disabled || undefined}
      data-slot="select-item"
      data-state={isSelected ? "checked" : undefined}
      data-disabled={disabled ? "" : undefined}
      data-highlighted={isHighlighted ? "" : undefined}
      ref={
        isHighlighted
          ? (el: HTMLDivElement | null) => {
              el?.scrollIntoView({ block: "nearest" })
            }
          : undefined
      }
      onMouseEnter={() => {
        if (!disabled) ctx.setHighlighted(safeValue)
      }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        if (!disabled) ctx.select(safeValue)
      }}
      className={cn(
        "focus:bg-accent focus:text-accent-foreground [&_svg:not([class*='text-'])]:text-muted-foreground relative flex w-full cursor-pointer items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm outline-hidden select-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
    >
      <span className="absolute right-2 flex size-3.5 items-center justify-center">
        {isSelected && <CheckIcon className="size-4" />}
      </span>
      {children}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* SelectGroup / SelectLabel / SelectSeparator                         */
/* ------------------------------------------------------------------ */

function SelectGroup({ className, children, ...props }: React.ComponentProps<"div">) {
  const ctx = useSelectContext("SelectGroup")
  const defs = React.useMemo(() => collectItems(children), [children])
  const anyVisible = defs.some((d) => matchesQuery(d.label, ctx.query))
  if (!anyVisible) return null
  return (
    <div role="group" className={className} {...props}>
      {children}
    </div>
  )
}

function SelectLabel({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="select-label"
      className={cn("text-muted-foreground px-2 py-1.5 text-xs", className)}
      {...props}
    />
  )
}

function SelectSeparator({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="select-separator"
      className={cn("bg-border pointer-events-none -mx-1 my-1 h-px", className)}
      {...props}
    />
  )
}

/* kept for import compatibility — the list scrolls natively */
function SelectScrollUpButton(_props: React.ComponentProps<"div">) {
  return null
}

function SelectScrollDownButton(_props: React.ComponentProps<"div">) {
  return null
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
}
