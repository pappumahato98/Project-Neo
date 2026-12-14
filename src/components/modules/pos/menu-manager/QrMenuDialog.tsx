'use client'

/**
 * QrMenuDialog — QR digital menu console.
 *
 * Per-menu QR code (rendered from the backend's qrSvg), the public guest
 * URL with a copy button, and "Open preview" which launches the phone
 * frame (DigitalMenuDialog) on the exact slug a guest would scan.
 */

import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Check, Copy, ExternalLink, Link2, QrCode } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import type { MenuDTO } from '@/lib/pos-admin-types'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { EmptyState, ErrorState } from '@/components/shared/states'
import { DigitalMenuDialog } from './DigitalMenuDialog'

interface QrResponse {
  url: string
  qrSvg: string
  menu: {
    name: string
    type: string
    description: string | null
    outletName: string | null
    currency: string
    categories: { name: string; items: unknown[] }[]
  }
}

export function QrMenuDialog({
  open,
  onOpenChange,
  menus,
  initialMenuId,
  pid,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  menus: MenuDTO[]
  initialMenuId: string | null
  pid: string | undefined
}) {
  const [menuId, setMenuId] = React.useState(initialMenuId ?? menus[0]?.id ?? '')
  const [copied, setCopied] = React.useState(false)
  const [previewOpen, setPreviewOpen] = React.useState(false)

  React.useEffect(() => {
    if (open) {
      setMenuId(initialMenuId ?? menus[0]?.id ?? '')
      setCopied(false)
    }
  }, [open, initialMenuId, menus])

  const query = useQuery({
    queryKey: ['pos', pid, 'menu-manager', 'qr', menuId],
    queryFn: () => apiFetch<QrResponse>(`/api/pos/menu/qr?menuId=${encodeURIComponent(menuId)}`),
    enabled: open && !!pid && !!menuId,
    staleTime: 30_000,
    retry: false,
  })

  const slug = query.data ? query.data.url.split('?menu=')[1] ?? null : null
  const sectionCount = query.data?.menu.categories.length ?? 0
  const itemCount = query.data?.menu.categories.reduce((n, c) => n + c.items.length, 0) ?? 0

  async function copyUrl() {
    if (!query.data) return
    try {
      await navigator.clipboard.writeText(query.data.url)
      setCopied(true)
      toast.success('Guest link copied')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('Could not copy — long-press the link instead')
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <QrCode className="size-4 text-amber-600" /> QR digital menu
            </DialogTitle>
            <DialogDescription>
              Print this code for tables — guests scan and see the live menu, no app needed.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Select value={menuId} onValueChange={setMenuId}>
                <SelectTrigger className="h-9 flex-1 text-xs" aria-label="Menu">
                  <SelectValue placeholder="Pick a menu" />
                </SelectTrigger>
                <SelectContent>
                  {menus.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name} · {m.outletName ?? 'Property-wide'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {query.isLoading ? (
              <div className="flex flex-col items-center gap-3 py-4" aria-busy="true">
                <Skeleton className="size-52 rounded-2xl" />
                <Skeleton className="h-4 w-64" />
              </div>
            ) : query.isError ? (
              <ErrorState
                message={(query.error as Error)?.message}
                onRetry={() => void query.refetch()}
                retryLabel="Retry"
              />
            ) : query.data ? (
              <>
                <div className="flex justify-center">
                  <div className="rounded-2xl bg-white p-4 shadow-inner ring-1 ring-border">
                    <div
                      className="size-52 [&>svg]:h-full [&>svg]:w-full"
                      // Backend-generated QR svg markup (qrcode package)
                      dangerouslySetInnerHTML={{ __html: query.data.qrSvg }}
                      role="img"
                      aria-label={`QR code for ${query.data.menu.name}`}
                    />
                  </div>
                </div>

                <div className="rounded-xl bg-muted/50 p-2.5">
                  <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <Link2 className="size-3" /> Guest link
                  </p>
                  <div className="mt-1 flex items-center gap-1.5">
                    <code className="min-w-0 flex-1 truncate rounded-md bg-background px-2 py-1.5 text-[11px]">
                      {query.data.url}
                    </code>
                    <Button size="sm" variant="outline" className="h-8 gap-1 text-xs" onClick={() => void copyUrl()}>
                      {copied ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
                      {copied ? 'Copied' : 'Copy'}
                    </Button>
                  </div>
                </div>

                <Separator />

                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold">{query.data.menu.name}</p>
                    <p className="text-[10.5px] text-muted-foreground">
                      {query.data.menu.outletName ?? 'Property-wide'} · {sectionCount} section{sectionCount === 1 ? '' : 's'} · {itemCount} live item{itemCount === 1 ? '' : 's'}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    className="h-8 gap-1.5 text-xs"
                    onClick={() => setPreviewOpen(true)}
                    disabled={!slug}
                  >
                    <ExternalLink className="size-3.5" /> Open preview
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1.5 text-xs"
                    onClick={() => {
                      if (query.data?.qrSvg) {
                        const blob = new Blob([query.data.qrSvg], { type: 'image/svg+xml' })
                        const href = URL.createObjectURL(blob)
                        const a = document.createElement('a')
                        a.href = href
                        a.download = `qr-${slug ?? 'menu'}.svg`
                        a.click()
                        URL.revokeObjectURL(href)
                      }
                    }}
                  >
                    Download SVG
                  </Button>
                </div>
              </>
            ) : (
              <EmptyState size="sm" icon={QrCode} title="Pick a menu" description="Choose a menu to generate its QR code." />
            )}
          </div>
        </DialogContent>
      </Dialog>

      {slug ? (
        <DigitalMenuDialog open={previewOpen} onOpenChange={setPreviewOpen} slug={slug} />
      ) : null}
    </>
  )
}
