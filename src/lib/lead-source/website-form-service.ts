import type { DataClient } from '@/lib/data';
import { ContactError, findOrCreateContact, resolveAuditUserId } from '@/lib/api/v1/contacts';
import { openEnquiryForMessage } from '@/lib/coaching/service';
import { getT } from '@/lib/i18n/translate';
import { flushNotifications, inboundRecipients, type TeamMember } from '@/lib/notifications/team';
import { publishNotificationEvent, realtimeEnabled } from '@/lib/realtime/server';
import type { Notification } from '@/types';

import { FORM_KEY_RE, originAllowed, parseSubmission, refusedSite } from './website-form';
import {
  FORM_FRESH_MS,
  REFUSED_NOTE_FLUSH_MS,
  FormKeyList,
  FormLookupCache,
  RecentSubmissions,
  RefusedNotes,
  RefusedOrigins,
  type CachedForm,
} from './website-form-guard';

export type WebsiteFormResult =
  | { status: 'ok'; contactId: string; dealId: string | null; created: boolean; notified: boolean }
  /** The same phone and message again within minutes: answered as a success, nothing written again. */
  | { status: 'duplicate' }
  /** A bot filled the hidden field: answered as a success, nothing saved. */
  | { status: 'spam' }
  | { status: 'not_found' }
  /** The site isn't on the form's list (an empty list allows no site), or the post has no Origin. */
  | { status: 'origin_refused'; reason: 'no_sites' | 'not_listed' }
  /**
   * The database said not now: the account's hourly cap is used
   * ('account'), or this person has had their three posts this hour
   * ('person': their messages are already in).
   */
  | { status: 'busy'; reason: 'account' | 'person' }
  /** The caller's per-form budget (limitForm) said no. */
  | { status: 'rate_limited'; retryAfterMs: number }
  | { status: 'invalid'; errors: string[] };

/** Longest message preview in a notification. */
const PREVIEW_MAX = 140;

const formCache = new FormLookupCache();
const keyList = new FormKeyList();
const refusedPairs = new RefusedOrigins();
const refusedNotes = new RefusedNotes();
const recent = new RecentSubmissions();
/** The Origin a post may carry: a plain site, as Settings lists them (round 4, L-5). */
const ORIGIN_MAX = 200;
const ORIGIN_RE = /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/;
/** Website-lead notifications sent one by one per account per hour before one summary stands in. */
export const NOTICES_PER_HOUR = 5;

/** Test-only: forget cached forms, the key list, refused sites and recent submissions. */
export function __resetWebsiteFormGuardsForTests() {
  formCache.clear();
  keyList.clear();
  refusedPairs.clear();
  refusedNotes.clear();
  recent.clear();
  keyListRead = null;
  for (const timer of heldTimers.values()) clearTimeout(timer);
  heldTimers.clear();
}

class CapReached extends Error {}

export interface WebsiteFormClients {
  /** Reads and the hourly caps: the plain system client (no person, no RLS). */
  system: DataClient;
  /**
   * Writes that show in a card's history (the contact, its note, the
   * card): a system client that names the website form as the actor
   * (migration 080: "Website form" instead of "System"). Defaults to
   * `system`.
   */
  asForm?: DataClient;
}

/**
 * One website form post (lead source "Website"), run by the public
 * endpoint with no person signed in (DECISIONS.md 2026-12-25, rounds 2
 * and 3). Junk costs no database call where it can be helped (the
 * database pauses when idle, and the owner's rule is no always-on
 * database):
 *  1. the form key names the account (website_forms, migration 080).
 *     A post with no Origin, or one that isn't shaped like a site (or
 *     is over 200 characters), is refused without a read (browsers
 *     always send one with a form's POST); a key not cached is looked
 *     up in the list of every key (one read for all, at most every 5 s
 *     per server), so made-up keys cost no read of their own; the form
 *     is read afresh only for a post whose copy is over 5 s old (so a
 *     site just added works within seconds, and a replaced key stops);
 *  2. the site must be on the account's list (www.example.com and
 *     example.com are one site); an empty list accepts no site. A
 *     refused (form, site) pair is remembered 30 s, and every refusal is
 *     counted for Settings, written along with a read the post cost
 *     anyway, a new site, or every 10 minutes;
 *  3. only then is the form's shared budget (limitForm) charged, so a
 *     refused site can't use up a coach's budget;
 *  4. the same phone and message again within 10 minutes is answered
 *     as a success and writes nothing;
 *  5. someone new is added with source Website, the page and its
 *     campaign tags and their email, if the account's hourly cap on the
 *     form allows it (website_form_take_slot);
 *     someone already in the CRM (found by phone) is left as they are
 *     (name, email, first source), and costs a database-kept allowance:
 *     three posts per person per hour, each also a slot of the
 *     account's cap (website_form_take_known), so a list of known
 *     numbers can't flood the account or the team's phones;
 *  6. the message is kept as a note on the person, marked as from the
 *     website form ("Website form" in every card's Activity), whether
 *     or not a card opens: it adds, it never changes what anyone wrote;
 *  7. a card opens on the Opportunity board with source Website (none
 *     if they already have one open, had one closed this week or are a
 *     client);
 *  8. owners and admins are told (website_lead) only when this post
 *     added the person or opened a card: a repeat post for someone
 *     already on the board tells nobody. Past five in an hour for the
 *     account, one summary stands in for the rest (website_form_take_notice).
 */
export async function submitWebsiteForm(
  clients: WebsiteFormClients | DataClient,
  input: {
    formKey: string;
    origin: string | null;
    fields: Record<string, unknown>;
    /**
     * A budget for posts to one real form from everyone together, asked
     * only once the key is known to exist and the site passed (a
     * made-up key or a refused site never uses it). Returns how long to
     * wait when it says no.
     */
    limitForm?: (formKey: string) => { ok: true } | { ok: false; retryAfterMs: number };
  },
): Promise<WebsiteFormResult> {
  const { system, asForm = system } = 'system' in clients ? clients : { system: clients, asForm: clients };
  if (!FORM_KEY_RE.test(input.formKey)) return { status: 'not_found' };

  let cached = formCache.peek(input.formKey);
  if (cached && cached.form === null) return { status: 'not_found' };

  // No Origin, or not a plain site (a sandboxed frame's 'null', a path,
  // something huge): not a browser on the coach's site. Refused from
  // what is known, with no read, and never cached or used as a key.
  const origin = input.origin;
  if (!origin || origin.length > ORIGIN_MAX || !ORIGIN_RE.test(origin)) {
    // A real form's refusal is still counted for Settings (without a site).
    if (origin && cached?.form) noteRefused(system, input.formKey, null, false);
    return { status: 'origin_refused', reason: cached?.form && !cached.form.allowed_origins.length ? 'no_sites' : 'not_listed' };
  }

  if (refusedPairs.has(input.formKey, origin)) {
    noteRefused(system, input.formKey, origin, false);
    const reason = cached?.form && !cached.form.allowed_origins.length ? 'no_sites' : 'not_listed';
    return { status: 'origin_refused', reason };
  }

  // A key this server hasn't cached: is it one that exists at all?
  if (!cached) {
    // Not cached as "no such key": the list answers (in memory), and a
    // key made seconds ago is found at its next read.
    if (!(await keyExists(system, input.formKey))) return { status: 'not_found' };
    cached = formCache.peek(input.formKey);
    if (cached && cached.form === null) return { status: 'not_found' };
  }

  let form: CachedForm | null;
  // This request's own read (not a copy, however young).
  let fresh: boolean;
  if (cached?.form && (cached.ageMs < FORM_FRESH_MS || originAllowed(origin, cached.form.allowed_origins))) {
    form = cached.form;
    fresh = false;
  } else {
    form = await readForm(system, input.formKey);
    fresh = true;
    if (!form) return { status: 'not_found' };
  }
  if (!originAllowed(origin, form.allowed_origins)) {
    // Remembered only when refused on a fresh read, so a refusal from a
    // copy a few seconds old never holds a just-added site back longer.
    if (fresh) refusedPairs.add(input.formKey, origin);
    noteRefused(system, input.formKey, origin, fresh);
    return { status: 'origin_refused', reason: form.allowed_origins.length ? 'not_listed' : 'no_sites' };
  }

  const budget = input.limitForm?.(input.formKey);
  if (budget && !budget.ok) return { status: 'rate_limited', retryAfterMs: budget.retryAfterMs };

  let parsed = parseSubmission(input.fields, form.default_country_code ?? null);
  if (parsed.kind === 'spam') return { status: 'spam' };
  if (parsed.kind === 'invalid') return { status: 'invalid', errors: parsed.errors };

  // About to write: the copy must be this request's own read, so a
  // replaced key or a removed site stops at once for anything that would
  // be saved (junk above is answered from a copy up to 5 s old; a real
  // lead costs several writes anyway, so one more read is nothing).
  if (!fresh) {
    form = await readForm(system, input.formKey);
    if (!form) return { status: 'not_found' };
    if (!originAllowed(origin, form.allowed_origins)) {
      refusedPairs.add(input.formKey, origin);
      noteRefused(system, input.formKey, origin, true);
      return { status: 'origin_refused', reason: form.allowed_origins.length ? 'not_listed' : 'no_sites' };
    }
    parsed = parseSubmission(input.fields, form.default_country_code ?? null);
    if (parsed.kind === 'spam') return { status: 'spam' };
    if (parsed.kind === 'invalid') return { status: 'invalid', errors: parsed.errors };
  }

  const accountId = form.account_id;
  const sub = parsed.value;
  if (recent.isDuplicate(input.formKey, sub.phone, sub.message)) return { status: 'duplicate' };

  const auditUserId = await resolveAuditUserId(system, accountId);

  let contact: { id: string; created: boolean };
  try {
    contact = await findOrCreateContact(
      system,
      accountId,
      auditUserId,
      {
        phone: `+${sub.phone}`,
        name: sub.name,
        email: sub.email,
        leadSource: 'website',
        leadSourceDetail: sub.detail,
      },
      {
        writeDb: asForm,
        beforeCreate: async () => {
          const { data, error } = await system.rpc('website_form_take_slot', { p_account_id: accountId });
          if (error) throw new Error(`website form cap: ${error.message}`);
          if (data !== true) throw new CapReached();
        },
      },
    );
  } catch (err) {
    if (err instanceof CapReached) return { status: 'busy', reason: 'account' };
    if (err instanceof ContactError && err.status === 400) return { status: 'invalid', errors: ['phone'] };
    throw err;
  }

  // Someone already in the CRM: anyone can type anyone's number, so each
  // post for them is counted in the database (three per person per hour,
  // each also an account slot) before anything is written.
  if (!contact.created) {
    const { data, error } = await system.rpc('website_form_take_known', {
      p_account_id: accountId,
      p_contact_id: contact.id,
    });
    if (error) throw new Error(`website form known person: ${error.message}`);
    if (data !== 'ok') return { status: 'busy', reason: data === 'person' ? 'person' : 'account' };
  }

  // The message, kept whole on the person (it shows under Notes in the
  // contact panel and as a "Website form" note in every card's
  // Activity). Added, never written over anything.
  if (sub.message) {
    const t = getT('LeadSource.form');
    const { error } = await asForm.from('contact_notes').insert({
      contact_id: contact.id,
      account_id: accountId,
      user_id: auditUserId,
      note_text: `${t('notePrefix')}\n${sub.message}`,
    });
    if (error) console.error('[forms] note failed:', error.message);
  }

  const dealId = await openEnquiryForMessage(asForm, {
    accountId,
    contactId: contact.id,
    conversationId: null,
    leadSource: 'website',
    leadSourceDetail: sub.detail,
  });

  recent.remember(input.formKey, sub.phone, sub.message);
  // Only news: a new person or a new card. A repeat post for someone
  // already on the board (or a client) tells nobody; its message is on
  // their notes.
  const notified = contact.created || !!dealId;
  if (notified) {
    await notifyWebsiteLead(system, { accountId, contactId: contact.id, typedName: sub.name, created: contact.created, message: sub.message });
  }

  return { status: 'ok', contactId: contact.id, dealId, created: contact.created, notified };
}

/** The form as the database has it now (and cached). Also forgets the form's remembered refusals. */
async function readForm(system: DataClient, formKey: string): Promise<CachedForm | null> {
  const { data, error } = await system
    .from('website_forms')
    .select('account_id, allowed_origins, default_country_code')
    .eq('form_key', formKey)
    .maybeSingle();
  // A failed read isn't "no such form": don't cache it.
  if (error) throw new Error(`website form lookup: ${error.message}`);
  const form = data
    ? {
        account_id: data.account_id as string,
        allowed_origins: ((data.allowed_origins as string[] | null) ?? []).slice(),
        default_country_code: (data.default_country_code as string | null) ?? null,
      }
    : null;
  formCache.set(formKey, form);
  // Refusals are forgotten only when the site list changed, so a site
  // that keeps posting is still counted towards being remembered.
  refusedPairs.sawList(formKey, form ? form.allowed_origins : null);
  // The key list follows what a read finds: a replaced key is gone at
  // once, a new one is there (round 4, L-1).
  if (form) keyList.add(formKey);
  else keyList.drop(formKey);
  return form;
}

let keyListRead: Promise<void> | null = null;

/** Reads every form key into the list (one read; callers at the same time share it). */
function readKeyList(system: DataClient): Promise<void> {
  keyListRead ??= (async () => {
    try {
      const { data, error } = await system.rpc('website_form_keys');
      if (error) throw new Error(`website form keys: ${error.message}`);
      keyList.set(Array.isArray(data) ? (data as string[]) : []);
    } finally {
      keyListRead = null;
    }
  })();
  return keyListRead;
}

/**
 * Whether a key this server hasn't cached exists, answered from the list
 * of every key (round 4, L-1): read when older than 30 s, or when older
 * than 5 s and lacking the key (a key made since). So a flood of made-up
 * keys costs at most one read per 5 s per server, and a real coach's key
 * never waits on a budget the flood could use up. A key made in the
 * seconds since the last read is unknown for those seconds at most.
 */
async function keyExists(system: DataClient, formKey: string): Promise<boolean> {
  let has = keyList.has(formKey);
  if (has === undefined || (!has && keyList.stale(FORM_FRESH_MS))) {
    await readKeyList(system);
    has = keyList.has(formKey);
  }
  return has === true;
}

/**
 * Counts a refused post for Settings ("Posts from … were refused") and,
 * when it is due (RefusedNotes: the first, a new site, along with a
 * fresh read, or every 10 minutes), writes everything gathered since
 * the last write (website_form_note_refused); what is held back is
 * written 10 s later by a timer (round 5). In the background: the
 * visitor's answer doesn't wait. A write that fails keeps its count for
 * the next one.
 */
function noteRefused(system: DataClient, formKey: string, origin: string | null, freshRead: boolean): void {
  const due = refusedNotes.add(formKey, refusedSite(origin), { freshRead });
  if (due) {
    writeRefused(system, formKey, due);
    return;
  }
  // Held back (paced): written by a short timer if nothing writes it
  // first (round 5), one timer per form at a time. Best-effort: a server
  // that sleeps between requests runs it on its next request.
  if (heldTimers.has(formKey)) return;
  const timer = setTimeout(() => {
    heldTimers.delete(formKey);
    const held = refusedNotes.takeHeld(formKey);
    if (held) writeRefused(system, formKey, held);
  }, REFUSED_NOTE_FLUSH_MS);
  (timer as { unref?: () => void }).unref?.();
  heldTimers.set(formKey, timer);
}

/** Timers that write held-back refusals, per form (noteRefused). */
const heldTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** One website_form_note_refused write, in the background; a failure keeps its count. */
function writeRefused(system: DataClient, formKey: string, due: { count: number; origin: string | null }): void {
  void Promise.resolve(
    system.rpc('website_form_note_refused', { p_form_key: formKey, p_origin: due.origin, p_count: due.count }),
  ).then(
    ({ error }) => {
      if (error) {
        refusedNotes.restore(formKey, due.count);
        console.error('[forms] refused note failed:', error.message);
      }
    },
    (err: unknown) => {
      refusedNotes.restore(formKey, due.count);
      console.error('[forms] refused note failed:', err);
    },
  );
}

/**
 * Tell the owners and admins, like a new WhatsApp lead does
 * (notifyInboundMessage; viewers never). The title is the contact's
 * name as the CRM has it (for a known person, not what the form typed),
 * the body the start of their message. Past five this hour the database
 * keeps one summary per person instead (website_form_take_notice, round
 * 5): this only sends it. Best-effort: never throws.
 */
async function notifyWebsiteLead(
  system: DataClient,
  args: { accountId: string; contactId: string; typedName: string; created: boolean; message: string | null },
): Promise<void> {
  try {
    const n = await takeNotice(system, args.accountId);
    if (n > NOTICES_PER_HOUR) {
      // The sixth: the database made the summary ("1 more website lead in
      // the last hour"), not yet delivered: the flush sends it, live and
      // to phones, once. From the seventh on it only raised the count
      // (and marked it unread), which reaches phones no more; an open
      // Notifications screen and badge follow it live (an UPDATE event,
      // no push). The flush still runs, for an owner or admin who had
      // no summary this hour yet.
      await flushNotifications(system, args.accountId);
      if (n > NOTICES_PER_HOUR + 1) await publishSummaryCount(system, args.accountId);
      return;
    }
    let title = args.typedName;
    if (!args.created) {
      const { data } = await system.from('contacts').select('name, phone').eq('id', args.contactId).maybeSingle();
      title = ((data?.name as string | null) || (data?.phone as string | null) || '').trim();
    }
    const { data: members } = await system
      .from('profiles')
      .select('user_id, account_role')
      .eq('account_id', args.accountId);
    const recipients = inboundRecipients((members ?? []) as TeamMember[], null);
    if (recipients.length === 0) return;
    const body = args.message ? args.message.replace(/\s+/g, ' ').trim().slice(0, PREVIEW_MAX) : '';
    const { error } = await system.from('notifications').insert(
      recipients.map((userId) => ({
        account_id: args.accountId,
        user_id: userId,
        type: 'website_lead',
        conversation_id: null,
        contact_id: args.contactId,
        actor_user_id: null,
        title: title.slice(0, 200),
        body,
      })),
    );
    if (error) {
      console.error('[forms] notification failed:', error.message);
      return;
    }
    await flushNotifications(system, args.accountId);
  } catch (err) {
    console.error('[forms] notification failed:', err);
  }
}

/**
 * The summaries whose count just rose, to each recipient's open tabs as
 * an UPDATE (the Notifications screen changes the count in place, the
 * badge recounts; no toast, no chime, no push). Skipped, read and all,
 * while realtime isn't set up. Only past the sixth website lead in an
 * hour, so never on the endpoint's junk paths.
 */
async function publishSummaryCount(system: DataClient, accountId: string): Promise<void> {
  if (!realtimeEnabled()) return;
  const { data, error } = await system
    .from('notifications')
    .select('*')
    .eq('account_id', accountId)
    .eq('type', 'website_lead_summary')
    .is('read_at', null)
    .gte('created_at', new Date(Date.now() - 60 * 60_000).toISOString());
  if (error) {
    console.error('[forms] summary update failed:', error.message);
    return;
  }
  await Promise.all(
    ((data ?? []) as Notification[]).map((row) => publishNotificationEvent(row.user_id, { eventType: 'UPDATE', new: row, old: {} })),
  );
}

/**
 * Which website-lead notification of this hour this is for the account
 * (website_form_take_notice; 1 when it can't tell, so a lead is never
 * left untold because the counter failed).
 */
async function takeNotice(system: DataClient, accountId: string): Promise<number> {
  try {
    const { data, error } = await system.rpc('website_form_take_notice', { p_account_id: accountId });
    if (error) throw new Error(error.message);
    const n = Number(data);
    return Number.isFinite(n) && n >= 1 ? n : 1;
  } catch (err) {
    console.error('[forms] notice count failed:', err);
    return 1;
  }
}
