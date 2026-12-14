'use client'

/**
 * DigitalMenuDialog — the guest's phone.
 *
 * A 390×744 phone frame previewing the PUBLIC digital menu exactly as a
 * guest sees it after scanning the table QR (fetches /api/pos/menu/qr?slug=
 * which is unauthenticated). Used app-wide: the menu manager's QR dialog
 * opens it, and anything else can too.
 *
 * Props: { open, onOpenChange, slug } — slug is the menu's qrSlug.
 */

import { useQuery } from '@tanstack/react-query'
import { Flame, Leaf, Sparkles, UtensilsCrossed, Wifi } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { cn } from '@/lib/utils'
import { formatNPR } from '@/lib/nepal-standards'
import type { DigitalMenuResponse, DigitalMenuItemDTO } from '@/lib/pos-admin-types'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/shared/states'

function dietaryLabel(value: string): string {
  const map: Record<string, string> = {
    vegetarian: 'Vegetarian',
    vegan: 'Vegan',
    gluten_free: 'Gluten-free',
    dairy_free: 'Dairy-free',
    nut_free: 'Nut-free',
    halal: 'Halal',
    jain: 'Jain',
    keto: 'Keto',
  }
  return map[value] ?? value
}

function SpicePips({ level }: { level: number }) {
  if (level <= 0) return null
  return (
    <span
      className="inline-flex items-center gap-0.5 text-rose-600"
      aria-label={`Spice level ${level} of 3`}
      title={`Spice level ${level}/3`}
    >
      {Array.from({ length: level }).map((_, i) => (
        <Flame key={i} className="size-3" aria-hidden />
      ))}
    </span>
  )
}

function DigitalItemCard({ item }: { item: DigitalMenuItemDTO }) {
  const soldOut = item.isSoldOut || !item.available
  return (
    <article
      className={cn(
        'overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-stone-200/70 transition-shadow hover:shadow-md',
        soldOut && 'opacity-70',
      )}
    >
      {item.imageUrl ? (
        <div className="relative h-28 w-full overflow-hidden bg-stone-100">
          <img
            src={item.imageUrl}
            alt={item.name}
            className={cn('h-full w-full object-cover', soldOut && 'grayscale')}
            loading="lazy"
          />
        </div>
      ) : null}
      <div className="space-y-1.5 p-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h4 className={cn('truncate text-[15px] font-semibold text-stone-900', soldOut && 'line-through decoration-stone-400')}>
              {item.name}
            </h4>
            {item.nameNp ? <p className="truncate text-xs text-stone-500">{item.nameNp}</p> : null}
          </div>
          <p className="shrink-0 text-[15px] font-bold text-amber-700">
            {formatNPR(item.price, { noSuffix: true })}
          </p>
        </div>
        {item.description ? (
          <p className="line-clamp-2 text-[12.5px] leading-snug text-stone-600">{item.description}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <SpicePips level={item.spiceLevel} />
          {item.dietary.slice(0, 3).map((d) => (
            <span
              key={d}
              className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 ring-1 ring-emerald-200"
            >
              <Leaf className="size-2.5" aria-hidden />
              {dietaryLabel(d)}
            </span>
          ))}
          {item.isCombo ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium text-amber-700 ring-1 ring-amber-200">
              <Sparkles className="size-2.5" aria-hidden />
              Combo
            </span>
          ) : null}
          {soldOut ? (
            <span className="ml-auto rounded-full bg-stone-900 px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-white">
              Sold out
            </span>
          ) : null}
        </div>
      </div>
    </article>
  )
}

function FrameSkeleton() {
  return (
    <div className="space-y-4 p-5" aria-busy="true">
      <div className="space-y-2 pt-2">
        <Skeleton className="mx-auto h-5 w-48" />
        <Skeleton className="mx-auto h-3 w-28" />
      </div>
      {Array.from({ length: 4 }).map((_, s) => (
        <div key={s} className="space-y-3">
          <Skeleton className="h-4 w-32" />
          {Array.from({ length: 2 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full rounded-2xl" />
          ))}
        </div>
      ))}
    </div>
  )
}

export function DigitalMenuDialog({
  open,
  onOpenChange,
  slug,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  slug: string | null
}) {
  const query = useQuery({
    queryKey: ['pos', 'menu-manager', 'digital-menu', slug],
    queryFn: () => apiFetch<DigitalMenuResponse>(`/api/pos/menu/qr?slug=${encodeURIComponent(slug ?? '')}`),
    enabled: open && !!slug,
    staleTime: 10_000,
    retry: false,
  })

  const data = query.data
  const totalItems = data?.categories.reduce((sum, c) => sum + c.items.length, 0) ?? 0
  const missingSlug = open && !slug

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[95dvh] overflow-y-auto border-none bg-transparent p-0 shadow-none sm:max-w-[430px]">
        <DialogHeader className="sr-only">
          <DialogTitle>Digital menu preview</DialogTitle>
          <DialogDescription>
            The public menu guests see after scanning the QR code.
          </DialogDescription>
        </DialogHeader>

        {/* phone bezel */}
        <div className="mx-auto w-[392px] max-w-full">
          <div className="rounded-[2.9rem] border border-stone-300/80 bg-stone-950 p-2.5 shadow-2xl">
            <div className="relative flex h-[744px] max-h-[calc(100dvh-9rem)] flex-col overflow-hidden rounded-[2.35rem] bg-[#faf6f0]">
              {/* status bar */}
              <div className="relative z-20 flex shrink-0 items-center justify-between bg-stone-900 px-6 pb-1.5 pt-2.5 text-[10px] font-medium text-stone-300">
                <span>9:41</span>
                <span className="absolute left-1/2 top-1.5 h-4 w-20 -translate-x-1/2 rounded-full bg-stone-900 ring-1 ring-stone-700" aria-hidden />
                <span className="inline-flex items-center gap-1">
                  <Wifi className="size-3" aria-hidden /> QR menu
                </span>
              </div>

              {/* header */}
              <div className="relative shrink-0 bg-gradient-to-br from-stone-900 via-stone-900 to-amber-950/60 px-5 pb-6 pt-4 text-white">
                <div className="pointer-events-none absolute -right-6 -top-8 opacity-10" aria-hidden>
                  <UtensilsCrossed className="size-32" strokeWidth={1} />
                </div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-amber-400/90">
                  {data ? data.menu.type.toUpperCase() : 'Menu'}
                </p>
                <h3 className="mt-1 text-xl font-bold leading-tight">
                  {data ? data.menu.name : missingSlug ? 'Menu' : <span className="inline-block h-6 w-40 animate-pulse rounded bg-white/15" />}
                </h3>
                <p className="mt-0.5 text-xs text-stone-300">
                  {data?.outletName ?? (missingSlug ? '' : '…')}
                </p>
                {data?.menu.description ? (
                  <p className="mt-2 line-clamp-2 text-[12px] leading-snug text-stone-300/90">
                    {data.menu.description}
                  </p>
                ) : null}
                {data && totalItems > 0 ? (
                  <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-medium text-amber-200 ring-1 ring-white/15">
                    {totalItems} item{totalItems === 1 ? '' : 's'} · {data.categories.length} section{data.categories.length === 1 ? '' : 's'}
                  </p>
                ) : null}
              </div>

              {/* sections */}
              <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-5">
                {missingSlug ? (
                  <div className="p-4">
                    <EmptyState
                      size="sm"
                      icon={UtensilsCrossed}
                      title="No menu selected"
                      description="Open this preview from a menu's QR code to see the guest experience."
                    />
                  </div>
                ) : query.isLoading ? (
                  <FrameSkeleton />
                ) : query.isError ? (
                  <div className="p-4">
                    <ErrorState
                      message={(query.error as Error)?.message}
                      onRetry={() => void query.refetch()}
                      retryLabel="Reload menu"
                      className="w-full"
                    />
                  </div>
                ) : data && data.categories.length > 0 ? (
                  <div className="space-y-6">
                    {data.categories.map((section) => (
                      <section key={section.name} aria-label={section.name}>
                        <div className="mb-2.5 flex items-center gap-3 px-1">
                          <h4 className="text-[13px] font-bold uppercase tracking-[0.14em] text-stone-800">
                            {section.name}
                          </h4>
                          <span className="h-px flex-1 bg-stone-300/70" aria-hidden />
                        </div>
                        <div className="space-y-3">
                          {section.items.map((item) => (
                            <DigitalItemCard key={item.id} item={item} />
                          ))}
                        </div>
                      </section>
                    ))}
                    <p className="pt-1 text-center text-[10px] text-stone-400">
                      Prices in Nepalese Rupees · taxes as applicable
                    </p>
                  </div>
                ) : (
                  <div className="p-4">
                    <EmptyState
                      size="sm"
                      icon={UtensilsCrossed}
                      title="No items to show"
                      description="This menu has no orderable items yet — items appear here once published and available."
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
