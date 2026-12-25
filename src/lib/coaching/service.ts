import type { DataClient } from '@/lib/data';
import { getT } from '@/lib/i18n/translate';
import { supabaseProgressRepository } from '@/lib/coach-progress/supabase-repository';
import type { LeadSource, LeadSourceDetail } from '@/lib/lead-source/sources';
import { isMissingLeadSourceFunction } from '@/lib/lead-source/compat';

import { endDateFor, isIsoDate } from './dates';
import { ENQUIRY_STAGE_KEYS, type EnquiryStageKey, stageAfterCoachReply } from './enquiries';
import { defaultCheckinQuestions } from './forms';
import { sortClientPhoto } from './meals';
import { checkinLink, firstName, formatClock, renderTemplate } from './messages';
import {
  dueInstant,
  latestDueWeek,
  linkExpiry,
  planCheckinSends,
  shouldSendReminder,
  type SendCandidate,
} from './schedule';
import { COACHING_SETTINGS_COLUMNS, resolveCoachingSettings } from './settings';
import { generateCheckinToken, hashCheckinToken } from './token';
import type {
  CheckinFormRow,
  CheckinQuestion,
  CoachingClientRow,
  CoachingSettings,
  CoachingSettingsRow,
} from './types';
import { localParts, normalizeTime } from './zoned-time';

/**
 * Coaching work that touches the database and WhatsApp. Every function
 * takes its clients and its messenger, so the routes pass the signed-in
 * coach's client (RLS) and the webhook/cron pass the system client;
 * every query also filters by account_id explicitly.
 */

export class CoachingError extends Error {
  constructor(
    readonly code:
      | 'invalid'
      | 'not_found'
      | 'already_client'
      | 'already_submitted'
      | 'not_submitted'
      | 'ended',
    message: string,
    readonly status = 400
  ) {
    super(message);
    this.name = 'CoachingError';
  }
}

/** "Send this text to that contact on WhatsApp." */
export interface Messenger {
  sendText(input: {
    accountId: string;
    contactId: string;
    text: string;
    senderId?: string | null;
  }): Promise<{ ok: true } | { ok: false; error: string }>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

// ------------------------------------------------------------
// Settings and forms
// ------------------------------------------------------------

export interface AccountCoaching extends CoachingSettings {
  progressKeywords: string[];
}

export async function loadCoachingSettings(
  db: DataClient,
  accountId: string
): Promise<AccountCoaching> {
  const { data } = await db
    .from('coach_progress_settings')
    .select(`${COACHING_SETTINGS_COLUMNS}, caption_keywords`)
    .eq('account_id', accountId)
    .maybeSingle();
  const row = data as (CoachingSettingsRow & { caption_keywords?: string[] | null }) | null;
  return {
    ...resolveCoachingSettings(row),
    progressKeywords: row?.caption_keywords ?? [
      'progress', 'check-in', 'checkin', 'check in', 'transformation', 'weigh-in', 'weigh in',
    ],
  };
}

/**
 * The account's default check-in form, created with the nine default
 * questions the first time. Needs a client that may write forms
 * (admin, or the system client with the account fixed by the caller).
 */
export async function ensureDefaultForm(
  db: DataClient,
  accountId: string
): Promise<CheckinFormRow> {
  const read = async () => {
    const { data } = await db
      .from('checkin_forms')
      .select('id, account_id, name, questions, is_default')
      .eq('account_id', accountId)
      .eq('is_default', true)
      .maybeSingle();
    return data as CheckinFormRow | null;
  };
  const existing = await read();
  if (existing) return existing;
  const t = getT('Coaching.defaultQuestions');
  const { data, error } = await db
    .from('checkin_forms')
    .insert({
      account_id: accountId,
      name: t('formName'),
      questions: defaultCheckinQuestions(t),
      is_default: true,
    })
    .select('id, account_id, name, questions, is_default')
    .single();
  if (error?.code === '23505') {
    const raced = await read();
    if (raced) return raced;
  }
  if (error || !data) throw new Error(`default form: ${error?.message ?? 'not created'}`);
  return data as CheckinFormRow;
}

async function formQuestions(
  db: DataClient,
  accountId: string,
  formId: string | null
): Promise<CheckinQuestion[]> {
  if (formId) {
    const { data } = await db
      .from('checkin_forms')
      .select('questions')
      .eq('account_id', accountId)
      .eq('id', formId)
      .maybeSingle();
    if (data) return (data.questions as CheckinQuestion[]) ?? [];
  }
  const { data } = await db
    .from('checkin_forms')
    .select('questions')
    .eq('account_id', accountId)
    .eq('is_default', true)
    .maybeSingle();
  if (data) return (data.questions as CheckinQuestion[]) ?? [];
  return defaultCheckinQuestions(getT('Coaching.defaultQuestions'));
}

async function coachName(db: DataClient, accountId: string, coachUserId: string | null) {
  if (coachUserId) {
    const { data } = await db
      .from('profiles')
      .select('full_name')
      .eq('user_id', coachUserId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (data?.full_name) return firstName(data.full_name as string) || (data.full_name as string);
  }
  const { data } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle();
  return (data?.name as string | undefined) ?? '';
}

// ------------------------------------------------------------
// Enquiries
// ------------------------------------------------------------

export async function enquiryStages(
  db: DataClient,
  pipelineId: string
): Promise<Map<EnquiryStageKey, string>> {
  const { data } = await db
    .from('pipeline_stages')
    .select('id, stage_key')
    .eq('pipeline_id', pipelineId);
  const map = new Map<EnquiryStageKey, string>();
  for (const row of (data ?? []) as Array<{ id: string; stage_key: string | null }>) {
    if (row.stage_key && (ENQUIRY_STAGE_KEYS as readonly string[]).includes(row.stage_key)) {
      map.set(row.stage_key as EnquiryStageKey, row.id);
    }
  }
  return map;
}

/** The account's Enquiries board id (created on first use). */
export async function ensureEnquiriesBoard(db: DataClient, accountId: string): Promise<string> {
  const { data, error } = await db.rpc('ensure_enquiries_pipeline', { p_account_id: accountId });
  if (error || !data) throw new Error(`enquiries board: ${error?.message ?? 'missing'}`);
  return data as string;
}

/**
 * A message from someone who isn't a client and has no open enquiry
 * (nor one closed in the last 7 days): a card in New.
 */
export async function openEnquiryForMessage(
  system: DataClient,
  input: {
    accountId: string;
    contactId: string;
    conversationId: string | null;
    /** Where this enquiry came from (migration 080); WhatsApp when left out. */
    leadSource?: LeadSource;
    leadSourceDetail?: LeadSourceDetail;
  }
): Promise<string | null> {
  let { data, error } = await system.rpc('open_enquiry_for_contact', {
    p_account_id: input.accountId,
    p_contact_id: input.contactId,
    p_conversation_id: input.conversationId,
    p_lead_source: input.leadSource ?? null,
    p_lead_source_detail: input.leadSourceDetail ?? null,
  });
  // Live a moment before migration 080: 069's function, without the
  // source (the back-fill gives the card one). See lead-source/compat.
  if (error && isMissingLeadSourceFunction(error)) {
    ({ data, error } = await system.rpc('open_enquiry_for_contact', {
      p_account_id: input.accountId,
      p_contact_id: input.contactId,
      p_conversation_id: input.conversationId,
    }));
  }
  if (error) throw new Error(`open enquiry: ${error.message}`);
  return (data as string | null) ?? null;
}

/** The coach answered: an enquiry still in New moves to Replied. */
export async function advanceEnquiryOnReply(
  system: DataClient,
  input: { accountId: string; contactId: string }
): Promise<boolean> {
  const { data: board } = await system
    .from('pipelines')
    .select('id')
    .eq('account_id', input.accountId)
    .eq('is_enquiries', true)
    .maybeSingle();
  if (!board) return false;
  const stages = await enquiryStages(system, board.id as string);
  const from = stages.get('new');
  const toKey = stageAfterCoachReply('new');
  const to = toKey ? stages.get(toKey) : undefined;
  if (!from || !to) return false;
  const { data } = await system
    .from('deals')
    .update({ stage_id: to })
    .eq('account_id', input.accountId)
    .eq('pipeline_id', board.id as string)
    .eq('contact_id', input.contactId)
    .eq('stage_id', from)
    .eq('status', 'open')
    .select('id');
  return Array.isArray(data) && data.length > 0;
}

async function closeEnquiriesAsWon(
  db: DataClient,
  accountId: string,
  contactId: string,
  dealId: string | null
) {
  const { data: board } = await db
    .from('pipelines')
    .select('id')
    .eq('account_id', accountId)
    .eq('is_enquiries', true)
    .maybeSingle();
  if (!board) return;
  const won = (await enquiryStages(db, board.id as string)).get('won');
  if (!won) return;
  const patch = { stage_id: won, status: 'won', closed_at: new Date().toISOString(), lost_reason: null };
  if (dealId) {
    await db.from('deals').update(patch).eq('account_id', accountId).eq('id', dealId);
  }
  await db
    .from('deals')
    .update(patch)
    .eq('account_id', accountId)
    .eq('pipeline_id', board.id as string)
    .eq('contact_id', contactId)
    .eq('status', 'open');
}

// ------------------------------------------------------------
// Make client
// ------------------------------------------------------------

export interface MakeClientInput {
  contactId: string;
  dealId?: string | null;
  packageName: string;
  startDate: string;
  lengthWeeks: number;
  checkinWeekday: number;
  checkinTime: string;
  formId?: string | null;
  goal?: string | null;
  startWeightKg?: number | null;
  goalWeightKg?: number | null;
  welcomeMessage?: string | null;
  sendWelcome: boolean;
}

/** Checks and cleans the Make client form; throws CoachingError('invalid'). */
export function parseMakeClientInput(body: unknown): MakeClientInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const fail = (field: string) => {
    throw new CoachingError('invalid', `Invalid ${field}`);
  };
  if (!isUuid(b.contactId)) fail('contactId');
  if (b.dealId != null && !isUuid(b.dealId)) fail('dealId');
  if (b.formId != null && !isUuid(b.formId)) fail('formId');
  const packageName = typeof b.packageName === 'string' ? b.packageName.trim() : '';
  if (!packageName || packageName.length > 120) fail('packageName');
  if (!isIsoDate(b.startDate)) fail('startDate');
  const lengthWeeks = Number(b.lengthWeeks);
  if (!Number.isInteger(lengthWeeks) || lengthWeeks < 1 || lengthWeeks > 104) fail('lengthWeeks');
  const checkinWeekday = Number(b.checkinWeekday);
  if (!Number.isInteger(checkinWeekday) || checkinWeekday < 0 || checkinWeekday > 6) fail('checkinWeekday');
  const checkinTime = normalizeTime(typeof b.checkinTime === 'string' ? b.checkinTime : null);
  if (!checkinTime) fail('checkinTime');
  const weight = (v: unknown, field: string) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0 || n >= 1000) fail(field);
    return Math.round(n * 100) / 100;
  };
  const goal = typeof b.goal === 'string' ? b.goal.trim() : '';
  if (goal.length > 500) fail('goal');
  const welcome = typeof b.welcomeMessage === 'string' ? b.welcomeMessage.trim() : '';
  if (welcome.length > 1000) fail('welcomeMessage');
  return {
    contactId: b.contactId as string,
    dealId: (b.dealId as string | null | undefined) ?? null,
    packageName,
    startDate: b.startDate as string,
    lengthWeeks,
    checkinWeekday,
    checkinTime: checkinTime!,
    formId: (b.formId as string | null | undefined) ?? null,
    goal: goal || null,
    startWeightKg: weight(b.startWeightKg, 'startWeightKg'),
    goalWeightKg: weight(b.goalWeightKg, 'goalWeightKg'),
    welcomeMessage: welcome || null,
    sendWelcome: b.sendWelcome === true,
  };
}

export interface MakeClientResult {
  clientId: string;
  welcome: 'sent' | 'skipped' | 'failed';
  welcomeError?: string;
}

export async function makeClient(
  deps: { db: DataClient; system: DataClient; messenger: Messenger },
  ctx: { accountId: string; userId: string },
  input: MakeClientInput
): Promise<MakeClientResult> {
  const { db, system, messenger } = deps;
  const { accountId, userId } = ctx;

  const { data: contact } = await db
    .from('contacts')
    .select('id, name, phone')
    .eq('account_id', accountId)
    .eq('id', input.contactId)
    .maybeSingle();
  if (!contact) throw new CoachingError('not_found', 'Contact not found', 404);

  let formId = input.formId ?? null;
  if (formId) {
    const { data: form } = await db
      .from('checkin_forms')
      .select('id')
      .eq('account_id', accountId)
      .eq('id', formId)
      .maybeSingle();
    if (!form) throw new CoachingError('invalid', 'Invalid formId');
  } else {
    formId = (await ensureDefaultForm(system, accountId)).id;
  }

  const row = {
    account_id: accountId,
    contact_id: input.contactId,
    status: 'active',
    package_name: input.packageName,
    start_date: input.startDate,
    length_weeks: input.lengthWeeks,
    end_date: endDateFor(input.startDate, input.lengthWeeks),
    checkin_weekday: input.checkinWeekday,
    checkin_time: input.checkinTime,
    form_id: formId,
    coach_user_id: userId,
    goal: input.goal ?? null,
    start_weight_kg: input.startWeightKg ?? null,
    goal_weight_kg: input.goalWeightKg ?? null,
    deal_id: input.dealId ?? null,
    paused_at: null,
    ended_at: null,
  };

  const { data: existing } = await db
    .from('coaching_clients')
    .select('id, status')
    .eq('account_id', accountId)
    .eq('contact_id', input.contactId)
    .maybeSingle();

  let clientId: string;
  if (existing && existing.status !== 'ended') {
    throw new CoachingError('already_client', 'Already a client', 409);
  } else if (existing) {
    // A returning client starts a new package on the same record.
    const { data, error } = await db
      .from('coaching_clients')
      .update(row)
      .eq('account_id', accountId)
      .eq('id', existing.id as string)
      .select('id')
      .single();
    if (error || !data) throw new Error(`client: ${error?.message ?? 'not saved'}`);
    clientId = data.id as string;
  } else {
    const { data, error } = await db
      .from('coaching_clients')
      .insert({ ...row, created_by_user_id: userId })
      .select('id')
      .single();
    if (error?.code === '23505') throw new CoachingError('already_client', 'Already a client', 409);
    if (error || !data) throw new Error(`client: ${error?.message ?? 'not saved'}`);
    clientId = data.id as string;
  }

  await closeEnquiriesAsWon(db, accountId, input.contactId, input.dealId ?? null);

  if (!input.sendWelcome || !input.welcomeMessage) return { clientId, welcome: 'skipped' };
  const text = renderTemplate(input.welcomeMessage, {
    first_name: firstName(contact.name as string | null),
    coach_name: await coachName(db, accountId, userId),
    day: weekdayName(input.checkinWeekday),
    time: formatClock(input.checkinTime),
  });
  const sent = await messenger.sendText({ accountId, contactId: input.contactId, text, senderId: userId });
  return sent.ok
    ? { clientId, welcome: 'sent' }
    : { clientId, welcome: 'failed', welcomeError: sent.error };
}

export function weekdayName(weekday: number): string {
  return getT('Coaching.weekdays')(String(weekday));
}

// ------------------------------------------------------------
// Weekly check-ins
// ------------------------------------------------------------

type ClientForCheckin = Pick<
  CoachingClientRow,
  | 'id'
  | 'account_id'
  | 'contact_id'
  | 'form_id'
  | 'coach_user_id'
  | 'start_date'
  | 'end_date'
  | 'checkin_weekday'
  | 'checkin_time'
  | 'timezone'
  | 'status'
> & { contact_name?: string | null };

async function sendLink(
  db: DataClient,
  messenger: Messenger,
  client: ClientForCheckin,
  link: string,
  week: number,
  senderId: string | null
) {
  const text = getT('Coaching.messages')('checkinLink', {
    first_name: firstName(client.contact_name) || '',
    week,
    link,
  });
  return messenger.sendText({
    accountId: client.account_id,
    contactId: client.contact_id,
    text: text.replace(/ ,/g, ',').replace(/\s{2,}/g, ' '),
    senderId,
  });
}

export interface IssueResult {
  submissionId: string;
  week: number;
  link: string;
  sent: boolean;
  error?: string;
}

/**
 * Opens a week's check-in (or gives its open one a fresh link) and
 * sends the link on WhatsApp. The link is returned too, so the coach
 * can copy it when WhatsApp can't deliver.
 */
export async function issueCheckin(
  deps: { db: DataClient; messenger: Messenger; origin: string },
  client: ClientForCheckin,
  week: number,
  dueAt: Date,
  options: { senderId?: string | null; send?: boolean } = {}
): Promise<IssueResult | null> {
  const { db, messenger, origin } = deps;
  const token = generateCheckinToken();
  const tokenFields = {
    token_hash: hashCheckinToken(token),
    token_expires_at: linkExpiry(dueAt > new Date() ? dueAt : new Date()).toISOString(),
  };

  const { data: existing } = await db
    .from('checkin_submissions')
    .select('id, status')
    .eq('account_id', client.account_id)
    .eq('client_id', client.id)
    .eq('week_number', week)
    .maybeSingle();

  let submissionId: string;
  if (existing) {
    if (existing.status !== 'open') {
      throw new CoachingError('already_submitted', 'This week is already in', 409);
    }
    await db
      .from('checkin_submissions')
      .update(tokenFields)
      .eq('account_id', client.account_id)
      .eq('id', existing.id as string);
    submissionId = existing.id as string;
  } else {
    const questions = await formQuestions(db, client.account_id, client.form_id);
    const { data, error } = await db
      .from('checkin_submissions')
      .insert({
        account_id: client.account_id,
        client_id: client.id,
        week_number: week,
        due_at: dueAt.toISOString(),
        questions,
        ...tokenFields,
      })
      .select('id')
      .single();
    // Another run opened this week first: leave it to that run.
    if (error?.code === '23505') return null;
    if (error || !data) throw new Error(`check-in: ${error?.message ?? 'not created'}`);
    submissionId = data.id as string;
  }

  const link = checkinLink(origin, token);
  if (options.send === false) return { submissionId, week, link, sent: false };
  const sent = await sendLink(db, messenger, client, link, week, options.senderId ?? null);
  if (sent.ok) {
    await db
      .from('checkin_submissions')
      .update({ link_sent_at: new Date().toISOString() })
      .eq('account_id', client.account_id)
      .eq('id', submissionId);
    return { submissionId, week, link, sent: true };
  }
  return { submissionId, week, link, sent: false, error: sent.error };
}

const CLIENT_CHECKIN_COLUMNS =
  'id, account_id, contact_id, form_id, coach_user_id, start_date, end_date, checkin_weekday, checkin_time, timezone, status, contact:contacts(name)';

function withContactName(row: Record<string, unknown>): ClientForCheckin {
  const contact = row.contact as { name?: string | null } | null;
  return { ...(row as unknown as ClientForCheckin), contact_name: contact?.name ?? null };
}

/** The coach's "Send check-in link now" on a client. */
export async function sendCheckinNow(
  deps: { db: DataClient; messenger: Messenger; origin: string },
  ctx: { accountId: string; userId: string },
  clientId: string,
  options: { send: boolean } = { send: true }
): Promise<IssueResult> {
  const { data } = await deps.db
    .from('coaching_clients')
    .select(CLIENT_CHECKIN_COLUMNS)
    .eq('account_id', ctx.accountId)
    .eq('id', clientId)
    .maybeSingle();
  if (!data) throw new CoachingError('not_found', 'Client not found', 404);
  const client = withContactName(data);
  if (client.status === 'ended') throw new CoachingError('ended', 'Package has ended');
  const settings = await loadCoachingSettings(deps.db, ctx.accountId);
  const tz = client.timezone ?? settings.timezone;
  const now = new Date();
  const latest = latestDueWeek(client, now, tz);
  const week = latest ?? 1;
  const due = latest ? dueInstant(client, week, tz) : now;
  const result = await issueCheckin(deps, client, week, due, {
    senderId: ctx.userId,
    send: options.send,
  });
  if (!result) throw new CoachingError('already_submitted', 'This week is already in', 409);
  return result;
}

export async function reviewCheckin(
  deps: { db: DataClient; messenger: Messenger },
  ctx: { accountId: string; userId: string },
  input: { submissionId: string; feedback: string | null; send: boolean }
): Promise<{ sent: 'sent' | 'skipped' | 'failed'; error?: string }> {
  const { db, messenger } = deps;
  const feedback = input.feedback?.trim() || null;
  if (feedback && feedback.length > 4000) throw new CoachingError('invalid', 'Feedback too long');
  const { data: sub } = await db
    .from('checkin_submissions')
    .select('id, status, client:coaching_clients(contact_id)')
    .eq('account_id', ctx.accountId)
    .eq('id', input.submissionId)
    .maybeSingle();
  if (!sub) throw new CoachingError('not_found', 'Check-in not found', 404);
  if (sub.status === 'open') throw new CoachingError('not_submitted', 'Not submitted yet', 409);

  const { error } = await db
    .from('checkin_submissions')
    .update({
      status: 'reviewed',
      reviewed_at: new Date().toISOString(),
      reviewed_by_user_id: ctx.userId,
      feedback,
    })
    .eq('account_id', ctx.accountId)
    .eq('id', input.submissionId);
  if (error) throw new Error(`review: ${error.message}`);

  if (!input.send || !feedback) return { sent: 'skipped' };
  const contactId = (sub.client as { contact_id: string } | null)?.contact_id;
  if (!contactId) return { sent: 'failed', error: 'no contact' };
  const result = await messenger.sendText({
    accountId: ctx.accountId,
    contactId,
    text: feedback,
    senderId: ctx.userId,
  });
  return result.ok ? { sent: 'sent' } : { sent: 'failed', error: result.error };
}

/**
 * The scheduled run (every few minutes): opens and sends this week's
 * check-in for each client whose time has come, and sends the one
 * evening reminder for check-ins still open.
 */
export async function runCoachingCron(
  deps: { system: DataClient; messenger: Messenger; origin: string },
  now: Date = new Date(),
  limit = 200
): Promise<{ sent: number; failed: number; reminded: number }> {
  const { system, messenger, origin } = deps;
  const { data: rows } = await system
    .from('coaching_clients')
    .select(CLIENT_CHECKIN_COLUMNS)
    .eq('status', 'active')
    .lte('start_date', now.toISOString().slice(0, 10))
    .gte('end_date', new Date(now.getTime() - 3 * 86_400_000).toISOString().slice(0, 10));
  const clients = ((rows ?? []) as Record<string, unknown>[]).map(withContactName);

  const accounts = [...new Set(clients.map((c) => c.account_id))];
  const settingsByAccount = new Map<string, AccountCoaching>();
  for (const id of accounts) settingsByAccount.set(id, await loadCoachingSettings(system, id));
  const tzOf = (c: ClientForCheckin) =>
    c.timezone ?? settingsByAccount.get(c.account_id)?.timezone ?? 'Asia/Kolkata';

  const weeks = new Map<string, Set<number>>();
  if (clients.length) {
    const { data: subs } = await system
      .from('checkin_submissions')
      .select('client_id, week_number')
      .in('client_id', clients.map((c) => c.id));
    for (const s of (subs ?? []) as Array<{ client_id: string; week_number: number }>) {
      if (!weeks.has(s.client_id)) weeks.set(s.client_id, new Set());
      weeks.get(s.client_id)!.add(s.week_number);
    }
  }

  const candidates: SendCandidate[] = clients.map((c) => ({
    id: c.id,
    status: c.status,
    schedule: c,
    timeZone: tzOf(c),
  }));
  const byId = new Map(clients.map((c) => [c.id, c]));
  let sent = 0;
  let failed = 0;
  for (const item of planCheckinSends(candidates, weeks, now).slice(0, limit)) {
    try {
      const result = await issueCheckin(
        { db: system, messenger, origin },
        byId.get(item.clientId)!,
        item.week,
        item.dueAt
      );
      if (result?.sent) sent++;
      else if (result) failed++;
    } catch (err) {
      failed++;
      console.error('[coaching cron] check-in send failed:', err);
    }
  }

  // The one reminder for check-ins still open on the evening they were due.
  let reminded = 0;
  const { data: open } = await system
    .from('checkin_submissions')
    .select('id, account_id, client_id, status, due_at, link_sent_at, reminder_sent_at')
    .eq('status', 'open')
    .is('reminder_sent_at', null)
    .not('link_sent_at', 'is', null)
    .gte('due_at', new Date(now.getTime() - 3 * 86_400_000).toISOString());
  for (const sub of (open ?? []) as Array<{
    id: string;
    account_id: string;
    client_id: string;
    status: 'open';
    due_at: string;
    link_sent_at: string | null;
    reminder_sent_at: string | null;
  }>) {
    const client = byId.get(sub.client_id);
    const settings = settingsByAccount.get(sub.account_id);
    if (!client || !settings?.checkinReminder) continue;
    if (!shouldSendReminder(sub, now, tzOf(client), settings.missedAfterHours)) continue;
    // Claim first so two overlapping runs can't both remind.
    const { data: claimed } = await system
      .from('checkin_submissions')
      .update({ reminder_sent_at: now.toISOString() })
      .eq('id', sub.id)
      .is('reminder_sent_at', null)
      .select('id');
    if (!claimed || claimed.length === 0) continue;
    const text = getT('Coaching.messages')('checkinReminder', {
      first_name: firstName(client.contact_name) || '',
    });
    const r = await messenger.sendText({
      accountId: sub.account_id,
      contactId: client.contact_id,
      text: text.replace(/ ,/g, ',').replace(/\s{2,}/g, ' '),
    });
    if (r.ok) reminded++;
  }
  return { sent, failed, reminded };
}

// ------------------------------------------------------------
// WhatsApp photos from clients
// ------------------------------------------------------------

export interface InboundClientPhoto {
  accountId: string;
  contactId: string;
  conversationId: string;
  messageId: string;
  messageType: string;
  mediaUrl: string | null;
  mimeType: string | null;
  caption: string | null;
  receivedAt: Date;
}

export type PhotoFiling =
  | { handled: false }
  | { handled: true; kind: 'meal'; meal: string; duplicate: boolean }
  | { handled: true; kind: 'progress'; moved: number };

const BURST_WINDOW_MS = 5 * 60_000;

/**
 * A photo from a coaching client: filed in the food diary or with the
 * progress photos (see meals.ts). Returns handled: false for anyone
 * who isn't an active or paused client, so the older progress rules
 * still apply to them.
 */
export async function fileClientPhoto(
  deps: { system: DataClient; messenger?: Messenger },
  msg: InboundClientPhoto
): Promise<PhotoFiling> {
  if ((msg.messageType !== 'image' && msg.messageType !== 'video') || !msg.mediaUrl) {
    return { handled: false };
  }
  const { system } = deps;
  const { data: client } = await system
    .from('coaching_clients')
    .select('id, status, checkin_weekday, timezone')
    .eq('account_id', msg.accountId)
    .eq('contact_id', msg.contactId)
    .in('status', ['active', 'paused'])
    .maybeSingle();
  if (!client) return { handled: false };
  const settings = await loadCoachingSettings(system, msg.accountId);
  if (!settings.foodDiaryEnabled) return { handled: false };

  const tz = (client.timezone as string | null) ?? settings.timezone;
  const local = localParts(msg.receivedAt, tz);
  const since = new Date(msg.receivedAt.getTime() - BURST_WINDOW_MS).toISOString();
  const { data: recent } = await system
    .from('messages')
    .select('id, content_text, created_at')
    .eq('conversation_id', msg.conversationId)
    .eq('sender_type', 'customer')
    .eq('content_type', 'image')
    .neq('id', msg.messageId)
    .gte('created_at', since)
    .lte('created_at', msg.receivedAt.toISOString());
  const uncaptioned = ((recent ?? []) as Array<{ id: string; content_text: string | null }>).filter(
    (m) => !m.content_text?.trim()
  );

  const destination = sortClientPhoto({
    caption: msg.caption,
    localHour: local.hour,
    progressKeywords: settings.progressKeywords,
    recentUncaptionedPhotos: msg.messageType === 'image' ? uncaptioned.length : 0,
    isCheckinDay: local.weekday === Number(client.checkin_weekday),
  });

  if (destination.kind === 'meal') {
    const { error } = await system.from('food_log_entries').insert({
      account_id: msg.accountId,
      client_id: client.id as string,
      log_date: local.date,
      meal: destination.meal,
      storage_key: msg.mediaUrl,
      mime_type: msg.mimeType,
      caption: msg.caption,
      taken_at: msg.receivedAt.toISOString(),
      message_id: msg.messageId,
    });
    if (error?.code === '23505') {
      return { handled: true, kind: 'meal', meal: destination.meal, duplicate: true };
    }
    if (error) throw new Error(`food log: ${error.message}`);
    if (settings.mealAutoReply && deps.messenger) {
      await deps.messenger.sendText({
        accountId: msg.accountId,
        contactId: msg.contactId,
        text: getT('Coaching.messages')('mealLogged', {
          meal: getT('Coaching.meals')(destination.meal),
        }),
      });
    }
    return { handled: true, kind: 'meal', meal: destination.meal, duplicate: false };
  }

  // Progress: this photo, plus earlier photos of the same burst that were
  // filed as meals a moment ago.
  const repo = supabaseProgressRepository(system);
  const entryId = await repo.ensureEntry({
    accountId: msg.accountId,
    contactId: msg.contactId,
    entryDate: local.date,
    source: 'whatsapp',
  });
  let moved = 0;
  if (destination.reason === 'burst' && uncaptioned.length) {
    const { data: earlier } = await system
      .from('food_log_entries')
      .delete()
      .eq('account_id', msg.accountId)
      .eq('client_id', client.id as string)
      .in('message_id', uncaptioned.map((m) => m.id))
      .select('storage_key, mime_type, caption, taken_at, message_id');
    for (const e of (earlier ?? []) as Array<Record<string, string | null>>) {
      if (
        await repo.addMedia({
          accountId: msg.accountId,
          entryId,
          storageKey: e.storage_key!,
          kind: 'image',
          mimeType: e.mime_type,
          caption: e.caption,
          takenAt: e.taken_at!,
          messageId: e.message_id,
        })
      ) {
        moved++;
      }
    }
  }
  await repo.addMedia({
    accountId: msg.accountId,
    entryId,
    storageKey: msg.mediaUrl,
    kind: msg.messageType === 'video' ? 'video' : 'image',
    mimeType: msg.mimeType,
    caption: msg.caption,
    takenAt: msg.receivedAt.toISOString(),
    messageId: msg.messageId,
  });
  return { handled: true, kind: 'progress', moved };
}

/** A meal filed under the wrong meal, or a progress photo, moved by the coach. */
export async function moveFoodEntry(
  db: DataClient,
  accountId: string,
  entryId: string,
  target: { meal: string } | { progress: true }
): Promise<void> {
  if ('meal' in target) {
    const { data, error } = await db
      .from('food_log_entries')
      .update({ meal: target.meal })
      .eq('account_id', accountId)
      .eq('id', entryId)
      .select('id');
    if (error) throw new CoachingError('invalid', error.message);
    if (!data?.length) throw new CoachingError('not_found', 'Meal not found', 404);
    return;
  }
  const { data: entry } = await db
    .from('food_log_entries')
    .select('id, log_date, storage_key, mime_type, caption, taken_at, message_id, client:coaching_clients(contact_id)')
    .eq('account_id', accountId)
    .eq('id', entryId)
    .maybeSingle();
  if (!entry) throw new CoachingError('not_found', 'Meal not found', 404);
  const contactId = (entry.client as { contact_id: string } | null)?.contact_id;
  if (!contactId) throw new CoachingError('not_found', 'Client not found', 404);
  const repo = supabaseProgressRepository(db);
  const progressEntry = await repo.ensureEntry({
    accountId,
    contactId,
    entryDate: entry.log_date as string,
    source: 'whatsapp',
  });
  await db.from('food_log_entries').delete().eq('account_id', accountId).eq('id', entryId);
  await repo.addMedia({
    accountId,
    entryId: progressEntry,
    storageKey: entry.storage_key as string,
    kind: 'image',
    mimeType: entry.mime_type as string | null,
    caption: entry.caption as string | null,
    takenAt: entry.taken_at as string,
    messageId: entry.message_id as string | null,
  });
}
