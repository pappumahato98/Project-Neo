'use client'

import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Separator } from '@/components/ui/separator'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Globe, CreditCard, Calculator, MessageSquare, RefreshCw, Link2, Unlink,
  CheckCircle, XCircle, Settings2, Activity, Webhook, ArrowRightLeft, Eye,
  Save, HardDrive,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { GoogleDriveSetupCard } from './GoogleDriveSetupCard'

interface Integration {
  id: string; name: string; category: string; icon: typeof Globe; color: string; bg: string
  connected: boolean; syncStatus: string; lastSync: string | null
}

const DEFAULT_INTEGRATIONS: Integration[] = [
  { id: 'booking-com', name: 'Booking.com', category: 'OTA Channel', icon: Globe, color: 'text-sky-600', bg: 'bg-sky-100 dark:bg-sky-900/30', connected: false, syncStatus: 'disconnected', lastSync: null },
  { id: 'agoda', name: 'Agoda', category: 'OTA Channel', icon: Globe, color: 'text-rose-600', bg: 'bg-rose-100 dark:bg-rose-900/30', connected: false, syncStatus: 'disconnected', lastSync: null },
  { id: 'expedia', name: 'Expedia', category: 'OTA Channel', icon: Globe, color: 'text-amber-600', bg: 'bg-amber-100 dark:bg-amber-900/30', connected: false, syncStatus: 'disconnected', lastSync: null },
  { id: 'khalti', name: 'Khalti', category: 'Payment Gateway', icon: CreditCard, color: 'text-violet-600', bg: 'bg-violet-100 dark:bg-violet-900/30', connected: false, syncStatus: 'disconnected', lastSync: null },
  { id: 'esewa', name: 'eSewa', category: 'Payment Gateway', icon: CreditCard, color: 'text-emerald-600', bg: 'bg-emerald-100 dark:bg-emerald-900/30', connected: false, syncStatus: 'disconnected', lastSync: null },
  { id: 'ime-pay', name: 'IME Pay', category: 'Payment Gateway', icon: CreditCard, color: 'text-sky-600', bg: 'bg-sky-100 dark:bg-sky-900/30', connected: false, syncStatus: 'disconnected', lastSync: null },
  { id: 'tally', name: 'Tally ERP', category: 'Accounting', icon: Calculator, color: 'text-red-600', bg: 'bg-red-100 dark:bg-red-900/30', connected: false, syncStatus: 'disconnected', lastSync: null },
  { id: 'swift', name: 'SWIFT Banking', category: 'Accounting', icon: Calculator, color: 'text-slate-600', bg: 'bg-slate-100 dark:bg-slate-900/30', connected: false, syncStatus: 'disconnected', lastSync: null },
  { id: 'twilio', name: 'Twilio', category: 'Communication', icon: MessageSquare, color: 'text-red-600', bg: 'bg-red-100 dark:bg-red-900/30', connected: false, syncStatus: 'disconnected', lastSync: null },
  { id: 'sendgrid', name: 'SendGrid', category: 'Communication', icon: MessageSquare, color: 'text-teal-600', bg: 'bg-teal-100 dark:bg-teal-900/30', connected: false, syncStatus: 'disconnected', lastSync: null },
]

export function IntegrationsView() {
  const qc = useQueryClient()
  const [integrations, setIntegrations] = useState<Integration[]>(DEFAULT_INTEGRATIONS)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [showGoogleDrive, setShowGoogleDrive] = useState(true)

  const selected = integrations.find(i => i.id === selectedId)

  // Fetch settings for integration states
  const { data: settings, isLoading: settingsLoading } = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiFetch<Record<string, unknown>>('/api/settings'),
    retry: 1,
  })

  // Load integration states from settings
  useEffect(() => {
    if (settings) {
      const integrationState = settings.integrationState as string | undefined
      if (integrationState) {
        try {
          const saved = JSON.parse(integrationState) as Record<string, { connected: boolean; lastSync: string | null }>
          const updated = DEFAULT_INTEGRATIONS.map(i => {
            const s = saved[i.id]
            return s ? { ...i, connected: s.connected, syncStatus: s.connected ? 'active' : 'disconnected', lastSync: s.lastSync } : i
          })
          queueMicrotask(() => setIntegrations(updated))
        } catch { /* ignore parse errors */ }
      }
    }
  }, [settings])

  // Save mutation
  const saveMutation = useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      apiFetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings'] })
    },
    onError: () => toast.error('Failed to save'),
  })

  const toggleConnection = (id: string) => {
    setIntegrations(prev => {
      const updated = prev.map(i =>
        i.id === id ? { ...i, connected: !i.connected, syncStatus: !i.connected ? 'active' : 'disconnected', lastSync: !i.connected ? 'Just now' : null } : i
      )
      // Persist to settings API
      const state: Record<string, { connected: boolean; lastSync: string | null }> = {}
      for (const i of updated) {
        state[i.id] = { connected: i.connected, lastSync: i.lastSync }
      }
      saveMutation.mutate({ integrationState: JSON.stringify(state) })
      return updated
    })
    const integ = integrations.find(i => i.id === id)
    toast.success(integ?.connected ? `${integ.name} disconnected` : `${integ?.name} connected`)
  }

  const categories = [...new Set(integrations.map(i => i.category))]

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-sky-100 dark:bg-sky-900/30">
          <Globe className="size-5 text-sky-600" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Integrations</h1>
          <p className="text-sm text-muted-foreground">Connect external services and channels</p>
        </div>
      </div>

      {/* Google Drive — Always visible at top with 1-click setup */}
      {showGoogleDrive && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <HardDrive className="size-4 text-amber-600" />
            <h2 className="text-lg font-semibold">Cloud Storage</h2>
          </div>
          <GoogleDriveSetupCard />
        </div>
      )}

      <Tabs defaultValue="all" className="space-y-4">
        <TabsList className="flex-wrap">
          <TabsTrigger value="all">All</TabsTrigger>
          {categories.map(cat => (
            <TabsTrigger key={cat} value={cat}>{cat}</TabsTrigger>
          ))}
          <TabsTrigger value="webhooks" className="gap-1.5"><Webhook className="size-3.5" /> Webhooks</TabsTrigger>
          <TabsTrigger value="logs" className="gap-1.5"><Activity className="size-3.5" /> Logs</TabsTrigger>
        </TabsList>

        {['all', ...categories].map(tab => (
          <TabsContent key={tab} value={tab}>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {integrations
                .filter(i => tab === 'all' || i.category === tab)
                .map(integ => (
                  <Card key={integ.id} className="transition-colors hover:shadow-md">
                    <CardContent className="p-4">
                      <div className="flex items-start gap-3">
                        <div className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg', integ.bg)}>
                          <integ.icon className={cn('size-5', integ.color)} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between">
                            <p className="text-sm font-semibold">{integ.name}</p>
                            <Badge variant={integ.connected ? 'default' : 'outline'} className={cn('text-[10px]', integ.connected && 'bg-emerald-600')}>
                              {integ.connected ? 'Connected' : 'Not Connected'}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground">{integ.category}</p>
                          {integ.connected && integ.lastSync && (
                            <p className="mt-1 text-[10px] text-muted-foreground">Last sync: {integ.lastSync}</p>
                          )}
                        </div>
                      </div>
                      <div className="mt-3 flex gap-2">
                        <Button
                          variant={integ.connected ? 'outline' : 'default'}
                          size="sm"
                          className={cn('h-7 text-xs', !integ.connected && 'bg-sky-600 hover:bg-sky-700')}
                          onClick={() => toggleConnection(integ.id)}
                        >
                          {integ.connected ? <Unlink className="mr-1 size-3" /> : <Link2 className="mr-1 size-3" />}
                          {integ.connected ? 'Disconnect' : 'Connect'}
                        </Button>
                        {integ.connected && (
                          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => {
                            toast.info(`Syncing ${integ.name}...`)
                            setIntegrations(prev => prev.map(i => i.id === integ.id ? { ...i, lastSync: 'Just now' } : i))
                          }}>
                            <RefreshCw className="mr-1 size-3" /> Sync
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setSelectedId(integ.id)}>
                          <Settings2 className="size-3" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                ))}
            </div>
          </TabsContent>
        ))}

        {/* Webhooks */}
        <TabsContent value="webhooks">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base"><Webhook className="size-4 text-violet-600" /> Webhook Endpoints</CardTitle>
              <CardDescription>Manage webhook URLs for event notifications</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {[
                { url: 'https://api.example.com/webhooks/booking', events: ['reservation.created', 'reservation.cancelled'], active: true },
                { url: 'https://api.example.com/webhooks/payment', events: ['payment.received', 'payment.failed'], active: true },
                { url: 'https://api.example.com/webhooks/guest', events: ['guest.checked_in', 'guest.checked_out'], active: false },
              ].map((wh, i) => (
                <div key={i} className="flex items-center gap-3 rounded-lg border p-3">
                  <Switch
                    checked={wh.active}
                    onCheckedChange={() => {
                      saveMutation.mutate({ [`webhook_${i}_active`]: !wh.active })
                      toast.info('Webhook toggle updated')
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-xs truncate">{wh.url}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {wh.events.map(e => <Badge key={e} variant="outline" className="text-[10px]">{e}</Badge>)}
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => toast.info('Webhook test sent')}>Test</Button>
                </div>
              ))}
              <Button variant="outline" size="sm" className="mt-2 gap-1"><Webhook className="size-3.5" /> Add Webhook</Button>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Integration Logs */}
        <TabsContent value="logs">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base"><Activity className="size-4 text-amber-600" /> Integration Logs</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {[
                  { integration: 'Booking.com', event: 'Reservation Sync', status: 'success', time: '2 min ago', detail: '3 reservations imported' },
                  { integration: 'Khalti', event: 'Payment Webhook', status: 'success', time: '15 min ago', detail: 'Payment NPR 5,000 received' },
                  { integration: 'Twilio', event: 'SMS Sent', status: 'success', time: '30 min ago', detail: 'Check-in reminder sent' },
                  { integration: 'Agoda', event: 'Rate Update', status: 'failed', time: '1 hr ago', detail: 'API rate limit exceeded' },
                  { integration: 'SendGrid', event: 'Email Batch', status: 'success', time: '2 hr ago', detail: '25 confirmation emails sent' },
                ].map((log, i) => (
                  <div key={i} className="flex items-center gap-3 rounded-lg border p-3">
                    {log.status === 'success' ? <CheckCircle className="size-4 text-emerald-500" /> : <XCircle className="size-4 text-red-500" />}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium">{log.integration}</span>
                        <Badge variant="outline" className="text-[10px]">{log.event}</Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">{log.detail}</p>
                    </div>
                    <span className="text-xs text-muted-foreground whitespace-nowrap">{log.time}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Config Dialog */}
      {selected && (
        <Card className="border-sky-300 bg-sky-50/50 dark:bg-sky-900/10">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Settings2 className="size-4 text-sky-600" /> {selected.name} Configuration
            </CardTitle>
            <CardDescription>{selected.category}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-2">
              <Label className="text-xs">API Key</Label>
              <Input type="password" defaultValue="" placeholder="Enter API key" />
            </div>
            <div className="space-y-2">
              <Label className="text-xs">API Secret</Label>
              <Input type="password" defaultValue="" placeholder="Enter API secret" />
            </div>
            <div className="space-y-2">
              <Label className="text-xs">Sync Interval</Label>
              <Input defaultValue="5" placeholder="minutes" />
            </div>
            <div className="flex gap-2">
              <Button className="bg-sky-600 hover:bg-sky-700" onClick={() => {
                saveMutation.mutate({ [`integration_${selected.id}_config`]: 'configured' })
                toast.success(`${selected.name} config saved`)
                setSelectedId(null)
              }} disabled={saveMutation.isPending}>
                {saveMutation.isPending ? <RefreshCw className="mr-1 size-4 animate-spin" /> : <Save className="mr-1 size-4" />}
                Save
              </Button>
              <Button variant="outline" onClick={() => setSelectedId(null)}>Close</Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
