'use client'

import { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogTrigger } from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Plus, Clock, AlertTriangle, CheckCircle, XCircle, ArrowLeftRight,
  Sun, Sunset, Moon, Edit, Trash2, ShieldCheck, TrendingUp,
  CalendarDays, Users,
} from 'lucide-react'
import { cn } from '@/lib/utils'

// ── Types ────────────────────────────────────────────────────
interface Shift {
  id: string
  name: string
  startTime: string
  endTime: string
  department: string
  color: string
  breakMinutes: number
  isTemplate: boolean
}

interface SwapRequest {
  id: string
  requesterName: string
  requesterShift: string
  targetName: string
  targetShift: string
  date: string
  status: string // pending, approved, rejected
  reason: string
}

interface CoverageGap {
  department: string
  timeSlot: string
  required: number
  assigned: number
  gap: number
}

const mockShifts: Shift[] = [
  { id: '1', name: 'Morning Shift', startTime: '06:00', endTime: '14:00', department: 'Front Desk', color: 'var(--warning)', breakMinutes: 30, isTemplate: true },
  { id: '2', name: 'Afternoon Shift', startTime: '14:00', endTime: '22:00', department: 'Front Desk', color: 'var(--info)', breakMinutes: 30, isTemplate: true },
  { id: '3', name: 'Night Shift', startTime: '22:00', endTime: '06:00', department: 'Front Desk', color: 'var(--muted-foreground)', breakMinutes: 30, isTemplate: true },
  { id: '4', name: 'HK Morning', startTime: '07:00', endTime: '15:00', department: 'Housekeeping', color: 'var(--warning)', breakMinutes: 45, isTemplate: true },
  { id: '5', name: 'F&B Lunch', startTime: '10:00', endTime: '18:00', department: 'F&B', color: 'var(--success)', breakMinutes: 30, isTemplate: true },
  { id: '6', name: 'F&B Dinner', startTime: '17:00', endTime: '23:00', department: 'F&B', color: 'var(--chart-5)', breakMinutes: 30, isTemplate: true },
  { id: '7', name: 'Security Night', startTime: '22:00', endTime: '06:00', department: 'Security', color: 'var(--muted-foreground)', breakMinutes: 30, isTemplate: true },
  { id: '8', name: 'Spa Morning', startTime: '08:00', endTime: '16:00', department: 'Spa', color: '#ec4899', breakMinutes: 30, isTemplate: true },
]

const mockSwapRequests: SwapRequest[] = [
  { id: '1', requesterName: 'Rajesh Sharma', requesterShift: 'Morning (6-14)', targetName: 'Deepa Gurung', targetShift: 'Afternoon (14-22)', date: '2026-09-18', status: 'pending', reason: 'Personal appointment' },
  { id: '2', requesterName: 'Anil Karki', requesterShift: 'Afternoon (14-22)', targetName: 'Krishna Adhikari', targetShift: 'Morning (6-14)', date: '2026-09-19', status: 'approved', reason: 'Family event' },
  { id: '3', requesterName: 'Priya Thapa', requesterShift: 'Morning (7-15)', targetName: 'Maya Tamang', targetShift: 'Morning (7-15)', date: '2026-09-20', status: 'rejected', reason: 'Conflict with existing schedule' },
]

const mockCoverageGaps: CoverageGap[] = [
  { department: 'Front Desk', timeSlot: 'Morning', required: 3, assigned: 3, gap: 0 },
  { department: 'Front Desk', timeSlot: 'Afternoon', required: 3, assigned: 2, gap: 1 },
  { department: 'Housekeeping', timeSlot: 'Morning', required: 8, assigned: 6, gap: 2 },
  { department: 'F&B', timeSlot: 'Lunch', required: 5, assigned: 4, gap: 1 },
  { department: 'F&B', timeSlot: 'Dinner', required: 6, assigned: 5, gap: 1 },
  { department: 'Security', timeSlot: 'Night', required: 2, assigned: 2, gap: 0 },
  { department: 'Spa', timeSlot: 'Morning', required: 3, assigned: 3, gap: 0 },
]

const swapStatusColors: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-800',
  approved: 'bg-emerald-100 text-emerald-800',
  rejected: 'bg-rose-100 text-rose-800',
}

export function StaffShiftsView() {
  const [activeTab, setActiveTab] = useState('templates')
  const [showCreateDialog, setShowCreateDialog] = useState(false)

  const rotationRules = [
    { name: '3-on-1-off', description: '3 consecutive shifts then 1 day off', pattern: 'WWW O' },
    { name: '5-on-2-off', description: '5 workdays then 2 days off (standard week)', pattern: 'WWWWW OO' },
    { name: '4-on-2-off', description: '4 shifts then 2 days off', pattern: 'WWWW OO' },
    { name: 'Rotating Nights', description: '1 week nights, 2 weeks days', pattern: 'NNN DDDDD DDDDD' },
  ]

  const overtimeData = [
    { employee: 'Anil Karki', department: 'F&B', hours: 12, week: 'W37', status: 'approved' },
    { employee: 'Rajesh Sharma', department: 'Front Desk', hours: 6, week: 'W37', status: 'pending' },
    { employee: 'Krishna Adhikari', department: 'F&B', hours: 8, week: 'W37', status: 'approved' },
    { employee: 'Sita Magar', department: 'Security', hours: 4, week: 'W36', status: 'pending' },
  ]

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Shift Management</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Create, manage, and assign shifts
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" className="bg-sky-600 hover:bg-sky-700" onClick={() => setShowCreateDialog(true)}>
            <Plus className="size-4 mr-2" />
            New Shift
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="grid w-full grid-cols-2 sm:grid-cols-4">
          <TabsTrigger value="templates">Shift Templates</TabsTrigger>
          <TabsTrigger value="rotation">Rotation Rules</TabsTrigger>
          <TabsTrigger value="swaps">Swap Requests</TabsTrigger>
          <TabsTrigger value="coverage">Coverage</TabsTrigger>
        </TabsList>

        {/* Shift Templates */}
        <TabsContent value="templates" className="space-y-4 mt-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {mockShifts.map((shift) => (
              <Card key={shift.id} className="hover:shadow-md transition-shadow">
                <CardContent className="p-4">
                  <div className="flex items-start justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <div className="size-3 rounded-full" style={{ backgroundColor: shift.color }} />
                      <h3 className="font-semibold text-sm">{shift.name}</h3>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="icon" className="size-7">
                        <Edit className="size-3" />
                      </Button>
                      <Button variant="ghost" size="icon" className="size-7 text-rose-600">
                        <Trash2 className="size-3" />
                      </Button>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-sm">
                      <Clock className="size-4 text-muted-foreground" />
                      {shift.startTime} - {shift.endTime}
                    </div>
                    <div className="flex items-center gap-2 text-sm">
                      <Users className="size-4 text-muted-foreground" />
                      {shift.department}
                    </div>
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <CalendarDays className="size-4" />
                      {shift.breakMinutes} min break
                    </div>
                  </div>
                  {shift.isTemplate && (
                    <Badge variant="outline" className="mt-3 text-xs">Template</Badge>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        {/* Rotation Rules */}
        <TabsContent value="rotation" className="space-y-4 mt-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {rotationRules.map((rule) => (
              <Card key={rule.name}>
                <CardContent className="p-4">
                  <h3 className="font-semibold text-sm mb-2">{rule.name}</h3>
                  <p className="text-sm text-muted-foreground mb-3">{rule.description}</p>
                  <div className="flex gap-1.5">
                    {rule.pattern.split(' ').map((block, i) => (
                      <div key={i} className={cn(
                        'px-2 py-1 rounded text-xs font-mono',
                        block.includes('O') ? 'bg-emerald-100 text-emerald-800' : 'bg-sky-100 text-sky-800'
                      )}>
                        {block}
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex gap-2">
                    <Button variant="outline" size="sm" className="text-xs">Apply</Button>
                    <Button variant="ghost" size="sm" className="text-xs">Edit</Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        {/* Swap Requests */}
        <TabsContent value="swaps" className="space-y-4 mt-4">
          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Requester</TableHead>
                    <TableHead className="hidden sm:table-cell">Their Shift</TableHead>
                    <TableHead>Target</TableHead>
                    <TableHead className="hidden md:table-cell">Target Shift</TableHead>
                    <TableHead className="hidden md:table-cell">Date</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {mockSwapRequests.map((req) => (
                    <TableRow key={req.id}>
                      <TableCell className="font-medium text-sm">{req.requesterName}</TableCell>
                      <TableCell className="hidden sm:table-cell text-sm">{req.requesterShift}</TableCell>
                      <TableCell className="text-sm">{req.targetName}</TableCell>
                      <TableCell className="hidden md:table-cell text-sm">{req.targetShift}</TableCell>
                      <TableCell className="hidden md:table-cell text-sm">{req.date}</TableCell>
                      <TableCell>
                        <Badge className={cn('text-xs', swapStatusColors[req.status])}>
                          {req.status.charAt(0).toUpperCase() + req.status.slice(1)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {req.status === 'pending' && (
                          <div className="flex items-center gap-1">
                            <Button variant="ghost" size="icon" className="size-7 text-emerald-600">
                              <CheckCircle className="size-4" />
                            </Button>
                            <Button variant="ghost" size="icon" className="size-7 text-rose-600">
                              <XCircle className="size-4" />
                            </Button>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {/* Overtime Tracking */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-semibold flex items-center gap-2">
                <AlertTriangle className="size-5 text-amber-600" />
                Overtime Tracking
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead className="hidden sm:table-cell">Department</TableHead>
                    <TableHead>OT Hours</TableHead>
                    <TableHead className="hidden md:table-cell">Week</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {overtimeData.map((ot, i) => (
                    <TableRow key={i}>
                      <TableCell className="font-medium text-sm">{ot.employee}</TableCell>
                      <TableCell className="hidden sm:table-cell text-sm">{ot.department}</TableCell>
                      <TableCell className="text-sm font-semibold text-amber-600">{ot.hours}h</TableCell>
                      <TableCell className="hidden md:table-cell text-sm">{ot.week}</TableCell>
                      <TableCell>
                        <Badge className={cn('text-xs', ot.status === 'approved' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800')}>
                          {ot.status.charAt(0).toUpperCase() + ot.status.slice(1)}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Coverage */}
        <TabsContent value="coverage" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-semibold flex items-center gap-2">
                <TrendingUp className="size-5 text-sky-600" />
                Shift Coverage Dashboard
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Department</TableHead>
                    <TableHead>Time Slot</TableHead>
                    <TableHead>Required</TableHead>
                    <TableHead>Assigned</TableHead>
                    <TableHead>Gap</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {mockCoverageGaps.map((c, i) => (
                    <TableRow key={i}>
                      <TableCell className="font-medium text-sm">{c.department}</TableCell>
                      <TableCell className="text-sm">{c.timeSlot}</TableCell>
                      <TableCell className="text-sm">{c.required}</TableCell>
                      <TableCell className="text-sm">{c.assigned}</TableCell>
                      <TableCell className="text-sm">
                        <span className={cn('font-semibold', c.gap > 0 ? 'text-rose-600' : 'text-emerald-600')}>
                          {c.gap > 0 ? `-${c.gap}` : '✓'}
                        </span>
                      </TableCell>
                      <TableCell>
                        <Badge className={cn('text-xs', c.gap === 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800')}>
                          {c.gap === 0 ? 'Covered' : 'Understaffed'}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Create Shift Dialog */}
      <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create New Shift</DialogTitle>
            <DialogDescription>Define a new shift template or assignment</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Shift Name</label>
              <Input placeholder="e.g., Morning Shift" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-sm font-medium">Start Time</label>
                <Input type="time" defaultValue="06:00" />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium">End Time</label>
                <Input type="time" defaultValue="14:00" />
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Department</label>
              <Select defaultValue="front-desk">
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="front-desk">Front Desk</SelectItem>
                  <SelectItem value="housekeeping">Housekeeping</SelectItem>
                  <SelectItem value="fb">F&B</SelectItem>
                  <SelectItem value="maintenance">Maintenance</SelectItem>
                  <SelectItem value="spa">Spa</SelectItem>
                  <SelectItem value="security">Security</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Break (minutes)</label>
              <Input type="number" defaultValue="30" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreateDialog(false)}>Cancel</Button>
            <Button className="bg-sky-600 hover:bg-sky-700" onClick={() => setShowCreateDialog(false)}>Create Shift</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
