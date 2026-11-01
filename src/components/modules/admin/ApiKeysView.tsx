'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Key, Plus, Trash2, Clock, Zap, Globe, Eye, EyeOff,
  CheckCircle, XCircle,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, LoadingState, SuccessDialog } from '@/components/shared/states'

interface ApiKeyItem {
  id: string; name: string; keyPrefix: string; permissions: string; rateLimit: number
  ipWhitelist: string | null; lastUsedAt: string | null; expiresAt: string | null
  active: boolean; createdBy: string; createdAt: string; updatedAt: string
}

interface ApiKeysData {
  keys: ApiKeyItem[]; total: number; active: number
}

const PERMISSION_OPTIONS = ['read', 'write', 'admin', 'reservations', 'rooms', 'guests', 'financials', 'reports']

export function ApiKeysView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const qc = useQueryClient()
  const [showCreateDialog, setShowCreateDialog] = useState(false)
  const [newKeyName, setNewKeyName] = useState('')
  const [newKeyPerms, setNewKeyPerms] = useState<string[]>(['read'])
  const [newKeyRate, setNewKeyRate] = useState(100)
  const [createdKey, setCreatedKey] = useState<{ rawKey: string; name: string; permissions: string[]; rateLimit: number } | null>(null)
  const [showKey, setShowKey] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['admin', pid, 'api-keys'],
    queryFn: () => apiFetch<ApiKeysData>('/api/admin/api-keys'),
    retry: 1,
  })

  const createKey = useMutation({
    mutationFn: () =>
      apiFetch<{ success: boolean; apiKey: ApiKeyItem & { rawKey?: string }; warning?: string }>('/api/admin/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newKeyName, permissions: newKeyPerms, rateLimit: newKeyRate }),
      }),
    onSuccess: (res) => {
      if (res.apiKey?.rawKey) {
        setCreatedKey({
          rawKey: res.apiKey.rawKey,
          name: res.apiKey.name,
          permissions: newKeyPerms,
          rateLimit: newKeyRate,
        })
        setShowKey(true)
      }
      qc.invalidateQueries({ queryKey: ['admin', pid, 'api-keys'] })
      setShowCreateDialog(false)
      setNewKeyName('')
      setNewKeyPerms(['read'])
      setNewKeyRate(100)
    },
    onError: () => toast.error('Failed to create API key'),
  })

  const revokeKey = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/admin/api-keys?id=${id}`, { method: 'DELETE' }),
    onSuccess: () => { toast.success('API key revoked'); qc.invalidateQueries({ queryKey: ['admin', pid, 'api-keys'] }) },
    onError: () => toast.error('Failed to revoke API key'),
  })

  const togglePerm = (perm: string) => {
    setNewKeyPerms(p => p.includes(perm) ? p.filter(x => x !== perm) : [...p, perm])
  }

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-sky-100 dark:bg-sky-900/30">
            <Key className="size-5 text-sky-600" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">API Keys</h1>
            <p className="text-sm text-muted-foreground">Manage API access and permissions</p>
          </div>
        </div>
        <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
          <DialogTrigger asChild>
            <Button className="bg-sky-600 hover:bg-sky-700">
              <Plus className="mr-2 size-4" /> Create Key
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Create New API Key</DialogTitle>
              <DialogDescription>Generate a new API key with specified permissions</DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div className="space-y-2">
                <Label className="text-xs">Key Name</Label>
                <Input value={newKeyName} onChange={e => setNewKeyName(e.target.value)} placeholder="e.g., Mobile App Key" />
              </div>
              <div className="space-y-2">
                <Label className="text-xs">Permissions</Label>
                <div className="flex flex-wrap gap-2">
                  {PERMISSION_OPTIONS.map(p => (
                    <Badge
                      key={p}
                      variant={newKeyPerms.includes(p) ? 'default' : 'outline'}
                      className={cn('cursor-pointer text-xs', newKeyPerms.includes(p) && 'bg-sky-600')}
                      onClick={() => togglePerm(p)}
                    >
                      {p}
                    </Badge>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <Label className="text-xs">Rate Limit (req/min)</Label>
                <Input type="number" value={newKeyRate} onChange={e => setNewKeyRate(parseInt(e.target.value) || 100)} />
              </div>
            </div>
            <DialogFooter>
              <Button onClick={() => createKey.mutate()} disabled={!newKeyName || createKey.isPending} className="bg-sky-600 hover:bg-sky-700">
                {createKey.isPending ? 'Creating...' : 'Create Key'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      {/* Stats */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Total Keys</p>
            {isLoading ? <Skeleton className="mt-1 h-6 w-12" /> : <p className="text-2xl font-bold">{data?.total ?? 0}</p>}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Active</p>
            {isLoading ? <Skeleton className="mt-1 h-6 w-12" /> : <p className="text-2xl font-bold text-emerald-600">{data?.active ?? 0}</p>}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Revoked</p>
            {isLoading ? <Skeleton className="mt-1 h-6 w-12" /> : <p className="text-2xl font-bold text-red-600">{(data?.total ?? 0) - (data?.active ?? 0)}</p>}
          </CardContent>
        </Card>
      </div>

      {/* ── API key created success confirmation ── */}
      <SuccessDialog
        open={!!createdKey}
        onOpenChange={(o) => !o && setCreatedKey(null)}
        title="API key created"
        description="Copy your key now — it will not be shown again."
        details={[
          { label: 'Name', value: createdKey?.name ?? '' },
          { label: 'Permissions', value: createdKey?.permissions.join(', ') ?? '' },
          { label: 'Rate limit', value: `${createdKey?.rateLimit ?? 0}/min` },
        ]}
        secondaryLabel="Copy key"
        onSecondary={() => {
          if (createdKey) navigator.clipboard.writeText(createdKey.rawKey)
          toast.success('Copied to clipboard')
        }}
      >
        <div className="flex items-center gap-2">
          <code className="flex-1 truncate rounded bg-muted p-2 font-mono text-xs">
            {showKey ? createdKey?.rawKey : '•••••••••••••••••••••••••••••••••••••'}
          </code>
          <Button variant="ghost" size="sm" onClick={() => setShowKey(!showKey)} aria-label={showKey ? 'Hide key' : 'Reveal key'}>
            {showKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </Button>
        </div>
      </SuccessDialog>

      {/* Keys Table */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">API Keys</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <LoadingState variant="table" rows={5} columns={7} />
          ) : data?.keys.length ? (
            <div className="max-h-96 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Name</TableHead>
                    <TableHead className="text-xs">Key Prefix</TableHead>
                    <TableHead className="text-xs">Permissions</TableHead>
                    <TableHead className="text-xs text-right">Rate Limit</TableHead>
                    <TableHead className="text-xs">Last Used</TableHead>
                    <TableHead className="text-xs">Status</TableHead>
                    <TableHead className="text-xs">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.keys.map(k => {
                    const perms = JSON.parse(k.permissions || '[]') as string[]
                    return (
                      <TableRow key={k.id}>
                        <TableCell className="text-sm font-medium">{k.name}</TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">{k.keyPrefix}••••</TableCell>
                        <TableCell className="text-xs">
                          <div className="flex flex-wrap gap-1">
                            {perms.slice(0, 3).map(p => <Badge key={p} variant="outline" className="text-[10px]">{p}</Badge>)}
                            {perms.length > 3 && <Badge variant="outline" className="text-[10px]">+{perms.length - 3}</Badge>}
                          </div>
                        </TableCell>
                        <TableCell className="text-right text-xs">{k.rateLimit}/min</TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleDateString() : 'Never'}
                        </TableCell>
                        <TableCell className="text-xs">
                          <Badge variant={k.active ? 'default' : 'destructive'} className="text-[10px]">
                            {k.active ? 'Active' : 'Revoked'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs">
                          {k.active && (
                            <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-red-600 hover:text-red-700">
                                  <Trash2 className="size-3" />
                                </Button>
                              </AlertDialogTrigger>
                              <AlertDialogContent>
                                <AlertDialogHeader>
                                  <AlertDialogTitle>Revoke API key &quot;{k.name}&quot;?</AlertDialogTitle>
                                  <AlertDialogDescription>This action cannot be undone. Any applications using this key will immediately lose access.</AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                                  <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={() => revokeKey.mutate(k.id)}>Revoke</AlertDialogAction>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          ) : (
            <EmptyState
              icon={Key}
              title="No API keys yet"
              description="Create your first key to grant programmatic access to the API."
              action={
                <Button size="sm" className="bg-sky-600 hover:bg-sky-700" onClick={() => setShowCreateDialog(true)}>
                  <Plus className="size-3.5" /> Create Key
                </Button>
              }
            />
          )}
        </CardContent>
      </Card>
    </div>
  )
}
