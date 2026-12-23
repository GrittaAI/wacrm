// ============================================================
// Outbound WhatsApp channel — one interface, one implementation per
// provider.
//
// Everything that sends (inbox, public API, automations, flows, AI
// replies, reactions, typing indicators, broadcasts) goes through
// `channelForConfig(config)` instead of calling a provider directly.
// The Meta channel is a thin wrapper over `meta-api.ts`, so its
// behaviour is exactly what it was before; the WAHA channel maps the
// same calls onto `waha-api.ts`.
//
// WAHA gaps, handled here so callers don't need to know:
//   - Templates: not a WhatsApp Web concept → ProviderUnsupportedError.
//   - Interactive buttons / lists: WhatsApp Web can't send them reliably,
//     so they go out as a numbered text menu. Replies are mapped back to
//     the option ids on the inbound side (inbound/waha-interactive.ts),
//     so Flows keep working.
// ============================================================

import {
  sendInteractiveButtons,
  sendInteractiveList,
  sendMediaMessage,
  sendReactionMessage,
  sendTemplateMessage,
  sendTextMessage,
  sendTypingIndicator,
  type MediaKind,
  type SendInteractiveButtonsArgs,
  type SendInteractiveListArgs,
  type SendTemplateMessageArgs,
} from '@/lib/whatsapp/meta-api'
import {
  chatIdFromWahaMessageId,
  wahaSendMedia,
  wahaSendReaction,
  wahaSendText,
  wahaStartTyping,
  type WahaConnection,
} from '@/lib/whatsapp/waha-api'
import { decrypt } from '@/lib/whatsapp/encryption'
import { resolveOutboundMediaLink } from '@/lib/storage/server'
import {
  ProviderUnsupportedError,
  providerOf,
  type WhatsAppConfigLike,
  type WhatsAppProvider,
} from '@/lib/whatsapp/provider'

export interface ChannelSendResult {
  /** Provider message id — Meta wamid, or WAHA serialized message id. */
  messageId: string
}

type Creds = 'phoneNumberId' | 'accessToken'
export type ChannelTextArgs = { to: string; text: string; contextMessageId?: string }
export type ChannelMediaArgs = {
  to: string
  kind: MediaKind
  link: string
  caption?: string
  filename?: string
  contextMessageId?: string
}
export type ChannelButtonsArgs = Omit<SendInteractiveButtonsArgs, Creds>
export type ChannelListArgs = Omit<SendInteractiveListArgs, Creds>
export type ChannelTemplateArgs = Omit<SendTemplateMessageArgs, Creds>
export type ChannelReactionArgs = { to: string; targetMessageId: string; emoji: string }
export type ChannelTypingArgs = {
  /** Recipient. Optional: WAHA can derive the chat from a serialized message id. */
  to?: string
  /** Provider id of the inbound message being answered. */
  inboundMessageId: string
}

export interface WhatsAppChannel {
  readonly provider: WhatsAppProvider
  /** Whether approved message templates can be sent. */
  readonly supportsTemplates: boolean
  sendText(args: ChannelTextArgs): Promise<ChannelSendResult>
  sendMedia(args: ChannelMediaArgs): Promise<ChannelSendResult>
  sendInteractiveButtons(args: ChannelButtonsArgs): Promise<ChannelSendResult>
  sendInteractiveList(args: ChannelListArgs): Promise<ChannelSendResult>
  sendTemplate(args: ChannelTemplateArgs): Promise<ChannelSendResult>
  sendReaction(args: ChannelReactionArgs): Promise<void>
  sendTyping(args: ChannelTypingArgs): Promise<void>
}

/**
 * The channel for an account's whatsapp_config row. Pass `credential`
 * when the caller has already decrypted `access_token` (Meta token or
 * WAHA API key); otherwise it is decrypted here.
 *
 * Pass `accountId` whenever the channel may send media: media stored in
 * the account's private bucket is referenced by app storage URLs, which
 * the provider can't fetch, so they are swapped for presigned links
 * (see `withStoredMediaLinks`).
 */
export function channelForConfig(
  config: WhatsAppConfigLike,
  credential?: string,
  opts: { accountId?: string } = {}
): WhatsAppChannel {
  const secret = credential ?? (config.access_token ? decrypt(config.access_token) : '')
  let channel: WhatsAppChannel
  if (providerOf(config) === 'waha') {
    if (!config.waha_base_url || !config.waha_session) {
      throw new Error('The WhatsApp connection is incomplete. Link the phone again in Settings → WhatsApp.')
    }
    channel = wahaChannel({
      baseUrl: config.waha_base_url,
      apiKey: secret,
      session: config.waha_session,
    })
  } else {
    channel = metaChannel(config.phone_number_id, secret)
  }
  return opts.accountId ? withStoredMediaLinks(channel, opts.accountId) : channel
}

/**
 * Wrap a channel so media links that point at the account's own storage
 * (`/api/storage/files/…`) reach the provider as short-lived presigned
 * S3 URLs. Any other link passes through untouched. A link into another
 * account's storage is refused by the storage module, so the send fails
 * instead of leaking that object.
 */
export function withStoredMediaLinks(
  channel: WhatsAppChannel,
  accountId: string,
  resolve: typeof resolveOutboundMediaLink = resolveOutboundMediaLink
): WhatsAppChannel {
  return {
    ...channel,
    sendMedia: async (a) =>
      channel.sendMedia({ ...a, link: await resolve(accountId, a.link) }),
    sendTemplate: async (a) =>
      channel.sendTemplate({
        ...a,
        ...(await resolveTemplateMediaLinks(accountId, a, resolve)),
      }),
  }
}

/**
 * The template-send counterpart of `withStoredMediaLinks`, for callers
 * that send templates without a channel (broadcasts): returns `template`
 * and `messageParams` with any stored header media swapped for a
 * presigned link. Signing is local, so calling it per recipient is cheap.
 */
export async function resolveTemplateMediaLinks(
  accountId: string,
  args: Pick<ChannelTemplateArgs, 'template' | 'messageParams'>,
  resolve: typeof resolveOutboundMediaLink = resolveOutboundMediaLink
): Promise<Pick<ChannelTemplateArgs, 'template' | 'messageParams'>> {
  const { template, messageParams } = args
  return {
    template: template?.header_media_url
      ? {
          ...template,
          header_media_url: await resolve(accountId, template.header_media_url),
        }
      : template,
    messageParams: messageParams?.headerMediaUrl
      ? {
          ...messageParams,
          headerMediaUrl: await resolve(accountId, messageParams.headerMediaUrl),
        }
      : messageParams,
  }
}

export function metaChannel(phoneNumberId: string, accessToken: string): WhatsAppChannel {
  const creds = { phoneNumberId, accessToken }
  return {
    provider: 'meta',
    supportsTemplates: true,
    sendText: (a) => sendTextMessage({ ...creds, ...a }),
    sendMedia: (a) => sendMediaMessage({ ...creds, ...a }),
    sendInteractiveButtons: (a) => sendInteractiveButtons({ ...creds, ...a }),
    sendInteractiveList: (a) => sendInteractiveList({ ...creds, ...a }),
    sendTemplate: (a) => sendTemplateMessage({ ...creds, ...a }),
    sendReaction: async (a) => {
      await sendReactionMessage({ ...creds, ...a })
    },
    sendTyping: (a) => sendTypingIndicator({ ...creds, messageId: a.inboundMessageId }),
  }
}

export function wahaChannel(conn: WahaConnection): WhatsAppChannel {
  return {
    provider: 'waha',
    supportsTemplates: false,
    sendText: (a) =>
      wahaSendText({ ...conn, to: a.to, text: a.text, replyTo: a.contextMessageId }),
    sendMedia: (a) =>
      wahaSendMedia({
        ...conn,
        to: a.to,
        kind: a.kind,
        url: a.link,
        caption: a.caption,
        filename: a.filename,
        replyTo: a.contextMessageId,
      }),
    sendInteractiveButtons: (a) =>
      wahaSendText({
        ...conn,
        to: a.to,
        text: renderInteractiveAsText({
          header: a.headerText,
          body: a.bodyText,
          footer: a.footerText,
          options: a.buttons.map((b) => ({ title: b.title })),
        }),
        replyTo: a.contextMessageId,
      }),
    sendInteractiveList: (a) =>
      wahaSendText({
        ...conn,
        to: a.to,
        text: renderInteractiveAsText({
          header: a.headerText,
          body: a.bodyText,
          footer: a.footerText,
          options: a.sections.flatMap((s) =>
            s.rows.map((r) => ({ title: r.title, description: r.description }))
          ),
        }),
        replyTo: a.contextMessageId,
      }),
    sendTemplate: async () => {
      throw new ProviderUnsupportedError('waha', 'Message templates')
    },
    sendReaction: (a) =>
      wahaSendReaction({ ...conn, messageId: a.targetMessageId, reaction: a.emoji }),
    sendTyping: async (a) => {
      const to = a.to ?? chatIdFromWahaMessageId(a.inboundMessageId)
      if (to) await wahaStartTyping({ ...conn, to })
    },
  }
}

/**
 * Text fallback for an interactive message: header in bold, body,
 * numbered options, footer in italics, and how to answer. The numbering
 * is what `matchInteractiveReply` reads back.
 */
export function renderInteractiveAsText(args: {
  header?: string
  body: string
  footer?: string
  options: Array<{ title: string; description?: string }>
}): string {
  const lines: string[] = []
  if (args.header) lines.push(`*${args.header}*`)
  lines.push(args.body, '')
  args.options.forEach((o, i) => {
    lines.push(`${i + 1}. ${o.title}${o.description ? ` — ${o.description}` : ''}`)
  })
  if (args.footer) lines.push('', `_${args.footer}_`)
  lines.push('', 'Reply with the number of your choice.')
  return lines.join('\n')
}
