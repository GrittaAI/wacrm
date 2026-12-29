// ============================================================
// Inbound WhatsApp processing, shared by every provider.
//
// Takes a payload in Meta's Cloud API webhook shape and does
// everything downstream: contact + conversation find-or-create,
// message persistence, media mirroring, status updates, reactions,
// and the fan-out to automations, flows, AI auto-reply and
// outbound webhooks.
//
// The Meta webhook route (/api/whatsapp/webhook) passes Meta's
// payload straight through. Other providers (WAHA, see
// ./waha-translate.ts) translate their own events into this shape
// first, so the whole pipeline is reused unchanged. Which provider
// an event belongs to is decided by the whatsapp_config row its
// `metadata.phone_number_id` resolves to — that row also decides
// how media is fetched (see ./media-source.ts).
//
// Moved out of the route file verbatim: Next.js route modules may
// only export HTTP handlers and route config.
// ============================================================

import { inboundLeadSource, type LeadSource, type LeadSourceDetail } from '@/lib/lead-source/sources'
import { writeWithLeadSource } from '@/lib/lead-source/compat'
import { createSystemDataClient } from '@/lib/data/server'
import { mirrorInboundMedia } from '@/lib/whatsapp/mirror-inbound-media'
import { normalizePhone } from '@/lib/whatsapp/phone-utils'
import { chatScope } from '@/lib/inbox/chat-scope'
import {
  hasUsableIdentity,
  identityDisplayName,
  resolveInboundIdentity,
  type WaContactPayload,
  type WaIdentity,
} from '@/lib/whatsapp/wa-identity'
import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe'
import { reopenClosedConversation } from '@/lib/conversations/reopen'
import { claimFirstInboundMessage } from '@/lib/conversations/first-inbound'
import { flushNotifications, notifyInboundMessage } from '@/lib/notifications/team'
import { pickContactDisplayName } from '@/lib/notifications/browser-notify'
import { autoAssignConversation } from '@/lib/conversations/auto-assign'
import { resumeAwaitingReply, runAutomationsForTrigger } from '@/lib/automations/engine'
import { dispatchInboundToFlows } from '@/lib/flows/engine'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'
import {
  applyBroadcastRecipientStatus,
  flagBroadcastReply,
} from '@/lib/whatsapp/broadcast-recipient-webhook'
import {
  handleTemplateWebhookChange,
  isTemplateWebhookField,
} from '@/lib/whatsapp/template-webhook'
import { applyMessageStatus } from '@/lib/whatsapp/message-status-sync'
import {
  publishAccountEvent,
  publishConversationRow,
  publishReactionsSnapshot,
} from '@/lib/realtime/server'
import type { Message } from '@/types'
import { inboundMediaSourceForConfig, type InboundMediaSource } from './media-source'
import {
  captureInboundProgressMedia,
  mayBeProgressMedia,
  type InboundProgressMedia,
} from '@/lib/coach-progress/capture'
import { supabaseProgressRepository } from '@/lib/coach-progress/supabase-repository'
import {
  advanceEnquiryOnReply,
  fileClientPhoto,
  openEnquiryForMessage,
  type InboundClientPhoto,
} from '@/lib/coaching/service'
import { whatsappMessenger } from '@/lib/coaching/whatsapp-messenger'

export interface AdReferral {
  source_url?: string
  source_id?: string
  source_type?: string
  headline?: string
  body?: string
  media_type?: string
  image_url?: string
  video_url?: string
  thumbnail_url?: string
  ctwa_clid?: string
}

/**
 * wacrm-only hints a provider adapter (WAHA) adds to a Meta-shaped
 * message. Meta deliveries never carry them.
 */
export interface WacrmHints {
  /** Sent by the business from the linked phone: store as an agent message. */
  outbound?: boolean
  /** A group chat message: never answered by flows, automations or AI. */
  group?: boolean
  /** Group messages: the author's name, shown on the bubble. */
  senderName?: string
  /** History import: store only, no unread bump and no side effects. */
  historical?: boolean
}

export interface WhatsAppMessage {
  id: string
  wacrm?: WacrmHints
  /**
   * Sender's phone number. **Optional since Meta's username rollout** —
   * a sender who has adopted a WhatsApp username and has no recent
   * interaction history with this business arrives with no phone number
   * at all, identified only by `from_user_id` (issue #519). See
   * `@/lib/whatsapp/wa-identity`.
   */
  from?: string
  /** Sender's business-scoped user ID (BSUID). */
  from_user_id?: string
  /** Sender's portfolio-level BSUID. */
  from_parent_user_id?: string
  timestamp: string
  type: string
  text?: { body: string }
  // `url` is never sent by Meta. Non-Meta providers (WAHA) set it to a
  // direct download URL, because they have no media-id lookup.
  image?: { id: string; mime_type: string; caption?: string; url?: string }
  video?: { id: string; mime_type: string; caption?: string; url?: string }
  document?: { id: string; mime_type: string; filename?: string; caption?: string; url?: string }
  audio?: { id: string; mime_type: string; url?: string }
  sticker?: { id: string; mime_type: string; url?: string }
  location?: { latitude: number; longitude: number; name?: string; address?: string }
  reaction?: { message_id: string; emoji: string }
  /**
   * Set when the customer taps a button or list row on an interactive
   * message we sent. `button_reply.id` / `list_reply.id` is whatever id
   * we put on the button/row when sending — the Flows engine uses this
   * to advance the per-contact run.
   */
  interactive?: {
    type: 'button_reply' | 'list_reply'
    button_reply?: { id: string; title: string }
    list_reply?: { id: string; title: string; description?: string }
  }
  /**
   * Set when the customer taps a QUICK_REPLY button on a *template*
   * message — a broadcast, or any template send. Meta uses a different
   * envelope from `interactive` above: `type: 'button'`, the label in
   * `button.text`, and the payload configured on the template's button
   * in `button.payload` (Meta's own template editor doesn't ask for a
   * payload and mirrors the label into it).
   */
  button?: { text?: string; payload?: string }
  /** Present when the customer swipe-replies to one of our messages. */
  context?: { id: string }
  /**
   * Click-to-WhatsApp: present on the first message of a chat started
   * from a Facebook / Instagram ad (or boosted post).
   */
  referral?: AdReferral
  /**
   * Why Meta could not hand this message over. Set on a `type:
   * 'unsupported'` delivery — a view-once photo, a poll, a disappearing
   * message, or anything sent from an old or unofficial WhatsApp build.
   * The content is NOT included on such a delivery and cannot be fetched
   * afterwards, so this reason is the only thing there is to keep.
   */
  errors?: MetaError[]
}

/**
 * One entry of an `errors` array, as Meta sends it. Appears on a failed
 * *status* (why our outbound message bounced) and on an inbound *message*
 * Meta could not hand over — a `type: 'unsupported'` delivery carries the
 * reason here and no content at all.
 */
export interface MetaError {
  code: number
  title: string
  message?: string
  error_data?: { details?: string }
  href?: string
}

export interface WhatsAppWebhookEntry {
  id: string
  changes: Array<{
    value: {
      messaging_product: string
      metadata: {
        display_phone_number: string
        phone_number_id: string
      }
      contacts?: Array<{
        profile: { name?: string; username?: string }
        /** Absent for a username-only sender — see WhatsAppMessage.from. */
        wa_id?: string
        user_id?: string
        parent_user_id?: string
      }>
      messages?: WhatsAppMessage[]
      statuses?: Array<{
        id: string
        status: string
        timestamp: string
        recipient_id: string
        /**
         * Only present when `status === 'failed'`. Meta's reason for the
         * failure — `code` is a stable numeric error code (e.g. 131049),
         * `title` a short label, `error_data.details` the human-readable
         * explanation. See #535.
         */
        errors?: MetaError[]
      }>
    }
    field: string
  }>
}

// GET - Webhook verification

async function resolveAccountForPhoneNumber(
  phoneNumberId: string | undefined
): Promise<string | null> {
  if (!phoneNumberId) return null
  const { data, error } = await createSystemDataClient()
    .from('whatsapp_config')
    .select('account_id')
    .eq('phone_number_id', phoneNumberId)

  if (error) {
    console.error('Error resolving account for status update:', phoneNumberId, error)
    return null
  }
  if (!data || data.length !== 1) {
    console.error(
      `Status update for phone_number_id ${phoneNumberId} matched ${data?.length ?? 0} configs; message statuses skipped`
    )
    return null
  }
  return data[0].account_id
}

function metaTimestampToIso(timestamp: string): string | null {
  const seconds = Number.parseInt(timestamp, 10)
  return Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null
}

export async function processWebhook(body: { entry?: WhatsAppWebhookEntry[] }) {
  if (!body.entry) return

  for (const entry of body.entry) {
    for (const change of entry.changes) {
      // Template-lifecycle events (status / quality / components
      // updates from Meta) come in on a different change.field and
      // have a different value shape — route them through the
      // dedicated handler. Skip the messaging branches below so we
      // don't try to read message-shaped fields off a template event.
      // `entry.id` is the WABA id for template events — the handler
      // needs it to resolve the owning account when the template has
      // no local row yet (#534).
      if (isTemplateWebhookField(change.field)) {
        await handleTemplateWebhookChange(
          {
            field: change.field,
            value: change.value as unknown,
            wabaId: entry.id,
          },
          createSystemDataClient(),
        )
        continue
      }

      const value = change.value

      // Handle status updates
      if (value.statuses) {
        const statusAccountId = await resolveAccountForPhoneNumber(
          value.metadata?.phone_number_id
        )
        for (const status of value.statuses) {
          await handleStatusUpdate(status, statusAccountId)
        }
      }

      // Handle incoming messages
      if (!value.messages || !value.contacts) continue

      const phoneNumberId = value.metadata.phone_number_id

      // Find user's config by phone_number_id. `.single()` returns
      // PGRST116 for both 0 rows AND ≥2 rows — distinguish them so
      // operators see the real cause in logs. ≥2 rows shouldn't happen
      // post-migration 013 (UNIQUE constraint), but a row created
      // before the constraint, or a race, would still surface here.
      const { data: configRows, error: configError } = await createSystemDataClient()
        .from('whatsapp_config')
        .select('*')
        .eq('phone_number_id', phoneNumberId)

      if (configError) {
        console.error(
          'Error fetching whatsapp_config for phone_number_id:',
          phoneNumberId,
          configError
        )
        continue
      }

      if (!configRows || configRows.length === 0) {
        console.error('No config found for phone_number_id:', phoneNumberId)
        continue
      }

      if (configRows.length > 1) {
        console.error(
          `Multiple configs (${configRows.length}) found for phone_number_id:`,
          phoneNumberId,
          '— inbound message dropped. Resolve duplicates so each number maps to a single account.',
          'Account owners:',
          configRows.map((r: { account_id: string; user_id: string }) => `${r.account_id} (admin ${r.user_id})`)
        )
        continue
      }

      const config = configRows[0]

      // Meta media is fetched by id with the access token; WAHA media
      // by direct URL with the WAHA API key (see ./media-source.ts).
      const mediaSource = inboundMediaSourceForConfig(config)

      for (let i = 0; i < value.messages.length; i++) {
        const message = value.messages[i]
        const contact = value.contacts[i] || value.contacts[0]

        await processMessage(
          message,
          contact,
          // Tenancy — drives every contact / conversation lookup
          // and the engines' active-row dispatch.
          config.account_id,
          // Audit / sender-of-record — used as the user_id on row
          // inserts that need it for NOT NULL FK compliance. Always
          // the admin who saved the WhatsApp config.
          config.user_id,
          mediaSource,
          // Default ON: the column is NOT NULL DEFAULT TRUE, but a row
          // read before migration 039 lands would have it undefined,
          // and losing attachments is the failure mode worth avoiding.
          config.mirror_inbound_media !== false
        )
        // Deliver notifications the steps above created in the
        // database (an automation assigning the chat, say).
        await flushNotifications(createSystemDataClient(), config.account_id)
      }
    }
  }
}

async function handleStatusUpdate(
  status: {
    id: string
    status: string
    timestamp: string
    recipient_id: string
    errors?: MetaError[]
  },
  accountId: string | null
) {
  // Meta's reason for a failed send (#535). Only read on `failed`; a
  // later non-failed status for the same wamid leaves the error
  // columns alone rather than clearing them, so the reason survives.
  const failure =
    status.status === 'failed' && status.errors?.[0]
      ? {
          code: status.errors[0].code,
          title: status.errors[0].title,
          details: status.errors[0].error_data?.details ?? null,
        }
      : null

  if (failure) {
    console.warn(
      `WhatsApp message ${status.id} failed: [${failure.code}] ${failure.title}` +
        (failure.details ? ` — ${failure.details}` : '')
    )
  }

  const advancedMessages = accountId
    ? await applyMessageStatus(createSystemDataClient(), accountId, {
        wamid: status.id,
        status: status.status,
        failure,
        statusAt: metaTimestampToIso(status.timestamp),
      })
    : []

  // Webhook fan-out for this status change happens at the END of this
  // handler (after the broadcast mirror below), so a slow subscriber
  // endpoint can't delay the broadcast_recipients update.

  // 2) Mirror onto broadcast_recipients via whatsapp_message_id
  //    (added in migration 003). The aggregate trigger on
  //    broadcast_recipients re-derives the parent broadcast's
  //    sent/delivered/read/failed counts automatically.
  await applyBroadcastRecipientStatus(createSystemDataClient(), {
    whatsappMessageId: status.id,
    status: status.status,
    occurredAt: new Date(parseInt(status.timestamp) * 1000).toISOString(),
    failure,
  })

  // 3) Webhook fan-out for messages we store (inbox / API sends).
  //    Runs last so a slow subscriber can't delay the mirrors above.
  if (!accountId) return
  for (const advanced of advancedMessages) {
    await dispatchWebhookEvent(
      createSystemDataClient(),
      accountId,
      'message.status_updated',
      {
        whatsapp_message_id: status.id,
        conversation_id: advanced.conversation_id,
        status: status.status,
      }
    )
  }
}

/**
 * Flip the contact's most recent broadcast recipient row to `replied`
 * when it was sent within the reply window and isn't already replied.
 *
 * Runs on a best-effort basis — failures here must not break the
 * main inbound-message flow, so errors are swallowed with a log.
 */
async function captureProgressPhotoIfAny(message: InboundProgressMedia) {
  // Text, audio, documents and stickers exit before any query.
  if (!mayBeProgressMedia(message.messageType)) return
  try {
    await captureInboundProgressMedia(message, {
      repo: supabaseProgressRepository(createSystemDataClient()),
    })
  } catch (err) {
    // Never let progress filing break inbound handling.
    console.error('[webhook] progress photo capture failed:', err)
  }
}

async function openEnquiryIfAny(
  accountId: string,
  contactId: string,
  conversationId: string,
  leadSource: { source: LeadSource; detail: LeadSourceDetail }
) {
  try {
    // A returning person's new card carries this message's source (an
    // ad this time, say), while the contact keeps their first one.
    await openEnquiryForMessage(createSystemDataClient(), {
      accountId,
      contactId,
      conversationId,
      leadSource: leadSource.source,
      leadSourceDetail: leadSource.detail,
    })
  } catch (err) {
    console.error('[webhook] open enquiry failed:', err)
  }
}

async function advanceEnquiryIfAny(accountId: string, contactId: string) {
  try {
    await advanceEnquiryOnReply(createSystemDataClient(), { accountId, contactId })
  } catch (err) {
    console.error('[webhook] advance enquiry failed:', err)
  }
}

/** True when the photo was a coaching client's and has been filed. */
async function fileClientPhotoIfAny(photo: InboundClientPhoto): Promise<boolean> {
  if (photo.messageType !== 'image' && photo.messageType !== 'video') return false
  try {
    const system = createSystemDataClient()
    const result = await fileClientPhoto({ system, messenger: whatsappMessenger(system) }, photo)
    return result.handled
  } catch (err) {
    console.error('[webhook] food diary filing failed:', err)
    return false
  }
}

async function flagBroadcastReplyIfAny(accountId: string, contactId: string) {
  try {
    await flagBroadcastReply(createSystemDataClient(), accountId, contactId)
  } catch (err) {
    console.error('flagBroadcastReplyIfAny failed:', err)
  }
}

/**
 * Resolve a Meta-side message_id into the matching internal UUID, scoped
 * to one conversation. Returns null when we never received the parent
 * (e.g. a swipe-reply to a message older than this CRM install).
 */
async function lookupInternalIdByMetaId(
  metaId: string,
  conversationId: string
): Promise<string | null> {
  const { data, error } = await createSystemDataClient()
    .from('messages')
    .select('id')
    .eq('message_id', metaId)
    .eq('conversation_id', conversationId)
    .maybeSingle()
  if (error) {
    console.error('[webhook] lookupInternalIdByMetaId failed:', error.message)
    return null
  }
  return data?.id ?? null
}

/**
 * Persist an inbound reaction. WhatsApp reactions are not new messages —
 * they're per-(target, actor) state. We upsert / delete on
 * `message_reactions`, never write a row into `messages`.
 *
 * Best-effort: a missing parent (we never received it) is logged and
 * skipped so the webhook still acks 200 to Meta.
 */
async function handleReaction(
  message: WhatsAppMessage,
  accountId: string,
  conversationId: string,
  contactId: string
) {
  const reaction = message.reaction
  if (!reaction?.message_id) return

  const targetInternalId = await lookupInternalIdByMetaId(
    reaction.message_id,
    conversationId
  )
  if (!targetInternalId) {
    console.warn(
      '[webhook] reaction target message not found; skipping',
      reaction.message_id
    )
    return
  }

  // Empty emoji = removal (per Meta's Cloud API spec).
  if (!reaction.emoji) {
    const { error: delError } = await createSystemDataClient()
      .from('message_reactions')
      .delete()
      .eq('message_id', targetInternalId)
      .eq('actor_type', 'customer')
      .eq('actor_id', contactId)
    if (delError) {
      console.error('[webhook] reaction delete failed:', delError.message)
      return
    }
    await publishReactionsSnapshot(createSystemDataClient(), accountId, targetInternalId, conversationId)
    return
  }

  const { error: upsertError } = await createSystemDataClient()
    .from('message_reactions')
    .upsert(
      {
        message_id: targetInternalId,
        conversation_id: conversationId,
        actor_type: 'customer',
        actor_id: contactId,
        emoji: reaction.emoji,
      },
      { onConflict: 'message_id,actor_type,actor_id' }
    )
  if (upsertError) {
    console.error('[webhook] reaction upsert failed:', upsertError.message)
    return
  }
  await publishReactionsSnapshot(createSystemDataClient(), accountId, targetInternalId, conversationId)
}

async function processMessage(
  message: WhatsAppMessage,
  contact: WaContactPayload | undefined,
  // Tenancy. Resolved from the matched whatsapp_config row; every
  // contact / conversation / message row created downstream is
  // stamped with this so any member of the account can see it.
  accountId: string,
  // Sender-of-record for inserts that need a NOT NULL user_id FK
  // (contacts, conversations). Always the admin who saved the
  // WhatsApp config; the choice is arbitrary post-017 but stable.
  configOwnerUserId: string,
  mediaSource: InboundMediaSource,
  // Per-account opt-out for the inbound-media mirror (migration 039).
  // See parseMessageContent for what it turns off.
  mirrorMedia: boolean
) {
  const hints = message.wacrm ?? {}
  // A message typed on the linked phone (WAHA) is echoed back to us —
  // including the ones wacrm itself just sent through the API. The send
  // path stores its row (same message_id) right after WAHA accepts it,
  // so give it a head start; the idempotent insert below then turns the
  // echo of an app-sent message into a no-op. Waiting before the contact
  // lookup also keeps an echo from racing the customer's own message to
  // create the contact (and winning without the customer's name).
  if (hints.outbound && !hints.historical) await sleep(OUTBOUND_ECHO_DELAY_MS)

  // Phone number OR business-scoped user ID — Meta sends only the
  // latter for a sender who has adopted a WhatsApp username (#519).
  const identity = resolveInboundIdentity(message, contact)
  if (!hasUsableIdentity(identity)) {
    // Neither key present. Creating a row anyway would mean an
    // unreachable contact that can never be matched again, so drop the
    // delivery loudly instead of silently accumulating them.
    console.error(
      '[webhook] inbound message carries neither a phone number nor a BSUID; skipping:',
      message.id
    )
    return
  }

  // Find or create contact
  // Lead source (migration 080): a Meta ad when the message carries an
  // ad referral, otherwise WhatsApp. Kept only on a new contact; the
  // database never lets the system overwrite a first source.
  const leadSource = inboundLeadSource(message.referral)
  const contactOutcome = await findOrCreateContact(
    accountId,
    configOwnerUserId,
    identity,
    leadSource
  )
  if (!contactOutcome) return
  const contactRecord = contactOutcome.contact

  // Find or create conversation
  const convResult = await findOrCreateConversation(
    accountId,
    configOwnerUserId,
    contactRecord.id
  )
  if (!convResult) return
  const conversation = convResult.conversation

  // Leads-only mode (migration 081): 'hidden' for a chat nobody may see
  // because the person has no card and isn't a client.
  const scope = await chatScope(createSystemDataClient(), accountId, contactRecord.id)

  // Emit conversation.created as soon as the thread is opened — BEFORE
  // the reaction short-circuit below — so a conversation first opened by
  // a reaction still fires the event, and a subscriber always sees the
  // thread open before its first message.received.
  if (convResult.created) {
    await publishConversationRow(createSystemDataClient(), accountId, conversation.id, 'INSERT')
    await dispatchWebhookEvent(createSystemDataClient(), accountId, 'conversation.created', {
      conversation_id: conversation.id,
      contact_id: contactRecord.id,
    })
  }

  // Reactions short-circuit here — they aren't messages. We never insert
  // into `messages`, never bump unread_count, never update last_message_text.
  // Done before parseMessageContent so the media-URL fetch is skipped.
  if (message.type === 'reaction') {
    await handleReaction(message, accountId, conversation.id, contactRecord.id)
    return
  }

  // Parse message content based on type
  const {
    contentText,
    mediaUrl,
    mediaType,
    interactiveReplyId,
    errorCode,
    errorTitle,
    errorDetails,
  } = await parseMessageContent(
    message,
    mediaSource,
    mirrorMedia || mediaSource.alwaysMirror ? { accountId } : null
  )

  // Resolve swipe-reply context if present. A missing parent is fine —
  // we just store NULL and the UI renders the message without a quote.
  let replyToInternalId: string | null = null
  if (message.context?.id) {
    replyToInternalId = await lookupInternalIdByMetaId(
      message.context.id,
      conversation.id
    )
    if (!replyToInternalId) {
      console.warn(
        '[webhook] reply context parent not found:',
        message.context.id
      )
    }
  }

  // Insert message — field names MUST match the messages table schema
  // (see supabase/migrations/001_initial_schema.sql):
  //   conversation_id, sender_type, content_type, content_text,
  //   media_url, media_type, template_name, message_id, status,
  //   created_at

  // The messages.content_type CHECK constraint (widened in migration 010
  // to add 'interactive' for button/list taps) allows:
  //   text, image, document, audio, video, location, template, interactive
  // Map incoming WhatsApp types that aren't in that list to the closest
  // allowed value so the INSERT doesn't fail with a constraint error.
  const ALLOWED_CONTENT_TYPES = new Set([
    'text', 'image', 'document', 'audio', 'video',
    'location', 'template', 'interactive',
  ])
  const contentType = ALLOWED_CONTENT_TYPES.has(message.type)
    ? message.type
    : message.type === 'sticker'
      ? 'image'         // stickers are images
      : message.type === 'button'
        ? 'interactive' // template quick-reply tap (issue #478)
        : 'text'        // reaction, unknown → text fallback

  const receivedAt = new Date(parseInt(message.timestamp) * 1000).toISOString()


  // Idempotent insert. Meta retries webhook deliveries (a slow ack, a
  // transient 5xx), and each retry replays the exact same message.id. The
  // unique index on (conversation_id, message_id) added in migration 037
  // makes a replay conflict; `ignoreDuplicates` turns that into an ON
  // CONFLICT DO NOTHING, and the `.select()` then returns the inserted row
  // ONLY on a genuine first insert — an empty result means this delivery
  // was a replay. This is the single idempotency boundary that must sit
  // BEFORE the unread bump and all downstream fan-out below (issue #367).
  const { data: insertedRows, error: msgError } = await createSystemDataClient()
    .from('messages')
    .upsert(
      {
        conversation_id: conversation.id,
        sender_type: hints.outbound ? 'agent' : 'customer',
        content_type: contentType,
        content_text: contentText,
        media_url: mediaUrl,
        // Meta's MIME type for the attachment (migration 039). Was
        // discarded before, which forced the download path to guess an
        // extension from the fetched blob — impossible to do until the
        // bytes had already been fetched successfully.
        media_type: mediaType,
        message_id: message.id,
        status: hints.outbound ? 'sent' : 'delivered',
        created_at: receivedAt,
        // Group messages: who in the group wrote it (migration 062).
        sender_name: hints.senderName ?? null,
        reply_to_message_id: replyToInternalId,
        // Only populated for content_type='interactive'. Migration 010 added
        // the column; null for every other content_type so existing inserts
        // behave identically.
        interactive_reply_id: interactiveReplyId,
        // Non-null only for a `type: 'unsupported'` delivery, where they
        // hold Meta's reason. Inbound rows are never status='failed', so
        // the thread's delivery-failure banner (which gates on that) is
        // unaffected; these are here so the reason survives and can be
        // queried.
        error_code: errorCode,
        error_title: errorTitle,
        error_details: errorDetails,
      },
      { onConflict: 'conversation_id,message_id', ignoreDuplicates: true }
    )
    .select()

  if (msgError) {
    console.error('Error inserting message:', msgError)
    return
  }

  // Replayed delivery: the message already exists, so acknowledge it as a
  // no-op. Returning here is what keeps a retry from double-bumping unread,
  // re-advancing flows, re-firing automations, re-invoking AI handling, and
  // re-dispatching public webhooks (issue #367).
  if (!insertedRows || insertedRows.length === 0) {
    console.info(
      '[webhook] duplicate inbound message ignored (idempotent replay):',
      message.id
    )
    return
  }

  // Imported history can be thousands of rows: not worth a live event
  // each (the inbox loads it on its next fetch).
  if (!hints.historical) {
    await publishAccountEvent(accountId, 'messages', {
      eventType: 'INSERT',
      new: insertedRows[0] as Message,
      old: {},
    })
  }

  // Sent from the phone, or imported history: keep the thread's summary
  // current, but no unread bump, no re-open and no bots or webhooks.
  if (hints.outbound || hints.historical) {
    await touchConversationQuietly(conversation.id, contentText || `[${message.type}]`, receivedAt)
    if (!hints.historical) {
      await publishConversationRow(createSystemDataClient(), accountId, conversation.id)
      // The coach answered from their phone: same as answering here.
      if (!hints.group) await advanceEnquiryIfAny(accountId, contactRecord.id)
    }
    return
  }

  const isFirstInboundMessage = await claimFirstInboundMessage(
    createSystemDataClient(),
    conversation,
    receivedAt
  )

  // Update conversation. The unread bump is done DB-side (migration 037's
  // bump_conversation_on_inbound) rather than as a read-modify-write of the
  // snapshot loaded above: two inbound messages for the same conversation
  // can process concurrently, and computing `snapshot + 1` in the app let
  // both reads see the same value and write the same increment, losing one
  // (issue #369). The RPC increments in a single UPDATE and refreshes the
  // last-message summary in the same statement.
  const { error: convError } = await createSystemDataClient().rpc(
    'bump_conversation_on_inbound',
    {
      p_conversation_id: conversation.id,
      p_last_message_text: contentText || `[${message.type}]`,
    }
  )

  if (convError) {
    console.error('Error updating conversation:', convError)
  }

  // A customer writing again re-opens the thread (issue #409). Kept as a
  // separate conditional statement rather than a `status` field on the
  // update above so the write can be gated on the row's CURRENT status in
  // SQL — see the helper for why that matters.
  await reopenClosedConversation(createSystemDataClient(), conversation)
  // Kept, and nothing else: no owner, alert, card, flow, automation, AI
  // answer or webhook for a chat the team can't see.
  if (scope === 'hidden') return
  // Nobody owns this chat yet: route it per the account's auto-assign
  // rules (Settings > Inbox), skipping members who are out of office.
  // Before the publish below, so the assignee gets the live update.
  await autoAssignConversation(
    createSystemDataClient(),
    accountId,
    conversation,
    hints.group ? null : contactRecord.phone
  )
  await publishConversationRow(createSystemDataClient(), accountId, conversation.id)

  // Tell the team right away, before flows, automations or the AI run
  // (those can take seconds). An automation that assigns the chat below
  // notifies the new assignee on its own (assignment trigger).
  await notifyInboundMessage(createSystemDataClient(), {
    accountId,
    conversationId: conversation.id,
    contactId: contactRecord.id,
    contactName: pickContactDisplayName(contactRecord),
    message: insertedRows[0] as Message,
    isNewConversation: isFirstInboundMessage,
  })
  await flushNotifications(createSystemDataClient(), accountId)

  // Chat started from an ad: remember which one and tag the contact
  // BEFORE automations run, so a "has tag" condition can route ad
  // leads (e.g. to the sales agents).
  if (message.referral) {
    await recordAdReferral({
      accountId,
      configOwnerUserId,
      contactId: contactRecord.id,
      conversationId: conversation.id,
      messageId: message.id,
      referral: message.referral,
    })
  }

  // Groups show in the inbox (unread, re-open) but are never answered by
  // flows, automations or the AI: a bot replying to a whole group is
  // never what the business wants.
  if (hints.group) return

  // Anyone who isn't a coaching client and has no open enquiry gets a
  // card in New on the Enquiries board: someone new, or someone coming
  // back. The database skips anyone closed (Won or Lost) in the last 7
  // days, so a goodbye after being marked Lost doesn't reopen them.
  // Not in leads-only mode: there a card is what makes a chat visible,
  // so writing to the number must not make one.
  if (scope === 'open') {
    await openEnquiryIfAny(accountId, contactRecord.id, conversation.id, leadSource)
  }

  // Coaching: a client's photo goes to their food diary or progress
  // photos. Anyone else's falls back to the Coach OS tag rules, which
  // file a progress photo on that day's check-in.
  const filed = await fileClientPhotoIfAny({
    accountId,
    contactId: contactRecord.id,
    conversationId: conversation.id,
    messageId: insertedRows[0].id,
    messageType: message.type,
    mediaUrl,
    mimeType: mediaType,
    caption: contentText,
    receivedAt: new Date(receivedAt),
  })
  if (!filed) {
    await captureProgressPhotoIfAny({
      accountId,
      contactId: contactRecord.id,
      messageId: insertedRows[0].id,
      messageType: message.type,
      mediaUrl,
      mimeType: mediaType,
      caption: contentText,
      receivedAt: new Date(receivedAt),
    })
  }

  // If this contact was a recent broadcast recipient, flag the reply
  // so the broadcast's `replied_count` advances (via the aggregate
  // trigger installed in migration 003).
  await flagBroadcastReplyIfAny(accountId, contactRecord.id)

  // ============================================================
  // Flow runner dispatch.
  //
  // If the runner consumes the message (it either advanced an active
  // run or started a new one), we suppress the `new_message_received`
  // + `keyword_match` automation triggers for this inbound. Customer
  // is navigating the bot menu, not sending a fresh trigger word
  // that should fork into automations.
  //
  // The relationship-level triggers (`new_contact_created`,
  // `first_inbound_message`) still fire even when consumed — those
  // are about WHO is messaging, not what they said.
  //
  // Awaited (not fire-and-forget) because we need the `consumed`
  // result before deciding whether to dispatch automations. The
  // runner has its own try/catch and never throws. Accounts with
  // no active flows take the runner's early-exit "no_match" path
  // basically for free (one indexed SELECT for the active run).
  // ============================================================
  const flowResult = await dispatchInboundToFlows({
    accountId,
    userId: configOwnerUserId,
    contactId: contactRecord.id,
    conversationId: conversation.id,
    message:
      interactiveReplyId
        ? {
            kind: 'interactive_reply',
            reply_id: interactiveReplyId,
            reply_title: contentText ?? '',
            meta_message_id: message.id,
          }
        : {
            kind: 'text',
            text: contentText ?? message.text?.body ?? '',
            meta_message_id: message.id,
          },
    isFirstInboundMessage,
  })
  const flowConsumed = flowResult.consumed

  // Fire any automations that react to this webhook event. All dispatches
  // run here (not earlier) so the contact, conversation, and inbound
  // message all exist before any step — including send_message — runs.
  // Fire-and-forget: a slow or failing automation must not block the
  // webhook's 200 OK response to Meta.
  const inboundText = contentText ?? message.text?.body ?? ''

  // An automation parked at a "wait for reply" Send Buttons / Send List
  // step takes this message as its reply — a tap or typed text — and
  // continues from the step after the send. Like a Flow consuming the
  // message, that suppresses the content-level triggers and AI reply
  // below so the customer doesn't get a second bot answering. Runs
  // BEFORE the trigger dispatch so the message that parks a run can
  // never also resume it. Flows still win: only checked if no flow
  // consumed the message. Never throws.
  const automationConsumed = flowConsumed
    ? false
    : await resumeAwaitingReply({
        accountId,
        contactId: contactRecord.id,
        context: {
          message_text: inboundText,
          conversation_id: conversation.id,
          interactive_reply_id: interactiveReplyId ?? undefined,
        },
      })
  const contentConsumed = flowConsumed || automationConsumed

  const automationTriggers: (
    | 'new_contact_created'
    | 'first_inbound_message'
    | 'new_message_received'
    | 'keyword_match'
    | 'interactive_reply'
  )[] = []
  // Content-level triggers are suppressed when a flow or a waiting
  // automation consumed the message — see the comment blocks above.
  if (!contentConsumed) {
    automationTriggers.push('new_message_received', 'keyword_match')
    // Interactive tap → fire the interactive_reply trigger too (only
    // meaningful when a button/list reply actually arrived). Enables
    // automation-only chained menus; when a Flow owns the menu it will
    // have consumed the reply and this is skipped.
    if (interactiveReplyId) {
      automationTriggers.push('interactive_reply')
    }
  }
  // new_contact_created fires only when the webhook just auto-created the
  // contact row. first_inbound_message fires whenever this is the contact's
  // first-ever customer-sent message — a superset that also catches
  // manually-imported contacts sending for the first time. We dispatch both
  // so users can pick whichever semantic they want; an automation that
  // listens to only one trigger runs only when that trigger matches.
  if (contactOutcome.wasCreated) automationTriggers.unshift('new_contact_created')
  if (isFirstInboundMessage) automationTriggers.unshift('first_inbound_message')
  // Awaited — not fire-and-forget. We're inside the route's `after()`
  // block, which only keeps the function alive for promises it can see, so
  // a detached dispatch can be frozen part-way through: the log row is
  // inserted, then the steps never run. That is issue #301's failure mode
  // recurring one level down, and it's what issue #409 reported as runs
  // logging zero steps. `runAutomationsForTrigger` owns its own try/catch
  // and never throws; the `.catch` is belt-and-braces so one trigger
  // type's failure can't skip the rest of the loop.
  for (const triggerType of automationTriggers) {
    await runAutomationsForTrigger({
      accountId,
      triggerType,
      contactId: contactRecord.id,
      context: {
        message_text: inboundText,
        conversation_id: conversation.id,
        // Only set on interactive taps; drives the interactive_reply
        // trigger's exact-id match.
        interactive_reply_id: interactiveReplyId ?? undefined,
      },
    }).catch((err) => console.error('[automations] dispatch failed:', err))
  }

  // AI auto-reply. Runs only for plain-text inbound the deterministic
  // flow runner did NOT consume (flows win over the LLM), and only when
  // the account has enabled it. Awaited inside `after()` (same reason as
  // the webhook dispatch below); `dispatchInboundToAiReply` owns its
  // eligibility gates + try/catch and never throws.
  if (!contentConsumed && !interactiveReplyId && inboundText.trim()) {
    await dispatchInboundToAiReply({
      accountId,
      conversationId: conversation.id,
      contactId: contactRecord.id,
      configOwnerUserId,
      // Lets the bot show "typing…" (and mark the message read) while
      // the reply is generated.
      inboundMessageId: message.id,
    })
  }

  // A flow or the AI hand-off above may have assigned the chat: send
  // those notifications now rather than at the next cron.
  await flushNotifications(createSystemDataClient(), accountId)

  // message.received webhook (public API). Awaited — not fire-and-forget
  // — because we're inside the route's `after()` block, which only keeps
  // the function alive for promises it can see; a detached promise could
  // be frozen before it delivers. `dispatchWebhookEvent` early-exits
  // when the account has no matching endpoint and never throws.
  // (conversation.created is emitted earlier, right after the thread is
  // opened.)
  await dispatchWebhookEvent(createSystemDataClient(), accountId, 'message.received', {
    conversation_id: conversation.id,
    contact_id: contactRecord.id,
    whatsapp_message_id: message.id,
    content_type: contentType,
    text: contentText,
  })
}

/** Tag put on every contact who starts a chat from an ad. */
export const AD_LEAD_TAG = 'Meta ad'
const AD_LEAD_TAG_COLOR = '#1877F2'

async function recordAdReferral(args: {
  accountId: string
  configOwnerUserId: string
  contactId: string
  conversationId: string
  messageId: string
  referral: AdReferral
}): Promise<void> {
  const db = createSystemDataClient()
  const r = args.referral
  const { error } = await db.from('ad_referrals').upsert(
    {
      account_id: args.accountId,
      contact_id: args.contactId,
      conversation_id: args.conversationId,
      message_id: args.messageId,
      source_type: r.source_type ?? null,
      source_id: r.source_id ?? null,
      source_url: r.source_url ?? null,
      headline: r.headline ?? null,
      body: r.body ?? null,
      media_type: r.media_type ?? null,
      media_url: r.image_url ?? r.video_url ?? r.thumbnail_url ?? null,
      ctwa_clid: r.ctwa_clid ?? null,
    },
    { onConflict: 'account_id,message_id', ignoreDuplicates: true }
  )
  if (error) {
    console.error('[webhook] could not record ad referral:', error)
    return
  }

  // Find or create the account's ad-lead tag, then attach it.
  let { data: tag } = await db
    .from('tags')
    .select('id')
    .eq('account_id', args.accountId)
    .ilike('name', AD_LEAD_TAG)
    .limit(1)
    .maybeSingle()
  if (!tag) {
    const created = await db
      .from('tags')
      .insert({
        account_id: args.accountId,
        user_id: args.configOwnerUserId,
        name: AD_LEAD_TAG,
        color: AD_LEAD_TAG_COLOR,
      })
      .select('id')
      .single()
    if (created.error) {
      console.error('[webhook] could not create ad-lead tag:', created.error)
      return
    }
    tag = created.data
  }
  const { error: tagErr } = await db
    .from('contact_tags')
    .upsert(
      { contact_id: args.contactId, tag_id: tag!.id },
      { onConflict: 'contact_id,tag_id', ignoreDuplicates: true }
    )
  if (tagErr) console.error('[webhook] could not tag ad lead:', tagErr)
}

const OUTBOUND_ECHO_DELAY_MS = 4000

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Update a conversation's last-message summary without touching unread
 * or status. Only moves forward in time, so importing old history can't
 * replace a newer last message.
 */
async function touchConversationQuietly(
  conversationId: string,
  lastMessageText: string,
  at: string
): Promise<void> {
  const { error } = await createSystemDataClient()
    .from('conversations')
    .update({ last_message_text: lastMessageText, last_message_at: at, updated_at: new Date().toISOString() })
    .eq('id', conversationId)
    .or(`last_message_at.is.null,last_message_at.lte.${at}`)
  if (error) console.error('[webhook] could not update conversation summary:', error)
}

async function parseMessageContent(
  message: WhatsAppMessage,
  mediaSource: InboundMediaSource,
  // Tenancy + opt-out for the media mirror. Null disables mirroring
  // entirely, which is what the account-level toggle does.
  mirror: { accountId: string } | null
): Promise<{
  contentText: string | null
  mediaUrl: string | null
  mediaType: string | null
  /**
   * For interactive button / list replies: the stable id of the tapped
   * option (whatever we put on the button when sending). Used by the
   * Flows engine to advance the per-contact run; persisted to
   * `messages.interactive_reply_id` so the inbox bubble can render the
   * tap with the right affordance. Null for everything else.
   */
  interactiveReplyId: string | null
  /**
   * Meta's account of a message it could not hand over, from the
   * `errors[0]` on a `type: 'unsupported'` delivery. All three are null
   * for every type we understand. Persisted to `messages.error_code` /
   * `error_title` / `error_details` — the columns migration 042 added for
   * failed outbound statuses, which hold the same shape of data.
   */
  errorCode: number | null
  errorTitle: string | null
  errorDetails: string | null
}> {
  // getMediaUrl signature is (mediaId, accessToken) — earlier code had
  // the args swapped, so every verification hit an invalid Meta URL and
  // fell through to the catch block, leaving mediaUrl as null. That's
  // why images showed up as empty bubbles in the inbox.
  //
  // Beyond verifying, this is where inbound media gets COPIED into the
  // account's object storage (issue #466). Meta deletes media ~30 days after
  // receipt, so the `/api/whatsapp/media/<id>` proxy URL we used to
  // store is a pointer with an expiry date on it — every inbound
  // attachment silently became "Photo unavailable" a month later.
  // Mirroring stores a durable app storage URL instead.
  //
  // The mirror is strictly best-effort. `mirrorInboundMedia` swallows
  // its own failures and returns null, and we fall back to the proxy
  // URL — a webhook that throws would have Meta retry the delivery and
  // re-run everything downstream, which is a far worse outcome than an
  // attachment that expires.
  const verifyAndBuildUrl = async (
    media: { id: string; url?: string; mime_type?: string },
    fileName?: string | null
  ): Promise<string | null> => {
    const mediaId = media.id
    try {
      const info = await mediaSource.resolve(media)

      if (mirror) {
        const mirrored = await mirrorInboundMedia({
          accountId: mirror.accountId,
          mediaId,
          downloadUrl: info.url,
          accessToken: mediaSource.credential,
          download: mediaSource.download,
          mimeType: info.mimeType,
          fileSize: info.fileSize,
          fileName,
          messageTimestamp: message.timestamp,
        })
        if (mirrored) return mirrored
      }

      return mediaSource.fallbackUrl(mediaId)
    } catch (error) {
      console.error(
        `Failed to verify media ${mediaId} with ${mediaSource.label}:`,
        error instanceof Error ? error.message : error
      )
      return null
    }
  }

  // Default shape — each case overrides only the fields it cares about.
  // Keeps the new `interactiveReplyId` field DRY across every return site.
  const empty: {
    contentText: string | null
    mediaUrl: string | null
    mediaType: string | null
    interactiveReplyId: string | null
    errorCode: number | null
    errorTitle: string | null
    errorDetails: string | null
  } = {
    contentText: null,
    mediaUrl: null,
    mediaType: null,
    interactiveReplyId: null,
    // Only the `unsupported` fallback below fills these in; every other
    // type leaves them null, exactly as before.
    errorCode: null,
    errorTitle: null,
    errorDetails: null,
  }

  switch (message.type) {
    case 'text':
      return { ...empty, contentText: message.text?.body || null }

    case 'image':
      if (message.image?.id) {
        return {
          ...empty,
          contentText: message.image.caption || null,
          mediaUrl: await verifyAndBuildUrl(message.image),
          mediaType: message.image.mime_type,
        }
      }
      return empty

    case 'video':
      if (message.video?.id) {
        return {
          ...empty,
          contentText: message.video.caption || null,
          mediaUrl: await verifyAndBuildUrl(message.video),
          mediaType: message.video.mime_type,
        }
      }
      return empty

    case 'document':
      if (message.document?.id) {
        return {
          ...empty,
          contentText:
            message.document.caption || message.document.filename || null,
          // The sender's own filename becomes the mirrored object's
          // name, so saving the attachment yields `invoice.pdf` even
          // when a caption displaced the filename in content_text.
          mediaUrl: await verifyAndBuildUrl(
            message.document,
            message.document.filename
          ),
          mediaType: message.document.mime_type,
        }
      }
      return empty

    case 'audio':
      if (message.audio?.id) {
        return {
          ...empty,
          mediaUrl: await verifyAndBuildUrl(message.audio),
          mediaType: message.audio.mime_type,
        }
      }
      return empty

    case 'sticker':
      // Stickers are images under the hood. Treat them as such so the
      // MessageBubble renders the <img>. The caller maps the DB
      // content_type to 'image' for the CHECK constraint.
      if (message.sticker?.id) {
        return {
          ...empty,
          mediaUrl: await verifyAndBuildUrl(message.sticker),
          mediaType: message.sticker.mime_type,
        }
      }
      return empty

    case 'location':
      if (message.location) {
        const loc = message.location
        const locationText = [loc.name, loc.address, `${loc.latitude},${loc.longitude}`]
          .filter(Boolean)
          .join(' - ')
        return { ...empty, contentText: locationText }
      }
      return empty

    case 'reaction':
      return { ...empty, contentText: message.reaction?.emoji || null }

    case 'interactive': {
      // The customer tapped a reply button or a list row on a message
      // we previously sent. Meta delivers `interactive.button_reply` for
      // 3-button messages and `interactive.list_reply` for list messages.
      // Use the human-readable title as contentText so the inbox bubble
      // renders the tap legibly ("Existing customer"), and stash the
      // stable id separately so the Flows engine can route on it.
      const reply =
        message.interactive?.button_reply ?? message.interactive?.list_reply
      if (reply?.id) {
        return {
          ...empty,
          contentText: reply.title || reply.id,
          interactiveReplyId: reply.id,
        }
      }
      return { ...empty, contentText: '[Interactive reply]' }
    }

    case 'button': {
      // Quick-reply tap on a TEMPLATE message. Meta delivers these under
      // their own `button` envelope rather than `interactive` above, so
      // without this case they fell through to `default` and landed in
      // the inbox as "[Unsupported message type: button]" with a null
      // interactiveReplyId — which also meant the Flows engine and the
      // `interactive_reply` automation trigger never saw the tap, so
      // nothing chained off a broadcast reply (issue #478).
      //
      // `payload` is the stable value (the analogue of
      // `button_reply.id`); `text` is the visible label. Prefer the
      // payload for routing and the label for display, each falling
      // back to the other since a template may carry only one.
      const payload = message.button?.payload || null
      const label = message.button?.text || null
      return {
        ...empty,
        contentText: label || payload,
        interactiveReplyId: payload || label,
      }
    }

    default: {
      // Meta hands over `type: 'unsupported'` when WhatsApp itself cannot
      // represent what the customer sent — a view-once photo, a poll, a
      // disappearing message, or anything from an old or unofficial build.
      // No content comes with it and there is no endpoint to fetch it
      // later, so `errors[0]` is the only account of what happened. It was
      // dropped here, leaving agents with a bare "[Unsupported message
      // type: unsupported]" and nothing to act on. Keep the reason both in
      // the visible text and in the same three columns a failed outbound
      // status uses, so it is readable and queryable (issue #535 added
      // them for exactly this kind of loss).
      const reason = message.errors?.[0]
      const detail =
        reason?.error_data?.details || reason?.message || reason?.title
      return {
        ...empty,
        contentText: detail
          ? `[Unsupported message type: ${message.type} — ${detail}]`
          : `[Unsupported message type: ${message.type}]`,
        errorCode: reason?.code ?? null,
        errorTitle: reason?.title ?? null,
        errorDetails: reason?.error_data?.details ?? reason?.message ?? null,
      }
    }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ContactRow = any

interface ContactOutcome {
  contact: ContactRow
  /** True when this call created the row; drives new_contact_created
   *  automation dispatch in processMessage. */
  wasCreated: boolean
}

/**
 * Look a contact up by BSUID. Exact match on the column backing
 * migration 040's unique index — no fuzzy matching, because a BSUID is
 * an opaque identifier with exactly one correct spelling.
 */
async function findContactByWaUserId(
  accountId: string,
  waUserId: string
): Promise<ContactRow | null> {
  const { data, error } = await createSystemDataClient()
    .from('contacts')
    .select('*')
    .eq('account_id', accountId)
    .eq('wa_user_id', waUserId)
    .maybeSingle()

  if (error) {
    console.error('[webhook] BSUID contact lookup failed:', error.message)
    return null
  }
  return data ?? null
}

/**
 * Fields worth writing back onto a contact we just matched, given what
 * this delivery told us. Returns null when nothing changed, so the
 * common case costs no UPDATE.
 *
 * The BSUID backfill is the important one: it stamps the id onto a
 * contact we have only ever known by phone, so the NEXT message from
 * that person — which may well arrive with no phone number at all —
 * still resolves to this same row instead of forking a new one.
 * Likewise a phone backfill upgrades a BSUID-only contact the moment
 * Meta discloses the number, making them reachable by every existing
 * phone-based code path.
 */
function contactIdentityPatch(
  existing: ContactRow,
  identity: WaIdentity
): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {}

  // Only ever from a label Meta actually supplied. `identityDisplayName`
  // falls back to the phone number / BSUID, which is the right choice
  // for a brand-new row but would clobber an agent's hand-edited name
  // on every inbound message from a contact with no WhatsApp profile
  // name.
  const name = identity.name || identity.waUsername
  if (name && name !== existing.name) patch.name = name

  if (identity.waUserId && identity.waUserId !== existing.wa_user_id) {
    patch.wa_user_id = identity.waUserId
  }
  if (
    identity.waParentUserId &&
    identity.waParentUserId !== existing.wa_parent_user_id
  ) {
    patch.wa_parent_user_id = identity.waParentUserId
  }
  if (identity.waUsername && identity.waUsername !== existing.wa_username) {
    patch.wa_username = identity.waUsername
  }
  // Only ever fills a blank. An existing number is left alone — the
  // send path's variant retry already owns correcting it, and Meta's
  // formatting differences are not a reason to rewrite it.
  if (identity.phone && !normalizePhone(existing.phone ?? '')) {
    patch.phone = identity.phone
  }

  return Object.keys(patch).length > 0 ? patch : null
}

async function findOrCreateContact(
  accountId: string,
  configOwnerUserId: string,
  identity: WaIdentity,
  leadSource: { source: LeadSource; detail: LeadSourceDetail }
): Promise<ContactOutcome | null> {
  // BSUID first when we have one. It's stable per (user, business
  // portfolio) and, unlike the phone number, Meta will keep sending it
  // — so it's the key that survives a customer adopting a username.
  let existingContact: ContactRow | null = identity.waUserId
    ? await findContactByWaUserId(accountId, identity.waUserId)
    : null

  // Fall back to the phone. The same helper backs the manual contact form
  // and CSV import, so all three paths agree on what "same number"
  // means (issue #212).
  if (!existingContact && identity.phone) {
    existingContact = await findExistingContact(
      createSystemDataClient(),
      accountId,
      identity.phone,
    )
  }

  if (existingContact) {
    const patch = contactIdentityPatch(existingContact, identity)
    if (patch) {
      const { data: updated, error: updateError } = await createSystemDataClient()
        .from('contacts')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', existingContact.id)
        .select()
        .maybeSingle()

      if (updateError) {
        // A BSUID backfill can lose a race with a concurrent delivery
        // that already claimed it for another row. Not fatal — the
        // message still belongs to the contact we matched.
        console.error(
          '[webhook] contact identity backfill failed:',
          updateError.message
        )
      } else if (updated) {
        existingContact = updated
      }
    }
    return { contact: existingContact, wasCreated: false }
  }

  // Create new contact. account_id is the tenancy column;
  // user_id is the NOT NULL FK audit column (no inbound message
  // has a single "user who created" it — we attribute to the
  // WhatsApp config owner as a stable default).
  //
  // `phone` stays NOT NULL in the schema, so a BSUID-only sender is
  // stored with '' — which migration 022's partial unique index
  // tolerates, and migration 040's BSUID index is what keeps them
  // unique instead.
  //
  // The lead source columns come with migration 080; if the app is live
  // a moment before it, the insert retries without them rather than
  // losing the message (writeWithLeadSource; the back-fill fills it).
  const { data: newContact, error: createError } = await writeWithLeadSource(
    {
      account_id: accountId,
      user_id: configOwnerUserId,
      phone: identity.phone,
      name: identityDisplayName(identity),
      wa_user_id: identity.waUserId,
      wa_parent_user_id: identity.waParentUserId,
      wa_username: identity.waUsername,
      lead_source: leadSource.source,
      lead_source_detail: leadSource.detail,
    },
    (row) => createSystemDataClient().from('contacts').insert(row).select().single()
  )

  if (createError) {
    // Lost a race: a concurrent inbound delivery (or another path)
    // created this contact between our lookup and insert, and a unique
    // index (022's phone, or 040's BSUID) rejected the duplicate.
    // Re-resolve the existing row instead of dropping the message.
    if (isUniqueViolation(createError)) {
      const raced = identity.waUserId
        ? await findContactByWaUserId(accountId, identity.waUserId)
        : null
      if (raced) return { contact: raced, wasCreated: false }
      if (identity.phone) {
        const racedByPhone = await findExistingContact(
          createSystemDataClient(),
          accountId,
          identity.phone
        )
        if (racedByPhone) return { contact: racedByPhone, wasCreated: false }
      }
    }
    console.error('Error creating contact:', createError)
    return null
  }

  return { contact: newContact, wasCreated: true }
}

async function findOrCreateConversation(
  accountId: string,
  configOwnerUserId: string,
  contactId: string,
) {
  // Look for an existing conversation in this account, oldest-first.
  //
  // We deliberately do NOT use `.single()` here. `.single()` errors on
  // *both* 0 rows and ≥2 rows, and the old code treated any error as
  // "none found" and inserted a new row. So once two conversations
  // existed for a contact (from a race — Meta retries a delivery, or a
  // batch fans out to concurrent runs), every subsequent inbound
  // message errored on the lookup and created yet another conversation,
  // snowballing into a wall of duplicate chats (issue #363).
  //
  // Ordering oldest-first and taking one row makes the lookup resolve to
  // the same canonical survivor the dedup migration (036) keeps, so any
  // pre-existing duplicates converge instead of compounding.
  const { data: existingRows, error: findError } = await createSystemDataClient()
    .from('conversations')
    .select('*')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('created_at', { ascending: true })
    .limit(1)

  if (findError) {
    console.error('Error finding conversation:', findError)
    return null
  }

  if (existingRows && existingRows.length > 0) {
    return { conversation: existingRows[0], created: false }
  }

  // Create new conversation. Same tenancy + audit split as
  // findOrCreateContact above.
  const { data: newConv, error: createError } = await createSystemDataClient()
    .from('conversations')
    .insert({
      account_id: accountId,
      user_id: configOwnerUserId,
      contact_id: contactId,
    })
    .select()
    .single()

  if (createError) {
    // Lost a race: a concurrent inbound delivery created the
    // conversation between our lookup and insert, and the unique index
    // (migration 036) rejected the duplicate. Re-resolve the winning
    // row instead of dropping the message — mirrors findOrCreateContact.
    if (isUniqueViolation(createError)) {
      const { data: raced } = await createSystemDataClient()
        .from('conversations')
        .select('*')
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .order('created_at', { ascending: true })
        .limit(1)
      if (raced && raced.length > 0) {
        return { conversation: raced[0], created: false }
      }
    }
    console.error('Error creating conversation:', createError)
    return null
  }

  return { conversation: newConv, created: true }
}
