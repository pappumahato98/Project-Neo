'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  ToggleLeft, ToggleRight, Tags, Search, Info, FlaskConical,
  GitBranch, Save, RefreshCw,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, LoadingState, NoResultsState } from '@/components/shared/states'

interface FeatureFlag {
  id: string; key: string; name: string; description: string | null
  enabled: boolean; category: string; defaultValue: boolean; createdAt: string; updatedAt: string
}

interface FlagsData {
  flags: FeatureFlag[]; categories: string[]; total: number; enabled: number
}

const CATEGORY_COLORS: Record<string, { text: string; bg: string; badge: string }> = {
  general: { text: 'text-slate-600', bg: 'bg-slate-100 dark:bg-slate-900/30', badge: 'bg-slate-100 text-slate-700 dark:bg-slate-900/30 dark:text-slate-300' },
  front_desk: { text: 'text-teal-600', bg: 'bg-teal-100 dark:bg-teal-900/30', badge: 'bg-teal-100 text-teal-700 dark:bg-teal-900/30 dark:text-teal-300' },
  pos: { text: 'text-orange-600', bg: 'bg-orange-100 dark:bg-orange-900/30', badge: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300' },
  accounting: { text: 'text-violet-600', bg: 'bg-violet-100 dark:bg-violet-900/30', badge: 'bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300' },
  integrations: { text: 'text-sky-600', bg: 'bg-sky-100 dark:bg-sky-900/30', badge: 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300' },
  revenue: { text: 'text-emerald-600', bg: 'bg-emerald-100 dark:bg-emerald-900/30', badge: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' },
  crm: { text: 'text-rose-600', bg: 'bg-rose-100 dark:bg-rose-900/30', badge: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300' },
  operations: { text: 'text-amber-600', bg: 'bg-amber-100 dark:bg-amber-900/30', badge: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300' },
  inventory: { text: 'text-cyan-600', bg: 'bg-cyan-100 dark:bg-cyan-900/30', badge: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-300' },
}

const CATEGORY_LABELS: Record<string, string> = {
  general: 'General', front_desk: 'Front Desk', pos: 'POS', accounting: 'Accounting',
  integrations: 'Integrations', revenue: 'Revenue', crm: 'CRM', operations: 'Operations', inventory: 'Inventory',
}

export function FeatureFlagsView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const qc = useQueryClient()
  const [search, setSearch] = useState('')
  const [activeCategory, setActiveCategory] = useState<string>('all')

  const { data, isLoading } = useQuery({
    queryKey: ['admin', pid, 'feature-flags'],
    queryFn: () => apiFetch<FlagsData>('/api/admin/feature-flags'),
    retry: 1,
  })

  const toggleFlag = useMutation({
    mutationFn: ({ key, enabled }: { key: string; enabled: boolean }) =>
      apiFetch('/api/admin/feature-flags', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, enabled }),
      }),
    // Optimistic update for instant UI feedback
    onMutate: async ({ key, enabled }) => {
      await qc.cancelQueries({ queryKey: ['admin', pid, 'feature-flags'] })
      const previous = qc.getQueryData<FlagsData>(['admin', 'feature-flags'])
      if (previous) {
        qc.setQueryData<FlagsData>(['admin', 'feature-flags'], {
          ...previous,
          flags: previous.flags.map(f => f.key === key ? { ...f, enabled } : f),
          enabled: previous.flags.filter(f => f.key === key ? enabled : f.enabled).length,
        })
      }
      return { previous }
    },
    onSuccess: (_data, { key, enabled }) => {
      toast.success(`${key} ${enabled ? 'enabled' : 'disabled'}`)
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) qc.setQueryData(['admin', 'feature-flags'], context.previous)
      toast.error('Failed to update feature flag')
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['admin', pid, 'feature-flags'] }),
  })

  const filteredFlags = data?.flags.filter(f => {
    const matchSearch = !search || f.name.toLowerCase().includes(search.toLowerCase()) || f.key.toLowerCase().includes(search.toLowerCase())
    const matchCategory = activeCategory === 'all' || f.category === activeCategory
    return matchSearch && matchCategory
  }) ?? []

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-amber-100 dark:bg-amber-900/30">
          <ToggleLeft className="size-5 text-amber-600" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Feature Flags</h1>
          <p className="text-sm text-muted-foreground">Toggle features and control rollouts</p>
        </div>
      </div>

      {/* Stats */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Total Flags</p>
            {isLoading ? <Skeleton className="mt-1 h-6 w-12" /> : <p className="text-2xl font-bold">{data?.total ?? 0}</p>}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Enabled</p>
            {isLoading ? <Skeleton className="mt-1 h-6 w-12" /> : <p className="text-2xl font-bold text-emerald-600">{data?.enabled ?? 0}</p>}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Disabled</p>
            {isLoading ? <Skeleton className="mt-1 h-6 w-12" /> : <p className="text-2xl font-bold text-red-600">{(data?.total ?? 0) - (data?.enabled ?? 0)}</p>}
          </CardContent>
        </Card>
      </div>

      {/* Search & Filter */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="Search flags..." value={search} onChange={e => setSearch(e.target.value)} className="pl-9" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant={activeCategory === 'all' ? 'default' : 'outline'} size="sm" onClick={() => setActiveCategory('all')}>All</Button>
          {data?.categories.map(cat => (
            <Button key={cat} variant={activeCategory === cat ? 'default' : 'outline'} size="sm" onClick={() => setActiveCategory(cat)}>
              {CATEGORY_LABELS[cat] ?? cat}
            </Button>
          ))}
        </div>
      </div>

      {/* Flags Grid */}
      {isLoading ? (
        <LoadingState variant="cards" count={9} />
      ) : filteredFlags.length === 0 ? (
        (search || activeCategory !== 'all') ? (
          <NoResultsState
            query={search || undefined}
            searchLabel="feature flags"
            filterNote={activeCategory !== 'all' ? `Category: ${CATEGORY_LABELS[activeCategory] ?? activeCategory}` : undefined}
            onClear={() => {
              setSearch('')
              setActiveCategory('all')
            }}
          />
        ) : (
          <EmptyState
            icon={ToggleRight}
            title="No feature flags"
            description="Feature flags will appear here once they are defined for this property."
          />
        )
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredFlags.map(flag => {
            const colors = CATEGORY_COLORS[flag.category] ?? CATEGORY_COLORS.general
            return (
              <Card key={flag.id} className={cn('transition-colors', flag.enabled ? 'border-l-4 border-l-emerald-400' : 'border-l-4 border-l-slate-200')}>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold truncate">{flag.name}</p>
                      </div>
                      <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">{flag.key}</p>
                      {flag.description && (
                        <p className="mt-1 text-xs text-muted-foreground line-clamp-2">{flag.description}</p>
                      )}
                    </div>
                    <Switch
                      checked={flag.enabled}
                      onCheckedChange={(enabled) => toggleFlag.mutate({ key: flag.key, enabled })}
                    />
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    <Badge className={cn('text-[10px]', colors.badge)}>
                      {CATEGORY_LABELS[flag.category] ?? flag.category}
                    </Badge>
                    {flag.defaultValue && (
                      <Badge variant="outline" className="text-[10px]">default: on</Badge>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
