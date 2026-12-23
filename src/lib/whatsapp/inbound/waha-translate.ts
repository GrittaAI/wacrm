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
//   message / message.any → value.messages[] + value.contacts[]
//   message.ack           → value.statuses[]
//   message.reaction      → value.messages[] of type 'reaction'
// Everything else returns null. 'session.status' is handled by the
// route itself (it updates whatsapp_config.status).
//
// Beyond Meta's shape, messages carry `wacrm` hints (see WacrmHints):
//   - fromMe messages (typed on the linked phone) are `outbound`: stored
//     as agent messages on the recipient's conversation, no bots run.
//   - group messages: the group is the "contact" (keyed by its
//     `…@g.us` id in wa_user_id) and each message keeps its author's
//     name. Bots never answer in groups.
//   - history import sets `historical`: stored quietly.
// Still skipped: status updates, broadcast lists and channels.
// ============================================================

import { chatIdFromWahaMessageId, phoneFromWahaChatId } from '@/lib/whatsapp/waha-api'
import { connectorNeutral } from '../connector-wording'
import type { AdReferral, MetaError, WacrmHints, WhatsAppMessage, WhatsAppWebhookEntry } from './process-webhook'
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

export interface WahaMessagePayload {
  id?: string
  timestamp?: number
  from?: string
  to?: string
  /** Group messages: the author's chat id. */
  participant?: string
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
  /** Group subject for a `…@g.us` id. Falls back to the id's digits. */
  resolveGroupName?: (groupId: string) => Promise<string | null>
  /** History import: mark messages `historical` (stored, no side effects). */
  historical?: boolean
}

export type MetaShapedBody = { entry: WhatsAppWebhookEntry[] }

const IGNORED_CHAT = /@(broadcast|newsletter)$/
const GROUP_CHAT = /@g\.us$/

export function isWahaGroupChat(chatId: string | undefined | null): chatId is string {
  return !!chatId && GROUP_CHAT.test(chatId)
}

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

/** Phone digits for a 1:1 WAHA chat id, resolving `@lid` when needed. */
async function senderPhone(chatId: string | undefined, ctx: TranslateContext): Promise<string | null> {
  if (!chatId || IGNORED_CHAT.test(chatId) || GROUP_CHAT.test(chatId)) return null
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
  ctx: Pick<TranslateContext, 'baseUrl' | 'historical'>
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
    if (!url && ctx.historical) {
      return {
        type: 'unsupported',
        errors: [
          {
            code: 0,
            title: 'Media from chat history is not imported',
            message: 'Open WhatsApp on the phone to see this photo or file.',
          },
        ],
      }
    }
    if (!url) {
      const err: MetaError = {
        code: 0,
        title: 'The media could not be downloaded',
        message:
          typeof p.media?.error === 'string'
            ? connectorNeutral(p.media.error)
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
        title: 'This message type is not supported yet',
        message: 'A poll, contact card, view-once or similar message. Open WhatsApp on the phone to see it.',
      },
    ],
  }
}

/** Serialized id of the quoted message, in the form messages are stored under. */
function quotedId(p: WahaMessagePayload, chatId: string, me: WahaWebhookEvent['me']): string | undefined {
  const raw = p.replyTo?.id
  if (!raw) return undefined
  if (/^(true|false)_/.test(raw)) return raw
  const participant = p.replyTo?.participant
  const ours =
    !!participant && !!me?.id && phoneFromWahaChatId(participant) === phoneFromWahaChatId(me.id)
  // Group ids carry the author as a fourth segment for others' messages.
  if (GROUP_CHAT.test(chatId)) {
    return ours ? `true_${chatId}_${raw}` : `false_${chatId}_${raw}${participant ? `_${participant}` : ''}`
  }
  return `${ours ? 'true' : 'false'}_${chatId}_${raw}`
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v : undefined
}

/** WhatsApp Web's ctwaContext → Meta's referral shape. */
export function adReferralFrom(ctwa: unknown): AdReferral | undefined {
  if (!ctwa || typeof ctwa !== 'object') return undefined
  const c = ctwa as Record<string, unknown>
  const referral: AdReferral = {
    source_url: str(c.sourceUrl),
    source_id: str(c.sourceId),
    source_type: str(c.sourceType),
    headline: str(c.title),
    body: str(c.description),
    thumbnail_url: str(c.thumbnailUrl),
    ctwa_clid: str(c.ctwaClid) ?? str(c.clid),
  }
  return referral.source_id || referral.source_url ? referral : undefined
}

function notifyName(p: WahaMessagePayload): string | undefined {
  return (
    (typeof p._data?.notifyName === 'string' && p._data.notifyName) ||
    (typeof p._data?.pushName === 'string' && p._data.pushName) ||
    undefined
  )
}

/**
 * Who a message belongs to, from the business's point of view: the
 * customer (1:1) or the group. `phone` keys 1:1 contacts; `groupId` keys
 * group "contacts" (stored in wa_user_id).
 */
type Party =
  | { kind: 'direct'; phone: string; chatId: string }
  | { kind: 'group'; groupId: string; name: string }

async function partyFor(
  chatId: string | undefined,
  ctx: TranslateContext
): Promise<Party | null> {
  if (!chatId || IGNORED_CHAT.test(chatId)) return null
  if (GROUP_CHAT.test(chatId)) {
    const name = (await ctx.resolveGroupName?.(chatId)) || `Group ${chatId.split('@')[0]}`
    return { kind: 'group', groupId: chatId, name }
  }
  const phone = await senderPhone(chatId, ctx)
  return phone ? { kind: 'direct', phone, chatId: `${phone}@c.us` } : null
}

function contactFor(party: Party, name: string | undefined) {
  return party.kind === 'group'
    ? { profile: { name: party.name }, wa_id: '', user_id: party.groupId }
    : { profile: { name: name || undefined }, wa_id: party.phone }
}

const ACK_STATUS: Record<number, string> = { [-1]: 'failed', 1: 'sent', 2: 'delivered', 3: 'read', 4: 'read' }

export async function translateWahaEvent(
  evt: WahaWebhookEvent,
  ctx: TranslateContext
): Promise<MetaShapedBody | null> {
  const p = (evt.payload ?? {}) as WahaMessagePayload

  if (evt.event === 'message' || evt.event === 'message.any') {
    if (!p.id) return null
    const outbound = p.fromMe === true
    // A message's chat: the sender's for inbound, the recipient's for
    // messages typed on the linked phone.
    const party = await partyFor(outbound ? p.to : p.from, ctx)
    if (!party) return null
    // Notes to self (the business's own number) aren't customer chats.
    if (party.kind === 'direct' && evt.me?.id && party.phone === phoneFromWahaChatId(evt.me.id)) return null

    const isGroup = party.kind === 'group'
    const authorName = isGroup && !outbound
      ? notifyName(p) ?? (await senderPhone(p.participant, ctx)) ?? undefined
      : undefined

    const content = contentFor(p, ctx)
    let message: WhatsAppMessage = {
      id: p.id,
      from: party.kind === 'direct' ? party.phone : '',
      timestamp: seconds(p.timestamp, evt.timestamp),
      ...content,
    }
    const hints: WacrmHints = {}
    if (outbound) hints.outbound = true
    if (isGroup) hints.group = true
    if (authorName) hints.senderName = authorName
    if (ctx.historical) hints.historical = true
    if (Object.keys(hints).length) message.wacrm = hints

    const context = quotedId(p, party.kind === 'group' ? party.groupId : party.chatId, evt.me)
    if (context) message.context = { id: context }

    // Click-to-WhatsApp ad, as WhatsApp Web exposes it (best effort: the
    // field is undocumented and only on the chat's first message).
    if (!outbound && party.kind === 'direct') {
      const referral = adReferralFrom(p._data?.ctwaContext)
      if (referral) message.referral = referral
    }

    // Numbered answers to a pending menu — only for live 1:1 customer replies.
    if (
      message.type === 'text' &&
      ctx.matchInteractive &&
      party.kind === 'direct' &&
      !outbound &&
      !ctx.historical
    ) {
      const match = await ctx.matchInteractive(party.phone, message.text!.body)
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

    // The contact name only comes from the customer's own messages; our
    // outbound ones carry the business's name.
    return envelope(ctx, evt.me, {
      contacts: [contactFor(party, outbound ? undefined : notifyName(p))],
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
              ? [{ code: 0, title: 'WhatsApp reported that the message could not be sent' }]
              : undefined,
        },
      ],
    })
  }

  if (evt.event === 'message.reaction') {
    if (p.fromMe || !p.id || !p.reaction?.messageId) return null
    // Group reactions come from the participant; the chat is the group.
    const chat = isWahaGroupChat(chatIdFromWahaMessageId(p.id)) ? chatIdFromWahaMessageId(p.id)! : p.from
    const party = await partyFor(chat, ctx)
    if (!party) return null
    return envelope(ctx, evt.me, {
      contacts: [contactFor(party, undefined)],
      messages: [
        {
          id: p.id,
          from: party.kind === 'direct' ? party.phone : '',
          timestamp: seconds(p.timestamp, evt.timestamp),
          type: 'reaction',
          reaction: { message_id: p.reaction.messageId, emoji: p.reaction.text ?? '' },
        },
      ],
    })
  }

  return null
}
