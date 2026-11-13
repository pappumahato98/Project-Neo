'use client'

import { useMemo, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Vault, Plus, RotateCw, Ban, Trash2, Eye, EyeOff, Search, ShieldCheck,
  History, KeyRound, Building2, Globe, AlertTriangle, Lock, CheckCircle2, XCircle, Clock,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, LoadingState } from '@/components/shared/states'

// ─── Types ─────────────────────────────────────────────────────────

interface SecretItem {
  id: string; name: string; slug: string; integrationType: string; environment: string
  propertyId: string | null; propertyName: string | null
  status: string; effectiveStatus: string
  currentVersion: number; versionCount: number
  expiresAt: string | null; lastRotatedAt: string | null; lastAccessedAt: string | null
  accessCount: number; description: string | null
  createdBy: string; updatedBy: string | null; createdAt: string
}

interface SecretStats {
  total: number; active: number; expiringSoon: number; revoked: number
  environments: Record<string, number>
}

interface SecretVersion {
  id: string; version: number; keyVersion: number; createdAt: string; revokedAt: string | null; createdBy: string
}

interface SecretAccessEntry {
  id: string; action: string; actorEmail: string | null; actorRole: string | null
  actorIp: string | null; success: boolean; details: string | null; createdAt: string
}

interface MasterKeyRow {
  id: string; keyVersion: number; provider: string; masterKeyRef: string
  status: string; activatedAt: string; retiredAt: string | null; createdBy: string; wrappedVersions: number
}

const INTEGRATION_TYPES = [
  'smtp', 'payment-gateway', 'ota-channel', 'database', 'api-key',
  'aws', 'webhook', 'supabase', 'google-service', 'redis', 'other',
]
const ENVIRONMENTS = ['development', 'staging', 'production']

const TYPE_ICONS: Record<string, string> = {
  smtp: '✉️', 'payment-gateway': '💳', 'ota-channel': '🌐', database: '🗄️',
  'api-key': '🔑', aws: '☁️', webhook: '🔗', supabase: '⚡',
  'google-service': '🏷️', redis: '🧮', other: '📦',
}

const ENV_STYLES: Record<string, string> = {
  development: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  staging: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  production: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
}

function statusBadge(status: string) {
  switch (status) {
    case 'active': return <Badge className="bg-emerald-600 hover:bg-emerald-600 gap-1"><CheckCircle2 className="size-3" />Active</Badge>
    case 'revoked': return <Badge variant="destructive" className="gap-1"><XCircle className="size-3" />Revoked</Badge>
    case 'expired': return <Badge className="bg-amber-600 hover:bg-amber-600 gap-1"><Clock className="size-3" />Expired</Badge>
    default: return <Badge variant="outline">{status}</Badge>
  }
}

function formatDate(d: string | null): string {
  if (!d) return '—'
  return new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function formatDateTime(d: string | null): string {
  if (!d) return '—'
  return new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

// ─── Component ─────────────────────────────────────────────────────

export function SecretsManagementView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const properties = usePropertyStore(s => s.properties)
  const pid = activeProperty?.id
  const qc = useQueryClient()

  // Filters
  const [search, setSearch] = useState('')
  const [envFilter, setEnvFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')

  // Dialogs
  const [showCreate, setShowCreate] = useState(false)
  const [rotateTarget, setRotateTarget] = useState<SecretItem | null>(null)
  const [detailTarget, setDetailTarget] = useState<SecretItem | null>(null)
  const [revokeTarget, setRevokeTarget] = useState<SecretItem | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<SecretItem | null>(null)
  const [showKeysDialog, setShowKeysDialog] = useState(false)

  // Create form state
  const [fName, setFName] = useState('')
  const [fSlug, setFSlug] = useState('')
  const [fSlugEdited, setFSlugEdited] = useState(false)
  const [fType, setFType] = useState('api-key')
  const [fEnv, setFEnv] = useState('development')
  const [fScope, setFScope] = useState<string>('global')
  const [fDesc, setFDesc] = useState('')
  const [fValue, setFValue] = useState('')
  const [fShowValue, setFShowValue] = useState(false)
  const [fExpiry, setFExpiry] = useState('')

  // Rotate form state
  const [rValue, setRValue] = useState('')
  const [rShowValue, setRShowValue] = useState(false)

  const queryKey = ['admin', pid, 'secrets', envFilter, statusFilter]

  const { data, isLoading } = useQuery({
    queryKey,
    queryFn: () =>
      apiFetch<{ secrets: SecretItem[]; stats: SecretStats }>(
        `/api/admin/secrets?environment=${envFilter !== 'all' ? envFilter : ''}&status=${statusFilter !== 'all' ? statusFilter : ''}`
      ),
    retry: 1,
  })

  const secrets = useMemo(() => {
    const list = data?.secrets ?? []
    if (!search.trim()) return list
    const q = search.toLowerCase()
    return list.filter(s => s.name.toLowerCase().includes(q) || s.slug.includes(q) || s.integrationType.includes(q))
  }, [data?.secrets, search])

  // Detail query (versions + audit log)
  const { data: detail, isLoading: detailLoading } = useQuery({
    queryKey: ['admin', pid, 'secret-detail', detailTarget?.id],
    queryFn: () =>
      apiFetch<{ secret: SecretItem; versions: SecretVersion[]; accessLogs: SecretAccessEntry[] }>(
        `/api/admin/secrets/${detailTarget!.id}`
      ),
    enabled: !!detailTarget,
    retry: 1,
  })

  // Master keys query
  const { data: keysData, isLoading: keysLoading } = useQuery({
    queryKey: ['admin', pid, 'secret-keys'],
    queryFn: () =>
      apiFetch<{ keys: MasterKeyRow[]; provider: string; providerDetail: { source?: string; keyArn?: string; region?: string; secretsManagerMirror?: boolean } }>(
        '/api/admin/secrets/keys'
      ),
    enabled: showKeysDialog,
    retry: 1,
  })

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['admin', pid, 'secrets'] })
    qc.invalidateQueries({ queryKey: ['admin', pid, 'secret-detail'] })
    qc.invalidateQueries({ queryKey: ['admin', pid, 'secret-keys'] })
  }

  const createSecret = useMutation({
    mutationFn: () =>
      apiFetch<{ secret: SecretItem }>('/api/admin/secrets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: fName,
          slug: fSlug || fName,
          integrationType: fType,
          environment: fEnv,
          propertyId: fScope === 'global' ? 'global' : fScope,
          description: fDesc || undefined,
          secretValue: fValue,
          expiresAt: fExpiry || undefined,
        }),
      }),
    onSuccess: () => {
      toast.success('Secret created — the value is now encrypted and will never be displayed again')
      invalidate()
      closeCreate()
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to create secret'),
  })

  const rotateSecret = useMutation({
    mutationFn: () =>
      apiFetch<{ secret: SecretItem }>(`/api/admin/secrets/${rotateTarget!.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rotate', secretValue: rValue }),
      }),
    onSuccess: (res) => {
      toast.success(`Rotated to v${res.secret.currentVersion} — the new value will never be displayed`)
      invalidate()
      setRotateTarget(null)
      setRValue('')
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to rotate secret'),
  })

  const revokeSecret = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/admin/secrets/${id}/revoke`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('Secret revoked — all versions permanently invalidated')
      invalidate()
      setRevokeTarget(null)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to revoke secret'),
  })

  const deleteSecret = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/admin/secrets/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Secret permanently deleted')
      invalidate()
      setDeleteTarget(null)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to delete secret'),
  })

  const verifySecret = useMutation({
    mutationFn: (id: string) => apiFetch<{ decryptable: boolean; currentVersion: number; effectiveStatus: string }>(`/api/admin/secrets/${id}/verify`, { method: 'POST' }),
    onSuccess: (res) => {
      if (res.decryptable) {
        toast.success(`v${res.currentVersion} decrypts cleanly (status: ${res.effectiveStatus})`)
      } else {
        toast.warning(`v${res.currentVersion} is NOT decryptable (status: ${res.effectiveStatus})`)
      }
    },
    onError: (err: Error) => toast.error(err.message || 'Verification failed'),
  })

  const rotateMasterKey = useMutation({
    mutationFn: () =>
      apiFetch<{ success: boolean; message: string }>('/api/admin/secrets/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rotate' }),
      }),
    onSuccess: (res) => {
      toast.success(res.message || 'Master key rotated')
      invalidate()
    },
    onError: (err: Error) => toast.error(err.message || 'Master key rotation failed'),
  })

  const closeCreate = () => {
    setShowCreate(false)
    setFName(''); setFSlug(''); setFSlugEdited(false); setFDesc('')
    setFValue(''); setFExpiry(''); setFShowValue(false)
  }

  const stats = data?.stats

  // ─── Render ────────────────────────────────────────────────────────

  return (
    <div className="space-y-6 p-4 md:p-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-100 dark:bg-emerald-900/30">
            <Vault className="size-5 text-emerald-600" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Secrets</h1>
            <p className="text-sm text-muted-foreground">
              Credential vault — envelope-encrypted, versioned, audit-logged. Values are never displayed after entry.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setShowKeysDialog(true)}>
            <KeyRound className="mr-2 size-4" /> Encryption Keys
          </Button>
          <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setShowCreate(true)}>
            <Plus className="mr-2 size-4" /> Add Secret
          </Button>
        </div>
      </div>

      {/* Stats cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card>
          <CardContent className="flex items-center gap-3 p-4">
            <div className="flex size-9 items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800"><Vault className="size-4 text-slate-600" /></div>
            <div>
              <p className="text-xs text-muted-foreground">Total secrets</p>
              <p className="text-xl font-bold">{stats?.total ?? '—'}</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-3 p-4">
            <div className="flex size-9 items-center justify-center rounded-lg bg-emerald-100 dark:bg-emerald-900/30"><ShieldCheck className="size-4 text-emerald-600" /></div>
            <div>
              <p className="text-xs text-muted-foreground">Active</p>
              <p className="text-xl font-bold">{stats?.active ?? '—'}</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-3 p-4">
            <div className="flex size-9 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-900/30"><AlertTriangle className="size-4 text-amber-600" /></div>
            <div>
              <p className="text-xs text-muted-foreground">Expiring ≤ 30 days</p>
              <p className="text-xl font-bold">{stats?.expiringSoon ?? '—'}</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-3 p-4">
            <div className="flex size-9 items-center justify-center rounded-lg bg-red-100 dark:bg-red-900/30"><Ban className="size-4 text-red-600" /></div>
            <div>
              <p className="text-xs text-muted-foreground">Revoked</p>
              <p className="text-xl font-bold">{stats?.revoked ?? '—'}</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search by name, slug or type…"
            className="pl-8"
            aria-label="Search secrets"
          />
        </div>
        <Select value={envFilter} onValueChange={setEnvFilter}>
          <SelectTrigger className="w-full sm:w-44" aria-label="Filter by environment"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All environments</SelectItem>
            {ENVIRONMENTS.map(e => <SelectItem key={e} value={e}>{e}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-full sm:w-36" aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="revoked">Revoked</SelectItem>
            <SelectItem value="expired">Expired</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Table */}
      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
            </div>
          ) : secrets.length === 0 ? (
            <div className="p-8">
              <EmptyState
                icon={<Vault className="size-10 text-muted-foreground" />}
                title="No secrets yet"
                description="Store integration credentials (SMTP, payment gateways, OTA channels…) encrypted at rest with automatic rotation and a full audit trail."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Credential</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Environment</TableHead>
                    <TableHead>Tenant</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-center">Version</TableHead>
                    <TableHead>Created</TableHead>
                    <TableHead>Last rotated</TableHead>
                    <TableHead>Expires</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {secrets.map(s => (
                    <TableRow key={s.id} className={cn(s.effectiveStatus !== 'active' && 'opacity-70')}>
                      <TableCell>
                        <button
                          className="text-left font-medium hover:underline"
                          onClick={() => setDetailTarget(s)}
                        >
                          {s.name}
                        </button>
                        <p className="text-xs text-muted-foreground font-mono">{s.slug}</p>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm" title={s.integrationType}>
                          {TYPE_ICONS[s.integrationType] ?? '📦'}
                          <span className="ml-1.5 text-xs text-muted-foreground">{s.integrationType}</span>
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', ENV_STYLES[s.environment] ?? '')}>
                          {s.environment}
                        </span>
                      </TableCell>
                      <TableCell>
                        {s.propertyId ? (
                          <span className="inline-flex items-center gap-1 text-xs"><Building2 className="size-3.5 text-muted-foreground" />{s.propertyName || s.propertyId}</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs"><Globe className="size-3.5 text-muted-foreground" />Platform</span>
                        )}
                      </TableCell>
                      <TableCell>{statusBadge(s.effectiveStatus)}</TableCell>
                      <TableCell className="text-center font-mono text-xs">v{s.currentVersion}</TableCell>
                      <TableCell className="text-xs">{formatDate(s.createdAt)}</TableCell>
                      <TableCell className="text-xs">{formatDate(s.lastRotatedAt)}</TableCell>
                      <TableCell className="text-xs">
                        {s.expiresAt ? (
                          new Date(s.expiresAt) < new Date()
                            ? <span className="text-red-600 font-medium">{formatDate(s.expiresAt)}</span>
                            : formatDate(s.expiresAt)
                        ) : '—'}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-1">
                          <Button size="icon" variant="ghost" className="size-8" title="View details & audit history" onClick={() => setDetailTarget(s)}>
                            <History className="size-4" />
                          </Button>
                          <Button
                            size="icon" variant="ghost" className="size-8"
                            title="Rotate with a new value" disabled={s.effectiveStatus === 'revoked'}
                            onClick={() => { setRotateTarget(s); setRValue('') }}
                          >
                            <RotateCw className="size-4" />
                          </Button>
                          <Button
                            size="icon" variant="ghost" className="size-8"
                            title="Verify decryption health" disabled={s.effectiveStatus === 'revoked'}
                            onClick={() => verifySecret.mutate(s.id)}
                          >
                            <ShieldCheck className="size-4" />
                          </Button>
                          <Button
                            size="icon" variant="ghost" className="size-8 text-red-600 hover:text-red-700"
                            title="Revoke — permanently invalidate all versions" disabled={s.effectiveStatus === 'revoked'}
                            onClick={() => setRevokeTarget(s)}
                          >
                            <Ban className="size-4" />
                          </Button>
                          <Button
                            size="icon" variant="ghost" className="size-8 text-red-600 hover:text-red-700"
                            title="Hard delete (super-admin)"
                            onClick={() => setDeleteTarget(s)}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create dialog */}
      <Dialog open={showCreate} onOpenChange={v => { if (!v) closeCreate(); else setShowCreate(true) }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Lock className="size-4" /> Add Secret</DialogTitle>
            <DialogDescription>
              The value is encrypted (AES-256-GCM envelope) before storage. It will <strong>never be displayed again</strong> after you save it.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label className="text-xs">Name</Label>
                <Input
                  value={fName}
                  onChange={e => {
                    setFName(e.target.value)
                    if (!fSlugEdited) setFSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''))
                  }}
                  placeholder="Booking.com API Key"
                />
              </div>
              <div className="space-y-2">
                <Label className="text-xs">Slug (service identifier)</Label>
                <Input
                  value={fSlug}
                  onChange={e => { setFSlug(e.target.value); setFSlugEdited(true) }}
                  placeholder="booking-com-api-key"
                  className="font-mono text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label className="text-xs">Integration type</Label>
                <Select value={fType} onValueChange={setFType}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {INTEGRATION_TYPES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="text-xs">Environment</Label>
                <Select value={fEnv} onValueChange={setFEnv}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ENVIRONMENTS.map(e => <SelectItem key={e} value={e}>{e}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label className="text-xs">Tenant scope</Label>
              <Select value={fScope} onValueChange={setFScope}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="global">Platform (global — shared infrastructure)</SelectItem>
                  {properties.map(p => (
                    <SelectItem key={p.id} value={p.id}>Property: {p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Hotel-scoped secrets are isolated per property — one hotel can never read another&apos;s credentials.
              </p>
            </div>
            <div className="space-y-2">
              <Label className="text-xs">Secret value</Label>
              <div className="relative">
                <Input
                  type={fShowValue ? 'text' : 'password'}
                  value={fValue}
                  onChange={e => setFValue(e.target.value)}
                  placeholder="Paste the credential value…"
                  className="pr-10 font-mono"
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  onClick={() => setFShowValue(v => !v)}
                  aria-label={fShowValue ? 'Hide value' : 'Show value'}
                >
                  {fShowValue ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label className="text-xs">Expiration (optional)</Label>
                <Input type="date" value={fExpiry} onChange={e => setFExpiry(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label className="text-xs">Description (optional)</Label>
                <Input value={fDesc} onChange={e => setFDesc(e.target.value)} placeholder="What is this for?" />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeCreate}>Cancel</Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-700"
              disabled={!fName || fValue.length < 4 || createSecret.isPending}
              onClick={() => createSecret.mutate()}
            >
              {createSecret.isPending ? 'Encrypting…' : 'Encrypt & Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Rotate dialog */}
      <Dialog open={!!rotateTarget} onOpenChange={v => { if (!v) { setRotateTarget(null); setRValue('') } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><RotateCw className="size-4" /> Rotate “{rotateTarget?.name}”</DialogTitle>
            <DialogDescription>
              Creates version {(rotateTarget?.currentVersion ?? 0) + 1} and immediately invalidates the previous version.
              The new value will <strong>never be displayed again</strong>.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label className="text-xs">New secret value</Label>
            <div className="relative">
              <Input
                type={rShowValue ? 'text' : 'password'}
                value={rValue}
                onChange={e => setRValue(e.target.value)}
                placeholder="Paste the new credential value…"
                className="pr-10 font-mono"
                autoComplete="off"
              />
              <button
                type="button"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                onClick={() => setRShowValue(v => !v)}
                aria-label={rShowValue ? 'Hide value' : 'Show value'}
              >
                {rShowValue ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setRotateTarget(null); setRValue('') }}>Cancel</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={rValue.length < 4 || rotateSecret.isPending} onClick={() => rotateSecret.mutate()}>
              {rotateSecret.isPending ? 'Rotating…' : 'Rotate Secret'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke confirm */}
      <AlertDialog open={!!revokeTarget} onOpenChange={v => { if (!v) setRevokeTarget(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke “{revokeTarget?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              All {revokeTarget?.versionCount} version(s) will be permanently invalidated. Services using this
              credential will stop working immediately. The encrypted ciphertext is retained for audit but can
              never be decrypted again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => revokeTarget && revokeSecret.mutate(revokeTarget.id)}
            >
              Revoke Permanently
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete confirm */}
      <AlertDialog open={!!deleteTarget} onOpenChange={v => { if (!v) setDeleteTarget(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{deleteTarget?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              Hard delete destroys the secret, all versions and the access audit trail (super-admin only).
              Consider revoking instead — it keeps the audit history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => deleteTarget && deleteSecret.mutate(deleteTarget.id)}
            >
              Delete Forever
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Detail + audit dialog */}
      <Dialog open={!!detailTarget} onOpenChange={v => { if (!v) setDetailTarget(null) }}>
        <DialogContent className="max-h-[90vh] sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Vault className="size-4" /> {detailTarget?.name}</DialogTitle>
            <DialogDescription className="font-mono text-xs">
              {detailTarget?.slug} · {detailTarget?.integrationType} · {detailTarget?.environment}
              {detailTarget?.propertyId ? ` · ${detailTarget.propertyName || detailTarget.propertyId}` : ' · Platform'}
            </DialogDescription>
          </DialogHeader>
          {detailLoading || !detail ? (
            <div className="space-y-2 p-2">
              {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Metadata grid */}
              <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div><p className="text-xs text-muted-foreground">Status</p>{statusBadge(detail.secret.effectiveStatus)}</div>
                <div><p className="text-xs text-muted-foreground">Current version</p><p className="font-mono">v{detail.secret.currentVersion}</p></div>
                <div><p className="text-xs text-muted-foreground">Last rotated</p><p>{formatDate(detail.secret.lastRotatedAt)}</p></div>
                <div><p className="text-xs text-muted-foreground">Expires</p><p>{formatDate(detail.secret.expiresAt)}</p></div>
                <div><p className="text-xs text-muted-foreground">Created by</p><p className="truncate">{detail.secret.createdBy}</p></div>
                <div><p className="text-xs text-muted-foreground">Created</p><p>{formatDate(detail.secret.createdAt)}</p></div>
                <div><p className="text-xs text-muted-foreground">Times accessed</p><p>{detail.secret.accessCount}</p></div>
                <div><p className="text-xs text-muted-foreground">Last accessed</p><p>{formatDateTime(detail.secret.lastAccessedAt)}</p></div>
              </div>
              {detail.secret.description && (
                <p className="text-sm text-muted-foreground rounded-md bg-muted p-3">{detail.secret.description}</p>
              )}

              {/* Version history */}
              <div>
                <h4 className="mb-2 text-sm font-semibold flex items-center gap-1.5"><RotateCw className="size-3.5" /> Version history</h4>
                <ScrollArea className="max-h-32 rounded-md border">
                  <div className="divide-y">
                    {detail.versions.map(v => (
                      <div key={v.id} className="flex items-center justify-between px-3 py-2 text-xs">
                        <span className="font-mono font-medium">v{v.version}</span>
                        <span className="text-muted-foreground">key v{v.keyVersion} · {formatDateTime(v.createdAt)} · {v.createdBy}</span>
                        {v.revokedAt
                          ? <Badge variant="outline" className="text-red-600 border-red-200">revoked</Badge>
                          : <Badge className="bg-emerald-600 hover:bg-emerald-600">current</Badge>}
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </div>

              {/* Access audit */}
              <div>
                <h4 className="mb-2 text-sm font-semibold flex items-center gap-1.5"><History className="size-3.5" /> Access audit (last 50)</h4>
                <ScrollArea className="max-h-48 rounded-md border">
                  <div className="divide-y">
                    {detail.accessLogs.length === 0 && (
                      <p className="px-3 py-3 text-xs text-muted-foreground">No access recorded yet.</p>
                    )}
                    {detail.accessLogs.map(l => (
                      <div key={l.id} className="flex items-start justify-between gap-2 px-3 py-2 text-xs">
                        <div className="min-w-0">
                          <span className="font-medium">{l.action}</span>
                          <span className="text-muted-foreground"> · {l.actorEmail || 'system'}{l.actorIp ? ` · ${l.actorIp}` : ''}</span>
                          {l.details && <p className="truncate text-muted-foreground font-mono">{l.details}</p>}
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="text-muted-foreground">{formatDateTime(l.createdAt)}</span>
                          {l.success
                            ? <CheckCircle2 className="size-3.5 text-emerald-600" />
                            : <XCircle className="size-3.5 text-red-600" />}
                        </div>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => detailTarget && verifySecret.mutate(detailTarget.id)} disabled={verifySecret.isPending}>
              <ShieldCheck className="mr-2 size-4" /> Verify decryption
            </Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-700"
              onClick={() => { setRotateTarget(detailTarget); setDetailTarget(null); setRValue('') }}
            >
              <RotateCw className="mr-2 size-4" /> Rotate
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Master keys dialog */}
      <Dialog open={showKeysDialog} onOpenChange={setShowKeysDialog}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><KeyRound className="size-4" /> Encryption Keys</DialogTitle>
            <DialogDescription>
              Master keys (KEK) wrap every data-encryption key. Key material lives in AWS KMS
              {keysData?.provider === 'aws-kms' ? '' : ' (production) or the SECRETS_MASTER_KEY env var (this environment)'} — never in the database.
            </DialogDescription>
          </DialogHeader>
          {keysLoading || !keysData ? (
            <div className="space-y-2 p-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-md border bg-muted/40 p-3 text-xs">
                <p><span className="font-medium">Provider:</span> {keysData.provider}</p>
                {keysData.providerDetail.keyArn && <p className="truncate font-mono"><span className="font-medium">KMS key:</span> {keysData.providerDetail.keyArn}</p>}
                {keysData.providerDetail.region && <p><span className="font-medium">Region:</span> {keysData.providerDetail.region}</p>}
                {keysData.providerDetail.source && <p><span className="font-medium">Source:</span> {keysData.providerDetail.source}</p>}
              </div>
              <ScrollArea className="max-h-56 rounded-md border">
                <div className="divide-y">
                  {keysData.keys.map(k => (
                    <div key={k.id} className="flex items-center justify-between px-3 py-2.5 text-xs">
                      <div>
                        <p className="font-mono font-medium">Key v{k.keyVersion}</p>
                        <p className="text-muted-foreground truncate max-w-56" title={k.masterKeyRef}>{k.masterKeyRef}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-muted-foreground">{k.wrappedVersions} wraps</span>
                        {k.status === 'active' && <Badge className="bg-emerald-600 hover:bg-emerald-600">active</Badge>}
                        {k.status === 'retired' && <Badge variant="outline">retired</Badge>}
                        {k.status === 'compromised' && <Badge variant="destructive">compromised</Badge>}
                      </div>
                    </div>
                  ))}
                </div>
              </ScrollArea>
              <div className="flex items-center justify-between rounded-md border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/30">
                <div className="text-xs">
                  <p className="font-medium text-amber-800 dark:text-amber-300">Rotate master key</p>
                  <p className="text-amber-700 dark:text-amber-400">Re-wraps every data key under a new version (ciphertext untouched). Super-admin only.</p>
                </div>
                <Button size="sm" variant="outline" onClick={() => rotateMasterKey.mutate()} disabled={rotateMasterKey.isPending}>
                  <RotateCw className="mr-1.5 size-3.5" /> {rotateMasterKey.isPending ? 'Rotating…' : 'Rotate'}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
