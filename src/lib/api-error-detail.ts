/**
 * api-error-detail.ts — Self-diagnosing API 500s.
 *
 * WHY: generic "Could not load POS data" messages hide the real cause
 * (Prisma P2021/P2022, PostgreSQL 42P01/42703 schema drift, connection
 * failures) from users AND from remote debugging via the browser — the
 * server console is often unreachable (Render free tier, deployed PMS).
 * The frontend (apiFetch → ErrorState/toast) surfaces the `error` field
 * verbatim, so enriching it here makes production failures actionable.
 *
 * Safe for an internal PMS: messages are ANSI-stripped, length-capped and
 * never contain stack traces or query parameters.
 */

/** Error signatures that mean "database schema is out of sync with code" */
const SCHEMA_ERROR_RE =
  /P2021|P2022|P2023|P2024|42P01|42703|does not exist|Unknown (field|argument|table)|no such (table|column)/i

/** Strip ANSI escape codes Prisma sometimes embeds in messages */
function stripAnsi(s: string): string {
  return s.replace(/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g, '')
}

/**
 * Enrich a generic 500 fallback message with the underlying error detail
 * and a concrete remedy hint when the error looks like schema drift.
 *
 * Usage:
 *   return bad(withErrorDetail('Could not load POS data', err), 500)
 */
export function withErrorDetail(fallback: string, err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  const detail = stripAnsi(raw).trim().slice(0, 240)
  if (!detail) return fallback

  const base = `${fallback} — ${detail}`
  if (SCHEMA_ERROR_RE.test(raw)) {
    return (
      `${base} · Fix: the database schema is out of sync with the app — ` +
      `restart/redeploy the server (start-up runs prisma db push + the self-healing sync), ` +
      `then retry.`
    )
  }
  return base
}
