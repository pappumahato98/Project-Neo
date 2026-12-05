/**
 * Type declarations for scripts/lib/db-host-heal.js — the Supavisor
 * pooler-host family self-heal (shared by app + operator scripts).
 * See scripts/lib/db-host-heal.js for the full rationale.
 */

export type SupavisorProbeVerdict =
  | 'tenant-found'
  | 'tenant-not-found'
  | 'unreachable'
  | 'inconclusive'

export interface SupavisorProbeOptions {
  host: string
  port?: number | string
  username: string
  database?: string
  timeoutMs?: number
}

export interface SupavisorProbeResult {
  verdict: SupavisorProbeVerdict
  message?: string
}

/** Verdict of one heal attempt — safe to log/cache/expose (no secrets). */
export interface DbHostHealResult {
  changed: boolean
  staleDetected: boolean
  fromHost: string | null
  toHost: string | null
  reason: string
  /** Present ONLY when changed — carries credentials; for
   *  process.env rewrites only, never to be logged or cached. */
  url?: string
}

/** Cached per-process heal state on globalThis (getDbHostHealInfo). */
export interface DbHostHealInfo {
  done: boolean
  at: number
  changed: boolean
  staleDetected: boolean
  fromHost: string | null
  toHost: string | null
  reason: string
}

export function parseSupavisorHost(host: string): { family: number; region: string } | null

export function supavisorCandidateHosts(host: string): string[]

export function isTenantNotFoundError(message: string): boolean

export function probeSupavisorTenant(options: SupavisorProbeOptions): Promise<SupavisorProbeResult>

export function healStalePoolerUrl(url: string, options?: { timeoutMs?: number }): Promise<DbHostHealResult>

export function healProcessEnvDatabaseUrl(options?: { timeoutMs?: number }): Promise<DbHostHealInfo>
