/**
 * Secret masking & log redaction utilities.
 *
 * RULES (requirement 6 — Logging and Monitoring):
 *   • Never log passwords, API keys, tokens, database URLs or encryption keys.
 *   • Mask sensitive values in application logs and error responses.
 *
 * `maskSecret` produces a safe, fixed-length display hint (max first 3 +
 * last 2 chars of short values; nothing at all for values ≤ 6 chars).
 * `redactSensitive` deep-cleans objects before they reach logs/responses.
 * `sanitizeErrorMessage` strips anything that looks like credential
 * material from error strings.
 */

// ─── Value masking ─────────────────────────────────────────────────

/** Mask a secret value for display. NEVER reveals more than 3+2 chars. */
export function maskSecret(value: string | null | undefined): string {
  if (!value) return ''
  const v = String(value)
  if (v.length <= 6) return '••••••'
  const head = v.slice(0, 3)
  const tail = v.length > 10 ? v.slice(-2) : ''
  return `${head}••••••••${tail}`
}

/** Mask a connection-string style secret (e.g. postgres://user:pw@host). */
export function maskConnectionString(value: string | null | undefined): string {
  if (!value) return ''
  try {
    const url = new URL(String(value))
    if (url.password) url.password = '••••••'
    return url.toString()
  } catch {
    return maskSecret(value)
  }
}

// ─── Object redaction ──────────────────────────────────────────────

/** Keys whose VALUES must never appear in logs or API responses. */
const SENSITIVE_KEY_RE = [
  /pass(word)?/i,
  /secret/i,
  /^api[-_]?key/i,
  /[-_]key$/i,
  /token/i,
  /^credentials?$/i,
  /private[-_]?key/i,
  /ciphertext/i,
  /wrapped[-_]?dek/i,
  /^dek$/i,
  /auth[-_]?tag/i,
  / bearer /i,
  /^value$/i, // secret "value" fields
  /plaintext/i,
  /master[-_]?key/i,
]

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_RE.some((re) => re.test(key))
}

/** Maximum depth for redaction traversal (cycle/DoS protection). */
const MAX_REDACT_DEPTH = 6

/**
 * Deep-clone an object with every sensitive value replaced by a mask.
 * Arrays are mapped; non-plain objects are stringified + masked if their
 * key looked sensitive, otherwise returned as-is (primitives).
 */
export function redactSensitive<T>(input: T, depth = 0): T {
  if (depth > MAX_REDACT_DEPTH) return '[max-depth]' as unknown as T
  if (input === null || input === undefined) return input
  if (typeof input !== 'object') return input

  if (Array.isArray(input)) {
    return input.map((item) => redactSensitive(item, depth + 1)) as unknown as T
  }
  if (input instanceof Date) return input
  if (Buffer.isBuffer(input)) return '[buffer]' as unknown as T

  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (isSensitiveKey(k) && (typeof v === 'string' || typeof v === 'number')) {
      out[k] = typeof v === 'string' ? maskSecret(v) : '••••••'
    } else if (typeof v === 'object' && v !== null) {
      out[k] = redactSensitive(v, depth + 1)
    } else {
      out[k] = v
    }
  }
  return out as T
}

// ─── Error sanitization ────────────────────────────────────────────

/** Patterns that look like credential material inside arbitrary strings. */
const CREDENTIAL_PATTERNS: Array<{ re: RegExp; replacement: string }> = [
  { re: /postgres(ql)?:\/\/[^\s'"<]+/gi, replacement: 'postgresql://[REDACTED]' },
  { re: /mysql:\/\/[^\s'"<]+/gi, replacement: 'mysql://[REDACTED]' },
  { re: /mongodb(\+srv)?:\/\/[^\s'"<]+/gi, replacement: 'mongodb://[REDACTED]' },
  { re: /redis(s)?:\/\/[^\s'"<]+/gi, replacement: 'redis://[REDACTED]' },
  { re: /AKIA[0-9A-Z]{16}/g, replacement: 'AKIA[REDACTED]' },
  { re: /gh[pousr]_[A-Za-z0-9]{20,}/g, replacement: 'gh_[REDACTED]' },
  { re: /sk-[A-Za-z0-9]{20,}/g, replacement: 'sk-[REDACTED]' },
  { re: /xox[baprs]-[A-Za-z0-9-]+/g, replacement: 'xox-[REDACTED]' },
  { re: /Bearer\s+[A-Za-z0-9._-]{10,}/gi, replacement: 'Bearer [REDACTED]' },
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, replacement: '[PRIVATE KEY REDACTED]' },
  { re: /enc:v1:[0-9a-f:]+/gi, replacement: 'enc:v1:[REDACTED]' },
]

/** Strip credential-looking substrings from an error/message string. */
export function sanitizeErrorMessage(message: unknown): string {
  let s: string
  if (message instanceof Error) s = `${message.name}: ${message.message}`
  else if (typeof message === 'string') s = message
  else {
    try {
      s = JSON.stringify(message)
    } catch {
      s = String(message)
    }
  }
  for (const { re, replacement } of CREDENTIAL_PATTERNS) {
    s = s.replace(re, replacement)
  }
  // Length clamp — error details never exceed a sane bound
  return s.length > 500 ? s.slice(0, 500) + '…' : s
}

// ─── Safe logger ───────────────────────────────────────────────────

/** Console wrapper that redacts before logging. Use for anything that might contain secrets. */
export const secureLog = {
  info: (...args: unknown[]) => console.info(...args.map((a) => (typeof a === 'object' ? redactSensitive(a) : a))),
  warn: (...args: unknown[]) => console.warn(...args.map((a) => (typeof a === 'object' ? redactSensitive(a) : a))),
  error: (...args: unknown[]) => console.error(...args.map((a) => (typeof a === 'object' ? redactSensitive(a) : sanitizeErrorMessage(a)))),
}
