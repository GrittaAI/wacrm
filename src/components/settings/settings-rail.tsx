'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';

import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import {
  RAIL_GROUPS,
  SECTION_META,
  SETTINGS_SECTIONS,
  type SettingsSection,
} from './settings-sections';

// Width at/above which the rail is a vertical column (already in view, so
// no auto-scroll needed). Mirrors the Tailwind `lg:` breakpoint that
// drives the row→column switch in the markup below — keep the two in sync.
const RAIL_DESKTOP_MIN_PX = 1024;

/**
 * The settings left rail — grouped, vertical on desktop and a
 * horizontal scroller on narrow screens (mirrors the mockup's ≤920px
 * behaviour). The active item auto-scrolls into view when the rail is
 * horizontal so a deep-linked section is never off-screen.
 */
export function SettingsRail({
  active,
  onSelect,
  hints,
  visible,
  loading = false,
}: {
  /** The role is still loading: show shimmer rows, not a partial list. */
  loading?: boolean;
  active: SettingsSection;
  /** Sections this person's role may open; the rest aren't shown. */
  visible: readonly SettingsSection[];
  onSelect: (section: SettingsSection) => void;
  hints?: Partial<Record<SettingsSection, ReactNode>>;
}) {
  const t = useTranslations('Settings');
  const activeRef = useRef<HTMLButtonElement>(null);

  // When horizontal (mobile), keep the active chip in view. On desktop
  // the rail is a static column, so skip.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia(`(min-width: ${RAIL_DESKTOP_MIN_PX}px)`).matches)
      return;
    activeRef.current?.scrollIntoView({
      inline: 'center',
      block: 'nearest',
      behavior: 'smooth',
    });
  }, [active]);

  return (
    <nav
      aria-label={t('sectionsNav')}
      aria-busy={loading}
      className={cn(
        'flex [scrollbar-width:none] gap-1 overflow-x-auto pb-2 [&::-webkit-scrollbar]:hidden',
        'border-border border-b',
        'lg:sticky lg:top-0 lg:flex-col lg:overflow-visible lg:border-b-0 lg:pb-0'
      )}
    >
      {loading
        ? Array.from({ length: 6 }, (_, i) => (
            <Skeleton
              key={i}
              className="h-5 w-28 shrink-0 rounded-md lg:my-1.5 lg:w-40"
            />
          ))
        : RAIL_GROUPS.map(({ label, group }) => {
            const items = SETTINGS_SECTIONS.filter(
              (s) => SECTION_META[s].group === group && visible.includes(s)
            );
            if (items.length === 0) return null;
            return (
              <div
                key={group}
                className="flex shrink-0 gap-1 lg:flex-col lg:gap-0.5"
              >
                {label ? (
                  <div className="text-muted-foreground hidden px-3 pt-3.5 pb-1.5 text-[11px] font-semibold tracking-[0.09em] uppercase lg:block">
                    {t(`groups.${group}`)}
                  </div>
                ) : null}
                {items.map((s) => {
                  const meta = SECTION_META[s];
                  const Icon = meta.icon;
                  const isActive = s === active;
                  return (
                    <button
                      key={s}
                      ref={isActive ? activeRef : undefined}
                      type="button"
                      onClick={() => onSelect(s)}
                      aria-current={isActive ? 'page' : undefined}
                      className={cn(
                        'flex shrink-0 cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium whitespace-nowrap transition-colors max-md:min-h-11 max-md:px-3.5 max-md:text-[15px]',
                        'lg:w-full',
                        isActive
                          ? 'bg-primary-soft text-primary'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                      )}
                    >
                      <Icon className="size-4 shrink-0" />
                      <span className="flex-1">{t(`sections.${s}`)}</span>
                      {hints?.[s] != null ? (
                        <span
                          className={cn(
                            'hidden items-center gap-1.5 text-xs lg:inline-flex',
                            isActive ? 'text-primary' : 'text-muted-foreground'
                          )}
                        >
                          {hints[s]}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            );
          })}
    </nav>
  );
}
