'use client'

import React from 'react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { AnimatedCheck, StateContainer } from './state-visual'

/**
 * ⑩ Success State — explicit, celebratory-but-tasteful confirmation.
 *
 *  - `<SuccessState />`   full block (post-action panels, wizard finishes,
 *                         empty-then-populated flows)
 *  - `<SuccessDialog />`  modal for high-stakes completions (payment
 *                         settled, check-in complete, report exported)
 *
 * Pattern guidance: use the dialog when the action ends a flow the user
 * consciously initiated; use toasts for quick background saves.
 *
 * **Accessibility:** role="status" + aria-live="polite"; the animated
 * check is aria-hidden (the title carries the meaning).
 *
 * @example
 * <SuccessState
 *   title="Payment settled"
 *   description="Receipt #POS-042 printed. NPR 1,540.00 collected in cash."
 *   action={<Button onClick={onNewTicket}>New ticket</Button>}
 *   secondaryAction={<Button variant="ghost" onClick={onPrint}>Print again</Button>} />
 */
export function SuccessState({
  title,
  description,
  action,
  secondaryAction,
  size = 'lg',
  check = true,
  className,
}: {
  title: string
  description?: React.ReactNode
  /** primary next-step button */
  action?: React.ReactNode
  /** secondary ("Print again", "View receipt") */
  secondaryAction?: React.ReactNode
  size?: 'md' | 'lg'
  /** set false for md-size rows that shouldn't celebrate */
  check?: boolean
  className?: string
}) {
  return (
    <StateContainer
      size={size}
      title={title}
      description={description}
      tone="success"
      className={className}
    >
      {check && <AnimatedCheck className="my-2" />}
      {(action || secondaryAction) && (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
          {action}
          {secondaryAction}
        </div>
      )}
    </StateContainer>
  )
}

/**
 * Success modal with optional key-value detail rows (receipt number,
 * amount, guest…). Auto-focuses the primary button for keyboard users.
 */
export function SuccessDialog({
  open,
  onOpenChange,
  title,
  description,
  details,
  primaryLabel = 'Done',
  onPrimary,
  secondaryLabel,
  onSecondary,
  children,
  className,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: React.ReactNode
  /** label → value rows rendered as a compact definition list */
  details?: { label: string; value: React.ReactNode }[]
  primaryLabel?: string
  onPrimary?: () => void
  secondaryLabel?: string
  onSecondary?: () => void
  /** extra custom body (receipt preview, links…) */
  children?: React.ReactNode
  className?: string
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn('sm:max-w-sm', className)} role="status" aria-live="polite">
        <DialogHeader className="items-center text-center">
          <AnimatedCheck className="mx-auto my-2" />
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription className="text-center">{description}</DialogDescription>}
        </DialogHeader>

        {details && details.length > 0 && (
          <dl className="space-y-1.5 rounded-lg border bg-muted/40 p-3 text-sm">
            {details.map((d) => (
              <div key={d.label} className="flex items-baseline justify-between gap-3">
                <dt className="shrink-0 text-muted-foreground">{d.label}</dt>
                <dd className="text-right font-medium text-foreground">{d.value}</dd>
              </div>
            ))}
          </dl>
        )}

        {children}

        <DialogFooter className="flex-col gap-2 sm:flex-col">
          <Button
            className="w-full"
            onClick={() => {
              onPrimary?.()
              onOpenChange(false)
            }}
          >
            {primaryLabel}
          </Button>
          {secondaryLabel && (
            <Button variant="outline" className="w-full" onClick={onSecondary}>
              {secondaryLabel}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
