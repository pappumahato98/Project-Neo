'use client'

/**
 * SessionExpiredDialog — the global Session-Expired state.
 *
 * apiFetch announces 'session-expired' (cancelable) when a 401 survives
 * the silent token refresh. This dialog claims the event, so apiFetch
 * skips its legacy silent logout, and instead presents a clear, secure
 * re-auth flow:
 *
 *   • explains that the session expired for security
 *   • reassures about locally-protected unsaved work
 *   • “Sign in again” → clears auth state securely → back to the login
 *
 * The dialog is intentionally non-dismissible — the only way out is
 * signing in again (or reloading), which keeps the app out of a
 * half-authenticated limbo.
 */

import * as React from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SessionExpiredState } from '@/components/states/ui-states'
import { useUnsavedDraftsCount } from '@/hooks/use-unsaved-drafts'
import { useAuthStore } from '@/lib/store'

interface SessionExpiredEvent extends Event {
  detail: { reason: string }
}

export function SessionExpiredDialog() {
  const [open, setOpen] = React.useState(false)
  const [reason, setReason] = React.useState<string>('Your session expired.')
  const unsaved = useUnsavedDraftsCount()
  const logout = useAuthStore((s) => s.logout)

  React.useEffect(() => {
    const onExpired = (evt: Event) => {
      const detail = (evt as SessionExpiredEvent).detail
      // Claim the event so apiFetch does NOT auto-logout — this dialog
      // owns the transition. (dispatchEvent returns false when claimed.)
      evt.preventDefault()
      if (detail?.reason) setReason(detail.reason)
      setOpen(true)
    }
    window.addEventListener('session-expired', onExpired)
    return () => window.removeEventListener('session-expired', onExpired)
  }, [])

  const handleSignInAgain = React.useCallback(async () => {
    // Securely clear the stale auth state, then land on the login page.
    try {
      const store = useAuthStore.getState()
      if (store.isAuthenticated) store.logout()
      const { setAccessToken, setCsrfToken } = await import('@/lib/supabase/client')
      setAccessToken(null)
      setCsrfToken(null)
    } catch {
      // best effort — the hard navigation below still resets everything
    }
    window.location.href = '/'
  }, [])

  return (
    <Dialog open={open}>
      <DialogContent
        className="max-w-md border-amber-200 sm:rounded-2xl"
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
        showCloseButton={false}
        data-state="session-expired"
      >
        <DialogHeader className="sr-only">
          <DialogTitle>Session expired</DialogTitle>
          <DialogDescription>{reason}</DialogDescription>
        </DialogHeader>
        <SessionExpiredState
          onSignIn={handleSignInAgain}
          unsavedCount={unsaved}
          description={
            <>
              For your security, you&apos;ve been signed out. {reason}
              {unsaved > 0 && (
                <>
                  {' '}
                  Your {unsaved === 1 ? 'draft is' : `${unsaved} drafts are`} saved on this device and will be
                  restored after you sign in.
                </>
              )}
            </>
          }
        />
      </DialogContent>
    </Dialog>
  )
}
