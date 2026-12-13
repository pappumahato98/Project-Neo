'use client'

import { Fragment, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import {
  Plus, Megaphone, Users, BarChart3, Play, Pause,
  Mail, Target, TrendingUp, CalendarDays, Clock, Zap, Search,
  Loader2,
} from 'lucide-react'
import { StatusBadge } from '@/components/shared/status-badge'
import { cn } from '@/lib/utils'
import { formatNPR } from '@/lib/nepal-standards'
import { toast } from 'sonner'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, FieldError, LoadingState, NoResultsState, SuccessDialog } from '@/components/shared/states'

// ── Types ────────────────────────────────────────────────────
interface Campaign {
  id: string
  name: string
  type: string
  status: string
  channel: string
  segment: string
  sent: number
  opened: number
  clicked: number
  converted: number
  startDate: string
  endDate: string
  budget: number
  spent: number
  createdAt: string
}

// ── Segment Preview ──────────────────────────────────────────
const SEGMENT_OPTIONS = [
  { label: 'All Guests', value: 'all' },
  { label: 'VIP Guests', value: 'vip' },
  { label: 'Gold Tier', value: 'gold' },
  { label: 'Silver Tier', value: 'silver' },
  { label: 'Platinum Tier', value: 'platinum' },
  { label: 'Returning Guests', value: 'returning' },
  { label: 'New Guests (30d)', value: 'new' },
  { label: 'Corporate Accounts', value: 'corporate' },
  { label: 'High Spenders', value: 'high_spenders' },
]

// ── Main Component ───────────────────────────────────────────
export function CampaignsView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const queryClient = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [segmentOpen, setSegmentOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [typeFilter, setTypeFilter] = useState('all')

  const [createForm, setCreateForm] = useState({
    name: '',
    type: 'promotional',
    channel: 'email',
    segment: 'all',
    startDate: '',
    endDate: '',
    budget: '',
    message: '',
  })
  const [createSubmitted, setCreateSubmitted] = useState(false)
  const [selectedSegment, setSelectedSegment] = useState('all')
  // ⑩ end-of-flow success dialog — campaign created
  const [success, setSuccess] = useState<{ name: string; channel: string; segment: string; budget: string } | null>(null)

  const nameError = createSubmitted && !createForm.name.trim() ? 'Campaign name is required' : undefined
  const budgetError =
    createSubmitted && createForm.budget.trim() && (isNaN(Number(createForm.budget)) || Number(createForm.budget) < 0)
      ? 'Budget must be a non-negative number'
      : undefined

  const { data, isLoading, isError, error, refetch } = useQuery<{ campaigns: Campaign[]; stats: { totalCampaigns: number; activeCount: number; totalSent: number; totalOpen: number; totalConversion: number } }>({
    queryKey: ['campaigns', pid],
    queryFn: async () => {
      const d = await apiFetch<{ campaigns: unknown[]; stats: Record<string, unknown> }>('/api/campaigns')
      const campaigns: Campaign[] = (d.campaigns ?? []).map((c: Record<string, unknown>) => ({
        id: String(c.id),
        name: String(c.name ?? ''),
        type: String(c.type ?? 'promotional'),
        status: c.status === 'active' ? 'running' : String(c.status ?? 'draft'),
        channel: String(c.channel ?? 'email'),
        segment: String(c.segment ?? 'all'),
        sent: Number(c.sentCount ?? 0),
        opened: Number(c.openCount ?? 0),
        clicked: Number(c.clickCount ?? 0),
        converted: Number(c.conversionCount ?? 0),
        startDate: String(c.startDate ?? ''),
        endDate: String(c.endDate ?? ''),
        budget: Number(c.budget ?? 0),
        spent: Number(c.cost ?? 0),
        createdAt: String(c.createdAt ?? ''),
      }))
      return { campaigns, stats: (d.stats ?? {}) as typeof data extends { stats: infer S } ? S : never }
    },
  })

  const campaigns = data?.campaigns ?? []

  const createMutation = useMutation({
    mutationFn: async () => {
      return apiFetch('/api/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: createForm.name,
          type: createForm.type,
          channel: createForm.channel,
          status: 'draft',
          segment: createForm.segment,
          content: createForm.message,
          startDate: createForm.startDate || null,
          endDate: createForm.endDate || null,
          budget: createForm.budget || 0,
        }),
      })
    },
    onSuccess: () => {
      toast.success(`Campaign "${createForm.name}" created successfully`)
      // ⑩ capture campaign summary for the success dialog
      setSuccess({ name: createForm.name, channel: createForm.channel, segment: createForm.segment, budget: createForm.budget })
      queryClient.invalidateQueries({ queryKey: ['campaigns', pid] })
      setCreateOpen(false)
      setCreateForm({ name: '', type: 'promotional', channel: 'email', segment: 'all', startDate: '', endDate: '', budget: '', message: '' })
    },
    onError: () => {
      toast.error('Failed to create campaign')
    },
  })

  // Filter campaigns
  const filteredCampaigns = campaigns.filter((c) => {
    if (statusFilter !== 'all' && c.status !== statusFilter) return false
    if (typeFilter !== 'all' && c.type !== typeFilter) return false
    if (searchQuery) {
      const q = searchQuery.toLowerCase()
      return c.name.toLowerCase().includes(q) || c.segment.toLowerCase().includes(q)
    }
    return true
  })

  const totalCampaigns = campaigns.length
  const activeCampaigns = campaigns.filter((c) => c.status === 'running').length
  const totalSent = campaigns.reduce((s, c) => s + c.sent, 0)
  const totalConverted = campaigns.reduce((s, c) => s + c.converted, 0)
  const avgOpenRate = totalSent > 0
    ? Math.round((campaigns.reduce((s, c) => s + c.opened, 0) / totalSent) * 100)
    : 0

  const handleCreateCampaign = () => {
    setCreateSubmitted(true)
    if (!createForm.name.trim()) return
    if (createForm.budget.trim() && (isNaN(Number(createForm.budget)) || Number(createForm.budget) < 0)) return
    createMutation.mutate()
  }

  return (
    <div className="space-y-2">
      {/* Stats */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: 'Total Campaigns', value: totalCampaigns, icon: Megaphone, color: 'text-foreground' },
          { label: 'Active Now', value: activeCampaigns, icon: Play, color: 'text-green-600' },
          { label: 'Emails Sent', value: totalSent.toLocaleString(), icon: Mail, color: 'text-amber-600' },
          { label: 'Open Rate', value: `${avgOpenRate}%`, icon: BarChart3, color: 'text-purple-600' },
        ].map((stat) => (
          <Card key={stat.label} className="p-2.5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-muted-foreground">{stat.label}</p>
                <p className="text-lg font-bold tracking-tight">{stat.value}</p>
              </div>
              <stat.icon className={cn('h-3.5 w-3.5 opacity-20', stat.color)} />
            </div>
          </Card>
        ))}
      </div>

      {/* Actions */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1 sm:max-w-xs">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search campaigns..."
              className="pl-8 h-7 text-xs"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="sm:w-[120px] data-[size=default]:h-7 text-xs">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              <SelectItem value="running">Running</SelectItem>
              <SelectItem value="paused">Paused</SelectItem>
              <SelectItem value="draft">Draft</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
            </SelectContent>
          </Select>
          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger className="sm:w-[120px] data-[size=default]:h-7 text-xs">
              <SelectValue placeholder="Type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Types</SelectItem>
              <SelectItem value="promotional">Promotional</SelectItem>
              <SelectItem value="loyalty">Loyalty</SelectItem>
              <SelectItem value="seasonal">Seasonal</SelectItem>
              <SelectItem value="b2b">B2B</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex gap-2">
          <Button className="gap-1 text-[11px] h-7" onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Create Campaign
          </Button>
          <Button variant="outline" className="gap-1 text-[11px] h-7" onClick={() => { setSelectedSegment(createForm.segment); setSegmentOpen(true) }}>
            <Users className="h-3.5 w-3.5" />
            Segment Builder
          </Button>
        </div>
      </div>

      {/* Campaigns Table */}
      <Card>
        {isError ? (
          <div className="p-6">
            <ErrorState
              message={(error as Error)?.message}
              onRetry={() => void refetch()}
            />
          </div>
        ) : isLoading ? (
          // ② Loading State — campaigns query in flight
          <div className="p-4">
            <LoadingState variant="table" rows={6} columns={5} label="Loading campaigns…" />
          </div>
        ) : (
          <ScrollArea className="max-h-[480px]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                <TableRow>
                  <TableHead>Campaign</TableHead>
                  <TableHead className="hidden sm:table-cell">Type</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden md:table-cell">Segment</TableHead>
                  <TableHead className="hidden lg:table-cell">Sent / Opened</TableHead>
                  <TableHead className="hidden lg:table-cell">Converted</TableHead>
                  <TableHead className="hidden md:table-cell">Budget</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredCampaigns.length === 0 ? (
                  campaigns.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="p-0">
                        <EmptyState
                          icon={Megaphone}
                          title="No campaigns yet"
                          description="Create your first campaign to reach guest segments with offers and news."
                          action={
                            <Button size="sm" onClick={() => setCreateOpen(true)}>
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              Create Campaign
                            </Button>
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ) : (
                    <TableRow>
                      <TableCell colSpan={7} className="p-0">
                        <NoResultsState
                          query={searchQuery}
                          searchLabel="campaigns"
                          filterNote={
                            [
                              statusFilter !== 'all' ? `Status: ${statusFilter.charAt(0).toUpperCase() + statusFilter.slice(1)}` : null,
                              typeFilter !== 'all' ? `Type: ${typeFilter.charAt(0).toUpperCase() + typeFilter.slice(1)}` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ') || undefined
                          }
                          onClear={() => {
                            setSearchQuery('')
                            setStatusFilter('all')
                            setTypeFilter('all')
                          }}
                        />
                      </TableCell>
                    </TableRow>
                  )
                ) : (
                  filteredCampaigns.map((campaign) => (
                    <TableRow key={campaign.id}>
                      <TableCell>
                        <div>
                          <p className="font-medium text-sm">{campaign.name}</p>
                          <div className="flex items-center gap-1 text-xs text-muted-foreground">
                            <CalendarDays className="h-3 w-3" />
                            <span>{campaign.startDate} — {campaign.endDate}</span>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        <Badge variant="outline" className="text-xs">
                          {campaign.type}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={campaign.status} />
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-xs">
                        {campaign.segment}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell text-xs">
                        {campaign.sent > 0 ? (
                          <span>
                            {campaign.sent.toLocaleString()} /{' '}
                            <span className="font-medium">{campaign.opened.toLocaleString()}</span>
                            <span className="text-muted-foreground">
                              {' '}({Math.round((campaign.opened / campaign.sent) * 100)}%)
                            </span>
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell text-xs">
                        {campaign.converted > 0 ? (
                          <span className="font-medium text-green-600 dark:text-green-400">
                            {campaign.converted}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-xs">
                        {formatNPR(campaign.budget)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </ScrollArea>
        )}
      </Card>

      {/* Create Campaign Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create Campaign</DialogTitle>
            <DialogDescription>
              Set up a new marketing campaign to target specific guest segments.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <div className="space-y-2">
              <Label>Campaign Name *</Label>
              <Input
                placeholder="e.g., Summer Splash Offer"
                value={createForm.name}
                onChange={(e) => setCreateForm((f) => ({ ...f, name: e.target.value }))}
                aria-invalid={!!nameError || undefined}
              />
              <FieldError>{nameError}</FieldError>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Type</Label>
                <Select value={createForm.type} onValueChange={(v) => setCreateForm((f) => ({ ...f, type: v }))}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="promotional">Promotional</SelectItem>
                    <SelectItem value="loyalty">Loyalty</SelectItem>
                    <SelectItem value="seasonal">Seasonal</SelectItem>
                    <SelectItem value="b2b">B2B</SelectItem>
                    <SelectItem value="newsletter">Newsletter</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Channel</Label>
                <Select value={createForm.channel} onValueChange={(v) => setCreateForm((f) => ({ ...f, channel: v }))}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="email">Email</SelectItem>
                    <SelectItem value="sms">SMS</SelectItem>
                    <SelectItem value="email+sms">Email + SMS</SelectItem>
                    <SelectItem value="push">Push Notification</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Start Date</Label>
                <Input
                  type="date"
                  value={createForm.startDate}
                  onChange={(e) => setCreateForm((f) => ({ ...f, startDate: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label>End Date</Label>
                <Input
                  type="date"
                  value={createForm.endDate}
                  onChange={(e) => setCreateForm((f) => ({ ...f, endDate: e.target.value }))}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Budget (NPR)</Label>
              <Input
                type="number"
                placeholder="e.g., 50000"
                value={createForm.budget}
                onChange={(e) => setCreateForm((f) => ({ ...f, budget: e.target.value }))}
                aria-invalid={!!budgetError || undefined}
              />
              <FieldError>{budgetError}</FieldError>
            </div>
            <div className="space-y-2">
              <Label>Message Preview</Label>
              <Textarea
                placeholder="Write your campaign message..."
                value={createForm.message}
                onChange={(e) => setCreateForm((f) => ({ ...f, message: e.target.value }))}
                rows={3}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button
              disabled={!createForm.name || createMutation.isPending || (createSubmitted && (!!nameError || !!budgetError))}
              onClick={handleCreateCampaign}
            >
              {createMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save as Draft
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Segment Builder Dialog */}
      <Dialog open={segmentOpen} onOpenChange={setSegmentOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Segment Builder</DialogTitle>
            <DialogDescription>
              Preview available guest segments for targeting.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Select a target segment for your campaign:</p>
            <div className="rounded-lg max-h-80 overflow-y-auto">
              {SEGMENT_OPTIONS.map((seg, idx) => (
                <Fragment key={seg.value}>
                  {idx > 0 && <Separator className="ml-10" />}
                  <label
                    className={cn(
                      'flex items-center justify-between px-4 py-3 text-sm hover:bg-muted/50 cursor-pointer transition-colors',
                      selectedSegment === seg.value && 'bg-muted',
                    )}
                    onClick={() => setSelectedSegment(seg.value)}
                  >
                    <div className="flex items-center gap-2">
                      <Target className={cn('h-4 w-4', selectedSegment === seg.value ? 'text-primary' : 'text-muted-foreground')} />
                      <span className="font-medium">{seg.label}</span>
                    </div>
                    {selectedSegment === seg.value && (
                      <Badge variant="default" className="text-xs">Selected</Badge>
                    )}
                  </label>
                </Fragment>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSegmentOpen(false)}>Close</Button>
            <Button onClick={() => {
              setCreateForm((f) => ({ ...f, segment: selectedSegment }))
              toast.success(`Segment "${SEGMENT_OPTIONS.find(s => s.value === selectedSegment)?.label ?? selectedSegment}" applied to campaign`)
              setSegmentOpen(false)
            }}>Select Segment</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ⑩ Success Dialog — campaign created */}
      <SuccessDialog
        open={!!success}
        onOpenChange={(o) => !o && setSuccess(null)}
        title="Campaign created"
        description="Your campaign has been saved as a draft and is ready to launch."
        details={[
          { label: 'Name', value: success?.name ?? '' },
          { label: 'Channel', value: (success?.channel ?? '').toUpperCase() },
          { label: 'Segment', value: SEGMENT_OPTIONS.find((s) => s.value === success?.segment)?.label ?? success?.segment ?? '' },
          ...(success?.budget ? [{ label: 'Budget', value: formatNPR(Number(success.budget)) }] : []),
        ]}
      />
    </div>
  )
}
