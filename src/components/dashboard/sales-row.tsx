'use client'

import Link from 'next/link'
import { useId, type ReactNode } from 'react'
import { Briefcase, CalendarCheck, ChevronRight, Trophy, UserPlus } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'

import { CurrencyIcon } from '@/components/ui/currency-icon'
import { formatCurrency, formatCurrencyShort } from '@/lib/currency'
import { compare, type Change, type DashboardOverview, type OverviewRange } from '@/lib/dashboard/overview'
import { cn } from '@/lib/utils'
import { DeltaBadge } from './kpi-tile'
import { Skeleton } from './skeleton'

// Leads, closed deals, pipeline value, open deals and calls booked, under
// the messaging tiles. Each tile opens the screen its number comes from.
// Phones get two tiles a row (the last one spans both); laptops get all
// five in one row.

const GRID = 'grid grid-cols-2 gap-3 lg:grid-cols-5'
const LAST_ON_PHONE = 'col-span-2 lg:col-span-1'

const TILE_CLASS =
  'group flex min-h-[108px] w-full cursor-pointer flex-col gap-2 rounded-xl bg-card px-4 py-3 text-left ring-1 ring-foreground/10 transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

function SalesTile({
  href,
  icon,
  label,
  value,
  meta,
  className,
  testId,
  fullValue,
}: {
  href: string
  /** The tile's icon, drawn at size-3.5 (the money tile's follows the currency). */
  icon: ReactNode
  label: string
  value: string
  meta: ReactNode
  className?: string
  testId: string
  /** The exact figure, shown on hover when `value` is shortened. */
  fullValue?: string
}) {
  return (
    <Link href={href} className={cn(TILE_CLASS, className)} data-testid={testId}>
      <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary">
          {icon}
        </span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronRight className="size-4 shrink-0 transition-transform group-hover:translate-x-0.5" />
      </span>
      <span
        className="truncate text-2xl leading-none font-semibold tracking-tight text-foreground tabular-nums"
        title={fullValue ?? value}
      >
        {value}
      </span>
      <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">{meta}</span>
    </Link>
  )
}

function Trend({ change, label }: { change: Change; label: string }) {
  return (
    <>
      <DeltaBadge change={change} />
      <span className="min-w-0 truncate">{label}</span>
    </>
  )
}

export function SalesRow({
  data,
  range,
  currency,
}: {
  data: DashboardOverview | null
  range: OverviewRange
  currency: string
}) {
  const t = useTranslations('Dashboard.overview.sales')
  const tk = useTranslations('Dashboard.overview.kpi')
  const format = useFormatter()
  const headingId = useId()

  const heading = (
    <div className="flex items-baseline justify-between gap-3">
      <h2 id={headingId} className="text-sm font-semibold text-foreground">{t('title')}</h2>
      <span className="text-xs text-muted-foreground">{t(`period.${range}`)}</span>
    </div>
  )

  if (!data) {
    return (
      <section className="space-y-2" aria-busy="true" aria-labelledby={headingId}>
        {heading}
        <div className={GRID}>
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className={cn('h-[108px] rounded-xl', i === 4 && LAST_ON_PHONE)} />
          ))}
        </div>
      </section>
    )
  }

  // The database hasn't been updated yet (code can go live a little
  // before the migration): show nothing rather than zeros.
  const s = data.sales
  if (!s) return null

  const vs = tk(`vsPrevious.${data.days}`)
  const money = (v: number) => formatCurrency(v, currency)
  // A seven-figure total doesn't fit a phone-width tile, so big totals
  // show short (₹1.2M) with the exact figure on hover.
  const bigMoney = (v: number) =>
    Math.abs(v) >= 1_000_000 ? formatCurrencyShort(v, currency) : money(v)

  return (
    <section className="space-y-2" aria-labelledby={headingId} data-testid="sales-row">
      {heading}
      <div className={GRID}>
        <SalesTile
          testId="sales-leads"
          href={s.leadSource === 'contacts' ? '/contacts' : '/boards'}
          icon={<UserPlus className="size-3.5" />}
          label={t('leads')}
          value={format.number(s.leads)}
          meta={<Trend change={compare(s.leads, s.leadsPrevious)} label={vs} />}
        />
        <SalesTile
          testId="sales-closed"
          href="/boards"
          icon={<Trophy className="size-3.5" />}
          label={t('closed')}
          value={format.number(s.closed)}
          meta={
            <>
              {/* On a phone-width tile the badge would push "₹… won" off the edge. */}
              <span className="shrink-0 max-md:hidden">
                <DeltaBadge change={compare(s.closed, s.closedPrevious)} />
              </span>
              <span className="min-w-0 truncate tabular-nums">{t('closedValue', { value: money(s.closedValue) })}</span>
            </>
          }
        />
        <SalesTile
          testId="sales-pipeline-value"
          href="/boards"
          icon={<CurrencyIcon currency={currency} className="size-3.5" />}
          label={t('pipelineValue')}
          value={bigMoney(s.pipelineValue)}
          fullValue={money(s.pipelineValue)}
          meta={
            <span className="min-w-0 truncate tabular-nums">
              {t('addedInPeriod', { value: money(s.pipelineValueNew) })}
            </span>
          }
        />
        <SalesTile
          testId="sales-open-deals"
          href="/boards"
          icon={<Briefcase className="size-3.5" />}
          label={t('openDeals')}
          value={format.number(s.openDeals)}
          meta={
            <span className="min-w-0 truncate tabular-nums">
              {t('openedInPeriod', { count: s.openDealsNew })}
            </span>
          }
        />
        <SalesTile
          testId="sales-calls"
          href="/boards"
          icon={<CalendarCheck className="size-3.5" />}
          label={t('calls')}
          value={format.number(s.callsBooked)}
          className={LAST_ON_PHONE}
          meta={
            s.hasBookingStage ? (
              <Trend change={compare(s.callsBooked, s.callsBookedPrevious)} label={vs} />
            ) : (
              <span className="min-w-0 truncate">{t('noBookingStage')}</span>
            )
          }
        />
      </div>
    </section>
  )
}
