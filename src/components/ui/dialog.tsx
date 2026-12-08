"use client"

import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { XIcon } from "lucide-react"

import { cn } from "@/lib/utils"

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50",
        className
      )}
      {...props}
    />
  )
}

/* ─── Dialog footer frame ───
   A dialog with a DialogFooter used to be ONE tall scroller with the
   action bar pinned over the form (position: sticky) — while the
   dialog scrolled on a phone or tablet, the opaque bar floated over
   the bottom fields. Overlap is inherent to sticky footers, so the
   frame is now built STRUCTURALLY here, once, for every dialog in
   the project:
     · headers  → direct flex items that never shrink (always visible)
     · body     → the ONLY scroll region (flex-auto + min-h-0 +
                  overflow-y-auto) — fields can never slide under the bar
     · footers  → static flex items pinned at the frame bottom — always
                  visible, never on top of a field
   Content that fits collapses to natural height, so short dialogs stay
   pixel-identical to the unframed layout.
   Three footer shapes are framed:
     1. <DialogFooter> as a direct child of DialogContent
     2. <DialogFooter> directly inside the single <form>/<div> wrapper
        (the wrapper stays in the DOM so Enter still submits — its
        fields scroll, its footer pins)
     3. a CUSTOM action row — many dialogs build Cancel/Save as a plain
        div instead of the DialogFooter component; the LAST element
        child, when it is shaped like an action bar (horizontal flex,
        justify-… / border-t, buttons inside), is hoisted into the frame
        so its buttons pin at the bottom instead of scrolling below
        the fold — or being flex-squeezed ON TOP of the last fields.
   Hand-framed dialogs (p-0: POS payment sheet, banquet editor,
   calendar booking, the framed POS ticket dialogs …) manage their own
   layout and are left untouched. dialog.tsx marks framed dialogs with
   data-framed and hand-framed ones with data-hand-framed; globals.css
   adds the bar look to the former and the anti-squeeze guard to
   everything else. */

function isElementType(child: React.ReactNode, type: unknown): boolean {
  return React.isValidElement(child) && child.type === type
}

// Fragments render their children straight into the DOM — unwrap
// them so this partition stays in sync with what the browser (and
// the CSS) actually sees.
function flattenChildren(children: React.ReactNode): React.ReactNode[] {
  return React.Children.toArray(children).flatMap((child) =>
    isElementType(child, React.Fragment)
      ? flattenChildren((child.props as { children?: React.ReactNode }).children)
      : [child]
  )
}

const DIALOG_BODY_FRAME =
  "flex min-h-0 flex-auto flex-col gap-4 overflow-y-auto overscroll-contain"

// Layout utilities the wrapper carried that its inner scroll region
// must reproduce (space-y-*, gap-*, flex column) so field spacing
// survives the restructure.
function extractSpacingClasses(className: string | undefined): string {
  const matches = (className ?? "").match(
    /(?:^|\s)(?:flex(?:-col)?|space-[xy]-[^\s]+|gap(?:-[xy])?-[^\s]+)(?=\s|$)/g
  )
  return matches ? matches.join(" ") : ""
}

/* ─── Custom action-bar detection (shape 3) ───
   Is the element a button-ish thing? HTML <button>, our Button, or any
   component whose name contains “button” (LoadingButton, …). */
function isButtonish(element: React.ReactElement): boolean {
  const type = element.type as unknown
  if (type === "button") return true
  const name =
    typeof type === "function" || typeof type === "object"
      ? String(
          (type as { displayName?: string }).displayName ??
            (type as { name?: string }).name ?? ""
        )
      : ""
  return /button/i.test(name)
}

function hasButtonDescendant(node: React.ReactNode, depth: number): boolean {
  if (depth < 0 || !React.isValidElement(node)) return false
  if (isButtonish(node)) return true
  const children = (node.props as { children?: React.ReactNode }).children
  if (children == null || typeof children !== "object") return false
  return React.Children.toArray(children).some((child) =>
    hasButtonDescendant(child, depth - 1)
  )
}

// A Cancel/Save row written as a plain div: horizontal flex that
// aligns its buttons (justify-*) or is fenced off with border-t, no
// grid/column/scroll semantics, and at least one button within a few
// levels. Exported — alert-dialog.tsx frames the same shape.
export function isActionRow(
  child: React.ReactNode
): child is React.ReactElement<Record<string, unknown>> {
  if (!React.isValidElement(child) || child.type !== "div") return false
  const className = (child.props.className as string | undefined) ?? ""
  const has = (pattern: RegExp) => pattern.test(className)
  if (!has(/(?:^|\s)flex(?:\s|$)/) || has(/flex-col/)) return false
  if (has(/(?:^|\s)(?:grid|overflow)/)) return false
  if (!has(/(?:^|\s)(?:justify-(?:end|between|center)|border-t)(?:\s|$)/)) {
    return false
  }
  return hasButtonDescendant(child, 3)
}

// Frame a wrapped footer: exactly one plain <form>/<div> child holds a
// DIRECT DialogFooter. Grid/row wrappers are left alone (forcing a
// column would break their layout — they fall back to plain scrolling,
// where nothing overlaps either).
function frameWrappedFooter(items: React.ReactNode[]): React.ReactNode[] | null {
  const wrappers = items.filter(
    (child): child is React.ReactElement<Record<string, unknown>> =>
      React.isValidElement(child) && (child.type === "form" || child.type === "div")
  )
  if (wrappers.length !== 1) return null
  const wrapper = wrappers[0]
  const className = (wrapper.props.className as string | undefined) ?? ""
  if (/(?:^|\s)(?:grid|flex-row)(?:\s|$)/.test(className)) return null
  const inner = flattenChildren(wrapper.props.children as React.ReactNode)
  if (!inner.some((child) => isElementType(child, DialogFooter))) return null
  const framed = React.cloneElement(wrapper, {
    className: cn(className, "flex min-h-0 flex-auto flex-col"),
    children: [
      <div
        key="dialog-frame-body"
        data-slot="dialog-body"
        className={cn(
          "flex min-h-0 flex-auto flex-col overflow-y-auto overscroll-contain",
          extractSpacingClasses(className)
        )}
      >
        {inner.filter((child) => !isElementType(child, DialogFooter))}
      </div>,
      ...inner.filter((child) => isElementType(child, DialogFooter)),
    ],
  })
  return items.map((child) => (child === wrapper ? framed : child))
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
}) {
  // Hand-framed dialogs (p-0) manage their own layout — never
  // restructure their children.
  const handFramed = /(?:^|\s)p-0(?=\s|$)/.test(className ?? "")
  let framed: React.ReactNode = children
  let isFramed = false
  if (!handFramed) {
    const items = flattenChildren(children)
    const footers = items.filter((child) => isElementType(child, DialogFooter))
    if (footers.length > 0) {
      framed = (
        <>
          {items.filter(
            (child) =>
              isElementType(child, DialogHeader) || isElementType(child, DialogClose)
          )}
          <div data-slot="dialog-body" className={DIALOG_BODY_FRAME}>
            {items.filter(
              (child) =>
                !isElementType(child, DialogFooter) &&
                !isElementType(child, DialogHeader) &&
                !isElementType(child, DialogClose)
            )}
          </div>
          {footers}
        </>
      )
      isFramed = true
    } else {
      const wrapped = frameWrappedFooter(items)
      if (wrapped) {
        framed = wrapped
        isFramed = true
      } else {
        // Shape 3 — custom action row: when the LAST element child is a
        // Cancel/Save-style button row (a plain div, not DialogFooter),
        // hoist it out of the scroll flow and pin it in the frame.
        // Reordering only moves a depth-1 child to the end of the same
        // level, so form-submit semantics cannot change.
        let lastIdx = -1
        for (let i = items.length - 1; i >= 0; i--) {
          if (React.isValidElement(items[i])) {
            lastIdx = i
            break
          }
        }
        const last = lastIdx >= 0 ? items[lastIdx] : null
        if (
          last &&
          !isElementType(last, DialogHeader) &&
          !isElementType(last, DialogClose) &&
          isActionRow(last)
        ) {
          framed = (
            <>
              {items.filter(
                (child) =>
                  isElementType(child, DialogHeader) ||
                  isElementType(child, DialogClose)
              )}
              <div data-slot="dialog-body" className={DIALOG_BODY_FRAME}>
                {items.filter(
                  (child, i) =>
                    i !== lastIdx &&
                    !isElementType(child, DialogHeader) &&
                    !isElementType(child, DialogClose)
                )}
              </div>
              {React.cloneElement(last, {
                "data-slot": "dialog-footer",
              } as Record<string, unknown>)}
            </>
          )
          isFramed = true
        }
      }
    }
  }
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        data-framed={isFramed ? "" : undefined}
        data-hand-framed={handFramed ? "" : undefined}
        className={cn(
          // max-h keeps EVERY dialog reachable on short mobile / tablet
          // viewports; padding tightens on small screens. When the
          // React frame above is active (data-framed) globals.css hides
          // the overflow and the dialog-body region does the scrolling.
          "bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-[50%] left-[50%] z-50 flex max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1rem)] max-w-[calc(100%-1rem)] translate-x-[-50%] translate-y-[-50%] flex-col gap-4 overflow-y-auto rounded-lg border p-4 pb-4 shadow-lg duration-200 sm:max-w-lg sm:p-6",
          className
        )}
        {...props}
      >
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            // Sticky (not absolute) so the X survives internal scrolling:
            // tall dialogs scroll their content, and an absolutely
            // positioned close button scrolls away with it, leaving users
            // stranded. order-first + negative margin keeps the layout
            // identical to the old absolute overlay when not scrolled.
            className="ring-offset-background focus:ring-ring data-[state=open]:bg-accent data-[state=open]:text-muted-foreground sticky top-1 right-1 z-20 order-first ml-auto -mb-8 flex size-8 shrink-0 items-center justify-center rounded-full bg-background/90 opacity-80 shadow-sm ring-1 ring-border/50 backdrop-blur-sm transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
        {framed}
        <DialogPrimitive.Title className="sr-only" aria-hidden="true">Dialog</DialogPrimitive.Title>
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
      {...props}
    />
  )
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        // Single right-aligned row at EVERY breakpoint (user request —
        // the old flex-col-reverse stacked the buttons in REVERSED
        // order on phones, so Cancel/Confirm appeared to "swap" when the
        // viewport crossed sm:). DOM order == visual order always;
        // flex-wrap only breaks to a second line when buttons genuinely
        // cannot fit, preserving order instead of reversing it.
        "flex flex-wrap items-center justify-end gap-2",
        className
      )}
      {...props}
    />
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-lg leading-none font-semibold", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
