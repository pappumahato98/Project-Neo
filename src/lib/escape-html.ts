/**
 * HTML escaping for string-built documents (print windows, PDF reports).
 *
 * SECURITY (F-01): every value that originates from user input — guest
 * names, POS item notes, folio/charge descriptions, room-move reasons,
 * staff names, free-text remarks — MUST be passed through escapeHtml()
 * before being interpolated into HTML. The print/pdf pipelines write
 * same-origin documents via document.write(), so an unescaped payload like
 * `<img src=x onerror="...">` in a guest name executed as stored XSS in
 * staff browsers with full access to the app's origin.
 *
 * Usage:
 *   import { escapeHtml as esc } from '@/lib/escape-html'
 *   `<div class="bold">${esc(guestName)}</div>`
 */

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
  '=': '&#61;',
}

/**
 * Escape a value for safe interpolation into HTML text content or
 * double-quoted attribute values. Non-strings are stringified first.
 */
export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return ''
  const str = String(value)
  return str.replace(/[&<>"'`=]/g, ch => HTML_ESCAPE_MAP[ch] ?? ch)
}

/**
 * Escape for URL contexts (href/src attribute values).
 * Blocks javascript: / data: URI injection in addition to HTML escaping.
 */
export function escapeUrl(value: unknown): string {
  const str = escapeHtml(value)
  const trimmed = str.trim().toLowerCase().replace(/[\x00-\x1f]/g, '')
  if (trimmed.startsWith('javascript:') || trimmed.startsWith('data:')) return ''
  return str
}

/** Alias kept short for dense template literals. */
export const esc = escapeHtml
