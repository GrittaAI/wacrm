import type { DataClient } from '@/lib/data';
import { ContactError, findOrCreateContact, resolveAuditUserId } from '@/lib/api/v1/contacts';
import { openEnquiryForMessage } from '@/lib/coaching/service';
import { getT } from '@/lib/i18n/translate';
import { flushNotifications, inboundRecipients, type TeamMember } from '@/lib/notifications/team';
import { checkRateLimit } from '@/lib/rate-limit';

import { FORM_KEY_RE, originAllowed, parseSubmission, refusedSite } from './website-form';
import {
  FORM_FRESH_MS,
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
   * The database said not now: the account's hourly cap is used, or
   * this person (already in the CRM) has had three posts this hour.
   */
  | { status: 'busy' }
  /** The caller's per-form budget (limitForm) said no. */
  | { status: 'rate_limited'; retryAfterMs: number }
  | { status: 'invalid'; errors: string[] };

/** Longest message preview in a notification. */
const PREVIEW_MAX = 140;

const formCache = new FormLookupCache();
const refusedPairs = new RefusedOrigins();
const refusedNotes = new RefusedNotes();
const recent = new RecentSubmissions();
/** Keys found in the database on this server (bounded), so a flood of made-up keys never blocks a real one. */
const knownKeys = new Set<string>();
const KNOWN_KEYS_MAX = 5_000;
/** Reads for keys this server has never seen: a made-up-key flood costs at most this many. */
const UNKNOWN_KEY_READS = { limit: 120, windowMs: 60_000 };

/** Test-only: forget cached forms, refused sites and recent submissions. */
export function __resetWebsiteFormGuardsForTests() {
  formCache.clear();
  refusedPairs.clear();
  refusedNotes.clear();
  recent.clear();
  knownKeys.clear();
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
 *     A cached copy (30 s) answers made-up keys; a post with no Origin
 *     is refused without a read (browsers always send one with a
 *     form's POST); the form is read afresh only for a post with an
 *     Origin whose copy is over 5 s old (so a site just added works
 *     within seconds, and a replaced key stops);
 *  2. the site must be on the account's list (www.example.com and
 *     example.com are one site); an empty list accepts no site. A
 *     refused (form, site) pair is remembered 30 s, and refusals are
 *     noted for Settings at most every 10 minutes per form;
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
 *     already on the board tells nobody.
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

  const cached = formCache.peek(input.formKey);
  if (cached && cached.form === null) return { status: 'not_found' };

  // No Origin: not a browser on the coach's site (every browser sends
  // one with a form's POST). Refused from what is known, with no read.
  if (!input.origin) {
    return { status: 'origin_refused', reason: cached?.form && !cached.form.allowed_origins.length ? 'no_sites' : 'not_listed' };
  }
  const origin = input.origin;

  if (refusedPairs.has(input.formKey, origin)) {
    noteRefused(system, input.formKey, origin);
    const reason = cached?.form && !cached.form.allowed_origins.length ? 'no_sites' : 'not_listed';
    return { status: 'origin_refused', reason };
  }

  let form: CachedForm | null;
  let ageMs: number;
  if (cached?.form && (cached.ageMs < FORM_FRESH_MS || originAllowed(origin, cached.form.allowed_origins))) {
    form = cached.form;
    ageMs = cached.ageMs;
  } else {
    // A key never seen here costs a read; a flood of made-up keys is
    // held to a few reads a second per server (real keys seen before
    // are always read).
    if (!cached && !knownKeys.has(input.formKey)) {
      const miss = checkRateLimit('website-form-unknown-key', UNKNOWN_KEY_READS);
      if (!miss.success) return { status: 'rate_limited', retryAfterMs: Math.max(0, miss.reset - Date.now()) };
    }
    form = await readForm(system, input.formKey);
    ageMs = 0;
    if (!form) return { status: 'not_found' };
  }
  if (!originAllowed(origin, form.allowed_origins)) {
    // Remembered only when refused on a fresh read, so a refusal from a
    // copy a few seconds old never holds a just-added site back longer.
    if (ageMs === 0) refusedPairs.add(input.formKey, origin);
    noteRefused(system, input.formKey, origin);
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
  if (ageMs > 0) {
    form = await readForm(system, input.formKey);
    if (!form) return { status: 'not_found' };
    if (!originAllowed(origin, form.allowed_origins)) {
      refusedPairs.add(input.formKey, origin);
      noteRefused(system, input.formKey, origin);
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
    if (err instanceof CapReached) return { status: 'busy' };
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
    if (data !== 'ok') return { status: 'busy' };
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
  const before = formCache.peek(formKey)?.form;
  formCache.set(formKey, form);
  // Refusals are forgotten only when the site list changed, so a site
  // that keeps posting is still counted towards being remembered.
  if (!before || !form || before.allowed_origins.join(' ') !== form.allowed_origins.join(' ')) refusedPairs.forget(formKey);
  if (form && !knownKeys.has(formKey)) {
    if (knownKeys.size >= KNOWN_KEYS_MAX) knownKeys.delete(knownKeys.values().next().value as string);
    knownKeys.add(formKey);
  }
  return form;
}

/**
 * Counts a refused post for Settings ("Posts from … were refused") and,
 * on the first and then at most every 10 minutes, writes it
 * (website_form_note_refused, which also keeps to 10 minutes across
 * servers). In the background: the visitor's answer doesn't wait.
 */
function noteRefused(system: DataClient, formKey: string, origin: string | null): void {
  const due = refusedNotes.add(formKey, refusedSite(origin));
  if (!due) return;
  void Promise.resolve(
    system.rpc('website_form_note_refused', { p_form_key: formKey, p_origin: due.origin, p_count: due.count }),
  ).then(
    ({ error }) => {
      if (error) console.error('[forms] refused note failed:', error.message);
    },
    (err: unknown) => console.error('[forms] refused note failed:', err),
  );
}

/**
 * Tell the owners and admins, like a new WhatsApp lead does
 * (notifyInboundMessage; viewers never). The title is the contact's
 * name as the CRM has it (for a known person, not what the form typed),
 * the body the start of their message. Best-effort: never throws.
 */
async function notifyWebsiteLead(
  system: DataClient,
  args: { accountId: string; contactId: string; typedName: string; created: boolean; message: string | null },
): Promise<void> {
  try {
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
