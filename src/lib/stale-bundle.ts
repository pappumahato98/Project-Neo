/**
 * Stale bundle recovery.
 *
 * When the app is redeployed (e.g. Render auto-deploy), the chunk filenames
 * of the new build differ from the ones the user's open browser tab holds.
 * Any lazy-loaded module import from the old tab then 404s, which surfaces
 * as errors like "Failed to fetch dynamically imported module" or
 * "ChunkLoadError". Without recovery this leaves the content area blank or
 * shows a misleading "module not implemented" placeholder.
 *
 * The standard self-healing pattern: detect chunk-load failures and reload
 * the page ONCE so the browser picks up the new bundle.
 */

const RELOAD_FLAG = 'meridian-stale-reload'

/** Patterns that indicate a failed dynamic import / chunk fetch. */
const CHUNK_ERROR_PATTERNS: RegExp[] = [
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /ChunkLoadError/i,
  /Loading chunk \d+ failed/i,
  /Loading CSS chunk \d+ failed/i,
  /error loading chunk/i,
  /Cannot find module '\.\/'/i, // webpack dynamic import miss
]

export function isChunkLoadError(err: unknown): boolean {
  if (!err) return false
  const msg =
    err instanceof Error
      ? `${err.message} ${err.name}`
      : typeof err === 'string'
        ? err
        : ''
  if (!msg) return false
  return CHUNK_ERROR_PATTERNS.some((re) => re.test(msg))
}

/**
 * Reload the page to pick up the freshly deployed bundle.
 * Guarded by sessionStorage so a persistently failing deployment cannot
 * cause a reload loop (one auto-reload per browser session).
 */
export function triggerStaleBundleReload(): boolean {
  if (typeof window === 'undefined') return false
  if (sessionStorage.getItem(RELOAD_FLAG) === '1') return false
  try {
    sessionStorage.setItem(RELOAD_FLAG, '1')
  } catch {
    // sessionStorage unavailable — proceed with reload anyway
  }
  window.location.reload()
  return true
}
