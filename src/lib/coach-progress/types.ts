/**
 * Coach OS: client progress (check-ins, weight, measurements, photos).
 * Tables from migration 064: coach_progress_settings / _entries / _media.
 */

export type ProgressSource = 'whatsapp' | 'manual' | 'checkin';
export type ProgressMediaKind = 'image' | 'video';

/** Body measurements by name, e.g. { waist_cm: 82 }. */
export type Measurements = Record<string, number>;

export interface ProgressEntry {
  id: string;
  account_id: string;
  contact_id: string;
  /** Calendar day, YYYY-MM-DD, in the account's timezone. */
  entry_date: string;
  /** Postgres NUMERIC arrives as a string through PostgREST. */
  weight_kg: number | string | null;
  measurements: Measurements;
  notes: string | null;
  source: ProgressSource;
  created_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProgressMedia {
  id: string;
  account_id: string;
  entry_id: string;
  storage_key: string;
  kind: ProgressMediaKind;
  mime_type: string | null;
  caption: string | null;
  taken_at: string;
  message_id: string | null;
  created_at: string;
}

/** How an account recognises progress photos. */
export interface ProgressSettings {
  enabled: boolean;
  /** Contacts with any of these tags are coaching clients. */
  clientTagNames: string[];
  /** Otherwise a caption containing one of these marks a progress photo. */
  captionKeywords: string[];
  /** IANA zone that decides which day a photo belongs to. */
  timezone: string;
}

/** Same defaults as the columns in migration 064. */
export const DEFAULT_PROGRESS_SETTINGS: Readonly<ProgressSettings> = {
  enabled: true,
  clientTagNames: ['coaching client', 'client'],
  captionKeywords: [
    'progress',
    'check-in',
    'checkin',
    'check in',
    'transformation',
    'weigh-in',
    'weigh in',
  ],
  timezone: 'Asia/Kolkata',
};

/** A row of coach_progress_settings as the database returns it. */
export interface ProgressSettingsRow {
  enabled?: boolean | null;
  client_tag_names?: string[] | null;
  caption_keywords?: string[] | null;
  timezone?: string | null;
}
