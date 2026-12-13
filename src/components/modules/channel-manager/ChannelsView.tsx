'use client'

import { toast } from 'sonner'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Globe, Wifi, WifiOff, DollarSign, RefreshCw } from 'lucide-react'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/states'
import { formatNPR } from '@/lib/utils'
import { cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'

interface Channel {
  id: string
  name: string
  type: string
  logo: string
  status: string
  lastSync: string | null
  totalBookings: number
  monthlyCommission: number
  mappingStatus: string
}

function fetchChannels() {

  return apiFetch('/api/channels')
}

export function ChannelsView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['channels', pid],
    queryFn: fetchChannels,
  })

  // The view is read-only (no mutations) — surface feedback on sync/refresh instead
  const handleRefresh = async () => {
    const result = await refetch()
    if (result.error) {
      toast.error((result.error as Error)?.message || 'Failed to refresh channels')
    } else {
      toast.success('Channels synced')
    }
  }

  return (
    <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4 md:p-6 overflow-y-auto">
      {/* Header wraps on phones — title + description + Sync/badges on one
          non-wrapping row squeezed the description into an unreadable
          sliver at 390px. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Connected Channels</h1>
          <p className="text-xs text-muted-foreground">Distribution channel management and connectivity</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 text-xs"
            onClick={() => void handleRefresh()}
            disabled={isFetching}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')} />
            {isFetching ? 'Syncing…' : 'Sync Now'}
          </Button>
          <Badge variant="outline" className="text-green-600 border-green-300 bg-green-50 dark:border-green-800 dark:bg-green-950">
            <Wifi className="h-3 w-3 mr-1" />
            {data?.connected ?? 0} connected
          </Badge>
          {data?.disconnected > 0 && (
            <Badge variant="outline" className="text-red-600 border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950">
              <WifiOff className="h-3 w-3 mr-1" />
              {data?.disconnected} offline
            </Badge>
          )}
        </div>
      </div>

      {/* Summary */}
      <div className="grid gap-2 sm:grid-cols-3">
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-950">
              <Globe className="h-5 w-5 text-blue-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Total Channels</p>
              <p className="text-lg font-bold">{data?.channels?.length ?? '—'}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-100 dark:bg-green-950">
              <DollarSign className="h-5 w-5 text-green-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Total Bookings</p>
              <p className="text-lg font-bold">{data?.totalBookings ?? '—'}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950">
              <DollarSign className="h-5 w-5 text-amber-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Monthly Commission</p>
              <p className="text-lg font-bold">{data ? formatNPR(data.totalCommission) : '—'}</p>
            </div>
          </div>
        </Card>
      </div>

      {/* Channel Cards (Visual Overview) */}
      {isError ? (
        <ErrorState
          message={(error as Error)?.message}
          onRetry={() => void handleRefresh()}
          retryLabel="Retry"
        />
      ) : (
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {isLoading
          ? <LoadingState variant="cards" count={10} className="gap-2 p-0 xl:grid-cols-5" />
          : data?.channels?.length === 0 ? (
            <div className="sm:col-span-2 lg:col-span-3 xl:col-span-5">
              <EmptyState
                icon={Globe}
                title="No channels connected"
                description="Connect OTAs and direct booking channels to start receiving reservations from multiple sources."
              />
            </div>
          ) : data?.channels?.map((channel: Channel) => (
              <Card key={channel.id} className={cn(
                'p-4 transition-all hover:shadow-md',
                channel.status === 'connected' && 'border border-green-200 dark:border-green-900',
                channel.status === 'disconnected' && 'border border-red-200 dark:border-red-900 opacity-70',
              )}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className={cn(
                      'flex h-10 w-10 items-center justify-center rounded-lg text-lg font-bold',
                      channel.type === 'OTA' ? 'bg-blue-100 dark:bg-blue-950 text-blue-600'
                      : channel.type === 'Direct' ? 'bg-green-100 dark:bg-green-950 text-green-600'
                      : channel.type === 'Corporate' ? 'bg-purple-100 dark:bg-purple-950 text-purple-600'
                      : 'bg-amber-100 dark:bg-amber-950 text-amber-600'
                    )}>
                      {channel.logo}
                    </div>
                    <div>
                      <p className="font-medium text-sm">{channel.name}</p>
                      <p className="text-xs text-muted-foreground">{channel.type}</p>
                    </div>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <Badge variant="outline" className={cn(
                    'text-[10px]',
                    channel.status === 'connected' && 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300',
                    channel.status === 'disconnected' && 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300',
                    channel.status === 'active' && 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-300',
                  )}>
                    {channel.status === 'connected' && <RefreshCw className="h-2.5 w-2.5 mr-0.5" />}
                    {channel.status}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {channel.totalBookings} bookings
                  </span>
                </div>
                {channel.lastSync && (
                  <p className="mt-2 text-[10px] text-muted-foreground">
                    Last sync: {new Date(channel.lastSync).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                  </p>
                )}
              </Card>
            ))
        }
      </div>
      )}

      {/* Detailed Table */}
      {!isError && (
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Channel Details</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="max-h-[300px]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                <TableRow>
                  <TableHead>Channel</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-center">Bookings</TableHead>
                  <TableHead className="text-right">Commission</TableHead>
                  <TableHead className="hidden md:table-cell">Mapping</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-4">
                      <LoadingState variant="table" rows={6} columns={5} />
                    </TableCell>
                  </TableRow>
                ) : data?.channels?.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="p-0">
                      <EmptyState
                        size="sm"
                        icon={Globe}
                        title="No channels connected"
                        description="Connect OTAs and direct booking channels to start receiving reservations from multiple sources."
                      />
                    </TableCell>
                  </TableRow>
                ) : data?.channels?.map((channel: Channel) => (
                  <TableRow key={channel.id}>
                    <TableCell className="font-medium">{channel.name}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="capitalize text-xs">{channel.type}</Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={cn(
                        channel.status === 'connected' && 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300',
                        channel.status === 'disconnected' && 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300',
                        channel.status === 'active' && 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-300',
                      )}>
                        {channel.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-center font-medium">{channel.totalBookings}</TableCell>
                    <TableCell className="text-right">
                      {channel.monthlyCommission > 0 ? formatNPR(channel.monthlyCommission) : '—'}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <Badge variant="outline" className={cn(
                        channel.mappingStatus === 'complete' && 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300',
                        channel.mappingStatus === 'incomplete' && 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300',
                        'text-xs'
                      )}>
                        {channel.mappingStatus === 'complete' ? 'Complete' : channel.mappingStatus === 'incomplete' ? 'Incomplete' : 'N/A'}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>
      )}
    </div>
  )
}
