import {
  DEFAULT_PROGRESS_SETTINGS,
  type ProgressSettings,
  type ProgressSettingsRow,
} from './types';

/** True when `zone` is an IANA timezone this runtime understands. */
export function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function cleanList(list: string[] | null | undefined): string[] | null {
  if (!Array.isArray(list)) return null;
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed) seen.add(trimmed);
  }
  return [...seen];
}

/**
 * Settings for an account, from its row (or none: an account that never
 * opened the settings gets the defaults). Garbage falls back per field.
 */
export function resolveProgressSettings(
  row: ProgressSettingsRow | null | undefined
): ProgressSettings {
  const d = DEFAULT_PROGRESS_SETTINGS;
  if (!row)
    return {
      ...d,
      clientTagNames: [...d.clientTagNames],
      captionKeywords: [...d.captionKeywords],
    };
  const timezone =
    row.timezone && isValidTimeZone(row.timezone) ? row.timezone : d.timezone;
  return {
    enabled: row.enabled ?? d.enabled,
    clientTagNames: cleanList(row.client_tag_names) ?? [...d.clientTagNames],
    captionKeywords: cleanList(row.caption_keywords) ?? [...d.captionKeywords],
    timezone,
  };
}
