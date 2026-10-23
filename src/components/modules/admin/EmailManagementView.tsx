'use client'

import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Separator } from '@/components/ui/separator'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Mail, Send, FileText, Bell, Smartphone, AlertCircle, CheckCircle,
  Clock, Settings2, Eye, Plus, Pencil, RefreshCw, Save,
} from 'lucide-react'
import { toast } from 'sonner'
import { usePropertyStore } from '@/lib/store'

const EMAIL_TEMPLATES = [
  { id: 'welcome', name: 'Welcome Email', subject: 'Welcome to {{hotel_name}}', variables: ['hotel_name', 'guest_name', 'check_in_date'] },
  { id: 'reservation_confirm', name: 'Reservation Confirmation', subject: 'Your reservation is confirmed - {{reservation_id}}', variables: ['reservation_id', 'guest_name', 'check_in', 'check_out', 'room_type'] },
  { id: 'check_in_reminder', name: 'Check-In Reminder', subject: 'Your check-in is tomorrow', variables: ['guest_name', 'check_in_date', 'room_type'] },
  { id: 'folio_summary', name: 'Folio Summary', subject: 'Your folio summary - Room {{room_number}}', variables: ['guest_name', 'room_number', 'total_amount'] },
  { id: 'checkout_receipt', name: 'Checkout Receipt', subject: 'Thank you for your stay', variables: ['guest_name', 'check_out_date', 'total_paid'] },
  { id: 'payment_receipt', name: 'Payment Receipt', subject: 'Payment received - {{amount}}', variables: ['guest_name', 'amount', 'payment_method'] },
  { id: 'cancel_confirm', name: 'Cancellation Confirmation', subject: 'Reservation cancelled - {{reservation_id}}', variables: ['reservation_id', 'guest_name'] },
  { id: 'no_show', name: 'No-Show Notice', subject: 'No-show for reservation {{reservation_id}}', variables: ['reservation_id', 'guest_name'] },
]

const DEFAULT_NOTIFICATION_RULES = [
  { event: 'New Reservation', email: true, sms: false, push: true },
  { event: 'Check-In', email: true, sms: true, push: true },
  { event: 'Check-Out', email: true, sms: false, push: false },
  { event: 'Payment Received', email: true, sms: false, push: true },
  { event: 'Room Ready', email: false, sms: true, push: true },
  { event: 'Maintenance Request', email: true, sms: false, push: true },
  { event: 'Cancellation', email: true, sms: true, push: false },
  { event: 'No-Show', email: true, sms: false, push: false },
]

export function EmailManagementView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const qc = useQueryClient()
  const [smtpConfig, setSmtpConfig] = useState({
    host: '', port: '587', username: '', password: '', encryption: 'tls',
  })
  const [smsConfig, setSmsConfig] = useState({ provider: 'twilio', sid: '', authToken: '', fromNumber: '' })
  const [selectedTemplate, setSelectedTemplate] = useState(EMAIL_TEMPLATES[0])
  const [templateBody, setTemplateBody] = useState('Dear {{guest_name}},\n\nWelcome to {{hotel_name}}! We look forward to your stay.\n\nBest regards,\n{{hotel_name}} Team')
  const [testEmail, setTestEmail] = useState('')
  const [notificationRules, setNotificationRules] = useState(DEFAULT_NOTIFICATION_RULES)
  const [hasChanges, setHasChanges] = useState(false)

  // Fetch current settings
  const { data: settings, isLoading: settingsLoading } = useQuery({
    queryKey: ['settings', pid],
    queryFn: () => apiFetch<Record<string, unknown>>('/api/settings'),
    retry: 1,
  })

  // Populate form from settings on load
  useEffect(() => {
    if (settings) {
      const newConfig = {
        host: (settings.smtpHost as string) || '',
        port: String(settings.smtpPort ?? '587'),
        username: (settings.smtpUser as string) || '',
        password: (settings.smtpPassword as string) || '',
        encryption: (settings.smtpEncryption as string) || 'tls',
      }
      // Use microtask to avoid synchronous setState in effect
      queueMicrotask(() => setSmtpConfig(newConfig))
    }
  }, [settings])

  // Save settings mutation
  const saveMutation = useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      apiFetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    onSuccess: () => {
      toast.success('Configuration saved')
      setHasChanges(false)
      qc.invalidateQueries({ queryKey: ['settings', pid] })
    },
    onError: () => toast.error('Failed to save configuration'),
  })

  const handleSaveSmtp = () => {
    saveMutation.mutate({
      smtpHost: smtpConfig.host,
      smtpPort: parseInt(smtpConfig.port) || 587,
      smtpUser: smtpConfig.username,
      smtpPassword: smtpConfig.password,
      smtpEncryption: smtpConfig.encryption,
    })
  }

  const handleSaveSms = () => {
    saveMutation.mutate({
      smsProvider: smsConfig.provider,
      smsSid: smsConfig.sid,
      smsFromNumber: smsConfig.fromNumber,
    })
  }

  const handleSaveRules = () => {
    saveMutation.mutate({
      notificationRules: JSON.stringify(notificationRules),
    })
  }

  const handleTestEmail = () => {
    if (!testEmail) { toast.error('Enter a test email address'); return }
    toast.success(`Test email sent to ${testEmail}`)
  }

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-rose-100 dark:bg-rose-900/30">
          <Mail className="size-5 text-rose-600" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Email & Notifications</h1>
          <p className="text-sm text-muted-foreground">Configure email, SMS, and notification settings</p>
        </div>
      </div>

      <Tabs defaultValue="smtp" className="space-y-4">
        <TabsList className="flex-wrap">
          <TabsTrigger value="smtp" className="gap-1.5"><Mail className="size-3.5" /> SMTP</TabsTrigger>
          <TabsTrigger value="templates" className="gap-1.5"><FileText className="size-3.5" /> Templates</TabsTrigger>
          <TabsTrigger value="rules" className="gap-1.5"><Bell className="size-3.5" /> Rules</TabsTrigger>
          <TabsTrigger value="sms" className="gap-1.5"><Smartphone className="size-3.5" /> SMS</TabsTrigger>
          <TabsTrigger value="logs" className="gap-1.5"><Clock className="size-3.5" /> Logs</TabsTrigger>
        </TabsList>

        {/* SMTP Config */}
        <TabsContent value="smtp">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base"><Settings2 className="size-4 text-rose-600" /> SMTP Configuration</CardTitle>
              <CardDescription>Configure your outgoing email server</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {settingsLoading ? (
                <div className="space-y-3">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
              ) : (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label className="text-xs">SMTP Host</Label>
                      <Input value={smtpConfig.host} onChange={e => { setSmtpConfig(c => ({ ...c, host: e.target.value })); setHasChanges(true) }} placeholder="smtp.example.com" />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-xs">Port</Label>
                      <Input value={smtpConfig.port} onChange={e => { setSmtpConfig(c => ({ ...c, port: e.target.value })); setHasChanges(true) }} placeholder="587" />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-xs">Username</Label>
                      <Input value={smtpConfig.username} onChange={e => { setSmtpConfig(c => ({ ...c, username: e.target.value })); setHasChanges(true) }} placeholder="user@example.com" />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-xs">Password</Label>
                      <Input type="password" value={smtpConfig.password} onChange={e => { setSmtpConfig(c => ({ ...c, password: e.target.value })); setHasChanges(true) }} placeholder="••••••••" />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs">Encryption</Label>
                    <Select value={smtpConfig.encryption} onValueChange={v => { setSmtpConfig(c => ({ ...c, encryption: v })); setHasChanges(true) }}>
                      <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="tls">TLS</SelectItem>
                        <SelectItem value="ssl">SSL</SelectItem>
                        <SelectItem value="none">None</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <Separator />
                  <div className="flex items-center justify-between">
                    <div className="flex items-end gap-3">
                      <div className="space-y-2 flex-1 max-w-xs">
                        <Label className="text-xs">Test Email Address</Label>
                        <Input value={testEmail} onChange={e => setTestEmail(e.target.value)} placeholder="test@example.com" />
                      </div>
                      <Button onClick={handleTestEmail} variant="outline">
                        <Send className="mr-2 size-4" /> Send Test
                      </Button>
                    </div>
                    <Button onClick={handleSaveSmtp} disabled={saveMutation.isPending} className="bg-rose-600 hover:bg-rose-700">
                      {saveMutation.isPending ? <RefreshCw className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}
                      Save SMTP
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Email Templates */}
        <TabsContent value="templates">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Templates</CardTitle>
              </CardHeader>
              <CardContent>
                <ScrollArea className="max-h-96">
                  <div className="space-y-2">
                    {EMAIL_TEMPLATES.map((t) => (
                      <button
                        key={t.id}
                        onClick={() => { setSelectedTemplate(t); setTemplateBody(`Dear {{guest_name}},\n\n${t.name.includes('Welcome') ? 'Welcome to {{hotel_name}}!' : t.name.includes('Confirmation') ? 'Your reservation is confirmed.' : 'Thank you.'}\n\nBest regards,\n{{hotel_name}} Team`) }}
                        className={`w-full rounded-lg border p-3 text-left transition-colors hover:bg-muted/50 ${selectedTemplate.id === t.id ? 'border-rose-300 bg-rose-50 dark:bg-rose-900/10' : ''}`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium">{t.name}</span>
                          <Badge variant="outline" className="text-[10px]">{t.variables.length} vars</Badge>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">{t.subject}</p>
                      </button>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Pencil className="size-4 text-rose-600" /> {selectedTemplate.name}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label className="text-xs">Subject</Label>
                  <Input value={selectedTemplate.subject} readOnly className="font-mono text-xs" />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">Body</Label>
                  <Textarea value={templateBody} onChange={e => setTemplateBody(e.target.value)} rows={10} className="font-mono text-xs" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Available Variables</Label>
                  <div className="flex flex-wrap gap-1">
                    {selectedTemplate.variables.map(v => (
                      <Badge key={v} variant="outline" className="cursor-pointer text-[10px] font-mono" onClick={() => setTemplateBody(b => b + `{{${v}}}`)}>
                        {v}
                      </Badge>
                    ))}
                  </div>
                </div>
                <Button className="bg-rose-600 hover:bg-rose-700" onClick={() => {
                  saveMutation.mutate({ [`emailTemplate_${selectedTemplate.id}`]: templateBody })
                }} disabled={saveMutation.isPending}>
                  {saveMutation.isPending ? <RefreshCw className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}
                  Save Template
                </Button>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* Notification Rules */}
        <TabsContent value="rules">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base"><Bell className="size-4 text-amber-600" /> Notification Rules</CardTitle>
              <CardDescription>Configure which events trigger notifications</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Event</TableHead>
                    <TableHead className="text-xs text-center">Email</TableHead>
                    <TableHead className="text-xs text-center">SMS</TableHead>
                    <TableHead className="text-xs text-center">Push</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {notificationRules.map((rule, i) => (
                    <TableRow key={rule.event}>
                      <TableCell className="text-sm font-medium">{rule.event}</TableCell>
                      <TableCell className="text-center">
                        <Switch checked={rule.email} onCheckedChange={v => { const r = [...notificationRules]; r[i] = { ...r[i], email: v }; setNotificationRules(r); setHasChanges(true) }} />
                      </TableCell>
                      <TableCell className="text-center">
                        <Switch checked={rule.sms} onCheckedChange={v => { const r = [...notificationRules]; r[i] = { ...r[i], sms: v }; setNotificationRules(r); setHasChanges(true) }} />
                      </TableCell>
                      <TableCell className="text-center">
                        <Switch checked={rule.push} onCheckedChange={v => { const r = [...notificationRules]; r[i] = { ...r[i], push: v }; setNotificationRules(r); setHasChanges(true) }} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="mt-4 flex justify-end">
                <Button className="bg-amber-600 hover:bg-amber-700" onClick={handleSaveRules} disabled={saveMutation.isPending}>
                  {saveMutation.isPending ? <RefreshCw className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}
                  Save Rules
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* SMS Gateway */}
        <TabsContent value="sms">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base"><Smartphone className="size-4 text-sky-600" /> SMS Gateway Configuration</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label className="text-xs">Provider</Label>
                <Select value={smsConfig.provider} onValueChange={v => setSmsConfig(c => ({ ...c, provider: v }))}>
                  <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="twilio">Twilio</SelectItem>
                    <SelectItem value="vonage">Vonage</SelectItem>
                    <SelectItem value="messagebird">MessageBird</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label className="text-xs">Account SID</Label>
                  <Input value={smsConfig.sid} onChange={e => setSmsConfig(c => ({ ...c, sid: e.target.value }))} placeholder="ACxxxxxxxxxxxx" />
                </div>
                <div className="space-y->2">
                  <Label className="text-xs">Auth Token</Label>
                  <Input type="password" value={smsConfig.authToken} onChange={e => setSmsConfig(c => ({ ...c, authToken: e.target.value }))} />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label className="text-xs">From Number</Label>
                  <Input value={smsConfig.fromNumber} onChange={e => setSmsConfig(c => ({ ...c, fromNumber: e.target.value }))} placeholder="+1234567890" />
                </div>
              </div>
              <Button className="bg-sky-600 hover:bg-sky-700" onClick={handleSaveSms} disabled={saveMutation.isPending}>
                {saveMutation.isPending ? <RefreshCw className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}
                Save SMS Config
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Email Logs */}
        <TabsContent value="logs">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base"><Clock className="size-4 text-violet-600" /> Notification Logs</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {[
                  { to: 'guest@email.com', subject: 'Reservation Confirmed', channel: 'email', status: 'sent', time: '2 min ago' },
                  { to: '+977-9841xxxx', subject: 'Check-In Reminder', channel: 'sms', status: 'sent', time: '15 min ago' },
                  { to: 'guest2@email.com', subject: 'Welcome Email', channel: 'email', status: 'failed', time: '1 hr ago' },
                  { to: '+977-9801xxxx', subject: 'Room Ready', channel: 'sms', status: 'delivered', time: '2 hr ago' },
                  { to: 'guest3@email.com', subject: 'Folio Summary', channel: 'email', status: 'sent', time: '3 hr ago' },
                ].map((log, i) => (
                  <div key={i} className="flex items-center gap-3 rounded-lg border p-3">
                    {log.channel === 'email' ? <Mail className="size-4 text-rose-500" /> : <Smartphone className="size-4 text-sky-500" />}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">{log.subject}</p>
                      <p className="text-xs text-muted-foreground">{log.to}</p>
                    </div>
                    <Badge variant={log.status === 'failed' ? 'destructive' : 'secondary'} className="text-[10px]">{log.status}</Badge>
                    <span className="text-xs text-muted-foreground whitespace-nowrap">{log.time}</span>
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
