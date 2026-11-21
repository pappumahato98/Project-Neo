/**
 * Global API error handler — now a thin alias of the resilience guard.
 *
 * Usage: wrap any route handler with `withApiCatch()`:
 *
 *   export const GET = withApiCatch(async (req) => {
 *     const data = await db.room.findMany()
 *     return NextResponse.json(data)
 *   })
 *
 * The full fault-isolation stack (per-module circuit breaker, telemetry,
 * incident recording with fix points, friendly 503 envelopes) lives in
 * src/lib/resilience/guard.ts — this alias keeps every existing import
 * working while routing through it.
 */

export { withModuleResilience as withApiCatch } from '@/lib/resilience/guard'
