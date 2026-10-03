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
import { Separator } from '@/components/ui/separator'
import { Progress } from '@/components/ui/progress'
import {
  HardDrive, CheckCircle, XCircle, AlertCircle, Loader2,
  Upload, FolderOpen, RefreshCw, ExternalLink, Shield,
  FileText, Database, ChevronRight, Key, Copy, Eye, EyeOff,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'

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

// ─── Setup Steps ────────────────────────────────────────────────────

const SETUP_STEPS = [
  {
    step: 1,
    title: 'Download Your Key',
    description: 'Go to Google Cloud Console → IAM → Service Accounts → meridian-drive → Keys → Add Key → JSON → Download',
    link: 'https://console.cloud.google.com/iam-admin/serviceaccounts?project=meridian-erp-510507',
    linkLabel: 'Open Google Cloud Console',
    icon: Key,
  },
  {
    step: 2,
    title: 'Paste the JSON Key',
    description: 'Open the downloaded file, copy ALL its content, and paste it below.',
    icon: Copy,
  },
  {
    step: 3,
    title: 'Share a Drive Folder',
    description: 'Create "Meridian-ERP" folder in Google Drive. Share it with the service account email (Editor access).',
    link: 'https://drive.google.com',
    linkLabel: 'Open Google Drive',
    icon: FolderOpen,
  },
]

// ─── Component ──────────────────────────────────────────────────────

export function GoogleDriveSetupCard() {
  const qc = useQueryClient()
  const [keyJson, setKeyJson] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [activeStep, setActiveStep] = useState(1)
  const [isDragging, setIsDragging] = useState(false)

  // Fetch current Drive status
  const { data: status, isLoading: statusLoading, refetch: refetchStatus } = useQuery({
    queryKey: ['drive-status'],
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
        setActiveStep(3)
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
        setActiveStep(2)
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
        setActiveStep(2)
        toast.info('Key file loaded! Click "Connect" to validate.')
      }
      reader.readAsText(file)
    }
  }, [])

  const handleConnect = () => {
    if (!keyJson.trim()) {
      toast.error('Please paste the JSON key first')
      return
    }
    validateMutation.mutate(keyJson.trim())
  }

  const isConnected = status?.configured && status?.connected
  const serviceAccountEmail = 'meridian-drive@meridian-erp-510507.iam.gserviceaccount.com'

  // ─── Render: Connected State ────────────────────────────────────────
  if (isConnected) {
    return (
      <Card className="border-emerald-300 bg-emerald-50/30 dark:border-emerald-800 dark:bg-emerald-950/20">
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
        <CardContent className="space-y-4">
          {/* Service Account Info */}
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs">
              <Shield className="size-3 text-muted-foreground" />
              <span className="text-muted-foreground">Service Account:</span>
              <span className="font-mono text-[11px]">{status.serviceAccount?.email || serviceAccountEmail}</span>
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

          <Separator />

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

          <Separator />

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
    <Card className="border-amber-300 bg-amber-50/30 dark:border-amber-800 dark:bg-amber-950/20">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <div className="flex size-8 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-900/30">
              <HardDrive className="size-4 text-amber-600" />
            </div>
            Google Drive
            <Badge variant="outline" className="text-[10px]">Not Connected</Badge>
          </CardTitle>
        </div>
        <CardDescription>1-Click Setup — just paste your service account key</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Progress Steps */}
        <div className="space-y-2">
          <Progress value={(activeStep / 3) * 100} className="h-1.5" />
          <div className="flex justify-between text-[10px] text-muted-foreground">
            <span className={cn(activeStep >= 1 && 'text-amber-600 font-medium')}>Get Key</span>
            <span className={cn(activeStep >= 2 && 'text-amber-600 font-medium')}>Paste Key</span>
            <span className={cn(activeStep >= 3 && 'text-emerald-600 font-medium')}>Share Folder</span>
          </div>
        </div>

        <Separator />

        {/* Step 1: Download Key */}
        <div className={cn('space-y-2 rounded-lg border p-3 transition-colors', activeStep === 1 ? 'border-amber-300 bg-amber-50/50 dark:border-amber-700 dark:bg-amber-900/20' : 'border-border')}>
          <div className="flex items-center gap-2">
            {activeStep > 1 ? <CheckCircle className="size-4 text-emerald-500" /> : <Key className="size-4 text-amber-500" />}
            <p className="text-sm font-medium">Step 1: Download Your Key</p>
          </div>
          <p className="text-xs text-muted-foreground">
            Go to Google Cloud Console → IAM → Service Accounts → <span className="font-mono">meridian-drive</span> → Keys → Add Key → JSON
          </p>
          <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" asChild>
            <a href="https://console.cloud.google.com/iam-admin/serviceaccounts?project=meridian-erp-510507" target="_blank" rel="noopener noreferrer">
              <ExternalLink className="size-3" /> Open Console
            </a>
          </Button>
        </div>

        {/* Step 2: Paste Key */}
        <div className={cn('space-y-3 rounded-lg border p-3 transition-colors', activeStep === 2 ? 'border-amber-300 bg-amber-50/50 dark:border-amber-700 dark:bg-amber-900/20' : 'border-border')}>
          <div className="flex items-center gap-2">
            {activeStep > 2 ? <CheckCircle className="size-4 text-emerald-500" /> : <Copy className="size-4 text-amber-500" />}
            <p className="text-sm font-medium">Step 2: Paste or Drop the JSON Key</p>
          </div>

          {/* File Upload Option */}
          <div className="flex gap-2">
            <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={() => document.getElementById('gdrive-key-upload')?.click()}>
              <Upload className="size-3" /> Upload File
            </Button>
            <input
              id="gdrive-key-upload"
              type="file"
              accept=".json"
              className="hidden"
              onChange={handleFileUpload}
            />
            <span className="text-[10px] text-muted-foreground self-center">or paste below:</span>
          </div>

          {/* Drag & Drop / Paste area */}
          <div
            className={cn(
              'rounded-lg border-2 border-dashed p-3 transition-colors',
              isDragging ? 'border-amber-400 bg-amber-100/50' : 'border-muted-foreground/20',
            )}
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
          >
            <Textarea
              placeholder='Drag & drop the JSON file here, or paste its content...'
              className={cn(
                'min-h-[80px] font-mono text-[11px] resize-none border-0 p-0 focus-visible:ring-0',
                !showKey && keyJson ? 'filter blur-sm' : '',
              )}
              value={keyJson}
              onChange={(e) => {
                setKeyJson(e.target.value)
                if (e.target.value.trim()) setActiveStep(2)
              }}
            />
            {keyJson && (
              <div className="mt-2 flex items-center justify-between">
                <Badge variant="outline" className="text-[10px]">
                  {keyJson.length.toLocaleString()} chars
                </Badge>
                <Button variant="ghost" size="sm" className="h-6 text-[10px] gap-1" onClick={() => setShowKey(!showKey)}>
                  {showKey ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
                  {showKey ? 'Hide' : 'Show'}
                </Button>
              </div>
            )}
          </div>

          {/* Connect Button */}
          <Button
            className="w-full gap-1.5 bg-amber-600 text-white hover:bg-amber-700"
            onClick={handleConnect}
            disabled={!keyJson.trim() || validateMutation.isPending}
          >
            {validateMutation.isPending ? (
              <><Loader2 className="size-4 animate-spin" /> Validating & Testing...</>
            ) : (
              <><ChevronRight className="size-4" /> Connect Google Drive</>
            )}
          </Button>

          {/* Validation Error */}
          {validateMutation.isError && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2 dark:border-red-800 dark:bg-red-950/20">
              <XCircle className="size-4 shrink-0 text-red-500" />
              <p className="text-xs text-red-700 dark:text-red-400">
                {validateMutation.error?.message || 'Validation failed. Check your key file.'}
              </p>
            </div>
          )}
        </div>

        {/* Step 3: Share Folder */}
        <div className={cn('space-y-2 rounded-lg border p-3 transition-colors', activeStep === 3 ? 'border-emerald-300 bg-emerald-50/50 dark:border-emerald-700 dark:bg-emerald-900/20' : 'border-border')}>
          <div className="flex items-center gap-2">
            <FolderOpen className="size-4 text-emerald-500" />
            <p className="text-sm font-medium">Step 3: Share a Drive Folder</p>
          </div>
          <p className="text-xs text-muted-foreground">
            Service accounts need a <strong>shared folder</strong> to store files. You have 2 options:
          </p>
          <div className="space-y-2 rounded-md border p-2">
            <p className="text-[10px] font-medium text-emerald-700 dark:text-emerald-400">Option A — Create a Shared Drive (Recommended)</p>
            <p className="text-[10px] text-muted-foreground">Google Drive → Shared Drives → New → Name it &quot;Meridian ERP Data&quot; → Add the service account as Editor</p>
          </div>
          <div className="space-y-2 rounded-md border p-2">
            <p className="text-[10px] font-medium text-amber-700 dark:text-amber-400">Option B — Share a Regular Folder</p>
            <p className="text-[10px] text-muted-foreground">Create &quot;Meridian-ERP&quot; folder in My Drive → Right-click → Share → Add the email below as Editor</p>
          </div>
          <p className="text-xs text-muted-foreground mt-1">Share with this service account:</p>
          <div className="flex items-center gap-2 rounded-md bg-muted p-2">
            <Shield className="size-3 shrink-0 text-muted-foreground" />
            <code className="min-w-0 flex-1 text-[11px] break-all">{serviceAccountEmail}</code>
            <Button variant="ghost" size="sm" className="h-6 shrink-0 text-[10px]" onClick={() => {
              navigator.clipboard.writeText(serviceAccountEmail)
              toast.success('Email copied!')
            }}>
              <Copy className="size-3" />
            </Button>
          </div>
          <div className="flex gap-2 mt-1">
            <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" asChild>
              <a href="https://drive.google.com" target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-3" /> Open Google Drive
              </a>
            </Button>
          </div>
        </div>

        <Separator />

        {/* Service Account Email (always visible) */}
        <div className="flex items-center gap-2 rounded-lg bg-muted/50 p-2">
          <Shield className="size-3 text-muted-foreground" />
          <span className="text-[10px] text-muted-foreground">Service Account:</span>
          <code className="flex-1 text-[10px] font-mono truncate">{serviceAccountEmail}</code>
        </div>

        {/* Help text */}
        <p className="text-[10px] text-center text-muted-foreground">
          Need help? Call <code className="font-mono">GET /api/drive/setup</code> for step-by-step instructions
        </p>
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
