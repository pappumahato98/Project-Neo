'use client'

import { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Network, Users, ChevronDown, ChevronRight, UserCircle, Building2,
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
  department: string
  position: string
  role: string
  status: string
  avatarUrl?: string
}

interface DepartmentGroup {
  name: string
  head: Employee | null
  members: Employee[]
}

// ── API ──────────────────────────────────────────────────────
function fetchEmployees() {

  return apiFetch<{ employees: Employee[]; total: number }>('/api/employees')
}

// ── Person Card ──────────────────────────────────────────────
function PersonCard({ person, isHead, onClick }: { person: Employee; isHead?: boolean; onClick?: () => void }) {
  const initials = `${person.firstName[0] || ''}${person.lastName[0] || ''}`
  const roleColors: Record<string, string> = {
    gm: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
    admin: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
    manager: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
    supervisor: 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300',
    staff: 'bg-slate-100 text-slate-700 dark:bg-slate-950 dark:text-slate-300',
  }
  const colorClass = roleColors[person.role] || roleColors.staff

  return (
    <div
      className={cn(
        'flex flex-col items-center gap-1.5 p-3 rounded-lg border-2 transition-all',
        isHead
          ? 'border-emerald-300 bg-emerald-50/50 dark:border-emerald-700 dark:bg-emerald-950/20 min-w-[140px]'
          : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900 min-w-[120px]',
        onClick && 'cursor-pointer hover:shadow-md hover:border-primary/40',
        person.status !== 'active' && 'opacity-50',
      )}
      onClick={onClick}
    >
      {/* Avatar */}
      <div className={cn(
        'flex h-10 w-10 items-center justify-center rounded-full text-sm font-bold',
        isHead ? 'bg-emerald-200 text-emerald-800 dark:bg-emerald-800 dark:text-emerald-100' : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200',
      )}>
        {initials}
      </div>
      {/* Name */}
      <p className="text-xs font-semibold text-center leading-tight truncate max-w-[120px]">
        {person.firstName} {person.lastName}
      </p>
      {/* Role Badge */}
      <Badge variant="outline" className={cn('text-[9px] px-1.5 py-0 capitalize', colorClass)}>
        {person.role === 'gm' ? 'GM' : person.role.replace('_', ' ')}
      </Badge>
      {/* Position */}
      <p className="text-[10px] text-muted-foreground text-center leading-tight truncate max-w-[120px]">
        {person.position}
      </p>
    </div>
  )
}

// ── Component ────────────────────────────────────────────────
export function OrgChartView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const [filterDept, setFilterDept] = useState('all')
  const [expandedDepts, setExpandedDepts] = useState<Set<string>>(new Set())

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['employees', pid],
    queryFn: fetchEmployees,
  })

  // Build department groups
  const departments = useMemo<DepartmentGroup[]>(() => {
    if (!data?.employees) return []
    const map = new Map<string, Employee[]>()
    for (const emp of data.employees as Employee[]) {
      const dept = emp.department || 'Unassigned'
      if (!map.has(dept)) map.set(dept, [])
      map.get(dept)!.push(emp)
    }
    const result: DepartmentGroup[] = []
    for (const [name, members] of map) {
      // Find department head: prefer gm > admin > manager > supervisor
      const head = members.find((e) => e.role === 'gm') ||
        members.find((e) => e.role === 'admin') ||
        members.find((e) => e.role === 'manager') ||
        members.find((e) => e.role === 'supervisor') ||
        null
      result.push({ name, head, members })
    }
    result.sort((a, b) => b.members.length - a.members.length)
    return result
  }, [data])

  // Find GM / Hotel Manager
  const gm = useMemo(() => {
    if (!data?.employees) return null
    return (data.employees as Employee[]).find((e) => e.role === 'gm') || null
  }, [data])

  // Filtered departments
  const filteredDepts = useMemo(() => {
    if (filterDept === 'all') return departments
    return departments.filter((d) => d.name === filterDept)
  }, [departments, filterDept])

  // Toggle department expansion
  const toggleDept = (deptName: string) => {
    setExpandedDepts((prev) => {
      const next = new Set(prev)
      if (next.has(deptName)) next.delete(deptName)
      else next.add(deptName)
      return next
    })
  }

  // Expand all / collapse all
  const expandAll = () => setExpandedDepts(new Set(filteredDepts.map((d) => d.name)))
  const collapseAll = () => setExpandedDepts(new Set())

  // Non-head members for a department
  const getMembers = (dept: DepartmentGroup) => {
    if (dept.head) {
      const headId = dept.head.id
      return dept.members.filter((m) => m.id !== headId)
    }
    return dept.members
  }

  return (
    <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4 md:p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Organization Chart</h1>
          <p className="text-xs text-muted-foreground">Visual hierarchy of departments and reporting structure</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={expandAll} className="h-7 text-xs gap-1">
            <ChevronDown className="h-3 w-3" /> Expand All
          </Button>
          <Button variant="outline" size="sm" onClick={collapseAll} className="h-7 text-xs gap-1">
            <ChevronRight className="h-3 w-3" /> Collapse All
          </Button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid gap-2 sm:grid-cols-3">
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-100 dark:bg-emerald-950">
              <Network className="h-5 w-5 text-emerald-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Departments</p>
              <p className="text-lg font-bold">{departments.length}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-teal-100 dark:bg-teal-950">
              <Users className="h-5 w-5 text-teal-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Total Staff</p>
              <p className="text-lg font-bold">{data?.total ?? 0}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950">
              <UserCircle className="h-5 w-5 text-amber-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Dept. Heads</p>
              <p className="text-lg font-bold">{departments.filter((d) => d.head).length}</p>
            </div>
          </div>
        </Card>
      </div>

      {/* Filter */}
      <div className="flex items-center gap-2">
        <Select value={filterDept} onValueChange={setFilterDept}>
          <SelectTrigger className="h-7 w-[200px] text-xs">
            <SelectValue placeholder="All Departments" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Departments</SelectItem>
            {departments.map((d) => (
              <SelectItem key={d.name} value={d.name}>{d.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {filterDept !== 'all' && (
          <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setFilterDept('all')}>
            Clear
          </Button>
        )}
      </div>

      {/* Org Chart Tree */}
      {isError ? (
        // ③ Error State — employees query failed
        <Card className="p-4">
          <ErrorState
            message={(error as Error)?.message}
            onRetry={() => void refetch()}
            retryLabel="Reload org chart"
          />
        </Card>
      ) : isLoading ? (
        // ② Loading State — employees query in flight (org chart tree)
        <LoadingState variant="cards" count={3} label="Loading org chart…" />
      ) : filteredDepts.length === 0 ? (
        filterDept !== 'all' ? (
          // ⑥ No Results — department filter matched nothing
          <Card className="p-4">
            <NoResultsState
              searchLabel="departments"
              filterNote={`Department: ${filterDept}`}
              onClear={() => setFilterDept('all')}
            />
          </Card>
        ) : (
          // ① Empty — no employees / departments yet
          <Card className="p-4">
            <EmptyState
              icon={Network}
              title="No departments found"
              description="Add employees to see the organization chart."
            />
          </Card>
        )
      ) : (
        <ScrollArea className="w-full">
          <div className="min-w-fit pb-4">
            {/* Level 1: GM / Hotel Manager */}
            {gm && (
              <div className="flex flex-col items-center mb-2">
                <PersonCard person={gm} isHead />
                {/* Vertical connector line */}
                <div className="w-0.5 h-6 bg-slate-300 dark:bg-slate-600" />
              </div>
            )}

            {/* Level 2+3: Departments */}
            <div className="flex flex-wrap justify-center gap-6">
              {filteredDepts.map((dept) => {
                const isExpanded = expandedDepts.has(dept.name)
                const members = getMembers(dept)

                return (
                  <div key={dept.name} className="flex flex-col items-center">
                    {/* Horizontal connector from GM */}
                    {gm && (
                      <div className="w-full h-0.5 bg-slate-300 dark:bg-slate-600 -mt-0.5 mb-2 min-w-[40px]" />
                    )}

                    {/* Department Head Card */}
                    <div
                      className="flex flex-col items-center cursor-pointer"
                      onClick={() => toggleDept(dept.name)}
                    >
                      {dept.head ? (
                        <PersonCard person={dept.head} isHead />
                      ) : (
                        <div className="flex flex-col items-center gap-1.5 p-3 rounded-lg border-2 border-dashed border-slate-300 dark:border-slate-600 min-w-[140px]">
                          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800">
                            <Building2 className="h-5 w-5 text-slate-400" />
                          </div>
                          <p className="text-xs font-semibold text-center">{dept.name}</p>
                          <Badge variant="outline" className="text-[9px] px-1.5 py-0 bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                            No Head
                          </Badge>
                        </div>
                      )}

                      {/* Employee count badge + expand/collapse */}
                      <div className="flex items-center gap-1 mt-1">
                        <Badge variant="secondary" className="text-[9px] px-1.5 py-0 gap-0.5">
                          <Users className="h-2.5 w-2.5" />
                          {dept.members.length}
                        </Badge>
                        <span className="text-muted-foreground">
                          {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                        </span>
                      </div>
                    </div>

                    {/* Vertical connector to members */}
                    {isExpanded && members.length > 0 && (
                      <>
                        <div className="w-0.5 h-4 bg-slate-300 dark:bg-slate-600" />
                        {/* Level 3: Team Members */}
                        <div className="flex flex-wrap justify-center gap-3 max-w-[600px]">
                          {members.map((member) => (
                            <PersonCard key={member.id} person={member} />
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </ScrollArea>
      )}

      {/* Department List (mobile-friendly alternative) */}
      <div className="mt-4">
        <h2 className="text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide">
          Department Breakdown
        </h2>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {filteredDepts.map((dept) => {
            const members = getMembers(dept)
            const activeCount = dept.members.filter((m) => m.status === 'active').length
            return (
              <Card
                key={dept.name}
                className={cn(
                  'p-4 cursor-pointer hover:shadow-md transition-shadow',
                  expandedDepts.has(dept.name) && 'ring-1 ring-primary/30',
                )}
                onClick={() => toggleDept(dept.name)}
              >
                <div className="flex items-start justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 dark:bg-emerald-950">
                      <Building2 className="h-4 w-4 text-emerald-600" />
                    </div>
                    <div>
                      <h3 className="font-semibold text-sm">{dept.name}</h3>
                      <p className="text-[10px] text-muted-foreground">{activeCount} active</p>
                    </div>
                  </div>
                  <Badge variant="outline" className="text-[10px]">{dept.members.length}</Badge>
                </div>

                {dept.head && (
                  <div className="flex items-center gap-2 text-xs mb-2">
                    <UserCircle className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="text-muted-foreground">
                      Head: <span className="font-medium text-foreground">{dept.head.firstName} {dept.head.lastName}</span>
                    </span>
                  </div>
                )}

                {expandedDepts.has(dept.name) && members.length > 0 && (
                  <div className="border-t pt-2 mt-1 space-y-1.5 max-h-48 overflow-y-auto">
                    {members.map((m) => (
                      <div key={m.id} className="flex items-center gap-2 text-xs">
                        <div className={cn(
                          'flex h-6 w-6 items-center justify-center rounded-full text-[9px] font-bold',
                          'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
                        )}>
                          {m.firstName[0]}{m.lastName[0]}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-medium truncate">{m.firstName} {m.lastName}</p>
                          <p className="text-[10px] text-muted-foreground truncate">{m.position}</p>
                        </div>
                        <Badge variant="outline" className={cn(
                          'text-[9px] px-1 py-0 capitalize',
                          m.role === 'manager' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' :
                          m.role === 'supervisor' ? 'bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300' :
                          'bg-slate-50 text-slate-700 dark:bg-slate-950 dark:text-slate-300',
                        )}>
                          {m.role.replace('_', ' ')}
                        </Badge>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            )
          })}
        </div>
      </div>
    </div>
  )
}
