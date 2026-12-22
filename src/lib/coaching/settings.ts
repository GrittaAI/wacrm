import {
  DEFAULT_COACHING_SETTINGS,
  type CoachingSettings,
  type CoachingSettingsRow,
} from './types';
import { isValidTimeZone, normalizeTime } from './zoned-time';

function cleanList(list: string[] | null | undefined): string[] | null {
  if (!Array.isArray(list)) return null;
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().toLowerCase();
    if (trimmed) seen.add(trimmed);
  }
  return [...seen];
}

function intIn(
  value: number | null | undefined,
  min: number,
  max: number,
  fallback: number
): number {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
    ? value
    : fallback;
}

/** Coaching settings from the account's row; garbage falls back per field. */
export function resolveCoachingSettings(
  row: CoachingSettingsRow | null | undefined
): CoachingSettings {
  const d = DEFAULT_COACHING_SETTINGS;
  if (!row) return { ...d, mealKeywords: [...d.mealKeywords] };
  return {
    foodDiaryEnabled: row.food_diary_enabled ?? d.foodDiaryEnabled,
    mealKeywords: cleanList(row.meal_keywords) ?? [...d.mealKeywords],
    mealAutoReply: row.meal_auto_reply ?? d.mealAutoReply,
    checkinWeekday: intIn(row.checkin_weekday, 0, 6, d.checkinWeekday),
    checkinTime: normalizeTime(row.checkin_time) ?? d.checkinTime,
    checkinReminder: row.checkin_reminder ?? d.checkinReminder,
    missedAfterHours: intIn(row.missed_after_hours, 1, 168, d.missedAfterHours),
    atRiskQuietDays: intIn(row.at_risk_quiet_days, 1, 60, d.atRiskQuietDays),
    endingSoonDays: intIn(row.ending_soon_days, 1, 90, d.endingSoonDays),
    timezone:
      row.timezone && isValidTimeZone(row.timezone) ? row.timezone : d.timezone,
  };
}

export const COACHING_SETTINGS_COLUMNS =
  'food_diary_enabled, meal_keywords, meal_auto_reply, checkin_weekday, checkin_time, checkin_reminder, missed_after_hours, at_risk_quiet_days, ending_soon_days, timezone';
