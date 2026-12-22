/**
 * Coaching: paying clients, weekly check-ins, food diary and the
 * Enquiries board. Tables from migration 068.
 */

export type ClientLifecycle = 'active' | 'paused' | 'ended';
export type CheckinState = 'open' | 'submitted' | 'reviewed';
export type Meal = 'breakfast' | 'lunch' | 'snacks' | 'dinner' | 'other';
export const MEALS: readonly Meal[] = [
  'breakfast',
  'lunch',
  'snacks',
  'dinner',
  'other',
];

/** What the coach sees on the Clients list, most urgent first. */
export type ClientStatus =
  | 'waiting'
  | 'at_risk'
  | 'missed'
  | 'ending_soon'
  | 'new'
  | 'on_track'
  | 'paused'
  | 'ended';

export const CLIENT_STATUS_ORDER: readonly ClientStatus[] = [
  'waiting',
  'at_risk',
  'missed',
  'ending_soon',
  'new',
  'on_track',
  'paused',
  'ended',
];

export type QuestionType = 'number' | 'scale' | 'text' | 'choice' | 'yesno';

export interface CheckinQuestion {
  /** Stable key the answer is stored under: lowercase, digits, _. */
  id: string;
  label: string;
  type: QuestionType;
  required: boolean;
  /** number: unit shown after the box, e.g. "kg". */
  unit?: string;
  /** choice: the options. */
  options?: string[];
}

export type CheckinAnswerValue = number | string | boolean;
export type CheckinAnswers = Record<string, CheckinAnswerValue>;

export type PhotoSlot = 'front' | 'side' | 'back';
export const PHOTO_SLOTS: readonly PhotoSlot[] = ['front', 'side', 'back'];
export interface CheckinPhoto {
  slot: PhotoSlot;
  key: string;
}

export interface CoachingSettings {
  foodDiaryEnabled: boolean;
  mealKeywords: string[];
  mealAutoReply: boolean;
  /** 0 = Sunday … 6 = Saturday. */
  checkinWeekday: number;
  /** HH:MM, 24-hour, in the account's timezone. */
  checkinTime: string;
  checkinReminder: boolean;
  missedAfterHours: number;
  atRiskQuietDays: number;
  endingSoonDays: number;
  timezone: string;
}

export const DEFAULT_COACHING_SETTINGS: Readonly<CoachingSettings> = {
  foodDiaryEnabled: true,
  mealKeywords: [
    'breakfast',
    'lunch',
    'dinner',
    'snack',
    'snacks',
    'meal',
    'food',
  ],
  mealAutoReply: false,
  checkinWeekday: 0,
  checkinTime: '09:00',
  checkinReminder: true,
  missedAfterHours: 24,
  atRiskQuietDays: 4,
  endingSoonDays: 14,
  timezone: 'Asia/Kolkata',
};

/** A row of coach_progress_settings (064 + 068 columns). */
export interface CoachingSettingsRow {
  food_diary_enabled?: boolean | null;
  meal_keywords?: string[] | null;
  meal_auto_reply?: boolean | null;
  checkin_weekday?: number | null;
  checkin_time?: string | null;
  checkin_reminder?: boolean | null;
  missed_after_hours?: number | null;
  at_risk_quiet_days?: number | null;
  ending_soon_days?: number | null;
  timezone?: string | null;
}

export interface CoachingClientRow {
  id: string;
  account_id: string;
  contact_id: string;
  status: ClientLifecycle;
  package_name: string;
  start_date: string;
  length_weeks: number;
  end_date: string;
  checkin_weekday: number;
  checkin_time: string;
  form_id: string | null;
  coach_user_id: string | null;
  goal: string | null;
  start_weight_kg: number | string | null;
  goal_weight_kg: number | string | null;
  timezone: string | null;
  paused_at: string | null;
  ended_at: string | null;
  deal_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface CheckinSubmissionRow {
  id: string;
  account_id: string;
  client_id: string;
  week_number: number;
  due_at: string;
  status: CheckinState;
  questions: CheckinQuestion[];
  answers: CheckinAnswers;
  photos: CheckinPhoto[];
  client_note: string | null;
  submitted_at: string | null;
  edited_at: string | null;
  reviewed_at: string | null;
  reviewed_by_user_id: string | null;
  feedback: string | null;
  link_sent_at: string | null;
  reminder_sent_at: string | null;
  created_at: string;
}

export interface FoodLogEntryRow {
  id: string;
  account_id: string;
  client_id: string;
  log_date: string;
  meal: Meal;
  storage_key: string;
  mime_type: string | null;
  caption: string | null;
  taken_at: string;
  message_id: string | null;
  coach_reaction: string | null;
  coach_comment: string | null;
}

export interface CheckinFormRow {
  id: string;
  account_id: string;
  name: string;
  questions: CheckinQuestion[];
  is_default: boolean;
}
