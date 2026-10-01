'use client'

import * as React from 'react'
import {
  Building2,
  Loader2,
  Eye,
  EyeOff,
  Mail,
  Lock,
  User,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  LogIn,
  Timer,
  Database,
  Shield,
  ShieldCheck,
  Fingerprint,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react'
import { useAuthStore, useSettingsStore, usePropertyStore } from '@/lib/store'
import { setAccessToken, setCsrfToken } from '@/lib/supabase/client'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { InputOTP, InputOTPGroup, InputOTPSlot, InputOTPSeparator } from '@/components/ui/input-otp'
import { AvatarPicker } from '@/components/shared/avatar-picker'

const LOGIN_TIMEOUT_MS = 15_000

function formatSeconds(secs: number): string {
  const m = Math.floor(secs / 60)
  const s = secs % 60
  return m > 0 ? `${m}m ${s}s` : `${s}s`
}

type AuthView = 'signin' | 'signup' | 'forgot' | 'reset' | 'two-factor'

export function LoginPage() {
  const { isAuthenticated } = useAuthStore()
  const { settings } = useSettingsStore()
  const { activeProperty } = usePropertyStore()

  const [view, setView] = React.useState<AuthView>('signin')
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState('')

  // Sign In
  const [email, setEmail] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [showPassword, setShowPassword] = React.useState(false)

  // Sign Up
  const [firstName, setFirstName] = React.useState('')
  const [lastName, setLastName] = React.useState('')
  const [signUpEmail, setSignUpEmail] = React.useState('')
  const [signUpPassword, setSignUpPassword] = React.useState('')
  const [confirmPassword, setConfirmPassword] = React.useState('')
  const [showSignUpPassword, setShowSignUpPassword] = React.useState(false)
  const [signUpSuccess, setSignUpSuccess] = React.useState(false)
  const [selectedGender, setSelectedGender] = React.useState<'male' | 'female'>('male')
  const [selectedAvatar, setSelectedAvatar] = React.useState('/avatars/boy.png')

  // Forgot Password
  const [forgotEmail, setForgotEmail] = React.useState('')
  const [forgotLoading, setForgotLoading] = React.useState(false)
  const [forgotSuccess, setForgotSuccess] = React.useState(false)
  const [forgotError, setForgotError] = React.useState('')

  // Reset Password
  const [resetToken, setResetToken] = React.useState('')
  const [newPassword, setNewPassword] = React.useState('')
  const [confirmNewPassword, setConfirmNewPassword] = React.useState('')
  const [showNewPassword, setShowNewPassword] = React.useState(false)
  const [resetLoading, setResetLoading] = React.useState(false)
  const [resetSuccess, setResetSuccess] = React.useState(false)
  const [resetError, setResetError] = React.useState('')

  // Remember Me
  const [rememberMe, setRememberMe] = React.useState(false)

  // Two-Factor Authentication
  const [twoFactorToken, setTwoFactorToken] = React.useState('')
  const [twoFactorCode, setTwoFactorCode] = React.useState('')
  const [twoFactorLoading, setTwoFactorLoading] = React.useState(false)
  const [twoFactorError, setTwoFactorError] = React.useState('')
  const [useBackupCode, setUseBackupCode] = React.useState(false)
  const [backupCode, setBackupCode] = React.useState('')

  // OAuth loading state
  const [oauthLoading, setOauthLoading] = React.useState<string | null>(null)

  // Rate limit countdown
  const [rateLimitSeconds, setRateLimitSeconds] = React.useState(0)
  const [dbEmptyHint, setDbEmptyHint] = React.useState('')
  const [lockoutWarning, setLockoutWarning] = React.useState('')

  // Countdown timer for rate-limited logins
  React.useEffect(() => {
    if (rateLimitSeconds <= 0) return
    const timer = setInterval(() => {
      setRateLimitSeconds(prev => {
        if (prev <= 1) {
          clearInterval(timer)
          setError('')
          return 0
        }
        return prev - 1
      })
    }, 1000)
    return () => clearInterval(timer)
  }, [rateLimitSeconds])

  // Load remembered email on mount
  React.useEffect(() => {
    try {
      const remembered = localStorage.getItem('pms_remembered_email')
      if (remembered) {
        setEmail(remembered)
        setRememberMe(true)
      }
    } catch {}
  }, [])

  React.useEffect(() => () => setLoading(false), [])

  // No router.push needed here — page.tsx watches isAuthenticated via zustand
  // and will re-render to show AppShell when it flips to true.
  // Calling router.push('/') while already on '/' can cause a soft re-mount
  // that resets dynamic-import state (loginModule / appShellModule).

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.trim()) { setError('Please enter your email'); return }
    if (!password) { setError('Please enter your password'); return }

    setLoading(true)
    setError('')
    setRateLimitSeconds(0)
    setDbEmptyHint('')

    // Use AbortController for proper cancellation
    const controller = new AbortController()
    const timeoutId = setTimeout(() => {
      controller.abort()
      setLoading(false)
      setError('Login timed out. Please check your connection and try again.')
    }, LOGIN_TIMEOUT_MS)

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
        signal: controller.signal,
      })

      clearTimeout(timeoutId)

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))

        // Rate limited (429) — start countdown
        if (res.status === 429 && data.retryAfter) {
          setRateLimitSeconds(data.retryAfter)
          setError(`Too many login attempts. Try again in ${formatSeconds(data.retryAfter)}.`)
          setLoading(false)
          return
        }

        // DB empty (first-time setup)
        if (data.code === 'DB_EMPTY') {
          setDbEmptyHint(data.hint || 'Run POST /api/db-setup to seed users.')
          setError(data.error || 'No user accounts found.')
          setLoading(false)
          return
        }

        // Service unavailable (503) — auto-retry with exponential backoff
        if (res.status === 503) {
          const isDbUnreachable = data.code === 'DB_UNREACHABLE'
          const isDbNotConfigured = data.code === 'DB_NOT_CONFIGURED'
          const isDbSchemaError = data.code === 'DB_SCHEMA_ERROR'

          // DB not configured at all — no point retrying
          if (isDbNotConfigured) {
            setError('Database is not configured. Please set DATABASE_URL and redeploy.')
            setDbEmptyHint(data.detail || 'Contact the administrator to set up the database connection.')
            setLoading(false)
            return
          }

          // Schema error — auto-fix in progress, retry once
          if (isDbSchemaError) {
            setError('Database schema is being updated. Please wait...')
            setTimeout(async () => {
              try {
                const retryRes = await fetch('/api/auth/login', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
                  signal: AbortSignal.timeout(15_000),
                })
                if (retryRes.ok) {
                  const retryData = await retryRes.json()
                  setAccessToken(retryData.accessToken)
                  if (retryData.csrfToken) setCsrfToken(retryData.csrfToken)
                  if (retryData.user) useAuthStore.getState().login(retryData.user, retryData.accessToken)
                  setError('')
                } else {
                  const retryErr = await retryRes.json().catch(() => ({}))
                  setError(retryErr.error || 'Setup in progress. Please try again shortly.')
                }
              } catch {
                setError('Connection issue during retry. Please try again.')
              }
              setLoading(false)
            }, 5000)
            return
          }

          // DB unreachable — retry up to 3 times with backoff
          let lastError = data.error || 'Server temporarily unavailable.'
          for (let attempt = 1; attempt <= 3; attempt++) {
            const delay = attempt * 3000
            setError(`Database is starting up. Retrying in ${delay / 1000}s... (attempt ${attempt}/3)`)
            await new Promise(r => setTimeout(r, delay))
            try {
              const retryRes = await fetch('/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
                signal: AbortSignal.timeout(15_000),
              })
              if (retryRes.ok) {
                const retryData = await retryRes.json()
                setAccessToken(retryData.accessToken)
                if (retryData.csrfToken) setCsrfToken(retryData.csrfToken)
                if (retryData.user) useAuthStore.getState().login(retryData.user, retryData.accessToken)
                setError('')
                return
              }
              const retryErr = await retryRes.json().catch(() => ({}))
              lastError = retryErr.error || 'Login failed.'
              // If no longer 503, stop retrying
              if (retryRes.status !== 503) break
            } catch {
              lastError = 'Connection issue. Please check your network.'
            }
          }
          setError(lastError)
          setLoading(false)
          return
        }

        setError(data.error || 'Login failed')
        setLoading(false)
        return
      }

      const data = await res.json()

      // Check if 2FA is required
      if (data.requiresTwoFactor) {
        setTwoFactorToken(data.twoFactorToken || '')
        setView('two-factor')
        setLoading(false)
        return
      }

      // Handle Remember Me
      if (rememberMe) {
        try { localStorage.setItem('pms_remembered_email', email.trim().toLowerCase()) } catch {}
      } else {
        try { localStorage.removeItem('pms_remembered_email') } catch {}
      }

      // Store access token and CSRF token
      setAccessToken(data.accessToken)
      if (data.csrfToken) setCsrfToken(data.csrfToken)

      // Update auth store
      if (data.user) {
        useAuthStore.getState().login(data.user, data.accessToken)
      }

      // Do NOT call router.push('/') — we're already on '/' (the only route).
      // The zustand isAuthenticated change will trigger page.tsx to re-render
      // and swap from LoginPage to AppShell automatically.
      // DashboardModule will fire its own React Query calls (sequentially)
      // when it mounts — no pre-warming needed.
    } catch (err) {
      clearTimeout(timeoutId)
      if (err instanceof DOMException && err.name === 'AbortError') {
        // Timeout already handled above
        return
      }
      setError(err instanceof Error ? err.message : 'Login failed')
      setLoading(false)
    }
  }

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (!firstName.trim() || !lastName.trim()) {
      setError('First name and last name are required')
      return
    }
    if (!signUpEmail.trim()) {
      setError('Please enter your email')
      return
    }
    if (signUpPassword.length < 8) {
      setError('Password must be at least 8 characters')
      return
    }
    if (signUpPassword !== confirmPassword) {
      setError('Passwords do not match')
      return
    }

    setLoading(true)
    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          email: signUpEmail.trim().toLowerCase(),
          password: signUpPassword,
          avatarUrl: selectedAvatar,
          gender: selectedGender,
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setLoading(false)
        setError(data.error || 'Sign up failed')
        return
      }

      setLoading(false)
      setSignUpSuccess(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign up failed')
      setLoading(false)
    }
  }

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!forgotEmail.trim()) {
      setForgotError('Please enter your email address')
      return
    }

    setForgotLoading(true)
    setForgotError('')
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: forgotEmail.trim().toLowerCase() }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setForgotError(data.error || 'Something went wrong')
        setForgotLoading(false)
        return
      }

      const data = await res.json()
      setForgotLoading(false)

      // If we got a token back, move directly to reset form
      if (data.token) {
        setResetToken(data.token)
        setView('reset')
      } else {
        setForgotSuccess(true)
      }
    } catch {
      setForgotError('Something went wrong. Please try again.')
      setForgotLoading(false)
    }
  }

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setResetError('')

    if (!newPassword) {
      setResetError('Please enter a new password')
      return
    }
    if (newPassword.length < 8) {
      setResetError('Password must be at least 8 characters')
      return
    }
    if (newPassword !== confirmNewPassword) {
      setResetError('Passwords do not match')
      return
    }

    setResetLoading(true)
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: resetToken, newPassword }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setResetError(data.error || 'Failed to reset password')
        setResetLoading(false)
        return
      }

      setResetLoading(false)
      setResetSuccess(true)
    } catch {
      setResetError('Something went wrong. Please try again.')
      setResetLoading(false)
    }
  }

  // OAuth handlers
  const handleOAuthLogin = async (provider: string) => {
    setOauthLoading(provider)
    setError('')
    try {
      const res = await fetch('/api/auth/oauth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (data.error === 'OAUTH_NOT_CONFIGURED') {
          // Show a friendly message — for demo, auto-login with demo account
          setError(`${provider} OAuth is not configured. Use email/password or demo credentials.`)
        } else {
          setError(data.message || `${provider} login failed`)
        }
      }
    } catch {
      setError(`Could not connect to ${provider}. Please try again.`)
    }
    setOauthLoading(null)
  }

  // 2FA verification handler
  const handleVerify2FA = async (e: React.FormEvent) => {
    e.preventDefault()
    const code = useBackupCode ? backupCode : twoFactorCode
    if (!code || code.length < 6) {
      setTwoFactorError('Please enter a valid 6-digit code')
      return
    }

    setTwoFactorLoading(true)
    setTwoFactorError('')
    try {
      const res = await fetch('/api/auth/verify-2fa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: twoFactorToken, code, isBackup: useBackupCode }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setTwoFactorError(data.error || 'Invalid verification code')
        setTwoFactorLoading(false)
        return
      }

      const data = await res.json()
      if (data.verified) {
        // Handle Remember Me after 2FA success
        if (rememberMe) {
          try { localStorage.setItem('pms_remembered_email', email.trim().toLowerCase()) } catch {}
        } else {
          try { localStorage.removeItem('pms_remembered_email') } catch {}
        }

        setAccessToken(data.accessToken)
        if (data.csrfToken) setCsrfToken(data.csrfToken)
        if (data.user) useAuthStore.getState().login(data.user, data.accessToken)
      } else {
        setTwoFactorError(data.message || 'Invalid verification code')
      }
    } catch {
      setTwoFactorError('Verification failed. Please try again.')
    }
    setTwoFactorLoading(false)
  }

  // Password strength calculator
  const getPasswordStrength = (pwd: string): { score: number; label: string; color: string } => {
    if (!pwd) return { score: 0, label: '', color: '' }
    let score = 0
    if (pwd.length >= 8) score++
    if (/[a-z]/.test(pwd)) score++
    if (/[A-Z]/.test(pwd)) score++
    if (/[0-9]/.test(pwd)) score++
    if (/[^a-zA-Z0-9]/.test(pwd)) score++

    const levels = [
      { label: 'Very weak', color: 'bg-red-500' },
      { label: 'Weak', color: 'bg-red-500' },
      { label: 'Fair', color: 'bg-orange-500' },
      { label: 'Good', color: 'bg-yellow-500' },
      { label: 'Strong', color: 'bg-green-500' },
      { label: 'Very strong', color: 'bg-green-600' },
    ]
    const level = levels[Math.min(score, 5)]
    return { score, label: level.label, color: level.color }
  }

  const hotelName = activeProperty.name || 'Meridian Hotel'
  const stars = settings.starRating || 5

  const goBackToSignIn = () => {
    setView('signin')
    setError('')
    setForgotSuccess(false)
    setForgotError('')
    setResetSuccess(false)
    setResetError('')
    setResetToken('')
    setNewPassword('')
    setConfirmNewPassword('')
    setTwoFactorCode('')
    setTwoFactorError('')
    setUseBackupCode(false)
    setBackupCode('')
  }

  // ─── Sign In View ───────────────────────────────────────────
  if (view === 'signin') {
    return (
      <div className="min-h-screen flex flex-col items-center bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50 dark:from-gray-950 dark:via-gray-900 dark:to-gray-950 p-4 overflow-y-auto">
        <div className="my-auto w-full max-w-md space-y-6">
          {/* Branding */}
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="flex size-16 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500 to-amber-700 text-white shadow-lg shadow-amber-500/25">
              <Building2 className="size-8" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">{hotelName}</h1>
              <div className="flex items-center justify-center gap-1 mt-1">
                {Array.from({ length: stars }).map((_, i) => (
                  <Star key={i} className="size-3.5 fill-amber-400 text-amber-400" />
                ))}
              </div>
              <p className="text-sm text-muted-foreground mt-1">Property Management System</p>
            </div>
          </div>

          {/* Login Card */}
          <Card className="border-0 shadow-xl shadow-black/5 dark:shadow-black/20">
            <CardHeader className="pb-2 pt-6 px-6">
              <h2 className="text-lg font-semibold">Welcome back</h2>
              <p className="text-sm text-muted-foreground">Sign in to your account to continue</p>
            </CardHeader>
            <CardContent className="px-6 pb-6">
              <form onSubmit={handleSignIn} className="space-y-4">
                {error && (
                  <div className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 p-3 text-sm text-red-700 dark:text-red-300">
                    <div className="flex items-start gap-2">
                      {rateLimitSeconds > 0 && <Timer className="size-4 mt-0.5 shrink-0" />}
                      {dbEmptyHint ? <Database className="size-4 mt-0.5 shrink-0" /> : null}
                      <div className="flex-1">
                        <p>{rateLimitSeconds > 0 ? `Too many attempts. Try again in ${formatSeconds(rateLimitSeconds)}.` : error}</p>
                        {dbEmptyHint && <p className="mt-1 text-xs opacity-80">{dbEmptyHint}</p>}
                      </div>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="email" className="text-sm font-medium">Email</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                    <Input
                      id="email"
                      type="email"
                      placeholder="you@example.com"
                      value={email}
                      onChange={e => { setEmail(e.target.value); setError('') }}
                      className="pl-10 h-11"
                      autoComplete="email"
                      disabled={loading}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="password" className="text-sm font-medium">Password</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                    <Input
                      id="password"
                      type={showPassword ? 'text' : 'password'}
                      placeholder="Enter your password"
                      value={password}
                      onChange={e => { setPassword(e.target.value); setError('') }}
                      className="pl-10 pr-10 h-11"
                      autoComplete="current-password"
                      disabled={loading}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                </div>

                {/* Remember Me + Forgot Password */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="remember"
                      checked={rememberMe}
                      onCheckedChange={(checked) => setRememberMe(checked === true)}
                      className="data-[state=checked]:bg-amber-600 data-[state=checked]:border-amber-600"
                    />
                    <Label htmlFor="remember" className="text-xs text-muted-foreground cursor-pointer select-none">
                      Remember me
                    </Label>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setView('forgot'); setError(''); setForgotEmail(email); setForgotSuccess(false); setForgotError('') }}
                    className="text-xs text-amber-600 hover:text-amber-700 dark:text-amber-400 dark:hover:text-amber-300 font-medium"
                  >
                    Forgot password?
                  </button>
                </div>

                {/* Account Lockout Warning */}
                {rateLimitSeconds > 0 && (
                  <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3">
                    <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
                      <AlertTriangle className="size-4 shrink-0" />
                      <div className="flex-1">
                        <p className="text-sm font-medium">Account temporarily locked</p>
                        <p className="text-xs mt-0.5">
                          Too many failed attempts. Please wait <span className="font-mono font-bold">{formatSeconds(rateLimitSeconds)}</span> before trying again.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => { setView('forgot'); setError(''); setForgotEmail(email); setForgotSuccess(false); setForgotError('') }}
                      className="mt-2 text-xs text-amber-600 hover:text-amber-700 dark:text-amber-400 underline font-medium"
                    >
                      Reset your password instead?
                    </button>
                  </div>
                )}

                <Button
                  type="submit"
                  className="w-full h-11 bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 text-white font-medium"
                  disabled={loading || rateLimitSeconds > 0}
                >
                  {loading ? (
                    <><Loader2 className="size-4 animate-spin mr-2" /> Signing in...</>
                  ) : rateLimitSeconds > 0 ? (
                    <><Timer className="size-4 mr-2" /> Wait {formatSeconds(rateLimitSeconds)}...</>
                  ) : (
                    'Sign in'
                  )}
                </Button>
              </form>

              {/* OAuth Divider */}
              <div className="relative my-4">
                <div className="absolute inset-0 flex items-center">
                  <span className="w-full border-t" />
                </div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-background px-2 text-muted-foreground">Or continue with</span>
                </div>
              </div>

              {/* OAuth Buttons */}
              <div className="grid grid-cols-3 gap-3">
                <Button
                  variant="outline"
                  className="w-full h-10"
                  onClick={() => handleOAuthLogin('google')}
                  disabled={!!oauthLoading}
                >
                  {oauthLoading === 'google' ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <svg className="mr-1.5 h-4 w-4" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <path d="M22.56 12.24c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4"/>
                      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.99 7.79 23 12 23z" fill="#34A853"/>
                      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
                      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.79 1 3.99 3.01 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                    </svg>
                  )}
                  <span className="text-xs">Google</span>
                </Button>
                <Button
                  variant="outline"
                  className="w-full h-10"
                  onClick={() => handleOAuthLogin('github')}
                  disabled={!!oauthLoading}
                >
                  {oauthLoading === 'github' ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <svg className="mr-1.5 h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.146 0 0 1.008-.322 3.301 1.23.957-.266 1.939-.399 2.917-.399 1.978 0 3.958.133 5.935.399 3.293-1.552 3.301-1.23 3.301-1.23.653 1.622.232 2.843.117 3.146.77.84 1.236 1.91 1.236 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/>
                    </svg>
                  )}
                  <span className="text-xs">GitHub</span>
                </Button>
                <Button
                  variant="outline"
                  className="w-full h-10"
                  onClick={() => handleOAuthLogin('microsoft')}
                  disabled={!!oauthLoading}
                >
                  {oauthLoading === 'microsoft' ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <svg className="mr-1.5 h-4 w-4" viewBox="0 0 24 24" fill="none">
                      <rect x="1" y="1" width="10" height="10" fill="#F25022"/>
                      <rect x="13" y="1" width="10" height="10" fill="#7FBA00"/>
                      <rect x="1" y="13" width="10" height="10" fill="#00A4EF"/>
                      <rect x="13" y="13" width="10" height="10" fill="#FFB900"/>
                    </svg>
                  )}
                  <span className="text-xs">Microsoft</span>
                </Button>
              </div>

              {/* Demo credentials hint & quick login */}
              <div className="mt-4 rounded-lg bg-muted/50 border p-3 space-y-2">
                <p className="text-xs text-muted-foreground text-center">
                  <span className="font-medium text-foreground/70">Demo:</span>{' '}
                  <span className="font-mono">admin@meridian.com</span> / <span className="font-mono">admin123</span>
                </p>
                <p className="text-xs text-muted-foreground text-center">
                  2FA code: <span className="font-mono font-bold">123456</span>
                </p>
                <button
                  type="button"
                  onClick={() => { setEmail('admin@meridian.com'); setPassword('admin123'); setError('') }}
                  className="w-full flex items-center justify-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/70 rounded-md py-1.5 px-3 transition-colors"
                >
                  <LogIn className="size-3" />
                  Auto-fill credentials
                </button>
              </div>

              <div className="mt-4 text-center">
                <p className="text-sm text-muted-foreground">
                  Don&apos;t have an account?{' '}
                  <button
                    type="button"
                    onClick={() => { setView('signup'); setError(''); setSignUpSuccess(false) }}
                    className="text-amber-600 hover:text-amber-700 dark:text-amber-400 dark:hover:text-amber-300 font-medium"
                  >
                    Create account
                  </button>
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Security Badges Footer */}
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 gap-0.5">
              <Shield className="size-2.5" /> JWT Auth
            </Badge>
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 gap-0.5">
              <ShieldCheck className="size-2.5" /> CSRF Protected
            </Badge>
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 gap-0.5">
              <Timer className="size-2.5" /> Rate Limited
            </Badge>
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 gap-0.5">
              <Lock className="size-2.5" /> BCrypt Encrypted
            </Badge>
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 gap-0.5">
              <RefreshCw className="size-2.5" /> Session Rotation
            </Badge>
          </div>
        </div>
      </div>
    )
  }

  // ─── Two-Factor Authentication View ───────────────────────────
  if (view === 'two-factor') {
    const pwdStrength = getPasswordStrength(signUpPassword)
    void pwdStrength
    return (
      <div className="min-h-screen flex flex-col items-center bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50 dark:from-gray-950 dark:via-gray-900 dark:to-gray-950 p-4 overflow-y-auto">
        <div className="my-auto w-full max-w-md space-y-6">
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="flex size-16 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500 to-amber-700 text-white shadow-lg shadow-amber-500/25">
              <Shield className="size-8" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">Two-Factor Authentication</h1>
              <p className="text-sm text-muted-foreground mt-1">Verify your identity to continue</p>
            </div>
          </div>

          <Card className="border-0 shadow-xl shadow-black/5 dark:shadow-black/20">
            <CardHeader className="pb-2 pt-6 px-6">
              <h2 className="text-lg font-semibold">Verification required</h2>
              <p className="text-sm text-muted-foreground">
                {useBackupCode
                  ? 'Enter one of your backup recovery codes'
                  : 'Enter the 6-digit code from your authenticator app'}
              </p>
            </CardHeader>
            <CardContent className="px-6 pb-6">
              <form onSubmit={handleVerify2FA} className="space-y-4">
                {twoFactorError && (
                  <div className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 p-3 text-sm text-red-700 dark:text-red-300">
                    {twoFactorError}
                  </div>
                )}

                {!useBackupCode ? (
                  <div className="space-y-3">
                    <div className="flex justify-center">
                      <InputOTP
                        maxLength={6}
                        value={twoFactorCode}
                        onChange={setTwoFactorCode}
                      >
                        <InputOTPGroup>
                          <InputOTPSlot index={0} />
                          <InputOTPSlot index={1} />
                          <InputOTPSlot index={2} />
                        </InputOTPGroup>
                        <InputOTPSeparator />
                        <InputOTPGroup>
                          <InputOTPSlot index={3} />
                          <InputOTPSlot index={4} />
                          <InputOTPSlot index={5} />
                        </InputOTPGroup>
                      </InputOTP>
                    </div>
                    <p className="text-xs text-muted-foreground text-center">
                      Open your authenticator app (Google Authenticator, Authy, etc.) and enter the code shown for your account.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <Label htmlFor="backupCode" className="text-sm font-medium">Backup code</Label>
                    <Input
                      id="backupCode"
                      type="text"
                      placeholder="Enter your backup recovery code"
                      value={backupCode}
                      onChange={e => { setBackupCode(e.target.value); setTwoFactorError('') }}
                      className="h-11 font-mono"
                      autoComplete="off"
                      disabled={twoFactorLoading}
                    />
                  </div>
                )}

                <Button
                  type="submit"
                  className="w-full h-11 bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 text-white font-medium"
                  disabled={twoFactorLoading || (!useBackupCode ? twoFactorCode.length < 6 : backupCode.length < 6)}
                >
                  {twoFactorLoading ? (
                    <><Loader2 className="size-4 animate-spin mr-2" /> Verifying...</>
                  ) : (
                    'Verify'
                  )}
                </Button>
              </form>

              <div className="mt-4 space-y-2 text-center">
                <button
                  type="button"
                  onClick={() => { setUseBackupCode(!useBackupCode); setTwoFactorError('') }}
                  className="text-xs text-amber-600 hover:text-amber-700 dark:text-amber-400 dark:hover:text-amber-300 font-medium"
                >
                  {useBackupCode ? 'Use authenticator code instead' : 'Use backup code instead'}
                </button>
                <br />
                <button
                  type="button"
                  onClick={goBackToSignIn}
                  className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                >
                  <ArrowLeft className="size-3" />
                  Back to sign in
                </button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    )
  }

  // ─── Sign Up View ───────────────────────────────────────────
  if (view === 'signup') {
    if (signUpSuccess) {
      return (
        <div className="min-h-screen flex flex-col items-center bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50 dark:from-gray-950 dark:via-gray-900 dark:to-gray-950 p-4 overflow-y-auto">
          <div className="my-auto w-full max-w-md">
            <Card className="border-0 shadow-xl shadow-black/5">
              <CardContent className="pt-8 pb-8 text-center space-y-4">
                <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-green-100 dark:bg-green-900/30">
                  <CheckCircle2 className="size-8 text-green-600 dark:text-green-400" />
                </div>
                <div>
                  <h2 className="text-xl font-semibold">Account created!</h2>
                  <p className="text-sm text-muted-foreground mt-2">
                    Your account has been created successfully. You can now sign in with your credentials.
                  </p>
                </div>
                <Button
                  onClick={() => { setView('signin'); setSignUpSuccess(false); setError('') }}
                  className="mt-4"
                  variant="outline"
                >
                  <ArrowLeft className="size-4 mr-2" />
                  Back to sign in
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      )
    }

    return (
      <div className="min-h-screen flex flex-col items-center bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50 dark:from-gray-950 dark:via-gray-900 dark:to-gray-950 p-4 overflow-y-auto">
        <div className="my-auto w-full max-w-md space-y-6">
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="flex size-16 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500 to-amber-700 text-white shadow-lg shadow-amber-500/25">
              <Building2 className="size-8" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">{hotelName}</h1>
              <p className="text-sm text-muted-foreground mt-1">Create your account</p>
            </div>
          </div>

          <Card className="border-0 shadow-xl shadow-black/5 dark:shadow-black/20">
            <CardHeader className="pb-2 pt-6 px-6">
              <h2 className="text-lg font-semibold">Sign up</h2>
              <p className="text-sm text-muted-foreground">Fill in your details to get started</p>
            </CardHeader>
            <CardContent className="px-6 pb-6">
              <form onSubmit={handleSignUp} className="space-y-4">
                {error && (
                  <div className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 p-3 text-sm text-red-700 dark:text-red-300">
                    {error}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="firstName" className="text-sm font-medium">First name</Label>
                    <div className="relative">
                      <User className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                      <Input
                        id="firstName"
                        placeholder="First name"
                        value={firstName}
                        onChange={e => { setFirstName(e.target.value); setError('') }}
                        className="pl-10 h-11"
                        disabled={loading}
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="lastName" className="text-sm font-medium">Last name</Label>
                    <Input
                      id="lastName"
                      placeholder="Last name"
                      value={lastName}
                      onChange={e => { setLastName(e.target.value); setError('') }}
                      className="h-11"
                      disabled={loading}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-sm font-medium">Gender</Label>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => { setSelectedGender('male'); setSelectedAvatar('/avatars/boy.png') }}
                      className={
                        'flex items-center justify-center gap-2 rounded-lg border-2 px-4 py-2.5 text-sm font-medium transition-all '
                        + (selectedGender === 'male'
                          ? 'border-amber-500 bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-300'
                          : 'border-muted hover:border-amber-300 text-muted-foreground hover:text-foreground')
                      }
                    >
                      <img src="/avatars/boy.png" alt="" className="size-6 rounded-full" />
                      Male
                    </button>
                    <button
                      type="button"
                      onClick={() => { setSelectedGender('female'); setSelectedAvatar('/avatars/girl.png') }}
                      className={
                        'flex items-center justify-center gap-2 rounded-lg border-2 px-4 py-2.5 text-sm font-medium transition-all '
                        + (selectedGender === 'female'
                          ? 'border-pink-500 bg-pink-50 text-pink-700 dark:bg-pink-950/30 dark:text-pink-300'
                          : 'border-muted hover:border-pink-300 text-muted-foreground hover:text-foreground')
                      }
                    >
                      <img src="/avatars/girl.png" alt="" className="size-6 rounded-full" />
                      Female
                    </button>
                  </div>
                </div>

                <AvatarPicker
                  value={selectedAvatar}
                  onChange={setSelectedAvatar}
                  label="Choose your avatar"
                />

                <div className="space-y-2">
                  <Label htmlFor="signupEmail" className="text-sm font-medium">Email</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                    <Input
                      id="signupEmail"
                      type="email"
                      placeholder="you@example.com"
                      value={signUpEmail}
                      onChange={e => { setSignUpEmail(e.target.value); setError('') }}
                      className="pl-10 h-11"
                      autoComplete="email"
                      disabled={loading}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="signupPassword" className="text-sm font-medium">Password</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                    <Input
                      id="signupPassword"
                      type={showSignUpPassword ? 'text' : 'password'}
                      placeholder="Min. 8 characters"
                      value={signUpPassword}
                      onChange={e => { setSignUpPassword(e.target.value); setError('') }}
                      className="pl-10 pr-10 h-11"
                      autoComplete="new-password"
                      disabled={loading}
                    />
                    <button
                      type="button"
                      onClick={() => setShowSignUpPassword(!showSignUpPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      {showSignUpPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                  {/* Password Strength Indicator */}
                  {signUpPassword && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${getPasswordStrength(signUpPassword).color}`}
                            style={{ width: `${(getPasswordStrength(signUpPassword).score / 5) * 100}%` }}
                          />
                        </div>
                        <span className="text-xs text-muted-foreground whitespace-nowrap">
                          {getPasswordStrength(signUpPassword).label}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px]">
                        <span className={signUpPassword.length >= 8 ? 'text-green-600 dark:text-green-400' : 'text-muted-foreground'}>
                          {signUpPassword.length >= 8 ? '✓' : '○'} Min. 8 characters
                        </span>
                        <span className={/[a-z]/.test(signUpPassword) ? 'text-green-600 dark:text-green-400' : 'text-muted-foreground'}>
                          {/[a-z]/.test(signUpPassword) ? '✓' : '○'} Lowercase letter
                        </span>
                        <span className={/[A-Z]/.test(signUpPassword) ? 'text-green-600 dark:text-green-400' : 'text-muted-foreground'}>
                          {/[A-Z]/.test(signUpPassword) ? '✓' : '○'} Uppercase letter
                        </span>
                        <span className={/[0-9]/.test(signUpPassword) ? 'text-green-600 dark:text-green-400' : 'text-muted-foreground'}>
                          {/[0-9]/.test(signUpPassword) ? '✓' : '○'} Number
                        </span>
                        <span className={/[^a-zA-Z0-9]/.test(signUpPassword) ? 'text-green-600 dark:text-green-400' : 'text-muted-foreground'}>
                          {/[^a-zA-Z0-9]/.test(signUpPassword) ? '✓' : '○'} Special character
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="confirmPassword" className="text-sm font-medium">Confirm password</Label>
                  <div className="relative">
                    <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                    <Input
                      id="confirmPassword"
                      type={showSignUpPassword ? 'text' : 'password'}
                      placeholder="Re-enter your password"
                      value={confirmPassword}
                      onChange={e => { setConfirmPassword(e.target.value); setError('') }}
                      className="pl-10 h-11"
                      autoComplete="new-password"
                      disabled={loading}
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  className="w-full h-11 bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 text-white font-medium"
                  disabled={loading}
                >
                  {loading ? (
                    <><Loader2 className="size-4 animate-spin mr-2" /> Creating account...</>
                  ) : (
                    'Create account'
                  )}
                </Button>
              </form>

              <div className="mt-6 text-center">
                <p className="text-sm text-muted-foreground">
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => { setView('signin'); setError(''); setSelectedAvatar('/avatars/boy.png'); setSelectedGender('male') }}
                    className="text-amber-600 hover:text-amber-700 dark:text-amber-400 dark:hover:text-amber-300 font-medium"
                  >
                    Sign in
                  </button>
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    )
  }

  // ─── Forgot Password View ────────────────────────────────────
  if (view === 'forgot') {
    if (forgotSuccess) {
      return (
        <div className="min-h-screen flex flex-col items-center bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50 dark:from-gray-950 dark:via-gray-900 dark:to-gray-950 p-4 overflow-y-auto">
          <div className="my-auto w-full max-w-md">
            <Card className="border-0 shadow-xl shadow-black/5">
              <CardContent className="pt-8 pb-8 text-center space-y-4">
                <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-green-100 dark:bg-green-900/30">
                  <CheckCircle2 className="size-8 text-green-600 dark:text-green-400" />
                </div>
                <div>
                  <h2 className="text-xl font-semibold">Check your email</h2>
                  <p className="text-sm text-muted-foreground mt-2">
                    If an account exists with <strong className="text-foreground">{forgotEmail}</strong>, a password reset link has been sent.
                  </p>
                </div>
                <Button
                  onClick={goBackToSignIn}
                  className="mt-4"
                  variant="outline"
                >
                  <ArrowLeft className="size-4 mr-2" />
                  Back to sign in
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      )
    }

    return (
      <div className="min-h-screen flex flex-col items-center bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50 dark:from-gray-950 dark:via-gray-900 dark:to-gray-950 p-4 overflow-y-auto">
        <div className="my-auto w-full max-w-md space-y-6">
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="flex size-16 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500 to-amber-700 text-white shadow-lg shadow-amber-500/25">
              <Building2 className="size-8" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">{hotelName}</h1>
              <p className="text-sm text-muted-foreground mt-1">Reset your password</p>
            </div>
          </div>

          <Card className="border-0 shadow-xl shadow-black/5 dark:shadow-black/20">
            <CardHeader className="pb-2 pt-6 px-6">
              <h2 className="text-lg font-semibold">Forgot password?</h2>
              <p className="text-sm text-muted-foreground">
                Enter your email and we&apos;ll generate a reset token
              </p>
            </CardHeader>
            <CardContent className="px-6 pb-6">
              <form onSubmit={handleForgotPassword} className="space-y-4">
                {forgotError && (
                  <div className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 p-3 text-sm text-red-700 dark:text-red-300">
                    {forgotError}
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="forgotEmail" className="text-sm font-medium">Email address</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                    <Input
                      id="forgotEmail"
                      type="email"
                      placeholder="you@example.com"
                      value={forgotEmail}
                      onChange={e => { setForgotEmail(e.target.value); setForgotError('') }}
                      className="pl-10 h-11"
                      autoComplete="email"
                      disabled={forgotLoading}
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  className="w-full h-11 bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 text-white font-medium"
                  disabled={forgotLoading}
                >
                  {forgotLoading ? (
                    <><Loader2 className="size-4 animate-spin mr-2" /> Generating...</>
                  ) : (
                    'Generate reset token'
                  )}
                </Button>
              </form>

              <div className="mt-6 text-center">
                <button
                  type="button"
                  onClick={goBackToSignIn}
                  className="text-sm text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                >
                  <ArrowLeft className="size-3.5" />
                  Back to sign in
                </button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    )
  }

  // ─── Reset Password View ────────────────────────────────────
  if (view === 'reset') {
    if (resetSuccess) {
      return (
        <div className="min-h-screen flex flex-col items-center bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50 dark:from-gray-950 dark:via-gray-900 dark:to-gray-950 p-4 overflow-y-auto">
          <div className="my-auto w-full max-w-md">
            <Card className="border-0 shadow-xl shadow-black/5">
              <CardContent className="pt-8 pb-8 text-center space-y-4">
                <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-green-100 dark:bg-green-900/30">
                  <CheckCircle2 className="size-8 text-green-600 dark:text-green-400" />
                </div>
                <div>
                  <h2 className="text-xl font-semibold">Password reset!</h2>
                  <p className="text-sm text-muted-foreground mt-2">
                    Your password has been changed successfully. You can now sign in with your new password.
                  </p>
                </div>
                <Button
                  onClick={goBackToSignIn}
                  className="mt-4"
                  variant="outline"
                >
                  <ArrowLeft className="size-4 mr-2" />
                  Back to sign in
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      )
    }

    return (
      <div className="min-h-screen flex flex-col items-center bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50 dark:from-gray-950 dark:via-gray-900 dark:to-gray-950 p-4 overflow-y-auto">
        <div className="my-auto w-full max-w-md space-y-6">
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="flex size-16 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500 to-amber-700 text-white shadow-lg shadow-amber-500/25">
              <Building2 className="size-8" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">{hotelName}</h1>
              <p className="text-sm text-muted-foreground mt-1">Set new password</p>
            </div>
          </div>

          <Card className="border-0 shadow-xl shadow-black/5 dark:shadow-black/20">
            <CardHeader className="pb-2 pt-6 px-6">
              <h2 className="text-lg font-semibold">Choose a new password</h2>
              <p className="text-sm text-muted-foreground">
                Enter your new password below (min. 8 characters)
              </p>
            </CardHeader>
            <CardContent className="px-6 pb-6">
              <form onSubmit={handleResetPassword} className="space-y-4">
                {resetError && (
                  <div className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 p-3 text-sm text-red-700 dark:text-red-300">
                    {resetError}
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="newPassword" className="text-sm font-medium">New password</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                    <Input
                      id="newPassword"
                      type={showNewPassword ? 'text' : 'password'}
                      placeholder="Min. 8 characters"
                      value={newPassword}
                      onChange={e => { setNewPassword(e.target.value); setResetError('') }}
                      className="pl-10 pr-10 h-11"
                      autoComplete="new-password"
                      disabled={resetLoading}
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword(!showNewPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      {showNewPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="confirmNewPassword" className="text-sm font-medium">Confirm new password</Label>
                  <div className="relative">
                    <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                    <Input
                      id="confirmNewPassword"
                      type={showNewPassword ? 'text' : 'password'}
                      placeholder="Re-enter new password"
                      value={confirmNewPassword}
                      onChange={e => { setConfirmNewPassword(e.target.value); setResetError('') }}
                      className="pl-10 h-11"
                      autoComplete="new-password"
                      disabled={resetLoading}
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  className="w-full h-11 bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 text-white font-medium"
                  disabled={resetLoading}
                >
                  {resetLoading ? (
                    <><Loader2 className="size-4 animate-spin mr-2" /> Resetting...</>
                  ) : (
                    'Reset password'
                  )}
                </Button>
              </form>

              <div className="mt-6 text-center">
                <button
                  type="button"
                  onClick={goBackToSignIn}
                  className="text-sm text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                >
                  <ArrowLeft className="size-3.5" />
                  Back to sign in
                </button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    )
  }

  return null
}

function Star({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
    >
      <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
    </svg>
  )
}
