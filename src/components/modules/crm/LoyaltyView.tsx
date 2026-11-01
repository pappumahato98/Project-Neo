'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Award, Crown, Star, Trophy, Gift, ArrowUpRight,
  Users, TrendingUp, Sparkles, BedDouble, UtensilsCrossed, Heart,
  DollarSign, BarChart3, History,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState, SuccessDialog } from '@/components/shared/states'

// ── Types ────────────────────────────────────────────────────
interface LoyaltyGuest {
  id: string
  firstName: string
  lastName: string
  loyaltyPoints: number
  loyaltyTier: string
}

interface LoyaltyTransaction {
  id: string
  type: 'earn' | 'redeem' | 'adjust' | 'expire'
  points: number
  description: string | null
  createdAt: string
  guest: LoyaltyGuest
}

interface LoyaltyApiResponse {
  transactions: LoyaltyTransaction[]
  stats: {
    totalTransactions: number
    totalEarned: number
    totalRedeemed: number
    totalAdjusted: number
    totalExpired: number
    netPoints: number
    uniqueGuests: number
    guests: LoyaltyGuest[]
  }
}

interface PointsActivity {
  id: string
  type: 'earned' | 'redeemed'
  description: string
  points: number
  date: string
  guestName: string
}

// ── Tier Config ──────────────────────────────────────────────
const TIERS = [
  {
    id: 'silver',
    label: 'Silver',
    min: 0,
    max: 5000,
    color: 'text-gray-600 dark:text-gray-400',
    bg: 'bg-gray-100 dark:bg-gray-900',
    border: 'border-gray-300 dark:border-gray-700',
    progressBg: 'bg-gray-400',
    icon: Award,
  },
  {
    id: 'gold',
    label: 'Gold',
    min: 5000,
    max: 20000,
    color: 'text-amber-600 dark:text-amber-400',
    bg: 'bg-amber-50 dark:bg-amber-950/30',
    border: 'border-amber-300 dark:border-amber-700',
    progressBg: 'bg-amber-500',
    icon: Star,
  },
  {
    id: 'platinum',
    label: 'Platinum',
    min: 20000,
    max: 50000,
    color: 'text-slate-700 dark:text-slate-300',
    bg: 'bg-slate-50 dark:bg-slate-900',
    border: 'border-slate-300 dark:border-slate-600',
    progressBg: 'bg-slate-500',
    icon: Crown,
  },
]

// ── Redemption Catalog ───────────────────────────────────────
const REDEMPTIONS = [
  { name: 'Free Night (Standard)', points: 5000, icon: BedDouble, description: 'One complimentary night in a standard room' },
  { name: 'Room Upgrade', points: 3000, icon: ArrowUpRight, description: 'Upgrade to next room category' },
  { name: 'F&B Credit NPR 2000', points: 2000, icon: UtensilsCrossed, description: 'Dining credit for any outlet' },
  { name: 'Spa Treatment', points: 2500, icon: Heart, description: '60-minute spa session' },
  { name: 'Late Checkout (4PM)', points: 500, icon: Gift, description: 'Extended checkout until 4:00 PM' },
]

// ── Tier Card Component ─────────────────────────────────────
function TierCard({ tier }: { tier: typeof TIERS[number] }) {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  return (
    <Card className={cn('border', tier.border)}>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className={cn(
              'flex h-10 w-10 items-center justify-center rounded-lg',
              tier.bg
            )}>
              <tier.icon className={cn('h-3.5 w-3.5', tier.color)} />
            </div>
            <div>
              <CardTitle className="text-sm">{tier.label}</CardTitle>
              <p className="text-xs text-muted-foreground">
                {tier.min.toLocaleString()} – {tier.max.toLocaleString()} pts
              </p>
            </div>
          </div>
        </div>
      </CardHeader>
      <CardContent className="pt-0">
        <div className="h-2 rounded-full bg-muted overflow-hidden">
          <div
            className={cn('h-full rounded-full', tier.progressBg)}
            style={{ width: '100%' }}
          />
        </div>
      </CardContent>
    </Card>
  )
}

// ── Main Component ───────────────────────────────────────────
export function LoyaltyView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const [selectedGuestId, setSelectedGuestId] = useState<string>('')
  // ⑩ end-of-flow success dialog — loyalty redemption confirmed
  const [redeemSuccess, setRedeemSuccess] = useState<{ item: string; points: number; guest: string } | null>(null)

  const { data, isLoading, isError, error, refetch } = useQuery<LoyaltyApiResponse>({
    queryKey: ['loyalty', pid],
    queryFn: () => apiFetch('/api/loyalty'),
  })

  const transactions = data?.transactions || []
  const guests = data?.stats?.guests ?? []

  // Map real transactions to display-friendly activity
  const activity: PointsActivity[] = transactions.map((t) => ({
    id: t.id,
    type: t.type === 'earn' || (t.type === 'adjust' && t.points > 0) ? 'earned' : 'redeemed',
    description: t.description || `${t.type} transaction`,
    points: t.points,
    date: t.createdAt.slice(0, 10),
    guestName: `${t.guest?.firstName ?? ''} ${t.guest?.lastName ?? ''}`,
  }))

  // Default selected guest to first member with points
  const activeGuestId = selectedGuestId || (guests.length > 0 ? guests[0].id : '')
  const selectedGuest = guests.find((g) => g.id === activeGuestId)

  // Stats
  const members = guests.filter((g) => g.loyaltyTier !== 'none')
  const totalPoints = members.reduce((sum, g) => sum + (g.loyaltyPoints ?? 0), 0)
  const silverCount = members.filter((g) => g.loyaltyTier === 'silver').length
  const goldCount = members.filter((g) => g.loyaltyTier === 'gold').length
  const platinumCount = members.filter((g) => g.loyaltyTier === 'platinum').length

  // Leaderboard (top members by points)
  const leaderboard = [...guests]
    .filter((g) => g.loyaltyPoints > 0)
    .sort((a, b) => b.loyaltyPoints - a.loyaltyPoints)
    .slice(0, 8)

  const handleRedeem = async (itemName: string, points: number) => {
    if (!activeGuestId) {
      toast.error('No guest selected for redemption')
      return
    }
    try {
      await apiFetch('/api/loyalty', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guestId: activeGuestId,
          type: 'redeem',
          points: -points,
          description: itemName,
        }),
      })
      toast.success(`Redeemed "${itemName}" for ${points.toLocaleString()} points`)
      // ⑩ capture redemption summary for the success dialog
      setRedeemSuccess({
        item: itemName,
        points,
        guest: selectedGuest ? `${selectedGuest.firstName} ${selectedGuest.lastName}` : 'Selected guest',
      })
      queryClient.invalidateQueries({ queryKey: ['loyalty', pid] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Redemption failed')
    }
  }

  if (isError) {
    return (
      <ErrorState
        message={(error as Error)?.message}
        onRetry={() => void refetch()}
      />
    )
  }

  // ② Loading State — loyalty query in flight (stats + panels)
  if (isLoading) {
    return (
      <div className="space-y-2 p-2">
        <LoadingState variant="cards" count={4} label="Loading loyalty program…" />
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {/* Stats */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: 'Total Members', value: members.length, icon: Users, color: 'text-foreground' },
          { label: 'Total Points', value: totalPoints.toLocaleString(), icon: Trophy, color: 'text-amber-600' },
          { label: 'Silver', value: silverCount, icon: Award, color: 'text-gray-600' },
          { label: 'Gold / Platinum', value: `${goldCount} / ${platinumCount}`, icon: Crown, color: 'text-amber-600' },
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

      {/* Tier Structure */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold flex items-center gap-2">
          <Sparkles className="h-3.5 w-3.5 text-amber-600" />
          Tier Structure
        </h2>
        <div className="grid gap-2 sm:grid-cols-3">
          {TIERS.map((tier) => (
            <TierCard key={tier.id} tier={tier} />
          ))}
        </div>
      </section>

      <div className="grid gap-2 lg:grid-cols-2">
        {/* Leaderboard */}
        <section className="space-y-2">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Trophy className="h-3.5 w-3.5 text-amber-600" />
            Top Members
          </h2>
          <Card className="py-0">
            <ScrollArea className="max-h-[400px]">
              <div className="divide-y">
                {leaderboard.length === 0 ? (
                  <EmptyState
                    size="sm"
                    icon={Trophy}
                    title="No members with points yet"
                    description="Members appear here as soon as they earn loyalty points from stays."
                  />
                ) : (
                  leaderboard.map((guest, idx) => (
                    <div key={guest.id} className="flex items-center gap-2 px-3 py-2">
                      <div className={cn(
                        'flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold',
                        idx === 0 && 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
                        idx === 1 && 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300',
                        idx === 2 && 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300',
                        idx > 2 && 'bg-muted text-muted-foreground',
                      )}>
                        {idx + 1}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">
                          {guest.firstName} {guest.lastName}
                        </p>
                        <div className="text-xs text-muted-foreground">
                          {guest.loyaltyTier !== 'none' ? (
                            <Badge variant="outline" className={cn('text-xs', vipColor(guest.loyaltyTier))}>
                              {guest.loyaltyTier.charAt(0).toUpperCase() + guest.loyaltyTier.slice(1)}
                            </Badge>
                          ) : <span>Regular</span>}
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-bold">{(guest.loyaltyPoints ?? 0).toLocaleString()}</p>
                        <p className="text-xs text-muted-foreground">pts</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </ScrollArea>
          </Card>
        </section>

        {/* Points Activity */}
        <section className="space-y-2">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <BarChart3 className="h-3.5 w-3.5 text-green-600" />
            Recent Points Activity
          </h2>
          <Card className="py-0">
            <ScrollArea className="max-h-[400px]">
              <div className="divide-y">
                {activity.length === 0 ? (
                  <EmptyState
                    size="sm"
                    icon={History}
                    title="No points activity yet"
                    description="Earn and redeem transactions will show up here."
                  />
                ) : (
                  activity.map((act) => (
                    <div key={act.id} className="flex items-center gap-2 px-3 py-2">
                      <div className={cn(
                        'flex h-6 w-6 items-center justify-center rounded-full',
                        act.type === 'earned'
                          ? 'bg-green-50 text-green-600 dark:bg-green-950/40 dark:text-green-400'
                          : 'bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-400',
                      )}>
                        {act.type === 'earned' ? (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        ) : (
                          <Gift className="h-3.5 w-3.5" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">{act.description}</p>
                        <p className="text-xs text-muted-foreground">{act.guestName} · {act.date}</p>
                      </div>
                      <p className={cn(
                        'text-sm font-bold',
                        act.type === 'earned' ? 'text-green-600' : 'text-red-600'
                      )}>
                        {(act.points ?? 0) > 0 ? '+' : ''}{(act.points ?? 0).toLocaleString()}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </ScrollArea>
          </Card>
        </section>
      </div>

      {/* Redemption Catalog */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold flex items-center gap-2">
          <Gift className="h-3.5 w-3.5 text-purple-600" />
          Redemption Catalog
        </h2>
        {guests.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Redeem for:</span>
            <Select value={activeGuestId} onValueChange={setSelectedGuestId}>
              <SelectTrigger className="w-48 h-7 text-xs">
                <SelectValue placeholder="Select guest" />
              </SelectTrigger>
              <SelectContent>
                {guests.map((g) => (
                  <SelectItem key={g.id} value={g.id}>
                    {g.firstName} {g.lastName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedGuest && (
              <Badge variant="outline" className="text-xs">
                {(selectedGuest.loyaltyPoints ?? 0).toLocaleString()} pts
              </Badge>
            )}
          </div>
        )}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {REDEMPTIONS.map((item) => (
            <Card key={item.name} className="transition-all hover:shadow-md hover:border-primary/20">
              <CardContent className="p-2.5 space-y-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-purple-50 dark:bg-purple-950/40">
                  <item.icon className="h-3.5 w-3.5 text-purple-600 dark:text-purple-400" />
                </div>
                <div>
                  <p className="text-sm font-medium">{item.name}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{item.description}</p>
                </div>
                <Badge variant="outline" className="text-xs bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800">
                  {item.points.toLocaleString()} pts
                </Badge>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full text-xs"
                  disabled={!activeGuestId || (selectedGuest ? selectedGuest.loyaltyPoints < item.points : true)}
                  onClick={() => handleRedeem(item.name, item.points)}
                >
                  Redeem
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* ⑩ Success Dialog — loyalty redemption confirmed */}
      <SuccessDialog
        open={!!redeemSuccess}
        onOpenChange={(o) => !o && setRedeemSuccess(null)}
        title="Redemption confirmed"
        description="The guest's loyalty points balance has been updated."
        details={[
          { label: 'Guest', value: redeemSuccess?.guest ?? '' },
          { label: 'Reward', value: redeemSuccess?.item ?? '' },
          { label: 'Points redeemed', value: (redeemSuccess?.points ?? 0).toLocaleString() },
        ]}
      />
    </div>
  )
}

// Helper for VIP colors used in leaderboard
function vipColor(level: string): string {
  switch (level) {
    case 'platinum':
      return 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-600'
    case 'gold':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border-amber-300 dark:border-amber-700'
    case 'silver':
      return 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300 border-gray-300 dark:border-gray-600'
    default:
      return 'bg-muted text-muted-foreground'
  }
}
