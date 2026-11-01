'use client'

import { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Search, Activity, ChevronLeft, ChevronRight, XCircle,
  Calendar, Filter, Download,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState, NoResultsState } from '@/components/shared/states'

// ── Types ────────────────────────────────────────────────────
interface AuditLog {
  id: string
  userId: string | null
  userName: string
  action: string
  module: string
  details: string | null
  createdAt: string
  user?: {
    id: string
    firstName: string
    lastName: string
    email: string
    role: string
  } | null
}

interface AuditLogsResponse {
  logs: AuditLog[]
  total: number
  page: number
  pageSize: number
  totalPages: number
  filters: {
    actions: string[]
    modules: string[]
  }
}

// ── Action badge colors ──────────────────────────────────────
const getActionColor = (action: string) => {

  if (action.includes('create') || action.includes('created')) return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
  if (action.includes('update') || action.includes('updated')) return 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'
  if (action.includes('delete') || action.includes('deactivate')) return 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
  if (action.includes('login') || action.includes('auth')) return 'bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-400'
  if (action.includes('system') || action.includes('security')) return 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
  return 'bg-slate-100 text-slate-700 dark:bg-slate-900/30 dark:text-slate-400'
}

// ── Component ────────────────────────────────────────────────
export function AuditLogView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  // Filters & pagination
  const [search, setSearch] = useState('')
  const [actionFilter, setActionFilter] = useState<string>('')
  const [dateFrom, setDateFrom] = useState<string>('')
  const [dateTo, setDateTo] = useState<string>('')
  const [page, setPage] = useState(1)
  const pageSize = 20

  // Build query params
  const queryParams = useMemo(() => {
    const params = new URLSearchParams()
    params.set('page', String(page))
    params.set('pageSize', String(pageSize))
    if (search) params.set('search', search)
    if (actionFilter && actionFilter !== 'all') params.set('action', actionFilter)
    if (dateFrom) params.set('dateFrom', dateFrom)
    if (dateTo) params.set('dateTo', dateTo)
    return params.toString()
  }, [page, search, actionFilter, dateFrom, dateTo])

  // Fetch audit logs
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['admin', pid, 'audit-logs', queryParams],
    queryFn: () => apiFetch<AuditLogsResponse>(`/api/admin/audit-logs?${queryParams}`),
  })

  const resetFilters = () => {
    setSearch('')
    setActionFilter('')
    setDateFrom('')
    setDateTo('')
    setPage(1)
  }

  const hasActiveFilters = search || (actionFilter && actionFilter !== 'all') || dateFrom || dateTo

  return (
    <div className="space-y-6 p-4 md:p-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-amber-100 dark:bg-amber-900/30">
          <Activity className="size-5 text-amber-600" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Audit Log</h1>
          <p className="text-sm text-muted-foreground">
            {data ? `${data.total} total entries` : 'Loading...'}
          </p>
        </div>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Filter className="size-4" /> Filters
            </div>
            <div className="flex flex-col gap-3 sm:flex-row">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Search by user, action, module, or details..."
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(1) }}
                  className="pl-9"
                />
              </div>
              <Select value={actionFilter || 'all'} onValueChange={(v) => { setActionFilter(v); setPage(1) }}>
                <SelectTrigger className="w-full sm:w-[200px]">
                  <SelectValue placeholder="All Actions" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Actions</SelectItem>
                  {data?.filters.actions.map((a) => (
                    <SelectItem key={a} value={a}>{a}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row">
              <div className="flex items-center gap-2">
                <Calendar className="size-4 text-muted-foreground" />
                <span className="text-xs text-muted-foreground whitespace-nowrap">From:</span>
                <Input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => { setDateFrom(e.target.value); setPage(1) }}
                  className="w-full sm:w-auto"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground whitespace-nowrap">To:</span>
                <Input
                  type="date"
                  value={dateTo}
                  onChange={(e) => { setDateTo(e.target.value); setPage(1) }}
                  className="w-full sm:w-auto"
                />
              </div>
              {hasActiveFilters && (
                <Button variant="ghost" size="sm" onClick={resetFilters} className="gap-1 text-xs">
                  Clear Filters
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5 text-xs"
                onClick={() => {
                  if (!data?.logs.length) return
                  const logs = data.logs
                  const headers = ['Timestamp', 'User', 'Action', 'Module', 'Details', 'Role']
                  const rows = logs.map((log) => [
                    new Date(log.createdAt).toLocaleString('en', {
                      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
                    }),
                    log.userName || 'System',
                    log.action,
                    log.module,
                    log.details || '',
                    log.user?.role || '',
                  ])
                  const csv = [headers.join(','), ...rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(','))].join('\n')
                  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  a.href = url; a.download = `audit-log-${new Date().toISOString().split('T')[0]}.csv`; a.click()
                  URL.revokeObjectURL(url)
                  toast.success('Exported audit log')
                }}
                disabled={!data?.logs.length}
              >
                <Download className="size-3.5" />
                Export
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Data Table */}
      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <LoadingState variant="table" rows={10} columns={6} label="Loading audit log…" />
          ) : isError ? (
            <div className="p-8">
              <ErrorState
                message="Failed to load audit logs. Please try again."
                onRetry={() => void refetch()}
                retryLabel="Retry"
              />
            </div>
          ) : !data?.logs.length ? (
            hasActiveFilters ? (
              <div className="p-8">
                <NoResultsState
                  query={search || undefined}
                  searchLabel="audit log entries"
                  filterNote={[
                    actionFilter && actionFilter !== 'all' ? `Action: ${actionFilter}` : null,
                    dateFrom ? `From: ${dateFrom}` : null,
                    dateTo ? `To: ${dateTo}` : null,
                  ].filter(Boolean).join(' · ') || undefined}
                  onClear={resetFilters}
                />
              </div>
            ) : (
              <div className="p-8">
                <EmptyState
                  icon={Activity}
                  title="No audit log entries yet"
                  description="User and system actions will be recorded here as they happen."
                />
              </div>
            )
          ) : (
            <ScrollArea className="max-h-[600px]">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Timestamp</TableHead>
                    <TableHead className="text-xs">User</TableHead>
                    <TableHead className="text-xs">Action</TableHead>
                    <TableHead className="hidden text-xs md:table-cell">Module</TableHead>
                    <TableHead className="hidden text-xs lg:table-cell">Details</TableHead>
                    <TableHead className="hidden text-xs lg:table-cell">IP / Role</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.logs.map((log) => (
                    <TableRow key={log.id}>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {new Date(log.createdAt).toLocaleString('en', {
                          month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
                        })}
                      </TableCell>
                      <TableCell className="text-xs font-medium">
                        {log.userName || 'System'}
                      </TableCell>
                      <TableCell>
                        <Badge className={cn('text-[10px]', getActionColor(log.action))}>
                          {log.action}
                        </Badge>
                      </TableCell>
                      <TableCell className="hidden text-xs text-muted-foreground md:table-cell">
                        <Badge variant="outline" className="text-[10px]">{log.module}</Badge>
                      </TableCell>
                      <TableCell className="hidden max-w-[250px] truncate text-xs text-muted-foreground lg:table-cell">
                        {log.details || '—'}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-xs text-muted-foreground lg:table-cell">
                        {log.user?.role ?? '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ScrollArea>
          )}
        </CardContent>
      </Card>

      {/* Pagination */}
      {data && data.totalPages > 1 && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, data.total)} of {data.total}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span className="text-sm font-medium">{page} / {data.totalPages}</span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= data.totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
