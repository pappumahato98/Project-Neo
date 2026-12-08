"use client"

import * as React from "react"
import * as AlertDialogPrimitive from "@radix-ui/react-alert-dialog"

import { cn } from "@/lib/utils"
import { buttonVariants } from "@/components/ui/button"
import { isActionRow } from "@/components/ui/dialog"

function AlertDialog({
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Root>) {
  return <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props} />
}

function AlertDialogTrigger({
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Trigger>) {
  return (
    <AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />
  )
}

function AlertDialogPortal({
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Portal>) {
  return (
    <AlertDialogPrimitive.Portal data-slot="alert-dialog-portal" {...props} />
  )
}

function AlertDialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Overlay>) {
  return (
    <AlertDialogPrimitive.Overlay
      data-slot="alert-dialog-overlay"
      className={cn(
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50",
        className
      )}
      {...props}
    />
  )
}

/* ─── Alert dialog footer frame (same idea as dialog.tsx) ───
   AlertDialogContent used to be one tall scroller with a sticky
   action bar — long confirmations (delete room, cancel IRD invoice,
   bulk actions) let the bar float over the text on phones/tablets.
   The frame is structural: header never shrinks, the body is the only
   scroll region, and the footer is a STATIC flex item pinned at the
   bottom — never on top of content. Short alerts collapse to natural
   height (pixel-identical to the old layout). Two footer shapes are
   framed: the AlertDialogFooter component, and a custom action row
   (plain Cancel/Save div — same detection as dialog.tsx). Alert
   contents mark framed alerts with data-framed; globals.css adds the
   bar look. */

function isElementType(child: React.ReactNode, type: unknown): boolean {
  return React.isValidElement(child) && child.type === type
}

// Fragments render their children straight into the DOM — unwrap them
// so this partition stays in sync with what the browser sees.
function flattenChildren(children: React.ReactNode): React.ReactNode[] {
  return React.Children.toArray(children).flatMap((child) =>
    isElementType(child, React.Fragment)
      ? flattenChildren((child.props as { children?: React.ReactNode }).children)
      : [child]
  )
}

function AlertDialogContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Content>) {
  const items = flattenChildren(children)
  const footers = items.filter((child) =>
    isElementType(child, AlertDialogFooter)
  )
  let isFramed = footers.length > 0
  let customFooter: React.ReactNode = null
  let lastIdx = -1
  if (footers.length === 0) {
    // Custom action row — the LAST element child is a Cancel/Save-style
    // button row (plain div, not AlertDialogFooter). Hoist it into the
    // frame and pin it; a depth-1 move can't cross a form boundary.
    for (let i = items.length - 1; i >= 0; i--) {
      if (React.isValidElement(items[i])) {
        lastIdx = i
        break
      }
    }
    const last = lastIdx >= 0 ? items[lastIdx] : null
    if (
      last &&
      !isElementType(last, AlertDialogHeader) &&
      isActionRow(last)
    ) {
      customFooter = React.cloneElement(last, {
        "data-slot": "alert-dialog-footer",
      } as Record<string, unknown>)
      isFramed = true
    }
  }
  return (
    <AlertDialogPortal>
      <AlertDialogOverlay />
      <AlertDialogPrimitive.Content
        data-slot="alert-dialog-content"
        data-framed={isFramed ? "" : undefined}
        className={cn(
          // max-h keeps long confirmations reachable on small viewports.
          // When the frame above is active (data-framed) globals.css
          // hides the overflow and the alert-dialog-body region scrolls.
          "bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-[50%] left-[50%] z-50 flex max-h-[calc(100dvh-1.5rem)] w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] flex-col gap-4 overflow-y-auto rounded-lg border p-6 shadow-lg duration-200 sm:max-w-lg",
          className
        )}
        {...props}
      >
        {isFramed ? (
          <>
            {items.filter((child) => isElementType(child, AlertDialogHeader))}
            <div
              data-slot="alert-dialog-body"
              className="flex min-h-0 flex-auto flex-col gap-4 overflow-y-auto overscroll-contain"
            >
              {items.filter(
                (child, i) =>
                  i !== lastIdx &&
                  !isElementType(child, AlertDialogFooter) &&
                  !isElementType(child, AlertDialogHeader)
              )}
            </div>
            {footers.length > 0 ? footers : customFooter}
          </>
        ) : (
          children
        )}
      </AlertDialogPrimitive.Content>
    </AlertDialogPortal>
  )
}

function AlertDialogHeader({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
      {...props}
    />
  )
}

function AlertDialogFooter({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn(
        // Same no-swap rule as DialogFooter (user request): one
        // right-aligned row at every breakpoint, DOM order == visual
        // order; wrap only when the buttons cannot fit.
        "flex flex-wrap items-center justify-end gap-2",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Title>) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn("text-lg font-semibold", className)}
      {...props}
    />
  )
}

function AlertDialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  )
}

function AlertDialogAction({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Action>) {
  return (
    <AlertDialogPrimitive.Action
      className={cn(buttonVariants(), className)}
      {...props}
    />
  )
}

function AlertDialogCancel({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Cancel>) {
  return (
    <AlertDialogPrimitive.Cancel
      className={cn(buttonVariants({ variant: "outline" }), className)}
      {...props}
    />
  )
}

export {
  AlertDialog,
  AlertDialogPortal,
  AlertDialogOverlay,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
}
