import type { Measurements, ProgressEntry, ProgressMedia } from './types';
import { readMeasurements, readWeight } from './values';

export interface TimelineItem {
  entry: ProgressEntry;
  weightKg: number | null;
  /** Change since the client's first weighed check-in, kg. */
  weightChangeKg: number | null;
  measurements: Measurements;
  media: ProgressMedia[];
}

/**
 * Entries newest first, each with its photos (oldest first, as sent)
 * and the weight change since the first weighed entry.
 */
export function buildTimeline(
  entries: readonly ProgressEntry[],
  media: readonly ProgressMedia[]
): TimelineItem[] {
  const byEntry = new Map<string, ProgressMedia[]>();
  for (const m of media) {
    const list = byEntry.get(m.entry_id) ?? [];
    list.push(m);
    byEntry.set(m.entry_id, list);
  }
  for (const list of byEntry.values()) {
    list.sort((a, b) => a.taken_at.localeCompare(b.taken_at));
  }

  const ascending = [...entries].sort((a, b) =>
    a.entry_date.localeCompare(b.entry_date)
  );
  let baseline: number | null = null;
  const items = ascending.map((entry): TimelineItem => {
    const weightKg = readWeight(entry.weight_kg);
    if (baseline === null && weightKg !== null) baseline = weightKg;
    return {
      entry,
      weightKg,
      weightChangeKg:
        weightKg !== null && baseline !== null
          ? Math.round((weightKg - baseline) * 100) / 100
          : null,
      measurements: readMeasurements(entry.measurements),
      media: byEntry.get(entry.id) ?? [],
    };
  });
  return items.reverse();
}

/** Every photo across the timeline, oldest first, for a strip view. */
export function photoStrip(items: readonly TimelineItem[]): ProgressMedia[] {
  return items
    .flatMap((item) => item.media)
    .filter((m) => m.kind === 'image')
    .sort((a, b) => a.taken_at.localeCompare(b.taken_at));
}

/**
 * A browser-loadable URL for a stored media key. Today keys are the
 * inbound message's media URL (absolute, or the same-origin media
 * proxy path). A bare object key (S3, once the storage module lands)
 * needs a signed URL from the server, so it returns null here.
 */
export function progressMediaSrc(storageKey: string): string | null {
  if (/^https?:\/\//i.test(storageKey)) return storageKey;
  if (storageKey.startsWith('/') && !storageKey.startsWith('//')) {
    return storageKey;
  }
  return null;
}
