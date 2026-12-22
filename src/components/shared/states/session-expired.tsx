'use client'

import React from 'react'
import { LogIn } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useAuthStore } from '@/lib/store'

/**
 * ⑧ Session Expired State — a global modal that replaces the old silent
 * logout on 401. `lib/api.ts` dispatches `meridian:session-expired` after a
 * failed token refresh; this dialog (mounted once in Providers) intercepts
 * it and gives the user a clear explanation + countdown, instead of the app
 * mysteriously snapping back to the login page mid-action.
 *
 * **Behavior:**
 *  - Opens on the `meridian:session-expired` window event (deduped).
 *  - 15s countdown → auto redirect to sign-in.
 *  - "Sign in again" → immediate redirect.
 *  - Guards against double-logout races.
 *
 * **Accessibility:** Dialog with role=alertdialog semantics (shadcn), the
 * countdown is aria-live="off" (announced at open, not every tick).
 *
 * This component is self-contained — just render it once: <SessionExpiredDialog />
 */

const REDIRECT_SECONDS = 15
const EVENT = 'meridian:session-expired'
// window flag so api.ts can dedupe events while the dialog is visible
const FLAG = '__meridianSessionExpiredPending'

export function SessionExpiredDialog() {
  const [open, setOpen] = React.useState(false)
  const [seconds, setSeconds] = React.useState(REDIRECT_SECONDS)
  const [reason, setReason] = React.useState<string | null>(null)
  const redirecting = React.useRef(false)

  const goToLogin = React.useCallback(() => {
    if (redirecting.current) return
    redirecting.current = true
    try {
      // Clear auth state so the login page renders fresh
      const store = useAuthStore.getState()
      if (store.isAuthenticated) store.logout()
      import('@/lib/supabase/client').then(({ setAccessToken, setCsrfToken }) => {
        setAccessToken(null)
        setCsrfToken(null)
      }).catch(() => {})
    } finally {
      window.location.href = '/'
    }
  }, [])

  // Listen for the expiry event
  React.useEffect(() => {
    const onExpired = (event: Event) => {
      // GUARD — a session can only expire if one existed. Unauthenticated
      // visitors (login page, post-logout) never had a session: a stray
      // 401-driven event here must NOT lock the login form behind this
      // non-dismissible modal. (lib/api.ts already skips announcing, this
      // is the defensive backstop for any other dispatch path.)
      if (!useAuthStore.getState().isAuthenticated) {
        event.preventDefault()
        return
      }
      // Prefer the explicit event detail; fall back to the reason api.ts
      // stashed on window before dispatching (dedup path).
      const detail = (event as CustomEvent<{ reason?: string }>).detail
      const w = window as unknown as Record<string, unknown>
      const stashed = typeof w.__meridianSessionExpiredReason === 'string'
        ? (w.__meridianSessionExpiredReason as string)
        : null
      setReason(detail?.reason ?? stashed)
      setOpen(true)
      setSeconds(REDIRECT_SECONDS)
    }
    window.addEventListener(EVENT, onExpired)
    return () => window.removeEventListener(EVENT, onExpired)
  }, [])

  // Countdown while open. The interval ONLY decrements state — the redirect
  // lives in the effect below. (goToLogin mutates the global auth store;
  // calling it from inside the setSeconds UPDATER ran that mutation during
  // React's render phase and produced "Cannot update a component while
  // rendering a different component" console errors.)
  React.useEffect(() => {
    if (!open) return
    const id = window.setInterval(() => {
      setSeconds((s) => (s <= 1 ? 0 : s - 1))
    }, 1000)
    return () => window.clearInterval(id)
  }, [open])

  // Redirect once the countdown runs out
  React.useEffect(() => {
    if (open && seconds <= 0) goToLogin()
  }, [open, seconds, goToLogin])

  // Re-arm the dedupe flag when closed without redirecting (edge case)
  React.useEffect(() => {
    if (!open && typeof window !== 'undefined') {
      ;(window as unknown as Record<string, boolean>)[FLAG] = false
    }
  }, [open])

  return (
    <Dialog open={open}>
      <DialogContent
        className="sm:max-w-sm"
        onPointerDownOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
        showCloseButton={false}
      >
        <DialogHeader className="items-center text-center">
          <div className="mx-auto mb-1 flex size-14 items-center justify-center rounded-2xl bg-status-warning text-status-warning-foreground">
            <svg viewBox="0 0 24 24" fill="none" className="size-7" aria-hidden="true">
              <circle cx="12" cy="8.5" r="3.5" className="stroke-current" strokeWidth="2" />
              <path d="M5 20c.8-3.2 3.6-5 7-5s6.2 1.8 7 5" className="stroke-current" strokeWidth="2" strokeLinecap="round" />
              <path d="M4 4l16 16" className="stroke-current" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </div>
          <DialogTitle>Session expired</DialogTitle>
          <DialogDescription>
            {reason
              ? <>{reason} For your security, we signed you out. Sign in again to continue where you left off — any unsaved changes are still on this page.</>
              : <>
                For your security, we signed you out after a period of inactivity.
                Any unsaved changes are still on this page — sign in again to continue where you left off.
              </>}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col gap-2 sm:flex-col">
          <Button className="w-full" onClick={goToLogin}>
            <LogIn className="size-4" aria-hidden="true" />
            Sign in again
          </Button>
          <p className="text-center text-xs text-muted-foreground" aria-live="off">
            Redirecting to sign-in in {seconds}s…
          </p>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Dispatch helper used by lib/api.ts — fires the global event once.
 * `reason` (optional) surfaces the precise expiry cause — e.g. "Your
 * session expired after 30 minutes of inactivity" — in the dialog body.
 * Exported here so tests / other code paths can trigger the same UI.
 */
export function notifySessionExpired(reason?: string) {
  if (typeof window === 'undefined') return
  const w = window as unknown as Record<string, unknown>
  if (reason) {
    w.__meridianSessionExpiredReason = reason
  }
  if (w[FLAG]) return
  w[FLAG] = true
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { reason } }))
}