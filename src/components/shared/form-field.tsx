'use client'

import * as React from 'react'

import { cn } from '@/lib/utils'
import { Label } from '@/components/ui/label'
import { FieldError, FieldHint } from '@/components/shared/states/form-validation'

/**
 * ⑩ LabeledField — the project-wide form-field pattern (user request):
 *
 *   1. Label ABOVE the field, always visible (never placeholder-as-label).
 *      The placeholder inside the field stays light grey (`placeholder:
 *      text-muted-foreground` on ui/input) as a short example/hint.
 *   2. Errors NEXT TO (under) the field — render `<FieldError>` and set
 *      `aria-invalid` on the input so it gets the destructive border AND
 *      the one-shot shake animation (globals.css `field-shake`).
 *   3. On a failed submit, call `scrollToFirstInvalid()` — the screen
 *      jumps to the first invalid field so the user can correct it.
 *
 * Controlled-form friendly: this app does NOT use react-hook-form, so the
 * wrapper only renders chrome (label + error); the input stays controlled
 * by the parent exactly as before.
 *
 * @example
 * const [name, setName] = useState('')
 * const [nameErr, setNameErr] = useState<string>()
 * <LabeledField id="item-name" label="Item name" required error={nameErr}>
 *   <Input id="item-name" value={name} onChange={e => setName(e.target.value)}
 *     aria-invalid={!!nameErr || undefined} placeholder="e.g. MoMo" />
 * </LabeledField>
 * // on submit:
 * if (!name) { setNameErr('Item name is required'); scrollToFirstInvalid(); return }
 */

// ─── Field selector helpers ────────────────────────────────────────────────

/** every element we treat as "this field is invalid" */
export const INVALID_FIELD_SELECTOR = [
  'input[aria-invalid="true"]',
  'textarea[aria-invalid="true"]',
  'select[aria-invalid="true"]',
  'input[data-invalid="true"]',
  'textarea[data-invalid="true"]',
  'select[data-invalid="true"]',
].join(', ')

function focusableIn(el: HTMLElement): HTMLElement | null {
  if (el.matches('input, textarea, select, button, [tabindex]:not([tabindex="-1"])')) return el
  return el.querySelector<HTMLElement>(
    'input, textarea, select, button, [tabindex]:not([tabindex="-1"])',
  )
}

/**
 * Screen JUMP (user request): smooth-scroll the first invalid field into
 * the middle of the viewport and focus it, so the user lands exactly on
 * the field they must correct or fill up. Works inside dialogs too
 * (scrollIntoView walks every scrollable ancestor).
 *
 * NOTE: callers invoke this synchronously right after `setErrors(...)`, so
 * the DOM may not carry `aria-invalid` yet — the work is deferred two
 * animation frames to let React flush the state update first.
 *
 * @returns true when an invalid field was found (and jumped to)
 */
export function scrollToFirstInvalid(
  opts: {
    /** scope the search, e.g. a dialog element. Defaults to the whole document */
    root?: ParentNode | null
    /** focus the field after jumping (default true) */
    focus?: boolean
    /** ms to wait before focusing (after the smooth scroll) */
    focusDelay?: number
  } = {},
): boolean {
  const { root = document, focus = true, focusDelay = 260 } = opts
  if (!root) return false
  const first = root.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]')
  if (!first) return false

  first.scrollIntoView({ behavior: 'smooth', block: 'center' })
  if (focus) {
    const target = focusableIn(first) ?? first
    window.setTimeout(() => target.focus({ preventScroll: true }), focusDelay)
  }
  return true
}

/**
 * Replay the shake on every still-invalid field — call on each failed
 * submit attempt so the user gets the nudge again even when the error
 * state did not change (the CSS one-shot only fires on the false→true
 * transition).
 */
export function reShakeInvalidFields(root: ParentNode = document): void {
  if (!root) return
  root
    .querySelectorAll<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]')
    .forEach((el) => {
      el.classList.remove('animate-shake')
      // force a reflow so removing + re-adding the class restarts the animation
      void el.offsetWidth
      el.classList.add('animate-shake')
    })
}

/** one call for every failed submit: shake again + jump to the first error.
 *  Deferred two animation frames so React has flushed the `setErrors(...)`
 *  state update (callers run this synchronously right after setState). */
export function jumpToInvalidFields(root: ParentNode = document): void {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      reShakeInvalidFields(root)
      scrollToFirstInvalid({ root })
    })
  })
}

// ─── LabeledField ──────────────────────────────────────────────────────────

export function useFieldId(prefix: string, explicitId?: string): string {
  const auto = React.useId()
  return explicitId ?? `${prefix}-${auto.replace(/[:]+/g, '')}`
}

export function LabeledField({
  id,
  htmlFor,
  label,
  required,
  error,
  hint,
  className,
  labelClassName,
  children,
}: {
  /** used for both <Label htmlFor> and as the id of the child control when it
   *  is rendered via our helpers; pass the same id to the input */
  id?: string
  /** override for Label's htmlFor (defaults to id) */
  htmlFor?: string
  label: React.ReactNode
  /** marks the label with a red * (visual only — set required on the input too) */
  required?: boolean
  /** error message — rendered as <FieldError> under the field */
  error?: React.ReactNode
  /** optional grey hint under the field when there is no error */
  hint?: React.ReactNode
  className?: string
  labelClassName?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn('space-y-1.5', className)} data-invalid={error ? 'true' : undefined}>
      <Label htmlFor={htmlFor ?? id} className={cn('text-xs font-medium', labelClassName)}>
        {label}
        {required && (
          <span className="ml-0.5 text-rose-500" aria-hidden="true">
            *
          </span>
        )}
      </Label>
      {children}
      {error ? <FieldError>{error}</FieldError> : hint ? <FieldHint>{hint}</FieldHint> : null}
    </div>
  )
}
