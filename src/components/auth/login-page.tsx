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
const LOCKOUT_STORAGE_KEY = 'pms_auth_lockout'

function formatSeconds(secs: number): string {
  const m = Math.floor(secs / 60)
  const s = secs % 60
  return m > 0 ? `${m}m ${s}s` : `${s}s`
}

interface LockoutPersistData {
  email: string
  failedAttempts: number
  lockoutUntil: number      // timestamp ms
  rateLimitUntil: number    // timestamp ms
}

function readLockoutPersist(): LockoutPersistData | null {
  try {
    const raw = localStorage.getItem(LOCKOUT_STORAGE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as LockoutPersistData
    // Discard if fully expired
    const now = Date.now()
    if (data.lockoutUntil <= now && data.rateLimitUntil <= now && data.failedAttempts === 0) {
      localStorage.removeItem(LOCKOUT_STORAGE_KEY)
      return null
    }
    return data
  } catch {
    return null
  }
}

function writeLockoutPersist(data: LockoutPersistData) {
  try {
    localStorage.setItem(LOCKOUT_STORAGE_KEY, JSON.stringify(data))
  } catch {}
}

function clearLockoutPersist() {
  try {
    localStorage.removeItem(LOCKOUT_STORAGE_KEY)
  } catch {}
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

  // Rate limit countdown
  const [rateLimitSeconds, setRateLimitSeconds] = React.useState(0)
  const [dbEmptyHint, setDbEmptyHint] = React.useState('')
  const [lockoutWarning, setLockoutWarning] = React.useState('')

  // Login attempt tracking (client-side progressive delays)
  const [failedAttempts, setFailedAttempts] = React.useState(0)
  const [lockoutUntil, setLockoutUntil] = React.useState(0) // timestamp
  const [lockdownCountdown, setLockdownCountdown] = React.useState(0) // seconds remaining

  // Track rateLimitUntil timestamp for localStorage persistence
  const rateLimitUntilRef = React.useRef(0)
  // Track which email the lockout belongs to (clear state if user switches email)
  const lockoutEmailRef = React.useRef('')

  // Honeypot field (bot detection)
  const [honeypot, setHoneypot] = React.useState('')

  // Countdown timer for rate-limited logins
  React.useEffect(() => {
    if (rateLimitSeconds <= 0) {
      // Rate limit expired — clear the ref and localStorage
      if (rateLimitUntilRef.current > 0) {
        rateLimitUntilRef.current = 0
        // Only clear persist if no other lockout is active
        if (lockoutUntil <= Date.now() && failedAttempts === 0) {
          clearLockoutPersist()
        }
      }
      return
    }
    // Set the rateLimitUntil timestamp if not already set (new lockout just started)
    if (rateLimitUntilRef.current <= Date.now()) {
      rateLimitUntilRef.current = Date.now() + rateLimitSeconds * 1000
    }
    const timer = setInterval(() => {
      setRateLimitSeconds(prev => {
        if (prev <= 1) {
          clearInterval(timer)
          setError('')
          rateLimitUntilRef.current = 0
          return 0
        }
        return prev - 1
      })
    }, 1000)
    return () => clearInterval(timer)
  }, [rateLimitSeconds])

  // Lockdown countdown timer (client-side lockout)
  React.useEffect(() => {
    if (lockoutUntil <= 0) { setLockdownCountdown(0); return }
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((lockoutUntil - Date.now()) / 1000))
      setLockdownCountdown(remaining)
      if (remaining <= 0) {
        setLockoutUntil(0)
        // Clear persisted lockout when client-side lock expires
        if (rateLimitUntilRef.current <= Date.now() && failedAttempts === 0) {
          clearLockoutPersist()
        }
      }
    }
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [lockoutUntil])

  // Session timeout warning (25 min inactivity → toast)
  React.useEffect(() => {
    if (!isAuthenticated) return
    let timeout: ReturnType<typeof setTimeout>
    const resetTimer = () => {
      clearTimeout(timeout)
      timeout = setTimeout(() => {
        // Show inline warning instead of toast (no sonner import)
        setLockoutWarning('Your session will expire in 5 minutes due to inactivity.')
      }, 25 * 60 * 1000)
    }
    const events = ['mousedown', 'keydown', 'scroll', 'touchstart'] as const
    events.forEach(e => window.addEventListener(e, resetTimer))
    resetTimer()
    return () => {
      clearTimeout(timeout)
      events.forEach(e => window.removeEventListener(e, resetTimer))
    }
  }, [isAuthenticated])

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

  // Restore lockout state from localStorage on mount (survives page refresh)
  React.useEffect(() => {
    const persisted = readLockoutPersist()
    if (!persisted) return

    const now = Date.now()

    // Restore the email if available
    if (persisted.email) {
      setEmail(persisted.email)
      setRememberMe(true)
      lockoutEmailRef.current = persisted.email
    }

    // Restore failed attempts
    if (persisted.failedAttempts > 0) {
      setFailedAttempts(persisted.failedAttempts)
    }

    // Restore rate limit countdown
    if (persisted.rateLimitUntil > now) {
      const remainingSec = Math.ceil((persisted.rateLimitUntil - now) / 1000)
      setRateLimitSeconds(remainingSec)
      rateLimitUntilRef.current = persisted.rateLimitUntil
      setError(`Too many login attempts. Try again in ${formatSeconds(remainingSec)}.`)
    } else if (persisted.rateLimitUntil > 0) {
      // Expired — reset the ref
      rateLimitUntilRef.current = 0
    }

    // Restore client-side lockout
    if (persisted.lockoutUntil > now) {
      setLockoutUntil(persisted.lockoutUntil)
    }

    // Clean up localStorage if everything has expired
    if (persisted.rateLimitUntil <= now && persisted.lockoutUntil <= now && persisted.failedAttempts === 0) {
      clearLockoutPersist()
    }
  }, [])

  // Persist lockout state to localStorage whenever it changes
  React.useEffect(() => {
    // Only persist when there's meaningful lockout state
    const now = Date.now()
    const rateLimitUntil = rateLimitUntilRef.current
    const hasActiveLockout = (
      failedAttempts > 0 ||
      (lockoutUntil > now) ||
      (rateLimitUntil > now)
    )

    if (!hasActiveLockout) {
      // No active lockout — clear persisted data
      clearLockoutPersist()
      return
    }

    // Persist current lockout state
    const currentEmail = email.trim().toLowerCase()
    lockoutEmailRef.current = currentEmail
    writeLockoutPersist({
      email: currentEmail,
      failedAttempts,
      lockoutUntil,
      rateLimitUntil,
    })
  }, [failedAttempts, lockoutUntil, rateLimitSeconds, email])

  // Detect resetToken in URL params (from email reset link)
  React.useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search)
      const token = params.get('resetToken')
      if (token) {
        setResetToken(token)
        setView('reset')
        // Clean the URL so the token isn't visible in the address bar
        window.history.replaceState({}, '', window.location.pathname)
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

    // Honeypot check — if filled by a bot, silently reject
    if (honeypot) return

    // Client-side lockout check
    if (lockoutUntil > 0 && Date.now() < lockoutUntil) {
      setError(`Account locked. Try again in ${formatSeconds(Math.ceil((lockoutUntil - Date.now()) / 1000))}.`)
      return
    }

    // Input sanitization: trim email, enforce length limits (RFC 5321 max 254, password max 128)
    const sanitizedEmail = email.trim().slice(0, 254)
    const sanitizedPassword = password.slice(0, 128)

    if (!sanitizedEmail) { setError('Please enter your email'); return }
    if (!sanitizedPassword) { setError('Please enter your password'); return }

    // Progressive delay before attempt
    if (failedAttempts >= 10) {
      // Lock for 5 minutes
      const lockUntil = Date.now() + 5 * 60 * 1000
      setLockoutUntil(lockUntil)
      setError('Too many failed attempts. Account locked for 5 minutes.')
      return
    }
    if (failedAttempts >= 5) {
      // 10-second delay with countdown (reduced from 30s — server-side rate limiting is the primary defense)
      const delaySec = 10
      for (let i = delaySec; i > 0; i--) {
        setError(`Too many attempts. Please wait ${i} second${i > 1 ? 's' : ''}...`)
        await new Promise(r => setTimeout(r, 1000))
      }
      setError('')
    } else if (failedAttempts >= 3) {
      // 3-second delay with countdown
      const delaySec = 3
      for (let i = delaySec; i > 0; i--) {
        setError(`Too many attempts. Please wait ${i} second${i > 1 ? 's' : ''}...`)
        await new Promise(r => setTimeout(r, 1000))
      }
      setError('')
    }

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
        body: JSON.stringify({ email: sanitizedEmail.toLowerCase(), password: sanitizedPassword }),
        signal: controller.signal,
      })

      clearTimeout(timeoutId)

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        // Increment failed attempts on any auth error
        setFailedAttempts(prev => prev + 1)

        // Rate limited (429) — start countdown
        if (res.status === 429 && data.retryAfter) {
          rateLimitUntilRef.current = Date.now() + data.retryAfter * 1000
          setRateLimitSeconds(data.retryAfter)
          setError(`Too many login attempts. Try again in ${formatSeconds(data.retryAfter)}.`)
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
                  body: JSON.stringify({ email: sanitizedEmail.toLowerCase(), password: sanitizedPassword }),
                  signal: AbortSignal.timeout(15_000),
                })
                if (retryRes.ok) {
                  const retryData = await retryRes.json()
                  setAccessToken(retryData.accessToken)
                  if (retryData.csrfToken) setCsrfToken(retryData.csrfToken)
                  if (retryData.user) useAuthStore.getState().login(retryData.user, retryData.accessToken)
                  setFailedAttempts(0)
                  rateLimitUntilRef.current = 0
                  clearLockoutPersist()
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
                body: JSON.stringify({ email: sanitizedEmail.toLowerCase(), password: sanitizedPassword }),
                signal: AbortSignal.timeout(15_000),
              })
              if (retryRes.ok) {
                const retryData = await retryRes.json()
                setAccessToken(retryData.accessToken)
                if (retryData.csrfToken) setCsrfToken(retryData.csrfToken)
                if (retryData.user) useAuthStore.getState().login(retryData.user, retryData.accessToken)
                setFailedAttempts(0)
                rateLimitUntilRef.current = 0
                clearLockoutPersist()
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

      // Reset failed attempts on successful login
      setFailedAttempts(0)
      rateLimitUntilRef.current = 0
      clearLockoutPersist()

      // Check if 2FA is required
      if (data.requiresTwoFactor) {
        setTwoFactorToken(data.twoFactorToken || '')
        setView('two-factor')
        setLoading(false)
        return
      }

      // Handle Remember Me
      if (rememberMe) {
        try { localStorage.setItem('pms_remembered_email', sanitizedEmail.toLowerCase()) } catch {}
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
    // Input sanitization: trim email, enforce length limits
    const cleanSignUpEmail = signUpEmail.trim().slice(0, 254)
    const cleanSignUpPassword = signUpPassword.slice(0, 128)

    if (!cleanSignUpEmail) {
      setError('Please enter your email')
      return
    }
    if (cleanSignUpPassword.length < 8) {
      setError('Password must be at least 8 characters')
      return
    }
    if (cleanSignUpPassword !== confirmPassword) {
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
          email: cleanSignUpEmail.toLowerCase(),
          password: cleanSignUpPassword,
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
                      onChange={e => {
                        const newEmail = e.target.value
                        setEmail(newEmail)
                        setError('')
                        // If user changes email and lockout belongs to different email, reset lockout state
                        const normalizedNew = newEmail.trim().toLowerCase()
                        if (lockoutEmailRef.current && normalizedNew !== lockoutEmailRef.current) {
                          setFailedAttempts(0)
                          setLockoutUntil(0)
                          setLockdownCountdown(0)
                          setRateLimitSeconds(0)
                          rateLimitUntilRef.current = 0
                          lockoutEmailRef.current = ''
                          clearLockoutPersist()
                        }
                      }}
                      className="pl-10 h-11"
                      autoComplete="email"
                      spellCheck={false}
                      autoCapitalize="off"
                      autoCorrect="off"
                      maxLength={254}
                      disabled={loading || lockdownCountdown > 0}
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
                      maxLength={128}
                      disabled={loading || lockdownCountdown > 0}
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
                  disabled={loading || rateLimitSeconds > 0 || lockdownCountdown > 0}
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

              {/* Honeypot field (hidden — bots fill this, humans don't) */}
              <input
                type="text"
                name="website"
                style={{ position: 'absolute', left: '-9999px', opacity: 0 }}
                tabIndex={-1}
                autoComplete="off"
                onChange={(e) => setHoneypot(e.target.value)}
              />

              {/* Client-side lockdown warning */}
              {lockdownCountdown > 0 && (
                <div className="mt-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 p-3">
                  <div className="flex items-center gap-2 text-red-700 dark:text-red-300">
                    <AlertTriangle className="size-4 shrink-0" />
                    <p className="text-sm font-medium">
                      Account locked. Try again in {formatSeconds(lockdownCountdown)}.
                    </p>
                  </div>
                </div>
              )}

              {/* Session timeout warning */}
              {lockoutWarning && (
                <div className="mt-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3">
                  <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
                    <Timer className="size-4 shrink-0" />
                    <p className="text-sm">{lockoutWarning}</p>
                  </div>
                </div>
              )}

              {/* Demo credentials hint & quick login — only in development */}
              {process.env.NODE_ENV === 'development' && (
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
              )}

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
            <div className="flex items-center gap-1 text-[10px] text-muted-foreground font-medium">
              <Lock className="size-3" /> Secured with
            </div>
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
              <Lock className="size-2.5" /> 256-bit Encryption
            </Badge>
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 gap-0.5">
              <RefreshCw className="size-2.5" /> Session Rotation
            </Badge>
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 gap-0.5">
              <Timer className="size-2.5" /> Auto Timeout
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
                      spellCheck={false}
                      autoCapitalize="off"
                      autoCorrect="off"
                      maxLength={254}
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
                      maxLength={128}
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
                  {/* Password reuse warning */}
                  <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                    <ShieldCheck className="size-3 shrink-0" />
                    Choose a unique, strong password. Never reuse passwords from other sites.
                  </p>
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
                Enter your email and we&apos;ll send you a reset link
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
                    <><Loader2 className="size-4 animate-spin mr-2" /> Sending...</>
                  ) : (
                    'Send reset link'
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
