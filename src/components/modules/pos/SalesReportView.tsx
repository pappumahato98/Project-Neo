'use client'

import * as React from 'react'
import { toast } from 'sonner'
import {
  Loader2, Wallet, TrendingUp, Receipt, Percent, BadgePercent, CalendarDays, Banknote,
  CreditCard, BedDouble, NotebookPen, Download,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useDailySales, downloadCsv, fmt, type DailySalesData } from './pos-data'
import { usePropertyStore } from '@/lib/store'

const PAYMENT_META: Record<string, { label: string; icon: React.ElementType; color: string }> = {
  cash: { label: 'Cash', icon: Banknote, color: 'bg-emerald-500' },
  card: { label: 'Card', icon: CreditCard, color: 'bg-teal-500' },
  wallet_bank: { label: 'Wallet / Bank', icon: Wallet, color: 'bg-cyan-500' },
  credit: { label: 'Credit', icon: NotebookPen, color: 'bg-amber-500' },
  room_charge: { label: 'Room Charge', icon: BedDouble, color: 'bg-violet-500' },
  other: { label: 'Other', icon: Receipt, color: 'bg-slate-400' },
  // legacy paymentStatus keys (pre-payment-ledger orders)
  paid_cash: { label: 'Cash', icon: Banknote, color: 'bg-emerald-500' },
  paid_card: { label: 'Card', icon: CreditCard, color: 'bg-teal-500' },
  refunded: { label: 'Refunded', icon: Receipt, color: 'bg-fuchsia-500' },
  unpaid: { label: 'Unpaid', icon: Wallet, color: 'bg-slate-400' },
}

function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function SalesReportView() {
  const { activeProperty } = usePropertyStore()
  const pid = activeProperty?.id
  const [date, setDate] = React.useState(today())
  const { data, isLoading } = useDailySales(pid, date)

  function exportReport() {
    if (!data) return
    const rows: (string | number | null | undefined)[][] = [
      ['Daily Sales Report', data.date],
      [],
      ['Gross sales', data.kpis.grossSales],
      ['Net revenue', data.kpis.netRevenue],
      ['VAT collected', data.kpis.vatCollected],
      ['Discounts', data.kpis.discounts],
      ['Orders', data.kpis.orderCount],
      ['Average ticket', data.kpis.averageTicket],
      [],
      ['Outlet', 'Orders', 'Revenue'],
      ...data.byOutlet.map((o) => [o.outletName, o.orders, o.revenue]),
      [],
      ['Payment method', 'Count', 'Amount'],
      ...data.byPayment.map((p) => [PAYMENT_META[p.method]?.label ?? p.method, p.count, p.amount]),
      [],
      ['Top item', 'Quantity', 'Revenue'],
      ...data.topItems.map((t) => [t.name, t.quantity, t.revenue]),
    ]
    downloadCsv(`pos-daily-sales-${data.date}.csv`, rows)
    toast.success(`Report for ${data.date} exported`)
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <CalendarDays className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="date"
            value={date}
            max={today()}
            onChange={(e) => setDate(e.target.value)}
            className="h-8 w-[170px] pl-8 text-xs"
          />
        </div>
        <div className="flex gap-1.5">
          {[1, 2, 3].map((d) => {
            const dt = new Date()
            dt.setDate(dt.getDate() - d)
            const iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
            return (
              <button
                key={iso}
                onClick={() => setDate(iso)}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-[11px] font-medium',
                  date === iso ? 'border-orange-400 bg-orange-500 text-white' : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                {dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
              </button>
            )
          })}
        </div>
        <Button variant="outline" size="sm" className="ml-auto gap-1.5" onClick={exportReport} disabled={!data}>
          <Download className="size-3.5" /> Export CSV
        </Button>
      </div>

      {isLoading || !data ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-muted-foreground">
          <Loader2 className="size-5 animate-spin" /> Crunching numbers for {date}…
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-3 pb-4">
            {/* KPI cards */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
              <Kpi icon={Wallet} label="Gross sales" value={fmt(data.kpis.grossSales)} accent="text-orange-600" />
              <Kpi icon={TrendingUp} label="Net revenue" value={fmt(data.kpis.netRevenue)} accent="text-emerald-600" />
              <Kpi icon={Percent} label="VAT collected" value={fmt(data.kpis.vatCollected)} accent="text-sky-600" />
              <Kpi icon={BadgePercent} label="Discounts" value={fmt(data.kpis.discounts)} accent="text-rose-600" />
              <Kpi icon={Receipt} label="Orders" value={String(data.kpis.orderCount)} accent="text-violet-600" />
              <Kpi icon={TrendingUp} label="Avg ticket" value={fmt(data.kpis.averageTicket)} accent="text-amber-600" />
            </div>

            <div className="grid gap-3 lg:grid-cols-2">
              {/* by outlet */}
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Revenue by outlet</CardTitle></CardHeader>
                <CardContent className="space-y-2.5">
                  {data.byOutlet.map((o) => {
                    const max = Math.max(...data.byOutlet.map((x) => x.revenue), 1)
                    return (
                      <div key={o.outletName}>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <span className="font-medium">{o.outletName} <span className="text-muted-foreground">· {o.orders} orders</span></span>
                          <span className="font-semibold">{fmt(o.revenue)}</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-muted">
                          <div className="h-full rounded-full bg-orange-500" style={{ width: `${(o.revenue / max) * 100}%` }} />
                        </div>
                      </div>
                    )
                  })}
                  {data.byOutlet.length === 0 && <Empty label="No sales recorded for this date" />}
                </CardContent>
              </Card>

              {/* payment mix */}
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Payment mix</CardTitle></CardHeader>
                <CardContent className="space-y-2">
                  {data.byPayment.map((p) => {
                    const meta = PAYMENT_META[p.method] ?? { label: p.method, icon: Wallet, color: 'bg-slate-400' }
                    const total = data.byPayment.reduce((s, x) => s + x.amount, 0) || 1
                    return (
                      <div key={p.method}>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <span className="flex items-center gap-1.5 font-medium">
                            <meta.icon className="size-3.5 text-muted-foreground" /> {meta.label}
                            <span className="text-muted-foreground">· {p.count}</span>
                          </span>
                          <span className="font-semibold">{fmt(p.amount)}</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-muted">
                          <div className={cn('h-full rounded-full', meta.color)} style={{ width: `${(p.amount / total) * 100}%` }} />
                        </div>
                      </div>
                    )
                  })}
                  {data.byPayment.length === 0 && <Empty label="No settled payments" />}
                </CardContent>
              </Card>

              {/* top items */}
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Top sellers</CardTitle></CardHeader>
                <CardContent className="space-y-1.5">
                  {data.topItems.map((t, i) => (
                    <div key={t.name} className="flex items-center gap-2 rounded-lg border border-border px-2.5 py-1.5 text-xs">
                      <span className={cn(
                        'flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold',
                        i === 0 ? 'bg-orange-500 text-white' : 'bg-muted text-muted-foreground',
                      )}>
                        {i + 1}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-medium">{t.name}</span>
                      <span className="text-muted-foreground">×{t.quantity}</span>
                      <span className="font-semibold">{fmt(t.revenue)}</span>
                    </div>
                  ))}
                  {data.topItems.length === 0 && <Empty label="No items sold" />}
                </CardContent>
              </Card>

              {/* hourly */}
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Sales by hour</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex h-36 items-end gap-1">
                    {Array.from({ length: 24 }, (_, h) => {
                      const bucket = data.hourly.find((x) => x.hour === h)
                      const revenue = bucket?.revenue ?? 0
                      const max = Math.max(...data.hourly.map((x) => x.revenue), 1)
                      return (
                        <div key={h} className="group flex flex-1 flex-col items-center gap-1">
                          <div
                            className={cn(
                              'w-full rounded-t-sm transition-colors',
                              revenue > 0 ? 'bg-orange-400 group-hover:bg-orange-600' : 'bg-muted',
                            )}
                            style={{ height: `${Math.max(4, (revenue / max) * 100)}%` }}
                            title={`${h}:00 — ${fmt(revenue)}`}
                          />
                          {h % 4 === 0 && <span className="text-[8px] text-muted-foreground">{h}</span>}
                        </div>
                      )
                    })}
                  </div>
                  {data.hourly.every((x) => x.revenue === 0) && (
                    <p className="mt-2 text-center text-xs text-muted-foreground">No sales recorded for this date</p>
                  )}
                </CardContent>
              </Card>
            </div>

            <p className="text-center text-[10px] text-muted-foreground">
              Report date {data.date} · closed &amp; refunded orders only · payment mix from the PosPayment ledger · feeds Dashboard revenue and Night Audit
            </p>
          </div>
        </ScrollArea>
      )}
    </div>
  )
}

function Kpi({ icon: Icon, label, value, accent }: { icon: React.ElementType; label: string; value: string; accent: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-3 shadow-sm">
      <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        <Icon className={cn('size-3.5', accent)} /> {label}
      </div>
      <p className="mt-1 text-lg font-bold">{value}</p>
    </div>
  )
}

function Empty({ label }: { label: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5 py-8 text-muted-foreground">
      <Badge variant="secondary" className="text-[10px]">—</Badge>
      <p className="text-xs">{label}</p>
    </div>
  )
}
