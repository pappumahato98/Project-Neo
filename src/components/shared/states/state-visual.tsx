'use client'

import React from 'react'
import { cn } from '@/lib/utils'
import type { LucideIcon } from 'lucide-react'

/**
 * state-visual — shared visual primitives for the 10-state UI system.
 *
 * Every state component (Empty, Loading, Error, Offline, Slow Network,
 * No Results, Permission Denied, Session Expired, Form Validation, Success)
 * renders inside a `StateContainer` with a tinted `StateBubble` icon so the
 * whole app speaks one visual language: same spacing, same type scale,
 * same accessibility roles — only tone and icon differ.
 */

export type StateTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'primary'
export type StateSize = 'sm' | 'md' | 'lg'

const TONE_BUBBLE: Record<StateTone, string> = {
  neutral: 'bg-muted text-muted-foreground',
  success: 'bg-status-success text-status-success-foreground',
  warning: 'bg-status-warning text-status-warning-foreground',
  danger: 'bg-status-danger text-status-danger-foreground',
  info: 'bg-status-info text-status-info-foreground',
  primary: 'bg-primary/10 text-foreground',
}

const SIZE_BUBBLE: Record<StateSize, string> = {
  sm: 'size-8 rounded-lg [&>svg]:size-4',
  md: 'size-12 rounded-full [&>svg]:size-6',
  lg: 'size-16 rounded-2xl [&>svg]:size-8',
}

const SIZE_CONTAINER: Record<StateSize, string> = {
  sm: 'gap-2 py-6 px-3',
  md: 'gap-3 py-10 px-4',
  lg: 'gap-4 py-16 px-6',
}

const SIZE_TITLE: Record<StateSize, string> = {
  sm: 'text-xs',
  md: 'text-sm',
  lg: 'text-base',
}

/** Circular (or rounded) tinted icon container used by all state components.
 *\n * Accepts either a Lucide icon component (`icon={Wrench}` — the documented
 * convention) or, defensively, an already-rendered icon element
 * (`icon={<Wrench className="size-4" />}`). The latter is a frequent
 * integration mistake; rendering it here as-is prevents a hard
 * "Element type is invalid" crash of the entire module.
 */
export function StateBubble({
  icon: Icon,
  tone = 'neutral',
  size = 'md',
  pulse = false,
  className,
}: {
  icon: LucideIcon | React.ReactElement
  tone?: StateTone
  size?: StateSize
  pulse?: boolean
  className?: string
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'flex shrink-0 items-center justify-center',
        TONE_BUBBLE[tone],
        SIZE_BUBBLE[size],
        pulse && 'animate-pulse',
        className,
      )}
    >
      {React.isValidElement(Icon) ? Icon : <Icon className="size-6" />}
    </div>
  )
}

/**
 * Shared layout for full/centered state blocks.
 * Renders an optional bubble icon, title, description and action area.
 * `role` + `aria-live` make state changes announced by screen readers.
 */
export function StateContainer({
  icon,
  tone = 'neutral',
  size = 'md',
  title,
  description,
  action,
  children,
  role = 'status',
  ariaLive = 'polite',
  pulseIcon = false,
  className,
}: {
  icon?: LucideIcon | React.ReactElement
  tone?: StateTone
  size?: StateSize
  title: string
  description?: React.ReactNode
  action?: React.ReactNode
  children?: React.ReactNode
  role?: 'status' | 'alert'
  ariaLive?: 'polite' | 'assertive'
  pulseIcon?: boolean
  className?: string
}) {
  return (
    <div
      role={role}
      aria-live={ariaLive}
      aria-label={title}
      className={cn(
        'flex flex-col items-center justify-center text-center animate-fade-in',
        SIZE_CONTAINER[size],
        className,
      )}
    >
      {icon && <StateBubble icon={icon} tone={tone} size={size} pulse={pulseIcon} />}
      <div className={cn('flex flex-col items-center gap-1', size === 'lg' ? 'max-w-md' : 'max-w-sm')}>
        <h3 className={cn('font-semibold text-foreground', SIZE_TITLE[size])}>{title}</h3>
        {description && (
          <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
        )}
      </div>
      {children}
      {action && <div className="mt-2 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  )
}

/**
 * `Delayed` — suppresses flashing spinners for fast operations.
 * Shows `children` only after `ms` (default 250ms); before that renders
 * `fallback` (or nothing). Prevents the "spinner blip" on cached queries.
 */
export function Delayed({
  ms = 250,
  children,
  fallback = null,
}: {
  ms?: number
  children: React.ReactNode
  fallback?: React.ReactNode
}) {
  const [shown, setShown] = React.useState(false)
  React.useEffect(() => {
    const t = window.setTimeout(() => setShown(true), ms)
    return () => window.clearTimeout(t)
  }, [ms])
  return shown ? children : fallback
}

/** Animated check-mark used by SuccessState / SuccessDialog. */
export function AnimatedCheck({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 52 52"
      aria-hidden="true"
      className={cn('size-14', className)}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <circle
        cx="26"
        cy="26"
        r="24"
        className="stroke-status-success-foreground"
        strokeWidth="2.5"
        strokeLinecap="round"
        style={{ strokeDasharray: 151, strokeDashoffset: 151, animation: 'state-draw 0.5s ease-out forwards' }}
      />
      <path
        d="M15 27l7.5 7.5L38 19"
        className="stroke-status-success-foreground"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ strokeDasharray: 36, strokeDashoffset: 36, animation: 'state-draw 0.35s ease-out 0.45s forwards' }}
      />
    </svg>
  )
}
