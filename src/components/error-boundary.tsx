'use client'

import React from 'react'
import { AlertTriangle, RefreshCw, Home, Bug, ShieldCheck, Stethoscope } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { apiFetch } from '@/lib/api'
import { useAuthStore, useNavigationStore } from '@/lib/store'

// ─── Global Error Boundary ─────────────────────────────────────
// Catches unhandled errors in the entire app.
// Shows a recovery UI instead of a blank white screen.

interface ErrorBoundaryProps {
  children: React.ReactNode
  fallback?: React.ReactNode
}

interface ErrorBoundaryState {
  hasError: boolean
  error: Error | null
  errorInfo: React.ErrorInfo | null
}

export class GlobalErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props)
    this.state = { hasError: false, error: null, errorInfo: null }
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('[GlobalErrorBoundary] Uncaught error:', error)
    console.error('[GlobalErrorBoundary] Component stack:', errorInfo.componentStack)
    this.setState({ errorInfo })
  }

  handleReload = () => {
    this.setState({ hasError: false, error: null, errorInfo: null })
    window.location.reload()
  }

  handleGoHome = () => {
    this.setState({ hasError: false, error: null, errorInfo: null })
    // Clear auth state to start fresh
    try {
      localStorage.removeItem('meridian-auth')
    } catch { /* ignore */ }
    window.location.href = '/'
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback

      return (
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-red-50 via-orange-50 to-amber-50 dark:from-digital-blue-950 dark:via-digital-blue-900 dark:to-digital-blue-950 p-4">
          <Card className="w-full max-w-lg">
            <CardHeader className="text-center pb-2">
              <div className="mx-auto mb-3 flex size-14 items-center justify-center rounded-full bg-red-100 dark:bg-red-900/30">
                <AlertTriangle className="size-7 text-red-600 dark:text-red-400" />
              </div>
              <h2 className="text-xl font-bold">Something went wrong</h2>
              <p className="text-sm text-muted-foreground mt-1">
                An unexpected error occurred in the application.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              {process.env.NODE_ENV === 'development' && this.state.error && (
                <details className="rounded-lg border bg-muted/50 p-3">
                  <summary className="cursor-pointer text-sm font-medium flex items-center gap-2">
                    <Bug className="size-4" /> Error Details
                  </summary>
                  <pre className="mt-2 text-xs overflow-auto max-h-48 whitespace-pre-wrap break-words text-destructive">
                    {this.state.error.message}
                    {this.state.errorInfo?.componentStack}
                  </pre>
                </details>
              )}
              <div className="flex gap-3">
                <Button onClick={this.handleReload} className="flex-1" variant="default">
                  <RefreshCw className="size-4 mr-2" />
                  Reload Page
                </Button>
                <Button onClick={this.handleGoHome} className="flex-1" variant="outline">
                  <Home className="size-4 mr-2" />
                  Go Home
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )
    }

    return this.props.children
  }
}

// ─── Module Error Boundary ─────────────────────────────────────
// Catches errors in individual modules (accounting, front-desk, etc.)
// so one broken module doesn't crash the entire app. Every crash is
// reported to POST /api/system/incidents (rate-limited to one report
// per module per 60s) so it lands on Admin → System Health with fix
// suggestions — the same treatment backend failures get.

interface ModuleErrorBoundaryProps {
  moduleId: string
  moduleLabel: string
  /** When this key changes, the error boundary resets automatically.
   *  Use the active propertyId so errors don't persist across property switches. */
  resetKey?: string
  children: React.ReactNode
}

interface ModuleErrorBoundaryState {
  hasError: boolean
  error: Error | null
  reported: boolean
}

/** module-scoped crash report throttle — one report / module / 60s */
const CRASH_REPORT_AT = new Map<string, number>()

function reportModuleCrash(moduleId: string, error: Error, componentStack: string | null): void {
  if (typeof window === 'undefined') return
  const last = CRASH_REPORT_AT.get(moduleId) ?? 0
  if (Date.now() - last < 60_000) return // already reported this module recently
  CRASH_REPORT_AT.set(moduleId, Date.now())

  void apiFetch('/api/system/incidents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      moduleKey: moduleId,
      component: 'frontend',
      error: error.message || 'Unknown render error',
      stack: componentStack ?? undefined,
      userAgent: navigator.userAgent.slice(0, 200),
    }),
  }).catch(() => {
    /* fire-and-forget: a failed crash report must never mask the crash */
  })
}

export class ModuleErrorBoundary extends React.Component<ModuleErrorBoundaryProps, ModuleErrorBoundaryState> {
  constructor(props: ModuleErrorBoundaryProps) {
    super(props)
    this.state = { hasError: false, error: null, reported: false }
  }

  static getDerivedStateFromError(error: Error): Partial<ModuleErrorBoundaryState> {
    return { hasError: true, error }
  }

  // Reset error state when resetKey changes (e.g., property switch)
  componentDidUpdate(prevProps: ModuleErrorBoundaryProps) {
    if (this.state.hasError && this.props.resetKey !== prevProps.resetKey) {
      this.setState({ hasError: false, error: null, reported: false })
    }
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error(`[ModuleErrorBoundary] Error in module "${this.props.moduleId}":`, error)
    // Don't log full stack in production for security
    if (process.env.NODE_ENV !== 'production') {
      console.error('[ModuleErrorBoundary] Stack:', errorInfo.componentStack)
    }
    // report the browser crash to the incident stream (throttled,
    // fire-and-forget — appears on Admin → System Health)
    if (!this.state.reported) {
      reportModuleCrash(this.props.moduleId, error, errorInfo.componentStack)
      this.setState({ reported: true })
    }
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null, reported: false })
  }

  handleOpenSystemHealth = () => {
    const nav = useNavigationStore.getState()
    nav.setActiveModule('admin')
    nav.setActiveSubModule('system-health')
  }

  render() {
    if (this.state.hasError) {
      const role = useAuthStore.getState().user?.role
      const isAdminish = role === 'admin' || role === 'gm' || role === 'manager'
      return (
        <div className="flex flex-1 items-center justify-center p-6">
          <Card className="w-full max-w-md">
            <CardHeader className="text-center pb-2">
              <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-900/30">
                <AlertTriangle className="size-6 text-amber-600 dark:text-amber-400" />
              </div>
              <h3 className="font-semibold text-lg">{this.props.moduleLabel} hit an error</h3>
              <p className="text-sm text-muted-foreground mt-1">
                The <strong>{this.props.moduleLabel}</strong> module stopped responding safely and was
                contained here.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 dark:border-emerald-900/60 dark:bg-emerald-950/30 p-3">
                <ShieldCheck className="size-4 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                <p className="text-xs text-emerald-800 dark:text-emerald-300">
                  Every other module keeps working — switch to Front Desk, POS, Housekeeping or any
                  other section from the sidebar. This error affects only {this.props.moduleLabel}.
                </p>
              </div>
              {this.state.error && (
                <details className="rounded-lg border bg-muted/50 p-3 text-left">
                  <summary className="cursor-pointer text-xs font-medium">
                    Technical Details
                  </summary>
                  <pre className="mt-2 text-xs overflow-auto max-h-32 whitespace-pre-wrap break-words text-destructive">
                    {this.state.error.message.slice(0, 500)}
                  </pre>
                </details>
              )}
              <div className="flex flex-col sm:flex-row gap-2">
                <Button onClick={this.handleRetry} variant="default" size="sm" className="flex-1">
                  <RefreshCw className="size-4 mr-2" />
                  Retry {this.props.moduleLabel}
                </Button>
                {isAdminish && (
                  <Button onClick={this.handleOpenSystemHealth} variant="outline" size="sm" className="flex-1">
                    <Stethoscope className="size-4 mr-2" />
                    System Health
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )
    }

    return this.props.children
  }
}
