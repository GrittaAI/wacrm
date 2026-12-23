# Decisions

A running log of product decisions for Pushup CRM: what was decided, why,
and how to undo it. Newest first. Add an entry whenever a choice would
puzzle someone reading the code later ("why is there no picker here?").
Keep earlier entries as they were; when a decision is reversed, add a new
entry and mark the old one **Replaced by** with its date.

Each entry: date (YYYY-MM-DD), who decided, the decision, why, where it
lives in the code, and how to switch it back.

---

## 2026-12-23 · The chat site offers one option, "Connect your WhatsApp"

**Decided by:** Monirul (founder).

**Decision.** On chat.grittaai.com (the client site, built with
`NEXT_PUBLIC_WAHA_ENABLED=true`), Settings → WhatsApp shows a single option,
"Connect your WhatsApp", which links the phone by QR code. The official
WhatsApp Cloud API option is hidden. Nothing a client or admin can see names
the service behind the QR link (WAHA), calls it self-hosted or unofficial,
or carries a notice about it. No role, owner and admins included, can switch
providers in the app; the switch is in code only.

**Why.** A choice between two providers would confuse clients, and naming a
self-hosted connector raises trust questions. The Cloud API is not
approved for us yet, so the QR link is the only working option today. Once
the official WhatsApp Cloud API is approved we will move to it.

**Where it lives.**
- `src/lib/whatsapp/site-provider.ts`: the switch,
  `OFFER_CLOUD_API_ON_QR_SITES = false`, and `cloudApiOffered()`.
- `src/components/settings/whatsapp-settings.tsx`: shows only the QR link
  form, with no picker, while the switch is off.
- `src/app/api/whatsapp/config/route.ts`: POST refuses Cloud API settings
  (403) for every role while the switch is off, so the browser can't get
  round the hidden option.
- `src/lib/whatsapp/connector-wording.ts`: `connectorNeutral()` takes the
  connector's name, plan names, setting names and its host name out of any
  error text that can reach the browser. `WahaApiError` keeps the raw text
  in `upstream`, and the server logs that.
- Settings → Templates (and its Overview tile and the dashboard checklist
  step for templates) are hidden, since templates need the Cloud API:
  `src/app/(dashboard)/settings/page.tsx`, `settings-overview.tsx`,
  `src/components/dashboard/setup-checklist.tsx`.
- An account that was already on the Cloud API before this switch keeps
  that link: the screen says it is connected and shows no link button that
  would replace it.
- Wording: `Settings.waha` in `messages/*.json` (`connectTitle`,
  `connectDesc` and the status and error strings), the refusal messages in
  `src/lib/whatsapp/provider.ts`, `waha-api.ts`, `waha-saved-server.ts`,
  `channel.ts`, `send-message.ts` and `inbound/waha-translate.ts`.
- Tests: `src/lib/whatsapp/site-provider.test.ts`,
  `src/lib/whatsapp/connector-wording.test.ts`, the chat-site case in
  `src/app/api/whatsapp/config/route.test.ts`, and the "Connect your
  WhatsApp" part of `e2e/browser/waha-saved-server.browser.test.ts`
  (CI job "WhatsApp link from the saved server (chat site)").

**Not changed.** crm.grittaai.com (built without `NEXT_PUBLIC_WAHA_ENABLED`)
keeps the Cloud API form. The privacy policy (`src/app/(legal)/privacy`)
still describes the WhatsApp Web connection on the chat site; legal wording
is changed only on the founder's say-so.

**How to switch back.** Set `OFFER_CLOUD_API_ON_QR_SITES` to `true` in
`site-provider.ts`. The owner-only picker with both options returns on the
chat site, Templates come back, and the server accepts Cloud API settings
again. Update the tests that pin the switch: `site-provider.test.ts`, the
chat-site case in `config/route.test.ts` and the "Connect your WhatsApp" part
of `e2e/browser/waha-saved-server.browser.test.ts`. If the Cloud API
should become the only option there, also build the chat site with
`NEXT_PUBLIC_WAHA_ENABLED` unset. Add a new entry here when you do.

---

## 2026-12-23 · Chat site reuses the WhatsApp server saved in the database

**Decided by:** Monirul. **Status:** built on branch
`claude/waha-saved-server`, waiting for his go-ahead to go live.

**Decision.** When the chat site's hosting settings name no WhatsApp server
(`WAHA_BASE_URL` and `WAHA_API_KEY` empty), linking reuses the server address
and key the old Settings screen saved in `whatsapp_config`, as long as
exactly one server is saved. The key stays on the server: it is never shown,
logged or sent to the browser. A server that can link only one number gets a
plain message instead of taking over the number already linked.

**Why.** The founder had lost the server address and key, and they were
already in the database from the earlier version of the app.

**Where it lives.** `src/lib/whatsapp/waha-saved-server.ts` and
`src/app/api/whatsapp/waha/route.ts`.

**How to switch back.** Set `WAHA_BASE_URL` and `WAHA_API_KEY` on the
deployment; they always win over the saved server.

---

## 2026-12-23 · The QR code shows at once, with no "unofficial" warning

**Decided by:** Monirul.

**Decision.** When the owner opens Settings → WhatsApp on the chat site and
no phone is linked, the QR code appears straight away. The warning that the
connection is unofficial was removed. The WhatsApp server address and key are
deployment settings, not something an account types in.

**Why.** The extra step and the warning put clients off; the setup belongs
to whoever runs the site.

**Where it lives.** `src/components/settings/waha-config.tsx` (`autoLink`),
`src/lib/whatsapp/waha-deploy.ts`.

---

## 2026-12-23 · Role permissions: each role sees only its screens and actions

**Decided by:** Monirul.

**Decision.** Owner, admin, agent and viewer each see only the screens they
may use (a viewer doesn't see Broadcasts at all, for example), and the
server refuses the actions their role doesn't allow. Agents and viewers keep
Enquiries, Clients and Check-ins. Only the owner links or unlinks WhatsApp.
An activity log records who did what, because accounts are shared by a team.

**Why.** Accounts are shared; a role without access shouldn't even see the
screen, as in other production apps.

**Where it lives.** `src/lib/auth/permissions.ts` and the pages and API
routes that use it. Merged in PR #27.

---

## 2026-12-22 · Loading and clickable items look the same everywhere

**Decided by:** Monirul.

**Decision.** While data loads, screens show shimmer placeholders shaped
like the content, with no "waking up" or other loading text. The default
loading animation is the Pushup one (a bar with a push-up) with the full
name "PUSHUP CRM". Every button, link and clickable item shows the hand
(pointer) cursor.

**Why.** A consistent, finished feel across Pushup products.

**Where it lives.** `src/components/skeletons/`, the loading screen
component, and the `cursor-pointer` classes on controls.

---

## 2026-12-22 · No always-on database

**Decided by:** Monirul.

**Decision.** The database stays on its auto-pausing setup; speed work must
not add an always-on database or other fixed AWS cost.

**Why.** Keep the AWS bill near zero while usage is small.

**Where it lives.** The deployment (`docs/aws.md`); speed work goes into
fewer and parallel queries instead.
