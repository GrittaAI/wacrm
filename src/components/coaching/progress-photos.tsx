'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Camera } from 'lucide-react';
import { storageObjectPath } from '@/lib/storage/object-url';
import { PHOTO_SLOTS, type CheckinPhoto } from '@/lib/coaching/types';

export interface ProgressWeek {
  id: string;
  week: number;
  submittedAt: string;
  weightKg: number | null;
  photos: CheckinPhoto[];
}

/**
 * Front, side and back photos from each weekly check-in, newest week first,
 * lined up in three columns so the coach can compare a pose week to week.
 */
export function ProgressPhotos({
  clientName,
  weeks,
  timeZone,
}: {
  clientName: string;
  weeks: ProgressWeek[];
  timeZone: string;
}) {
  const t = useTranslations('Coaching.progressPhotos');
  const tSlot = useTranslations('Coaching.checkins.slots');
  const tc = useTranslations('Coaching.common');
  const locale = useLocale();
  const withPhotos = weeks.filter((w) => w.photos.length > 0);

  if (withPhotos.length === 0) {
    return (
      <div className="border-border flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-12 text-center">
        <Camera className="text-muted-foreground size-6" aria-hidden />
        <p className="text-foreground text-sm font-medium">{t('emptyTitle')}</p>
        <p className="text-muted-foreground max-w-sm text-sm">
          {t('emptyBody', { name: clientName })}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="text-muted-foreground hidden grid-cols-[8rem_repeat(3,minmax(0,1fr))] gap-3 px-1 text-xs font-medium tracking-wide uppercase sm:grid">
        <span />
        {PHOTO_SLOTS.map((slot) => (
          <span key={slot} className="text-center">
            {tSlot(slot)}
          </span>
        ))}
      </div>
      {withPhotos.map((w) => {
        const bySlot = new Map(w.photos.map((p) => [p.slot, p]));
        return (
          <section
            key={w.id}
            aria-label={t('weekLabel', { week: w.week })}
            className="border-border bg-card grid gap-3 rounded-xl border p-3 sm:grid-cols-[8rem_repeat(3,minmax(0,1fr))]"
          >
            <div className="text-sm">
              <p className="text-foreground font-semibold">
                {t('weekLabel', { week: w.week })}
              </p>
              <p className="text-muted-foreground">
                {new Date(w.submittedAt).toLocaleDateString(locale, {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                  timeZone,
                })}
              </p>
              {w.weightKg !== null && (
                <p className="text-foreground mt-1 tabular-nums">
                  {tc('kg', {
                    value: w.weightKg.toLocaleString(locale, {
                      maximumFractionDigits: 1,
                    }),
                  })}
                </p>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2 sm:contents">
              {PHOTO_SLOTS.map((slot) => {
                const photo = bySlot.get(slot);
                const label = tSlot(slot);
                return photo ? (
                  <a
                    key={slot}
                    href={storageObjectPath(photo.key)}
                    target="_blank"
                    rel="noreferrer"
                    className="border-border bg-muted block overflow-hidden rounded-lg border"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={storageObjectPath(photo.key)}
                      alt={t('photoAlt', {
                        name: clientName,
                        slot: label,
                        week: w.week,
                      })}
                      loading="lazy"
                      className="aspect-[3/4] w-full object-cover"
                    />
                  </a>
                ) : (
                  <div
                    key={slot}
                    className="border-border text-muted-foreground flex aspect-[3/4] items-center justify-center rounded-lg border border-dashed text-xs"
                  >
                    {t('noPhoto', { slot: label })}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
