'use client'
import { toast } from 'sonner'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'

import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { BarChart3, Globe, Building2, TrendingUp, AlertCircle } from 'lucide-react'
import { formatNPR } from '@/lib/nepal-standards'
import { usePropertyStore } from '@/lib/store'

// Fallback data when API is unavailable
const FALLBACK_COMPETITOR_RATES = [
  { hotel: 'Meridian Hotel (Ours)', barRate: 8500, suiteRate: 15000, standardRate: 6000 },
  { hotel: 'Hotel Yak & Yeti', barRate: 9200, suiteRate: 16500, standardRate: 7000 },
  { hotel: 'Soaltee Crown Plaza', barRate: 10500, suiteRate: 18000, standardRate: 8000 },
  { hotel: 'Hotel Annapurna', barRate: 7800, suiteRate: 14000, standardRate: 5500 },
  { hotel: 'Radisson Hotel KTM', barRate: 9000, suiteRate: 16000, standardRate: 6500 },
  { hotel: 'Hotel Shangri-La', barRate: 8800, suiteRate: 15500, standardRate: 6200 },
  { hotel: 'Kathmandu Marriott', barRate: 11000, suiteRate: 20000, standardRate: 8500 },
]

interface CompetitorRateRow {
  id: string
  competitorName: string
  roomType: string
  date: string
  rate: number
  currency: string
  source: string
  occupancyPct: number | null
}

interface CompetitorsResponse {
  competitors: Array<{ name: string; rates: CompetitorRateRow[] }>
  marketSummary: {
    averageRate: number
    ourRate: number
    ourPosition: 'above' | 'below' | 'at'
    priceGap: number
    competitorCount: number
    totalRates: number
  }
}

interface CompetitorRow {
  hotel: string
  standardRate: number
  barRate: number
  suiteRate: number
}

function pivotCompetitors(data: CompetitorsResponse): CompetitorRow[] {

  const rows: CompetitorRow[] = []
  for (const comp of data.competitors) {
    const byType = new Map<string, number>()
    for (const r of comp.rates) {
      byType.set(r.roomType.toLowerCase(), r.rate)
    }
    rows.push({
      hotel: comp.name,
      standardRate: byType.get('standard') ?? 0,
      barRate: byType.get('deluxe') ?? byType.get('bar') ?? 0,
      suiteRate: byType.get('suite') ?? 0,
    })
  }
  return rows
}

function buildMarketInsights(data: CompetitorsResponse) {
  const { averageRate, ourRate, ourPosition, priceGap, competitorCount } = data.marketSummary
  // Calculate average occupancy from competitor rate entries
  const allOccupancies = data.competitors
    .flatMap(c => c.rates)
    .map(r => r.occupancyPct)
    .filter((v): v is number => v != null)
  const avgOccupancy = allOccupancies.length > 0
    ? Math.round(allOccupancies.reduce((s, v) => s + v, 0) / allOccupancies.length)
    : null

  return [
    {
      metric: 'Average BAR (Market)',
      value: formatNPR(averageRate),
      trend: ourPosition === 'below' ? 'up' as const : ourPosition === 'above' ? 'down' as const : 'neutral' as const,
    },
    {
      metric: 'Our Position',
      value: `${formatNPR(ourRate)} (${competitorCount + 1}th)`,
      trend: ourPosition === 'below' ? 'down' as const : ourPosition === 'above' ? 'up' as const : 'neutral' as const,
    },
    {
      metric: 'Price Gap to Market Avg',
      value: formatNPR(Math.abs(priceGap)),
      trend: priceGap > 0 ? 'up' as const : priceGap < 0 ? 'down' as const : 'neutral' as const,
    },
    {
      metric: 'Market Occupancy',
      value: avgOccupancy != null ? `${avgOccupancy}%` : 'N/A',
      trend: (avgOccupancy != null && avgOccupancy >= 70) ? 'up' as const : (avgOccupancy != null && avgOccupancy < 60) ? 'down' as const : 'neutral' as const,
    },
  ]
}

export function RateIntelligenceView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const { data, isLoading, isError } = useQuery<CompetitorsResponse>({
    queryKey: ['competitors', pid],
    queryFn: () => apiFetch('/api/competitors'),
    staleTime: 2 * 60 * 1000,
  })

  const isLiveData = !!data && data.marketSummary.totalRates > 0
  const competitorRates: CompetitorRow[] = isLiveData ? pivotCompetitors(data) : FALLBACK_COMPETITOR_RATES
  const marketInsights = isLiveData ? buildMarketInsights(data) : [
    { metric: 'Average BAR (Market)', value: 'NPR 9,200', trend: 'up' as const },
    { metric: 'Our Position', value: 'NPR 8,500 (7th)', trend: 'down' as const },
    { metric: 'Price Gap to Market Avg', value: 'NPR 2,500', trend: 'neutral' as const },
    { metric: 'Market Occupancy', value: '72%', trend: 'up' as const },
  ]

  // Positioning analysis text (dynamic when live)
  const positioningText = isLiveData
    ? (() => {
        const { ourRate, averageRate, ourPosition } = data.marketSummary
        const pctBelow = averageRate > 0 ? Math.round(((averageRate - ourRate) / averageRate) * 100) : 0
        if (ourPosition === 'below') {
          return `Meridian Hotel is positioned in the competitive value segment, offering rates ~${pctBelow}% below the market average of ${formatNPR(averageRate)} while maintaining 5-star service standards. Current BAR of ${formatNPR(ourRate)} represents an opportunity to increase rates during high-demand periods.`
        }
        if (ourPosition === 'above') {
          return `Meridian Hotel is positioned in the premium segment, with rates above the market average of ${formatNPR(averageRate)}. Current BAR of ${formatNPR(ourRate)} reflects our premium positioning — monitor competitor movements to maintain competitive advantage.`
        }
        return `Meridian Hotel is positioned at the market average of ${formatNPR(averageRate)}. Current BAR of ${formatNPR(ourRate)} aligns with market positioning — consider dynamic pricing to capture upside during high-demand periods.`
      })()
    : 'Meridian Hotel is positioned in the competitive value segment, offering rates 7-8% below the market leader while maintaining 5-star service standards. Current BAR of NPR 8,500 is below the market average of NPR 9,200, representing an opportunity to increase rates during high-demand periods.'

  return (
    <div className="flex flex-1 flex-col gap-2 p-6 overflow-y-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200">Rate Intelligence</h1>
          <p className="text-xs text-muted-foreground">Competitor rate comparison and market positioning</p>
        </div>
        <Badge variant="outline" className="text-[11px]">
          <BarChart3 className="h-3 w-3 mr-1" />
          {isLoading ? 'Loading…' : isError ? 'Error' : isLiveData ? 'Live Data' : 'Static Data'}
        </Badge>
      </div>

      {/* Error banner */}
      {isError && (
        <Card className="border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/30">
          <CardContent className="p-2.5 flex items-center gap-2 text-sm text-red-700 dark:text-red-400">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>Could not load live competitor data. Showing static fallback.</span>
          </CardContent>
        </Card>
      )}

      {/* Market Insights */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {isLoading
          ? Array.from({ length: 4 }).map((_, i) => (
              <Card key={i} className="p-2.5">
                <Skeleton className="h-3 w-24 mb-1.5" />
                <Skeleton className="h-4 w-20 mb-1" />
                <Skeleton className="h-3 w-16" />
              </Card>
            ))
          : marketInsights.map((insight) => (
              <Card key={insight.metric} className="p-2.5">
                <p className="text-xs text-muted-foreground">{insight.metric}</p>
                <p className="text-sm font-bold mt-0.5">{insight.value}</p>
                <div className="flex items-center gap-1 mt-1">
                  <TrendingUp className={`h-3 w-3 ${insight.trend === 'up' ? 'text-green-600' : insight.trend === 'down' ? 'text-red-600' : 'text-gray-400'}`} />
                  <span className={`text-xs ${insight.trend === 'up' ? 'text-green-600' : insight.trend === 'down' ? 'text-red-600' : 'text-gray-400'}`}>
                    {insight.trend === 'up' ? 'Trending Up' : insight.trend === 'down' ? 'Below Average' : 'Stable'}
                  </span>
                </div>
              </Card>
            ))
        }
      </div>

      {/* Competitor Rate Table */}
      <Card className="py-0">
        <CardContent className="p-0">
          <div className="p-2.5 pb-0 flex items-center gap-2">
            <Globe className="h-3.5 w-3.5 text-muted-foreground" />
            <h2 className="text-sm font-semibold">Competitor Rate Comparison</h2>
          </div>
          {isLoading ? (
            <div className="p-2.5 space-y-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-6 w-full" />
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b">
                    <th className="text-left text-xs font-medium text-muted-foreground p-2.5">Hotel</th>
                    <th className="text-right text-xs font-medium text-muted-foreground p-2.5">Standard</th>
                    <th className="text-right text-xs font-medium text-muted-foreground p-2.5">Deluxe (BAR)</th>
                    <th className="text-right text-xs font-medium text-muted-foreground p-2.5">Suite</th>
                  </tr>
                </thead>
                <tbody>
                  {competitorRates.map((comp) => {
                    const isOurs = comp.hotel.includes('Ours') || comp.hotel.toLowerCase().includes('meridian')
                    return (
                      <tr
                        key={comp.hotel}
                        className={`border-b last:border-0 ${isOurs ? 'bg-primary/5 dark:bg-primary/10' : ''}`}
                      >
                        <td className="p-2.5">
                          <div className="flex items-center gap-2">
                            <Building2 className={`h-3.5 w-3.5 ${isOurs ? 'text-primary' : 'text-muted-foreground'}`} />
                            <span className={`font-medium text-sm ${isOurs ? 'text-primary' : ''}`}>
                              {isOurs ? `${comp.hotel} (Ours)` : comp.hotel}
                            </span>
                            {isOurs && (
                              <Badge variant="outline" className="text-[10px] border-primary/30 bg-primary/5 text-primary">
                                YOU
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="text-right p-2.5 text-xs font-mono">
                          {comp.standardRate > 0 ? formatNPR(comp.standardRate) : '—'}
                        </td>
                        <td className="text-right p-2.5 text-xs font-mono font-medium">
                          {comp.barRate > 0 ? formatNPR(comp.barRate) : '—'}
                        </td>
                        <td className="text-right p-2.5 text-xs font-mono">
                          {comp.suiteRate > 0 ? formatNPR(comp.suiteRate) : '—'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Positioning Note */}
      <Card className="border-dashed">
        <CardContent className="p-2.5 flex items-start gap-2">
          <BarChart3 className="h-3.5 w-3.5 text-muted-foreground mt-0.5" />
          <div className="text-sm text-muted-foreground">
            <p className="font-medium text-foreground">Rate Positioning Analysis</p>
            <p className="mt-1">{positioningText}</p>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
