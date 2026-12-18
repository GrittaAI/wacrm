# Live updates

The browser learns about new messages, conversation changes, reactions,
notifications and presence through **server-published events** on AWS
AppSync Events. This replaces Supabase Realtime's `postgres_changes`,
which streamed table changes straight from the database.

```
write site (route / webhook)            browser tab
  │  publishAccountEvent(accountId, …)     ▲  useRealtimeTopic('messages', …)
  ▼                                        │
src/lib/realtime/server.ts               src/lib/realtime/use-realtime-topic.ts
  │                                        │
src/server/platform/realtime             src/lib/realtime/appsync-client.ts
  │  SigV4 POST /event (IAM)               │  WebSocket, Cognito ID token
  ▼                                        │
AppSync Events, namespace `user` ──────────┘  /user/<sub>/<topic>
```

## Channels

Every channel belongs to one user: `/user/<cognito sub>/<topic>`. The
namespace's `onSubscribe` handler (infra `USER_CHANNEL_HANDLERS`) rejects
a subscription whose second segment is not the subscriber's own `sub`,
so a browser can never listen to another user. Publishing is IAM only
(the server's compute role has `appsync:EventPublish`).

Because channels are per user, the server addresses users, not
accounts: `publishToAccount(accountId, …)` looks up the account's
members (`profiles.user_id` where `profiles.account_id = …`, cached for
30 s) and publishes the event to each member's channel.

## Topics

Defined once in `src/lib/realtime/events.ts` and shared by both sides.
Payloads keep the `postgres_changes` shape (`eventType` / `new` / `old`)
so the hooks' merge logic did not change.

| Topic           | Audience             | Payload                                                          |
| --------------- | -------------------- | ---------------------------------------------------------------- |
| `messages`      | every account member | `RowChange<Message>`; status UPDATEs carry only changed columns  |
| `conversations` | every account member | `RowChange<Conversation>`, whole row (no joins)                  |
| `reactions`     | every account member | `ReactionsSnapshot` (all reactions of one message) or row change |
| `notifications` | the recipient only   | `RowChange<Notification>`                                        |
| `presence`      | every account member | `RowChange<PresenceChangeRow>`                                   |

Events are hints, not a log: AppSync does not replay what a
disconnected browser missed. Hooks refetch when their status goes back
to `subscribed` (the inbox does this through `isConnected`).

## Server API

`@/server/platform/realtime` (vendor code, server only):

- `publish([{ sub, topic, payload }])`: batches 5 events per request per
  channel, requests in parallel, throws `AggregateError` if any fails.
- `publishToUser(sub, topic, payloads)`, `publishToAccount(accountId, topic, payloads)`.
- `isRealtimeConfigured()`, `forgetAccountMembers(accountId?)`.

`@/lib/realtime/server` (typed, best-effort helpers for feature code;
errors are logged, never thrown, so a publish can't fail the write):

- `publishAccountEvent(accountId, topic, ...events)`
- `publishNotificationEvent(userId, ...events)`
- `publishConversationRow(db, accountId, conversationId, eventType?)`:
  re-reads the row so subscribers get it whole.
- `publishReactionsSnapshot(db, accountId, messageId, conversationId)`

Everything is a no-op while `EVENTS_HTTP_DOMAIN` is unset, including the
extra reads done only to build a payload.

## Browser API

- `useRealtimeTopic(topic, onEvent, { enabled })` → `{ status, isConnected }`.
  The callback is held in a ref; listeners of the same topic share one
  subscription.
- `getRealtimeTransport()`: AppSync when `NEXT_PUBLIC_EVENTS_REALTIME_DOMAIN`
  is set, otherwise an offline transport (no events; pages still load
  fresh data). The Supabase Realtime fallback is gone.
- `AppSyncEventsClient`: one socket per tab; `connection_init` / `ack`,
  keep-alive watchdog, subscribe per topic, reconnect with exponential
  backoff and jitter (1 s doubling to 30 s), resubscribe everything,
  fresh identity on every connect.

### Auth seam

Realtime needs two things from the session: the user's `sub` and a
current Cognito ID token. The auth layer provides them through
`src/lib/realtime/identity.ts` and realtime never imports auth code:

```ts
import {
  identityFromIdToken,
  setRealtimeIdentityProvider,
} from '@/lib/realtime/identity';

// After sign-in (and whenever the user changes):
setRealtimeIdentityProvider(async () => {
  const idToken = await getFreshIdToken(); // refreshed if near expiry
  return idToken ? identityFromIdToken(idToken) : null; // or { sub, idToken }
});

// On sign-out:
setRealtimeIdentityProvider(null);
```

Changing the provider restarts the socket at once with the new identity.
Until a provider is registered the client retries with backoff.

## Configuration

See the env table in [`aws.md`](aws.md). Set `EVENTS_HTTP_DOMAIN` (server)
and `NEXT_PUBLIC_EVENTS_REALTIME_DOMAIN` (browser) together, once Cognito
sign-in registers the identity provider and the data lives in Aurora.

## Migration status (phase 5b)

### Subscribers: all migrated

| Before (Supabase `postgres_changes`)                               | Now (topic)                       |
| ------------------------------------------------------------------ | --------------------------------- |
| `use-realtime.ts`: `messages` + `conversations` (inbox, dashboard) | `messages`, `conversations`       |
| `use-total-unread.ts`: `conversations` (sidebar dot)               | `conversations`                   |
| `use-unread-notifications.ts`: `notifications` (sidebar badge)     | `notifications`                   |
| `notifications/page.tsx`: `notifications`                          | `notifications`                   |
| `use-browser-notifications.ts`: `messages` INSERT                  | `messages` (INSERT only)          |
| `use-presence.ts`: `member_presence` (members tab, thread)         | `presence`                        |
| `message-thread.tsx`: `message_reactions` per conversation         | `reactions`, filtered client-side |

### Publishers wired

| Write                                          | Events                                                                 |
| ---------------------------------------------- | ---------------------------------------------------------------------- |
| `lib/whatsapp/send-message.ts` (inbox, API v1) | `messages` INSERT, `conversations` UPDATE                              |
| `lib/whatsapp/inbound/process-webhook.ts`      | `conversations` INSERT/UPDATE, `messages` INSERT, `reactions` snapshot |
| `lib/whatsapp/message-status-sync.ts`          | `messages` UPDATE (status, error columns)                              |
| `app/api/whatsapp/react/route.ts`              | `reactions` snapshot                                                   |

### Left for phase 4 (writes that don't publish yet)

- Browser-side writes through the data client (`POST /api/data`, see
  [data.md](data.md)) don't publish; move them to route handlers that
  publish, or publish from the data route per table: `message-thread.tsx` (unread reset, status,
  assignment), `notifications/page.tsx` (mark read / all read),
  `presence-heartbeat.tsx` (`touch_presence` RPC → `presence`).
- Notifications are created by a database trigger on assignment
  (migration 027): publish from the assignment route instead.
- Bot and system senders: `lib/flows/meta-send.ts`, `lib/flows/engine.ts`,
  `lib/automations/meta-send.ts`, `lib/automations/engine.ts`,
  `lib/ai/auto-reply.ts`, `app/api/ai/autoreply/[conversationId]`.
- Conversation writes: `lib/whatsapp/resolve-conversation.ts`,
  `lib/conversations/reopen.ts` / `first-inbound.ts` (the webhook already
  republishes after them), `app/api/whatsapp/send/route.ts`,
  `lib/inbox/business-reaction.ts` callers other than the react route.
- WAHA history import publishes nothing per message; send one refresh
  hint at the end of an import.
- Membership changes (`remove_account_member`, invitations) should call
  `forgetAccountMembers(accountId)` so fan-out drops a removed member at
  once instead of within 30 s.
- At cutover: drop the `supabase_realtime` publication entries
  (`supabase-transport.ts` is already gone).
