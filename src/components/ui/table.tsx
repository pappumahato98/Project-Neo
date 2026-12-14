"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

function Table({ className, ...props }: React.ComponentProps<"table">) {
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const leftEdgeRef = React.useRef<HTMLDivElement>(null)
  const rightEdgeRef = React.useRef<HTMLDivElement>(null)

  /* Scroll affordance: wide ERP tables overflow their card on smaller
     screens; the scroller below is fully scrollable but gives no visual
     cue (touch scrollbars are overlay-only, the pointer one is thin).
     The pinned edge shadows below light up on the sides that can still
     scroll. Driven by direct style writes through refs (never setState)
     so scrolling never re-renders the table rows. */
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

  return (
    <div data-slot="table-container" className="relative w-full">
      <div
        ref={scrollRef}
        data-slot="table-scroll"
        className="w-full overflow-x-auto"
        onScroll={updateScrollEdges}
      >
        <table
          data-slot="table"
          className={cn("w-full caption-bottom text-sm border-separate border-spacing-0", className)}
          {...props}
        />
      </div>
      <div
        ref={leftEdgeRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 z-20 w-5 opacity-0 transition-opacity duration-200 bg-gradient-to-r from-card to-transparent shadow-[inset_16px_0_16px_-16px_rgba(0,0,0,0.30)] dark:shadow-[inset_16px_0_16px_-16px_rgba(0,0,0,0.60)]"
      />
      <div
        ref={rightEdgeRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-0 z-20 w-5 opacity-0 transition-opacity duration-200 bg-gradient-to-l from-card to-transparent shadow-[inset_-16px_0_16px_-16px_rgba(0,0,0,0.30)] dark:shadow-[inset_-16px_0_16px_-16px_rgba(0,0,0,0.60)]"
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
        /* LuxeStay: the header rides the primary token (royal blue) instead
           of the legacy #149DDD hex — white-on-#149DDD measured only ~2.5:1,
           while primary-foreground clears 5:1 in BOTH modes */
        "bg-primary text-primary-foreground h-11 px-4 text-left align-middle font-semibold tracking-wide text-xs uppercase whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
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
