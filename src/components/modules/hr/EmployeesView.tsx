'use client'

import { useState, useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Separator } from '@/components/ui/separator'
import {
  Search, Users, Plus, Pencil, Trash2, Building2, DollarSign,
  UserCheck, UserX, X, Mail, Phone, Calendar, Briefcase, Eye, UserCog,
} from 'lucide-react'
import { formatCurrency, formatDateShort } from '@/lib/format'
import { cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'

// ── Types ────────────────────────────────────────────────────
interface Employee {
  id: string
  firstName: string
  lastName: string
  email?: string
  phone?: string
  department: string
  position: string
  role: string
  gender?: string
  hireDate?: string
  salary?: number
  status: string
  address?: string
  city?: string
  nationality?: string
}

interface EmployeeFormData {
  firstName: string
  lastName: string
  email: string
  phone: string
  department: string
  position: string
  role: string
  gender: string
  salary: string
  hireDate: string
  status: string
}

const DEPARTMENTS = [
  'Front Desk', 'Housekeeping', 'Food & Beverage', 'Kitchen', 'Engineering',
  'Security', 'Spa & Wellness', 'Events & Banquet', 'HR', 'Finance',
  'Sales & Marketing', 'IT', 'Front Office',
]

const ROLES = ['staff', 'supervisor', 'manager', 'admin']

const STATUSES = ['active', 'inactive', 'on_leave', 'terminated']

const emptyForm: EmployeeFormData = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  department: '',
  position: '',
  role: 'staff',
  gender: '',
  salary: '',
  hireDate: '',
  status: 'active',
}

// ── Component ────────────────────────────────────────────────
export function EmployeesView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  const [deptFilter, setDeptFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [roleFilter, setRoleFilter] = useState('all')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [form, setForm] = useState<EmployeeFormData>(emptyForm)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)

  // ── Queries ───────────────────────────────────────────────
  const { data, isLoading } = useQuery({
    queryKey: ['employees', pid],
    queryFn: () => apiFetch<{ employees: Employee[]; total: number }>('/api/employees'),
  })

  const employees = data?.employees ?? []

  // ── Filtered employees ────────────────────────────────────
  const filteredEmployees = useMemo(() => {
    let result = employees
    if (search) {
      const q = search.toLowerCase()
      result = result.filter((e) =>
        `${e.firstName} ${e.lastName}`.toLowerCase().includes(q) ||
        (e.email || '').toLowerCase().includes(q) ||
        (e.phone || '').toLowerCase().includes(q)
      )
    }
    if (deptFilter !== 'all') {
      result = result.filter((e) => e.department === deptFilter)
    }
    if (statusFilter !== 'all') {
      result = result.filter((e) => e.status === statusFilter)
    }
    if (roleFilter !== 'all') {
      result = result.filter((e) => e.role === roleFilter)
    }
    return result
  }, [employees, search, deptFilter, statusFilter, roleFilter])

  // ── Unique filter values from data ────────────────────────
  const uniqueDepts = useMemo(() => [...new Set(employees.map((e) => e.department))].sort(), [employees])
  const uniqueRoles = useMemo(() => [...new Set(employees.map((e) => e.role))].sort(), [employees])

  // ── Detail employee ───────────────────────────────────────
  const detailEmployee = useMemo(() => {
    if (!detailId) return null
    return employees.find((e) => e.id === detailId) || null
  }, [employees, detailId])

  // ── Mutations ─────────────────────────────────────────────
  const createMutation = useMutation({
    mutationFn: (body: EmployeeFormData) => apiFetch('/api/employees', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, salary: Number(body.salary) || 0 }),
    }),
    onSuccess: () => {
      toast.success('Employee created')
      queryClient.invalidateQueries({ queryKey: ['employees', pid] })
      closeDialog()
    },
    onError: () => toast.error('Failed to create employee'),
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, ...body }: EmployeeFormData & { id: string }) => apiFetch(`/api/employees/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, salary: Number(body.salary) || 0 }),
    }),
    onSuccess: () => {
      toast.success('Employee updated')
      queryClient.invalidateQueries({ queryKey: ['employees', pid] })
      closeDialog()
    },
    onError: () => toast.error('Failed to update employee'),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/employees/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Employee deleted')
      queryClient.invalidateQueries({ queryKey: ['employees', pid] })
      setDeleteId(null)
    },
    onError: () => toast.error('Failed to delete employee'),
  })

  // ── Form helpers ──────────────────────────────────────────
  function closeDialog() {
    setDialogOpen(false)
    setEditId(null)
    setForm(emptyForm)
  }

  function openCreate() {
    setForm(emptyForm)
    setEditId(null)
    setDialogOpen(true)
  }

  function openEdit(emp: Employee) {
    setForm({
      firstName: emp.firstName,
      lastName: emp.lastName,
      email: emp.email || '',
      phone: emp.phone || '',
      department: emp.department,
      position: emp.position,
      role: emp.role,
      gender: emp.gender || '',
      salary: String(emp.salary || ''),
      hireDate: emp.hireDate ? emp.hireDate.split('T')[0] : '',
      status: emp.status,
    })
    setEditId(emp.id)
    setDialogOpen(true)
  }

  function handleSubmit() {
    if (!form.firstName || !form.lastName || !form.department || !form.position) {
      toast.error('Please fill in all required fields')
      return
    }
    if (editId) {
      updateMutation.mutate({ ...form, id: editId })
    } else {
      createMutation.mutate(form)
    }
  }

  // ── Status badge helper ───────────────────────────────────
  function getEmpStatusBadge(status: string) {
    const variant = status === 'active'
      ? 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300'
      : status === 'inactive'
        ? 'bg-gray-100 text-gray-600 border-gray-200 dark:bg-gray-800 dark:text-gray-300'
        : status === 'on_leave'
          ? 'bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-950 dark:text-blue-300'
          : 'bg-red-100 text-red-700 border-red-200 dark:bg-red-950 dark:text-red-300'
    return <Badge variant="outline" className={cn('text-[10px] font-medium', variant)}>{status.replace('_', ' ')}</Badge>
  }

  const isSubmitting = createMutation.isPending || updateMutation.isPending

  return (
    <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4 md:p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Staff Directory</h1>
          <p className="text-xs text-muted-foreground">{employees.length} employees · {filteredEmployees.length} shown</p>
        </div>
        <Button size="sm" className="h-7 text-[11px] gap-1.5" onClick={openCreate}>
          <Plus className="h-3.5 w-3.5" />
          Add Employee
        </Button>
      </div>

      {/* Filters + Search */}
      <Card className="p-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Search */}
          <div className="relative flex-1 min-w-[180px] max-w-sm">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search name, email, phone..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={cn('pl-9 h-7 text-[11px]', search && 'pr-7')}
            />
            {search && (
              <button
                type="button"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 size-4 inline-flex items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50 text-red-600"
                onClick={() => setSearch('')}
              >
                <X className="size-2.5" strokeWidth={2.5} />
              </button>
            )}
          </div>
          {/* Department filter */}
          <Select value={deptFilter} onValueChange={setDeptFilter}>
            <SelectTrigger className="w-[140px] h-7 text-[11px]">
              <SelectValue placeholder="Department" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Departments</SelectItem>
              {uniqueDepts.map((d) => (
                <SelectItem key={d} value={d}>{d}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {/* Status filter */}
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[120px] h-7 text-[11px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              {STATUSES.map((s) => (
                <SelectItem key={s} value={s}>{s.replace('_', ' ')}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {/* Role filter */}
          <Select value={roleFilter} onValueChange={setRoleFilter}>
            <SelectTrigger className="w-[120px] h-7 text-[11px]">
              <SelectValue placeholder="Role" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Roles</SelectItem>
              {uniqueRoles.map((r) => (
                <SelectItem key={r} value={r}>{r}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {/* Clear filters */}
          {(search || deptFilter !== 'all' || statusFilter !== 'all' || roleFilter !== 'all') && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-[11px] text-muted-foreground"
              onClick={() => { setSearch(''); setDeptFilter('all'); setStatusFilter('all'); setRoleFilter('all') }}
            >
              Clear
            </Button>
          )}
        </div>
      </Card>

      {/* Summary stats */}
      <div className="grid gap-2 sm:grid-cols-4">
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-950">
              <Users className="h-4 w-4 text-blue-600" />
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground">Total</p>
              <p className="text-sm font-bold">{employees.length}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-green-100 dark:bg-green-950">
              <UserCheck className="h-4 w-4 text-green-600" />
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground">Active</p>
              <p className="text-sm font-bold">{employees.filter((e) => e.status === 'active').length}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950">
              <Building2 className="h-4 w-4 text-amber-600" />
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground">Departments</p>
              <p className="text-sm font-bold">{uniqueDepts.length}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-purple-100 dark:bg-purple-950">
              <DollarSign className="h-4 w-4 text-purple-600" />
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground">Avg Salary</p>
              <p className="text-sm font-bold">
                {employees.length > 0
                  ? formatCurrency(Math.round(employees.reduce((s, e) => s + (e.salary || 0), 0) / employees.length))
                  : '—'}
              </p>
            </div>
          </div>
        </Card>
      </div>

      {/* Table */}
      <Card>
        <CardContent className="p-0">
          <ScrollArea className="max-h-[500px]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead className="hidden md:table-cell">Position</TableHead>
                  <TableHead className="hidden lg:table-cell">Role</TableHead>
                  <TableHead className="hidden md:table-cell">Hire Date</TableHead>
                  <TableHead className="hidden lg:table-cell text-right">Salary</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  Array.from({ length: 8 }).map((_, i) => (
                    <TableRow key={i}>
                      {Array.from({ length: 8 }).map((_, j) => (
                        <TableCell key={j}><Skeleton className="h-4 w-[80px]" /></TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : filteredEmployees.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="h-24 text-center text-muted-foreground text-xs">
                      {search || deptFilter !== 'all' || statusFilter !== 'all' || roleFilter !== 'all'
                        ? 'No employees match your filters.'
                        : 'No employees found. Add your first employee!'}
                    </TableCell>
                  </TableRow>
                ) : filteredEmployees.map((emp) => (
                  <TableRow key={emp.id} className="cursor-pointer hover:bg-muted/30" onClick={() => setDetailId(emp.id)}>
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2">
                        <div className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-100 dark:bg-blue-950 shrink-0">
                          <span className="text-[10px] font-bold text-blue-600">
                            {(emp.firstName || '').charAt(0)}{(emp.lastName || '').charAt(0)}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-medium truncate">{emp.firstName} {emp.lastName}</p>
                          <p className="text-[10px] text-muted-foreground truncate hidden sm:block">{emp.email || '—'}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">{emp.department}</TableCell>
                    <TableCell className="hidden md:table-cell text-xs">{emp.position}</TableCell>
                    <TableCell className="hidden lg:table-cell text-xs capitalize">{emp.role}</TableCell>
                    <TableCell className="hidden md:table-cell text-xs text-muted-foreground">
                      {emp.hireDate ? formatDateShort(emp.hireDate) : '—'}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell text-xs text-right">
                      {emp.salary ? formatCurrency(emp.salary) : '—'}
                    </TableCell>
                    <TableCell>{getEmpStatusBadge(emp.status)}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-7 text-blue-600 hover:text-blue-700 hover:bg-blue-50"
                          onClick={() => setDetailId(emp.id)}
                        >
                          <Eye className="size-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-7 text-amber-600 hover:text-amber-700 hover:bg-amber-50"
                          onClick={() => openEdit(emp)}
                        >
                          <Pencil className="size-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-7 text-red-600 hover:text-red-700 hover:bg-red-50"
                          onClick={() => setDeleteId(emp.id)}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* ── Employee Detail Drawer ────────────────────────────── */}
      <Dialog open={!!detailId} onOpenChange={(open) => { if (!open) setDetailId(null) }}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-sm flex items-center gap-2">
              <UserCog className="h-4 w-4" />
              Employee Details
            </DialogTitle>
            <DialogDescription>View employee information</DialogDescription>
          </DialogHeader>
          {detailEmployee && (
            <div className="space-y-4">
              {/* Avatar & Name */}
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-100 dark:bg-blue-950 shrink-0">
                  <span className="text-lg font-bold text-blue-600">
                    {(detailEmployee.firstName || '').charAt(0)}{(detailEmployee.lastName || '').charAt(0)}
                  </span>
                </div>
                <div>
                  <p className="text-sm font-semibold">{detailEmployee.firstName} {detailEmployee.lastName}</p>
                  <p className="text-xs text-muted-foreground">{detailEmployee.position} · {detailEmployee.department}</p>
                </div>
                <div className="ml-auto">{getEmpStatusBadge(detailEmployee.status)}</div>
              </div>

              <Separator />

              {/* Contact Info */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Contact</p>
                <div className="grid gap-2">
                  {detailEmployee.email && (
                    <div className="flex items-center gap-2 text-xs">
                      <Mail className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>{detailEmployee.email}</span>
                    </div>
                  )}
                  {detailEmployee.phone && (
                    <div className="flex items-center gap-2 text-xs">
                      <Phone className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>{detailEmployee.phone}</span>
                    </div>
                  )}
                  {(detailEmployee as Employee).address && (
                    <div className="flex items-start gap-2 text-xs">
                      <Building2 className="h-3.5 w-3.5 text-muted-foreground mt-0.5" />
                      <span>{(detailEmployee as Employee).address}{(detailEmployee as Employee).city ? `, ${(detailEmployee as Employee).city}` : ''}</span>
                    </div>
                  )}
                </div>
              </div>

              <Separator />

              {/* Employment Info */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Employment</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <p className="text-[10px] text-muted-foreground">Department</p>
                    <p className="text-xs font-medium">{detailEmployee.department}</p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-[10px] text-muted-foreground">Position</p>
                    <p className="text-xs font-medium">{detailEmployee.position}</p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-[10px] text-muted-foreground">Role</p>
                    <p className="text-xs font-medium capitalize">{detailEmployee.role}</p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-[10px] text-muted-foreground">Gender</p>
                    <p className="text-xs font-medium capitalize">{detailEmployee.gender || '—'}</p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-[10px] text-muted-foreground">Hire Date</p>
                    <p className="text-xs font-medium">
                      {detailEmployee.hireDate ? formatDateShort(detailEmployee.hireDate) : '—'}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-[10px] text-muted-foreground">Tenure</p>
                    <p className="text-xs font-medium">
                      {detailEmployee.hireDate
                        ? (() => {
                            const months = Math.floor((Date.now() - new Date(detailEmployee.hireDate).getTime()) / (1000 * 60 * 60 * 24 * 30.44))
                            return months >= 12 ? `${(months / 12).toFixed(1)} years` : `${months} months`
                          })()
                        : '—'}
                    </p>
                  </div>
                </div>
              </div>

              <Separator />

              {/* Compensation */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Compensation</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <p className="text-[10px] text-muted-foreground">Monthly Salary</p>
                    <p className="text-sm font-bold">{detailEmployee.salary ? formatCurrency(detailEmployee.salary) : '—'}</p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-[10px] text-muted-foreground">Annual Salary</p>
                    <p className="text-sm font-bold">{detailEmployee.salary ? formatCurrency(detailEmployee.salary * 12) : '—'}</p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ── Create/Edit Dialog ────────────────────────────────── */}
      <Dialog open={dialogOpen} onOpenChange={(open) => { if (!open) closeDialog() }}>
        <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-sm">{editId ? 'Edit Employee' : 'Add Employee'}</DialogTitle>
            <DialogDescription>{editId ? 'Update employee information' : 'Create a new employee record'}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">First Name *</Label>
                <Input value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} className="h-8 text-xs" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Last Name *</Label>
                <Input value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} className="h-8 text-xs" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Email</Label>
                <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="h-8 text-xs" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Phone</Label>
                <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="h-8 text-xs" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Department *</Label>
                <Select value={form.department} onValueChange={(v) => setForm({ ...form, department: v })}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select..." /></SelectTrigger>
                  <SelectContent>
                    {DEPARTMENTS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Position *</Label>
                <Input value={form.position} onChange={(e) => setForm({ ...form, position: e.target.value })} className="h-8 text-xs" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Role</Label>
                <Select value={form.role} onValueChange={(v) => setForm({ ...form, role: v })}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ROLES.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Gender</Label>
                <Select value={form.gender} onValueChange={(v) => setForm({ ...form, gender: v })}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="male">Male</SelectItem>
                    <SelectItem value="female">Female</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Status</Label>
                <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {STATUSES.map((s) => <SelectItem key={s} value={s}>{s.replace('_', ' ')}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Salary (NPR)</Label>
                <Input type="number" value={form.salary} onChange={(e) => setForm({ ...form, salary: e.target.value })} className="h-8 text-xs" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Hire Date</Label>
                <Input type="date" value={form.hireDate} onChange={(e) => setForm({ ...form, hireDate: e.target.value })} className="h-8 text-xs" />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={closeDialog}>Cancel</Button>
            <Button size="sm" className="h-7 text-xs" onClick={handleSubmit} disabled={isSubmitting}>
              {isSubmitting ? 'Saving...' : editId ? 'Update' : 'Create'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Delete Confirmation ───────────────────────────────── */}
      <AlertDialog open={!!deleteId} onOpenChange={(open) => { if (!open) setDeleteId(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Employee?</AlertDialogTitle>
            <AlertDialogDescription>
              This action cannot be undone. The employee record will be permanently removed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteId && deleteMutation.mutate(deleteId)}
              className="bg-red-600 hover:bg-red-700"
            >
              {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
