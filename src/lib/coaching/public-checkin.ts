/**
 * The client's side of a weekly check-in: the link `/c/<token>` opens
 * it with no login. The token is the only key, so everything here
 * starts from its hash and goes through checkin_get / checkin_save
 * (migration 068), which refuse an expired link or an ended package.
 */
import type { DataClient } from '@/lib/data/builder';
import { supabaseProgressRepository } from '@/lib/coach-progress/supabase-repository';
import { storageObjectPath } from '@/lib/storage/object-url';
import { validateAnswers, validatePhotos, weightFrom } from './forms';
import { hashCheckinToken, isWellFormedToken } from './token';
import type { CheckinAnswers, CheckinPhoto, CheckinQuestion } from './types';
import { localParts } from './zoned-time';

export interface CheckinView {
  submissionId: string;
  accountId: string;
  weekNumber: number;
  lengthWeeks: number;
  dueAt: string;
  status: 'open' | 'submitted' | 'reviewed';
  questions: CheckinQuestion[];
  answers: CheckinAnswers;
  photos: CheckinPhoto[];
  clientNote: string | null;
  submittedAt: string | null;
  clientFirstName: string | null;
  coachName: string | null;
}

/** What the browser gets: no account id, nothing about other weeks. */
export type PublicCheckinView = Omit<CheckinView, 'accountId'>;

export function publicView(view: CheckinView): PublicCheckinView {
  const { accountId: _accountId, ...rest } = view;
  void _accountId;
  return rest;
}

export async function loadCheckin(db: DataClient, token: string): Promise<CheckinView | null> {
  if (!isWellFormedToken(token)) return null;
  const { data, error } = await db.rpc('checkin_get', { p_token_hash: hashCheckinToken(token) });
  if (error) throw new Error(`check-in: ${error.message}`);
  if (!data) return null;
  const v = data as Record<string, unknown>;
  return {
    submissionId: v.submission_id as string,
    accountId: v.account_id as string,
    weekNumber: Number(v.week_number),
    lengthWeeks: Number(v.length_weeks),
    dueAt: v.due_at as string,
    status: v.status as CheckinView['status'],
    questions: (v.questions as CheckinQuestion[]) ?? [],
    answers: (v.answers as CheckinAnswers) ?? {},
    photos: (v.photos as CheckinPhoto[]) ?? [],
    clientNote: (v.client_note as string | null) ?? null,
    submittedAt: (v.submitted_at as string | null) ?? null,
    clientFirstName: (v.client_first_name as string | null) ?? null,
    coachName: (v.coach_name as string | null) ?? null,
  };
}

export type SaveResult =
  | { ok: true; status: CheckinView['status'] }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'invalid'; errors: Record<string, string> };

const MAX_NOTE = 2000;

/**
 * Saves a draft or submits. A first submit also files the weight and
 * the photos with the client's progress, so the coach sees them on the
 * progress timeline next to WhatsApp photos.
 */
export async function saveCheckin(
  system: DataClient,
  token: string,
  body: unknown,
  timeZone: (accountId: string) => Promise<string>
): Promise<SaveResult> {
  const view = await loadCheckin(system, token);
  if (!view) return { ok: false, reason: 'not_found' };
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const submit = b.submit === true;

  const checked = validateAnswers(view.questions, b.answers, submit);
  const photos = validatePhotos(b.photos ?? [], view.accountId);
  const note = typeof b.note === 'string' ? b.note.trim() : '';
  const errors: Record<string, string> = { ...checked.errors };
  if (!photos) errors.photos = 'invalid';
  if (note.length > MAX_NOTE) errors.note = 'invalid';
  if (Object.keys(errors).length) return { ok: false, reason: 'invalid', errors };

  const { data, error } = await system.rpc('checkin_save', {
    p_token_hash: hashCheckinToken(token),
    p_answers: checked.answers,
    p_photos: photos,
    p_client_note: note || null,
    p_submit: submit,
  });
  if (error) throw new Error(`check-in save: ${error.message}`);
  if (!data) return { ok: false, reason: 'not_found' };
  const status = (data as { status: CheckinView['status'] }).status;

  if (submit && !view.submittedAt) {
    try {
      await fileWithProgress(system, view, checked.answers, photos!, await timeZone(view.accountId));
    } catch (err) {
      // The check-in itself is saved; the progress copy is a convenience.
      console.error('[checkin] progress copy failed:', err);
    }
  }
  return { ok: true, status };
}

async function fileWithProgress(
  system: DataClient,
  view: CheckinView,
  answers: CheckinAnswers,
  photos: CheckinPhoto[],
  tz: string
) {
  const { data: sub } = await system
    .from('checkin_submissions')
    .select('id, client:coaching_clients(contact_id, timezone)')
    .eq('account_id', view.accountId)
    .eq('id', view.submissionId)
    .maybeSingle();
  const client = sub?.client as { contact_id: string; timezone: string | null } | null;
  if (!client) return;
  const entryDate = localParts(new Date(), client.timezone ?? tz).date;
  const repo = supabaseProgressRepository(system);
  const entryId = await repo.ensureEntry({
    accountId: view.accountId,
    contactId: client.contact_id,
    entryDate,
    source: 'checkin',
  });
  const weight = weightFrom(answers);
  if (weight !== null) {
    await system
      .from('coach_progress_entries')
      .update({ weight_kg: weight })
      .eq('account_id', view.accountId)
      .eq('id', entryId)
      .is('weight_kg', null);
  }
  const now = new Date().toISOString();
  for (const p of photos) {
    await repo.addMedia({
      accountId: view.accountId,
      entryId,
      storageKey: storageObjectPath(p.key),
      kind: 'image',
      mimeType: null,
      caption: p.slot,
      takenAt: now,
      messageId: null,
    });
  }
}
