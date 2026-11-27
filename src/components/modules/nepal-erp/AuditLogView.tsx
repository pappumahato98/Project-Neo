'use client'

import { Fragment, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
import {
  ScrollText, Filter, ChevronLeft, ChevronRight, ChevronDown, RotateCcw,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { TruncatedCell } from '@/components/shared/truncated-cell'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/states'

// ── Types ────────────────────────────────────────────────────

/** A single immutable audit log entry */
interface AuditEntry {
  id: string
  userId: string
  userName: string
  action: string
  module: string
  docType: string | null
  docId: string | null
  ipAddress: string | null
  description: string | null
  oldValue: string | null
  newValue: string | null
  metadata: string | null
  createdAt: string
}

/** GET /api/nepal-compliance/audit-log response */
interface AuditLogResponse {
  entries: AuditEntry[]
  pagination: {
    limit: number
    offset: number
  }
}

// ── Constants ────────────────────────────────────────────────

const PAGE_SIZE = 50

/** Filterable entity/document types (IRD-relevant doc types) */
const ENTITY_TYPES: Array<{ value: string; label: string }> = [
  { value: 'invoice', label: 'Invoice' },
  { value: 'journal_entry', label: 'Journal Entry' },
  { value: 'reservation', label: 'Reservation' },
  { value: 'employee', label: 'Employee' },
  { value: 'leave_request', label: 'Leave Request' },
  { value: 'payroll', label: 'Payroll' },
  { value: 'purchase_order', label: 'Purchase Order' },
  { value: 'inventory_item', label: 'Inventory Item' },
  { value: 'night_audit', label: 'Night Audit' },
  { value: 'guest_folio', label: 'Guest Folio' },
  { value: 'cashier_shift', label: 'Cashier Shift' },
  { value: 'room', label: 'Room' },
  { value: 'rate_plan', label: 'Rate Plan' },
  { value: 'system_setting', label: 'System Setting' },
]

const ENTITY_TYPE_LABELS = new Map(ENTITY_TYPES.map((t) => [t.value, t.label]))

/** Badge colour classes (no blue/indigo per house style) */
const BADGE_STYLES = {
  emerald: 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:border-emerald-800',
  amber: 'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-800',
  rose: 'bg-rose-100 text-rose-700 border-rose-200 dark:bg-rose-900/30 dark:text-rose-400 dark:border-rose-800',
  teal: 'bg-teal-100 text-teal-700 border-teal-200 dark:bg-teal-900/30 dark:text-teal-400 dark:border-teal-800',
  orange: 'bg-orange-100 text-orange-700 border-orange-200 dark:bg-orange-900/30 dark:text-orange-400 dark:border-orange-800',
  slate: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
} as const

/** HTTP method → badge colour */
const METHOD_STYLES: Record<string, string> = {
  GET: BADGE_STYLES.teal,
  POST: BADGE_STYLES.amber,
  PUT: BADGE_STYLES.orange,
  PATCH: BADGE_STYLES.orange,
  DELETE: BADGE_STYLES.rose,
}

/** Number of table columns (used for the expandable detail row colSpan) */
const COLUMN_COUNT = 7

// ── Helpers ──────────────────────────────────────────────────

/** Format an entry timestamp as "29 Oct 2025, 14:32" */
function formatTimestamp(iso: string): string {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}

/** Pretty-print a stored value: JSON when parseable, raw string otherwise */
function prettyValue(value: string): string {
  try {
    const parsed: unknown = JSON.parse(value)
    if (typeof parsed === 'string') return parsed
    return JSON.stringify(parsed, null, 2)
  } catch {
    return value
  }
}

/** Whether an entry has expandable detail content */
function hasDetail(entry: AuditEntry): boolean {
  return !!(entry.description || entry.oldValue || entry.newValue || entry.metadata)
}

/** Classify a semantic action string into a badge colour kind */
function classifyAction(action: string): keyof typeof BADGE_STYLES | 'secondary' | 'outline' {
  const a = action.toLowerCase()
  if (a.includes('delete') || a.includes('cancel') || a.includes('void')) return 'rose'
  if (a.includes('create')) return 'emerald'
  if (a.includes('approve')) return 'emerald'
  if (a.includes('update')) return 'amber'
  if (a.includes('print') || a.includes('export')) return 'teal'
  if (a.includes('login') || a.includes('logout')) return 'secondary'
  return 'outline'
}

// ── Action badge ─────────────────────────────────────────────

function ActionBadge({ action }: { action: string }) {
  // Raw HTTP audit strings, e.g. "POST /api/invoices" — render as method badge + path
  const httpMatch = action.match(/^(GET|POST|PUT|PATCH|DELETE)\s+(.+)$/)
  if (httpMatch) {
    const [, method, path] = httpMatch
    return (
      <span className="flex min-w-0 items-center gap-1">
        <Badge variant="outline" className={cn('shrink-0 font-mono text-[10px]', METHOD_STYLES[method] ?? BADGE_STYLES.slate)}>
          {method}
        </Badge>
        <span title={path} className="truncate text-[11px] text-muted-foreground">{path}</span>
      </span>
    )
  }

  const kind = classifyAction(action)
  if (kind === 'secondary') {
    return <Badge variant="secondary" className="max-w-[160px] truncate text-[10px]">{action}</Badge>
  }
  if (kind === 'outline') {
    return <Badge variant="outline" className="max-w-[160px] truncate text-[10px]">{action}</Badge>
  }
  return (
    <Badge variant="outline" className={cn('max-w-[160px] truncate text-[10px]', BADGE_STYLES[kind])}>
      {action}
    </Badge>
  )
}

// ── Component ────────────────────────────────────────────────

export function AuditLogView() {
  // Draft filter state (edited by the user, applied on demand)
  const [draftEntityType, setDraftEntityType] = useState('')
  const [draftUserId, setDraftUserId] = useState('')
  const [draftFrom, setDraftFrom] = useState('')
  const [draftTo, setDraftTo] = useState('')

  // Applied filter state (drives the query)
  const [appliedFilters, setAppliedFilters] = useState({
    entityType: '',
    userId: '',
    from: '',
    to: '',
  })

  const [offset, setOffset] = useState(0)
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())

  const queryParams = useMemo(() => {
    const params = new URLSearchParams()
    if (appliedFilters.entityType) params.set('entityType', appliedFilters.entityType)
    if (appliedFilters.userId) params.set('userId', appliedFilters.userId)
    if (appliedFilters.from) params.set('from', appliedFilters.from)
    if (appliedFilters.to) params.set('to', appliedFilters.to)
    params.set('limit', String(PAGE_SIZE))
    params.set('offset', String(offset))
    return params.toString()
  }, [appliedFilters, offset])

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<AuditLogResponse>({
    queryKey: ['nepal-compliance', 'audit-log', queryParams],
    queryFn: () => apiFetch(`/api/nepal-compliance/audit-log?${queryParams}`),
  })

  const entries = useMemo(() => data?.entries ?? [], [data])
  const hasActiveFilters = !!(appliedFilters.entityType || appliedFilters.userId || appliedFilters.from || appliedFilters.to)
  const distinctUserCount = useMemo(
    () => new Set(entries.map((e) => e.userName)).size,
    [entries],
  )

  const isLastPage = entries.length < PAGE_SIZE
  const rangeStart = entries.length === 0 ? 0 : offset + 1
  const rangeEnd = offset + entries.length

  const applyFilters = () => {
    setAppliedFilters({
      entityType: draftEntityType,
      userId: draftUserId.trim(),
      from: draftFrom,
      to: draftTo,
    })
    setOffset(0)
    setExpandedIds(new Set())
  }

  const resetFilters = () => {
    setDraftEntityType('')
    setDraftUserId('')
    setDraftFrom('')
    setDraftTo('')
    setAppliedFilters({ entityType: '', userId: '', from: '', to: '' })
    setOffset(0)
    setExpandedIds(new Set())
  }

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div>
        <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">
          Compliance Audit Log
        </h1>
        <p className="text-xs text-muted-foreground">
          Immutable, IRD-compliant record of every compliance-sensitive action
        </p>
      </div>

      {/* Filter bar */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Filter className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Filters
          </CardTitle>
          <CardDescription>
            Narrow the audit trail by document type, user or date range
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="audit-entity-type" className="text-xs">Entity Type</Label>
              <Select
                value={draftEntityType || 'all'}
                onValueChange={(v) => setDraftEntityType(v === 'all' ? '' : v)}
              >
                <SelectTrigger id="audit-entity-type" className="w-full text-xs" aria-label="Entity type filter">
                  <SelectValue placeholder="All types" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All types</SelectItem>
                  {ENTITY_TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="audit-from" className="text-xs">From</Label>
              <Input
                id="audit-from"
                type="date"
                value={draftFrom}
                onChange={(e) => setDraftFrom(e.target.value)}
                aria-label="From date"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="audit-to" className="text-xs">To</Label>
              <Input
                id="audit-to"
                type="date"
                value={draftTo}
                onChange={(e) => setDraftTo(e.target.value)}
                aria-label="To date"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="audit-user" className="text-xs">User ID (optional)</Label>
              <Input
                id="audit-user"
                type="text"
                value={draftUserId}
                onChange={(e) => setDraftUserId(e.target.value)}
                placeholder="e.g. usr_abc123"
                aria-label="Filter by user ID"
              />
            </div>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <Button size="sm" className="h-7 gap-1 text-xs" onClick={applyFilters} disabled={isFetching}>
              <Filter className="h-3 w-3" aria-hidden="true" />
              Apply Filters
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 text-xs"
              onClick={resetFilters}
              disabled={isFetching || (!hasActiveFilters && offset === 0
                && !draftEntityType && !draftUserId && !draftFrom && !draftTo)}
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Reset
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Stats row */}
      {!isLoading && !isError && (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            Showing {entries.length} {entries.length === 1 ? 'entry' : 'entries'}
          </p>
          <p className="text-xs text-muted-foreground">
            {distinctUserCount} distinct {distinctUserCount === 1 ? 'user' : 'users'}
          </p>
        </div>
      )}

      {/* Entries table */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <ScrollText className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            Audit Entries
          </CardTitle>
          <CardDescription>
            Click a row to inspect the full change record
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <LoadingState variant="table" rows={8} columns={6} />
          ) : isError ? (
            <ErrorState
              message={(error as Error | null)?.message ?? 'Failed to load audit log.'}
              onRetry={() => void refetch()}
              title="Failed to load audit log"
            />
          ) : entries.length === 0 ? (
            <EmptyState
              icon={ScrollText}
              title="No audit entries match the filters"
              description="Compliance-sensitive actions are recorded automatically as they occur."
              action={hasActiveFilters ? (
                <Button variant="outline" size="sm" onClick={resetFilters}>
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Clear filters
                </Button>
              ) : undefined}
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-xs h-8">Time</TableHead>
                      <TableHead className="text-xs h-8">User</TableHead>
                      <TableHead className="text-xs h-8">Action</TableHead>
                      <TableHead className="text-xs h-8 hidden md:table-cell">Module</TableHead>
                      <TableHead className="text-xs h-8 hidden lg:table-cell">Document</TableHead>
                      <TableHead className="text-xs h-8 hidden xl:table-cell">IP Address</TableHead>
                      <TableHead className="text-xs h-8 hidden md:table-cell">Description</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {entries.map((entry) => {
                      const isExpanded = expandedIds.has(entry.id)
                      const expandable = hasDetail(entry)
                      return (
                        <Fragment key={entry.id}>
                          <TableRow
                            className={cn('text-xs', expandable && 'cursor-pointer')}
                            onClick={expandable ? () => toggleExpanded(entry.id) : undefined}
                            onKeyDown={expandable
                              ? (e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault()
                                    toggleExpanded(entry.id)
                                  }
                                }
                              : undefined}
                            tabIndex={expandable ? 0 : undefined}
                            aria-expanded={expandable ? isExpanded : undefined}
                          >
                            <TableCell className="whitespace-nowrap py-1.5 text-muted-foreground">
                              <span className="flex items-center gap-1.5">
                                {expandable && (
                                  <ChevronDown
                                    className={cn(
                                      'h-3 w-3 shrink-0 text-muted-foreground transition-transform',
                                      !isExpanded && '-rotate-90',
                                    )}
                                    aria-hidden="true"
                                  />
                                )}
                                {formatTimestamp(entry.createdAt)}
                              </span>
                            </TableCell>
                            <TableCell className="py-1.5">
                              <div className="min-w-0">
                                <p className="truncate font-medium">{entry.userName}</p>
                                <p className="truncate text-[10px] text-muted-foreground">{entry.userId}</p>
                              </div>
                            </TableCell>
                            <TableCell className="py-1.5">
                              <ActionBadge action={entry.action} />
                            </TableCell>
                            <TableCell className="hidden py-1.5 text-muted-foreground md:table-cell">
                              {entry.module}
                            </TableCell>
                            <TableCell className="hidden py-1.5 lg:table-cell">
                              {entry.docType ? (
                                <span className="flex items-center gap-1.5">
                                  <Badge variant="outline" className="text-[10px]">
                                    {ENTITY_TYPE_LABELS.get(entry.docType) ?? entry.docType}
                                  </Badge>
                                  {entry.docId && (
                                    <span
                                      className="font-mono text-[10px] text-muted-foreground"
                                      title={entry.docId}
                                    >
                                      {entry.docId.slice(0, 8)}
                                    </span>
                                  )}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </TableCell>
                            <TableCell className="hidden py-1.5 font-mono text-[11px] text-muted-foreground xl:table-cell">
                              {entry.ipAddress ?? '—'}
                            </TableCell>
                            <TableCell className="hidden py-1.5 md:table-cell">
                              <TruncatedCell text={entry.description} maxWidth="lg" maxLength={60} />
                            </TableCell>
                          </TableRow>
                          {isExpanded && expandable && (
                            <TableRow>
                              <TableCell colSpan={COLUMN_COUNT} className="bg-muted/30 p-4">
                                <div className="space-y-3">
                                  {entry.description && (
                                    <div>
                                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                        Description
                                      </p>
                                      <p className="mt-1 text-xs">{entry.description}</p>
                                    </div>
                                  )}
                                  {entry.oldValue && (
                                    <div>
                                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                        Old Value
                                      </p>
                                      <pre className="mt-1 whitespace-pre-wrap rounded-md border bg-background p-2 text-xs">
                                        {prettyValue(entry.oldValue)}
                                      </pre>
                                    </div>
                                  )}
                                  {entry.newValue && (
                                    <div>
                                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                        New Value
                                      </p>
                                      <pre className="mt-1 whitespace-pre-wrap rounded-md border bg-background p-2 text-xs">
                                        {prettyValue(entry.newValue)}
                                      </pre>
                                    </div>
                                  )}
                                  {entry.metadata && (
                                    <div>
                                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                        Metadata
                                      </p>
                                      <pre className="mt-1 whitespace-pre-wrap rounded-md border bg-background p-2 text-xs">
                                        {prettyValue(entry.metadata)}
                                      </pre>
                                    </div>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>
                          )}
                        </Fragment>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>

              {/* Pagination footer */}
              <div className="mt-3 flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  {entries.length === 0 ? 'No entries' : `Entry ${rangeStart}–${rangeEnd}`}
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 text-xs"
                    disabled={offset === 0 || isFetching}
                    onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Prev
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 text-xs"
                    disabled={isLastPage || isFetching}
                    onClick={() => setOffset(offset + PAGE_SIZE)}
                    aria-label="Next page"
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
