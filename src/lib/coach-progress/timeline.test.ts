import { describe, expect, it } from 'vitest';

import { buildTimeline, photoStrip, progressMediaSrc } from './timeline';
import type { ProgressEntry, ProgressMedia } from './types';

const entry = (
  id: string,
  date: string,
  weight: string | number | null
): ProgressEntry => ({
  id,
  account_id: 'a',
  contact_id: 'c',
  entry_date: date,
  weight_kg: weight,
  measurements: {},
  notes: null,
  source: 'manual',
  created_by_user_id: null,
  created_at: '',
  updated_at: '',
});

const media = (
  id: string,
  entryId: string,
  takenAt: string,
  kind: 'image' | 'video' = 'image'
): ProgressMedia => ({
  id,
  account_id: 'a',
  entry_id: entryId,
  storage_key: `https://cdn.example/${id}.jpg`,
  kind,
  mime_type: null,
  caption: null,
  taken_at: takenAt,
  message_id: null,
  created_at: '',
});

describe('buildTimeline', () => {
  const entries = [
    entry('e2', '2026-12-08', '79.20'),
    entry('e1', '2026-12-01', null),
    entry('e3', '2026-12-15', 78),
    entry('e0', '2026-11-24', '80.00'),
  ];
  const photos = [
    media('p2', 'e2', '2026-12-08T10:00:00Z'),
    media('p1', 'e2', '2026-12-08T09:00:00Z'),
    media('p3', 'e3', '2026-12-15T09:00:00Z', 'video'),
  ];

  it('orders entries newest first with weight change from the first weigh-in', () => {
    const items = buildTimeline(entries, photos);
    expect(items.map((i) => i.entry.id)).toEqual(['e3', 'e2', 'e1', 'e0']);
    expect(items.map((i) => i.weightChangeKg)).toEqual([-2, -0.8, null, 0]);
    expect(items[1].weightKg).toBe(79.2);
  });

  it('attaches photos oldest first', () => {
    const items = buildTimeline(entries, photos);
    expect(items[1].media.map((m) => m.id)).toEqual(['p1', 'p2']);
    expect(items[2].media).toEqual([]);
  });

  it('photoStrip lists images only, oldest first', () => {
    expect(photoStrip(buildTimeline(entries, photos)).map((m) => m.id)).toEqual(
      ['p1', 'p2']
    );
  });
});

describe('progressMediaSrc', () => {
  it.each([
    ['https://cdn.example/x.jpg', 'https://cdn.example/x.jpg'],
    ['/api/whatsapp/media/abc', '/api/whatsapp/media/abc'],
    ['//evil.example/x.jpg', null],
    ['account-1/progress/x.jpg', null],
    ['javascript:alert(1)', null],
  ])('%s → %s', (key, src) => {
    expect(progressMediaSrc(key)).toBe(src);
  });
});
