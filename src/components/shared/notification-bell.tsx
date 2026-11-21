'use client'

import * as React from 'react'
import {
  Bell, CheckCheck, Trash2,
  Radio, Wifi, WifiOff,
  LogIn, BedDouble, CreditCard,
  Wrench, AlertTriangle,
  ClipboardList, Shield, Package,
  Megaphone, Pin, ExternalLink,
} from 'lucide-react'

import { cn } from '@/lib/utils'
import { useNotificationStore, formatRelativeTime, getSeverityDotClass } from '@/lib/realtime-notifications'
import { useNavigationStore } from '@/lib/store'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import type { NotificationCategory } from '@/lib/realtime-notifications'

// ─── Category icon map ─────────────────────────────────────────────

const categoryIconMap: Record<NotificationCategory, React.ReactNode> = {
  room: <BedDouble className="size-3.5" />,
  reservation: <LogIn className="size-3.5" />,
  payment: <CreditCard className="size-3.5" />,
  housekeeping: <ClipboardList className="size-3.5" />,
  maintenance: <Wrench className="size-3.5" />,
  inventory: <Package className="size-3.5" />,
  security: <Shield className="size-3.5" />,
  activity: <AlertTriangle className="size-3.5" />,
  system: <Radio className="size-3.5" />,
}

// ─── Broadcast type ────────────────────────────────────────────────

interface Broadcast {
  id: string
  title: string
  message: string
  category: string
  department: string | null
  pinned: boolean
  active: boolean
  createdAt: string
  expiresAt: string | null
  createdBy: string
}

// ─── Realtime Status Indicator ────────────────────────────────────

function RealtimeStatusIndicator() {
  const isConnected = useNotificationStore((s) => s.isConnected)

  return (
    <div className="flex items-center gap-1.5 text-[10px]">
      {isConnected ? (
        <>
          <Wifi className="size-3 text-emerald-500" />
          <span className="text-emerald-600 dark:text-emerald-400">Live</span>
        </>
      ) : (
        <>
          <WifiOff className="size-3 text-muted-foreground" />
          <span className="text-muted-foreground">Offline</span>
        </>
      )}
    </div>
  )
}

// ─── Empty State ──────────────────────────────────────────────────

function EmptyNotifications() {
  return (
    <div className="flex flex-col items-center justify-center py-8 px-4 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-muted mb-3">
        <Bell className="size-5 text-muted-foreground" />
      </div>
      <p className="text-sm font-medium text-muted-foreground">No notifications</p>
      <p className="text-xs text-muted-foreground mt-1">
        Real-time updates will appear here
      </p>
    </div>
  )
}

function EmptyBroadcasts() {
  return (
    <div className="flex flex-col items-center justify-center py-8 px-4 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-muted mb-3">
        <Megaphone className="size-5 text-muted-foreground" />
      </div>
      <p className="text-sm font-medium text-muted-foreground">No broadcasts</p>
      <p className="text-xs text-muted-foreground mt-1">
        System announcements will appear here
      </p>
    </div>
  )
}

// ─── Broadcast List ────────────────────────────────────────────────

function BroadcastList() {
  const [broadcasts, setBroadcasts] = React.useState<Broadcast[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState(false)

  React.useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(false)
    apiFetch('/api/staff/announcements?active=true')
      .then((data: any) => {
        if (!cancelled) {
          setBroadcasts(data?.announcements ?? [])
          setLoading(false)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError(true)
          setLoading(false)
        }
      })
    return () => { cancelled = true }
  }, [])

  if (loading) {
    return (
      <div className="p-4 space-y-3">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center py-8 px-4 text-center">
        <AlertTriangle className="size-5 text-amber-500 mb-2" />
        <p className="text-xs text-muted-foreground">Failed to load broadcasts</p>
      </div>
    )
  }

  if (broadcasts.length === 0) {
    return <EmptyBroadcasts />
  }

  return (
    <ScrollArea className="max-h-72">
      <DropdownMenuGroup>
        {broadcasts.map((b) => (
          <DropdownMenuItem
            key={b.id}
            className="flex flex-col items-start gap-1.5 p-3 cursor-default"
            onSelect={(e) => e.preventDefault()}
          >
            <div className="flex items-center gap-2 w-full">
              {b.pinned && <Pin className="size-3 text-amber-500 shrink-0" />}
              <Megaphone className="size-3.5 text-teal-500 shrink-0" />
              <span className="text-sm leading-tight flex-1 truncate font-medium">
                {b.title}
              </span>
              {b.category && (
                <Badge variant="secondary" className="text-[9px] h-4 px-1 shrink-0">
                  {b.category}
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed pl-6 line-clamp-2">
              {b.message}
            </p>
            <div className="flex items-center gap-2 text-[10px] text-muted-foreground/70 pl-6">
              <span>{formatRelativeTime(b.createdAt)}</span>
              {b.createdBy && <span>· by {b.createdBy}</span>}
            </div>
          </DropdownMenuItem>
        ))}
      </DropdownMenuGroup>
    </ScrollArea>
  )
}

// ─── Notification Bell ────────────────────────────────────────────

export function NotificationBell() {
  const [open, setOpen] = React.useState(false)
  const [activeTab, setActiveTab] = React.useState('notifications')
  const { notifications, unreadCount, isConnected, markAsRead, markAllAsRead, clearNotification, clearAll, hydrateFromHub } =
    useNotificationStore()
  const { navigateTo } = useNavigationStore()

  // ── MICROSERVICES: hydrate the feed from the notification hub's
  // server-side history (port 3005 via /api/notifications) once on
  // mount — the feed then continues LIVE through the `notification:new`
  // socket event (use-module-sync-realtime). Survives page refreshes;
  // degrades to the in-memory store when the hub is down. ──
  const hydratedRef = React.useRef(false)
  React.useEffect(() => {
    if (hydratedRef.current) return
    hydratedRef.current = true
    let cancelled = false
    apiFetch('/api/notifications?limit=40')
      .then((data: {
        notifications?: {
          id: string
          category: NotificationCategory
          severity: 'info' | 'success' | 'warning' | 'error'
          title: string
          description: string
          action?: { module: string; subModule?: string; contextId?: string }
          read: boolean
          createdAt: string
        }[]
      }) => {
        if (cancelled || !data?.notifications?.length) return
        hydrateFromHub(
          data.notifications.map((n) => ({
            id: n.id,
            category: n.category,
            severity: n.severity,
            title: n.title,
            description: n.description,
            action: n.action,
            read: n.read,
            timestamp: n.createdAt,
          })),
        )
      })
      .catch(() => {
        /* hub down — the bell keeps its live in-memory feed */
      })
    return () => { cancelled = true }
  }, [hydrateFromHub])

  const displayCount = unreadCount > 99 ? '99+' : unreadCount

  const handleNotificationClick = (id: string, action?: { module: string; subModule?: string }) => {
    markAsRead(id)
    // sync read-state to the notification hub (fire-and-forget) so it
    // survives refreshes across this user's devices
    void apiFetch('/api/notifications', {
      method: 'POST',
      body: JSON.stringify({ op: 'read', ids: [id] }),
    }).catch(() => {})
    if (action) {
      navigateTo(action.module, action.subModule)
      setOpen(false)
    }
  }

  const handleMarkAllRead = () => {
    markAllAsRead()
    void apiFetch('/api/notifications', {
      method: 'POST',
      body: JSON.stringify({ op: 'read', ids: 'all' }),
    }).catch(() => {})
  }

  const handleViewAll = () => {
    // Navigate to profile module and dispatch event to switch to notifications tab
    navigateTo('profile')
    setOpen(false)
    // Delay to let the profile module mount before dispatching the tab switch
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('navigate:notifications'))
    }, 100)
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative size-8">
          <Bell className="size-4" />
          {unreadCount > 0 && (
            <span className={cn(
              'absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full text-[9px] font-bold text-white px-1',
              unreadCount > 5 ? 'bg-red-500' : 'bg-amber-500'
            )}>
              {displayCount}
            </span>
          )}
          {/* Connection indicator dot */}
          <span className={cn(
            'absolute bottom-0.5 right-0.5 flex size-2 rounded-full border border-background',
            isConnected ? 'bg-emerald-500' : 'bg-gray-400'
          )} />
          <span className="sr-only">Notifications ({unreadCount} unread)</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[calc(100vw-1rem)] sm:w-80 p-0">
        {/* Header */}
        <div className="flex items-center justify-between px-3 py-2.5">
          <div className="flex items-center gap-2">
            <Bell className="size-4 text-foreground" />
            <span className="text-sm font-semibold">Notifications</span>
            {unreadCount > 0 && (
              <Badge variant="secondary" className="text-[10px] h-5 px-1.5">
                {unreadCount} new
              </Badge>
            )}
          </div>
          <RealtimeStatusIndicator />
        </div>
        <DropdownMenuSeparator />

        {/* Tabs: Notifications / Broadcast */}
        <div className="px-2 pt-1">
          <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
            <TabsList className="w-full h-8 p-0">
              <TabsTrigger value="notifications" className="flex-1 text-xs h-7 gap-1">
                Notifications
                {unreadCount > 0 && (
                  <span className="inline-flex items-center justify-center h-4 min-w-4 rounded-full bg-primary text-primary-foreground text-[9px] font-bold px-1">
                    {unreadCount}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="broadcast" className="flex-1 text-xs h-7 gap-1">
                <Megaphone className="size-3" />
                Broadcast
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        {/* Notification tab content */}
        {activeTab === 'notifications' && (
          <>
            {/* Action bar */}
            {notifications.length > 0 && (
              <div className="flex items-center justify-between px-3 py-1.5 bg-muted/30">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs gap-1"
                  onClick={handleMarkAllRead}
                >
                  <CheckCheck className="size-3" />
                  Mark all read
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs gap-1 text-muted-foreground"
                  onClick={clearAll}
                >
                  <Trash2 className="size-3" />
                  Clear all
                </Button>
              </div>
            )}

            {/* Notification list */}
            {notifications.length === 0 ? (
              <EmptyNotifications />
            ) : (
              <ScrollArea className="max-h-72">
                <DropdownMenuGroup>
                  {notifications.slice(0, 20).map((notif) => (
                    <DropdownMenuItem
                      key={notif.id}
                      className={cn(
                        'flex flex-col items-start gap-1.5 p-3 cursor-pointer transition-colors',
                        !notif.read && 'bg-primary/5'
                      )}
                      onClick={() => handleNotificationClick(notif.id, notif.action)}
                    >
                      <div className="flex items-center gap-2 w-full">
                        {/* Category dot + severity indicator */}
                        <span className={cn(
                          'flex h-2 w-2 rounded-full shrink-0',
                          getSeverityDotClass(notif.severity)
                        )} />
                        {/* Category icon */}
                        <span className="text-muted-foreground shrink-0">
                          {categoryIconMap[notif.category]}
                        </span>
                        {/* Title */}
                        <span className={cn(
                          'text-sm leading-tight flex-1 truncate',
                          !notif.read ? 'font-medium' : 'font-normal'
                        )}>
                          {notif.title}
                        </span>
                        {/* Unread indicator */}
                        {!notif.read && (
                          <span className="flex h-2 w-2 rounded-full bg-primary shrink-0" />
                        )}
                      </div>
                      {/* Description */}
                      {notif.description && (
                        <p className="text-xs text-muted-foreground leading-relaxed pl-6 line-clamp-2">
                          {notif.description}
                        </p>
                      )}
                      {/* Timestamp */}
                      <span className="text-[10px] text-muted-foreground/70 pl-6">
                        {formatRelativeTime(notif.timestamp)}
                      </span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </ScrollArea>
            )}
          </>
        )}

        {/* Broadcast tab content */}
        {activeTab === 'broadcast' && <BroadcastList />}

        {/* Footer: View All */}
        <DropdownMenuSeparator />
        <div className="px-2 py-1.5">
          <Button
            variant="ghost"
            className="w-full text-xs gap-1.5 h-8"
            onClick={handleViewAll}
          >
            <ExternalLink className="size-3" />
            View All Notifications
          </Button>
        </div>

        {/* Realtime branding footer */}
        <div className="px-3 py-2 bg-muted/20">
          <div className="flex items-center justify-center gap-1.5">
            <Radio className={cn('size-3', isConnected ? 'text-emerald-500' : 'text-muted-foreground')} />
            <span className="text-[10px] text-muted-foreground">
              {isConnected ? 'Realtime connected' : 'Waiting for connection...'}
            </span>
          </div>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// ─── Live Activity Feed (for Dashboard sidebar) ──────────────────

export function LiveActivityFeed({ maxHeight = 'max-h-96' }: { maxHeight?: string }) {
  const notifications = useNotificationStore((s) => s.notifications)
  const isConnected = useNotificationStore((s) => s.isConnected)

  const recentNotifications = notifications.slice(0, 15)

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold">Live Activity</h3>
          <span className={cn(
            'flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium',
            isConnected
              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-300'
              : 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400'
          )}>
            <span className={cn(
              'h-1.5 w-1.5 rounded-full',
              isConnected ? 'bg-emerald-500 animate-pulse' : 'bg-gray-400'
            )} />
            {isConnected ? 'LIVE' : 'OFFLINE'}
          </span>
        </div>
      </div>

      {/* Feed */}
      {recentNotifications.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-8 text-center">
          <Radio className="size-8 text-muted-foreground/30 mb-2" />
          <p className="text-xs text-muted-foreground">
            Waiting for realtime events...
          </p>
        </div>
      ) : (
        <div className={cn('space-y-1 overflow-y-auto', maxHeight)}>
          {recentNotifications.map((notif) => (
            <div
              key={notif.id}
              className={cn(
                'flex items-start gap-2.5 rounded-lg px-3 py-2 transition-colors text-left',
                !notif.read ? 'bg-primary/5' : 'hover:bg-muted/50'
              )}
            >
              {/* Severity dot */}
              <span className={cn(
                'flex h-2 w-2 rounded-full mt-1.5 shrink-0',
                getSeverityDotClass(notif.severity)
              )} />
              {/* Icon */}
              <span className="text-muted-foreground mt-0.5 shrink-0">
                {categoryIconMap[notif.category]}
              </span>
              {/* Content */}
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium leading-tight truncate">
                  {notif.title}
                </p>
                {notif.description && (
                  <p className="text-[11px] text-muted-foreground leading-tight truncate mt-0.5">
                    {notif.description}
                  </p>
                )}
                <p className="text-[10px] text-muted-foreground/60 mt-0.5">
                  {formatRelativeTime(notif.timestamp)}
                </p>
              </div>
              {/* Category badge */}
              <span className="text-[9px] text-muted-foreground/60 shrink-0">
                {notif.category}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
