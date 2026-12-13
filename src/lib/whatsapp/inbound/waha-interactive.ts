// ============================================================
// Map a WAHA text reply back onto the interactive message it answers.
//
// WAHA sends interactive buttons / lists as a numbered text menu (see
// renderInteractiveAsText in ../channel.ts). When the customer answers
// "2" — or types the option's title — we turn their text back into the
// `interactive.button_reply` / `list_reply` Meta would have delivered,
// so Flows advance exactly as they do on the Cloud API.
//
// Only the latest message in the conversation counts: if anything was
// said after the menu, a bare "2" is just text.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import { findExistingContact } from '@/lib/contacts/dedupe'
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive'

export interface InteractiveReplyMatch {
  type: 'button_reply' | 'list_reply'
  id: string
  title: string
  description?: string
}

/** Options in the order renderInteractiveAsText numbers them. */
function optionsOf(payload: InteractiveMessagePayload) {
  return payload.kind === 'buttons'
    ? payload.buttons.map((b) => ({ id: b.id, title: b.title, description: undefined as string | undefined }))
    : payload.sections.flatMap((s) =>
        s.rows.map((r) => ({ id: r.id, title: r.title, description: r.description }))
      )
}

/** Pure: does `text` pick one of the payload's options (by number or title)? */
export function matchInteractiveReply(
  payload: InteractiveMessagePayload | null | undefined,
  text: string | null | undefined
): InteractiveReplyMatch | null {
  if (!payload || !text) return null
  const options = optionsOf(payload)
  const answer = text.trim().replace(/[.)\s]+$/, '')
  if (!answer) return null

  let picked: (typeof options)[number] | undefined
  if (/^\d{1,2}$/.test(answer)) {
    picked = options[Number(answer) - 1]
  } else {
    const wanted = answer.toLowerCase()
    picked = options.find((o) => o.title.trim().toLowerCase() === wanted)
  }
  if (!picked) return null
  return {
    type: payload.kind === 'buttons' ? 'button_reply' : 'list_reply',
    id: picked.id,
    title: picked.title,
    description: picked.description,
  }
}

/**
 * The interactive payload of the last message in this contact's latest
 * conversation, if that message is one we sent. Null otherwise.
 */
export async function findPendingInteractive(
  db: SupabaseClient,
  accountId: string,
  phone: string
): Promise<InteractiveMessagePayload | null> {
  const contact = await findExistingContact(db, accountId, phone)
  if (!contact) return null

  const { data: conv } = await db
    .from('conversations')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contact.id)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!conv) return null

  const { data: last } = await db
    .from('messages')
    .select('sender_type, content_type, interactive_payload')
    .eq('conversation_id', conv.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!last || last.sender_type === 'customer' || last.content_type !== 'interactive') {
    return null
  }
  return (last.interactive_payload as InteractiveMessagePayload | null) ?? null
}
