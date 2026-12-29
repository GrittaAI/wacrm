import type { DataClient } from '@/lib/data';
import type { LeadSource } from '@/lib/lead-source/sources';

/**
 * Leads-only mode (migration 081): a number being added may belong to
 * someone who wrote in and is hidden. The database then makes that person
 * the contact being added, as if new, so nobody is told they had written.
 * Their id, or null when no hidden person has the number.
 */
export async function adoptHiddenContact(
  db: DataClient,
  accountId: string,
  contact: { phone: string; name?: string | null; email?: string | null; company?: string | null },
  source: LeadSource,
  /** For the server working without a signed-in person: whom the contact is added for. */
  asUser: string | null = null,
): Promise<string | null> {
  const { data, error } = await db.rpc('adopt_hidden_contact', {
    p_account_id: accountId,
    p_phone: contact.phone,
    p_name: contact.name ?? null,
    p_email: contact.email ?? null,
    p_company: contact.company ?? null,
    p_source: source,
    p_as_user: asUser,
  });
  return error || typeof data !== 'string' ? null : data;
}
