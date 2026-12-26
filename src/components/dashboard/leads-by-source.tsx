'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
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
// Each source opens its list filtered to it: the Opportunity board's
// cards, or (an account with no Opportunity board, which counts new
// contacts) the Contacts list. That list shows every card or contact
// from the source, not only this period's, and the tile says so.
//
// A table of rows (role="table" / "row" / "cell"); the source's name in
// each row is the link (for the keyboard and screen readers), stretched
// over the whole row, and a click anywhere on the row opens it too (the
// row itself listens), so no cell can get in the way. Every part of
// the row shows the hand cursor. Every column header is a real grid item (the
// "share" header's words are for screen readers only, inside it), so
// the visible headers line up with their columns.

// Phone: four columns (no value), sized so the longest headings and
// source names in every language fit (Spanish "Recomendación" on one
// line, "Anuncio de Meta" on two at word breaks, "Clientes"); the bar
// takes what is left. From sm: five columns, one line each.
const COLS = 'grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_3rem_4.5rem] items-center gap-2 sm:gap-3 sm:grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_4rem_6.5rem_7rem]'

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
  const router = useRouter()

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
  const inContacts = data.sales?.leadSource === 'contacts'

  return (
    <section className="space-y-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10" aria-labelledby={headingId} data-testid="leads-by-source">
      {header}
      {shown.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">{t('tile.empty')}</p>
      ) : (
        <div role="table" aria-labelledby={headingId} className="space-y-1">
          <div role="row" className={cn(COLS, 'px-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground')}>
            <span role="columnheader">{t('tile.source')}</span>
            <span role="columnheader">
              <span className="sr-only">{t('tile.share')}</span>
            </span>
            <span role="columnheader" className="text-right">{t('tile.leads')}</span>
            <span role="columnheader" className="text-right leading-tight">{t('tile.clients')}</span>
            <span role="columnheader" className="hidden text-right sm:block">{t('tile.value')}</span>
          </div>
          {shown.map((r) => {
            const source = r.source as LeadSource
            const name = t(`sources.${source}`)
            const href = inContacts ? `/contacts?source=${source}` : `/boards?source=${source}`
            return (
              <div
                key={r.source}
                role="row"
                data-testid={`leads-by-source-${source}`}
                onClick={(e) => {
                  // The link handles its own clicks (and new-tab clicks).
                  if ((e.target as HTMLElement).closest('a')) return
                  router.push(href)
                }}
                className={cn(
                  COLS,
                  'relative cursor-pointer rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-muted/60 focus-within:ring-2 focus-within:ring-ring max-md:min-h-11 max-md:py-0 [&_*]:cursor-pointer',
                )}
              >
                <span role="cell" className="min-w-0">
                  <Link
                    href={href}
                    aria-label={t(inContacts ? 'tile.openContacts' : 'tile.open', { source: name, count: r.leads })}
                    data-testid={`lead-source-tile-link-${source}`}
                    className="block cursor-pointer font-medium leading-tight max-md:flex max-md:min-h-11 max-md:items-center text-foreground outline-none [overflow-wrap:anywhere] after:absolute after:inset-0 after:z-10 after:rounded-lg after:content-[''] md:truncate"
                  >
                    {name}
                  </Link>
                </span>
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
              </div>
            )
          })}
        </div>
      )}
      {shown.length > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="lead-source-tile-note">
          {t(inContacts ? 'tile.noteContacts' : 'tile.noteBoard')}
        </p>
      )}
    </section>
  )
}
