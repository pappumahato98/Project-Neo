/**
 * api-error-detail.ts — Self-diagnosing API errors, safely.
 *
 * WHY: generic "Could not load POS data" messages hide the real cause
 * (Prisma P2021/P2022, PostgreSQL 42P01/42703 schema drift, connection
 * failures) from users AND from remote debugging via the browser — the
 * server console is often unreachable (Render free tier, deployed PMS).
 * The frontend (apiFetch → ErrorState/toast) surfaces the `error` field
 * verbatim, so enriching it here makes production failures actionable.
 *
 * SECURITY: messages are ANSI-stripped, raw SQL statements are redacted to
 * `[query]`, invocation preambles are collapsed to a clean
 * `prisma.<model>.<op>()` form (bundler module identifiers, absolute build
 * paths, schema-qualified SQL and `$n` bind shapes never reach the client)
 * and everything is length-capped. Stack traces and query parameters are
 * never included.
 */

/** Error signatures that mean "database schema is out of sync with code" */
const SCHEMA_ERROR_RE =
  /P2021|P2022|P2023|P2024|42P01|42703|does not exist|Unknown (field|argument|table)|no such (table|column)/i

/** Error signature: Supavisor knows no such tenant — the pooler host in
 *  DATABASE_URL no longer serves this project. Raised BEFORE authentication
 *  when Supabase migrates a project's pooler (aws-0 → aws-1 …), the project
 *  is paused/deleted, or the ref in the user name is mistyped:
 *  `FATAL: (ENOTFOUND) tenant/user postgres.<ref> not found` */
const STALE_POOLER_HOST_RE = /tenant\s*\/\s*user\s+\S+\s+not found/i

/** Error signature: the database host itself does not resolve (typo'd or
 *  decommissioned hostname in DATABASE_URL). Node emits `getaddrinfo
 *  ENOTFOUND <host>` — two tokens, no code word between them. */
const UNRESOLVABLE_DB_HOST_RE = /getaddrinfo\s+ENOTFOUND/i

/** Error signature: a pooler (Supavisor transaction mode, or a session-mode
 *  backend recycle) dropped Prisma's cached named prepared statements —
 *  SQLSTATE 26000. Must be tested BEFORE the schema-drift class: the
 *  message contains "does not exist", but the remedy is pgbouncer=true,
 *  NOT schema repair. */
const PREPARED_STATEMENT_LOST_RE =
  /prepared statement\s+"?\w+"?\s+does not exist|SQLSTATE\s+26000/i

/** Strip ANSI escape codes Prisma sometimes embeds in messages */
function stripAnsi(s: string): string {
  return s.replace(/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g, '')
}

/**
 * Raw SQL statements must NEVER reach the client or the incident log: they
 * reveal table/column names, schema layout, filter values and Prisma
 * internals (the `_count$_all` sub-select shape). Matches what Prisma and
 * the pg/sqlite drivers actually emit, e.g.
 *   SELECT COUNT(*) AS "_count$_all" FROM (SELECT "public"."SystemIncident"."id"
 *     FROM "public"."SystemIncident" WHERE … <> $1 OFFSET $2) AS "sub"
 *   INSERT INTO "PosOrder" (…) VALUES (…) RETURNING "id"
 *
 * Redaction errs on the safe side: a span is only treated as SQL when it
 * starts with a DML/DDL keyword AND a FROM/SET/VALUES… keyword follows AND
 * a SQL tell (quoted identifier, `$n` placeholder, `(*)` or a nested SELECT)
 * appears — plain English that happens to contain "update … from" is left
 * untouched.
 */
const SQL_SPAN_RE = new RegExp(
  String.raw`\b(?:SELECT|INSERT|UPDATE|DELETE|WITH|CREATE|ALTER|DROP|PRAGMA|TRUNCATE|GRANT|MERGE)\b` +
  String.raw`(?=[^\n;]{0,600}?\b(?:FROM|INTO|SET|VALUES|WHERE|JOIN|RETURNING|TABLE|INDEX)\b)` +
  String.raw`(?=[^\n;]{0,600}(?:"[^"\n]{1,64}"|\$\d|\(\*\)|\(\s*SELECT\b))` +
  String.raw`[^\n;]{0,1200}`,
  'gi',
)

/** Continuation lines of a multi-line statement (WHERE "col" = $1 …). */
const SQL_CONTINUATION_RE =
  /^[ \t]*(?:FROM|WHERE|SET|VALUES|INTO|RETURNING|GROUP|ORDER|LIMIT|OFFSET|JOIN|ON|AND)\b[^\n]*(?:"[^"\n]{1,64}"|\$\d)[^\n]*$/gm

function stripSql(s: string): string {
  return s
    .replace(SQL_SPAN_RE, '[query]')
    .replace(SQL_CONTINUATION_RE, '[query]')
}

/**
 * Collapse Prisma's runtime invocation preamble into a clean, build-agnostic
 * `prisma.<model>.<op>()` label — never leak bundler module identifiers
 * (`__TURBOPACK__imported__module__…["db"]`) or absolute build paths
 * (/home/.../.next/server/chunks/...) to the client.
 */
function sanitizeInvocation(message: string): string {
  let m = message
  // `…["db"].outlet.create()` → `prisma.outlet.create()`
  m = m.replace(
    /`[^`]*?\["db"\]\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)/g,
    '`prisma.$1.$2',
  )
  // Any other over-long invocation label → keep only its model.op tail
  m = m.replace(/`([^`]{50,})`/g, (_s, label: string) => {
    const parts = String(label).split('.')
    return '`…' + parts.slice(-2).join('.')
  })
  // "invocation in /abs/path/chunk.js." tail → "invocation"
  m = m.replace(/invocation\s+in\s+[\s\S]*$/, 'invocation')
  // Absolute filesystem paths anywhere else in the message
  m = m.replace(/(?:\/|\\)(?:home|Users|root|app|var|tmp)\S+/g, '[path]')
  return m
}

/**
 * Single choke-point sanitizer for ANY error text that will be sent to a
 * client or persisted for display (API error details, incident records,
 * health snapshots): ANSI codes → raw SQL → invocation preambles → paths,
 * then trimmed and length-capped.
 */
export function sanitizeErrorText(text: string, max = 240): string {
  return sanitizeInvocation(stripSql(stripAnsi(text))).trim().slice(0, max)
}

/** True when the error means the DATABASE_URL host is stale or wrong:
 *  Supavisor "tenant/user … not found" (pooler migration / paused project /
 *  mistyped ref) or a getaddrinfo ENOTFOUND (unresolvable host). */
export function isStaleDbHostError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err)
  return STALE_POOLER_HOST_RE.test(raw) || UNRESOLVABLE_DB_HOST_RE.test(raw)
}

/** One remediation for both host-shaped failures — shared by the API error
 *  enricher, /api/debug and /api/health so every surface says the same thing. */
export const STALE_DB_HOST_FIX =
  'the database host in DATABASE_URL is stale — Supabase migrates poolers ' +
  '(e.g. aws-0 → aws-1) and paused/deleted projects also drop their tenant; copy the current ' +
  'connection string from Supabase Dashboard → Project Settings → Database into the ' +
  'deployment env, then redeploy'

/** Remediation for the prepared-statement class (SQLSTATE 26000) — shared
 *  with /api/debug so the hint and the client-facing fix never drift. */
export const PREPARED_STATEMENT_LOST_FIX =
  "the transaction-mode pooler breaks Prisma's named prepared statements — keep " +
  '?pgbouncer=true on the pooled DATABASE_URL (the app runtime self-heals via ' +
  '@/lib/db-url, but operator scripts read the raw URL — see scripts/lib/db-url.js)'

/**
 * Enrich a generic 500 fallback message with the underlying error detail
 * and a concrete remedy hint when the error looks like schema drift.
 *
 * Usage:
 *   return bad(withErrorDetail('Could not load POS data', err), 500)
 */
export function withErrorDetail(fallback: string, err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  const detail = sanitizeErrorText(raw)
  if (!detail) return fallback

  const base = `${fallback} — ${detail}`
  // Order matters: 26000 contains "does not exist" (schema-drift shape) and
  // both host classes precede everything — most specific remedy first.
  if (isStaleDbHostError(err)) {
    return `${base} · Fix: ${STALE_DB_HOST_FIX}.`
  }
  if (PREPARED_STATEMENT_LOST_RE.test(raw)) {
    return `${base} · Fix: ${PREPARED_STATEMENT_LOST_FIX}.`
  }
  if (SCHEMA_ERROR_RE.test(raw)) {
    return (
      `${base} · Fix: the database schema is out of sync with the app — ` +
      `restart/redeploy the server (start-up runs prisma db push + the self-healing sync), ` +
      `then retry.`
    )
  }
  return base
}

// ─── Status-aware error mapping (client errors ≠ module crashes) ──────

/**
 * Prisma codes that mean the REQUEST was invalid — not that the module
 * crashed. P2024 (pool timeout) is deliberately excluded: it is a
 * server-side availability problem (503).
 */
const PRISMA_CLIENT_CODES = new Set([
  'P2002', 'P2003', 'P2004', 'P2005', 'P2006', 'P2007',
  'P2011', 'P2012', 'P2013', 'P2015', 'P2016', 'P2019', 'P2020', 'P2025', 'P2026',
])

/** Friendly phrasing per client-side Prisma code (user-facing, no internals). */
const PRISMA_CLIENT_HINTS: Record<string, string> = {
  P2002: 'a record with the same unique value already exists',
  P2003: 'the request references a record that does not exist (it may have been deleted by another user)',
  P2004: 'a database constraint rejected the request',
  P2005: 'one of the entered values is invalid',
  P2006: 'one of the entered values is invalid',
  P2011: 'a required field or relation is missing',
  P2012: 'a required value is missing',
  P2013: 'a required value is missing',
  P2016: 'the requested record was not found',
  P2025: 'the record was not found — it may have been changed or deleted by another user',
  P2026: 'the referenced record was not found',
}

export function isPrismaClientError(err: unknown): boolean {
  const code = (err as { code?: unknown })?.code
  return typeof code === 'string' && PRISMA_CLIENT_CODES.has(code)
}

/** Stale/removed property context (thrown by resolvePropertyId). */
export function isPropertyNotFoundError(err: unknown): boolean {
  return (err as { code?: unknown })?.code === 'PROPERTY_NOT_FOUND'
}

export const PROPERTY_NOT_FOUND_MESSAGE =
  'The selected property is no longer available — it may have been removed or the database was reset. ' +
  'Reload the page and select a property again.'

export interface ApiErrorShape {
  message: string
  status: number
}

/**
 * Map an unknown error to (message, status) for API catch blocks:
 *   - stale property context      → 400, actionable re-select message
 *   - Prisma client-side (P2xxx)  → 400, friendly hint, NO internals
 *   - everything else             → 500, sanitized detail (withErrorDetail)
 *
 * Client errors return 400 so the resilience guard treats them as a
 * "request problem", not a module health hit — a bad request must never
 * trip a module's circuit breaker or degrade System Health.
 */
export function apiErrorFrom(fallback: string, err: unknown): ApiErrorShape {
  if (isPropertyNotFoundError(err)) {
    return { message: PROPERTY_NOT_FOUND_MESSAGE, status: 400 }
  }
  if (isPrismaClientError(err)) {
    const code = (err as { code: string }).code
    const hint = PRISMA_CLIENT_HINTS[code] ?? 'the request data is invalid'
    return { message: `${fallback} — ${hint}. Check the entered values and retry.`, status: 400 }
  }
  return { message: withErrorDetail(fallback, err), status: 500 }
}
