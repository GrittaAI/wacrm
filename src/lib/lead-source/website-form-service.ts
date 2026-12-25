import type { DataClient } from '@/lib/data';
import { ContactError, findOrCreateContact, resolveAuditUserId } from '@/lib/api/v1/contacts';
import { openEnquiryForMessage } from '@/lib/coaching/service';

import { FORM_KEY_RE, originAllowed, parseSubmission } from './website-form';

export type WebsiteFormResult =
  | { status: 'ok'; contactId: string; dealId: string | null; created: boolean }
  /** A bot filled the hidden field: answered as a success, nothing saved. */
  | { status: 'spam' }
  | { status: 'not_found' }
  | { status: 'origin_refused' }
  | { status: 'invalid'; errors: string[] };

/**
 * One website form post (lead source "Website"), run by the public
 * endpoint with the system client (no person signed in):
 *  1. the form key names the account (website_forms, migration 079);
 *  2. the site must be on the account's allow-list, if it set one;
 *  3. the person is found by phone or added, with source Website and
 *     the page, referrer and utm tags (a known person keeps their
 *     first source; the database makes sure);
 *  4. their message is kept as a note on the contact;
 *  5. a card opens on the Opportunity board with source Website, like
 *     a WhatsApp message would (none if they already have one open or
 *     are a client).
 */
export async function submitWebsiteForm(
  system: DataClient,
  input: { formKey: string; origin: string | null; fields: Record<string, unknown> },
): Promise<WebsiteFormResult> {
  if (!FORM_KEY_RE.test(input.formKey)) return { status: 'not_found' };

  const { data: form } = await system
    .from('website_forms')
    .select('account_id, allowed_origins, default_country_code')
    .eq('form_key', input.formKey)
    .maybeSingle();
  if (!form) return { status: 'not_found' };

  const allowed = (form.allowed_origins as string[] | null) ?? [];
  if (!originAllowed(input.origin, allowed)) return { status: 'origin_refused' };

  const parsed = parseSubmission(input.fields, (form.default_country_code as string | null) ?? null);
  if (parsed.kind === 'spam') return { status: 'spam' };
  if (parsed.kind === 'invalid') return { status: 'invalid', errors: parsed.errors };

  const accountId = form.account_id as string;
  const sub = parsed.value;
  const auditUserId = await resolveAuditUserId(system, accountId);

  let contact: { id: string; created: boolean };
  try {
    contact = await findOrCreateContact(system, accountId, auditUserId, {
      phone: `+${sub.phone}`,
      name: sub.name,
      email: sub.email,
      leadSource: 'website',
      leadSourceDetail: sub.detail,
    });
  } catch (err) {
    if (err instanceof ContactError && err.status === 400) return { status: 'invalid', errors: ['phone'] };
    throw err;
  }

  // A known person who leaves an email for the first time gets it saved.
  if (!contact.created && sub.email) {
    await system
      .from('contacts')
      .update({ email: sub.email })
      .eq('id', contact.id)
      .eq('account_id', accountId)
      .is('email', null);
  }

  if (sub.message) {
    const { error } = await system.from('contact_notes').insert({
      contact_id: contact.id,
      account_id: accountId,
      user_id: auditUserId,
      note_text: sub.message,
    });
    if (error) console.error('[forms] note failed:', error.message);
  }

  const dealId = await openEnquiryForMessage(system, {
    accountId,
    contactId: contact.id,
    conversationId: null,
    leadSource: 'website',
    leadSourceDetail: sub.detail,
  });

  return { status: 'ok', contactId: contact.id, dealId, created: contact.created };
}
