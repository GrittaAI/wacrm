import type { DataClient } from '@/lib/data';

/**
 * Leads-only mode (migration 081) for code that runs with system
 * rights, which row-level security doesn't hold back. The rule itself
 * lives in the database (chat_hidden); this only asks it.
 *
 * 'open': the mode is off. 'lead': on, and this person has a card or is
 * a client. 'hidden': on, and nobody may see this chat.
 */
export type ChatScope = 'open' | 'lead' | 'hidden';

/** The database is older than this code: the mode doesn't exist, so it is off. */
export const isMissingFunction = (error: { code?: string; message?: string }) =>
  error.code === '42883' || error.code === 'PGRST202' || /function .* does not exist/i.test(error.message ?? '');

export async function chatScope(db: DataClient, accountId: string, contactId: string): Promise<ChatScope> {
  for (let attempt = 1; ; attempt++) {
    const { data, error } = await db.rpc('chat_scope', { p_account_id: accountId, p_contact_id: contactId });
    if (!error) return data === 'lead' || data === 'hidden' ? data : 'open';
    if (isMissingFunction(error)) return 'open';
    if (attempt < 3) continue;
    console.error('[chat-scope] could not read:', error.message);
    // Unknown: keep the message and tell nobody, rather than show a
    // private chat.
    return 'hidden';
  }
}

/** Which of these contacts (or their chats) leads-only mode hides. Throws rather than let one through. */
export async function hiddenContacts(
  db: DataClient,
  accountId: string,
  contactIds: string[],
  what: 'chats' | 'contacts',
): Promise<ReadonlySet<string>> {
  if (!contactIds.length) return new Set();
  const { data, error } = await db.rpc('hidden_contacts', {
    p_account_id: accountId,
    p_contact_ids: [...new Set(contactIds)],
    p_chats: what === 'chats',
  });
  if (error) {
    if (isMissingFunction(error)) return new Set();
    throw new Error(`hidden contacts: ${error.message}`);
  }
  return new Set((data ?? []) as string[]);
}

/** Whether a public webhook event is about a hidden chat. */
export async function isHiddenChatEvent(db: DataClient, accountId: string, event: unknown): Promise<boolean> {
  const e = (event ?? {}) as { contact_id?: unknown; conversation_id?: unknown };
  let contactId = typeof e.contact_id === 'string' ? e.contact_id : null;
  if (!contactId && typeof e.conversation_id === 'string') {
    const { data } = await db
      .from('conversations').select('contact_id').eq('id', e.conversation_id).eq('account_id', accountId).maybeSingle();
    contactId = (data?.contact_id as string | undefined) ?? null;
  }
  if (!contactId) return false;
  return (await hiddenContacts(db, accountId, [contactId], 'chats')).has(contactId);
}
