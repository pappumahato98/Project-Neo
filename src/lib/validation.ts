/**
 * Shared field validation helpers (client + server safe — no imports).
 *
 * Phone policy (user request): 10-digit local numbers, optionally prefixed
 * with a "+" country code — e.g. `9841234567`, `+977 9841234567`,
 `+91-98XXXXXX21`. Spaces, dashes and parentheses are tolerated and
 * stripped before checking the digit pattern.
 */

/** Strip spaces, dashes, parentheses and internal plus signs from a phone. */
export function normalizePhone(raw: string): string {
  return (raw ?? '')
    .replace(/[\s\-().]/g, '')
    .replace(/(?!^)\+/g, '') // stray + anywhere except the leading one
    .trim()
}

/**
 * Valid = optional "+" + 1–3 digit country code + EXACTLY 10 digits.
 *   9841234567          ✓ (10 digits)
 *   +9779841234567      ✓ (+977 + 10 digits)
 *   +977 984-1234567    ✓ (normalized first)
 *   12345               ✗
 */
export function isValidPhone(raw: string): boolean {
  const p = normalizePhone(raw)
  return /^\+?\d{10,13}$/.test(p) && (p.startsWith('+') ? p.length >= 11 && p.length <= 14 : p.length === 10)
}

/** Simple-but-sane email check: one @, domain with a dot, no spaces. */
export function isValidEmail(raw: string): boolean {
  const e = (raw ?? '').trim()
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)
}

/** Format a phone for display: +977 9841234567 / 9841234567 */
export function formatPhone(raw: string | null | undefined): string {
  const p = normalizePhone(raw ?? '')
  if (!p) return ''
  if (p.startsWith('+')) return `${p.slice(0, 4)} ${p.slice(4)}`.trim()
  return p
}
