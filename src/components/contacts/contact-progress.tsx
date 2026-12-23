'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { StackSkeleton } from '@/components/skeletons/page-skeletons';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  ImageOff,
  Loader2,
  MessageSquare,
  Plus,
  Trash2,
  Video,
} from 'lucide-react';

import { createDataClient } from '@/lib/data/client';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  buildTimeline,
  photoStrip,
  progressMediaSrc,
} from '@/lib/coach-progress/timeline';
import { parseMeasurements, parseWeightKg } from '@/lib/coach-progress/values';
import { todayIn } from '@/lib/coach-progress/day';
import { resolveProgressSettings } from '@/lib/coach-progress/settings';
import type {
  ProgressEntry,
  ProgressMedia,
  ProgressSettingsRow,
} from '@/lib/coach-progress/types';

/**
 * Coach OS: a client's progress on the contact view — photo strip,
 * check-ins newest first (weight, change since start, measurements,
 * notes, photos), and a small form for a manual check-in. Reads and
 * writes go through RLS (coach_progress_* are account-scoped, 064).
 */

const MEASUREMENT_FIELDS = ['waist', 'chest', 'hips'] as const;
type MeasurementField = (typeof MEASUREMENT_FIELDS)[number];
const MEASUREMENT_KEYS: Record<MeasurementField, string> = {
  waist: 'Waist cm',
  chest: 'Chest cm',
  hips: 'Hips cm',
};

function ProgressPhoto({
  media,
  alt,
  unavailable,
}: {
  media: ProgressMedia;
  alt: string;
  unavailable: string;
}) {
  const src = progressMediaSrc(media.storage_key);
  if (!src) {
    return (
      <div
        className="border-border bg-muted text-muted-foreground flex size-20 shrink-0 items-center justify-center rounded-md border"
        title={unavailable}
      >
        <ImageOff className="size-4" />
      </div>
    );
  }
  if (media.kind === 'video') {
    return (
      <a
        href={src}
        target="_blank"
        rel="noopener noreferrer"
        className="border-border bg-muted text-muted-foreground flex size-20 shrink-0 items-center justify-center rounded-md border"
      >
        <Video className="size-5" />
      </a>
    );
  }
  return (
    <a
      href={src}
      target="_blank"
      rel="noopener noreferrer"
      className="shrink-0"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- media proxy / signed URLs, not optimisable */}
      <img
        src={src}
        alt={alt}
        loading="lazy"
        className="border-border size-20 rounded-md border object-cover"
      />
    </a>
  );
}

interface ProgressData {
  entries: ProgressEntry[];
  media: ProgressMedia[];
  timezone: string;
}

async function loadProgress(
  supabase: ReturnType<typeof createDataClient>,
  contactId: string
): Promise<ProgressData> {
  const [entriesRes, settingsRes] = await Promise.all([
    supabase
      .from('coach_progress_entries')
      .select('*')
      .eq('contact_id', contactId)
      .order('entry_date', { ascending: false }),
    supabase
      .from('coach_progress_settings')
      .select('enabled, client_tag_names, caption_keywords, timezone')
      .maybeSingle(),
  ]);
  const entries = (entriesRes.data ?? []) as ProgressEntry[];
  const timezone = resolveProgressSettings(
    settingsRes.data as ProgressSettingsRow | null
  ).timezone;
  if (entries.length === 0) return { entries, media: [], timezone };
  const { data } = await supabase
    .from('coach_progress_media')
    .select('*')
    .in(
      'entry_id',
      entries.map((e) => e.id)
    )
    .order('taken_at', { ascending: true });
  return { entries, media: (data ?? []) as ProgressMedia[], timezone };
}

export function ContactProgress({ contactId }: { contactId: string }) {
  const t = useTranslations('Contacts.detailView.progressTab');
  const locale = useLocale();
  const supabase = useMemo(() => createDataClient(), []);
  const { accountId } = useAuth();
  const canEdit = useCan('send-messages');

  const [entries, setEntries] = useState<ProgressEntry[]>([]);
  const [media, setMedia] = useState<ProgressMedia[]>([]);
  const [timezone, setTimezone] = useState<string>(
    resolveProgressSettings(null).timezone
  );
  // Mounted per contact (keyed by the parent), so only the first load
  // shows a spinner; refreshes keep the current list on screen.
  const [loading, setLoading] = useState(true);

  const [formOpen, setFormOpen] = useState(false);
  const [date, setDate] = useState('');
  const [weight, setWeight] = useState('');
  const [measures, setMeasures] = useState<Record<MeasurementField, string>>({
    waist: '',
    chest: '',
    hips: '',
  });
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const applyProgress = useCallback((data: ProgressData) => {
    setEntries(data.entries);
    setMedia(data.media);
    setTimezone(data.timezone);
    setLoading(false);
  }, []);

  const fetchProgress = useCallback(
    () => loadProgress(supabase, contactId).then(applyProgress),
    [supabase, contactId, applyProgress]
  );

  useEffect(() => {
    let cancelled = false;
    loadProgress(supabase, contactId).then((data) => {
      if (!cancelled) applyProgress(data);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, contactId, applyProgress]);

  const timeline = useMemo(
    () => buildTimeline(entries, media),
    [entries, media]
  );
  const strip = useMemo(() => photoStrip(timeline), [timeline]);

  const formatDate = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString(locale, {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });

  function openForm() {
    setDate(todayIn(timezone));
    setWeight('');
    setMeasures({ waist: '', chest: '', hips: '' });
    setNotes('');
    setFormOpen(true);
  }

  async function saveEntry() {
    if (!accountId || !date) return;
    const parsedWeight = parseWeightKg(weight);
    if (!parsedWeight.ok) {
      toast.error(t('toastInvalidWeight'));
      return;
    }
    const parsedMeasures = parseMeasurements(
      MEASUREMENT_FIELDS.map((f) => ({
        label: MEASUREMENT_KEYS[f],
        value: measures[f],
      }))
    );
    if (!parsedMeasures.ok) {
      toast.error(t('toastInvalidMeasurement'));
      return;
    }

    setSaving(true);
    const existing = entries.find((e) => e.entry_date === date);
    const values = {
      weight_kg: parsedWeight.value,
      measurements: parsedMeasures.value,
      notes: notes.trim() || null,
    };
    const { error } = existing
      ? // A photo already opened that day's check-in: fill it in, keeping
        // whatever the form leaves blank.
        await supabase
          .from('coach_progress_entries')
          .update({
            weight_kg: values.weight_kg ?? existing.weight_kg,
            measurements: { ...existing.measurements, ...values.measurements },
            notes: values.notes ?? existing.notes,
          })
          .eq('id', existing.id)
      : await supabase.from('coach_progress_entries').insert({
          account_id: accountId,
          contact_id: contactId,
          entry_date: date,
          source: 'manual',
          ...values,
        });
    setSaving(false);
    if (error) {
      toast.error(t('toastSaveFailed'));
      return;
    }
    toast.success(t('toastSaved'));
    setFormOpen(false);
    fetchProgress();
  }

  async function deleteEntry(id: string) {
    const { error } = await supabase
      .from('coach_progress_entries')
      .delete()
      .eq('id', id);
    if (error) {
      toast.error(t('toastDeleteFailed'));
      return;
    }
    toast.success(t('toastDeleted'));
    fetchProgress();
  }

  if (loading && entries.length === 0) {
    return (
      <StackSkeleton items={3} itemClassName="h-20" />
    );
  }

  return (
    <div className="space-y-4">
      {strip.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-muted-foreground text-xs font-medium">
            {t('photos')}
          </p>
          <div className="flex gap-2 overflow-x-auto pb-1 max-md:scrollbar-none">
            {strip.map((m) => (
              <ProgressPhoto
                key={m.id}
                media={m}
                alt={formatDate(m.taken_at.slice(0, 10))}
                unavailable={t('photoUnavailable')}
              />
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between">
        <p className="text-muted-foreground text-xs font-medium">
          {t('entries')}
        </p>
        {canEdit && !formOpen && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={openForm}
          >
            <Plus className="size-3.5" />
            {t('add')}
          </Button>
        )}
      </div>

      {formOpen && (
        <div className="border-border bg-muted/50 space-y-2 rounded-lg border p-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-muted-foreground text-xs">
                {t('date')}
              </Label>
              <Input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="bg-muted h-8 text-sm"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-muted-foreground text-xs">
                {t('weight')}
              </Label>
              <Input
                inputMode="decimal"
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
                className="bg-muted h-8 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {MEASUREMENT_FIELDS.map((f) => (
              <div key={f} className="space-y-1">
                <Label className="text-muted-foreground text-xs">{t(f)}</Label>
                <Input
                  inputMode="decimal"
                  value={measures[f]}
                  onChange={(e) =>
                    setMeasures((prev) => ({ ...prev, [f]: e.target.value }))
                  }
                  className="bg-muted h-8 text-sm"
                />
              </div>
            ))}
          </div>
          <div className="space-y-1">
            <Label className="text-muted-foreground text-xs">
              {t('notes')}
            </Label>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t('notesPlaceholder')}
              className="bg-muted min-h-16 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-xs"
              onClick={() => setFormOpen(false)}
            >
              {t('cancel')}
            </Button>
            <Button
              size="sm"
              className="h-7 text-xs"
              onClick={saveEntry}
              disabled={saving || !date}
            >
              {saving && <Loader2 className="size-3.5 animate-spin" />}
              {t('save')}
            </Button>
          </div>
        </div>
      )}

      {timeline.length === 0 ? (
        <p className="text-muted-foreground text-xs">{t('empty')}</p>
      ) : (
        <div className="space-y-2">
          {timeline.map((item) => (
            <div
              key={item.entry.id}
              className="border-border bg-muted/50 rounded-lg border p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-foreground text-sm font-medium">
                    {formatDate(item.entry.entry_date)}
                  </p>
                  <p className="text-muted-foreground flex items-center gap-1 text-[11px]">
                    {item.entry.source === 'whatsapp' && (
                      <MessageSquare className="size-3" />
                    )}
                    {item.entry.source === 'whatsapp'
                      ? t('viaWhatsapp')
                      : item.entry.source === 'checkin'
                        ? t('viaCheckin')
                        : t('manual')}
                    {item.media.length > 0 && (
                      <> · {t('photoCount', { count: item.media.length })}</>
                    )}
                  </p>
                </div>
                <div className="flex items-start gap-1">
                  {item.weightKg !== null && (
                    <div className="text-right">
                      <p className="text-foreground text-sm font-semibold">
                        {item.weightKg} kg
                      </p>
                      {item.weightChangeKg !== null &&
                        item.weightChangeKg !== 0 && (
                          <p
                            className={
                              item.weightChangeKg < 0
                                ? 'text-primary text-[11px]'
                                : 'text-muted-foreground text-[11px]'
                            }
                          >
                            {t('weightChange', {
                              change:
                                (item.weightChangeKg > 0 ? '+' : '') +
                                item.weightChangeKg,
                            })}
                          </p>
                        )}
                    </div>
                  )}
                  {canEdit && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="text-muted-foreground size-6 hover:text-red-400"
                    aria-label={t('delete')}
                    onClick={() => deleteEntry(item.entry.id)}
                  >
                    <Trash2 className="size-3" />
                  </Button>
                  )}
                </div>
              </div>

              {Object.keys(item.measurements).length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {Object.entries(item.measurements).map(([k, v]) => (
                    <span
                      key={k}
                      className="bg-muted text-muted-foreground rounded-full px-1.5 py-0.5 text-[10px]"
                    >
                      {k.replace(/_/g, ' ')}: {v}
                    </span>
                  ))}
                </div>
              )}

              {item.entry.notes && (
                <p className="text-foreground mt-1.5 text-xs whitespace-pre-wrap">
                  {item.entry.notes}
                </p>
              )}

              {item.media.length > 0 && (
                <div className="mt-2 flex gap-2 overflow-x-auto">
                  {item.media.map((m) => (
                    <ProgressPhoto
                      key={m.id}
                      media={m}
                      alt={m.caption ?? formatDate(item.entry.entry_date)}
                      unavailable={t('photoUnavailable')}
                    />
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
