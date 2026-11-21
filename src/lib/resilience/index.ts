/**
 * Resilience layer — microservice-style fault isolation for every module.
 *
 * Public surface (see individual files for details):
 *   · withModuleResilience(handler)  — guard for API routes  (guard.ts)
 *   · quickHealth() / runDiagnostics() — health reports       (health.ts)
 *   · recordIncident() / listIncidents() — incident stream    (incidents.ts)
 *   · getAllModuleHealth()           — live module telemetry   (registry.ts)
 *   · getBreaker(moduleKey)          — per-module breaker      (circuit-breaker.ts)
 *   · RESILIENCE_MODULES             — the module catalog      (modules.ts)
 */

export * from './modules'
export * from './circuit-breaker'
export * from './registry'
export * from './incidents'
export * from './guard'
export * from './health'
