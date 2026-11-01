'use client'

import React from 'react'
import { cn } from '@/lib/utils'
import type { LucideIcon } from 'lucide-react'
import { StateContainer, type StateSize } from './state-visual'

/**
 * ① EmptyState — rendered when a list, table, or section has NO data at all
 * (as opposed to NoResultsState, which is for filtered/searched lists that
 * matched nothing).
 *
 * **Accessibility:** role="status" + aria-live="polite".
 * **Responsive:** max-width text block, wraps actions.
 *
 * @example
 * // No data yet
 * <EmptyState icon={Inbox} title="No orders yet"
 *   description="Orders created at the terminal will appear here."
 *   action={<Button onClick={onNew}>Create order</Button>} />
 *
 * // Compact, inside a table cell / small panel
 * <EmptyState size="sm" icon={CalendarX} title="No reservations today" />
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  size = 'md',
  className,
}: {
  icon?: LucideIcon
  title: string
  description?: React.ReactNode
  action?: React.ReactNode
  /** sm: rows & compact panels · md: default block · lg: full pages */
  size?: StateSize
  className?: string
}) {
  return (
    <StateContainer
      icon={Icon}
      tone="neutral"
      size={size}
      title={title}
      description={description}
      action={action}
      className={className}
    />
  )
}
