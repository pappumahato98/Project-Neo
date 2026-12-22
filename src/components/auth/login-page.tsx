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
  ChevronLeft,
  ChevronRight,
  Sparkles,
} from 'lucide-react'
import { useAuthStore, useSettingsStore, usePropertyStore } from '@/lib/store'
import { setAccessToken, setCsrfToken } from '@/lib/supabase/client'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { InputOTP, InputOTPGroup, InputOTPSlot, InputOTPSeparator } from '@/components/ui/input-otp'
import { AvatarPicker } from '@/components/shared/avatar-picker'
import { FieldError } from '@/components/shared/states/form-validation'
import { jumpToInvalidFields } from '@/components/shared/form-field'

// Shared email shape (kept in sync with the API's validator)
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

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

/* ─── Testimonials Data ──────────────────────────────────────── */
const TESTIMONIALS = [
  {
    quote: "This platform has completely transformed how we manage our property operations. Everything from bookings to housekeeping is now seamless.",
    name: "Sarah Mitchell",
    title: "General Manager at Grandview Resort",
  },
  {
    quote: "The real-time analytics and reporting features give us insights we never had before. Revenue is up 23% since we switched.",
    name: "David Chen",
    title: "Revenue Director at Pacific Hotels",
  },
  {
    quote: "Guest satisfaction scores improved dramatically. The automated workflows free up our staff to focus on what really matters — hospitality.",
    name: "Amara Johnson",
    title: "Operations Lead at Sunset Inn",
  },
]

/* ─── Grid Background Pattern ────────────────────────────────── */
function GridPattern() {
  return (
    <svg
      className="absolute inset-0 w-full h-full opacity-[0.07] pointer-events-none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
          <path d="M 40 0 L 0 0 0 40" fill="none" stroke="white" strokeWidth="0.5" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#grid)" />
    </svg>
  )
}

/* ─── Starburst Decoration ───────────────────────────────────── */
function Starburst() {
  return (
    <svg
      className="absolute bottom-8 right-8 w-40 h-40 opacity-30 pointer-events-none"
      viewBox="0 0 200 200"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id="starGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#c084fc" />
          <stop offset="100%" stopColor="#3b82f6" />
        </linearGradient>
      </defs>
      {Array.from({ length: 12 }).map((_, i) => {
        const angle = (i * 30 * Math.PI) / 180
        // Round to 2 decimals — Node (SSR) and Chrome (client) compute
        // sin/cos differently at the ~15th significant digit, and that
        // engine-specific noise caused a hydration attribute mismatch
        // on every login-page load.
        const x2 = Math.round((100 + 80 * Math.cos(angle)) * 100) / 100
        const y2 = Math.round((100 + 80 * Math.sin(angle)) * 100) / 100
        return (
          <line
            key={i}
            x1="100"
            y1="100"
            x2={x2}
            y2={y2}
            stroke="url(#starGrad)"
            strokeWidth="1.5"
          />
        )
      })}
    </svg>
  )
}

/* ═══════════════════════════════════════════════════════════════
   MAIN LOGIN PAGE COMPONENT
   ═══════════════════════════════════════════════════════════════ */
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
  // per-field errors (user request: error NEXT TO the field, shake + screen-jump)
  const [signInFieldErrors, setSignInFieldErrors] = React.useState<{ email?: string; password?: string }>({})
  const [showPassword, setShowPassword] = React.useState(false)

  // Sign Up
  const [firstName, setFirstName] = React.useState('')
  const [lastName, setLastName] = React.useState('')
  const [signUpEmail, setSignUpEmail] = React.useState('')
  const [signUpPassword, setSignUpPassword] = React.useState('')
  const [confirmPassword, setConfirmPassword] = React.useState('')
  const [signUpFieldErrors, setSignUpFieldErrors] = React.useState<{
    firstName?: string; lastName?: string; signUpEmail?: string; signUpPassword?: string; confirmPassword?: string
  }>({})
  const [showSignUpPassword, setShowSignUpPassword] = React.useState(false)
  const [signUpSuccess, setSignUpSuccess] = React.useState(false)
  const [selectedGender, setSelectedGender] = React.useState<'male' | 'female'>('male')
  const [selectedAvatar, setSelectedAvatar] = React.useState('/avatars/boy.png')

  // Forgot Password
  const [forgotEmail, setForgotEmail] = React.useState('')
  const [forgotFieldError, setForgotFieldError] = React.useState<string>()
  const [forgotLoading, setForgotLoading] = React.useState(false)
  const [forgotSuccess, setForgotSuccess] = React.useState(false)
  const [forgotError, setForgotError] = React.useState('')

  // Reset Password
  const [resetToken, setResetToken] = React.useState('')
  const [newPassword, setNewPassword] = React.useState('')
  const [confirmNewPassword, setConfirmNewPassword] = React.useState('')
  const [resetFieldErrors, setResetFieldErrors] = React.useState<{ newPassword?: string; confirmNewPassword?: string }>({})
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
  // Client-side penalty countdown in progress — blocks re-entry so a
  // second submit during the "wait N seconds…" loop can't stack parallel
  // countdown loops fighting over the same error message.
  const penaltyCountdownRef = React.useRef(false)

  // Honeypot field (bot detection)
  const [honeypot, setHoneypot] = React.useState('')

  // Testimonial carousel index
  const [testimonialIdx, setTestimonialIdx] = React.useState(0)

  // Countdown timer for rate-limited logins
  React.useEffect(() => {
    if (rateLimitSeconds <= 0) {
      if (rateLimitUntilRef.current > 0) {
        rateLimitUntilRef.current = 0
        if (lockoutUntil <= Date.now() && failedAttempts === 0) {
          clearLockoutPersist()
        }
      }
      return
    }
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

  // Navigate to the app once authenticated — the app shell (and the inline
  // login → shell swap) lives at "/", this route has none. One effect covers
  // every success path (direct login, 503/schema retry, 2FA verify) and
  // bounces already-authenticated visitors off the login route. A hard
  // navigation is intentional: the auth store is localStorage-persisted, so
  // "/" rehydrates straight into the app shell. The CURRENT path is kept
  // when it's a module deep link (/pos/reports…) — the app shell's URL sync
  // restores that view right after login; only /login and the bare root
  // reset to the default view.
  React.useEffect(() => {
    if (!isAuthenticated) return
    const p = window.location.pathname
    window.location.assign(p && p !== '/' && p !== '/login' ? p : '/')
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

    if (persisted.email) {
      setEmail(persisted.email)
      setRememberMe(true)
      lockoutEmailRef.current = persisted.email
    }

    if (persisted.failedAttempts > 0) {
      setFailedAttempts(persisted.failedAttempts)
    }

    if (persisted.rateLimitUntil > now) {
      const remainingSec = Math.ceil((persisted.rateLimitUntil - now) / 1000)
      setRateLimitSeconds(remainingSec)
      rateLimitUntilRef.current = persisted.rateLimitUntil
      setError(`Too many login attempts. Try again in ${formatSeconds(remainingSec)}.`)
    } else if (persisted.rateLimitUntil > 0) {
      rateLimitUntilRef.current = 0
    }

    if (persisted.lockoutUntil > now) {
      setLockoutUntil(persisted.lockoutUntil)
    }

    if (persisted.rateLimitUntil <= now && persisted.lockoutUntil <= now && persisted.failedAttempts === 0) {
      clearLockoutPersist()
    }
  }, [])

  // Persist lockout state to localStorage whenever it changes
  React.useEffect(() => {
    const now = Date.now()
    const rateLimitUntil = rateLimitUntilRef.current
    const hasActiveLockout = (
      failedAttempts > 0 ||
      (lockoutUntil > now) ||
      (rateLimitUntil > now)
    )

    if (!hasActiveLockout) {
      clearLockoutPersist()
      return
    }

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
        window.history.replaceState({}, '', window.location.pathname)
      }
    } catch {}
  }, [])

  React.useEffect(() => () => setLoading(false), [])

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault()

    if (honeypot) return

    // Client-side lockout check
    if (lockoutUntil > 0 && Date.now() < lockoutUntil) {
      setError(`Account locked. Try again in ${formatSeconds(Math.ceil((lockoutUntil - Date.now()) / 1000))}.`)
      return
    }

    const sanitizedEmail = email.trim().slice(0, 254)
    const sanitizedPassword = password.slice(0, 128)

    // per-field validation — errors NEXT TO the field + shake + screen-jump
    const fieldErrors: { email?: string; password?: string } = {}
    if (!sanitizedEmail) fieldErrors.email = 'Please enter your email'
    else if (!EMAIL_RE.test(sanitizedEmail)) fieldErrors.email = 'Enter a valid email address'
    if (!sanitizedPassword) fieldErrors.password = 'Please enter your password'
    setSignInFieldErrors(fieldErrors)
    if (Object.keys(fieldErrors).length > 0) {
      jumpToInvalidFields()
      return
    }

    if (failedAttempts >= 10) {
      const lockUntil = Date.now() + 5 * 60 * 1000
      setLockoutUntil(lockUntil)
      setError('Too many failed attempts. Account locked for 5 minutes.')
      return
    }
    // Progressive client-side penalty — ONE countdown loop at a time.
    // penaltyCountdownRef stops repeat submits during the wait from
    // stacking parallel loops that fight over the error message.
    if (penaltyCountdownRef.current) return
    if (failedAttempts >= 5 || failedAttempts >= 3) {
      const delaySec = failedAttempts >= 5 ? 10 : 3
      penaltyCountdownRef.current = true
      for (let i = delaySec; i > 0; i--) {
        setError(`Too many attempts. Please wait ${i} second${i > 1 ? 's' : ''}...`)
        await new Promise(r => setTimeout(r, 1000))
      }
      penaltyCountdownRef.current = false
      setError('')
    }

    setLoading(true)
    setError('')
    setRateLimitSeconds(0)
    setDbEmptyHint('')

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
        setFailedAttempts(prev => prev + 1)

        if (res.status === 429 && data.retryAfter) {
          rateLimitUntilRef.current = Date.now() + data.retryAfter * 1000
          setRateLimitSeconds(data.retryAfter)
          setError(`Too many login attempts. Try again in ${formatSeconds(data.retryAfter)}.`)
          setLoading(false)
          return
        }

        // 423 — persistent server-side account lockout (brute-force protection).
        // Shows the same live-countdown banner as the 429 rate limit.
        if (res.status === 423 && data.retryAfter) {
          rateLimitUntilRef.current = Date.now() + data.retryAfter * 1000
          setRateLimitSeconds(data.retryAfter)
          setError('')
          setLoading(false)
          return
        }

        if (res.status === 503) {
          const isDbUnreachable = data.code === 'DB_UNREACHABLE'
          const isDbNotConfigured = data.code === 'DB_NOT_CONFIGURED'
          const isDbSchemaError = data.code === 'DB_SCHEMA_ERROR'

          if (isDbNotConfigured) {
            setError('Database is not configured. Please set DATABASE_URL and redeploy.')
            setDbEmptyHint(data.detail || 'Contact the administrator to set up the database connection.')
            setLoading(false)
            return
          }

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

      setFailedAttempts(0)
      rateLimitUntilRef.current = 0
      clearLockoutPersist()

      if (data.requiresTwoFactor) {
        setTwoFactorToken(data.twoFactorToken || '')
        setView('two-factor')
        setLoading(false)
        return
      }

      if (rememberMe) {
        try { localStorage.setItem('pms_remembered_email', sanitizedEmail.toLowerCase()) } catch {}
      } else {
        try { localStorage.removeItem('pms_remembered_email') } catch {}
      }

      setAccessToken(data.accessToken)
      if (data.csrfToken) setCsrfToken(data.csrfToken)

      if (data.user) {
        useAuthStore.getState().login(data.user, data.accessToken)
      }
    } catch (err) {
      clearTimeout(timeoutId)
      if (err instanceof DOMException && err.name === 'AbortError') {
        return
      }
      setError(err instanceof Error ? err.message : 'Login failed')
      setLoading(false)
    }
  }

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault()

    // Honeypot — bots that fill the hidden "website" field are dropped
    // silently (same trap as the sign-in form).
    if (honeypot) return

    setError('')

    const cleanSignUpEmail = signUpEmail.trim().slice(0, 254)
    const cleanSignUpPassword = signUpPassword.slice(0, 128)

    // per-field validation — errors NEXT TO the field + shake + screen-jump
    const fieldErrors: {
      firstName?: string; lastName?: string; signUpEmail?: string; signUpPassword?: string; confirmPassword?: string
    } = {}
    if (!firstName.trim()) fieldErrors.firstName = 'First name is required'
    if (!lastName.trim()) fieldErrors.lastName = 'Last name is required'
    if (!cleanSignUpEmail) fieldErrors.signUpEmail = 'Please enter your email'
    else if (!EMAIL_RE.test(cleanSignUpEmail)) fieldErrors.signUpEmail = 'Enter a valid email address'
    if (cleanSignUpPassword.length < 8) fieldErrors.signUpPassword = 'Password must be at least 8 characters'
    if (cleanSignUpPassword && confirmPassword !== cleanSignUpPassword) fieldErrors.confirmPassword = 'Passwords do not match'
    setSignUpFieldErrors(fieldErrors)
    if (Object.keys(fieldErrors).length > 0) {
      jumpToInvalidFields()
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
    if (!forgotEmail.trim() || !EMAIL_RE.test(forgotEmail.trim())) {
      setForgotFieldError(forgotEmail.trim() ? 'Enter a valid email address' : 'Please enter your email address')
      jumpToInvalidFields()
      return
    }
    setForgotFieldError(undefined)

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

    // per-field validation — errors NEXT TO the field + shake + screen-jump
    const fieldErrors: { newPassword?: string; confirmNewPassword?: string } = {}
    if (!newPassword) fieldErrors.newPassword = 'Please enter a new password'
    else if (newPassword.length < 8) fieldErrors.newPassword = 'Password must be at least 8 characters'
    if (newPassword && confirmNewPassword !== newPassword) fieldErrors.confirmNewPassword = 'Passwords do not match'
    setResetFieldErrors(fieldErrors)
    if (Object.keys(fieldErrors).length > 0) {
      jumpToInvalidFields()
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

  /* ─── Shared Gradient Background ──────────────────────────── */
  const gradientBg = 'bg-gradient-to-br from-purple-700 via-pink-600 to-orange-400'

  /* ─── Left Panel Form Wrapper ─────────────────────────────── */
  const leftPanelBase = 'relative overflow-hidden rounded-[2.5rem] bg-white/10 backdrop-blur-md shadow-2xl'

  /* ─── Right Testimonial Panel ─────────────────────────────── */
  const rightPanelBase = 'relative overflow-hidden rounded-[2rem] bg-slate-900/95 backdrop-blur-sm shadow-2xl'

  /* ─── Dark Input Styles ───────────────────────────────────── */
  const darkInput = 'h-13 rounded-xl bg-gray-900/80 border-0 text-white placeholder:text-gray-500 focus-visible:ring-2 focus-visible:ring-pink-400/50 focus-visible:ring-offset-0 pl-11 pr-4 text-[15px]'

  /* ─── Coral Gradient Button ───────────────────────────────── */
  const coralButton = 'w-full h-13 rounded-full bg-gradient-to-r from-rose-300 via-pink-400 to-rose-400 hover:from-rose-200 hover:via-pink-300 hover:to-rose-300 text-gray-900 font-semibold text-base shadow-lg shadow-pink-500/25 transition-all duration-200 hover:shadow-xl hover:shadow-pink-500/30 active:scale-[0.98]'

  /* ─── Sign In View ─────────────────────────────────────────── */
  if (view === 'signin') {
    return (
      <div className={`min-h-dvh w-full flex flex-col items-center overflow-y-auto ${gradientBg} px-4 py-6 sm:px-6 sm:py-8 relative`}>
        <GridPattern />

        {/* Main Split Card */}
        <div className="relative z-10 w-full max-w-5xl my-auto grid grid-cols-1 lg:grid-cols-2 gap-0 lg:gap-0 rounded-[2rem] lg:rounded-[2.5rem] overflow-visible">

          {/* ─── LEFT PANEL: Login Form ─── */}
          <div className={leftPanelBase + ' p-6 sm:p-8 lg:p-10 flex flex-col justify-center'}>
            {/* Subtle gradient overlay for depth */}
            <div className="absolute inset-0 bg-gradient-to-t from-purple-900/30 to-transparent pointer-events-none" />

            <div className="relative z-10 w-full max-w-sm mx-auto space-y-6">
              {/* Logo */}
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-xl bg-gradient-to-br from-pink-400 to-rose-400 text-white shadow-lg shadow-pink-500/30">
                  <Building2 className="size-5" />
                </div>
                <div>
                  <h1 className="text-white font-bold text-lg tracking-tight">{hotelName}</h1>
                  <div className="flex items-center gap-0.5">
                    {Array.from({ length: stars }).map((_, i) => (
                      <Star key={i} className="size-2.5 fill-amber-300 text-amber-300" />
                    ))}
                  </div>
                </div>
              </div>

              {/* Heading */}
              <div>
                <h2 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">Welcome back</h2>
                <p className="text-purple-200/70 text-sm mt-1.5">Please Enter your Email &amp; Password to Login</p>
              </div>

              {/* Error Message */}
              {error && (
                <div className="rounded-xl bg-red-500/20 border border-red-400/30 p-3 text-sm text-red-200">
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

              {/* Form */}
              <form onSubmit={handleSignIn} noValidate className="space-y-5">
                {/* Email */}
                <div className="space-y-2">
                  <Label htmlFor="email" className="text-sm font-medium text-purple-200/80">Email</Label>
                  <div className="relative">
                    <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-gray-400" />
                    <Input
                      id="email"
                      type="email"
                      inputMode="email"
                      placeholder="Johndoe@gmail.com"
                      value={email}
                      onChange={e => {
                        const newEmail = e.target.value
                        setEmail(newEmail)
                        setError('')
                        if (signInFieldErrors.email) setSignInFieldErrors(prev => ({ ...prev, email: undefined }))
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
                      className={darkInput}
                      autoComplete="email"
                      spellCheck={false}
                      autoCapitalize="off"
                      autoCorrect="off"
                      maxLength={254}
                      disabled={loading || lockdownCountdown > 0}
                      aria-invalid={signInFieldErrors.email ? true : undefined}
                      aria-describedby={signInFieldErrors.email ? 'email-field-error' : undefined}
                    />
                  </div>
                  {signInFieldErrors.email && (
                    <FieldError id="email-field-error">{signInFieldErrors.email}</FieldError>
                  )}
                </div>

                {/* Password */}
                <div className="space-y-2">
                  <Label htmlFor="password" className="text-sm font-medium text-purple-200/80">Password</Label>
                  <div className="relative">
                    <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-gray-400" />
                    <Input
                      id="password"
                      type={showPassword ? 'text' : 'password'}
                      placeholder="Enter your password"
                      value={password}
                      onChange={e => {
                        setPassword(e.target.value)
                        setError('')
                        if (signInFieldErrors.password) setSignInFieldErrors(prev => ({ ...prev, password: undefined }))
                      }}
                      className={darkInput + ' pr-11'}
                      autoComplete="current-password"
                      maxLength={128}
                      disabled={loading || lockdownCountdown > 0}
                      aria-invalid={signInFieldErrors.password ? true : undefined}
                      aria-describedby={signInFieldErrors.password ? 'password-field-error' : undefined}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-200 transition-colors"
                    >
                      {showPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                    </button>
                  </div>
                  {signInFieldErrors.password && (
                    <FieldError id="password-field-error">{signInFieldErrors.password}</FieldError>
                  )}
                </div>

                {/* Remember Me + Forgot Password */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="remember"
                      checked={rememberMe}
                      onCheckedChange={(checked) => setRememberMe(checked === true)}
                      className="data-[state=checked]:bg-pink-500 data-[state=checked]:border-pink-500 border-input"
                    />
                    <Label htmlFor="remember" className="text-xs text-gray-300 cursor-pointer select-none">
                      Keep me logged in
                    </Label>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setView('forgot'); setError(''); setForgotEmail(email); setForgotSuccess(false); setForgotError('') }}
                    className="text-xs text-purple-300 hover:text-purple-200 font-medium underline underline-offset-2 transition-colors"
                  >
                    Forgot Password
                  </button>
                </div>

                {/* Account Lockout Warning */}
                {rateLimitSeconds > 0 && (
                  <div className="rounded-xl bg-amber-500/20 border border-amber-400/30 p-3">
                    <div className="flex items-center gap-2 text-amber-200">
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
                      className="mt-2 text-xs text-purple-300 hover:text-purple-200 underline font-medium"
                    >
                      Reset your password instead?
                    </button>
                  </div>
                )}

                {/* Sign In Button */}
                <Button
                  type="submit"
                  className={coralButton}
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

              {/* Honeypot field (hidden) */}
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
                <div className="rounded-xl bg-red-500/20 border border-red-400/30 p-3">
                  <div className="flex items-center gap-2 text-red-200">
                    <AlertTriangle className="size-4 shrink-0" />
                    <p className="text-sm font-medium">
                      Account locked. Try again in {formatSeconds(lockdownCountdown)}.
                    </p>
                  </div>
                </div>
              )}

              {/* Session timeout warning */}
              {lockoutWarning && (
                <div className="rounded-xl bg-amber-500/20 border border-amber-400/30 p-3">
                  <div className="flex items-center gap-2 text-amber-200">
                    <Timer className="size-4 shrink-0" />
                    <p className="text-sm">{lockoutWarning}</p>
                  </div>
                </div>
              )}

              {/* Demo credentials hint — only in development */}
              {process.env.NODE_ENV === 'development' && (
                <div className="rounded-xl bg-white/5 p-3 space-y-2">
                  <p className="text-xs text-gray-400 text-center">
                    <span className="font-medium text-gray-300">Demo:</span>{' '}
                    <span className="font-mono">admin@meridian.com</span> / <span className="font-mono">admin123</span>
                  </p>
                  <p className="text-xs text-gray-400 text-center">
                    2FA code: <span className="font-mono font-bold">123456</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => { setEmail('admin@meridian.com'); setPassword('admin123'); setError('') }}
                    className="w-full flex items-center justify-center gap-1.5 text-xs font-medium text-purple-300 hover:text-purple-200 bg-white/5 hover:bg-white/10 rounded-lg py-1.5 px-3 transition-colors"
                  >
                    <LogIn className="size-3" />
                    Auto-fill credentials
                  </button>
                </div>
              )}

              {/* Create Account link */}
              <div className="text-center">
                <p className="text-sm text-gray-400">
                  Don&apos;t have an account?{' '}
                  <button
                    type="button"
                    onClick={() => { setView('signup'); setError(''); setSignUpSuccess(false) }}
                    className="text-purple-300 hover:text-purple-200 font-medium transition-colors"
                  >
                    Create account
                  </button>
                </p>
              </div>

              {/* Security Badges */}
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                <div className="flex items-center gap-1 text-[10px] text-gray-500 font-medium">
                  <Lock className="size-3" /> Secured
                </div>
                <Badge className="text-[10px] px-1.5 py-0 gap-0.5 bg-white/10 text-gray-300">
                  <Shield className="size-2.5" /> JWT
                </Badge>
                <Badge className="text-[10px] px-1.5 py-0 gap-0.5 bg-white/10 text-gray-300">
                  <ShieldCheck className="size-2.5" /> CSRF
                </Badge>
                <Badge className="text-[10px] px-1.5 py-0 gap-0.5 bg-white/10 text-gray-300">
                  <Timer className="size-2.5" /> Rate Limit
                </Badge>
              </div>
            </div>
          </div>

          {/* ─── RIGHT PANEL: Testimonial ─── */}
          <div className={rightPanelBase + ' hidden lg:flex flex-col justify-between p-6 sm:p-8 lg:p-10 lg:min-h-0'}>
            <Starburst />

            <div className="relative z-10">
              {/* Decorative Quote Mark */}
              <div className="text-7xl font-serif text-white/10 leading-none select-none mb-2">&ldquo;</div>

              <h3 className="text-2xl sm:text-3xl font-bold text-white leading-tight mb-4">
                What&apos;s our<br />Clients Said.
              </h3>

              {/* Testimonial Content */}
              <div className="space-y-4">
                <p className="text-gray-300 text-sm leading-relaxed italic max-w-xs">
                  &ldquo;{TESTIMONIALS[testimonialIdx].quote}&rdquo;
                </p>

                <div>
                  <p className="text-white font-semibold text-lg">{TESTIMONIALS[testimonialIdx].name}</p>
                  <p className="text-gray-400 text-sm">{TESTIMONIALS[testimonialIdx].title}</p>
                </div>
              </div>
            </div>

            {/* Navigation Arrows */}
            <div className="relative z-10 flex items-center gap-3 mt-6">
              <button
                type="button"
                onClick={() => setTestimonialIdx(prev => (prev === 0 ? TESTIMONIALS.length - 1 : prev - 1))}
                className="flex items-center justify-center size-11 rounded-xl bg-rose-300/80 hover:bg-rose-300 text-gray-900 transition-colors"
              >
                <ChevronLeft className="size-5" />
              </button>
              <button
                type="button"
                onClick={() => setTestimonialIdx(prev => (prev === TESTIMONIALS.length - 1 ? 0 : prev + 1))}
                className="flex items-center justify-center size-11 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white transition-colors"
              >
                <ChevronRight className="size-5" />
              </button>
            </div>
          </div>
        </div>

        {/* ─── Floating CTA Card (Desktop Only) ─── */}
        <div className="hidden xl:block absolute bottom-6 right-6 z-20 max-w-xs rounded-2xl rounded-br-none bg-gradient-to-br from-white to-purple-50 p-6 shadow-2xl -rotate-1">
          <Sparkles className="size-5 text-purple-500 mb-2" aria-hidden="true" />
          <h4 className="text-gray-900 font-bold text-base leading-snug">
            Run your entire property from one place
          </h4>
          <p className="text-gray-500 text-sm mt-2 leading-relaxed">
            Front desk, housekeeping, POS and live reports — all in a single, connected system.
          </p>
          <div className="flex items-center mt-4">
            <div className="flex -space-x-2">
              {['bg-purple-400', 'bg-pink-400', 'bg-orange-400'].map((bg, i) => (
                <div key={i} className={`size-8 rounded-full ${bg} border-2 border-white`} />
              ))}
              <div className="size-8 rounded-full bg-gray-800 border-2 border-white flex items-center justify-center text-white text-xs font-bold">
                +2
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  /* ─── Two-Factor Authentication View ─────────────────────────── */
  if (view === 'two-factor') {
    return (
      <div className={`min-h-dvh w-full flex flex-col items-center overflow-y-auto ${gradientBg} px-4 py-6 sm:px-6 sm:py-8 relative`}>
        <GridPattern />
        <div className={leftPanelBase + ' p-8 sm:p-10 max-w-md w-full relative z-10 my-auto'}>
          <div className="absolute inset-0 bg-gradient-to-t from-purple-900/30 to-transparent pointer-events-none" />
          <div className="relative z-10 space-y-6">
            <div className="flex flex-col items-center gap-3 text-center">
              <div className="flex size-14 items-center justify-center rounded-2xl bg-gradient-to-br from-pink-400 to-rose-400 text-white shadow-lg shadow-pink-500/30">
                <Shield className="size-7" />
              </div>
              <div>
                <h1 className="text-2xl font-bold text-white">Two-Factor Authentication</h1>
                <p className="text-sm text-purple-200/70 mt-1">Verify your identity to continue</p>
              </div>
            </div>

            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-white">Verification required</h2>
              <p className="text-sm text-purple-200/70">
                {useBackupCode
                  ? 'Enter one of your backup recovery codes'
                  : 'Enter the 6-digit code from your authenticator app'}
              </p>
            </div>

            <form onSubmit={handleVerify2FA} noValidate className="space-y-4">
              {twoFactorError && (
                <div className="rounded-xl bg-red-500/20 border border-red-400/30 p-3 text-sm text-red-200">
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
                  <p className="text-xs text-gray-400 text-center">
                    Open your authenticator app and enter the code shown for your account.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label htmlFor="backupCode" className="text-sm font-medium text-purple-200/80">Backup code</Label>
                  <Input
                    id="backupCode"
                    type="text"
                    placeholder="Enter your backup recovery code"
                    value={backupCode}
                    onChange={e => { setBackupCode(e.target.value); setTwoFactorError('') }}
                    className="h-12 rounded-xl bg-gray-900/80 border-0 text-white placeholder:text-gray-500 focus-visible:ring-2 focus-visible:ring-pink-400/50 focus-visible:ring-offset-0 font-mono"
                    autoComplete="off"
                    disabled={twoFactorLoading}
                  />
                </div>
              )}

              <Button
                type="submit"
                className={coralButton}
                disabled={twoFactorLoading || (!useBackupCode ? twoFactorCode.length < 6 : backupCode.length < 6)}
              >
                {twoFactorLoading ? (
                  <><Loader2 className="size-4 animate-spin mr-2" /> Verifying...</>
                ) : (
                  'Verify'
                )}
              </Button>
            </form>

            <div className="space-y-2 text-center">
              <button
                type="button"
                onClick={() => { setUseBackupCode(!useBackupCode); setTwoFactorError('') }}
                className="text-xs text-purple-300 hover:text-purple-200 font-medium transition-colors"
              >
                {useBackupCode ? 'Use authenticator code instead' : 'Use backup code instead'}
              </button>
              <br />
              <button
                type="button"
                onClick={goBackToSignIn}
                className="text-xs text-gray-400 hover:text-gray-200 inline-flex items-center gap-1 transition-colors"
              >
                <ArrowLeft className="size-3" />
                Back to sign in
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  /* ─── Sign Up View ─────────────────────────────────────────── */
  if (view === 'signup') {
    if (signUpSuccess) {
      return (
        <div className={`min-h-dvh w-full flex flex-col items-center overflow-y-auto ${gradientBg} px-4 py-6 sm:px-6 sm:py-8 relative`}>
          <GridPattern />
          <div className={leftPanelBase + ' p-8 sm:p-10 max-w-md w-full relative z-10 my-auto'}>
            <div className="absolute inset-0 bg-gradient-to-t from-purple-900/30 to-transparent pointer-events-none" />
            <div className="relative z-10 text-center space-y-4 py-4">
              <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-green-500/20 border border-green-400/30">
                <CheckCircle2 className="size-8 text-green-400" />
              </div>
              <div>
                <h2 className="text-xl font-semibold text-white">Account created!</h2>
                <p className="text-sm text-purple-200/70 mt-2">
                  Your account has been created successfully. You can now sign in with your credentials.
                </p>
              </div>
              <Button
                onClick={() => { setView('signin'); setSignUpSuccess(false); setError('') }}
                className="mt-4 rounded-full bg-white/10 hover:bg-white/20 text-white"
                variant="outline"
              >
                <ArrowLeft className="size-4 mr-2" />
                Back to sign in
              </Button>
            </div>
          </div>
        </div>
      )
    }

    return (
      <div className={`min-h-dvh w-full flex flex-col items-center overflow-y-auto ${gradientBg} px-4 py-6 sm:px-6 sm:py-8 relative`}>
        <GridPattern />
        <div className={leftPanelBase + ' p-8 sm:p-10 max-w-lg w-full relative z-10 my-auto'}>
          <div className="absolute inset-0 bg-gradient-to-t from-purple-900/30 to-transparent pointer-events-none" />
          <div className="relative z-10 space-y-6">
            <div className="flex flex-col items-center gap-3 text-center">
              <div className="flex size-14 items-center justify-center rounded-2xl bg-gradient-to-br from-pink-400 to-rose-400 text-white shadow-lg shadow-pink-500/30">
                <Building2 className="size-7" />
              </div>
              <div>
                <h1 className="text-2xl font-bold text-white">{hotelName}</h1>
                <p className="text-sm text-purple-200/70 mt-1">Create your account</p>
              </div>
            </div>

            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-white">Sign up</h2>
              <p className="text-sm text-purple-200/70">Fill in your details to get started</p>
            </div>

            <form onSubmit={handleSignUp} noValidate className="space-y-4">
              {error && (
                <div className="rounded-xl bg-red-500/20 border border-red-400/30 p-3 text-sm text-red-200">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="firstName" className="text-sm font-medium text-purple-200/80">First name</Label>
                  <div className="relative">
                    <User className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-gray-400" />
                    <Input
                      id="firstName"
                      placeholder="e.g. John"
                      autoComplete="given-name"
                      value={firstName}
                      onChange={e => { setFirstName(e.target.value); setError(''); if (signUpFieldErrors.firstName) setSignUpFieldErrors(prev => ({ ...prev, firstName: undefined })) }}
                      className="h-12 rounded-xl bg-gray-900/80 border-0 text-white placeholder:text-gray-500 focus-visible:ring-2 focus-visible:ring-pink-400/50 focus-visible:ring-offset-0 pl-11"
                      disabled={loading}
                      aria-invalid={signUpFieldErrors.firstName ? true : undefined}
                      aria-describedby={signUpFieldErrors.firstName ? 'signup-firstname-error' : undefined}
                    />
                  </div>
                  {signUpFieldErrors.firstName && (
                    <FieldError id="signup-firstname-error">{signUpFieldErrors.firstName}</FieldError>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="lastName" className="text-sm font-medium text-purple-200/80">Last name</Label>
                  <Input
                    id="lastName"
                    placeholder="e.g. Doe"
                    autoComplete="family-name"
                    value={lastName}
                    onChange={e => { setLastName(e.target.value); setError(''); if (signUpFieldErrors.lastName) setSignUpFieldErrors(prev => ({ ...prev, lastName: undefined })) }}
                    className="h-12 rounded-xl bg-gray-900/80 border-0 text-white placeholder:text-gray-500 focus-visible:ring-2 focus-visible:ring-pink-400/50 focus-visible:ring-offset-0"
                    disabled={loading}
                    aria-invalid={signUpFieldErrors.lastName ? true : undefined}
                    aria-describedby={signUpFieldErrors.lastName ? 'signup-lastname-error' : undefined}
                  />
                  {signUpFieldErrors.lastName && (
                    <FieldError id="signup-lastname-error">{signUpFieldErrors.lastName}</FieldError>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-sm font-medium text-purple-200/80">Gender</Label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => { setSelectedGender('male'); setSelectedAvatar('/avatars/boy.png') }}
                    className={
                      'flex items-center justify-center gap-2 rounded-xl border-2 px-4 py-2.5 text-sm font-medium transition-all '
                      + (selectedGender === 'male'
                        ? 'border-pink-400 bg-pink-400/20 text-pink-200'
                        : 'border-transparent bg-white/5 hover:bg-white/10 text-gray-400 hover:text-gray-200')
                    }
                  >
                    <img src="/avatars/boy.png" alt="" className="size-6 rounded-full" />
                    Male
                  </button>
                  <button
                    type="button"
                    onClick={() => { setSelectedGender('female'); setSelectedAvatar('/avatars/girl.png') }}
                    className={
                      'flex items-center justify-center gap-2 rounded-xl border-2 px-4 py-2.5 text-sm font-medium transition-all '
                      + (selectedGender === 'female'
                        ? 'border-pink-400 bg-pink-400/20 text-pink-200'
                        : 'border-transparent bg-white/5 hover:bg-white/10 text-gray-400 hover:text-gray-200')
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
                <Label htmlFor="signupEmail" className="text-sm font-medium text-purple-200/80">Email</Label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-gray-400" />
                  <Input
                    id="signupEmail"
                    type="email"
                    inputMode="email"
                    placeholder="you@example.com"
                    value={signUpEmail}
                    onChange={e => { setSignUpEmail(e.target.value); setError(''); if (signUpFieldErrors.signUpEmail) setSignUpFieldErrors(prev => ({ ...prev, signUpEmail: undefined })) }}
                    className="h-12 rounded-xl bg-gray-900/80 border-0 text-white placeholder:text-gray-500 focus-visible:ring-2 focus-visible:ring-pink-400/50 focus-visible:ring-offset-0 pl-11"
                    autoComplete="email"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    maxLength={254}
                    disabled={loading}
                    aria-invalid={signUpFieldErrors.signUpEmail ? true : undefined}
                    aria-describedby={signUpFieldErrors.signUpEmail ? 'signup-email-error' : undefined}
                  />
                </div>
                {signUpFieldErrors.signUpEmail && (
                  <FieldError id="signup-email-error">{signUpFieldErrors.signUpEmail}</FieldError>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="signupPassword" className="text-sm font-medium text-purple-200/80">Password</Label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-gray-400" />
                  <Input
                    id="signupPassword"
                    type={showSignUpPassword ? 'text' : 'password'}
                    placeholder="Min. 8 characters"
                    value={signUpPassword}
                    onChange={e => { setSignUpPassword(e.target.value); setError(''); if (signUpFieldErrors.signUpPassword) setSignUpFieldErrors(prev => ({ ...prev, signUpPassword: undefined })) }}
                    className="h-12 rounded-xl bg-gray-900/80 border-0 text-white placeholder:text-gray-500 focus-visible:ring-2 focus-visible:ring-pink-400/50 focus-visible:ring-offset-0 pl-11 pr-11"
                    autoComplete="new-password"
                    maxLength={128}
                    disabled={loading}
                    aria-invalid={signUpFieldErrors.signUpPassword ? true : undefined}
                    aria-describedby={signUpFieldErrors.signUpPassword ? 'signup-password-error' : undefined}
                  />
                  <button
                    type="button"
                    onClick={() => setShowSignUpPassword(!showSignUpPassword)}
                    aria-label={showSignUpPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-200 transition-colors"
                  >
                    {showSignUpPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                  </button>
                </div>
                {signUpFieldErrors.signUpPassword && (
                  <FieldError id="signup-password-error">{signUpFieldErrors.signUpPassword}</FieldError>
                )}
                {signUpPassword && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <div className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${getPasswordStrength(signUpPassword).color}`}
                          style={{ width: `${(getPasswordStrength(signUpPassword).score / 5) * 100}%` }}
                        />
                      </div>
                      <span className="text-xs text-gray-400 whitespace-nowrap">
                        {getPasswordStrength(signUpPassword).label}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px]">
                      <span className={signUpPassword.length >= 8 ? 'text-green-400' : 'text-gray-500'}>
                        {signUpPassword.length >= 8 ? '✓' : '○'} Min. 8 characters
                      </span>
                      <span className={/[a-z]/.test(signUpPassword) ? 'text-green-400' : 'text-gray-500'}>
                        {/[a-z]/.test(signUpPassword) ? '✓' : '○'} Lowercase letter
                      </span>
                      <span className={/[A-Z]/.test(signUpPassword) ? 'text-green-400' : 'text-gray-500'}>
                        {/[A-Z]/.test(signUpPassword) ? '✓' : '○'} Uppercase letter
                      </span>
                      <span className={/[0-9]/.test(signUpPassword) ? 'text-green-400' : 'text-gray-500'}>
                        {/[0-9]/.test(signUpPassword) ? '✓' : '○'} Number
                      </span>
                      <span className={/[^a-zA-Z0-9]/.test(signUpPassword) ? 'text-green-400' : 'text-gray-500'}>
                        {/[^a-zA-Z0-9]/.test(signUpPassword) ? '✓' : '○'} Special character
                      </span>
                    </div>
                  </div>
                )}
                <p className="text-[11px] text-gray-500 flex items-center gap-1">
                  <ShieldCheck className="size-3 shrink-0" />
                  Choose a unique, strong password. Never reuse passwords from other sites.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirmPassword" className="text-sm font-medium text-purple-200/80">Confirm password</Label>
                <div className="relative">
                  <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-gray-400" />
                  <Input
                    id="confirmPassword"
                    type={showSignUpPassword ? 'text' : 'password'}
                    placeholder="Re-enter your password"
                    value={confirmPassword}
                    onChange={e => { setConfirmPassword(e.target.value); setError(''); if (signUpFieldErrors.confirmPassword) setSignUpFieldErrors(prev => ({ ...prev, confirmPassword: undefined })) }}
                    className="h-12 rounded-xl bg-gray-900/80 border-0 text-white placeholder:text-gray-500 focus-visible:ring-2 focus-visible:ring-pink-400/50 focus-visible:ring-offset-0 pl-11"
                    autoComplete="new-password"
                    disabled={loading}
                    aria-invalid={signUpFieldErrors.confirmPassword ? true : undefined}
                    aria-describedby={signUpFieldErrors.confirmPassword ? 'signup-confirm-error' : undefined}
                  />
                </div>
                {signUpFieldErrors.confirmPassword && (
                  <FieldError id="signup-confirm-error">{signUpFieldErrors.confirmPassword}</FieldError>
                )}
              </div>

              <Button
                type="submit"
                className={coralButton}
                disabled={loading}
              >
                {loading ? (
                  <><Loader2 className="size-4 animate-spin mr-2" /> Creating account...</>
                ) : (
                  'Create account'
                )}
              </Button>

              {/* Honeypot field (hidden) — same bot trap as sign-in */}
              <input
                type="text"
                name="website"
                style={{ position: 'absolute', left: '-9999px', opacity: 0 }}
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                onChange={(e) => setHoneypot(e.target.value)}
              />
            </form>

            <div className="text-center">
              <p className="text-sm text-gray-400">
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => { setView('signin'); setError(''); setSelectedAvatar('/avatars/boy.png'); setSelectedGender('male') }}
                  className="text-purple-300 hover:text-purple-200 font-medium transition-colors"
                >
                  Sign in
                </button>
              </p>
            </div>
          </div>
        </div>
      </div>
    )
  }

  /* ─── Forgot Password View ──────────────────────────────────── */
  if (view === 'forgot') {
    if (forgotSuccess) {
      return (
        <div className={`min-h-dvh w-full flex flex-col items-center overflow-y-auto ${gradientBg} px-4 py-6 sm:px-6 sm:py-8 relative`}>
          <GridPattern />
          <div className={leftPanelBase + ' p-8 sm:p-10 max-w-md w-full relative z-10 my-auto'}>
            <div className="absolute inset-0 bg-gradient-to-t from-purple-900/30 to-transparent pointer-events-none" />
            <div className="relative z-10 text-center space-y-4 py-4">
              <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-green-500/20 border border-green-400/30">
                <CheckCircle2 className="size-8 text-green-400" />
              </div>
              <div>
                <h2 className="text-xl font-semibold text-white">Check your email</h2>
                <p className="text-sm text-purple-200/70 mt-2">
                  If an account exists with <strong className="text-white">{forgotEmail}</strong>, a password reset link has been sent.
                </p>
              </div>
              <Button
                onClick={goBackToSignIn}
                className="mt-4 rounded-full bg-white/10 hover:bg-white/20 text-white"
                variant="outline"
              >
                <ArrowLeft className="size-4 mr-2" />
                Back to sign in
              </Button>
            </div>
          </div>
        </div>
      )
    }

    return (
      <div className={`min-h-dvh w-full flex flex-col items-center overflow-y-auto ${gradientBg} px-4 py-6 sm:px-6 sm:py-8 relative`}>
        <GridPattern />
        <div className={leftPanelBase + ' p-8 sm:p-10 max-w-md w-full relative z-10 my-auto'}>
          <div className="absolute inset-0 bg-gradient-to-t from-purple-900/30 to-transparent pointer-events-none" />
          <div className="relative z-10 space-y-6">
            <div className="flex flex-col items-center gap-3 text-center">
              <div className="flex size-14 items-center justify-center rounded-2xl bg-gradient-to-br from-pink-400 to-rose-400 text-white shadow-lg shadow-pink-500/30">
                <Building2 className="size-7" />
              </div>
              <div>
                <h1 className="text-2xl font-bold text-white">{hotelName}</h1>
                <p className="text-sm text-purple-200/70 mt-1">Reset your password</p>
              </div>
            </div>

            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-white">Forgot password?</h2>
              <p className="text-sm text-purple-200/70">Enter your email and we&apos;ll send you a reset link</p>
            </div>

            <form onSubmit={handleForgotPassword} noValidate className="space-y-4">
              {forgotError && (
                <div className="rounded-xl bg-red-500/20 border border-red-400/30 p-3 text-sm text-red-200">
                  {forgotError}
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="forgotEmail" className="text-sm font-medium text-purple-200/80">Email address</Label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-gray-400" />
                  <Input
                    id="forgotEmail"
                    type="email"
                    inputMode="email"
                    placeholder="you@example.com"
                    value={forgotEmail}
                    onChange={e => { setForgotEmail(e.target.value); setForgotError(''); setForgotFieldError(undefined) }}
                    className="h-12 rounded-xl bg-gray-900/80 border-0 text-white placeholder:text-gray-500 focus-visible:ring-2 focus-visible:ring-pink-400/50 focus-visible:ring-offset-0 pl-11"
                    autoComplete="email"
                    disabled={forgotLoading}
                    aria-invalid={forgotFieldError ? true : undefined}
                    aria-describedby={forgotFieldError ? 'forgot-email-error' : undefined}
                  />
                </div>
                {forgotFieldError && (
                  <FieldError id="forgot-email-error">{forgotFieldError}</FieldError>
                )}
              </div>

              <Button
                type="submit"
                className={coralButton}
                disabled={forgotLoading}
              >
                {forgotLoading ? (
                  <><Loader2 className="size-4 animate-spin mr-2" /> Sending...</>
                ) : (
                  'Send reset link'
                )}
              </Button>
            </form>

            <div className="text-center">
              <button
                type="button"
                onClick={goBackToSignIn}
                className="text-sm text-gray-400 hover:text-gray-200 inline-flex items-center gap-1 transition-colors"
              >
                <ArrowLeft className="size-3.5" />
                Back to sign in
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  /* ─── Reset Password View ──────────────────────────────────── */
  if (view === 'reset') {
    if (resetSuccess) {
      return (
        <div className={`min-h-dvh w-full flex flex-col items-center overflow-y-auto ${gradientBg} px-4 py-6 sm:px-6 sm:py-8 relative`}>
          <GridPattern />
          <div className={leftPanelBase + ' p-8 sm:p-10 max-w-md w-full relative z-10 my-auto'}>
            <div className="absolute inset-0 bg-gradient-to-t from-purple-900/30 to-transparent pointer-events-none" />
            <div className="relative z-10 text-center space-y-4 py-4">
              <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-green-500/20 border border-green-400/30">
                <CheckCircle2 className="size-8 text-green-400" />
              </div>
              <div>
                <h2 className="text-xl font-semibold text-white">Password reset!</h2>
                <p className="text-sm text-purple-200/70 mt-2">
                  Your password has been changed successfully. You can now sign in with your new password.
                </p>
              </div>
              <Button
                onClick={goBackToSignIn}
                className="mt-4 rounded-full bg-white/10 hover:bg-white/20 text-white"
                variant="outline"
              >
                <ArrowLeft className="size-4 mr-2" />
                Back to sign in
              </Button>
            </div>
          </div>
        </div>
      )
    }

    return (
      <div className={`min-h-dvh w-full flex flex-col items-center overflow-y-auto ${gradientBg} px-4 py-6 sm:px-6 sm:py-8 relative`}>
        <GridPattern />
        <div className={leftPanelBase + ' p-8 sm:p-10 max-w-md w-full relative z-10 my-auto'}>
          <div className="absolute inset-0 bg-gradient-to-t from-purple-900/30 to-transparent pointer-events-none" />
          <div className="relative z-10 space-y-6">
            <div className="flex flex-col items-center gap-3 text-center">
              <div className="flex size-14 items-center justify-center rounded-2xl bg-gradient-to-br from-pink-400 to-rose-400 text-white shadow-lg shadow-pink-500/30">
                <Building2 className="size-7" />
              </div>
              <div>
                <h1 className="text-2xl font-bold text-white">{hotelName}</h1>
                <p className="text-sm text-purple-200/70 mt-1">Set new password</p>
              </div>
            </div>

            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-white">Choose a new password</h2>
              <p className="text-sm text-purple-200/70">Enter your new password below (min. 8 characters)</p>
            </div>

            <form onSubmit={handleResetPassword} noValidate className="space-y-4">
              {resetError && (
                <div className="rounded-xl bg-red-500/20 border border-red-400/30 p-3 text-sm text-red-200">
                  {resetError}
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="newPassword" className="text-sm font-medium text-purple-200/80">New password</Label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-gray-400" />
                  <Input
                    id="newPassword"
                    type={showNewPassword ? 'text' : 'password'}
                    placeholder="Min. 8 characters"
                    value={newPassword}
                    onChange={e => { setNewPassword(e.target.value); setResetError(''); if (resetFieldErrors.newPassword) setResetFieldErrors(prev => ({ ...prev, newPassword: undefined })) }}
                    className="h-12 rounded-xl bg-gray-900/80 border-0 text-white placeholder:text-gray-500 focus-visible:ring-2 focus-visible:ring-pink-400/50 focus-visible:ring-offset-0 pl-11 pr-11"
                    autoComplete="new-password"
                    disabled={resetLoading}
                    aria-invalid={resetFieldErrors.newPassword ? true : undefined}
                    aria-describedby={resetFieldErrors.newPassword ? 'reset-newpassword-error' : undefined}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-200 transition-colors"
                  >
                    {showNewPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                  </button>
                </div>
                {resetFieldErrors.newPassword && (
                  <FieldError id="reset-newpassword-error">{resetFieldErrors.newPassword}</FieldError>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirmNewPassword" className="text-sm font-medium text-purple-200/80">Confirm new password</Label>
                <div className="relative">
                  <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-gray-400" />
                  <Input
                    id="confirmNewPassword"
                    type={showNewPassword ? 'text' : 'password'}
                    placeholder="Re-enter new password"
                    value={confirmNewPassword}
                    onChange={e => { setConfirmNewPassword(e.target.value); setResetError(''); if (resetFieldErrors.confirmNewPassword) setResetFieldErrors(prev => ({ ...prev, confirmNewPassword: undefined })) }}
                    className="h-12 rounded-xl bg-gray-900/80 border-0 text-white placeholder:text-gray-500 focus-visible:ring-2 focus-visible:ring-pink-400/50 focus-visible:ring-offset-0 pl-11"
                    autoComplete="new-password"
                    disabled={resetLoading}
                    aria-invalid={resetFieldErrors.confirmNewPassword ? true : undefined}
                    aria-describedby={resetFieldErrors.confirmNewPassword ? 'reset-confirm-error' : undefined}
                  />
                </div>
                {resetFieldErrors.confirmNewPassword && (
                  <FieldError id="reset-confirm-error">{resetFieldErrors.confirmNewPassword}</FieldError>
                )}
              </div>

              <Button
                type="submit"
                className={coralButton}
                disabled={resetLoading}
              >
                {resetLoading ? (
                  <><Loader2 className="size-4 animate-spin mr-2" /> Resetting...</>
                ) : (
                  'Reset password'
                )}
              </Button>
            </form>

            <div className="text-center">
              <button
                type="button"
                onClick={goBackToSignIn}
                className="text-sm text-gray-400 hover:text-gray-200 inline-flex items-center gap-1 transition-colors"
              >
                <ArrowLeft className="size-3.5" />
                Back to sign in
              </button>
            </div>
          </div>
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
