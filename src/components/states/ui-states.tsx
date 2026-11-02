'use client'

/**
 * UI States — the 10 canonical application states, one cohesive family.
 *
 *  1. EmptyState            — no data or records yet, with helpful actions
 *  2. LoadingState          — data being retrieved / operation in progress
 *  3. ErrorState            — operation failed, with a recovery path
 *  4. OfflineState          — no internet, protects & reports unsaved work
 *  5. SlowNetworkState      — delayed responses, keeps the app usable
 *  6. NoSearchResultsState  — search returned nothing, helps refine it
 *  7. PermissionDeniedState — user lacks the required permission
 *  8. SessionExpiredState   — login session expired, secure re-sign-in
 *  9. FormValidationState   — ValidationSummary + FieldMessage helpers
 * 10. SuccessState          — operation completed, communicates the result
 *
 * All states share the StateShell primitive (icon · title · description ·
 * actions) so they look like siblings wherever they appear. Sizes:
 *   • page  — centred, generous spacing (full view / dialog)
 *   • panel — medium (inside a card or tab panel)
 *   • inline — compact (list sections, table bodies)
 *
 * Related infrastructure:
 *   hooks/use-network-status.ts   → online + slow-network detection
 *   hooks/use-unsaved-drafts.ts   → draft persistence for offline protection
 *   lib/api.ts                    → 'api:timing' + 'session-expired' events
 *   shared/network-status-banner  → global offline / slow banners
 *   shared/session-expired-dialog → global secure re-auth dialog
 */

import * as React from 'react'
import {
  type LucideIcon,
  AlertTriangle, CheckCircle2, CloudOff, FileSearch,
  Lock, Loader2, PackageOpen, RefreshCw, ShieldAlert, Timer, Wifi, WifiOff,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

// ─── Shared types ─────────────────────────────────────────────────

export type StateSize = 'page' | 'panel' | 'inline'

export interface StateAction {
  label: string
  onClick: () => void
  icon?: LucideIcon
  variant?: 'default' | 'outline' | 'secondary' | 'destructive' | 'ghost'
}

type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger'

const TONE_ICON: Record<Tone, string> = {
  neutral: 'bg-muted/60 text-muted-foreground',
  brand: 'bg-orange-50 text-orange-600 dark:bg-orange-950/40 dark:text-orange-400',
  success: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400',
  warning: 'bg-amber-50 text-amber-600 dark:bg-amber-950/40 dark:text-amber-400',
  danger: 'bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-400',
}

const SIZE: Record<StateSize, { wrap: string; icon: string; title: string; desc: string; gap: string }> = {
  page: {
    wrap: 'p-8 sm:p-12',
    icon: 'size-14 rounded-2xl',
    title: 'text-lg font-semibold tracking-tight',
    desc: 'max-w-md text-sm',
    gap: 'gap-5',
  },
  panel: {
    wrap: 'p-6',
    icon: 'size-12 rounded-2xl',
    title: 'text-base font-semibold tracking-tight',
    desc: 'max-w-sm text-sm',
    gap: 'gap-4',
  },
  inline: {
    wrap: 'p-4',
    icon: 'size-10 rounded-xl',
    title: 'text-sm font-semibold',
    desc: 'max-w-xs text-xs',
    gap: 'gap-3',
  },
}

// ─── StateShell — shared layout primitive ─────────────────────────

interface StateShellProps {
  icon: LucideIcon
  tone?: Tone
  size?: StateSize
  title: string
  description?: React.ReactNode
  primary?: StateAction
  secondary?: StateAction
  /** Extra content rendered under the description (chips, details…) */
  children?: React.ReactNode
  /** Spin the icon (loading states) */
  spin?: boolean
  /** Testing hook */
  'data-state'?: string
  className?: string
}

export function StateShell({
  icon: Icon, tone = 'neutral', size = 'panel', title, description,
  primary, secondary, children, spin = false, 'data-state': dataState, className,
}: StateShellProps) {
  const s = SIZE[size]
  return (
    <div
      data-state={dataState}
      className={cn(
        'flex flex-col items-center justify-center text-center',
        size === 'page' && 'flex-1 min-h-[60vh]',
        s.wrap, s.gap, className,
      )}
      role="status"
    >
      <div className={cn('flex items-center justify-center shrink-0', TONE_ICON[tone], s.icon)}>
        <Icon className={cn(spin && 'animate-spin', size === 'inline' ? 'size-5' : 'size-7')} aria-hidden />
      </div>
      <div className="space-y-1">
        <h3 className={cn('text-foreground', s.title)}>{title}</h3>
        {description && (
          <p className={cn('mx-auto leading-relaxed text-muted-foreground', s.desc)}>{description}</p>
        )}
      </div>
      {children}
      {(primary || secondary) && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {primary && (
            <Button size={size === 'inline' ? 'sm' : 'default'} variant={primary.variant ?? 'default'} onClick={primary.onClick} className="gap-1.5">
              {primary.icon && <primary.icon className="size-4" />}
              {primary.label}
            </Button>
          )}
          {secondary && (
            <Button size={size === 'inline' ? 'sm' : 'default'} variant={secondary.variant ?? 'outline'} onClick={secondary.onClick} className="gap-1.5">
              {secondary.icon && <secondary.icon className="size-4" />}
              {secondary.label}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

// ─── 1 · Empty State ──────────────────────────────────────────────

export interface EmptyStateProps {
  icon?: LucideIcon
  title: string
  description?: React.ReactNode
  primary?: StateAction
  secondary?: StateAction
  size?: StateSize
  children?: React.ReactNode
  className?: string
}

/** No data or records are available — guide the user to the next step. */
export function EmptyState({
  icon = PackageOpen, title, description, primary, secondary, size = 'panel', children, className,
}: EmptyStateProps) {
  return (
    <StateShell
      icon={icon} tone="neutral" size={size} title={title} description={description}
      primary={primary} secondary={secondary} data-state="empty" className={className}
    >
      {children}
    </StateShell>
  )
}

// ─── 2 · Loading State ────────────────────────────────────────────

export type SkeletonShape = 'terminal' | 'cards' | 'table' | 'list' | 'form' | 'stats'

export interface LoadingStateProps {
  label?: string
  hint?: string
  /** 'spinner' → centred spinner; 'skeleton' → shaped skeleton; 'inline' → one-line */
  variant?: 'spinner' | 'skeleton' | 'inline'
  skeleton?: SkeletonShape
  size?: StateSize
  className?: string
}

function SkeletonBlock({ shape, size }: { shape: SkeletonShape; size: StateSize }) {
  const dense = size === 'inline'
  switch (shape) {
    case 'terminal':
      // mirrors the 3-pane POS terminal: rail + menu grid + order pane
      return (
        <div className="grid w-full gap-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.7fr)]">
          <div className="space-y-3">
            <Skeleton className="h-8 w-full rounded-lg" />
            <div className="grid grid-cols-4 gap-2">
              {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-16 rounded-lg" />)}
            </div>
            <Skeleton className="h-24 rounded-lg" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-9 w-full rounded-lg" />
            <div className="grid grid-cols-2 gap-2">
              {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-20 rounded-lg" />)}
            </div>
          </div>
          <div className="space-y-2">
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-40 w-full rounded-lg" />
            <div className="flex gap-2">
              <Skeleton className="h-10 flex-1 rounded-lg" />
              <Skeleton className="h-10 w-24 rounded-lg" />
            </div>
          </div>
        </div>
      )
    case 'cards':
      return (
        <div className={cn('grid w-full gap-3', dense ? 'grid-cols-2' : 'grid-cols-2 lg:grid-cols-3')}>
          {Array.from({ length: dense ? 2 : 6 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-2xl" />)}
        </div>
      )
    case 'table':
      return (
        <div className="w-full space-y-2">
          <Skeleton className="h-9 w-full rounded-lg" />
          {Array.from({ length: dense ? 3 : 6 }).map((_, i) => <Skeleton key={i} className="h-11 w-full rounded-lg" />)}
        </div>
      )
    case 'list':
      return (
        <div className="w-full space-y-2">
          {Array.from({ length: dense ? 3 : 5 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="size-9 rounded-full shrink-0" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3.5 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
              </div>
            </div>
          ))}
        </div>
      )
    case 'form':
      return (
        <div className="w-full space-y-4">
          <Skeleton className="h-9 w-full rounded-lg" />
          <Skeleton className="h-9 w-full rounded-lg" />
          <div className="grid grid-cols-2 gap-3">
            <Skeleton className="h-9 rounded-lg" />
            <Skeleton className="h-9 rounded-lg" />
          </div>
          <Skeleton className="h-24 w-full rounded-lg" />
          <Skeleton className="h-9 w-28 rounded-lg" />
        </div>
      )
    case 'stats':
      return (
        <div className="grid w-full grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: dense ? 2 : 4 }).map((_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}
        </div>
      )
  }
}

/**
 * Data is being retrieved or an operation is in progress.
 * Use `skeleton` variants to keep layout stable; `inline` for buttons
 * and compact areas; never block an already-rendered UI for background
 * refreshes (show a subtle RefreshingChip instead).
 */
export function LoadingState({
  label = 'Loading…', hint, variant = 'spinner', skeleton = 'cards', size = 'panel', className,
}: LoadingStateProps) {
  if (variant === 'inline') {
    return (
      <div data-state="loading" role="status" className={cn('flex items-center justify-center gap-2 text-sm text-muted-foreground p-2', className)}>
        <Loader2 className="size-4 animate-spin shrink-0" aria-hidden />
        <span className="truncate">{label}</span>
      </div>
    )
  }
  if (variant === 'skeleton') {
    return (
      <div data-state="loading" role="status" aria-live="polite" className={cn('w-full space-y-4', size === 'page' ? 'p-2' : '', className)}>
        <div className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="size-4 animate-spin shrink-0" aria-hidden />
          <span className="text-sm">{label}</span>
          {hint && <span className="hidden sm:inline text-xs">· {hint}</span>}
        </div>
        <SkeletonBlock shape={skeleton} size={size} />
      </div>
    )
  }
  return (
    <StateShell
      icon={Loader2} tone="neutral" size={size} spin title={label}
      description={hint} data-state="loading" className={className}
    />
  )
}

// ─── 3 · Error State ──────────────────────────────────────────────

export interface ErrorStateProps {
  title?: string
  message?: React.ReactNode
  onRetry?: () => void
  retryLabel?: string
  code?: string
  secondary?: StateAction
  size?: StateSize
  className?: string
}

/** An operation failed — say what happened and offer a way to recover. */
export function ErrorState({
  title = 'Something went wrong', message, onRetry, retryLabel = 'Try again',
  code, secondary, size = 'panel', className,
}: ErrorStateProps) {
  return (
    <StateShell
      icon={AlertTriangle} tone="danger" size={size} title={title}
      description={message ?? 'The operation could not be completed. You can retry — your data is safe.'}
      primary={onRetry ? { label: retryLabel, onClick: onRetry, icon: RefreshCw } : undefined}
      secondary={secondary}
      data-state="error" className={className}
    >
      {code && (
        <code className="rounded-md bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
          {code}
        </code>
      )}
    </StateShell>
  )
}

// ─── 4 · No Internet State ────────────────────────────────────────

export interface OfflineStateProps {
  /** Number of locally-protected unsaved drafts (from use-unsaved-drafts) */
  unsavedCount?: number
  onRetry?: () => void
  size?: StateSize
  className?: string
}

/**
 * Network connectivity is unavailable. Unsaved work is safe — drafts are
 * persisted locally (see use-unsaved-drafts) and restored when back online.
 */
export function OfflineState({ unsavedCount = 0, onRetry, size = 'panel', className }: OfflineStateProps) {
  return (
    <StateShell
      icon={WifiOff} tone="danger" size={size}
      title="You're offline"
      description={
        unsavedCount > 0
          ? `No internet connection. ${unsavedCount} unsaved ${unsavedCount === 1 ? 'draft is' : 'drafts are'} protected on this device and will be restored automatically — nothing will be lost.`
          : 'No internet connection. Check your network or Wi-Fi and try again — the app keeps working with your last loaded data.'
      }
      primary={onRetry ? { label: 'Check connection', onClick: onRetry, icon: Wifi } : undefined}
      data-state="offline" className={className}
    />
  )
}

// ─── 5 · Slow Network State ───────────────────────────────────────

export interface SlowNetworkStateProps {
  onDismiss?: () => void
  onRetry?: () => void
  size?: StateSize
  className?: string
}

/**
 * Network responses are delayed (detected via 'api:timing' events from
 * apiFetch — any response over ~3s, or repeated responses over ~1.5s).
 * The app stays usable; this state only advises the user.
 */
export function SlowNetworkState({ onDismiss, onRetry, size = 'inline', className }: SlowNetworkStateProps) {
  return (
    <StateShell
      icon={Timer} tone="warning" size={size}
      title="Slow network"
      description="Responses are taking longer than usual. Your actions still work — they may just take a moment. Nothing is lost if you wait."
      primary={onRetry ? { label: 'Retry now', onClick: onRetry, icon: RefreshCw, variant: 'secondary' } : undefined}
      secondary={onDismiss ? { label: 'Dismiss', onClick: onDismiss, variant: 'ghost' } : undefined}
      data-state="slow-network" className={className}
    />
  )
}

// ─── 6 · No Search Results State ──────────────────────────────────

export interface NoSearchResultsStateProps {
  /** The query / filter the user searched for */
  query: string
  onClear?: () => void
  clearLabel?: string
  suggestions?: string[]
  size?: StateSize
  icon?: LucideIcon
  className?: string
}

/** A search (or filter set) returned no matching records — help refine it. */
export function NoSearchResultsState({
  query, onClear, clearLabel = 'Clear search', suggestions, size = 'panel', icon, className,
}: NoSearchResultsStateProps) {
  return (
    <StateShell
      icon={icon ?? FileSearch} tone="neutral" size={size}
      title="No matching results"
      description={
        <>
          Nothing matches <span className="font-medium text-foreground">“{query}”</span>
          {suggestions && suggestions.length > 0 ? '. Try:' : ' — refine your search and try again.'}
        </>
      }
      primary={onClear ? { label: clearLabel, onClick: onClear } : undefined}
      data-state="no-results" className={className}
    >
      {suggestions && suggestions.length > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {suggestions.map((s, i) => (
            <li key={i} className="flex items-center gap-1.5">
              <span className="size-1 rounded-full bg-muted-foreground/50" aria-hidden />
              {s}
            </li>
          ))}
        </ul>
      )}
    </StateShell>
  )
}

// ─── 7 · Permission Denied State ──────────────────────────────────

export interface PermissionDeniedStateProps {
  /** What is locked, e.g. "Point of Sale" or "unsettle bills" */
  module?: string
  action?: string
  /** Human-readable requirement, e.g. "Manager or above" */
  requires?: string
  /** Overrides the default description */
  description?: React.ReactNode
  onNavigateHome?: () => void
  onRequestAccess?: () => void
  size?: StateSize
  className?: string
}

/** The user lacks the permission required for a feature or action. */
export function PermissionDeniedState({
  module, action, requires, description, onNavigateHome, onRequestAccess, size = 'panel', className,
}: PermissionDeniedStateProps) {
  const what = action ?? module ?? 'this feature'
  return (
    <StateShell
      icon={ShieldAlert} tone="danger" size={size}
      title="Permission denied"
      description={description ?? (
        <>
          You don&apos;t have access to {what}
          {requires && <> — it requires <span className="font-medium text-foreground">{requires}</span></>}.
          {module && !action && ' Ask an administrator to grant you access.'}
        </>
      )}
      primary={onRequestAccess ? { label: 'Request access', onClick: onRequestAccess, icon: Lock } : undefined}
      secondary={onNavigateHome ? { label: 'Go to Dashboard', onClick: onNavigateHome, variant: 'outline' } : undefined}
      data-state="permission-denied" className={className}
    />
  )
}

// ─── 8 · Session Expired State ────────────────────────────────────

export interface SessionExpiredStateProps {
  onSignIn: () => void
  /** When the session expired, e.g. "just now" */
  when?: string
  unsavedCount?: number
  size?: StateSize
  className?: string
}

/**
 * The login session expired. Used inside the global SessionExpiredDialog —
 * the user can securely sign in again; unsaved work stays protected locally.
 */
export function SessionExpiredState({ onSignIn, when, unsavedCount = 0, size = 'page', className }: SessionExpiredStateProps) {
  return (
    <StateShell
      tone="warning" size={size}
      title="Your session has expired"
      description={
        <>
          For your security, you&apos;ve been signed out{when ? ` ${when}` : ''}.
          {unsavedCount > 0 && <> Your {unsavedCount === 1 ? 'draft is' : `${unsavedCount} drafts are`} saved on this device and will be restored after you sign in.</>}
          Please sign in again to continue where you left off.
        </>
      }
      primary={{ label: 'Sign in again', onClick: onSignIn, icon: Lock }}
      data-state="session-expired" className={className}
      icon={Lock}
    />
  )
}

// ─── 9 · Form Validation State ────────────────────────────────────

export interface FieldIssue {
  /** DOM id of the input to focus when the issue is clicked */
  fieldId: string
  message: string
}

/**
 * Validation summary — lists every invalid field and jumps to it.
 * Render it at the top of a form after a failed submit; pair each input
 * with <FieldMessage> for the inline counterpart.
 */
export function ValidationSummary({ issues, onFix, title = 'Please fix the following before continuing' }: {
  issues: FieldIssue[]
  onFix?: (fieldId: string) => void
  title?: string
}) {
  if (issues.length === 0) return null
  return (
    <div data-state="form-invalid" role="alert" className="rounded-xl border border-red-200 bg-red-50/70 p-3 text-left dark:border-red-900/60 dark:bg-red-950/30">
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-600 dark:text-red-400" aria-hidden />
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="text-xs font-semibold text-red-700 dark:text-red-300">
            {title} <span className="font-normal">({issues.length})</span>
          </p>
          <ul className="space-y-0.5">
            {issues.map((iss) => (
              <li key={iss.fieldId}>
                <button
                  type="button"
                  onClick={() => {
                    onFix?.(iss.fieldId)
                    document.getElementById(iss.fieldId)?.focus()
                    document.getElementById(iss.fieldId)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                  }}
                  className="text-left text-xs text-red-600 underline-offset-2 hover:underline dark:text-red-400"
                >
                  {iss.message}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

export interface FieldMessageProps {
  error?: string
  warning?: string
  hint?: string
  /** Marks the owning input valid — shows a subtle confirmation */
  valid?: string
  id?: string
  className?: string
}

/**
 * Inline message under a form field — exactly one of
 * error → warning → valid → hint is shown, in that priority.
 */
export function FieldMessage({ error, warning, hint, valid, id, className }: FieldMessageProps) {
  if (error) {
    return (
      <p id={id} role="alert" className={cn('flex items-center gap-1 text-[11px] font-medium text-red-600 dark:text-red-400', className)}>
        <AlertTriangle className="size-3 shrink-0" aria-hidden /> {error}
      </p>
    )
  }
  if (warning) {
    return (
      <p id={id} className={cn('flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400', className)}>
        <AlertTriangle className="size-3 shrink-0" aria-hidden /> {warning}
      </p>
    )
  }
  if (valid) {
    return (
      <p id={id} className={cn('flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400', className)}>
        <CheckCircle2 className="size-3 shrink-0" aria-hidden /> {valid}
      </p>
    )
  }
  if (hint) {
    return <p id={id} className={cn('text-[11px] text-muted-foreground', className)}>{hint}</p>
  }
  return null
}

// ─── 10 · Success State ───────────────────────────────────────────

export interface SuccessDetail {
  label: string
  value: React.ReactNode
}

export interface SuccessStateProps {
  title: string
  description?: React.ReactNode
  details?: SuccessDetail[]
  primary?: StateAction
  secondary?: StateAction
  size?: StateSize
  icon?: LucideIcon
  className?: string
}

/**
 * An operation completed successfully — confirm it and communicate the
 * result (amounts, references, next steps). For lightweight confirmations
 * prefer a sonner toast; use this when the result deserves screen space
 * (settlements, cancellations, exports…).
 */
export function SuccessState({
  title, description, details, primary, secondary, size = 'panel', icon, className,
}: SuccessStateProps) {
  return (
    <StateShell
      icon={icon ?? CheckCircle2} tone="success" size={size} title={title}
      description={description} primary={primary} secondary={secondary}
      data-state="success" className={className}
    >
      {details && details.length > 0 && (
        <dl className="w-full max-w-sm divide-y divide-border rounded-xl border border-border bg-muted/30 text-left">
          {details.map((d) => (
            <div key={d.label} className="flex items-center justify-between gap-3 px-3.5 py-2">
              <dt className="text-xs text-muted-foreground">{d.label}</dt>
              <dd className="text-xs font-semibold text-foreground">{d.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </StateShell>
  )
}

// ─── Extras used across the states ────────────────────────────────

/** Small "refreshing in background" chip — the non-blocking loading state. */
export function RefreshingChip({ label = 'Updating…' }: { label?: string }) {
  return (
    <span
      data-state="loading"
      role="status"
      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/50 px-2.5 py-1 text-[11px] text-muted-foreground"
    >
      <Loader2 className="size-3 animate-spin" aria-hidden />
      {label}
    </span>
  )
}

/** Offline badge for toolbars — pairs with the global NetworkStatusBanner. */
export function OfflineChip({ unsavedCount = 0 }: { unsavedCount?: number }) {
  return (
    <span
      data-state="offline"
      className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
    >
      <CloudOff className="size-3" aria-hidden />
      Offline{unsavedCount > 0 ? ` · ${unsavedCount} draft${unsavedCount > 1 ? 's' : ''} saved` : ''}
    </span>
  )
}
