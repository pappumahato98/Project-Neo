'use client'

import { useState, useCallback } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { FieldError } from '@/components/shared/states'
import { jumpToInvalidFields } from '@/components/shared/form-field'
import { Progress } from '@/components/ui/progress'
import {
  HardDrive, CheckCircle, XCircle, AlertCircle, Loader2,
  Upload, FolderOpen, RefreshCw, ExternalLink, Shield,
  Database, ChevronRight, Key, Copy, Eye, EyeOff,
  Users, Link2,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'

// ─── Types ──────────────────────────────────────────────────────────

interface DriveStatus {
  configured: boolean
  connected: boolean
  message?: string
  detail?: string
  serviceAccount?: { email: string; user: string; displayName: string }
  storage?: { limitFormatted: string | null; usageFormatted: string | null; remaining?: string | null }
  folders?: {
    root: { id: string; name: string } | null
    backups: { id: string; name: string; dateFolders: number } | null
    documents: { id: string; name: string; guestFolders: number } | null
    reports: { id: string; name: string; reportTypes: number } | null
  }
}

interface SetupValidation {
  valid: boolean
  error?: string
  serviceAccountEmail?: string
  folderStructure?: { rootId: string | null; backupsId: string | null; documentsId: string | null; reportsId: string | null }
  message?: string
  nextSteps?: string[]
  envVarToSet?: { name: string; valuePreview: string }
}

// ─── Constants ──────────────────────────────────────────────────────

const SERVICE_ACCOUNT_EMAIL = 'meridian-drive@meridian-erp-510507.iam.gserviceaccount.com'

// ─── Component ──────────────────────────────────────────────────────

export function GoogleDriveSetupCard() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const qc = useQueryClient()
  const [keyJson, setKeyJson] = useState('')
  const [showKey, setShowKey] = useState(false)
  // Inline validation for the key textarea (shown after a failed submit)
  const [keyJsonError, setKeyJsonError] = useState('')
  const [activeStep, setActiveStep] = useState(1)
  const [isDragging, setIsDragging] = useState(false)

  // Fetch current Drive status
  const { data: status, isLoading: statusLoading, refetch: refetchStatus } = useQuery({
    queryKey: ['drive-status', pid],
    queryFn: () => apiFetch<DriveStatus>('/api/drive/status'),
    retry: 1,
    refetchOnWindowFocus: false,
  })

  // Validate & test credentials
  const validateMutation = useMutation({
    mutationFn: (json: string) =>
      apiFetch<SetupValidation>('/api/drive/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keyJson: json }),
      }),
    onSuccess: (data) => {
      if (data.valid) {
        toast.success('Google Drive connected successfully!')
        setActiveStep(2)
        refetchStatus()
      } else {
        toast.error(data.error || 'Validation failed')
      }
    },
    onError: (err: Error) => {
      toast.error(`Connection failed: ${err.message}`)
    },
  })

  // Backup mutation
  const backupMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/drive/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }),
    onSuccess: () => toast.success('Backup created on Google Drive!'),
    onError: (err: Error) => toast.error(`Backup failed: ${err.message}`),
  })

  // Handle file drop
  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) {
      const reader = new FileReader()
      reader.onload = (ev) => {
        const text = ev.target?.result as string
        setKeyJson(text)
        setActiveStep(1)
        toast.info('Key file loaded! Click "Connect" to validate.')
      }
      reader.readAsText(file)
    }
  }, [])

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(true)
  }, [])

  const handleDragLeave = useCallback(() => setIsDragging(false), [])

  // Handle file upload via input
  const handleFileUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      const reader = new FileReader()
      reader.onload = (ev) => {
        const text = ev.target?.result as string
        setKeyJson(text)
        setActiveStep(1)
        toast.info('Key file loaded! Click "Connect" to validate.')
      }
      reader.readAsText(file)
    }
  }, [])

  const handleConnect = () => {
    if (!keyJson.trim()) {
      setKeyJsonError('Paste the service account JSON key first')
      jumpToInvalidFields()
      return
    }
    validateMutation.mutate(keyJson.trim())
  }

  const isConnected = status?.configured && status?.connected

  // ─── Render: Connected State ────────────────────────────────────────
  if (isConnected) {
    return (
      <Card className="border border-emerald-300 bg-emerald-50/30 dark:border-emerald-800 dark:bg-emerald-950/20">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2 text-base">
              <div className="flex size-8 items-center justify-center rounded-lg bg-emerald-100 dark:bg-emerald-900/30">
                <HardDrive className="size-4 text-emerald-600" />
              </div>
              Google Drive
              <Badge className="bg-emerald-600 text-[10px]">Connected</Badge>
            </CardTitle>
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => refetchStatus()}>
              <RefreshCw className={cn('size-3', statusLoading && 'animate-spin')} />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Service Account Info */}
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs">
              <Shield className="size-3 text-muted-foreground" />
              <span className="text-muted-foreground">Service Account:</span>
              <span className="font-mono text-[11px]">{status.serviceAccount?.email || SERVICE_ACCOUNT_EMAIL}</span>
            </div>
            {status.storage?.usageFormatted && (
              <div className="flex items-center gap-2 text-xs">
                <Database className="size-3 text-muted-foreground" />
                <span className="text-muted-foreground">Storage Used:</span>
                <span>{status.storage.usageFormatted}</span>
                {status.storage.limitFormatted && <span className="text-muted-foreground">/ {status.storage.limitFormatted}</span>}
              </div>
            )}
          </div>


          {/* Folder Structure */}
          <div className="space-y-2">
            <p className="text-xs font-medium">Folder Structure</p>
            {status.folders ? (
              <div className="space-y-1">
                <FolderItem name="Meridian-ERP" active={!!status.folders.root} />
                <FolderItem name="├─ Backups" active={!!status.folders.backups} count={status.folders.backups?.dateFolders} indent />
                <FolderItem name="├─ Documents" active={!!status.folders.documents} count={status.folders.documents?.guestFolders} indent />
                <FolderItem name="└─ Reports" active={!!status.folders.reports} count={status.folders.reports?.reportTypes} indent />
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Folders will be created on first use</p>
            )}
          </div>


          {/* Quick Actions */}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              className="h-8 gap-1.5 bg-emerald-600 text-xs hover:bg-emerald-700"
              onClick={() => backupMutation.mutate()}
              disabled={backupMutation.isPending}
            >
              {backupMutation.isPending ? <Loader2 className="size-3 animate-spin" /> : <Upload className="size-3" />}
              Backup Now
            </Button>
            <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs" onClick={() => refetchStatus()}>
              <RefreshCw className={cn('size-3', statusLoading && 'animate-spin')} /> Refresh
            </Button>
          </div>
        </CardContent>
      </Card>
    )
  }

  // ─── Render: Setup Wizard ───────────────────────────────────────────
  return (
    <Card className="border border-amber-300 bg-amber-50/30 dark:border-amber-800 dark:bg-amber-950/20">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <div className="flex size-8 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-900/30">
              <HardDrive className="size-4 text-amber-600" />
            </div>
            Google Drive
            <Badge variant="outline" className="text-[10px]">Setup Required</Badge>
          </CardTitle>
        </div>
        <CardDescription>2 steps to connect — key is already configured!</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Progress Steps */}
        <div className="space-y-2">
          <Progress value={(activeStep / 2) * 100} className="h-1.5" />
          <div className="flex justify-between text-[10px] text-muted-foreground">
            <span className={cn(activeStep >= 1 && 'text-amber-600 font-medium')}>Create Shared Drive</span>
            <span className={cn(activeStep >= 2 && 'text-emerald-600 font-medium')}>Add Service Account</span>
          </div>
        </div>

        {/* Step 1: Create Shared Drive */}
        <div className={cn('space-y-3 rounded-lg border p-3 transition-colors', 'border-amber-300 bg-amber-50/50 dark:border-amber-700 dark:bg-amber-900/20')}>
          <div className="flex items-center gap-2">
            <Users className="size-4 text-amber-500" />
            <p className="text-sm font-medium">Step 1: Create a Shared Drive</p>
          </div>
          <p className="text-xs text-muted-foreground">
            Service accounts <strong>must use a Shared Drive</strong> (not My Drive) — they have no personal storage quota.
          </p>
          <div className="space-y-1.5 rounded-md bg-muted/50 p-2 text-[10px] text-muted-foreground">
            <p>1. Open Google Drive → <strong>Shared Drives</strong> → Click <strong>&quot;+ New&quot;</strong></p>
            <p>2. Name it <code className="bg-muted px-1 rounded">Meridian ERP Data</code></p>
            <p>3. Click <strong>Create</strong></p>
          </div>
          <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" asChild>
            <a href="https://drive.google.com" target="_blank" rel="noopener noreferrer">
              <ExternalLink className="size-3" /> Open Google Drive
            </a>
          </Button>
        </div>

        {/* Step 2: Add Service Account */}
        <div className={cn('space-y-3 rounded-lg border p-3 transition-colors', 'border-amber-300 bg-amber-50/50 dark:border-amber-700 dark:bg-amber-900/20')}>
          <div className="flex items-center gap-2">
            <Shield className="size-4 text-amber-500" />
            <p className="text-sm font-medium">Step 2: Add Service Account as Member</p>
          </div>
          <div className="space-y-1.5 rounded-md bg-muted/50 p-2 text-[10px] text-muted-foreground">
            <p>1. Open the Shared Drive → Click <strong>&quot;Manage members&quot;</strong> (or Add members)</p>
            <p>2. Add the email below with <Badge variant="outline" className="text-[9px] mx-0.5">Contributor</Badge> or <Badge variant="outline" className="text-[9px] mx-0.5">Editor</Badge> access</p>
            <p>3. That&apos;s it! Backups, documents, and reports will be stored there automatically</p>
          </div>
          <div className="flex items-center gap-2 rounded-md bg-muted p-2">
            <Shield className="size-3 shrink-0 text-muted-foreground" />
            <code className="min-w-0 flex-1 text-[11px] break-all select-all">{SERVICE_ACCOUNT_EMAIL}</code>
            <Button variant="ghost" size="sm" className="h-6 shrink-0 text-[10px]" onClick={() => {
              navigator.clipboard.writeText(SERVICE_ACCOUNT_EMAIL)
              toast.success('Email copied to clipboard!')
            }}>
              <Copy className="size-3" />
            </Button>
          </div>
        </div>

        {/* Key file section (collapsible) */}
        <details className="group">
          <summary className="flex cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ChevronRight className="size-3 transition-transform group-open:rotate-90" />
            Key file (already configured)
          </summary>
          <div className="mt-2 space-y-2">
            <div className="flex gap-2">
              <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={() => document.getElementById('gdrive-key-upload')?.click()}>
                <Upload className="size-3" /> Upload New Key
              </Button>
              <input id="gdrive-key-upload" type="file" accept=".json" className="hidden" onChange={handleFileUpload} />
            </div>
            <div
              className={cn('rounded-lg border-2 border-dashed p-2 transition-colors', isDragging ? 'border-amber-400 bg-amber-100/50' : 'border-muted-foreground/20')}
              onDrop={handleDrop} onDragOver={handleDragOver} onDragLeave={handleDragLeave}
            >
              <Label htmlFor="gdrive-key-json" className="text-xs font-medium">Service account key (JSON)</Label>
              <Textarea
                id="gdrive-key-json"
                placeholder='Drag & drop the JSON file here, or paste content...'
                className={cn('mt-1.5 min-h-[60px] font-mono text-[10px] resize-none border-0 p-0 focus-visible:ring-0', !showKey && keyJson ? 'filter blur-sm' : '')}
                value={keyJson}
                onChange={(e) => { setKeyJson(e.target.value); setKeyJsonError('') }}
                aria-invalid={!!keyJsonError || undefined}
                aria-describedby={keyJsonError ? 'gdrive-key-json-field-error' : undefined}
              />
              {keyJsonError && <FieldError id="gdrive-key-json-field-error" className="mt-1">{keyJsonError}</FieldError>}
              {keyJson && (
                <div className="mt-1 flex items-center justify-between">
                  <Badge variant="outline" className="text-[10px]">{keyJson.length.toLocaleString()} chars</Badge>
                  <Button variant="ghost" size="sm" className="h-6 text-[10px] gap-1" onClick={() => setShowKey(!showKey)}>
                    {showKey ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
                    {showKey ? 'Hide' : 'Show'}
                  </Button>
                </div>
              )}
            </div>
            {keyJson && (
              <Button className="w-full gap-1.5 bg-amber-600 text-white hover:bg-amber-700 text-xs h-8" onClick={handleConnect} disabled={validateMutation.isPending}>
                {validateMutation.isPending ? <><Loader2 className="size-3 animate-spin" /> Validating...</> : <><Link2 className="size-3" /> Update Key & Test</>}
              </Button>
            )}
          </div>
        </details>

        {/* Service Account Email (always visible) */}
        <div className="flex items-center gap-2 rounded-lg bg-muted/50 p-2">
          <Shield className="size-3 text-muted-foreground" />
          <span className="text-[10px] text-muted-foreground">Service Account:</span>
          <code className="flex-1 text-[10px] font-mono truncate">{SERVICE_ACCOUNT_EMAIL}</code>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Folder Item Helper ─────────────────────────────────────────────

function FolderItem({ name, active, count, indent }: { name: string; active: boolean; count?: number; indent?: boolean }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      {active ? (
        <FolderOpen className={cn('size-3', indent ? 'ml-3' : '', 'text-emerald-500')} />
      ) : (
        <AlertCircle className={cn('size-3', indent ? 'ml-3' : '', 'text-amber-500')} />
      )}
      <span className={cn(active ? 'text-foreground' : 'text-muted-foreground')}>{name}</span>
      {count !== undefined && count > 0 && (
        <Badge variant="outline" className="text-[9px]">{count}</Badge>
      )}
    </div>
  )
}
