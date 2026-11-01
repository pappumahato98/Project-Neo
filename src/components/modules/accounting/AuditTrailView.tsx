'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog'
import {
  Shield, Activity, Search, Download, ChevronDown, ChevronRight,
  Filter, CalendarDays, User, Globe, FileText,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState, NoResultsState, PermissionDeniedState } from '@/components/shared/states'

// ── Types ────────────────────────────────────────────────────
interface AuditEntry {
  id: string
  timestamp: string
  source: 'activity' | 'security'
  userId: string | null
  userName: string | null
  action: string
  module: string | null
  details: string | null
  ipAddress: string | null
  level: string | null
  userAgent: string | null
  path: string | null
  method: string | null
}

interface AuditUser {
  id: string
  firstName: string
  lastName: string
  email: string
}

// ── Constants ────────────────────────────────────────────────
const MODULES = [
  { value: '', label: 'All Modules' },
  { value: 'Auth', label: 'Auth' },
  { value: 'Accounting', label: 'Accounting' },
  { value: 'POS', label: 'POS' },
  { value: 'Front Desk', label: 'Front Desk' },
  { value: 'HR', label: 'HR & Payroll' },
  { value: 'Inventory', label: 'Inventory' },
  { value: 'Housekeeping', label: 'Housekeeping' },
  { value: 'Settings', label: 'Settings' },
]

const EVENT_TYPES = [
  { value: '', label: 'All Events' },
  { value: 'activity', label: 'Activity Log' },
  { value: 'security', label: 'Security Events' },
]

const LEVELS = [
  { value: '', label: 'All Levels' },
  { value: 'info', label: 'Info' },
  { value: 'warning', label: 'Warning' },
  { value: 'critical', label: 'Critical' },
]

// ── Helpers ──────────────────────────────────────────────────
function formatDate(iso: string) {

  const d = new Date(iso)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function formatTime(iso: string) {
  const d = new Date(iso)
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function getSourceBadge(source: 'activity' | 'security') {
  if (source === 'security') {
    return <Badge variant="destructive" className="gap-1 text-[10px]"><Shield className="h-3 w-3" />Security</Badge>
  }
  return <Badge variant="secondary" className="gap-1 text-[10px]"><Activity className="h-3 w-3" />Activity</Badge>
}

function getLevelBadge(level: string | null) {
  if (!level) return null
  const config: Record<string, { variant: 'default' | 'secondary' | 'destructive' | 'outline'; cls: string }> = {
    info: { variant: 'secondary', cls: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300' },
    warning: { variant: 'outline', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' },
    critical: { variant: 'destructive', cls: '' },
  }
  const c = config[level] || config.info
  return <Badge variant={c.variant} className={cn('text-[10px]', c.cls)}>{level}</Badge>
}

// ── Component ────────────────────────────────────────────────
export function AuditTrailView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  // Filters
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [eventType, setEventType] = useState('')
  const [modFilter, setModFilter] = useState('')
  const [levelFilter, setLevelFilter] = useState('')
  const [userId, setUserId] = useState('')
  const [page, setPage] = useState(1)

  // Detail dialog
  const [detailEntry, setDetailEntry] = useState<AuditEntry | null>(null)
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set())

  // Build query params
  const params = new URLSearchParams()
  if (startDate) params.set('startDate', startDate)
  if (endDate) params.set('endDate', endDate)
  if (eventType) params.set('eventType', eventType)
  if (modFilter) params.set('module', modFilter)
  if (levelFilter) params.set('level', levelFilter)
  if (userId) params.set('userId', userId)
  params.set('page', String(page))
  params.set('pageSize', '25')

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['audit-trail', pid, startDate, endDate, eventType, modFilter, levelFilter, userId, page],
    queryFn: () => apiFetch<{
      entries: AuditEntry[]
      total: number
      page: number
      pageSize: number
      totalPages: number
      users: AuditUser[]
    }>(`/api/audit-trail?${params.toString()}`),
  })

  const entries = data?.entries ?? []
  const users = data?.users ?? []
  const totalPages = data?.totalPages ?? 1

  function toggleRow(id: string) {
    setExpandedRows(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function handleExport() {
    try {
      // Dynamically import exceljs
      const ExcelJS = (await import('exceljs')).default
      const workbook = new ExcelJS.Workbook()
      const worksheet = workbook.addWorksheet('Audit Trail')

      worksheet.columns = [
        { header: 'Timestamp', key: 'timestamp', width: 22 },
        { header: 'Source', key: 'source', width: 10 },
        { header: 'User', key: 'userName', width: 20 },
        { header: 'Action', key: 'action', width: 25 },
        { header: 'Module', key: 'module', width: 15 },
        { header: 'IP Address', key: 'ipAddress', width: 16 },
        { header: 'Level', key: 'level', width: 10 },
        { header: 'Details', key: 'details', width: 40 },
        { header: 'Path', key: 'path', width: 20 },
        { header: 'Method', key: 'method', width: 8 },
        { header: 'User Agent', key: 'userAgent', width: 30 },
      ]

      // Style header
      worksheet.getRow(1).font = { bold: true }

      for (const entry of entries) {
        worksheet.addRow({
          timestamp: entry.timestamp ? formatDate(entry.timestamp) + ' ' + formatTime(entry.timestamp) : '',
          source: entry.source,
          userName: entry.userName ?? '-',
          action: entry.action,
          module: entry.module ?? '-',
          ipAddress: entry.ipAddress ?? '-',
          level: entry.level ?? '-',
          details: entry.details ?? '-',
          path: entry.path ?? '-',
          method: entry.method ?? '-',
          userAgent: entry.userAgent ?? '-',
        })
      }

      const buffer = await workbook.xlsx.writeBuffer()
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `audit-trail-${new Date().toISOString().slice(0, 10)}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('Audit trail exported successfully')
    } catch (err) {
      console.error('Export error:', err)
      toast.error('Failed to export audit trail')
    }
  }

  function resetFilters() {
    setStartDate('')
    setEndDate('')
    setEventType('')
    setModFilter('')
    setLevelFilter('')
    setUserId('')
    setPage(1)
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <div className="flex size-9 items-center justify-center rounded-lg bg-purple-100 dark:bg-purple-950">
            <Shield className="size-5 text-purple-700 dark:text-purple-400" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Audit Trail</h2>
            <p className="text-xs text-muted-foreground">View security events &amp; activity logs</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={resetFilters} className="gap-1">
            <Filter className="h-3.5 w-3.5" />
            Reset
          </Button>
          <Button variant="outline" size="sm" onClick={handleExport} className="gap-1" disabled={entries.length === 0}>
            <Download className="h-3.5 w-3.5" />
            Export Excel
          </Button>
        </div>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
            <div className="space-y-1">
              <Label className="text-xs flex items-center gap-1"><CalendarDays className="h-3 w-3" />From</Label>
              <Input type="date" value={startDate} onChange={e => { setStartDate(e.target.value); setPage(1) }} className="text-xs h-8" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs flex items-center gap-1"><CalendarDays className="h-3 w-3" />To</Label>
              <Input type="date" value={endDate} onChange={e => { setEndDate(e.target.value); setPage(1) }} className="text-xs h-8" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Event Type</Label>
              <Select value={eventType} onValueChange={v => { setEventType(v); setPage(1) }}>
                <SelectTrigger className="text-xs h-8"><SelectValue placeholder="All Events" /></SelectTrigger>
                <SelectContent>
                  {EVENT_TYPES.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Module</Label>
              <Select value={modFilter} onValueChange={v => { setModFilter(v); setPage(1) }}>
                <SelectTrigger className="text-xs h-8"><SelectValue placeholder="All Modules" /></SelectTrigger>
                <SelectContent>
                  {MODULES.map(m => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs flex items-center gap-1"><User className="h-3 w-3" />User</Label>
              <Select value={userId} onValueChange={v => { setUserId(v); setPage(1) }}>
                <SelectTrigger className="text-xs h-8"><SelectValue placeholder="All Users" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="">All Users</SelectItem>
                  {users.map(u => (
                    <SelectItem key={u.id} value={u.id}>{u.firstName} {u.lastName}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs flex items-center gap-1"><Globe className="h-3 w-3" />Level</Label>
              <Select value={levelFilter} onValueChange={v => { setLevelFilter(v); setPage(1) }}>
                <SelectTrigger className="text-xs h-8"><SelectValue placeholder="All Levels" /></SelectTrigger>
                <SelectContent>
                  {LEVELS.map(l => <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Results */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm flex items-center gap-2">
              <FileText className="h-4 w-4" />
              Audit Events
              {data && (
                <Badge variant="secondary" className="text-[10px]">{data.total} total</Badge>
              )}
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {isError ? (
            // ③/⑦ audit trail is admin-sensitive — 403 renders PermissionDeniedState
            /403|forbidden|permission/i.test((error as Error)?.message ?? '') ? (
              <PermissionDeniedState moduleLabel="Audit Trail" />
            ) : (
              <div className="p-4">
                <ErrorState
                  message={(error as Error)?.message}
                  onRetry={() => void refetch()}
                  retryLabel="Reload audit trail"
                />
              </div>
            )
          ) : isLoading ? (
            <div className="p-4">
              <LoadingState variant="table" rows={8} columns={6} />
            </div>
          ) : entries.length === 0 ? (
            (startDate || endDate || eventType || modFilter || levelFilter || userId) ? (
              // ⑥ No Results — filters matched nothing
              <NoResultsState
                searchLabel="audit events"
                filterNote={[
                  eventType ? `Type: ${eventType}` : null,
                  modFilter ? `Module: ${modFilter}` : null,
                  levelFilter ? `Level: ${levelFilter}` : null,
                  (startDate || endDate) ? `Period: ${startDate || '…'} → ${endDate || '…'}` : null,
                ].filter(Boolean).join(' · ') || undefined}
                onClear={resetFilters}
              />
            ) : (
              // ① Empty — no audit events recorded
              <EmptyState
                icon={Shield}
                title="No audit events found"
                description="Security events and activity logs will appear here."
              />
            )
          ) : (
            <ScrollArea className="max-h-[520px]">
              <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8" />
                    <TableHead className="text-xs">Timestamp</TableHead>
                    <TableHead className="text-xs">Source</TableHead>
                    <TableHead className="text-xs">User</TableHead>
                    <TableHead className="text-xs min-w-[120px]">Action</TableHead>
                    <TableHead className="text-xs">Module</TableHead>
                    <TableHead className="text-xs">IP Address</TableHead>
                    <TableHead className="text-xs">Level</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {entries.map(entry => {
                    const isExpanded = expandedRows.has(entry.id)
                    return (
                      <>
                        <TableRow
                          key={entry.id}
                          className="cursor-pointer hover:bg-muted/50"
                          onClick={() => toggleRow(entry.id)}
                        >
                          <TableCell className="py-1.5">
                            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </TableCell>
                          <TableCell className="py-1.5 text-xs whitespace-nowrap">
                            <div>{formatDate(entry.timestamp)}</div>
                            <div className="text-muted-foreground">{formatTime(entry.timestamp)}</div>
                          </TableCell>
                          <TableCell className="py-1.5">{getSourceBadge(entry.source)}</TableCell>
                          <TableCell className="py-1.5 text-xs">{entry.userName ?? '-'}</TableCell>
                          <TableCell className="py-1.5 text-xs font-medium truncate max-w-[200px]">{entry.action}</TableCell>
                          <TableCell className="py-1.5 text-xs">{entry.module ?? '-'}</TableCell>
                          <TableCell className="py-1.5 text-xs font-mono">{entry.ipAddress ?? '-'}</TableCell>
                          <TableCell className="py-1.5">{getLevelBadge(entry.level)}</TableCell>
                        </TableRow>
                        {isExpanded && (
                          <TableRow key={`${entry.id}-detail`}>
                            <TableCell colSpan={8} className="bg-muted/30 px-8 py-3">
                              <div className="space-y-2">
                                {entry.details && (
                                  <div>
                                    <span className="text-xs font-medium text-muted-foreground">Details: </span>
                                    <span className="text-xs">{entry.details}</span>
                                  </div>
                                )}
                                {entry.path && (
                                  <div>
                                    <span className="text-xs font-medium text-muted-foreground">Path: </span>
                                    <span className="text-xs font-mono">{entry.method ?? ''} {entry.path}</span>
                                  </div>
                                )}
                                {entry.userAgent && (
                                  <div>
                                    <span className="text-xs font-medium text-muted-foreground">User Agent: </span>
                                    <span className="text-xs">{entry.userAgent}</span>
                                  </div>
                                )}
                                {entry.userId && (
                                  <div>
                                    <span className="text-xs font-medium text-muted-foreground">User ID: </span>
                                    <span className="text-xs font-mono">{entry.userId}</span>
                                  </div>
                                )}
                                <Button
                                  variant="link"
                                  size="sm"
                                  className="text-xs h-auto p-0"
                                  onClick={(e) => { e.stopPropagation(); setDetailEntry(entry) }}
                                >
                                  View Full Detail
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </>
                    )
                  })}
                </TableBody>
              </Table>
              </div>
            </ScrollArea>
          )}
        </CardContent>
      </Card>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between px-2">
          <p className="text-xs text-muted-foreground">
            Page {page} of {totalPages}
          </p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="text-xs">
              Previous
            </Button>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} className="text-xs">
              Next
            </Button>
          </div>
        </div>
      )}

      {/* Detail Dialog */}
      <Dialog open={!!detailEntry} onOpenChange={() => setDetailEntry(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-sm flex items-center gap-2">
              {detailEntry?.source === 'security' ? <Shield className="h-4 w-4 text-red-500" /> : <Activity className="h-4 w-4 text-blue-500" />}
              Event Detail
            </DialogTitle>
            <DialogDescription className="text-xs">
              {detailEntry?.action} — {detailEntry?.timestamp ? formatDate(detailEntry.timestamp) + ' ' + formatTime(detailEntry.timestamp) : ''}
            </DialogDescription>
          </DialogHeader>
          {detailEntry && (
            <ScrollArea className="max-h-80">
              <div className="space-y-2 text-xs">
                {Object.entries(detailEntry).map(([key, value]) => {
                  if (value === null || value === undefined) return null
                  return (
                    <div key={key} className="flex gap-2">
                      <span className="font-medium text-muted-foreground min-w-20 shrink-0">{key}:</span>
                      <span className="font-mono break-all">{String(value)}</span>
                    </div>
                  )
                })}
              </div>
            </ScrollArea>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
