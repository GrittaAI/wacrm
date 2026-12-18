import { describe, expect, it } from 'vitest';

import { isValidTimeZone, resolveProgressSettings } from './settings';
import { DEFAULT_PROGRESS_SETTINGS } from './types';

describe('resolveProgressSettings', () => {
  it('gives the defaults without a row, as a copy', () => {
    const s = resolveProgressSettings(null);
    expect(s).toEqual(DEFAULT_PROGRESS_SETTINGS);
    s.clientTagNames.push('mutated');
    expect(DEFAULT_PROGRESS_SETTINGS.clientTagNames).not.toContain('mutated');
  });

  it('reads a row and cleans its lists', () => {
    expect(
      resolveProgressSettings({
        enabled: false,
        client_tag_names: [' Athlete ', 'athlete ', '', 'VIP'],
        caption_keywords: [],
        timezone: 'Europe/London',
      })
    ).toEqual({
      enabled: false,
      clientTagNames: ['Athlete', 'athlete', 'VIP'],
      captionKeywords: [],
      timezone: 'Europe/London',
    });
  });

  it('falls back per field on garbage', () => {
    const s = resolveProgressSettings({
      enabled: null,
      client_tag_names: null,
      timezone: 'Mars/Olympus',
    });
    expect(s.enabled).toBe(true);
    expect(s.clientTagNames).toEqual(DEFAULT_PROGRESS_SETTINGS.clientTagNames);
    expect(s.timezone).toBe('Asia/Kolkata');
  });
});

describe('isValidTimeZone', () => {
  it('knows real zones', () => {
    expect(isValidTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidTimeZone('nope')).toBe(false);
  });
});
