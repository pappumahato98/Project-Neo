'use client'

import React from 'react'
import { cn } from '@/lib/utils'
import { AlertCircle, AlertTriangle, CheckCircle2 } from 'lucide-react'

/**
 * ⑨ Form Validation State — the shared vocabulary for form feedback.
 *
 *  - `<FieldError />`          inline error under an input (red text + icon)
 *  - `<FieldSuccess />`        inline green confirmation for valid fields
 *                              (optional, for high-stakes flows)
 *  - `<ValidationSummary />`   error roll-up shown above the form when the
 *                              user submits an invalid form
 *  - `useFormValidation()`     tiny rules-based hook: values, touched,
 *                              errors, validate(onSubmit semantics)
 *
 * Designed to layer onto the existing controlled-input forms (this app does
 * not use react-hook-form) with minimal churn:
 *
 * @example
 * const form = useFormValidation({
 *   name:    { required: 'Guest name is required', minLength: [2, 'Too short'] },
 *   phone:   { pattern: [/^9\d{9}$/, 'Enter a valid Nepali mobile number'] },
 *   email:   { email: 'Enter a valid email' },
 * })
 * <Input value={form.values.name} onChange={v => form.setField('name', v)}
 *   aria-invalid={!!form.errors.name} />
 * {form.errors.name && <FieldError>{form.errors.name}</FieldError>}
 * <Button disabled={!form.isValid} onClick={form.validate(() => submit())}>Save</Button>
 */

// ─── Inline field feedback ─────────────────────────────────────────────────

export function FieldError({
  children,
  className,
  id,
}: {
  children: React.ReactNode
  className?: string
  /** wire to the input's aria-describedby for screen readers */
  id?: string
}) {
  if (!children) return null
  return (
    <p
      role="alert"
      id={id}
      className={cn('flex items-start gap-1.5 text-xs font-medium text-destructive animate-in fade-in slide-in-from-top-1 duration-200', className)}
    >
      <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  )
}

export function FieldSuccess({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  if (!children) return null
  return (
    <p className={cn('flex items-start gap-1.5 text-xs font-medium text-status-success-foreground', className)}>
      <CheckCircle2 className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  )
}

/** Yellow advisory text (non-blocking warnings, e.g. "optional but recommended") */
export function FieldHint({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  if (!children) return null
  return (
    <p className={cn('flex items-start gap-1.5 text-xs text-muted-foreground', className)}>
      <AlertTriangle className="mt-px size-3.5 shrink-0 opacity-70" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  )
}

// ─── Validation summary (above the form, on submit) ────────────────────────

export function ValidationSummary({
  errors,
  title = 'Please fix the following before continuing:',
  focusFirstError,
  className,
}: {
  /** map of field name → message (falsy values are skipped) */
  errors: Record<string, string | undefined | null>
  title?: string
  /** callback receives the first errored field name (wire to focus/scroll) */
  focusFirstError?: (fieldName: string) => void
  className?: string
}) {
  const entries = Object.entries(errors).filter(([, msg]) => !!msg)
  if (entries.length === 0) return null

  return (
    <div
      role="alert"
      aria-live="assertive"
      className={cn(
        'rounded-lg border border-status-danger-border bg-status-danger px-4 py-3 text-sm text-status-danger-foreground',
        className,
      )}
    >
      <p className="flex items-center gap-2 font-semibold">
        <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
        {title}
      </p>
      <ul className="mt-1.5 ml-6 list-disc space-y-0.5">
        {entries.map(([field, msg]) => (
          <li key={field}>
            <button
              type="button"
              className="text-left underline-offset-2 hover:underline"
              onClick={() => focusFirstError?.(field)}
            >
              {msg}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

// ─── Rules-based validation hook ───────────────────────────────────────────

export type FieldRule = {
  required?: string | true
  minLength?: [number, string]
  maxLength?: [number, string]
  min?: [number, string]
  max?: [number, string]
  pattern?: [RegExp, string]
  email?: string
  /** custom sync validator returning an error message or undefined */
  validate?: (value: string, allValues: Record<string, string>) => string | undefined | null
}

export type ValidationRules<T extends string = string> = Partial<Record<T, FieldRule>>

function runRule(value: string, rule: FieldRule | undefined, allValues: Record<string, string>): string | undefined {
  if (!rule) return undefined
  const v = (value ?? '').trim()

  if (rule.required !== undefined && v === '') {
    return rule.required === true ? 'This field is required' : rule.required
  }
  if (v === '') return undefined // other rules only apply when filled

  if (rule.minLength && v.length < rule.minLength[0]) return rule.minLength[1]
  if (rule.maxLength && v.length > rule.maxLength[0]) return rule.maxLength[1]
  if (rule.min != null && Number(v) < rule.min[0]) return rule.min[1]
  if (rule.max != null && Number(v) > rule.max[0]) return rule.max[1]
  if (rule.pattern && !rule.pattern[0].test(v)) return rule.pattern[1]
  if (rule.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return rule.email
  if (rule.validate) {
    const msg = rule.validate(v, allValues)
    if (msg) return msg
  }
  return undefined
}

export function useFormValidation<T extends string = string>(
  rules: ValidationRules<T>,
  initialValues?: Partial<Record<T, string>>,
) {
  const [values, setValues] = React.useState<Record<T, string>>(
    () => (Object.fromEntries(Object.entries(rules).map(([k]) => [k, initialValues?.[k as T] ?? ''])) as Record<T, string>),
  )
  const [touched, setTouched] = React.useState<Partial<Record<T, boolean>>>({})
  const [submitted, setSubmitted] = React.useState(false)
  const [submitAttempted, setSubmitAttempted] = React.useState(false)

  const errors = React.useMemo(() => {
    const out: Partial<Record<T, string>> = {}
    for (const key of Object.keys(rules) as T[]) {
      const msg = runRule(values[key], rules[key], values)
      if (msg) out[key] = msg
    }
    return out
  }, [values, rules])

  const setField = React.useCallback((field: T, value: string) => {
    setValues((v) => ({ ...v, [field]: value }))
  }, [])

  const touchField = React.useCallback((field: T) => {
    setTouched((t) => ({ ...t, [field]: true }))
  }, [])

  /** errors visible for a field: after blur or after a submit attempt */
  const errorFor = React.useCallback(
    (field: T): string | undefined =>
      (touched[field] || submitted) ? errors[field] : undefined,
    [touched, submitted, errors],
  )

  const isValid = Object.keys(errors).length === 0

  /**
   * Validate + run the action. On failure marks everything touched, sets
   * `submitAttempted` (so ValidationSummary shows) and focuses the first
   * errored input via `[data-invalid="true"]` query.
   */
  const validate = React.useCallback(
    (action: () => void | Promise<void>) => {
      setSubmitted(true)
      setSubmitAttempted(true)
      if (Object.keys(errors).length > 0) {
        requestAnimationFrame(() => {
          const el = document.querySelector<HTMLElement>('[data-invalid="true"]')
          el?.focus()
        })
        return false
      }
      void action()
      return true
    },
    [errors],
  )

  const reset = React.useCallback((next?: Partial<Record<T, string>>) => {
    setValues(() =>
      Object.fromEntries(Object.entries(rules).map(([k]) => [k, next?.[k as T] ?? ''])) as Record<T, string>,
    )
    setTouched({})
    setSubmitted(false)
    setSubmitAttempted(false)
  }, [rules])

  return {
    values,
    errors,
    touched,
    isValid,
    submitted,
    submitAttempted,
    setField,
    touchField,
    errorFor,
    validate,
    reset,
    /** props to spread on inputs: value/onChange/onBlur/aria-invalid */
    fieldProps: (field: T) => ({
      value: values[field],
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement> | string) =>
        setField(field, typeof e === 'string' ? e : e.target.value),
      onBlur: () => touchField(field),
      'aria-invalid': !!errorFor(field) || undefined,
      'data-invalid': !!errorFor(field) || undefined,
    }),
  }
}
