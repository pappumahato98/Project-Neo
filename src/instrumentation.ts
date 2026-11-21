/**
 * Next.js Instrumentation — runs once at server startup.
 *
 * EDGE-SAFE SHIM: every piece of initialization in this app needs Node.js
 * APIs (fs, child_process, process.on, Prisma). Following the documented
 * Next.js pattern, all of it lives in ./instrumentation-node and is only
 * imported when the Node.js runtime is active — the Edge build never
 * loads that module, so Node APIs can never leak into Edge compilation.
 */

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { registerNode } = await import('./instrumentation-node')
    await registerNode()
  }
}
