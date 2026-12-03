/**
 * Type declarations for scripts/lib/db-url.js — the canonical
 * pooler-safe DATABASE_URL normalizer (shared by app + operator scripts).
 * See scripts/lib/db-url.js for the full rationale.
 */

export function isPostgresUrl(url: string): boolean

export function isSupabaseUrl(url: string): boolean

export function isSupabasePoolerUrl(url: string): boolean

export function shouldUseSimpleProtocol(url: string): boolean

export function normalizeRuntimeDbUrl(url: string): string

export function normalizeProcessEnvDatabaseUrl(): void
