'use client'

import React, { useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import {
  CheckCircle, Clock, AlertCircle, CalendarDays, BedDouble,
  DollarSign, Loader2, X, ArrowRight, User, Moon, Wallet,
} from 'lucide-react'
import { toast } from 'sonner'

import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Card, CardContent } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDate, formatCurrency } from '@/lib/format'
import { cn } from '@/lib/utils'
import { invalidate } from '@/lib/queryKeys'
import { usePropertyStore } from '@/lib/store'

// ─── Types ──────────────────────────────────────────────────────────────

interface RoomRatePostingDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  reservationId: string
  onPosted?: () => void
  roomNumber?: string
  roomTypeName?: string
  roomRate?: number
  checkIn?: string
  checkOut?: string
  reservationConfirmationNo?: string
  roomId?: string
  guestId?: string
  guestName?: string
  folioId?: string
}

interface ReservationDetail {
  id: string
  confirmationNo: string
  status: string
  checkIn: string
  checkOut: string
  roomRate: number
  room: { number: string } | null
  guest: { firstName: string; lastName: string } | null
}

interface RatePosting {
  id: string
  reservationId: string
  postingDate: string
  roomRate: number
  tax: number
  serviceCharge: number
  total: number
  status: 'posted' | 'pending'
}

interface NightRow {
  date: Date
  dateStr: string
  dayName: string
  formattedDate: string
  roomRate: number
  tax: number
  serviceCharge: number
  total: number
  isFuture: boolean
  isPosted: boolean
  isPending: boolean
}

// ─── Constants ──────────────────────────────────────────────────────────

const TAX_RATE = 0.13
const SERVICE_CHARGE_RATE = 0.10

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// ─── Helper: local date string (YYYY-MM-DD) ────────────────────────────

function toLocalDateStr(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

// ─── Component ──────────────────────────────────────────────────────────

export function RoomRatePostingDialog({
  open,
  onOpenChange,
  reservationId,
  onPosted,
}: RoomRatePostingDialogProps) {
  const queryClient = useQueryClient()
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  // ── Fetch reservation details ────────────────────────────────────────
  const { data: reservation, isLoading: isLoadingReservation } = useQuery({
    queryKey: ['reservation', pid, reservationId],
    queryFn: async () => {
      const raw = await apiFetch<{ reservation: ReservationDetail }>(`/api/reservations/${reservationId}`)
      return raw?.reservation ?? null
    },
    enabled: open && !!reservationId,
  })

  // ── Fetch existing rate postings ──────────────────────────────────────
  const { data: postingsRaw, isLoading: isLoadingPostings } = useQuery({
    queryKey: ['room-rate-postings', pid, reservationId],
    queryFn: () => apiFetch<{ postings: RatePosting[]; count: number }>(`/api/room-rate-posting?reservationId=${reservationId}`),
    enabled: open && !!reservationId,
  })
  const postings: RatePosting[] = Array.isArray(postingsRaw?.postings) ? postingsRaw.postings : []

  // ── Build nights array ───────────────────────────────────────────────
  const nights: NightRow[] = useMemo(() => {
    if (!reservation) return []

    const today = new Date()
    const todayStr = toLocalDateStr(today)

    const checkInDate = new Date(reservation.checkIn)
    checkInDate.setHours(0, 0, 0, 0)
    const checkOutDate = new Date(reservation.checkOut)
    checkOutDate.setHours(0, 0, 0, 0)

    const postedDateSet = new Set(
      postings
        .filter((p) => p.status === 'posted')
        .map((p) => toLocalDateStr(new Date(p.postingDate))),
    )

    const roomRate = reservation.roomRate || 0
    const rows: NightRow[] = []

    let current = new Date(checkInDate)
    while (current < checkOutDate) {
      const currentStr = toLocalDateStr(current)
      const isFuture = currentStr > todayStr
      const isPosted = postedDateSet.has(currentStr)

      const tax = Math.round(roomRate * TAX_RATE)
      const serviceCharge = Math.round(roomRate * SERVICE_CHARGE_RATE)
      const total = roomRate + tax + serviceCharge
      const dayName = DAY_NAMES[current.getDay()]
      const formattedDate = formatDate(current)

      rows.push({
        date: new Date(current),
        dateStr: currentStr,
        dayName,
        formattedDate,
        roomRate,
        tax,
        serviceCharge,
        total,
        isFuture,
        isPosted,
        isPending: !isPosted && !isFuture,
      })

      current.setDate(current.getDate() + 1)
    }

    return rows
  }, [reservation, postings])

  // ── Summary calculations ─────────────────────────────────────────────
  const summary = useMemo(() => {
    const totalNights = nights.length
    const totalRoomCharges = nights.reduce((sum, n) => sum + n.roomRate, 0)
    const totalTax = nights.reduce((sum, n) => sum + n.tax, 0)
    const totalServiceCharge = nights.reduce((sum, n) => sum + n.serviceCharge, 0)
    const grandTotal = totalRoomCharges + totalTax + totalServiceCharge
    const pendingNights = nights.filter((n) => n.isPending)
    const pendingCount = pendingNights.length
    const pendingAmount = pendingNights.reduce((sum, n) => sum + n.total, 0)
    const postedCount = nights.filter((n) => n.isPosted).length
    const futureCount = nights.filter((n) => n.isFuture).length
    const allPosted = pendingCount === 0

    return { totalNights, totalRoomCharges, totalTax, totalServiceCharge, grandTotal, pendingCount, pendingAmount, postedCount, futureCount, allPosted }
  }, [nights])

  // ── Post all pending mutation ─────────────────────────────────────────
  const postAllMutation = useMutation({
    mutationFn: async () => {
      // Send only pending dates to the backend
      const pendingDates = nights
        .filter((n) => n.isPending)
        .map((n) => n.dateStr)

      if (pendingDates.length === 0) return null

      return apiFetch<{ message: string; newCount: number }>('/api/room-rate-posting', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reservationId, dates: pendingDates }),
      })
    },
    onSuccess: (data) => {
      if (data?.newCount === 0) {
        toast.info('All nights already posted. No new charges created.')
      } else {
        toast.success(`${summary.pendingCount} room charge(s) posted to guest folio`)
      }
      invalidate.afterFolioChange(queryClient, pid)
      queryClient.invalidateQueries({ queryKey: ['room-rate-postings', pid, reservationId] })
      queryClient.invalidateQueries({ queryKey: ['reservation', pid, reservationId] })
      onPosted?.()
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to post room charges. Please try again.')
    },
  })

  // ── Post single night mutation ────────────────────────────────────────
  const postSingleMutation = useMutation({
    mutationFn: async (dateStr: string) => {
      return apiFetch<{ message: string }>('/api/room-rate-posting', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reservationId, dates: [dateStr] }),
      })
    },
    onSuccess: (_data, variables) => {
      toast.success('Room charge posted for ' + formatDate(variables))
      invalidate.afterFolioChange(queryClient, pid)
      queryClient.invalidateQueries({ queryKey: ['room-rate-postings', pid, reservationId] })
      queryClient.invalidateQueries({ queryKey: ['reservation', pid, reservationId] })
      onPosted?.()
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to post room charge. Please try again.')
    },
  })

  // ── Handlers ──────────────────────────────────────────────────────────
  const handlePostAll = () => {
    postAllMutation.mutate()
  }

  const handlePostSingle = (night: NightRow) => {
    postSingleMutation.mutate(night.dateStr)
  }

  const handleClose = () => {
    onOpenChange(false)
  }

  // ── Computed ─────────────────────────────────────────────────────────
  const isLoading = isLoadingReservation || isLoadingPostings
  const isPosting = postAllMutation.isPending || postSingleMutation.isPending
  const hasRoom = !!reservation?.room

  // ── Render ───────────────────────────────────────────────────────────
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[90vh] flex flex-col p-0 gap-0 overflow-hidden">
        {/* ── Header ─────────────────────────────────────────────────── */}
        <div className="px-6 pt-6 pb-0">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <DollarSign className="size-5 text-emerald-600" />
              Room Rate Posting
            </DialogTitle>
            <DialogDescription>
              Post daily room charges to guest folio
            </DialogDescription>
          </DialogHeader>
        </div>

        {/* ── Body (scrollable) ─────────────────────────────────────── */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {isLoading ? (
            <LoadingSkeleton />
          ) : !reservation?.id ? (
            <ErrorState />
          ) : (
            <>
              {/* Reservation Summary Card — Enhanced */}
              <ReservationSummaryCard
                reservation={reservation}
                totalNights={summary.totalNights}
                pendingCount={summary.pendingCount}
                pendingAmount={summary.pendingAmount}
                postedCount={summary.postedCount}
                futureCount={summary.futureCount}
              />

              {/* No room warning */}
              {!hasRoom && (
                <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
                  <AlertCircle className="size-4 shrink-0" />
                  <span>No room assigned to this reservation. Room charges cannot be posted without a room.</span>
                </div>
              )}

              {/* Posting Schedule Table */}
              <div className="rounded-lg border overflow-hidden">
                <div className="max-h-[320px] overflow-y-auto">
                  <Table>
                    <TableHeader className="sticky top-0 z-10 bg-muted/95 backdrop-blur-sm">
                      <TableRow>
                        <TableHead className="text-xs font-semibold w-[150px]">Date</TableHead>
                        <TableHead className="text-xs font-semibold text-right">Room Rate</TableHead>
                        <TableHead className="text-xs font-semibold text-right">Tax (13%)</TableHead>
                        <TableHead className="text-xs font-semibold text-right">Svc (10%)</TableHead>
                        <TableHead className="text-xs font-semibold text-right">Total</TableHead>
                        <TableHead className="text-xs font-semibold text-center w-[80px]">Status</TableHead>
                        <TableHead className="text-xs font-semibold text-right w-[64px]">Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {nights.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={7} className="text-center text-muted-foreground py-8">
                            No nights found for this reservation.
                          </TableCell>
                        </TableRow>
                      ) : (
                        nights.map((night) => (
                          <TableRow
                            key={night.dateStr}
                            className={cn(
                              'text-xs',
                              night.isPosted && 'bg-emerald-50/70 hover:bg-emerald-50',
                              night.isPending && 'bg-amber-50/60 hover:bg-amber-50',
                              night.isFuture && 'bg-muted/40 hover:bg-muted/40',
                            )}
                          >
                            {/* Date */}
                            <TableCell className="font-medium text-xs whitespace-nowrap">
                              {night.formattedDate}
                            </TableCell>

                            {/* Room Rate */}
                            <TableCell className="text-right font-mono tabular-nums">
                              {formatCurrency(night.roomRate)}
                            </TableCell>

                            {/* Tax */}
                            <TableCell className="text-right font-mono tabular-nums text-muted-foreground">
                              {formatCurrency(night.tax)}
                            </TableCell>

                            {/* Service Charge */}
                            <TableCell className="text-right font-mono tabular-nums text-muted-foreground">
                              {formatCurrency(night.serviceCharge)}
                            </TableCell>

                            {/* Total */}
                            <TableCell className="text-right font-mono tabular-nums font-semibold">
                              {formatCurrency(night.total)}
                            </TableCell>

                            {/* Status */}
                            <TableCell className="text-center">
                              <StatusBadge
                                status={night.isPosted ? 'posted' : night.isFuture ? 'future' : 'pending'}
                              />
                            </TableCell>

                            {/* Action */}
                            <TableCell className="text-right">
                              {night.isPending ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-6 text-[10px] px-2"
                                  onClick={() => handlePostSingle(night)}
                                  disabled={isPosting || !hasRoom}
                                >
                                  {postSingleMutation.isPending &&
                                  postSingleMutation.variables === night.dateStr ? (
                                    <Loader2 className="size-3 animate-spin" />
                                  ) : (
                                    <CheckCircle className="size-3" />
                                  )}
                                  Post
                                </Button>
                              ) : (
                                <span className="sr-only">
                                  {night.isPosted ? 'Already posted' : night.isFuture ? 'Future night' : '—'}
                                </span>
                              )}
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </div>

              {/* Summary Section */}
              <Card className="py-3">
                <CardContent className="px-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3 text-xs">
                    <SummaryItem label="Total Nights" value={String(summary.totalNights)} />
                    <SummaryItem
                      label="Total Room Charges"
                      value={formatCurrency(summary.totalRoomCharges)}
                      align="right"
                    />
                    <SummaryItem
                      label="Total Tax (13%)"
                      value={formatCurrency(summary.totalTax)}
                      align="right"
                    />
                    <SummaryItem
                      label="Total Service (10%)"
                      value={formatCurrency(summary.totalServiceCharge)}
                      align="right"
                    />
                  </div>
                  <Separator className="my-3" />
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-emerald-600 uppercase tracking-wider">
                      Grand Total
                    </span>
                    <span className="text-lg font-bold text-emerald-700 tabular-nums">
                      {formatCurrency(summary.grandTotal)}
                    </span>
                  </div>
                </CardContent>
              </Card>
            </>
          )}
        </div>

        {/* ── Footer ─────────────────────────────────────────────────── */}
        <Separator />
        <DialogFooter className="px-6 py-4 gap-2">
          <Button variant="outline" onClick={handleClose} className="gap-1.5">
            <X className="size-3.5" />
            Skip for Now
          </Button>
          <Button
            onClick={handlePostAll}
            disabled={summary.allPosted || isPosting || nights.length === 0 || !hasRoom}
            className={cn(
              'gap-1.5 min-w-[180px]',
              summary.allPosted && 'bg-emerald-600 hover:bg-emerald-600',
            )}
          >
            {postAllMutation.isPending ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Posting…
              </>
            ) : summary.allPosted ? (
              <>
                <CheckCircle className="size-4" />
                All Posted ✓
              </>
            ) : (
              <>
                <DollarSign className="size-4" />
                Post All Pending ({summary.pendingCount})
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Sub-components ─────────────────────────────────────────────────────

function ReservationSummaryCard({
  reservation,
  totalNights,
  pendingCount,
  pendingAmount,
  postedCount,
  futureCount,
}: {
  reservation: ReservationDetail
  totalNights: number
  pendingCount: number
  pendingAmount: number
  postedCount: number
  futureCount: number
}) {
  const guestName = reservation.guest
    ? `${reservation.guest.firstName} ${reservation.guest.lastName}`
    : '—'
  const roomNumber = reservation.room?.number ?? 'Unassigned'

  return (
    <Card className="bg-muted/30 border-dashed overflow-hidden">
      <CardContent className="p-0">
        {/* Top row: Guest + Room + Confirmation — 3 equal columns */}
        <div className="grid grid-cols-3 divide-x divide-border/60">
          {/* Guest */}
          <div className="px-4 py-3 flex flex-col justify-center">
            <div className="flex items-center gap-1.5 mb-1">
              <User className="size-3 text-muted-foreground shrink-0" />
              <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Guest</span>
            </div>
            <span className="text-sm font-semibold truncate" title={guestName}>{guestName}</span>
          </div>

          {/* Room */}
          <div className="px-4 py-3 flex flex-col justify-center">
            <div className="flex items-center gap-1.5 mb-1">
              <BedDouble className="size-3 text-muted-foreground shrink-0" />
              <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Room</span>
            </div>
            <span className={cn(
              'text-sm font-semibold',
              !reservation.room && 'text-amber-600',
            )}>
              {roomNumber}
            </span>
          </div>

          {/* Confirmation No */}
          <div className="px-4 py-3 flex flex-col justify-center">
            <div className="flex items-center gap-1.5 mb-1">
              <CalendarDays className="size-3 text-muted-foreground shrink-0" />
              <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Confirmation</span>
            </div>
            <span className="text-sm font-semibold font-mono">{reservation.confirmationNo}</span>
          </div>
        </div>

        {/* Bottom row: Stay dates + Rate/Night + Posting stats */}
        <div className="border-t border-border/60 grid grid-cols-3 divide-x divide-border/60">
          {/* Stay Period */}
          <div className="px-4 py-2.5 flex items-center gap-2 text-xs">
            <span className="text-muted-foreground">Stay:</span>
            <span className="font-medium">{formatDate(reservation.checkIn)}</span>
            <ArrowRight className="size-3 text-muted-foreground shrink-0" />
            <span className="font-medium">{formatDate(reservation.checkOut)}</span>
            <Badge variant="secondary" className="h-5 text-[10px] font-semibold px-1.5 ml-auto shrink-0">
              <Moon className="size-2.5 mr-0.5" />
              {totalNights}
            </Badge>
          </div>

          {/* Rate per Night */}
          <div className="px-4 py-2.5 flex items-center justify-between text-xs">
            <span className="text-muted-foreground">Rate / Night</span>
            <span className="font-semibold tabular-nums text-sm">{formatCurrency(reservation.roomRate)}</span>
          </div>

          {/* Posting Status Summary */}
          <div className="px-4 py-2.5 flex items-center gap-2 text-xs">
            <Wallet className="size-3 text-muted-foreground shrink-0" />
            <span className="text-muted-foreground shrink-0">Pending:</span>
            <Badge variant="outline" className="h-5 text-[10px] font-semibold px-1.5 bg-amber-50 text-amber-700 border-amber-200">
              {pendingCount} · {formatCurrency(pendingAmount)}
            </Badge>
            <span className="text-muted-foreground shrink-0">Posted:</span>
            <Badge variant="outline" className="h-5 text-[10px] font-semibold px-1.5 bg-emerald-50 text-emerald-700 border-emerald-200">
              {postedCount}
            </Badge>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

function StatusBadge({ status }: { status: 'posted' | 'pending' | 'future' }) {
  switch (status) {
    case 'posted':
      return (
        <Badge className="bg-emerald-100 text-emerald-700 border-emerald-200 hover:bg-emerald-100 text-[10px] h-5 gap-0.5 px-1.5">
          <CheckCircle className="size-2.5" />
          Posted
        </Badge>
      )
    case 'pending':
      return (
        <Badge className="bg-amber-100 text-amber-700 border-amber-200 hover:bg-amber-100 text-[10px] h-5 gap-0.5 px-1.5">
          <Clock className="size-2.5" />
          Pending
        </Badge>
      )
    case 'future':
      return (
        <Badge className="bg-gray-100 text-gray-500 border-gray-200 hover:bg-gray-100 text-[10px] h-5 gap-0.5 px-1.5">
          <AlertCircle className="size-2.5" />
          Future
        </Badge>
      )
  }
}

function SummaryItem({ label, value, align = 'left' }: { label: string; value: string; align?: 'left' | 'right' }) {
  return (
    <div className="flex flex-col">
      <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">
        {label}
      </span>
      <span className={cn('text-xs font-semibold tabular-nums mt-0.5', align === 'right' && 'text-right')}>
        {value}
      </span>
    </div>
  )
}

function LoadingSkeleton() {
  return (
    <div className="space-y-4">
      {/* Summary card skeleton */}
      <Card className="bg-muted/30 border-dashed">
        <CardContent className="p-0">
          <div className="grid grid-cols-3 divide-x divide-border/60">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="px-4 py-3 space-y-2">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="h-5 w-24" />
              </div>
            ))}
          </div>
          <div className="border-t border-border/60 grid grid-cols-3 divide-x divide-border/60">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="px-4 py-2.5">
                <Skeleton className="h-4 w-full" />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Table skeleton */}
      <div className="rounded-lg border overflow-hidden">
        <div className="p-4 space-y-3">
          <Skeleton className="h-4 w-full" />
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
      </div>

      {/* Summary skeleton */}
      <Card className="py-3">
        <CardContent className="px-4">
          <div className="flex gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-10 flex-1" />
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

function ErrorState() {
  return (
    <Card className="py-6">
      <CardContent className="px-6 text-center space-y-3">
        <AlertCircle className="size-10 text-destructive mx-auto" />
        <div>
          <p className="font-medium text-sm">Failed to Load Reservation</p>
          <p className="text-xs text-muted-foreground mt-1">
            Unable to fetch reservation details. Please try again.
          </p>
        </div>
      </CardContent>
    </Card>
  )
}