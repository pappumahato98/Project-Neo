/**
 * Supavisor pooler-host family self-heal (stale aws-N pooler hosts).
 *
 * Canonical implementation: scripts/lib/db-host-heal.js (zero-dep
 * CommonJS) — deliberately shared with the plain-Node boot scripts
 * (db-push-force.js, auto-seed.js) so pooler-family migrations are
 * survived identically by the app runtime and the operator tooling.
 *
 * What it prevents: Supabase migrates projects between pooler host
 * families (aws-0-<region> → aws-1-<region> …). The stale host still
 * resolves and accepts TCP, then fails the tenant lookup BEFORE auth:
 * `FATAL: (ENOTFOUND) tenant/user postgres.<ref> not found` — every
 * query dies while the connection "looks" fine. The heal probes the
 * host family with a credential-free startup message (tenant lookup
 * precedes auth) and rewrites process.env.DATABASE_URL to the family
 * that still has the tenant. See scripts/lib/db-host-heal.js.
 */

export {
  parseSupavisorHost,
  supavisorCandidateHosts,
  isTenantNotFoundError,
  probeSupavisorTenant,
  healStalePoolerUrl,
  healProcessEnvDatabaseUrl,
} from '../../scripts/lib/db-host-heal'

import type { DbHostHealInfo } from '../../scripts/lib/db-host-heal'

export type { DbHostHealInfo, DbHostHealResult, SupavisorProbeResult, SupavisorProbeVerdict } from '../../scripts/lib/db-host-heal'

/**
 * Per-process heal verdict (from globalThis) — safe to expose on
 * diagnostics surfaces: hosts and reason only, never the URL.
 * Null until healProcessEnvDatabaseUrl() has run in this process.
 */
export function getDbHostHealInfo(): DbHostHealInfo | null {
  const g = globalThis as unknown as { __dbHostHeal?: DbHostHealInfo }
  return g.__dbHostHeal ?? null
}
