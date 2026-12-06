// ============================================================
// WAHA webhook event → Meta Cloud API webhook payload.
//
// The shared inbound pipeline (./process-webhook.ts) speaks Meta's
// shape. Translating WAHA's events into it — rather than growing a
// second pipeline — means contacts, conversations, media mirroring,
// statuses, reactions, automations, flows, AI replies and outbound
// webhooks all behave identically on both providers.
//
// Handled WAHA events (shapes from WAHA's OpenAPI spec, 2026.10.1):
//   message           → value.messages[] + value.contacts[]
//   message.ack       → value.statuses[]
//   message.reaction  → value.messages[] of type 'reaction'
// Everything else returns null. 'session.status' is handled by the
// route itself (it updates whatsapp_config.status).
//
// Deliberately skipped: our own messages (fromMe), groups, broadcasts,
// channels and status updates — wacrm is a 1:1 customer inbox.
// ============================================================

import { phoneFromWahaChatId } from '@/lib/whatsapp/waha-api'
import type { MetaError, WhatsAppMessage, WhatsAppWebhookEntry } from './process-webhook'
import type { InteractiveReplyMatch } from './waha-interactive'

export interface WahaWebhookEvent {
  event: string
  session: string
  /** Event time, Unix milliseconds. */
  timestamp?: number
  me?: { id?: string; pushName?: string } | null
  payload?: Record<string, unknown> | null
}

interface WahaMedia {
  url?: string | null
  mimetype?: string | null
  filename?: string | null
  error?: unknown
}

interface WahaMessagePayload {
  id?: string
  timestamp?: number
  from?: string
  fromMe?: boolean
  body?: string | null
  hasMedia?: boolean
  media?: WahaMedia | null
  location?: { latitude?: string | number; longitude?: string | number; name?: string; address?: string } | null
  replyTo?: { id?: string; participant?: string } | null
  ack?: number
  reaction?: { text?: string; messageId?: string } | null
  _data?: Record<string, unknown> | null
}

export interface TranslateContext {
  /** whatsapp_config.phone_number_id of the WAHA row (`waha_<hex>`). */
  routingKey: string
  /** Configured WAHA base URL. Media URLs are re-pointed at it. */
  baseUrl: string
  /** Resolve `<id>@lid` to a phone chat id via WAHA. */
  resolveLid: (lid: string) => Promise<string | null>
  /** Map a text answer onto a pending interactive menu, if any. */
  matchInteractive?: (phone: string, text: string) => Promise<InteractiveReplyMatch | null>
}

export type MetaShapedBody = { entry: WhatsAppWebhookEntry[] }

const IGNORED_CHAT = /@(g\.us|broadcast|newsletter)$/

/**
 * WAHA builds media URLs from its own WAHA_BASE_URL, which is often
 * `http://localhost:3000` and unreachable from wacrm. Keep the path,
 * use the configured base URL — this also guarantees the API key is
 * only ever sent to the WAHA server the admin configured.
 */
export function repointWahaMediaUrl(url: string, baseUrl: string): string | null {
  try {
    const u = new URL(url)
    return `${baseUrl.replace(/\/+$/, '')}${u.pathname}${u.search}`
  } catch {
    return url.startsWith('/') ? `${baseUrl.replace(/\/+$/, '')}${url}` : null
  }
}

/** Last id segment, letters/digits only — safe for storage file names. */
export function shortWahaId(serialized: string): string {
  const tail = serialized.split('_').filter(Boolean).pop() ?? serialized
  return tail.replace(/[^A-Za-z0-9]/g, '').slice(0, 40) || 'media'
}

function seconds(ts: number | undefined, fallbackMs?: number): string {
  if (typeof ts === 'number' && Number.isFinite(ts)) {
    // WAHA message timestamps are seconds; event timestamps are ms.
    return String(ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts))
  }
  return String(Math.floor((fallbackMs ?? Date.now()) / 1000))
}

/** Sender phone digits for a WAHA chat id, resolving `@lid` when needed. */
async function senderPhone(chatId: string | undefined, ctx: TranslateContext): Promise<string | null> {
  if (!chatId || IGNORED_CHAT.test(chatId)) return null
  if (chatId.endsWith('@lid')) {
    const pn = await ctx.resolveLid(chatId)
    return phoneFromWahaChatId(pn)
  }
  return phoneFromWahaChatId(chatId)
}

function envelope(
  ctx: TranslateContext,
  me: WahaWebhookEvent['me'],
  value: Partial<WhatsAppWebhookEntry['changes'][number]['value']>
): MetaShapedBody {
  return {
    entry: [
      {
        id: ctx.routingKey,
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: phoneFromWahaChatId(me?.id) ?? '',
                phone_number_id: ctx.routingKey,
              },
              ...value,
            },
          },
        ],
      },
    ],
  }
}

function contentFor(
  p: WahaMessagePayload,
  ctx: TranslateContext
): Pick<WhatsAppMessage, 'type' | 'text' | 'image' | 'video' | 'audio' | 'document' | 'sticker' | 'location' | 'errors'> {
  const id = shortWahaId(p.id ?? '')
  const caption = p.body?.trim() ? p.body : undefined

  if (p.location && p.location.latitude != null && p.location.longitude != null) {
    return {
      type: 'location',
      location: {
        latitude: Number(p.location.latitude),
        longitude: Number(p.location.longitude),
        name: p.location.name,
        address: p.location.address,
      },
    }
  }

  if (p.hasMedia) {
    const url = p.media?.url ? repointWahaMediaUrl(p.media.url, ctx.baseUrl) : null
    if (!url) {
      const err: MetaError = {
        code: 0,
        title: 'WAHA could not download this media',
        message:
          typeof p.media?.error === 'string'
            ? p.media.error
            : 'Ask the customer to send it again.',
      }
      return { type: 'unsupported', errors: [err] }
    }
    const mime = p.media?.mimetype || 'application/octet-stream'
    const waType = typeof p._data?.type === 'string' ? (p._data.type as string) : ''
    if (waType === 'sticker') return { type: 'sticker', sticker: { id, mime_type: mime, url } }
    if (mime.startsWith('image/')) return { type: 'image', image: { id, mime_type: mime, caption, url } }
    if (mime.startsWith('video/')) return { type: 'video', video: { id, mime_type: mime, caption, url } }
    if (mime.startsWith('audio/')) return { type: 'audio', audio: { id, mime_type: mime, url } }
    return {
      type: 'document',
      document: { id, mime_type: mime, filename: p.media?.filename ?? undefined, caption, url },
    }
  }

  if (p.body && p.body.length > 0) return { type: 'text', text: { body: p.body } }

  return {
    type: 'unsupported',
    errors: [
      {
        code: 0,
        title: 'Message type not supported by WAHA',
        message: 'A poll, contact card, view-once or similar message. Open WhatsApp on the phone to see it.',
      },
    ],
  }
}

/** Serialized id of the quoted message, in the form our sends are stored under. */
function quotedId(p: WahaMessagePayload, phone: string, me: WahaWebhookEvent['me']): string | undefined {
  const raw = p.replyTo?.id
  if (!raw) return undefined
  if (/^(true|false)_/.test(raw)) return raw
  const ours =
    !!p.replyTo?.participant &&
    !!me?.id &&
    phoneFromWahaChatId(p.replyTo.participant) === phoneFromWahaChatId(me.id)
  return `${ours ? 'true' : 'false'}_${phone}@c.us_${raw}`
}

const ACK_STATUS: Record<number, string> = { [-1]: 'failed', 1: 'sent', 2: 'delivered', 3: 'read', 4: 'read' }

export async function translateWahaEvent(
  evt: WahaWebhookEvent,
  ctx: TranslateContext
): Promise<MetaShapedBody | null> {
  const p = (evt.payload ?? {}) as WahaMessagePayload

  if (evt.event === 'message') {
    if (p.fromMe || !p.id) return null
    const phone = await senderPhone(p.from, ctx)
    if (!phone) return null

    const content = contentFor(p, ctx)
    let message: WhatsAppMessage = {
      id: p.id,
      from: phone,
      timestamp: seconds(p.timestamp, evt.timestamp),
      ...content,
    }
    const context = quotedId(p, phone, evt.me)
    if (context) message.context = { id: context }

    if (message.type === 'text' && ctx.matchInteractive) {
      const match = await ctx.matchInteractive(phone, message.text!.body)
      if (match) {
        message = {
          ...message,
          type: 'interactive',
          text: undefined,
          interactive:
            match.type === 'button_reply'
              ? { type: 'button_reply', button_reply: { id: match.id, title: match.title } }
              : {
                  type: 'list_reply',
                  list_reply: { id: match.id, title: match.title, description: match.description },
                },
        }
      }
    }

    const name =
      (typeof p._data?.notifyName === 'string' && p._data.notifyName) ||
      (typeof p._data?.pushName === 'string' && p._data.pushName) ||
      undefined
    return envelope(ctx, evt.me, {
      contacts: [{ profile: { name: name || undefined }, wa_id: phone }],
      messages: [message],
    })
  }

  if (evt.event === 'message.ack') {
    // Only acks on messages we sent move a status forward.
    if (!p.id || p.fromMe === false) return null
    const status = typeof p.ack === 'number' ? ACK_STATUS[p.ack] : undefined
    if (!status) return null
    const recipient = phoneFromWahaChatId((p as { to?: string }).to) ?? ''
    return envelope(ctx, evt.me, {
      statuses: [
        {
          id: p.id,
          status,
          timestamp: seconds(undefined, evt.timestamp),
          recipient_id: recipient,
          errors:
            status === 'failed'
              ? [{ code: 0, title: 'WAHA reported that the message could not be sent' }]
              : undefined,
        },
      ],
    })
  }

  if (evt.event === 'message.reaction') {
    if (p.fromMe || !p.id || !p.reaction?.messageId) return null
    const phone = await senderPhone(p.from, ctx)
    if (!phone) return null
    return envelope(ctx, evt.me, {
      contacts: [{ profile: {}, wa_id: phone }],
      messages: [
        {
          id: p.id,
          from: phone,
          timestamp: seconds(p.timestamp, evt.timestamp),
          type: 'reaction',
          reaction: { message_id: p.reaction.messageId, emoji: p.reaction.text ?? '' },
        },
      ],
    })
  }

  return null
}
