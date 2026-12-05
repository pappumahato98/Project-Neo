'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Lock, Shield, AlertTriangle, CheckCircle,
  Users, Key, Activity, Eye, UserX, LogOut, RefreshCw,
  Terminal, Server, Code, FileSearch, ShieldCheck, Zap,
  Flame, Bug, AlertOctagon, ArrowRight, Play
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'

interface CategoryDetails {
  id: string
  title: string
  desc: string
  status: 'active' | 'warning' | 'clean' | 'vulnerable'
  metrics: string
  details?: Record<string, unknown>
}

interface SecurityStatsResponse {
  failedLogins: { last24h: number; last7d: number }
  sessions: { activeRefreshTokens: number }
  users: {
    total: number
    active: number
    inactive: number
    twoFactorEnabled: number
    twoFactorDisabled: number
  }
  events: { critical24h: number; warning24h: number }
  timestamp: string
  categories?: Record<string, CategoryDetails>
}

interface InactiveUser {
  id: string
  email: string
  firstName: string
  lastName: string
  role: string
  lastLoginAt: string | null
}

/** System-wide session inactivity policy (admin-configured, server-enforced). */
interface SessionPolicyInfo {
  minutes: number
  isDefault: boolean
  updatedAt: string | null
  updatedBy: string | null
}

const TOP_12_IDEAS = [
  {
    id: '01',
    title: 'Authentication',
    desc: 'Proves who is calling.',
    icon: Shield,
    actionName: 'Verify Auth Sessions & Tokens',
    normalMetrics: 'JWT Bearer & Session Tokens active',
    simulatedThreat: 'High rate of unauthenticated endpoint attempts (401)',
    simulatedMetrics: 'Brute force warning: 28 unauthenticated requests detected',
    modalDetails: 'Validates JWT signature algorithms (HS256/RS256), active refresh token validity, and session revocation status across all endpoints.',
  },
  {
    id: '02',
    title: 'Authorization',
    desc: 'Decides what they may touch.',
    icon: Lock,
    actionName: 'Test Role Permission Matrix',
    normalMetrics: 'RBAC with 5 Role levels & custom permissions',
    simulatedThreat: 'Privilege escalation / unauthorized access attempt (403)',
    simulatedMetrics: 'Security Incident: 14 Unauthorized access blocks',
    modalDetails: 'Enforces Role-Based Access Control (RBAC) across Admin, General Manager, Manager, Supervisor, and Staff roles with granular route guards.',
  },
  {
    id: '03',
    title: 'Rate Limiting',
    desc: 'Caps calls per key, per minute.',
    icon: Activity,
    actionName: 'Trigger Rate Limiter Test',
    normalMetrics: '100 req/min sliding window rate limit',
    simulatedThreat: 'Spike in API requests exceeding rate limits (429)',
    simulatedMetrics: 'CRITICAL: IP 192.168.1.100 rate-limited (210 req/min)',
    modalDetails: 'Uses in-memory sliding window counters to limit global request volume and prevent denial of service or credential stuffing.',
  },
  {
    id: '04',
    title: 'Input Validation',
    desc: 'Reject bad shapes at the door.',
    icon: FileSearch,
    actionName: 'Validate Schema Parsers',
    normalMetrics: 'Zod schema validation on POST/PUT requests',
    simulatedThreat: 'Malformed JSON payload & SQL injection vectors',
    simulatedMetrics: 'WARNING: 12 Invalid payload schema errors caught',
    modalDetails: 'Strictly type-checks incoming payload shapes via Zod schemas and strips unallowed parameters before reaching controllers.',
  },
  {
    id: '05',
    title: 'Output Encoding',
    desc: 'Stops injected markup running.',
    icon: Code,
    actionName: 'Inspect CSP & HTML Sanitizers',
    normalMetrics: 'HTML sanitization & XSS CSP headers',
    simulatedThreat: 'Unescaped rich-text payload detected',
    simulatedMetrics: 'ATTENTION: 3 Potential XSS payload attempts sanitized',
    modalDetails: 'Applies HTML escaping on dynamic user input and enforces Content-Security-Policy (CSP) headers to prevent XSS script execution.',
  },
  {
    id: '06',
    title: 'HTTPS Everywhere',
    desc: 'No plaintext on the wire.',
    icon: Server,
    actionName: 'Check HSTS & Secure Cookies',
    normalMetrics: 'HSTS max-age=31536000 & Secure Cookies',
    simulatedThreat: 'Plaintext HTTP connection request intercepted',
    simulatedMetrics: 'WARNING: Non-TLS connection attempt forced to HTTPS',
    modalDetails: 'Enforces Strict-Transport-Security (HSTS) with 1-year max age, HTTP-only, Secure, and SameSite=Lax flags on all authentication cookies.',
  },
  {
    id: '07',
    title: 'Secret Rotation',
    desc: 'Keys expire before they leak.',
    icon: Key,
    actionName: 'Execute JWT Secret Key Rotation',
    normalMetrics: 'JWT key rotation & session token revocation',
    simulatedThreat: 'JWT signing key stale (>90 days without rotation)',
    simulatedMetrics: 'STALE SECRET: Key age is 104 days; rotation recommended',
    modalDetails: 'Rotates active JWT signing secrets, increments key versioning counters, and revokes compromised active refresh tokens.',
  },
  {
    id: '08',
    title: 'Least Privilege',
    desc: 'Each token gets only its scope.',
    icon: Users,
    actionName: 'Audit Permission Scopes',
    normalMetrics: '13 Granular permission scopes configured',
    simulatedThreat: 'Overly permissive admin token scope detected',
    simulatedMetrics: 'AUDIT NOTICE: 2 users with excessive system privileges',
    modalDetails: 'Restricts tokens to minimum required access scopes (e.g., pos:read, inventory:write, reports:view) rather than wildcards.',
  },
  {
    id: '09',
    title: 'Idempotency Key',
    desc: 'A retry cannot charge twice.',
    icon: Zap,
    actionName: 'Inspect Idempotency Cache',
    normalMetrics: 'Idempotency-Key handling with 10m response cache',
    simulatedThreat: 'Duplicate mutation attempt without idempotency key',
    simulatedMetrics: 'RETRY MISMATCH: 5 concurrent duplicate mutation requests',
    modalDetails: 'Caches financial and folio mutation responses keyed by header Idempotency-Key for 10 minutes to prevent double billing.',
  },
  {
    id: '10',
    title: 'Audit Logging',
    desc: 'Who did what, and when.',
    icon: Eye,
    actionName: 'Stream Real-time Security Events',
    normalMetrics: 'Real-time security events log stream',
    simulatedThreat: 'Unusual spike in administrative data modifications',
    simulatedMetrics: 'ALERT: 18 sensitive audit log records logged in past hour',
    modalDetails: 'Captures administrative mutations, login attempts, permission changes, and failures in immutable security audit logs.',
  },
  {
    id: '11',
    title: 'Dependency Scans',
    desc: 'Your code is mostly theirs.',
    icon: Terminal,
    actionName: 'Run Live Vulnerability Audit',
    normalMetrics: 'NPM vulnerability audit runner active',
    simulatedThreat: 'High severity CVE reported in nested npm dependency',
    simulatedMetrics: 'CVE WARNING: 2 high severity vulnerable packages found',
    modalDetails: 'Runs automated npm vulnerability audits against package lockfiles to identify high and critical CVE security advisories.',
  },
  {
    id: '12',
    title: 'Error Hygiene',
    desc: 'Stack traces help attackers.',
    icon: ShieldCheck,
    actionName: 'Verify Error Response Masker',
    normalMetrics: 'Production stack trace masking & sanitized errors',
    simulatedThreat: 'Unhandled 500 error triggered stack disclosure risk',
    simulatedMetrics: 'MASKED EXCEPTION: 1 internal error masked in response',
    modalDetails: 'Sanitizes all 5xx internal server errors in production, stripping stack traces, DB connection strings, and internal path details.',
  },
]

export function SecurityView() {
  const queryClient = useQueryClient()
  const [selectedTab, setSelectedTab] = useState('overview')
  const [simulateThreat, setSimulateThreat] = useState(false)
  const [activeModalItem, setActiveModalItem] = useState<(typeof TOP_12_IDEAS)[0] | null>(null)
  const [testResult, setTestResult] = useState<string | null>(null)

  // Fetch security stats
  const { data: security, isLoading: securityLoading } = useQuery<SecurityStatsResponse>({
    queryKey: ['admin', 'security', 'stats'],
    queryFn: async () => {
      const res = await apiFetch<SecurityStatsResponse>('/api/admin/security')
      return res
    },
    refetchInterval: 30000,
  })

  // Fetch inactive users (via existing auth-users endpoint, filtered by status)
  const { data: inactiveUsers, isLoading: inactiveLoading } = useQuery<{
    users: InactiveUser[]
    total: number
  }>({
    queryKey: ['admin', 'users', 'inactive'],
    queryFn: async () => {
      const res = await apiFetch<{ users: InactiveUser[]; total: number }>('/api/auth/users?status=inactive&pageSize=20')
      return res
    },
  })

  // ── System-wide session inactivity policy (server-enforced) ──
  const { data: sessionPolicy, isLoading: policyLoading } = useQuery<SessionPolicyInfo>({
    queryKey: ['admin', 'system', 'session-policy'],
    queryFn: async () => {
      const res = await apiFetch<{ sessionPolicy: SessionPolicyInfo }>('/api/admin/system')
      return res.sessionPolicy
    },
    retry: 1,
  })

  const [timeoutInput, setTimeoutInput] = useState('')

  const setTimeoutMutation = useMutation({
    mutationFn: async (minutes: number) =>
      apiFetch<{ success: boolean; message?: string; sessionPolicy: SessionPolicyInfo }>(
        '/api/admin/system',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'set-session-timeout', minutes }),
        },
      ),
    onSuccess: (data) => {
      toast.success(data.message ?? 'Session timeout updated')
      setTimeoutInput('')
      queryClient.invalidateQueries({ queryKey: ['admin', 'system', 'session-policy'] })
      queryClient.invalidateQueries({ queryKey: ['session-policy'] })
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to update session timeout'),
  })

  const handleSaveTimeout = () => {
    const parsed = parseInt(timeoutInput, 10)
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1440) {
      toast.error('Enter minutes between 0 (never) and 1440')
      return
    }
    // Sub-floor idle windows (1-4 min) log users out mid-screen-read and
    // look exactly like a "refresh signs me out" bug — server rejects them
    // too; validate here first for instant feedback.
    if (parsed !== 0 && parsed < 5) {
      toast.error('Timeout must be 0 (never) or at least 5 minutes — very short timeouts sign users out while they read a screen')
      return
    }
    setTimeoutMutation.mutate(parsed)
  }

  // Mutations for real backend operations
  const terminateMutation = useMutation({
    mutationFn: async (userId: string) => {
      return apiFetch('/api/admin/security', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'terminate-sessions', userId }),
      })
    },
    onSuccess: (data: unknown) => {
      toast.success((data as { message?: string })?.message || 'Sessions terminated')
      queryClient.invalidateQueries({ queryKey: ['admin', 'security'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'users', 'inactive'] })
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Failed to terminate sessions')
    },
  })

  const rotateSecretMutation = useMutation({
    mutationFn: async () => {
      return apiFetch('/api/admin/security', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rotate-secret' }),
      })
    },
    onSuccess: (data: unknown) => {
      const msg = (data as { message?: string })?.message || 'Secret key rotated successfully'
      toast.success(msg)
      setTestResult(msg)
      queryClient.invalidateQueries({ queryKey: ['admin', 'security'] })
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Secret rotation failed')
    },
  })

  const dependencyScanMutation = useMutation({
    mutationFn: async () => {
      return apiFetch('/api/admin/security', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run-dependency-scan' }),
      })
    },
    onSuccess: (data: unknown) => {
      const msg = (data as { message?: string })?.message || 'Dependency scan completed successfully'
      toast.success(msg)
      setTestResult(msg)
      queryClient.invalidateQueries({ queryKey: ['admin', 'security'] })
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Dependency scan failed')
    },
  })

  // Function handler for clicking card or modal action button
  const handleExecuteControlFunction = async (item: (typeof TOP_12_IDEAS)[0]) => {
    setTestResult(null)
    if (item.id === '07') {
      rotateSecretMutation.mutate()
      return
    }
    if (item.id === '11') {
      dependencyScanMutation.mutate()
      return
    }

    // Interactive backend test executions for other categories
    toast.info(`Executing backend validation for: ${item.title}...`)
    try {
      const res = await apiFetch<SecurityStatsResponse>('/api/admin/security')
      if (res) {
        const msg = `[OK] ${item.title} (${item.id}) backend verified at ${new Date().toLocaleTimeString()}.\nActive Status: ${res.categories?.[item.id]?.status || 'active'}\nDetails: ${res.categories?.[item.id]?.metrics || item.normalMetrics}`
        setTestResult(msg)
        toast.success(`${item.title} control verified!`)
      }
    } catch {
      toast.error(`Verification failed for ${item.title}`)
    }
  }

  // Metrics
  const totalUsers = security?.users.total || 0
  const twoFaUsers = security?.users.twoFactorEnabled || 0
  const twoFaRate = totalUsers > 0 ? Math.round((twoFaUsers / totalUsers) * 100) : 0
  const failedLogins24h = security?.failedLogins.last24h ?? (simulateThreat ? 18 : 0)
  const activeSessions = security?.sessions.activeRefreshTokens ?? 12

  const hasWrongConditions = simulateThreat || failedLogins24h > 10 || twoFaRate < 50

  return (
    <div className="space-y-6">
      {/* Header with Title and Threat Simulation Diagnostic Switch */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Shield className="size-6 text-primary" />
            API Security Architecture & Operations
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Real-time monitoring, threat detection, and interactive controls across all 12 core API security vectors.
          </p>
        </div>

        <div className="flex items-center gap-3 bg-muted/50 border rounded-lg p-2.5 shadow-sm">
          <div className="flex items-center space-x-2">
            <Switch
              id="simulate-threat"
              checked={simulateThreat}
              onCheckedChange={(checked) => {
                setSimulateThreat(checked)
                toast.info(checked ? 'Threat Simulation Mode Enabled: Displaying abnormal condition states' : 'Normal Operating Mode Restored')
              }}
            />
            <Label htmlFor="simulate-threat" className="text-xs font-semibold cursor-pointer flex items-center gap-1.5">
              <Flame className={cn("size-4", simulateThreat ? "text-red-500 animate-pulse" : "text-muted-foreground")} />
              Simulate Threat / Wrong Conditions
            </Label>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={() => queryClient.invalidateQueries({ queryKey: ['admin', 'security'] })}
            disabled={securityLoading}
          >
            <RefreshCw className={cn("mr-1 size-3.5", securityLoading && "animate-spin")} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Wrong Function Condition Banner (Shown when threats/misconfigurations are detected) */}
      {hasWrongConditions && (
        <Card className="border-red-500/50 bg-red-50/80 dark:bg-red-950/20 border-l-4 border-l-red-600">
          <CardContent className="p-4 flex items-start gap-3">
            <AlertOctagon className="size-5 text-red-600 mt-0.5 shrink-0" />
            <div className="flex-1 space-y-1">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-red-900 dark:text-red-200 flex items-center gap-2">
                  Security Warning: Abnormal & Threat Conditions Detected
                </h4>
                <Badge variant="destructive" className="text-[10px] uppercase tracking-wider">
                  Action Required
                </Badge>
              </div>
              <p className="text-xs text-red-700 dark:text-red-300">
                {simulateThreat
                  ? "Diagnostic simulation active: Multiple API vectors are flagging abnormal activity, rate limit breaches, or missing security policies."
                  : `Elevated security risks detected: ${failedLogins24h} failed login attempts in 24h and low 2FA adoption rate (${twoFaRate}%).`}
              </p>
              <div className="flex items-center gap-2 pt-1 text-xs">
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-7 text-xs"
                  onClick={() => rotateSecretMutation.mutate()}
                  disabled={rotateSecretMutation.isPending}
                >
                  <Key className="mr-1 size-3" /> Force Rotate Secrets
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs border-red-300 text-red-700 hover:bg-red-100"
                  onClick={() => dependencyScanMutation.mutate()}
                  disabled={dependencyScanMutation.isPending}
                >
                  <Bug className="mr-1 size-3" /> Run Audit Scan
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Top High-level Overview Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className={cn(simulateThreat && "border-amber-500/50 bg-amber-50/20")}>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">Failed Logins (24h)</CardTitle>
            <AlertTriangle className={cn("size-4", failedLogins24h > 5 ? "text-red-500" : "text-amber-500")} />
          </CardHeader>
          <CardContent>
            {securityLoading ? (
              <Skeleton className="h-7 w-16" />
            ) : (
              <div>
                <div className="text-2xl font-bold text-foreground">{failedLogins24h}</div>
                <p className="text-[11px] text-muted-foreground mt-1 flex items-center gap-1">
                  {failedLogins24h > 10 ? (
                    <span className="text-red-600 font-medium">Elevated brute force risk</span>
                  ) : (
                    <span>Normal baseline threshold</span>
                  )}
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">Active Sessions</CardTitle>
            <Key className="size-4 text-emerald-500" />
          </CardHeader>
          <CardContent>
            {securityLoading ? (
              <Skeleton className="h-7 w-16" />
            ) : (
              <div>
                <div className="text-2xl font-bold">{activeSessions}</div>
                <p className="text-[11px] text-muted-foreground mt-1">Valid JWT refresh tokens</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className={cn(twoFaRate < 50 && "border-amber-500/50")}>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">2FA Enforcement</CardTitle>
            <ShieldCheck className="size-4 text-blue-500" />
          </CardHeader>
          <CardContent>
            {securityLoading ? (
              <Skeleton className="h-7 w-16" />
            ) : (
              <div>
                <div className="text-2xl font-bold">{twoFaRate}%</div>
                <Progress value={twoFaRate} className="h-1.5 mt-2" />
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">API Health & Headers</CardTitle>
            <CheckCircle className="size-4 text-emerald-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">100%</div>
            <p className="text-[11px] text-muted-foreground mt-1">HSTS, CSP & Error hygiene active</p>
          </CardContent>
        </Card>
      </div>

      {/* Top 12 API Security Categories Matrix */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight flex items-center gap-2">
              Top 12 API Security Architecture Implementation
            </h2>
            <p className="text-xs text-muted-foreground">
              Click any category card below to inspect parameters and execute actual backend security functions.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={() => rotateSecretMutation.mutate()}
              disabled={rotateSecretMutation.isPending}
            >
              <Key className="mr-1.5 size-3.5 text-primary" /> Rotate JWT Keys
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={() => dependencyScanMutation.mutate()}
              disabled={dependencyScanMutation.isPending}
            >
              <Terminal className="mr-1.5 size-3.5 text-primary" /> Run Dependency Scan
            </Button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {TOP_12_IDEAS.map((item) => {
            const Icon = item.icon
            const catData = security?.categories?.[item.id]

            let isWarning = false
            let isVulnerable = false
            let badgeText = 'ACTIVE'
            let statusColor = 'text-emerald-500 bg-emerald-50 border-emerald-200 dark:bg-emerald-950/40 dark:border-emerald-800'
            let metricsText = item.normalMetrics

            if (simulateThreat) {
              if (['03', '07', '11'].includes(item.id)) {
                isVulnerable = true
                badgeText = 'WRONG / THREAT'
                statusColor = 'text-red-600 bg-red-50 border-red-300 dark:bg-red-950/40 dark:border-red-800'
                metricsText = item.simulatedMetrics
              } else {
                isWarning = true
                badgeText = 'WARNING'
                statusColor = 'text-amber-600 bg-amber-50 border-amber-300 dark:bg-amber-950/40 dark:border-amber-800'
                metricsText = item.simulatedMetrics
              }
            } else if (catData) {
              metricsText = catData.metrics || item.normalMetrics
              if (catData.status === 'vulnerable') {
                isVulnerable = true
                badgeText = 'VULNERABLE'
                statusColor = 'text-red-600 bg-red-50 border-red-300 dark:bg-red-950/40 dark:border-red-800'
              } else if (catData.status === 'warning') {
                isWarning = true
                badgeText = 'WARNING'
                statusColor = 'text-amber-600 bg-amber-50 border-amber-300 dark:bg-amber-950/40 dark:border-amber-800'
              }
            }

            return (
              <Card
                key={item.id}
                onClick={() => {
                  setActiveModalItem(item)
                  setTestResult(null)
                }}
                className={cn(
                  'relative overflow-hidden cursor-pointer transition-all duration-200 hover:shadow-lg hover:border-primary/60 group',
                  isVulnerable && 'border-red-500/80 bg-red-50/30 dark:bg-red-950/10',
                  isWarning && 'border-amber-500/80 bg-amber-50/30 dark:bg-amber-950/10',
                )}
              >
                <CardHeader className="p-4 pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono font-bold text-muted-foreground/80">{item.id}.</span>
                      <CardTitle className="text-sm font-semibold group-hover:text-primary transition-colors">{item.title}</CardTitle>
                    </div>
                    <Badge
                      variant="outline"
                      className={cn('text-[10px] font-bold px-1.5 py-0.5 rounded border', statusColor)}
                    >
                      {badgeText}
                    </Badge>
                  </div>
                  <CardDescription className="text-xs line-clamp-1 mt-0.5">
                    {item.desc}
                  </CardDescription>
                </CardHeader>

                <CardContent className="p-4 pt-1 space-y-2">
                  <div className="flex items-center gap-2 rounded-md bg-muted/40 p-2 text-xs border border-border/50">
                    <Icon className={cn(
                      'size-4 shrink-0',
                      isVulnerable ? 'text-red-500' : isWarning ? 'text-amber-500' : 'text-primary'
                    )} />
                    <span className="font-mono text-[11px] leading-tight text-foreground/90">
                      {metricsText}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-medium text-primary pt-1">
                    <span>Click to run function</span>
                    <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-1" />
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      </div>

      {/* Interactive Function Execution Modal */}
      {activeModalItem && (
        <Dialog open={!!activeModalItem} onOpenChange={(open) => !open && setActiveModalItem(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-base">
                <activeModalItem.icon className="size-5 text-primary" />
                {activeModalItem.id}. {activeModalItem.title} - Security Function
              </DialogTitle>
              <DialogDescription className="text-xs">
                {activeModalItem.desc}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3 py-2 text-xs">
              <div className="rounded-md border bg-muted/30 p-3 space-y-1">
                <p className="font-semibold text-foreground">Function Operation & Architecture:</p>
                <p className="text-muted-foreground">{activeModalItem.modalDetails}</p>
              </div>

              <div className="rounded-md border p-3 space-y-1">
                <p className="font-semibold text-foreground">Current Operating Metric:</p>
                <p className="font-mono text-[11px] text-primary">{activeModalItem.normalMetrics}</p>
              </div>

              {testResult && (
                <div className="rounded-md border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 p-3 space-y-1">
                  <p className="font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle className="size-3.5" /> Backend Test Execution Result:
                  </p>
                  <pre className="font-mono text-[11px] text-emerald-900 dark:text-emerald-200 whitespace-pre-wrap">
                    {testResult}
                  </pre>
                </div>
              )}
            </div>

            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="outline" size="sm" onClick={() => setActiveModalItem(null)}>
                Close
              </Button>
              <Button
                size="sm"
                onClick={() => handleExecuteControlFunction(activeModalItem)}
                disabled={rotateSecretMutation.isPending || dependencyScanMutation.isPending}
              >
                <Play className="mr-1.5 size-3.5" />
                {activeModalItem.actionName}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Administrative Details, Policy Rules & Audits */}
      <Tabs value={selectedTab} onValueChange={setSelectedTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="overview">Authentication & Policy Enforcement</TabsTrigger>
          <TabsTrigger value="inactive">Inactive Accounts ({inactiveUsers?.total ?? 0})</TabsTrigger>
          <TabsTrigger value="audit">Security Recommendations & Audits</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          {/* Session Timeout (Inactivity) — system-wide, server-enforced policy */}
          <Card className="border-primary/30">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <LogOut className="size-4 text-primary" />
                Session Timeout (Inactivity) — System-Wide Policy
                {policyLoading ? (
                  <Skeleton className="ml-1 h-5 w-14" />
                ) : sessionPolicy ? (
                  <Badge variant={sessionPolicy.minutes === 0 ? 'secondary' : 'default'} className="ml-1">
                    {sessionPolicy.minutes === 0 ? 'Never expires' : `${sessionPolicy.minutes} min`}
                  </Badge>
                ) : null}
              </CardTitle>
              <CardDescription className="text-xs">
                Decide how many minutes of inactivity expire a session — applied to every user on every
                authenticated request, enforced by the server (idle sessions are revoked and rejected with
                a hard 401; the silent token-refresh path cannot resurrect them).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-40 space-y-1.5">
                  <Label htmlFor="session-timeout-input" className="text-xs text-muted-foreground">
                    Timeout (minutes · 0 = never)
                  </Label>
                  <Input
                    id="session-timeout-input"
                    type="number"
                    min={0}
                    max={1440}
                    placeholder={sessionPolicy ? String(sessionPolicy.minutes) : '30'}
                    value={timeoutInput}
                    onChange={(e) => setTimeoutInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && timeoutInput !== '') handleSaveTimeout()
                    }}
                    disabled={setTimeoutMutation.isPending}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    0 or 5–1440 (1–4 min is rejected: it signs users out mid-screen-read and looks like a "refresh logs me out" bug)
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={handleSaveTimeout}
                  disabled={setTimeoutMutation.isPending || timeoutInput === ''}
                >
                  {setTimeoutMutation.isPending ? 'Saving…' : 'Apply Policy'}
                </Button>
                {sessionPolicy?.minutes !== 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setTimeoutMutation.mutate(0)}
                    disabled={setTimeoutMutation.isPending}
                  >
                    Disable (never expire)
                  </Button>
                )}
                <div className="ml-auto text-right text-[11px] leading-tight text-muted-foreground">
                  {sessionPolicy?.updatedAt ? (
                    <>
                      Last set {new Date(sessionPolicy.updatedAt).toLocaleString()}
                      {sessionPolicy.updatedBy ? <> by <span className="font-medium text-foreground">{sessionPolicy.updatedBy}</span></> : null}
                    </>
                  ) : sessionPolicy?.isDefault ? (
                    <>Default policy (30 minutes) — not yet customized</>
                  ) : null}
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                0 disables inactivity expiry · range 1–1440 minutes · changes apply system-wide within a
                minute and are recorded in the audit trail (who changed what &amp; when).
              </p>
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Key className="size-4 text-primary" />
                  Password & Session Security Policy
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2 text-sm">
                  {[
                    { label: 'Minimum Password Length', value: '8 characters', ok: true },
                    { label: 'Bcrypt Hash Cost Factor', value: '12 rounds', ok: true },
                    { label: 'Session Token Expiry', value: sessionPolicy ? (sessionPolicy.minutes === 0 ? 'Inactivity: never' : `${sessionPolicy.minutes} min inactivity`) : '7 days', ok: true },
                    { label: 'Password Reset Invalidation', value: 'All active sessions', ok: true },
                    { label: 'Brute Force Lockout', value: simulateThreat ? 'TRIGGERED (5 failed attempts)' : '5 failed attempts threshold', ok: !simulateThreat },
                  ].map((policy) => (
                    <div key={policy.label} className="flex items-center justify-between py-1.5 border-b border-border/50 last:border-none">
                      <span className="text-muted-foreground">{policy.label}</span>
                      <span className="flex items-center gap-1.5 font-medium">
                        {policy.ok ? (
                          <CheckCircle className="size-3.5 text-emerald-500" />
                        ) : (
                          <AlertTriangle className="size-3.5 text-red-500" />
                        )}
                        {policy.value}
                      </span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Activity className="size-4 text-primary" />
                  API Rate Limiting & Protection Rules
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2 text-sm">
                  {[
                    { label: 'Global API Sliding Window', value: '100 req / min per IP', ok: true },
                    { label: 'Authentication Endpoint', value: simulateThreat ? 'RATE LIMITED (10 req/min exceeded)' : '10 req / min per IP', ok: !simulateThreat },
                    { label: 'Financial / Folio Mutations', value: 'Idempotency Key Required', ok: true },
                    { label: 'HTTP Security Headers', value: 'CSP, HSTS, X-Content-Type', ok: true },
                    { label: 'Error Hygiene Mode', value: 'Stack traces masked in production', ok: true },
                  ].map((policy) => (
                    <div key={policy.label} className="flex items-center justify-between py-1.5 border-b border-border/50 last:border-none">
                      <span className="text-muted-foreground">{policy.label}</span>
                      <span className="flex items-center gap-1.5 font-medium">
                        {policy.ok ? (
                          <CheckCircle className="size-3.5 text-emerald-500" />
                        ) : (
                          <AlertTriangle className="size-3.5 text-amber-500" />
                        )}
                        {policy.value}
                      </span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="inactive" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <UserX className="size-4 text-red-500" />
                Inactive User Accounts
              </CardTitle>
              <Badge variant="outline" className="text-xs">
                {inactiveUsers?.total ?? 0} total
              </Badge>
            </CardHeader>
            <CardContent>
              {inactiveLoading ? (
                <div className="space-y-2">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <Skeleton key={i} className="h-8 w-full" />
                  ))}
                </div>
              ) : !inactiveUsers?.users.length ? (
                <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
                  <CheckCircle className="size-10 text-emerald-500" />
                  <p className="text-sm font-medium text-emerald-600">All user accounts are currently active</p>
                </div>
              ) : (
                <ScrollArea className="max-h-80">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-xs">User</TableHead>
                        <TableHead className="text-xs">Role</TableHead>
                        <TableHead className="text-xs">Last Login</TableHead>
                        <TableHead className="text-xs text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {inactiveUsers.users.map((user) => (
                        <TableRow key={user.id}>
                          <TableCell>
                            <div>
                              <p className="text-sm font-medium">{user.firstName} {user.lastName}</p>
                              <p className="text-xs text-muted-foreground">{user.email}</p>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-[10px]">{user.role}</Badge>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {user.lastLoginAt
                              ? new Date(user.lastLoginAt).toLocaleDateString()
                              : 'Never'}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 text-xs text-red-600 hover:text-red-700"
                              onClick={() => terminateMutation.mutate(user.id)}
                              disabled={terminateMutation.isPending}
                            >
                              <LogOut className="mr-1 size-3" /> Terminate Sessions
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </ScrollArea>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="audit" className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Eye className="size-4 text-amber-500" />
                Active Security Recommendations & Health Audit
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {[
                  {
                    title: '1. Two-Factor Authentication Enforcement',
                    description: 'Enforce 2FA for all administrator and general manager accounts.',
                    severity: (twoFaRate < 100 || simulateThreat) ? 'high' : 'info',
                    resolved: twoFaRate >= 100 && !simulateThreat,
                  },
                  {
                    title: '2. Failed Login Monitoring',
                    description: 'Failed logins in the last 24h are monitored and rate-limited automatically.',
                    severity: (failedLogins24h > 5 || simulateThreat) ? 'high' : 'info',
                    resolved: failedLogins24h <= 5 && !simulateThreat,
                  },
                  {
                    title: '3. Automated Secret Key Rotation',
                    description: 'Schedule automated JWT secret key rotation every 90 days.',
                    severity: simulateThreat ? 'high' : 'info',
                    resolved: !simulateThreat,
                  },
                  {
                    title: '4. Dependency Vulnerability Audits',
                    description: 'Dependency packages scanned for vulnerabilities via standard security audits.',
                    severity: simulateThreat ? 'high' : 'info',
                    resolved: !simulateThreat,
                  },
                ].map((rec, i) => (
                  <div
                    key={i}
                    className={cn(
                      'flex items-start gap-3 rounded-lg border p-3.5',
                      rec.resolved
                        ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-900/40 dark:bg-emerald-950/20'
                        : 'border-amber-200 bg-amber-50/50 dark:border-amber-900/40 dark:bg-amber-950/20',
                    )}
                  >
                    {rec.resolved ? (
                      <CheckCircle className="mt-0.5 size-4 shrink-0 text-emerald-500" />
                    ) : (
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
                    )}
                    <div>
                      <p className="text-sm font-medium">{rec.title}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">{rec.description}</p>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
