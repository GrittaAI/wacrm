import type { DataClient } from '@/lib/data';
import { ContactError, findOrCreateContact, resolveAuditUserId } from '@/lib/api/v1/contacts';
import { openEnquiryForMessage } from '@/lib/coaching/service';
import { getT } from '@/lib/i18n/translate';
import { flushNotifications, inboundRecipients, type TeamMember } from '@/lib/notifications/team';

import { FORM_KEY_RE, originAllowed, parseSubmission } from './website-form';
import { FormLookupCache, RecentSubmissions, type CachedForm } from './website-form-guard';

export type WebsiteFormResult =
  | { status: 'ok'; contactId: string; dealId: string | null; created: boolean }
  /** The same phone and message again within minutes: answered as a success, nothing written again. */
  | { status: 'duplicate' }
  /** A bot filled the hidden field: answered as a success, nothing saved. */
  | { status: 'spam' }
  | { status: 'not_found' }
  /** The site isn't on the form's list (an empty list allows no site). */
  | { status: 'origin_refused'; reason: 'no_sites' | 'not_listed' }
  /** The account's hourly cap on new contacts from the form is reached. */
  | { status: 'busy' }
  /** The caller's per-form budget (limitForm) said no. */
  | { status: 'rate_limited'; retryAfterMs: number }
  | { status: 'invalid'; errors: string[] };

/** Longest message preview in a notification. */
const PREVIEW_MAX = 140;

const formCache = new FormLookupCache();
const recent = new RecentSubmissions();

/** Test-only: forget cached forms and recent submissions. */
export function __resetWebsiteFormGuardsForTests() {
  formCache.clear();
  recent.clear();
}

class CapReached extends Error {}

export interface WebsiteFormClients {
  /** Reads and the hourly cap: the plain system client (no person, no RLS). */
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
 * endpoint with no person signed in (DECISIONS.md 2026-12-25):
 *  1. the form key names the account (website_forms, migration 080;
 *     a cached copy answers made-up keys and cheap refusals, while a
 *     refused site and every post that writes read it afresh);
 *  2. the site must be on the account's list: an empty list accepts no
 *     site (the form is off until one is added in Settings);
 *  3. the same phone and message again within 10 minutes is answered as
 *     a success and writes nothing;
 *  4. a known person (found by phone) is left as they are: their name,
 *     email, notes and first source don't change, whatever the form
 *     says, because anyone can type anyone's number into a form;
 *  5. someone new is added with source Website, the page and its
 *     campaign tags, their email, and their message as a note marked
 *     as from the website form, if the account's hourly cap on new
 *     contacts from the form allows it (website_form_take_slot);
 *  6. a card opens on the Opportunity board with source Website (none
 *     if they already have one open or are a client); for a known
 *     person the message goes on that new card's notes, never on the
 *     contact;
 *  7. owners and admins are told (website_lead), with the message.
 */
export async function submitWebsiteForm(
  clients: WebsiteFormClients | DataClient,
  input: {
    formKey: string;
    origin: string | null;
    fields: Record<string, unknown>;
    /**
     * A budget for posts to one real form from everyone together, asked
     * only once the key is known to exist (a made-up key never gets a
     * bucket). Returns how long to wait when it says no.
     */
    limitForm?: (formKey: string) => { ok: true } | { ok: false; retryAfterMs: number };
  },
): Promise<WebsiteFormResult> {
  const { system, asForm = system } = 'system' in clients ? clients : { system: clients, asForm: clients };
  if (!FORM_KEY_RE.test(input.formKey)) return { status: 'not_found' };

  // The cached copy answers made-up keys and cheap refusals; a refusal of
  // the site, and every post that will write, read the form afresh, so a
  // site just added in Settings works at once and a replaced key stops
  // at once.
  let form = await lookupForm(system, input.formKey);
  if (!form) return { status: 'not_found' };
  let fresh = false;

  const budget = input.limitForm?.(input.formKey);
  if (budget && !budget.ok) return { status: 'rate_limited', retryAfterMs: budget.retryAfterMs };

  if (!originAllowed(input.origin, form.allowed_origins ?? [])) {
    form = await lookupForm(system, input.formKey, { fresh: true });
    fresh = true;
    if (!form) return { status: 'not_found' };
    const allowed = form.allowed_origins ?? [];
    if (!originAllowed(input.origin, allowed)) {
      return { status: 'origin_refused', reason: allowed.length ? 'not_listed' : 'no_sites' };
    }
  }

  let parsed = parseSubmission(input.fields, form.default_country_code ?? null);
  if (parsed.kind === 'spam') return { status: 'spam' };
  if (parsed.kind === 'invalid') return { status: 'invalid', errors: parsed.errors };

  if (!fresh) {
    form = await lookupForm(system, input.formKey, { fresh: true });
    if (!form) return { status: 'not_found' };
    const allowed = form.allowed_origins ?? [];
    if (!originAllowed(input.origin, allowed)) {
      return { status: 'origin_refused', reason: allowed.length ? 'not_listed' : 'no_sites' };
    }
    // The dialling code may have changed too.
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

  const t = getT('LeadSource.form');
  const marked = sub.message ? `${t('notePrefix')}\n${sub.message}` : null;

  // Only on a contact this post made: a form can't add notes to someone
  // already in the CRM.
  if (contact.created && marked) {
    const { error } = await asForm.from('contact_notes').insert({
      contact_id: contact.id,
      account_id: accountId,
      user_id: auditUserId,
      note_text: marked,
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

  // A known person's new card (made by this post, so nothing anyone
  // wrote is overwritten) keeps what they wrote.
  if (!contact.created && dealId && marked) {
    const { error } = await asForm
      .from('deals')
      .update({ notes: marked })
      .eq('id', dealId)
      .eq('account_id', accountId)
      .is('notes', null);
    if (error) console.error('[forms] card note failed:', error.message);
  }

  recent.remember(input.formKey, sub.phone, sub.message);
  await notifyWebsiteLead(system, { accountId, contactId: contact.id, typedName: sub.name, created: contact.created, message: sub.message });

  return { status: 'ok', contactId: contact.id, dealId, created: contact.created };
}

async function lookupForm(system: DataClient, formKey: string, opts: { fresh?: boolean } = {}): Promise<CachedForm | null> {
  if (!opts.fresh) {
    const cached = formCache.get(formKey);
    if (cached !== undefined) return cached;
  }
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
  return form;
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
