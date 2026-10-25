'use client'

/**
 * Global stale-bundle safety net.
 *
 * Mounted once in Providers. Listens for window "error" and
 * "unhandledrejection" events; when one matches a chunk/dynamic-import
 * failure (the classic symptom of an open tab surviving a redeploy),
 * it reloads the page once so the new bundle is fetched.
 */

import { useEffect } from 'react'
import { toast } from 'sonner'
import { isChunkLoadError, triggerStaleBundleReload } from '@/lib/stale-bundle'

export function StaleBundleRecovery() {
  useEffect(() => {
    const recover = () => {
      const reloaded = triggerStaleBundleReload()
      if (!reloaded) {
        // Already auto-reloaded once this session — don't loop, tell the user
        toast.error('A new version is available', {
          description: 'Please hard-refresh the page (Ctrl/Cmd + Shift + R).',
          duration: 10000,
        })
      }
    }

    const onError = (e: ErrorEvent) => {
      if (isChunkLoadError(e.error) || isChunkLoadError(e.message)) recover()
    }
    const onRejection = (e: PromiseRejectionEvent) => {
      if (isChunkLoadError(e.reason)) recover()
    }

    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    return () => {
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [])

  return null
}
