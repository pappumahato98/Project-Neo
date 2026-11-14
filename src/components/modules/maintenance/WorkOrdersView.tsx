'use client'

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { toast } from 'sonner'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Search, AlertTriangle, Wrench, Clock, ArrowRight, X, Plus, UserCog, Play, CheckCircle2, Lock, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useState } from 'react'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState, NoResultsState } from '@/components/shared/states'

interface WorkOrder {
  id: string
  roomId?: string
  title: string
  description: string
  priority: string
  status: string
  category: string
  assignedTo?: string
  assignedToName?: string | null
  reportedBy?: string
  completedAt?: string
  createdAt: string
  room?: { number: string; floor: number; wing?: string; type?: { name: string } }
}

interface WorkOrdersResponse {
  workOrders: WorkOrder[]
  total: number
  summary?: {
    open: number
    assigned: number
    inProgress: number
    completed: number
    emergency: number
  }
}

const statusConfig: Record<string, { label: string; className: string }> = {
  open: { label: 'Open', className: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-950 dark:text-yellow-300' },
  assigned: { label: 'Assigned', className: 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300' },
  in_progress: { label: 'In Progress', className: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' },
  completed: { label: 'Completed', className: 'bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300' },
  closed: { label: 'Closed', className: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400' },
}

const priorityConfig: Record<string, { color: string; label: string; icon: React.ReactNode }> = {
  emergency: { color: 'border-red-400 bg-red-500 text-white', label: 'Emergency', icon: <AlertTriangle className="h-3 w-3" /> },
  high: { color: 'border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-300', label: 'High', icon: <ArrowRight className="h-3 w-3" /> },
  normal: { color: 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-300', label: 'Normal', icon: <Clock className="h-3 w-3" /> },
  low: { color: 'border-gray-300 bg-gray-50 text-gray-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-400', label: 'Low', icon: <Clock className="h-3 w-3" /> },
}

const CATEGORIES = ['electrical', 'plumbing', 'hvac', 'furniture', 'painting', 'general'] as const
const PRIORITIES = ['emergency', 'high', 'normal', 'low'] as const

/** Next actionable status per the server-side transition matrix */
const NEXT_ACTION: Record<string, { status: string; label: string; icon: React.ReactNode; className: string } | null> = {
  open: { status: 'assigned', label: 'Assign', icon: <UserCog className="h-3.5 w-3.5" />, className: 'text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950' },
  assigned: { status: 'in_progress', label: 'Start', icon: <Play className="h-3.5 w-3.5" />, className: 'text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950' },
  in_progress: { status: 'completed', label: 'Complete', icon: <CheckCircle2 className="h-3.5 w-3.5" />, className: 'text-green-600 hover:bg-green-50 dark:hover:bg-green-950' },
  completed: { status: 'closed', label: 'Close', icon: <Lock className="h-3.5 w-3.5" />, className: 'text-gray-600 hover:bg-gray-50 dark:hover:bg-gray-900' },
  closed: null,
}

function fetchWorkOrders(status?: string, priority?: string, category?: string) {
  const params = new URLSearchParams()
  if (status) params.set('status', status)
  if (priority) params.set('priority', priority)
  if (category) params.set('category', category)
  return apiFetch<WorkOrdersResponse>(`/api/work-orders?${params.toString()}`)
}

export function WorkOrdersView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const [filterStatus, setFilterStatus] = useState('')
  const [filterPriority, setFilterPriority] = useState('')
  const [filterCategory, setFilterCategory] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [createOpen, setCreateOpen] = useState(false)

  // Create form state
  const [formTitle, setFormTitle] = useState('')
  const [formDescription, setFormDescription] = useState('')
  const [formCategory, setFormCategory] = useState<string>('general')
  const [formPriority, setFormPriority] = useState<string>('normal')
  const [formRoomId, setFormRoomId] = useState<string>('none')
  const [formAssignee, setFormAssignee] = useState<string>('none')

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['work-orders', pid, filterStatus, filterPriority, filterCategory],
    queryFn: () => fetchWorkOrders(
      filterStatus || undefined,
      filterPriority || undefined,
      filterCategory || undefined
    ),
  })

  // Rooms + employees for the create dialog / assignment
  const { data: roomsData } = useQuery({
    queryKey: ['rooms-for-wo', pid],
    queryFn: () => apiFetch<{ rooms?: Array<{ id: string; number: string; floor: number }> }>('/api/rooms?limit=300'),
    enabled: createOpen,
  })
  const { data: employeesData } = useQuery({
    queryKey: ['employees-for-wo', pid],
    queryFn: () => apiFetch<{ employees?: Array<{ id: string; firstName: string; lastName: string; department: string; position: string }> }>('/api/employees'),
    enabled: createOpen,
  })

  const rooms = roomsData?.rooms ?? []
  // Prefer Engineering/Maintenance staff for assignment, but allow anyone
  const employees = [...(employeesData?.employees ?? [])].sort((a, b) => {
    const eng = (e: typeof a) => /engineer|maintenance/i.test(e.department) ? 0 : 1
    return eng(a) - eng(b) || `${a.firstName}${a.lastName}`.localeCompare(`${b.firstName}${b.lastName}`)
  })

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['work-orders', pid] })

  const createMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiFetch('/api/work-orders', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    onSuccess: () => {
      toast.success('Work order created')
      setCreateOpen(false)
      setFormTitle(''); setFormDescription(''); setFormCategory('general')
      setFormPriority('normal'); setFormRoomId('none'); setFormAssignee('none')
      invalidate()
    },
    onError: (err) => toast.error('Failed to create work order', {
      description: err instanceof Error ? err.message : undefined,
    }),
  })

  const patchMutation = useMutation({
    mutationFn: ({ id, ...body }: { id: string } & Record<string, unknown>) => apiFetch(`/api/work-orders/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
    onSuccess: (_d, vars) => {
      toast.success('Work order updated')
      invalidate()
      void vars
    },
    onError: (err) => toast.error('Failed to update work order', {
      description: err instanceof Error ? err.message : undefined,
    }),
  })

  const handleCreate = () => {
    if (!formTitle.trim()) {
      toast.error('Title is required')
      return
    }
    createMutation.mutate({
      title: formTitle.trim(),
      description: formDescription.trim(),
      category: formCategory,
      priority: formPriority,
      ...(formRoomId !== 'none' ? { roomId: formRoomId } : {}),
      // Assigning at creation advances the ticket to 'assigned'
      ...(formAssignee !== 'none' ? { assignedTo: formAssignee, status: 'assigned' } : {}),
    })
  }

  const filteredOrders = (data as any)?.workOrders?.filter((wo: WorkOrder) => {
    if (!searchQuery) return true
    const q = searchQuery.toLowerCase()
    return (
      wo.title.toLowerCase().includes(q) ||
      wo.description.toLowerCase().includes(q) ||
      (wo.assignedToName?.toLowerCase().includes(q) ?? false)
      || (wo.assignedTo?.toLowerCase().includes(q) ?? false)
    )
  })

  return (
    <div className="flex flex-1 flex-col gap-6 p-3 sm:p-4 md:p-6 overflow-y-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Work Orders</h1>
          <p className="text-sm text-muted-foreground">Maintenance requests and work orders</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-sm">
            {(data as any)?.total ?? 0} orders
          </Badge>
          <Button size="sm" className="gap-2" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            New Work Order
          </Button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {[
          { label: 'Open', value: (data as any)?.summary?.open ?? 0, color: 'text-yellow-600', bg: 'bg-yellow-100 dark:bg-yellow-950' },
          { label: 'Assigned', value: (data as any)?.summary?.assigned ?? 0, color: 'text-blue-600', bg: 'bg-blue-100 dark:bg-blue-950' },
          { label: 'In Progress', value: (data as any)?.summary?.inProgress ?? 0, color: 'text-amber-600', bg: 'bg-amber-100 dark:bg-amber-950' },
          { label: 'Completed', value: (data as any)?.summary?.completed ?? 0, color: 'text-green-600', bg: 'bg-green-100 dark:bg-green-950' },
          { label: 'Emergency', value: (data as any)?.summary?.emergency ?? 0, color: 'text-red-600', bg: 'bg-red-100 dark:bg-red-950' },
        ].map((stat) => (
          <Card key={stat.label} className="p-4">
            <div className="flex items-center gap-3">
              <div className={`flex h-10 w-10 items-center justify-center rounded-lg ${stat.bg}`}>
                <Wrench className={`h-5 w-5 ${stat.color}`} />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{stat.label}</p>
                <p className={`text-2xl font-bold ${stat.color}`}>{stat.value}</p>
              </div>
            </div>
          </Card>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search work orders..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className={cn('pl-9', searchQuery && 'pr-7')}
          />
          {searchQuery && (
            <button
              type="button"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 size-5 inline-flex items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors"
              onClick={() => setSearchQuery('')}
            >
              <X className="size-3" strokeWidth={2.5} />
            </button>
          )}
        </div>
        <div className="relative">
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className={cn('h-9 rounded-md border bg-background px-3 text-sm appearance-none', filterStatus && 'pr-8')}
          >
            <option value="">All Status</option>
            <option value="open">Open</option>
            <option value="assigned">Assigned</option>
            <option value="in_progress">In Progress</option>
            <option value="completed">Completed</option>
            <option value="closed">Closed</option>
          </select>
          {filterStatus && (
            <button
              type="button"
              className="absolute right-1 top-1/2 -translate-y-1/2 size-5 inline-flex items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors z-10"
              onClick={() => setFilterStatus('')}
            >
              <X className="size-3" strokeWidth={2.5} />
            </button>
          )}
        </div>
        <div className="relative">
          <select
            value={filterPriority}
            onChange={(e) => setFilterPriority(e.target.value)}
            className={cn('h-9 rounded-md border bg-background px-3 text-sm appearance-none', filterPriority && 'pr-8')}
          >
            <option value="">All Priority</option>
            <option value="emergency">Emergency</option>
            <option value="high">High</option>
            <option value="normal">Normal</option>
            <option value="low">Low</option>
          </select>
          {filterPriority && (
            <button
              type="button"
              className="absolute right-1 top-1/2 -translate-y-1/2 size-5 inline-flex items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors z-10"
              onClick={() => setFilterPriority('')}
            >
              <X className="size-3" strokeWidth={2.5} />
            </button>
          )}
        </div>
        <div className="relative">
          <select
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value)}
            className={cn('h-9 rounded-md border bg-background px-3 text-sm appearance-none', filterCategory && 'pr-8')}
          >
            <option value="">All Categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>
            ))}
          </select>
          {filterCategory && (
            <button
              type="button"
              className="absolute right-1 top-1/2 -translate-y-1/2 size-5 inline-flex items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors z-10"
              onClick={() => setFilterCategory('')}
            >
              <X className="size-3" strokeWidth={2.5} />
            </button>
          )}
        </div>
      </div>

      {/* Work Orders Table */}
      {isLoading ? (
        <LoadingState variant="table" />
      ) : isError ? (
        <ErrorState
          title="Failed to load work orders"
          description={error instanceof Error ? error.message : 'Unknown error'}
          onRetry={() => refetch()}
        />
      ) : !filteredOrders || filteredOrders.length === 0 ? (
        (data as any)?.total > 0 ? (
          <NoResultsState
            title="No matching work orders"
            description="Try adjusting the filters or search query"
            onClear={() => { setSearchQuery(''); setFilterStatus(''); setFilterPriority(''); setFilterCategory('') }}
          />
        ) : (
          <EmptyState
            icon={<Wrench className="h-8 w-8" />}
            title="No work orders yet"
            description="Create the first maintenance work order"
            action={
              <Button size="sm" className="gap-2" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" /> New Work Order
              </Button>
            }
          />
        )
      ) : (
        <Card>
          <CardContent className="p-0">
            <ScrollArea className="max-h-[600px]">
              <Table>
                <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                  <TableRow>
                    <TableHead className="pl-4">Title</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Room</TableHead>
                    <TableHead>Priority</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden lg:table-cell">Assigned To</TableHead>
                    <TableHead className="hidden md:table-cell">Created</TableHead>
                    <TableHead className="pr-4 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredOrders.map((wo: WorkOrder) => {
                    const next = NEXT_ACTION[wo.status]
                    return (
                      <TableRow key={wo.id} className={wo.priority === 'emergency' && !['completed', 'closed'].includes(wo.status) ? 'bg-red-50/50 dark:bg-red-950/20' : undefined}>
                        <TableCell className="pl-4">
                          <p className="font-medium text-sm">{wo.title}</p>
                          {wo.description && (
                            <p className="text-xs text-muted-foreground line-clamp-1 max-w-[240px]">{wo.description}</p>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px] capitalize">{wo.category}</Badge>
                        </TableCell>
                        <TableCell>
                          {wo.room ? (
                            <span className="text-sm">{wo.room.number}<span className="text-xs text-muted-foreground"> · F{wo.room.floor}</span></span>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize', priorityConfig[wo.priority]?.color ?? priorityConfig.normal.color)}>
                            {priorityConfig[wo.priority]?.icon}
                            {priorityConfig[wo.priority]?.label ?? wo.priority}
                          </span>
                        </TableCell>
                        <TableCell>
                          <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium capitalize', statusConfig[wo.status]?.className ?? 'bg-gray-100 text-gray-600')}>
                            {statusConfig[wo.status]?.label ?? wo.status.replace('_', ' ')}
                          </span>
                        </TableCell>
                        <TableCell className="hidden lg:table-cell text-sm">
                          {wo.assignedToName ?? wo.assignedTo ?? '—'}
                        </TableCell>
                        <TableCell className="hidden md:table-cell text-sm text-muted-foreground">
                          {new Date(wo.createdAt).getTime() ? new Date(wo.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '—'}
                        </TableCell>
                        <TableCell className="pr-4 text-right">
                          <div className="flex items-center justify-end gap-1">
                            {next && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className={cn('h-7 gap-1 text-xs', next.className)}
                                disabled={patchMutation.isPending}
                                onClick={() => patchMutation.mutate({ id: wo.id, status: next.status })}
                              >
                                {patchMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : next.icon}
                                <span className="hidden sm:inline">{next.label}</span>
                              </Button>
                            )}
                            {['open', 'assigned'].includes(wo.status) && (
                              <Select
                                value={wo.assignedTo ?? 'unassigned'}
                                onValueChange={(v) => v !== 'unassigned' && patchMutation.mutate({
                                  id: wo.id,
                                  assignedTo: v,
                                  ...(wo.status === 'open' ? { status: 'assigned' } : {}),
                                })}
                              >
                                <SelectTrigger className="h-7 w-7 border-0 p-0 gap-0 shadow-none focus:ring-0 [&>svg]:hidden hover:bg-accent rounded-md" aria-label={`Assign technician to ${wo.title}`}>
                                  <UserCog className="h-3.5 w-3.5 text-muted-foreground" />
                                </SelectTrigger>
                                <SelectContent>
                                  {employees.map((emp) => (
                                    <SelectItem key={emp.id} value={emp.id}>
                                      {emp.firstName} {emp.lastName} — {emp.department}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </ScrollArea>
          </CardContent>
        </Card>
      )}

      {/* Create Work Order Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New Work Order</DialogTitle>
            <DialogDescription>Report a maintenance issue or schedule repair work</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Title *</Label>
              <Input
                placeholder="e.g. AC not cooling in room 205"
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>Description</Label>
              <Textarea
                placeholder="Details of the issue, affected equipment, guest impact…"
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                rows={3}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Category</Label>
                <Select value={formCategory} onValueChange={setFormCategory}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map((c) => (
                      <SelectItem key={c} value={c} className="capitalize">{c.charAt(0).toUpperCase() + c.slice(1)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Priority</Label>
                <Select value={formPriority} onValueChange={setFormPriority}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PRIORITIES.map((p) => (
                      <SelectItem key={p} value={p} className="capitalize">{priorityConfig[p].label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Room (optional)</Label>
                <Select value={formRoomId} onValueChange={setFormRoomId}>
                  <SelectTrigger><SelectValue placeholder="No specific room" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No specific room</SelectItem>
                    {rooms.map((room) => (
                      <SelectItem key={room.id} value={room.id}>Room {room.number} · Floor {room.floor}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Assign to (optional)</Label>
                <Select value={formAssignee} onValueChange={setFormAssignee}>
                  <SelectTrigger><SelectValue placeholder="Leave unassigned" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Leave unassigned</SelectItem>
                    {employees.map((emp) => (
                      <SelectItem key={emp.id} value={emp.id}>
                        {emp.firstName} {emp.lastName} — {emp.department}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button onClick={handleCreate} disabled={createMutation.isPending || !formTitle.trim()}>
              {createMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Plus className="h-4 w-4 mr-1" />}
              Create Work Order
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
