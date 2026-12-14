"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

/* Scroll affordance — the "why can't I scroll" fix (Sessions 64 + 67).
   Two problems, one primitive:
   1. MOBILE: touch overlay scrollbars NEVER render — the edge fades are
      the ONLY cue that a table continues past the viewport. The original
      20px fade was pixel-verified too subtle (users read wide tables as
      "cut off, not scrollable"). Now: 32px wide, solid card surface for
      the first 40% so edge text visibly DISSOLVES into the card, plus a
      deeper inset shadow — unmistakable on any surface.
   2. NESTED SCROLLERS: views used to wrap <Table> in their own
      overflow-auto/max-h div (or Radix ScrollArea) for sticky-header
      vertical scrolling — putting the Table's x-scroller INSIDE another
      scroller. Same-axis nested scrollers are the classic touch-gesture
      breaker on real phones (the swipe gets captured by the outer
      scroller, which cannot scroll horizontally, so NOTHING moves).
      Now: views pass max-h via `scrollClassName` and the Table's own
      scroller owns BOTH axes — one scroller, unambiguous gestures.
   Edge state driven by direct style writes through refs (never
   setState) so scrolling never re-renders the table rows. */

function Table({
  className,
  scrollClassName,
  ...props
}: React.ComponentProps<"table"> & { scrollClassName?: string }) {
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const leftEdgeRef = React.useRef<HTMLDivElement>(null)
  const rightEdgeRef = React.useRef<HTMLDivElement>(null)

  const updateScrollEdges = React.useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const canLeft = el.scrollLeft > 1
    const canRight = el.scrollLeft < el.scrollWidth - el.clientWidth - 1
    if (leftEdgeRef.current) leftEdgeRef.current.style.opacity = canLeft ? "1" : "0"
    if (rightEdgeRef.current) rightEdgeRef.current.style.opacity = canRight ? "1" : "0"
  }, [])

  React.useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    updateScrollEdges()
    const ro = new ResizeObserver(updateScrollEdges)
    ro.observe(el)
    if (el.firstElementChild instanceof HTMLElement) ro.observe(el.firstElementChild)
    return () => ro.disconnect()
  }, [updateScrollEdges])

  /* Dead-end wheel→horizontal pan (Session 68). With `contain` removed
     from the generic overflow utilities, a vertical wheel over a table
     chains naturally to the page. This handler adds the last mile: when
     the entire chain (pane + every ancestor) is at its vertical boundary
     but the table still has columns out of view, translate the wheel
     into a horizontal pan so mouse-only users can reach the right edge
     without knowing Shift+Wheel (mirrors the precedent in tabs.tsx
     handleTabsWheel, but boundary-aware). Native non-passive listener —
     React's synthetic onWheel is passive and cannot preventDefault. */
  React.useEffect(() => {
    const el = scrollRef.current
    if (!el) return

    // Can `node` still scroll vertically in the wheel direction (dy)?
    // documentElement's computed overflow-y is treated as auto.
    const canScrollVertically = (node: HTMLElement, dy: number): boolean => {
      if (node !== document.documentElement) {
        const oy = window.getComputedStyle(node).overflowY
        if (oy !== "auto" && oy !== "scroll" && oy !== "overlay") return false
      }
      if (node.scrollHeight <= node.clientHeight + 1) return false
      if (dy > 0) return node.scrollTop + node.clientHeight < node.scrollHeight - 1
      return node.scrollTop > 0
    }

    const onWheel = (e: WheelEvent) => {
      // Never hijack pinch-zoom (ctrl), shift+wheel (native horizontal),
      // or trackpad horizontal gestures.
      if (e.defaultPrevented || e.ctrlKey || e.shiftKey || e.deltaX !== 0) return
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
      if (dy === 0) return
      // Pane itself can still scroll vertically → stay native.
      if (canScrollVertically(el, dy)) return
      // Any ancestor can still scroll vertically → native chaining
      // moves it (the page).
      let p: HTMLElement | null = el.parentElement
      while (p) {
        if (canScrollVertically(p, dy)) return
        p = p.parentElement
      }
      // Dead end: nobody can scroll vertically. If the pane still has
      // horizontal room in the translation direction, pan it.
      const canPan =
        dy > 0
          ? el.scrollLeft + el.clientWidth < el.scrollWidth - 1
          : el.scrollLeft > 0
      if (canPan) {
        el.scrollLeft += dy
        e.preventDefault()
      }
    }

    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [])

  return (
    <div data-slot="table-container" className="relative w-full">
      {/* ONE scroller owns both axes. Views that need a height-capped
          sticky-header table pass e.g. scrollClassName="max-h-[60vh]
          overflow-y-auto" — never an outer overflow wrapper. */}
      <div
        ref={scrollRef}
        data-slot="table-scroll"
        className={cn("w-full overflow-x-auto", scrollClassName)}
        onScroll={updateScrollEdges}
      >
        <table
          data-slot="table"
          className={cn("w-full caption-bottom text-sm border-separate border-spacing-0", className)}
          {...props}
        />
      </div>
      {/* Edge fades: solid card surface → dissolve. On touch devices
          (overlay scrollbars) this is the only scroll affordance. */}
      <div
        ref={leftEdgeRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 z-20 w-8 opacity-0 transition-opacity duration-200 bg-gradient-to-r from-card from-40% via-card/70 via-75% to-transparent shadow-[inset_20px_0_24px_-14px_rgba(0,0,0,0.35)] dark:shadow-[inset_20px_0_24px_-14px_rgba(0,0,0,0.65)]"
      />
      <div
        ref={rightEdgeRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-0 z-20 w-8 opacity-0 transition-opacity duration-200 bg-gradient-to-l from-card from-40% via-card/70 via-75% to-transparent shadow-[inset_-20px_0_24px_-14px_rgba(0,0,0,0.35)] dark:shadow-[inset_-20px_0_24px_-14px_rgba(0,0,0,0.65)]"
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "bg-muted/50 border-t font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        // horizontal row hairlines only (6-8%); never vertical column lines
        "hover:bg-muted/40 data-[state=selected]:bg-muted border-b border-border/80 transition-colors group-[.table-zebra]:even:bg-muted/20",
        className
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        /* shadow-sm removed (rule 6): per-cell shadows bleed sideways across
           the border-separate cell boundaries, drawing faint VERTICAL seams
           between header cells — the header stays one continuous surface */
        "bg-[#149DDD] text-white h-11 px-4 text-left align-middle font-semibold tracking-wide text-xs uppercase whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "px-4 py-3 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("text-muted-foreground mt-4 text-sm", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
