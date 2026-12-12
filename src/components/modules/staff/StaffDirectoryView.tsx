'use client'

import { Fragment, useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet'
import { Separator } from '@/components/ui/separator'
import {
  Users, Search, Grid3X3, List, Mail, Phone, MapPin,
  Filter, Download, Printer, MessageSquare, UserPlus,
  ChevronRight, Briefcase, Clock,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState, NoResultsState } from '@/components/shared/states'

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
  status: string
  avatarUrl?: string
  hireDate?: string
}

interface EmployeesResponse {
  employees: Employee[]
}

const statusColors: Record<string, string> = {
  active: 'bg-emerald-100 text-emerald-800',
  on_leave: 'bg-amber-100 text-amber-800',
  resigned: 'bg-slate-100 text-slate-800',
  terminated: 'bg-rose-100 text-rose-800',
}

const statusLabels: Record<string, string> = {
  active: 'Active',
  on_leave: 'On Leave',
  resigned: 'Resigned',
  terminated: 'Terminated',
}

const departments = ['All', 'Front Desk', 'Housekeeping', 'F&B', 'Maintenance', 'Spa', 'Security', 'Admin']
const statuses = ['All', 'active', 'on_leave', 'resigned', 'terminated']

// Mock data
const mockEmployees: Employee[] = [
  { id: '1', firstName: 'Rajesh', lastName: 'Sharma', email: 'rajesh@hotel.com', phone: '+977-9801234567', department: 'Front Desk', position: 'Front Desk Manager', role: 'manager', status: 'active', hireDate: '2023-01-15' },
  { id: '2', firstName: 'Priya', lastName: 'Thapa', email: 'priya@hotel.com', phone: '+977-9801234568', department: 'Housekeeping', position: 'Housekeeping Supervisor', role: 'supervisor', status: 'active', hireDate: '2023-03-20' },
  { id: '3', firstName: 'Anil', lastName: 'Karki', email: 'anil@hotel.com', phone: '+977-9801234569', department: 'F&B', position: 'Restaurant Captain', role: 'supervisor', status: 'active', hireDate: '2022-06-10' },
  { id: '4', firstName: 'Sita', lastName: 'Magar', email: 'sita@hotel.com', phone: '+977-9801234570', department: 'Security', position: 'Security Guard', role: 'staff', status: 'on_leave', hireDate: '2024-01-05' },
  { id: '5', firstName: 'Bikash', lastName: 'Rai', email: 'bikash@hotel.com', phone: '+977-9801234571', department: 'Maintenance', position: 'Maintenance Tech', role: 'staff', status: 'active', hireDate: '2023-09-12' },
  { id: '6', firstName: 'Nisha', lastName: 'Lama', email: 'nisha@hotel.com', phone: '+977-9801234572', department: 'Spa', position: 'Spa Therapist', role: 'staff', status: 'active', hireDate: '2024-02-28' },
  { id: '7', firstName: 'Deepa', lastName: 'Gurung', email: 'deepa@hotel.com', phone: '+977-9801234573', department: 'Front Desk', position: 'Receptionist', role: 'staff', status: 'active', hireDate: '2023-07-15' },
  { id: '8', firstName: 'Krishna', lastName: 'Adhikari', email: 'krishna@hotel.com', phone: '+977-9801234574', department: 'F&B', position: 'Chef', role: 'staff', status: 'active', hireDate: '2022-11-01' },
  { id: '9', firstName: 'Maya', lastName: 'Tamang', email: 'maya@hotel.com', phone: '+977-9801234575', department: 'Housekeeping', position: 'Room Attendant', role: 'staff', status: 'active', hireDate: '2024-03-10' },
  { id: '10', firstName: 'Sunil', lastName: 'Basnet', email: 'sunil@hotel.com', phone: '+977-9801234576', department: 'Admin', position: 'HR Officer', role: 'manager', status: 'active', hireDate: '2022-04-20' },
]

export function StaffDirectoryView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const [search, setSearch] = useState('')
  const [deptFilter, setDeptFilter] = useState('All')
  const [statusFilter, setStatusFilter] = useState('All')
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid')
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null)

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['employees', pid],
    queryFn: () => apiFetch<EmployeesResponse>('/api/employees'),
    retry: 1,
  })

  const employees = data?.employees ?? mockEmployees

  const filtered = useMemo(() => {
    return employees.filter((emp) => {
      const matchesSearch = search === '' ||
        `${emp.firstName} ${emp.lastName}`.toLowerCase().includes(search.toLowerCase()) ||
        emp.position.toLowerCase().includes(search.toLowerCase()) ||
        emp.department.toLowerCase().includes(search.toLowerCase())
      const matchesDept = deptFilter === 'All' || emp.department === deptFilter
      const matchesStatus = statusFilter === 'All' || emp.status === statusFilter
      return matchesSearch && matchesDept && matchesStatus
    })
  }, [employees, search, deptFilter, statusFilter])

  const hasActiveFilters = search !== '' || deptFilter !== 'All' || statusFilter !== 'All'

  if (isError) {
    return (
      <div className="p-6">
        <ErrorState
          message={(error as Error)?.message}
          onRetry={() => void refetch()}
        />
      </div>
    )
  }

  // ② Loading State — employees query in flight (staff card grid)
  if (isLoading) {
    return (
      <div className="p-6">
        <LoadingState variant="cards" count={6} label="Loading staff directory…" />
      </div>
    )
  }

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Staff Directory</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {filtered.length} staff member{filtered.length !== 1 ? 's' : ''} found
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm">
            <Download className="size-4 mr-2" />
            Export
          </Button>
          <Button variant="outline" size="sm">
            <Printer className="size-4 mr-2" />
            Print
          </Button>
          <Button size="sm" className="bg-sky-600 hover:bg-sky-700">
            <UserPlus className="size-4 mr-2" />
            Add Staff
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <Input
            placeholder="Search by name, position, or department..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={deptFilter} onValueChange={setDeptFilter}>
          <SelectTrigger className="w-full sm:w-44">
            <Filter className="size-4 mr-2" />
            <SelectValue placeholder="Department" />
          </SelectTrigger>
          <SelectContent>
            {departments.map((d) => (
              <SelectItem key={d} value={d}>{d === 'All' ? 'All Departments' : d}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-full sm:w-36">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            {statuses.map((s) => (
              <SelectItem key={s} value={s}>{s === 'All' ? 'All Status' : statusLabels[s] ?? s}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex rounded-lg overflow-hidden bg-muted">
          <Button
            variant={viewMode === 'grid' ? 'default' : 'ghost'}
            size="sm"
            className="rounded-none"
            onClick={() => setViewMode('grid')}
          >
            <Grid3X3 className="size-4" />
          </Button>
          <Button
            variant={viewMode === 'list' ? 'default' : 'ghost'}
            size="sm"
            className="rounded-none"
            onClick={() => setViewMode('list')}
          >
            <List className="size-4" />
          </Button>
        </div>
      </div>

      {/* Bulk Actions */}
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Button variant="ghost" size="sm" className="text-xs">
          <MessageSquare className="size-3 mr-1" /> Send Message
        </Button>
        <Separator orientation="vertical" className="h-4" />
        <Button variant="ghost" size="sm" className="text-xs">
          <Download className="size-3 mr-1" /> Export CSV
        </Button>
      </div>

      {/* Grid View */}
      {filtered.length === 0 ? (
        hasActiveFilters ? (
          <NoResultsState
            query={search}
            searchLabel="staff members"
            filterNote={[
              deptFilter !== 'All' ? `Department: ${deptFilter}` : null,
              statusFilter !== 'All' ? `Status: ${statusLabels[statusFilter] ?? statusFilter}` : null,
            ].filter(Boolean).join(' · ')}
            onClear={() => { setSearch(''); setDeptFilter('All'); setStatusFilter('All') }}
          />
        ) : (
          <EmptyState
            icon={Users}
            title="No staff members yet"
            description="Add your first staff member to start building the directory."
          />
        )
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filtered.map((emp) => (
            <Card
              key={emp.id}
              className="cursor-pointer hover:shadow-md transition-shadow"
              onClick={() => setSelectedEmployee(emp)}
            >
              <CardContent className="p-4 sm:p-5">
                <div className="flex items-start gap-3">
                  <Avatar className="size-12 shrink-0">
                    <AvatarImage src={emp.avatarUrl} />
                    <AvatarFallback className="bg-sky-100 text-sky-700 font-semibold">
                      {emp.firstName.charAt(0)}{emp.lastName.charAt(0)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-sm truncate">
                      {emp.firstName} {emp.lastName}
                    </p>
                    <p className="text-xs text-muted-foreground truncate">{emp.position}</p>
                    <div className="flex items-center gap-1.5 mt-1.5">
                      <Badge variant="outline" className="text-xs">{emp.department}</Badge>
                      <Badge className={cn('text-xs', statusColors[emp.status] ?? '')}>
                        {statusLabels[emp.status] ?? emp.status}
                      </Badge>
                    </div>
                  </div>
                </div>
                <div className="mt-3 space-y-1">
                  {emp.email && (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Mail className="size-3" />
                      <span className="truncate">{emp.email}</span>
                    </div>
                  )}
                  {emp.phone && (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Phone className="size-3" />
                      <span>{emp.phone}</span>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        /* List View */
        <Card>
          <ScrollArea className="max-h-[600px]">
            <div>
              {filtered.map((emp, idx) => (
                <Fragment key={emp.id}>
                  {idx > 0 && <Separator className="ml-14" />}
                  <div
                    className="flex items-center gap-4 p-4 hover:bg-muted/50 transition-colors cursor-pointer"
                    onClick={() => setSelectedEmployee(emp)}
                  >
                  <Avatar className="size-10 shrink-0">
                    <AvatarImage src={emp.avatarUrl} />
                    <AvatarFallback className="bg-sky-100 text-sky-700 font-semibold text-sm">
                      {emp.firstName.charAt(0)}{emp.lastName.charAt(0)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-sm">{emp.firstName} {emp.lastName}</p>
                    <p className="text-xs text-muted-foreground">{emp.position}</p>
                  </div>
                  <div className="hidden md:block">
                    <Badge variant="outline" className="text-xs">{emp.department}</Badge>
                  </div>
                  <Badge className={cn('text-xs', statusColors[emp.status] ?? '')}>
                    {statusLabels[emp.status] ?? emp.status}
                  </Badge>
                  <div className="hidden lg:flex items-center gap-2 text-xs text-muted-foreground">
                    {emp.phone && <><Phone className="size-3" />{emp.phone}</>}
                  </div>
                  <ChevronRight className="size-4 text-muted-foreground" />
                </div>
                </Fragment>
              ))}
            </div>
          </ScrollArea>
        </Card>
      )}

      {/* Staff Detail Drawer */}
      <Sheet open={!!selectedEmployee} onOpenChange={(open) => !open && setSelectedEmployee(null)}>
        <SheetContent className="w-full sm:max-w-md">
          {selectedEmployee && (
            <>
              <SheetHeader>
                <SheetTitle>Staff Profile</SheetTitle>
                <SheetDescription>Detailed information for {selectedEmployee.firstName} {selectedEmployee.lastName}</SheetDescription>
              </SheetHeader>
              <div className="mt-6 space-y-6">
                <div className="flex items-center gap-4">
                  <Avatar className="size-16">
                    <AvatarImage src={selectedEmployee.avatarUrl} />
                    <AvatarFallback className="bg-sky-100 text-sky-700 font-bold text-xl">
                      {selectedEmployee.firstName.charAt(0)}{selectedEmployee.lastName.charAt(0)}
                    </AvatarFallback>
                  </Avatar>
                  <div>
                    <h3 className="text-lg font-semibold">{selectedEmployee.firstName} {selectedEmployee.lastName}</h3>
                    <p className="text-sm text-muted-foreground">{selectedEmployee.position}</p>
                    <Badge className={cn('mt-1 text-xs', statusColors[selectedEmployee.status] ?? '')}>
                      {statusLabels[selectedEmployee.status] ?? selectedEmployee.status}
                    </Badge>
                  </div>
                </div>
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <p className="text-xs text-muted-foreground">Department</p>
                      <p className="text-sm font-medium">{selectedEmployee.department}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Role</p>
                      <p className="text-sm font-medium capitalize">{selectedEmployee.role}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Hire Date</p>
                      <p className="text-sm font-medium">{selectedEmployee.hireDate ?? 'N/A'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Status</p>
                      <p className="text-sm font-medium">{statusLabels[selectedEmployee.status] ?? selectedEmployee.status}</p>
                    </div>
                  </div>
                  {selectedEmployee.email && (
                    <div className="flex items-center gap-2 text-sm">
                      <Mail className="size-4 text-muted-foreground" />
                      {selectedEmployee.email}
                    </div>
                  )}
                  {selectedEmployee.phone && (
                    <div className="flex items-center gap-2 text-sm">
                      <Phone className="size-4 text-muted-foreground" />
                      {selectedEmployee.phone}
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <Button className="w-full justify-start" variant="outline" size="sm">
                    <Briefcase className="size-4 mr-2" /> View Schedule
                  </Button>
                  <Button className="w-full justify-start" variant="outline" size="sm">
                    <Clock className="size-4 mr-2" /> View Attendance
                  </Button>
                  <Button className="w-full justify-start" variant="outline" size="sm">
                    <MessageSquare className="size-4 mr-2" /> Send Message
                  </Button>
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  )
}
