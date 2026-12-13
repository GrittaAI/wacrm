// ============================================================
// Import recent chat history from a linked WAHA phone.
//
// Pulls the latest chats and their latest messages, translates each
// into the shared inbound shape marked `historical`, and stores them
// through the normal pipeline (./process-webhook.ts). Historical
// messages create contacts and conversations but bump no unread counts
// and run no flows, automations, AI replies or outbound webhooks.
//
// Re-running is safe: messages are idempotent on (conversation,
// WhatsApp message id), so an import only adds what is missing.
// ============================================================

import {
  getWahaChatMessages,
  listWahaChats,
  resolveWahaLid,
  type WahaConnection,
} from '@/lib/whatsapp/waha-api'
import { processWebhook } from './process-webhook'
import { isWahaGroupChat, translateWahaEvent } from './waha-translate'

export const IMPORT_CHAT_LIMIT = 30
export const IMPORT_MESSAGES_PER_CHAT = 20

// Status updates, broadcast lists and channels are not conversations.
const SKIPPED_CHAT = /@(broadcast|newsletter)$/

export interface WahaImportResult {
  chats: number
  messages: number
  failedChats: number
}

export async function importWahaHistory(args: {
  conn: WahaConnection
  /** whatsapp_config.phone_number_id (`waha_<hex>`). */
  routingKey: string
  /** The linked number's digits, to recognise notes-to-self. */
  ownPhone: string | null
  chatLimit?: number
  messagesPerChat?: number
}): Promise<WahaImportResult> {
  const { conn, routingKey } = args
  const me = args.ownPhone ? { id: `${args.ownPhone}@c.us` } : null
  const result: WahaImportResult = { chats: 0, messages: 0, failedChats: 0 }

  // One WAHA lookup per hidden-number contact, however many messages.
  const lidCache = new Map<string, Promise<string | null>>()
  const resolveLid = (lid: string) => {
    if (!lidCache.has(lid)) lidCache.set(lid, resolveWahaLid({ ...conn, lid }))
    return lidCache.get(lid)!
  }

  const chats = await listWahaChats({ ...conn, limit: args.chatLimit ?? IMPORT_CHAT_LIMIT })
  for (const chat of chats) {
    if (!chat.id || SKIPPED_CHAT.test(chat.id)) continue
    try {
      const messages = await getWahaChatMessages({
        ...conn,
        chatId: chat.id,
        limit: args.messagesPerChat ?? IMPORT_MESSAGES_PER_CHAT,
      })
      // WAHA lists newest first; store oldest first so the thread's
      // summary ends on the latest message.
      const ordered = [...messages].sort(
        (a, b) => Number(a.timestamp ?? 0) - Number(b.timestamp ?? 0)
      )
      const groupName = isWahaGroupChat(chat.id) ? chat.name?.trim() || null : null
      for (const payload of ordered) {
        const body = await translateWahaEvent(
          { event: 'message.any', session: conn.session, me, payload },
          {
            routingKey,
            baseUrl: conn.baseUrl,
            resolveLid,
            resolveGroupName: async () => groupName,
            historical: true,
          }
        )
        if (!body) continue
        await processWebhook(body)
        result.messages++
      }
      result.chats++
    } catch (err) {
      result.failedChats++
      console.error('[waha import] chat failed:', chat.id, err)
    }
  }
  return result
}
