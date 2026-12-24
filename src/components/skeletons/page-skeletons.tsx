import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import { APP_FILL_MAIN, APP_FILL_SCREEN } from '@/components/layout/app-fill';

// ============================================================
// Layout-shaped shimmer placeholders for whole screens.
//
// Each one mirrors the real screen's frame (title row, filters, rows or
// cards) so nothing jumps when the data lands. No text anywhere: the
// shapes alone say "content is coming". Screen readers get aria-busy.
// ============================================================

/** Title on the left, one action button on the right. */
export function PageHeaderSkeleton({
  withAction = true,
}: {
  withAction?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="space-y-2">
        <Skeleton className="h-7 w-44" />
        <Skeleton className="h-4 w-64 max-w-[60vw]" />
      </div>
      {withAction ? <Skeleton className="h-9 w-28 rounded-lg" /> : null}
    </div>
  );
}

/** Table-like rows: avatar, two lines, a trailing chip. */
export function RowsSkeleton({
  rows = 6,
  className,
}: {
  rows?: number;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'divide-border border-border bg-card divide-y rounded-xl border',
        className
      )}
    >
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3">
          <Skeleton className="size-9 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3 w-1/2" />
          </div>
          <Skeleton className="hidden h-6 w-20 rounded-full sm:block" />
        </div>
      ))}
    </div>
  );
}

/** A grid of cards (automations, flows, broadcasts). */
export function CardGridSkeleton({ cards = 6 }: { cards?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: cards }, (_, i) => (
        <div
          key={i}
          className="border-border bg-card space-y-3 rounded-xl border p-5"
        >
          <div className="flex items-center gap-3">
            <Skeleton className="size-9 rounded-lg" />
            <Skeleton className="h-4 w-2/5" />
          </div>
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-3/4" />
          <div className="flex gap-2 pt-1">
            <Skeleton className="h-6 w-16 rounded-full" />
            <Skeleton className="h-6 w-20 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Default screen placeholder: header plus rows. */
export function ListPageSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-6" aria-busy="true">
      <PageHeaderSkeleton />
      <RowsSkeleton rows={rows} />
    </div>
  );
}

/** Header plus a card grid. */
export function CardPageSkeleton({ cards = 6 }: { cards?: number }) {
  return (
    <div className="space-y-6" aria-busy="true">
      <PageHeaderSkeleton />
      <CardGridSkeleton cards={cards} />
    </div>
  );
}

/** Detail screen: back link, title, stat tiles, a large panel. */
export function DetailPageSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <Skeleton className="h-4 w-24" />
      <PageHeaderSkeleton />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div
            key={i}
            className="border-border bg-card space-y-3 rounded-xl border p-5"
          >
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-7 w-16" />
          </div>
        ))}
      </div>
      <RowsSkeleton rows={5} />
    </div>
  );
}

/** Full-height editor canvas (flows, automation builder). */
export function CanvasSkeleton() {
  return (
    <div className="flex h-full min-h-[60vh] flex-col gap-4" aria-busy="true">
      <div className="flex items-center justify-between">
        <Skeleton className="h-7 w-48" />
        <div className="flex gap-2">
          <Skeleton className="h-9 w-20 rounded-lg" />
          <Skeleton className="h-9 w-24 rounded-lg" />
        </div>
      </div>
      <Skeleton className="flex-1 rounded-xl" />
    </div>
  );
}

/** Settings panel: a few labelled fields in a card. */
export function FormCardSkeleton({ fields = 4 }: { fields?: number }) {
  return (
    <div
      className="border-border bg-card space-y-5 rounded-xl border p-6"
      aria-busy="true"
    >
      <Skeleton className="h-5 w-40" />
      {Array.from({ length: fields }, (_, i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-9 w-full rounded-lg" />
        </div>
      ))}
    </div>
  );
}

/** The app frame (sidebar, header, page) before we know who is signed in. */
export function ShellSkeleton({ children }: { children?: React.ReactNode }) {
  return (
    <div
      className="bg-background fixed inset-0 flex overflow-clip"
      aria-busy="true"
    >
      <aside className="border-sidebar-border bg-sidebar hidden w-60 shrink-0 flex-col gap-2 border-r p-4 lg:flex">
        <Skeleton className="mb-4 h-8 w-32" />
        {Array.from({ length: 9 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 px-2 py-1.5">
            <Skeleton className="size-5 rounded" />
            <Skeleton className="h-4 w-28" />
          </div>
        ))}
        <div className="mt-auto flex items-center gap-3 px-2">
          <Skeleton className="size-8 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-32" />
          </div>
        </div>
      </aside>
      <div className="flex flex-1 flex-col overflow-hidden">
        <div className="border-border flex h-14 shrink-0 items-center justify-between border-b px-4 lg:px-6">
          <Skeleton className="h-6 w-36" />
          <Skeleton className="size-8 rounded-full" />
        </div>
        <main className={cn('min-h-0 flex-1 overflow-hidden p-4 sm:p-6', APP_FILL_MAIN)}>
          {children ?? <ListPageSkeleton />}
        </main>
      </div>
    </div>
  );
}

/** Inbox conversation rows: avatar, name + time, last message line. */
export function ConversationListSkeleton({ rows = 9 }: { rows?: number }) {
  return (
    <div className="flex flex-col" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="border-border/50 flex items-start gap-3 border-b px-4 py-3"
        >
          <Skeleton className="size-10 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2 pt-0.5">
            <div className="flex items-center justify-between gap-3">
              <Skeleton className="h-4 w-2/5" />
              <Skeleton className="h-3 w-10" />
            </div>
            <Skeleton className="h-3 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Chat bubbles alternating left and right, of varied widths. */
export function MessageThreadSkeleton() {
  const bubbles: Array<{ mine: boolean; w: string; h: string }> = [
    { mine: false, w: 'w-56', h: 'h-10' },
    { mine: false, w: 'w-40', h: 'h-8' },
    { mine: true, w: 'w-64', h: 'h-14' },
    { mine: false, w: 'w-72', h: 'h-12' },
    { mine: true, w: 'w-44', h: 'h-8' },
    { mine: true, w: 'w-60', h: 'h-10' },
    { mine: false, w: 'w-48', h: 'h-8' },
  ];
  return (
    <div className="flex flex-col gap-3" aria-busy="true">
      {bubbles.map((b, i) => (
        <div
          key={i}
          className={cn('flex', b.mine ? 'justify-end' : 'justify-start')}
        >
          <Skeleton className={cn('max-w-[75%] rounded-2xl', b.w, b.h)} />
        </div>
      ))}
    </div>
  );
}

/** Contact drawer: avatar + name header, then label/value rows. */
export function ContactDetailSkeleton() {
  return (
    <div className="flex h-full flex-col" aria-busy="true">
      <div className="border-border/50 flex items-center gap-3 border-b p-4">
        <Skeleton className="size-12 rounded-full" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-3 w-28" />
        </div>
      </div>
      <div className="space-y-5 p-4">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-4 w-3/5" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** A short stack of item blocks for a section inside a card or drawer. */
export function StackSkeleton({
  items = 3,
  itemClassName = 'h-14',
}: {
  items?: number;
  itemClassName?: string;
}) {
  return (
    <div className="space-y-2" aria-busy="true">
      {Array.from({ length: items }, (_, i) => (
        <Skeleton key={i} className={cn('w-full rounded-lg', itemClassName)} />
      ))}
    </div>
  );
}

/** The inbox: conversation list beside an open thread. */
export function InboxPageSkeleton() {
  return (
    <div data-app-fill="" className={cn(APP_FILL_SCREEN, 'flex overflow-hidden')} aria-busy="true">
      <div className="w-full shrink-0 border-r border-border md:w-80">
        <ConversationListSkeleton />
      </div>
      <div className="hidden flex-1 md:flex">
        <MessageThreadSkeleton />
      </div>
    </div>
  );
}

/** The dashboard: figures, then lists. */
export function DashboardHomeSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <PageHeaderSkeleton withAction={false} />
      <CardGridSkeleton cards={4} />
      <RowsSkeleton rows={4} />
    </div>
  );
}
