import type { DataClient } from '@/lib/data';
import { resolveAuditUserId } from '@/lib/api/v1/contacts';
import { findOrCreateConversationRow } from '@/lib/whatsapp/resolve-conversation';
import { SendMessageError, sendMessageToConversation } from '@/lib/whatsapp/send-message';

import type { Messenger } from './service';

/**
 * Messenger over the app's normal WhatsApp send: the text lands in the
 * client's conversation like any message the coach types, so it shows
 * in the inbox and the chat history.
 */
export function whatsappMessenger(db: DataClient): Messenger {
  return {
    async sendText({ accountId, contactId, text, senderId }) {
      try {
        const owner = await resolveAuditUserId(db, accountId);
        const conversation = await findOrCreateConversationRow(db, accountId, contactId, owner);
        await sendMessageToConversation(db, accountId, {
          conversationId: conversation.id,
          messageType: 'text',
          contentText: text,
          senderId: senderId ?? null,
        });
        return { ok: true };
      } catch (err) {
        const message =
          err instanceof SendMessageError ? err.code : err instanceof Error ? err.message : 'send_failed';
        console.error('[coaching] WhatsApp send failed:', message);
        return { ok: false, error: message };
      }
    },
  };
}
