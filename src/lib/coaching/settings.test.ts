import { describe, expect, it } from 'vitest';
import { resolveCoachingSettings } from './settings';
import { DEFAULT_COACHING_SETTINGS } from './types';

describe('resolveCoachingSettings', () => {
  it('gives the defaults when the account has no row', () => {
    expect(resolveCoachingSettings(null)).toEqual(DEFAULT_COACHING_SETTINGS);
  });

  it('reads a row and falls back per field on garbage', () => {
    const s = resolveCoachingSettings({
      food_diary_enabled: false,
      meal_keywords: [' Lunch ', 'lunch', '', 'Dinner'],
      meal_auto_reply: true,
      checkin_weekday: 9,
      checkin_time: '18:30:00',
      checkin_reminder: false,
      missed_after_hours: 0,
      at_risk_quiet_days: 5,
      ending_soon_days: 21,
      timezone: 'Mars/Olympus',
    });
    expect(s).toEqual({
      foodDiaryEnabled: false,
      mealKeywords: ['lunch', 'dinner'],
      mealAutoReply: true,
      checkinWeekday: 0,
      checkinTime: '18:30',
      checkinReminder: false,
      missedAfterHours: 24,
      atRiskQuietDays: 5,
      endingSoonDays: 21,
      timezone: 'Asia/Kolkata',
    });
  });
});
