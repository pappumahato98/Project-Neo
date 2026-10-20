'use client'

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import {
  Shield, Key, CalendarDays, CheckCircle, XCircle, Users, Building2,
  BedDouble, CreditCard, Headphones, Info, Package, ArrowUpRight,
  Globe, Clock,
} from 'lucide-react'
import { cn } from '@/lib/utils'

const LICENSE_INFO = {
  type: 'Enterprise',
  key: process.env.NEXT_PUBLIC_LICENSE_KEY || 'MRDN-ENT-2026-DEMO-DEMO-DEMO',
  validUntil: process.env.NEXT_PUBLIC_LICENSE_EXPIRY || '2027-03-15',
  status: 'active' as const,
  activatedAt: process.env.NEXT_PUBLIC_LICENSE_ACTIVATED || '2025-03-15',
  licensedTo: process.env.NEXT_PUBLIC_LICENSE_NAME || 'Meridian Grand Hotel & Spa',
  contactEmail: process.env.NEXT_PUBLIC_LICENSE_EMAIL || 'admin@meridianhotel.com',
}

const MODULES_INCLUDED = [
  { name: 'Front Desk', included: true, icon: '🏨' },
  { name: 'Room Management', included: true, icon: '🛏️' },
  { name: 'Reservations', included: true, icon: '📅' },
  { name: 'Guest CRM', included: true, icon: '👤' },
  { name: 'Point of Sale', included: true, icon: '🍽️' },
  { name: 'Housekeeping', included: true, icon: '🧹' },
  { name: 'Accounting', included: true, icon: '💰' },
  { name: 'HR & Payroll', included: true, icon: '👥' },
  { name: 'Inventory', included: true, icon: '📦' },
  { name: 'Revenue Mgmt', included: true, icon: '📈' },
  { name: 'Channel Manager', included: true, icon: '🌐' },
  { name: 'Events & Banquet', included: true, icon: '🎉' },
  { name: 'AI Pricing', included: false, icon: '🤖' },
  { name: 'Multi-Property', included: false, icon: '🏢' },
  { name: 'API Gateway', included: true, icon: '🔗' },
]

const USAGE_LIMITS = [
  { resource: 'Users', used: 12, limit: 50, icon: Users },
  { resource: 'Properties', used: 1, limit: 5, icon: Building2 },
  { resource: 'Rooms', used: 120, limit: 500, icon: BedDouble },
  { resource: 'API Calls/day', used: 2450, limit: 10000, icon: Globe },
]

const SYSTEM_INFO = {
  version: '2.4.1',
  buildDate: '2026-09-15',
  environment: process.env.NODE_ENV === 'production' ? 'Production' : 'Development',
  nodeVersion: '22.x',
  database: 'SQLite (Production: PostgreSQL)',
  framework: 'Next.js 16',
}

export function LicenseManagementView() {
  const daysUntilExpiry = Math.floor((new Date(LICENSE_INFO.validUntil).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
  const isExpiringSoon = daysUntilExpiry < 90

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-100 dark:bg-emerald-900/30">
          <Shield className="size-5 text-emerald-600" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">License Management</h1>
          <p className="text-sm text-muted-foreground">View license details and system information</p>
        </div>
      </div>

      {/* License Status */}
      <Card className={cn('border-l-4', isExpiringSoon ? 'border-l-amber-400' : 'border-l-emerald-400')}>
        <CardContent className="p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <Badge className={cn('text-xs', LICENSE_INFO.status === 'active' ? 'bg-emerald-600' : 'bg-red-600')}>
                  {LICENSE_INFO.status === 'active' ? <CheckCircle className="mr-1 size-3" /> : <XCircle className="mr-1 size-3" />}
                  {LICENSE_INFO.status === 'active' ? 'Active' : 'Inactive'}
                </Badge>
                <Badge variant="outline" className="text-xs">{LICENSE_INFO.type} Edition</Badge>
              </div>
              <h2 className="mt-2 text-xl font-bold">{LICENSE_INFO.licensedTo}</h2>
              <p className="text-sm text-muted-foreground">{LICENSE_INFO.contactEmail}</p>
            </div>
            <div className="text-right">
              <p className="text-sm text-muted-foreground">Valid Until</p>
              <p className={cn('text-lg font-semibold', isExpiringSoon ? 'text-amber-600' : 'text-emerald-600')}>
                {new Date(LICENSE_INFO.validUntil).toLocaleDateString('en', { year: 'numeric', month: 'long', day: 'numeric' })}
              </p>
              <p className={cn('text-xs', isExpiringSoon ? 'text-amber-600' : 'text-muted-foreground')}>
                {daysUntilExpiry > 0 ? `${daysUntilExpiry} days remaining` : 'Expired'}
              </p>
            </div>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">License Key</p>
              <p className="mt-1 font-mono text-xs font-semibold">{LICENSE_INFO.key}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Activated</p>
              <p className="mt-1 text-sm font-semibold">{new Date(LICENSE_INFO.activatedAt).toLocaleDateString()}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Support Plan</p>
              <p className="mt-1 text-sm font-semibold">Priority 24/7</p>
            </div>
          </div>
          <div className="mt-4 flex gap-2">
            <Button variant="outline" size="sm" className="gap-1" onClick={() => { alert('License renewal is handled through the Meridian support portal. Contact: support@meridianhotel.com') }}>
              <ArrowUpRight className="size-3.5" /> Renew License
            </Button>
            <Button variant="outline" size="sm" className="gap-1">
              <ArrowUpRight className="size-3.5" /> Upgrade Plan
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Module Entitlements */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><Package className="size-4 text-violet-600" /> Module Entitlements</CardTitle>
            <CardDescription>Modules included in your license</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-2 sm:grid-cols-2">
              {MODULES_INCLUDED.map(m => (
                <div key={m.name} className={cn('flex items-center gap-2 rounded-lg border p-2.5', !m.included && 'opacity-50')}>
                  <span className="text-lg">{m.icon}</span>
                  <span className="flex-1 text-sm font-medium">{m.name}</span>
                  {m.included ? <CheckCircle className="size-4 text-emerald-500" /> : <XCircle className="size-4 text-red-400" />}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Usage vs Limits */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><Users className="size-4 text-sky-600" /> Usage & Limits</CardTitle>
            <CardDescription>Current usage against license limits</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {USAGE_LIMITS.map(u => {
              const pct = Math.round((u.used / u.limit) * 100)
              return (
                <div key={u.resource} className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <u.icon className="size-4 text-sky-600" />
                      <span className="text-sm">{u.resource}</span>
                    </div>
                    <span className={cn('text-xs font-medium', pct > 80 ? 'text-red-600' : pct > 60 ? 'text-amber-600' : 'text-emerald-600')}>
                      {u.used.toLocaleString()} / {u.limit.toLocaleString()} ({pct}%)
                    </span>
                  </div>
                  <Progress value={pct} className="h-2" />
                </div>
              )
            })}
          </CardContent>
        </Card>
      </div>

      {/* System Information */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><Info className="size-4 text-amber-600" /> System Information</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[
              { label: 'Version', value: SYSTEM_INFO.version, icon: Package },
              { label: 'Build Date', value: SYSTEM_INFO.buildDate, icon: CalendarDays },
              { label: 'Environment', value: SYSTEM_INFO.environment, icon: Globe },
              { label: 'Framework', value: SYSTEM_INFO.framework, icon: Info },
              { label: 'Node.js', value: SYSTEM_INFO.nodeVersion, icon: Key },
              { label: 'Database', value: SYSTEM_INFO.database, icon: Shield },
            ].map(item => (
              <div key={item.label} className="flex items-center gap-3 rounded-lg border p-3">
                <item.icon className="size-4 text-amber-600" />
                <div>
                  <p className="text-xs text-muted-foreground">{item.label}</p>
                  <p className="text-sm font-medium">{item.value}</p>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
