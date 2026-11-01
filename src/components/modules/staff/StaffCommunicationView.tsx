'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import {
  Megaphone, Pin, Bell, BellOff, Plus, Eye, Clock,
  Filter, Send, MessageSquare, Check, AlertCircle,
  BookOpen, CalendarDays, Users,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, FieldError, LoadingState, NoResultsState } from '@/components/shared/states'

// ── Types ────────────────────────────────────────────────────
interface Announcement {
  id: string
  title: string
  message: string
  category: string
  department: string | null
  pinned: boolean
  active: boolean
  expiresAt: string | null
  createdBy: string
  createdAt: string
}

interface AnnouncementsResponse {
  announcements: Announcement[]
}

const categoryColors: Record<string, { bg: string; text: string; icon: React.ReactNode }> = {
  general: { bg: 'bg-sky-100', text: 'text-sky-800', icon: <Megaphone className="size-4 text-sky-600" /> },
  urgent: { bg: 'bg-rose-100', text: 'text-rose-800', icon: <AlertCircle className="size-4 text-rose-600" /> },
  shift_update: { bg: 'bg-amber-100', text: 'text-amber-800', icon: <Clock className="size-4 text-amber-600" /> },
  policy: { bg: 'bg-emerald-100', text: 'text-emerald-800', icon: <BookOpen className="size-4 text-emerald-600" /> },
}

const departments = ['All Departments', 'Front Desk', 'Housekeeping', 'F&B', 'Maintenance', 'Spa', 'Security', 'Admin']

// Mock data
const mockAnnouncements: Announcement[] = [
  { id: '1', title: 'Schedule Change - Weekend', message: 'All Front Desk staff: This weekend shift schedule has been updated. Please check the new schedule and confirm your availability by Thursday.', category: 'shift_update', department: 'Front Desk', pinned: true, active: true, expiresAt: null, createdBy: 'Admin', createdAt: '2026-09-16T08:00:00Z' },
  { id: '2', title: 'URGENT: Fire Drill Tomorrow', message: 'Mandatory fire drill tomorrow at 10:00 AM. All staff must participate. Please report to your designated assembly point.', category: 'urgent', department: null, pinned: true, active: true, expiresAt: '2026-09-17T12:00:00Z', createdBy: 'Admin', createdAt: '2026-09-15T16:00:00Z' },
  { id: '3', title: 'New Uniform Policy', message: 'Starting next month, all staff are required to wear the updated uniform. Please collect your new uniform from the HR office by end of this week.', category: 'policy', department: null, pinned: false, active: true, expiresAt: '2026-10-01T00:00:00Z', createdBy: 'HR', createdAt: '2026-09-14T10:00:00Z' },
  { id: '4', title: 'Housekeeping Meeting', message: 'Monthly housekeeping team meeting this Friday at 2:00 PM in the conference room. Attendance is mandatory.', category: 'general', department: 'Housekeeping', pinned: false, active: true, expiresAt: null, createdBy: 'Supervisor', createdAt: '2026-09-13T09:00:00Z' },
  { id: '5', title: 'F&B Menu Update', message: 'New seasonal menu items have been added. All F&B staff please review the updated menu and preparation instructions.', category: 'general', department: 'F&B', pinned: false, active: true, expiresAt: null, createdBy: 'F&B Manager', createdAt: '2026-09-12T14:00:00Z' },
  { id: '6', title: 'Maintenance Window', message: 'Elevator maintenance scheduled for Monday 6:00-8:00 AM. Please inform guests in advance.', category: 'shift_update', department: 'Maintenance', pinned: false, active: true, expiresAt: null, createdBy: 'Maintenance Head', createdAt: '2026-09-11T11:00:00Z' },
]

const messageTemplates = [
  { name: 'Shift Reminder', template: 'Reminder: You are assigned to the {shift} shift tomorrow ({date}). Please arrive 10 minutes early.' },
  { name: 'Schedule Change', template: 'Your schedule has been updated for {date}. Please review the changes in the scheduling module.' },
  { name: 'Late Arrival Warning', template: 'This is a notice regarding your late arrival on {date}. Please ensure timely attendance going forward.' },
  { name: 'General Announcement', template: 'Dear team, {message}' },
]

export function StaffCommunicationView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const [showCreate, setShowCreate] = useState(false)
  const [deptFilter, setDeptFilter] = useState('All Departments')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [newTitle, setNewTitle] = useState('')
  const [newMessage, setNewMessage] = useState('')
  const [titleTouched, setTitleTouched] = useState(false)
  const [messageTouched, setMessageTouched] = useState(false)
  const [newCategory, setNewCategory] = useState('general')
  const [newDepartment, setNewDepartment] = useState('')

  const queryClient = useQueryClient()

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['staff-announcements', pid, deptFilter, categoryFilter],
    queryFn: () => apiFetch<AnnouncementsResponse>('/api/staff/announcements'),
    retry: 1,
  })

  const createMutation = useMutation({
    mutationFn: (payload: Partial<Announcement>) => apiFetch('/api/staff/announcements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['staff-announcements', pid] })
      toast.success('Announcement created successfully')
      setShowCreate(false)
      setNewTitle('')
      setNewMessage('')
    },
    onError: () => toast.error('Failed to create announcement'),
  })

  const announcements = data?.announcements ?? mockAnnouncements

  const titleError = !newTitle.trim() ? 'Title is required' : undefined
  const messageError = !newMessage.trim() ? 'Message is required' : undefined
  const formValid = !titleError && !messageError
  const filtersActive = deptFilter !== 'All Departments' || categoryFilter !== 'all'

  const filtered = announcements.filter((a) => {
    const matchesDept = deptFilter === 'All Departments' || a.department === deptFilter || a.department === null
    const matchesCat = categoryFilter === 'all' || a.category === categoryFilter
    return matchesDept && matchesCat
  })

  // Sort: pinned first, then by date
  const sorted = [...filtered].sort((a, b) => {
    if (a.pinned && !b.pinned) return -1
    if (!a.pinned && b.pinned) return 1
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  })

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

  // ② Loading State — announcements query in flight (single-column feed)
  if (isLoading) {
    return (
      <div className="p-6">
        <LoadingState variant="cards" count={3} className="sm:grid-cols-1 lg:grid-cols-1" label="Loading announcements…" />
      </div>
    )
  }

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Staff Communication</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Announcements, messages &amp; notifications
          </p>
        </div>
        <Button size="sm" className="bg-sky-600 hover:bg-sky-700" onClick={() => setShowCreate(true)}>
          <Plus className="size-4 mr-2" />
          New Announcement
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <Select value={deptFilter} onValueChange={setDeptFilter}>
          <SelectTrigger className="w-full sm:w-48">
            <Filter className="size-4 mr-2" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {departments.map((d) => (
              <SelectItem key={d} value={d}>{d}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={categoryFilter} onValueChange={setCategoryFilter}>
          <SelectTrigger className="w-full sm:w-40">
            <SelectValue placeholder="Category" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Categories</SelectItem>
            <SelectItem value="general">General</SelectItem>
            <SelectItem value="urgent">Urgent</SelectItem>
            <SelectItem value="shift_update">Shift Update</SelectItem>
            <SelectItem value="policy">Policy</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Announcements Board */}
      {sorted.length === 0 ? (
        filtersActive ? (
          <NoResultsState
            searchLabel="announcements"
            filterNote={[
              deptFilter !== 'All Departments' ? `Department: ${deptFilter}` : null,
              categoryFilter !== 'all' ? `Category: ${categoryFilter === 'shift_update' ? 'Shift Update' : categoryFilter}` : null,
            ].filter(Boolean).join(' · ')}
            onClear={() => { setDeptFilter('All Departments'); setCategoryFilter('all') }}
          />
        ) : (
          <EmptyState
            icon={Megaphone}
            title="No announcements yet"
            description="Publish the first announcement to keep your team informed."
          />
        )
      ) : (
      <ScrollArea className="max-h-[600px]">
        <div className="space-y-4">
          {sorted.map((announcement) => {
            const catConfig = categoryColors[announcement.category] ?? categoryColors.general
            return (
              <Card key={announcement.id} className={cn(
                'hover:shadow-md transition-shadow',
                announcement.pinned && 'border-sky-200 bg-sky-50/30',
                announcement.category === 'urgent' && 'border-rose-200'
              )}>
                <CardContent className="p-4 sm:p-5">
                  <div className="flex items-start gap-4">
                    <div className={cn('flex size-10 items-center justify-center rounded-xl shrink-0', catConfig.bg)}>
                      {catConfig.icon}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-semibold text-sm">{announcement.title}</h3>
                        {announcement.pinned && (
                          <Badge className="bg-sky-100 text-sky-800 text-xs">
                            <Pin className="size-3 mr-1" /> Pinned
                          </Badge>
                        )}
                        <Badge className={cn('text-xs', catConfig.bg, catConfig.text)}>
                          {announcement.category === 'shift_update' ? 'Shift Update' : announcement.category.charAt(0).toUpperCase() + announcement.category.slice(1)}
                        </Badge>
                        {announcement.department && (
                          <Badge variant="outline" className="text-xs">{announcement.department}</Badge>
                        )}
                        {!announcement.department && (
                          <Badge variant="outline" className="text-xs">
                            <Users className="size-3 mr-1" /> All Departments
                          </Badge>
                        )}
                      </div>
                      <p className="text-sm text-muted-foreground mt-2 line-clamp-2">{announcement.message}</p>
                      <div className="flex items-center gap-4 mt-3 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <Clock className="size-3" />
                          {new Date(announcement.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </span>
                        <span>By {announcement.createdBy}</span>
                        {announcement.expiresAt && (
                          <span className="text-amber-600 flex items-center gap-1">
                            <CalendarDays className="size-3" />
                            Expires {new Date(announcement.expiresAt).toLocaleDateString()}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button variant="ghost" size="icon" className="size-8">
                        <Eye className="size-4" />
                      </Button>
                      <Button variant="ghost" size="icon" className="size-8">
                        <Pin className="size-4" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      </ScrollArea>
      )}

      {/* Message Templates */}
      <Separator />
      <div>
        <h2 className="text-base font-semibold mb-3 flex items-center gap-2">
          <MessageSquare className="size-5 text-sky-600" />
          Message Templates
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {messageTemplates.map((t) => (
            <Card key={t.name} className="hover:shadow-md transition-shadow cursor-pointer">
              <CardContent className="p-4">
                <h3 className="font-medium text-sm">{t.name}</h3>
                <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{t.template}</p>
                <Button variant="outline" size="sm" className="mt-2 text-xs">
                  <Send className="size-3 mr-1" /> Use Template
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      {/* Create Announcement Dialog */}
      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create Announcement</DialogTitle>
            <DialogDescription>Post a new announcement for staff</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Title</label>
              <Input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onBlur={() => setTitleTouched(true)}
                placeholder="Announcement title..."
                aria-invalid={(titleTouched && !!titleError) || undefined}
              />
              {titleTouched && titleError && <FieldError>{titleError}</FieldError>}
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Message</label>
              <Textarea
                value={newMessage}
                onChange={(e) => setNewMessage(e.target.value)}
                onBlur={() => setMessageTouched(true)}
                placeholder="Write your announcement..."
                rows={4}
                aria-invalid={(messageTouched && !!messageError) || undefined}
              />
              {messageTouched && messageError && <FieldError>{messageError}</FieldError>}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-sm font-medium">Category</label>
                <Select value={newCategory} onValueChange={setNewCategory}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="general">General</SelectItem>
                    <SelectItem value="urgent">Urgent</SelectItem>
                    <SelectItem value="shift_update">Shift Update</SelectItem>
                    <SelectItem value="policy">Policy</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium">Department</label>
                <Select value={newDepartment} onValueChange={setNewDepartment}>
                  <SelectTrigger><SelectValue placeholder="All Departments" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Departments</SelectItem>
                    <SelectItem value="Front Desk">Front Desk</SelectItem>
                    <SelectItem value="Housekeeping">Housekeeping</SelectItem>
                    <SelectItem value="F&B">F&B</SelectItem>
                    <SelectItem value="Maintenance">Maintenance</SelectItem>
                    <SelectItem value="Spa">Spa</SelectItem>
                    <SelectItem value="Security">Security</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreate(false)}>Cancel</Button>
            <Button
              className="bg-sky-600 hover:bg-sky-700"
              onClick={() => {
                setTitleTouched(true)
                setMessageTouched(true)
                if (!formValid) return
                createMutation.mutate({
                  title: newTitle,
                  message: newMessage,
                  category: newCategory,
                  department: newDepartment === 'all' ? null : newDepartment || null,
                })
              }}
              disabled={!formValid || createMutation.isPending}
            >
              <Send className="size-4 mr-2" /> Publish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
