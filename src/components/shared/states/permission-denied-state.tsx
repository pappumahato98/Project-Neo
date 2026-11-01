'use client'

import React from 'react'
import { cn } from '@/lib/utils'
import { ArrowLeft, Lock, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { StateContainer } from './state-visual'
import { usePermissions } from '@/hooks/use-permissions'

/**
 * ⑦ Permission Denied State — two flavors:
 *
 *  - `<PermissionDeniedState />` full block for views/sections the user's
 *    role cannot open (module-level access is already handled by the app
 *    shell; this covers sub-views and server-side 403s).
 *  - `<PermissionHint />` inline lock for individual gated buttons/actions.
 *
 * **Accessibility:** role="alert"; the hint carries an accessible label.
 *
 * @example
 * // A server query returned 403
 * <PermissionDeniedState moduleLabel="Accounting Ledger" onBack={() => navigateTo('dashboard')} />
 *
 * // A button gated on manage permission
 * {canManage ? <VoidButton/> : <PermissionHint required="manage" />}
 */
export function PermissionDeniedState({
  moduleLabel,
  message,
  onBack,
  showBackButton = true,
  className,
}: {
  /** what was blocked — "Accounting Ledger", "Void payment" */
  moduleLabel?: string
  /** override the default explanation */
  message?: React.ReactNode
  onBack?: () => void
  showBackButton?: boolean
  className?: string
}) {
  const { role } = usePermissions()
  const defaultMsg = (
    <>
      Your role (<span className="font-medium text-foreground capitalize">{role}</span>) doesn&apos;t have
      permission to {moduleLabel ? <>access <span className="font-medium text-foreground">{moduleLabel}</span></> : 'view this section'}.
      <span className="mt-0.5 block">Ask an administrator to grant you access if you believe this is a mistake.</span>
    </>
  )

  return (
    <StateContainer
      role="alert"
      ariaLive="assertive"
      icon={ShieldAlert}
      tone="danger"
      size="lg"
      title="Permission denied"
      description={message ?? defaultMsg}
      action={
        showBackButton && (
          <Button
            variant="outline"
            size="sm"
            onClick={onBack ?? (() => history.back())}
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            Go back
          </Button>
        )
      }
      className={className}
    />
  )
}

/**
 * Inline lock chip for gated actions. Place where the button would be, so
 * users see the capability exists but is locked for their role.
 */
export function PermissionHint({
  required = 'higher permissions',
  compact = false,
  className,
}: {
  /** what level is needed — "manager role", "void permission" */
  required?: string
  compact?: boolean
  className?: string
}) {
  return (
    <span
      role="note"
      aria-label={`Requires ${required}`}
      title={`Requires ${required}`}
      className={cn(
        'inline-flex cursor-not-allowed items-center gap-1.5 rounded-md border border-dashed border-border bg-muted/40 text-muted-foreground',
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2.5 py-1.5 text-xs',
        className,
      )}
    >
      <Lock className={compact ? 'size-3' : 'size-3.5'} aria-hidden="true" />
      {!compact && <>Requires {required}</>}
    </span>
  )
}
