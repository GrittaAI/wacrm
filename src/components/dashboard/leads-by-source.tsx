'use client'

import Link from 'next/link'
import { useId } from 'react'
import { useFormatter, useTranslations } from 'next-intl'

import { formatCurrency } from '@/lib/currency'
import type { DashboardOverview, OverviewRange } from '@/lib/dashboard/overview'
import { isLeadSource, SOURCE_BAR, type LeadSource } from '@/lib/lead-source/sources'
import { cn } from '@/lib/utils'
import { Skeleton } from './skeleton'

// "Leads by source" (design: Dashboard › new tile), under the Sales row.
// The same leads the Leads tile counts, for the chosen period and the
// viewer's own visibility (dashboard_overview works both out), split by
// lead source: a bar, how many became clients (won) and the value won.
// Each source opens the board filtered to it.

const COLS = 'grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_3rem_4.5rem] items-center gap-3 sm:grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_4rem_6rem_7rem]'

export function LeadsBySourceTile({
  data,
  range,
  currency,
}: {
  data: DashboardOverview | null
  range: OverviewRange
  currency: string
}) {
  const t = useTranslations('LeadSource')
  const tSales = useTranslations('Dashboard.overview.sales')
  const format = useFormatter()
  const headingId = useId()

  const header = (
    <div className="space-y-0.5">
      <h2 id={headingId} className="text-sm font-semibold text-foreground">{t('tile.title')}</h2>
      <p className="text-xs text-muted-foreground">{t('tile.subtitle', { period: tSales(`period.${range}`) })}</p>
    </div>
  )

  if (!data) {
    return (
      <section className="space-y-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10" aria-busy="true" aria-labelledby={headingId}>
        {header}
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className={COLS}>
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-3 rounded-full" style={{ width: `${90 - i * 20}%` }} />
            <Skeleton className="h-4 w-8 justify-self-end" />
            <Skeleton className="h-4 w-10 justify-self-end" />
            <Skeleton className="hidden h-4 w-16 justify-self-end sm:block" />
          </div>
        ))}
      </section>
    )
  }

  // Code can go live a little before the migration: show nothing then.
  const rows = data.sales?.leadsBySource
  if (!rows) return null
  const shown = rows.filter((r) => isLeadSource(r.source) && r.leads > 0)
  const max = Math.max(1, ...shown.map((r) => r.leads))
  const base = data.sales?.leadSource === 'contacts' ? '/contacts' : '/boards'

  return (
    <section className="space-y-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10" aria-labelledby={headingId} data-testid="leads-by-source">
      {header}
      {shown.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">{t('tile.empty')}</p>
      ) : (
        <div role="table" aria-labelledby={headingId} className="space-y-1">
          <div role="row" className={cn(COLS, 'px-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground')}>
            <span role="columnheader">{t('tile.source')}</span>
            <span role="columnheader" className="sr-only">{t('tile.share')}</span>
            <span role="columnheader" className="text-right">{t('tile.leads')}</span>
            <span role="columnheader" className="text-right">{t('tile.clients')}</span>
            <span role="columnheader" className="hidden text-right sm:block">{t('tile.value')}</span>
          </div>
          {shown.map((r) => {
            const source = r.source as LeadSource
            const name = t(`sources.${source}`)
            return (
              <Link
                key={r.source}
                role="row"
                href={base === '/boards' ? `/boards?source=${source}` : base}
                aria-label={t('tile.open', { source: name, count: r.leads })}
                data-testid={`leads-by-source-${source}`}
                className={cn(
                  COLS,
                  'cursor-pointer rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-md:min-h-11',
                )}
              >
                <span role="cell" className="truncate font-medium text-foreground">{name}</span>
                <span role="cell" className="h-2.5 rounded-full bg-muted">
                  <span
                    className={cn('block h-full rounded-full', SOURCE_BAR[source])}
                    style={{ width: `${Math.max(4, Math.round((r.leads / max) * 100))}%` }}
                  />
                </span>
                <span role="cell" className="text-right font-semibold tabular-nums text-foreground">{format.number(r.leads)}</span>
                <span role="cell" className="text-right tabular-nums text-muted-foreground">{format.number(r.won)}</span>
                <span role="cell" className="hidden truncate text-right tabular-nums text-muted-foreground sm:block">
                  {formatCurrency(r.wonValue, currency)}
                </span>
              </Link>
            )
          })}
        </div>
      )}
    </section>
  )
}
