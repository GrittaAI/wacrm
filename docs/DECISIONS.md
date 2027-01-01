# Decisions

A running log of product decisions for Pushup CRM: what was decided, why,
and how to undo it. Newest first. Add an entry whenever a choice would
puzzle someone reading the code later ("why is there no picker here?").
Keep earlier entries as they were; when a decision is reversed, add a new
entry and mark the old one **Replaced by** with its date.

Each entry: date (YYYY-MM-DD), who decided, the decision, why, where it
lives in the code, and how to switch it back.

---

## 2027-01-01 · Google Sheet leads are offered on chat.grittaai.com only

**Decided by:** Monirul ("go with the chat.grittaai.com crm for now"); how
by Claude.

**Decision.** The sheet settings, the leads-only switch with them, and
the routes that read and connect a sheet are there only where
`NEXT_PUBLIC_WAHA_ENABLED` is true. Both sites still run the same code on
one database, so an account that turned leads-only mode on has it on
either site, and the one-minute check calls crm.grittaai.com for every
account: it reads the shared list, whichever site a sheet came from.

**Why.** crm.grittaai.com is the site Meta reviews. A branch of its own
for the chat site would end the main-to-clients mirror and still share the
database.

**To undo.** Remove the `isWahaEnabled()` checks in
`src/components/settings/deals-settings.tsx` and `src/app/api/lead-sheets/`.

## 2026-12-29 · Leads from Google Sheets, and a leads-only mode without the inbox

**Decided by:** Monirul (the plan, and "save other chats but hide them");
the details by Claude.

**Decision.**

- *Any Google Sheet.* Settings › Deals & currency takes the link of any
  sheet that is shared with our service account's email or open to anyone
  with the link. The coach picks the columns, the board and the stage.
  Every row becomes a card with lead source Meta lead form.
- *Once a minute, without the database.* A schedule downloads the
  connected sheets and compares each with a fingerprint kept in one S3
  file; the database is reached only when a sheet changed. Google has no
  way to tell us about rows added through its API, so asking is the only
  dependable way.
- *A row counts once.* It is known by its lead id, or else by its phone
  number. A person who already has an open card gets no second one, and on
  a sheet's first pass neither does a person with a closed one. Rows whose
  number can't be used are listed in Settings and come in once fixed.
- *Leads-only mode* (`accounts.leads_only`, off by default, only the owner
  can change it). The Inbox leaves the menu; a chat opens from a card or a
  client's page. A chat whose person has no card on any board and isn't a
  coaching client is still saved, but no role can read it: the database
  policies refuse it, and live updates, alerts, the dashboard, the public
  API, webhooks, flows, automations and the AI all skip it. Someone new
  writing in no longer gets a card, because the card is what makes a chat
  visible.
- *Opening a chat* with a lead who never wrote starts an empty one and
  sends nothing. An agent who opens a chat nobody has gets it assigned; a
  teammate's chat stays theirs. There is no bulk sending to sheet leads.

**Why.** Meta hasn't approved the app yet, so its lead forms can't be read
directly, but Meta (or anyone) can fill a sheet. The connected number also
carries private chats the team shouldn't see. Hiding rather than dropping
them means the full inbox can come back with its history.

**Where.** `supabase/migrations/081_lead_sheets.sql`, `src/lib/lead-sheets/`,
`src/app/api/lead-sheets/`, `src/app/api/chats/open/`,
`src/lib/inbox/chat-scope.ts`, `src/components/settings/lead-sheets-card.tsx`,
`infra/lib/wacrm-stack.ts` (`leadSheetsJob`), setup in `docs/aws.md`.

**Known limits.** People who already had a card stay visible until it is
deleted. An admin can still reveal a chat by giving that number a card. An
automation or flow that was already waiting when the switch went on may
still message a hidden person, and an API key can still send to a hidden
number (it can't read the chat).

**To undo.** Turn the switch off in Settings and every chat shows again.
Disconnect the sheets, or deploy the stack without `leadSheetsJob`, to
stop reading them.

## 2026-12-25 · A dragged card's stage is the column under the pointer

**Decided by:** Claude (bug fix, found by the browser tester).

**Decision.** On every board (Opportunity and the others) a dragged card
picks its drop target in two steps: first the stage, from where the pointer
is left to right (the column whose card list it is over, or the nearer one
when it is between two columns; with the keyboard, which has no pointer,
the dragged card's centre); then the place inside that stage, the stage's
nearest card by corners as before, or the stage itself when it has no
cards. Reordering inside a stage, the keyboard's arrows, press and hold on
a phone and stage-column dragging work as before.

**Why.** The old rule (dnd-kit's `closestCorners` over every drop area at
once) broke on a board where one stage holds many cards: every stage list
stretches to the tallest column, so an empty stage's list is very tall and
its far corners pull its distance up; the card's own slot in the full stage
next to it measured nearer. A card held over an empty stage kept its
placeholder in the old stage and snapped back on release, with nothing
saved, by mouse and by keyboard alike.

**Where it lives.** `src/lib/dnd/board-collision.ts` (`boardCardCollision`,
with a unit test that shows the old rule missing the empty stage), used by
`coaching/enquiry-board.tsx` and `pipelines/pipeline-board.tsx`, whose stage
lists carry `data: { type: STAGE_LIST }`. Browser test:
`e2e/browser/drag-empty-stage.browser.test.ts`.

**Switch back.** Pass `closestCorners` to `boardCollision` in both boards
again (the bug comes back with it).

---

## 2026-12-25 · Lead source round 5: one spelling per address, Add it on the list as it is now, the summary kept by the database

**Decided by:** Claude, fixing the reviewer's and tester's round-4 notes
on part 5 before it goes live. Each choice can be switched back as
written.

- *Visitor addresses are compared and counted in one spelling* (reviewer
  Low). CloudFront-Viewer-Address and the X-Forwarded-For entry were
  compared as plain text, so an IPv6 visitor written long in one header
  and short in the other (or an IPv4 visitor written as `::ffff:a.b.c.d`)
  would have read as forged and fallen into the shared "unknown" bucket.
  Both are now put in one form before comparing, and the same form is
  the rate-limit key: trimmed, lower case, brackets, zone and port taken
  off as each header writes them, `::ffff:a.b.c.d` unwrapped to IPv4,
  IPv6 in its RFC 5952 short form (`canonicalIp`, `src/lib/ip-address.ts`,
  no Node modules). Anything that isn't an address matches nothing.
  **Replaces** round 4's plain-text comparison (`sameIp`).
- *The `[client-ip]` log line is written once per kind of result per
  server start*: IPv4 or IPv6, matched or not matched, and "no viewer
  address", each its own line with a `kind` field, still without any
  address. Why: one line per start only ever showed the first visitor's
  case; an IPv6 mismatch after an IPv4 match would never have been seen.
  **Replaces** round 4's "once per server start". Undo: one kind only
  (`shapeKind` in `src/lib/rate-limit.ts`).
- *Add it adds to the list as it is in the database, not the page's
  copy* (tester Low). A page loaded before someone else saved a site
  used to save its old list plus the refused site, dropping the other
  person's site, and a list filled meanwhile skipped the "list full"
  message. Now Add it calls `website_form_add_site` (080): the row is
  held while one site is added to the current list (www or not, never
  twice), over twenty is refused with the same "Your list is full"
  words, and the page then shows the list the answer gives (on a full
  list it reads the list again so the person sees why). Dismiss calls
  `website_form_dismiss_refused`, which only clears the notice: it used
  to save the page's copy of the list too.
- *A Save over a list someone else changed since the page loaded is
  refused, and the person's change is put on the new list for them to
  check* (same finding, for Save). `update_website_form` takes the list
  the page loaded (`p_expected_origins`); when the saved list differs
  (as a set, spelling aside) nothing is written and the answer says
  `website_form_stale`. Settings reads the list again and applies what
  the person added and removed to it (`mergeSiteEdits`), with "Someone
  changed the site list while you were editing. Your changes are on the
  new list now: check it and save again." (all four languages). It does
  not save by itself, so nobody's site goes without a person seeing it.
  Why not merge on the server: a removal can't be told from a site the
  other person added without the loaded list, and saving a merge nobody
  saw could re-add a site someone just took off. The dialling code is
  not checked this way: one value, the last save wins. Undo: call
  `update_website_form` without `p_expected_origins`.
- *Past five website leads an hour, the database keeps the summary
  itself* (reviewer Low). The app inserted the summary after the sixth
  lead's count, so a seventh lead arriving together could raise a
  summary that didn't exist yet and the count stayed at 1. Now
  `website_form_take_notice` makes the summary (one per owner and
  admin, the same people a website lead tells; never agents or viewers;
  not yet delivered) in the same transaction as the sixth count, and
  raises it from the seventh on; the count's row is held while it runs,
  so leads arriving together take turns. An owner or admin with no
  summary that hour yet (made admin since) gets one at the current
  count. The app only sends it: the flush delivers the new rows once,
  live and to phones, and never pushes a raised count. **Replaces**
  round 4's "the 6th lead sends …" (the app's insert).
- *A raised summary count updates an open Notifications screen and the
  badge live* (reviewer Low): from the seventh lead on, the endpoint
  reads that hour's unread summaries (only then, and only while
  realtime is set up) and sends each recipient an UPDATE event: the
  screen changes the count in place, the badge recounts (an update that
  leaves a notification unread now recounts, since it may have been read
  before). No toast, chime or push for it. While realtime isn't set up
  (`EVENTS_HTTP_DOMAIN` unset) the count shows on the next load.
- *Refusals held back are written by a short timer* (tester Low,
  optional). A refusal counted in memory (paced, or answered from the
  30-second memory) used to reach Settings only with the next write; now
  a timer writes what is held 10 s after the first of them
  (`REFUSED_NOTE_FLUSH_MS`), one timer per form per server, so at most
  one extra write per form per 10 s while refusals keep coming, and none
  once they stop. Best-effort: on hosting that pauses the server between
  requests the timer runs at the next request instead. **Corrects**
  round 4's "added with the next write".

**Where it lives.** `src/lib/ip-address.ts`, `src/lib/rate-limit.ts`,
`src/lib/lead-source/website-form-service.ts`, `website-form-guard.ts`,
`website-form.ts`, `src/components/settings/website-form-card.tsx`,
`src/lib/notifications/unread-count.ts`, `messages/*.json`,
`supabase/migrations/080_lead_source.sql`, `db/tests/lead_source.sql`,
`e2e/browser/lead-source-r3-qa.browser.test.ts` (round 5 section).

---

## 2026-12-25 · Lead source round 4: visitor addresses that can't be forged, a known-keys list, refused sites counted in full, a summary past five leads an hour

**Decided by:** Claude, fixing the reviewer's and tester's round-3
findings on part 5 before it goes live. Each choice can be switched
back as written.

- *CloudFront-Viewer-Address is believed only when it matches the entry
  CloudFront appended to X-Forwarded-For* (reviewer M-1). A visitor can
  send that header themselves; on Amplify CloudFront overwrites it, but
  if a request ever reached the app another way a forged value would
  have given each post its own bucket. CloudFront appends the address it
  saw to X-Forwarded-For, and on Amplify the edge adds itself after it,
  so the visitor is the entry one from the right. Chosen: the viewer
  header counts only when it equals the X-Forwarded-For entry at
  `CLOUDFRONT_XFF_POSITION` from the right (default 1; 0 is the last
  entry; 0 to 10); otherwise the visitor is "unknown". The once-per-start
  `[client-ip]` log line (still no addresses) now also says which
  position was expected and whether the viewer header matched it, so the
  setting can be pinned from the first log after a deploy (**Replaced
  by** 2026-12-25, round 5: both compared in one spelling, the log once
  per kind of result). **Replaces**
  round 3's "read CloudFront-Viewer-Address first". Code: `pickClientIp`,
  `src/lib/rate-limit.ts`. Undo: set `CLOUDFRONT_XFF_POSITION` to where
  the log shows the viewer address, or `CLIENT_IP_HEADER` to read one
  header only.
- *"Unknown" visitors share one bucket per route, ten times the
  per-visitor limit, per server* (`UNKNOWN_VISITOR_FACTOR`,
  `checkClientRateLimit`). Why: skipping the per-visitor limit for
  unknown addresses meant forging one header (or sending a private
  address) escaped it altogether; one shared bucket caps that, and ten
  times the limit leaves room for the few real visitors whose address
  can't be told (a corporate proxy). **Replaces** round 3's "for unknown
  the per-visitor bucket is skipped". Undo: raise the factor.
- *Unknown form keys are answered from one list of all form keys*
  (reviewer L-1; `website_form_keys()` in 080, service role only, kept
  30 s in memory, `FormKeyList` in `website-form-guard.ts`). A key this
  server hasn't cached is looked up in that list; only a key missing
  from it makes the server read the list again, at most once every 5
  seconds (so a code made a moment ago works within 5 s), and nothing
  else is read for it. A key that a read finds gone (a new code was
  made) is taken off the list and the list is read again at the next
  key it lacks, so the new code works at once on that server. Why: 500 made-up keys a minute used to cost up to 120 reads a
  minute; now they cost one. The list is tiny (one key per account).
  **Replaces** round 3's "keys this server has never seen are read at
  most 120 times a minute" and its "an unknown key is remembered 30
  seconds".
- *A person created by the form starts their hourly allowance at 1*
  (reviewer L-2): the contact insert also writes their
  `website_form_contact_posts` row (trigger
  `contacts_website_form_post`, only for contacts the form makes), so a
  new person gets three posts in their first hour in all, like a known
  person, not three more.
- *A refused (form, site) pair's count is kept 10 minutes* (reviewer
  L-3; `REFUSED_PAIR_COUNT_MS`): the pair is remembered (and answered
  without a read for 30 s) once it was refused on 3 fresh reads within
  10 minutes; a cached copy that runs out doesn't reset the count, a
  changed site list does. **Corrects** round 3's line, which read as if
  the count were kept as long as the 30 s memory.
- *Refused sites: every refusal is counted, the first from a new site
  shows at once* (tester M1, L1; reviewer L-4). Add it and Dismiss
  clear the notice's time too, and the database no longer holds a note
  back for 10 minutes, so a second site refused right after Add it or
  Dismiss shows straight away. The server writes the first refusal, a
  refusal from another site, and any refusal that read the form afresh
  anyway (the database is awake for it); writes are paced, up to three
  back to back (two or three sites refused within seconds all show),
  then one per 5 seconds, so a flood of made-up sites costs one write
  per 5 s. Refusals in between are counted in memory and added with the
  next write (**Corrected** 2026-12-25, round 5: or by a timer 10 s
  later), so the count catches up instead of stopping at 1. A site that
  is on the list by now is never noted (`website_form_note_refused`
  checks the list), and Settings hides a notice whose site is listed.
  **Replaces** round 3's "notes the first refusal at once and then at
  most every 10 minutes … the count is therefore approximate". Limit: a
  count held in memory is lost if that server stops before its next
  write (at most a few posts).
- *An Origin over 200 characters, or one that isn't shaped like a site,
  is refused before the cache or the key is looked at* (reviewer L-5),
  so made-up origins cost nothing at all.
- *A full list says so* (reviewer L-6): "Your list is full (20 sites).
  Remove one to add another." on Save with more than 20 sites and on
  Add it with 20 listed, in English, Spanish, Portuguese and Korean; the
  database says the same with its own error (`website_form_list_full`,
  code 54000), so the words show even if the page's count is stale
  (**Replaced by** 2026-12-25, round 5: Add it adds on the database's
  list, which alone decides "full").
- *Past five website-lead notices an hour, one summary stands in for
  the rest* (reviewer L-7; **Replaced by** 2026-12-25, round 5: the
  database makes and raises the summary itself): the 6th lead in an account's hour sends
  owners and admins "1 more website lead in the last hour" (opens the
  board filtered to Website), and each later lead that hour raises that
  number on the same notification and marks it unread, instead of
  sending another. The next hour starts over. No timer, no polling: a
  small counter on `website_forms` (`website_form_take_notice`) is
  bumped in the same request as the lead. Why: a burst of form posts
  (a bot with real-looking numbers, or a popular ad) shouldn't buzz
  every phone dozens of times. Undo: raise `NOTICES_PER_HOUR`
  (`website-form-service.ts`) and the 5 in the function.
- *Notes the form writes are in the activity log as "Website form"*
  (tester M2): the log's users-only tables (notes among them) skipped
  every write with no signed-in user, so a card's Activity never showed
  "Website form added a note". The log function (080 replaces 078's
  copy, otherwise unchanged) now also keeps writes made as the website
  form; other system writes to those tables stay out, as before.
- *A refused 429 says why, in the visitor's words* (tester L2): a known
  person past their three posts an hour sees "We've already got your
  messages. Please message us on WhatsApp or try again later."; an
  account past its cap, or a visitor past the per-minute limit, sees
  "We can't take more messages right now. Please message us on WhatsApp
  or try again later." The snippet has both in all four languages; the
  page shown without JavaScript is in English, like its other answers.
  The 429 body carries `reason: person` or `busy`, and no longer calls
  anyone a new lead.
- *On a phone the refused-site notice puts Add it and Dismiss under the
  words* (tester L3), 44 px tall, and a long address breaks only after
  "://", before a dot or before the port.
- *The browser test job may run 45 minutes* (it was 30; the last runs
  took about 25, and this round adds checks). Only the browser job's
  `timeout-minutes` in `.github/workflows/browser-e2e.yml` changed.
  Speed-ups looked for in the lead-source browser files: the waits that
  remain cover real timings (the 5 s form copy, the 20 s "no polling"
  watch), so none were cut. Those files now post from public-looking
  (benchmark-range) addresses, because private ones share one bucket
  since this round, and they start the hour's notice count afresh where
  they check a single website-lead notice.

**Where it lives.** `src/lib/rate-limit.ts`,
`src/lib/lead-source/website-form-service.ts`, `website-form-guard.ts`,
`website-form.ts`, `src/app/api/forms/[key]/route.ts`,
`src/components/settings/website-form-card.tsx`,
`src/lib/notifications/notification-text.ts`,
`supabase/migrations/080_lead_source.sql`,
`e2e/browser/lead-source-r3-qa.browser.test.ts`.

---

## 2026-12-25 · Lead source round 3: known people, visitor addresses on Amplify, refused sites, junk without reads

**Decided by:** Claude, fixing the reviewer's and tester's round-2
findings on part 5 before it goes live. Each choice can be switched
back as written.

- *A website lead tells the team only when it is news*: the post added a
  new person or opened a card. A post for someone already in the CRM
  whose card is open (or who had one closed this week, or is a client)
  tells nobody. **Replaces** round 2's "a website lead tells the team"
  for those posts. Why: anyone can type a known number into the public
  form, so every repeat post used to push a notification, with text the
  sender chose, to every owner's and admin's phone. Code:
  `submitWebsiteForm` in `src/lib/lead-source/website-form-service.ts`.
- *A known person costs a database-kept allowance*: three posts per
  person per hour, each also a slot of the account's hourly cap (200);
  past either, the form answers "try later" (429) and writes nothing
  (`website_form_take_known`, table `website_form_contact_posts`,
  migration 080). Why: in-memory limits don't hold across servers, and
  a list of known numbers mustn't be a way round the cap on new
  contacts. Undo: raise the 3 in the function.
- *The message is always kept as a note on the person*, marked "From the
  website form:", written by "Website form": it shows under Notes in the
  contact panel and as a note in every card's Activity, whether the post
  opened a card or the person already had one. **Replaces** round 2's
  "their message goes on the new Opportunity card's notes" and "a form
  can't add notes to someone already in the CRM". Why: the tester saw a
  second message lost; a note only adds (it never changes what anyone
  wrote), is plainly marked, and the allowance above bounds it. One
  place for every website message, new person or not.
- *Visitor addresses on Amplify Hosting* (`getClientIp`,
  `src/lib/rate-limit.ts`). What we found: Amplify's SSR compute sits
  behind Amplify's own CloudFront. CloudFront appends the address of the
  connection it received to X-Forwarded-For (AWS CloudFront docs,
  "Request and response behavior for custom origins"), and on Amplify
  the request then arrives as `<whatever the visitor sent>, <visitor>,
  <CloudFront edge>`: the last entry is an edge server shared by many
  visitors (reported by a test with forged headers on Amplify; the AWS
  docs say proxies after CloudFront append the edge's address). So
  round 2's default (the last entry) would have put everyone behind one
  edge in one bucket, and real leads, check-ins and invitation links
  would have got 429s. CloudFront-Viewer-Address (`ip:port`, written by
  CloudFront; the same test saw a forged value replaced) reaches the app
  on Amplify. Chosen: read CloudFront-Viewer-Address first (**Replaced
  by** 2026-12-25, round 4: believed only when it matches CloudFront's
  X-Forwarded-For entry); if a request
  came through CloudFront (Via or X-Amz-Cf-Id) without it, the address
  is "unknown" rather than the edge; a private, loopback or carrier-NAT
  address is "unknown" too. **For "unknown" the per-visitor bucket is
  skipped** (**Replaced by** 2026-12-25, round 4: one shared bucket per
  route, ten times the limit) (`checkClientRateLimit`): the form's per-form budget and the
  database's caps hold, check-in and invitation links rely on their
  256-bit tokens. Not sure of: whether every Amplify request carries
  CloudFront-Viewer-Address (it is opt-in on a plain CloudFront
  distribution; Amplify manages its own). To check after deploy, the
  server logs once per start the shape of these headers (how many
  X-Forwarded-For entries, which one the viewer address matches, what
  was picked), with no address in it. Settings: `CLIENT_IP_HEADER` (read
  only that header), `TRUSTED_PROXY_HOPS` (also turns the CloudFront
  rule off), `TRUST_X_REAL_IP=1`, and
  `TRUST_CLOUDFRONT_VIEWER_ADDRESS=0` for hosting not behind CloudFront
  (there a script could send the header itself). **Replaces** round 2's
  "it reads the last X-Forwarded-For entry, which CloudFront appends on
  Amplify".
- *www.example.com and example.com are the same site* for the form's
  list, either way round (scheme and port still count; another
  subdomain is another site). Code: `siteKey` / `originAllowed` in
  `website-form.ts`, `website_form_site` in 080.
- *A refused site is shown in Settings*: "Posts from https://… were
  refused (N posts)", with **Add it** (adds it to the saved list) and
  Dismiss, for owners and admins only. The server notes the first
  refusal at once and then at most every 10 minutes per form (**Replaced
  by** 2026-12-25, round 4: every refusal counted, a new site shown at
  once) (the
  database also keeps to 10 minutes across servers), so a flood of
  refused posts costs at most one write per 10 minutes; the count is
  therefore approximate. Only an address that looks like a site is kept
  ('null' from a sandboxed frame is counted, not shown). A help line
  says site builders' custom HTML boxes may run the form from another
  address (Wix: `…filesusr.com`). Why: an exact-match list lost leads
  silently.
- *Junk costs no database read* where it can be helped (the database is
  Aurora behind the Data API and pauses when idle; the owner's rule is
  no always-on database): a post without an Origin is refused without a
  read (browsers always send one with a form's POST); the form is read
  again only for a post with an Origin whose cached copy is more than 5
  seconds old; an unknown key is remembered 30 seconds (**Replaced by**
  2026-12-25, round 4: answered from the list of form keys), and so is a
  (form, site) pair once it was refused on 3 fresh reads (so a coach
  who tries the form once or twice before listing the site isn't held
  back, while a site that keeps posting costs about one read every 30
  seconds; **Corrected** 2026-12-25, round 4: the count of refusals is
  kept 10 minutes); keys this server has never seen are read at most 120
  times a minute (real keys seen before are always read; **Replaced by**
  2026-12-25, round 4: one read of the key list). **Replaces** round
  2's "it reads them afresh before refusing a site and before writing
  anything": a site just added in Settings is accepted within 5
  seconds, or within 30 if it had kept posting (so the "Add it"
  message says "within a minute", never "now"). A post that would be
  saved always reads the form afresh first, so a new form code stops
  the old one at once, as Settings promises (a real lead costs several
  writes anyway). Code: `website-form-guard.ts`.
- *The per-form budget is charged only after the site passed*, so posts
  from a refused site can't use up a coach's budget.
- *The snippet says what to fix*: on the 400 answer it shows "Please
  check your WhatsApp number" (or the email message) instead of
  "Something went wrong"; the page without JavaScript already did.
- *Lead source details keep only http(s) addresses* for the ad link, the
  page and the referrer, from the public API too (`cleanDetail` in
  `sources.ts`); a `javascript:` or `data:` value is dropped.
- *The Dashboard tile and the board agree*: the tile counts every lead
  of the period, while the Opportunity board hides cards closed more
  than 30 days ago. The tile's note now says the board shows "open
  cards and those closed in the last 30 days", and a board filtered to
  a source says the same under the filter. **Replaces** round 2's note
  ("the board shows every card from a source"), which wasn't true.
  The whole tile row opens its list (the row itself listens for the
  click, every part shows the hand cursor), not only the source's name.
- *Editing a card's source on a filtered board keeps its sheet open*,
  with a line saying it no longer matches the filter and leaves the
  board when closed. The Contacts row shows a source changed in the
  panel at once.
- *Before 080: reads too.* The Opportunity board and Contacts read once
  more without the lead source if the database doesn't have it yet
  (`readWithLeadSource` in `compat.ts`). TODO: remove `compat.ts` and
  its callers once 080 is live on both sites.
- *The back-fill labels CSV imports "Imported"*: two or more contacts
  whose activity entries name the same person at the very same moment
  (an import inserts 50 rows per statement, so they share the
  transaction's time) are Imported, not Added by hand. Limit: an
  import's last chunk of a single row, and rows retried one by one
  after a duplicate in their chunk, still read as Added by hand;
  imports before the activity log (070) stay "Other" as before.
- *Dropped `deals_lead_source_idx`*: nothing queried cards by source in
  the database (boards filter loaded cards; the Dashboard finds the
  period's cards by date).
- *Deploy 080 at a quiet hour.* It changes contacts and deals
  (columns, back-fill, checks, triggers), which takes ACCESS EXCLUSIVE
  locks on both tables until the whole file commits; while it runs, the
  webhook and the app wait on those tables (the file sets a 5-second
  lock timeout, so it gives up rather than queue behind a busy table,
  and can be re-run).

**Where it lives.** `src/lib/lead-source/website-form-service.ts`,
`website-form-guard.ts`, `website-form.ts`, `sources.ts`, `compat.ts`,
`src/lib/rate-limit.ts`, `src/components/settings/website-form-card.tsx`,
`src/components/dashboard/leads-by-source.tsx`,
`src/components/boards/opportunity-board-view.tsx`,
`supabase/migrations/080_lead_source.sql`.

---

## 2026-12-25 · Lead source round 2: the website form locked down, the API's default, the tile

**Decided by:** Claude, fixing the tester's and reviewer's findings on
part 5 before it goes live. Each choice can be switched back as written.

- *An empty "Your websites" list accepts no site* (it used to accept
  every site). The form is off until the coach adds their own website in
  Settings › Deals & currency, and the card says so ("The form is off
  until you add your website below…"); posts get 403 and save nothing.
  The field is now called "Your websites" (it was "Allowed websites
  (optional)"). Why: the form key sits in the page's source, so with an
  open list anyone could copy it and fill the coach's board from any
  site or script; refusing until a site is named is the safe default,
  and the notice keeps it from being a silent failure. Code:
  `originAllowed` in `src/lib/lead-source/website-form.ts`,
  `website-form-card.tsx`. Undo: return true for an empty list there.
- *The 16 KB body limit counts the bytes as they arrive*, not only the
  Content-Length header, so a chunked post (no header) is cut off at
  16 KB with 413. Why: the header is the sender's word; a script could
  send a large body without it. Code: `readCapped` in
  `src/app/api/forms/[key]/route.ts`.
- *Per-visitor limits trust only an address the hosting writes.* (**Replaced by** 2026-12-25, round 3: CloudFront-Viewer-Address first; never the last entry behind CloudFront.) The
  public routes' visitor address (`getClientIp`) no longer reads
  X-Real-IP, which any script can set to a new value on every request
  to get a fresh budget; it reads the last X-Forwarded-For entry, which
  CloudFront appends on Amplify. Three optional settings cover other
  hosting: `CLIENT_IP_HEADER` (read only that header, e.g.
  `cloudfront-viewer-address`), `TRUSTED_PROXY_HOPS` (entries appended
  after the visitor's) and `TRUST_X_REAL_IP=1`. The form's per-visitor
  limit (10 a minute) now counts across every form key, and the
  per-form budget (60 a minute) is counted only for keys that exist, so
  made-up keys can neither dodge the first nor use up a real coach's
  second. Code: `src/lib/rate-limit.ts`. Undo: read X-Real-IP first
  again (or set `TRUST_X_REAL_IP=1`).
- *A cap of 200 new contacts per account per hour from the form* (**Replaced by** 2026-12-25, round 3, for known people: each of their posts uses a slot too, within three per person per hour), kept
  in the database (`website_forms.hourly_cap`, `website_form_take_slot`,
  migration 080) so it holds across server instances (the in-memory
  limits don't). A known person costs nothing; past the cap the form
  answers "try later" (429) and adds no one. Why: a spread-out flood
  could otherwise add thousands of fake leads; 200 an hour is far above
  a coach's real traffic and still costs no always-on resource. Undo:
  raise `hourly_cap` for the account.
- *The same phone and message again within 10 minutes is a success
  that writes nothing* (a double click, a retry after a slow answer).
  In memory, per server. Code: `website-form-guard.ts`.
- *Settings changes apply to the form at once.* (**Replaced by** 2026-12-25, round 3: within 5 to 30 seconds.) Each server keeps a
  form's settings for 30 seconds to turn junk away cheaply, but it reads
  them afresh before refusing a site and before writing anything. Why: a
  site added in Settings must work on the very next post, and a replaced
  key must stop at once; only the cheap refusals use the kept copy.
- *A known person is left as they are.* (**Replaced by** 2026-12-25, round 3, for the message: it is always a marked note on the person.) When the form's number matches
  someone already in the CRM, their name, email, notes and first source
  don't change; their message goes on the new Opportunity card's notes
  (if one opens), marked "From the website form:". Round 1 filled an
  empty email and added a note to the contact. Why: anyone can type
  anyone's number into a public form, so it must not be able to write
  on an existing person's record.
- *A website lead tells the team* (**Replaced by** 2026-12-25, round 3: only for a new person or a new card.) (owners and admins, like a new
  WhatsApp lead; viewers never): "New website lead: <name>", with the
  start of their message, opening the Opportunity board filtered to
  Website. The card's Activity names "Website form" as who made it
  (not "System"). **Replaces** round 1's "no notification is sent for a
  website lead yet".
- *The hidden anti-bot field has a made-up name* (`pf_hp_x7`, it was
  `company_site`), and the snippet finds its forms by an attribute
  instead of `document.currentScript`. Why: browsers autofill fields
  whose names look like company or site, so real visitors were dropped
  as bots; site builders and tag managers move scripts around.
- *The page address keeps only its utm tags.* The snippet sends the
  page without its query, and the server drops anything in a page or
  referrer address other than `utm_*` (and any fragment, user name or
  password). Why: a query can hold a search, a session or a visitor's
  email, which isn't ours to keep.
- *The public API's default source is Other* (it was Website). A
  contact posted to `POST /api/v1/contacts` without `lead_source` is
  "Other"; a custom website form sends `lead_source: "website"`. Why: an
  API caller can be any tool (a sync from another CRM, a script), and
  counting all of them as Website would make the Dashboard's Website
  row wrong. `docs/public-api.md` says so. Undo: `apiLeadSource` in
  `src/lib/lead-source/sources.ts`.
- *A lead source detail is kept under 2,000 characters in all*, field by
  field in a fixed order (ad, form, page and tags first), so a long ad
  name plus long tags can never make the insert fail and lose the lead.
- *The app works for a few minutes before migration 080.* db-deploy
  and the Amplify build run at the same time on a push to main; until
  080 is in, writes that carry a lead source retry once without it
  (`src/lib/lead-source/compat.ts`), and the back-fill gives those rows
  a source when 080 runs. Why: a WhatsApp message must never be lost to
  an unknown column.
- *080's back-fill runs in sixteen slices per table* (rows by the first
  hex digit of their id), each its own statement in the one
  transaction, so no single statement runs past the Data API's limit
  on a large account.
- *Dashboard "Leads by source": every heading sits over its column.*
  The screen-reader-only "Share of leads" heading is now a grid cell of
  its own (its words hidden inside), so "Leads", "Became clients" and
  "Value won" no longer slide one column to the left. On a phone the
  columns are sized so every language's headings fit; Spanish "Became
  clients" is now "Clientes" (it was "Se hicieron clientes", cut off),
  and source names may take two lines (at spaces, never mid-word:
  "Recomendación" stays whole; the bar gives up the room) instead of
  being cut. The row is
  a table row whose source name is the link, stretched over the whole
  row (a link can't also be a table row for screen readers).
- *Each tile row opens its list filtered*: the Opportunity board for an
  account that has one, otherwise Contacts (`/contacts?source=…`). A
  line under the tile says that list shows every card or contact from
  the source, not only this period's. (**Replaced by** 2026-12-25,
  round 3: the board shows open cards and those closed in the last 30
  days, and the note says so.) **Replaces** round 1's "each row
  opens the board filtered" (an account with no Opportunity board got
  an unfiltered Contacts list).
- *Contacts keeps its lead source filter in the address* (`?source=`),
  like Boards: a reload or a link opens it filtered, and picking All
  takes it out. Why: the tile links there, and a shared or reloaded
  page should show what it showed.

**Where it lives.** `src/app/api/forms/[key]/route.ts`,
`src/lib/lead-source/` (`website-form.ts`, `website-form-service.ts`,
`website-form-guard.ts`, `compat.ts`, `sources.ts`),
`src/lib/rate-limit.ts`, `src/components/dashboard/leads-by-source.tsx`,
`src/app/(dashboard)/contacts/page.tsx`,
`src/components/settings/website-form-card.tsx`,
`supabase/migrations/080_lead_source.sql`.

---

## 2026-12-25 · Lead source (part 5)

**Decided by:** Monirul approved the plan (sources per channel: WhatsApp,
Meta ad, Meta lead form, Website, Referral, Added by hand, Imported, Other;
chip on cards and contacts; filters; a Dashboard tile; a website form
snippet). The choices below are Claude's unless marked.

- *Every contact and every card has a lead source* (`lead_source`, one of
  the eight, checked by the database) and a small detail object
  (`lead_source_detail`: ad id, name and link; lead form; page, referrer
  and utm tags; who referred them; a note). Migration 080. Why: one place
  to answer "where did this person come from", per person and per card.
- *The first source is never overwritten by the system.* A database
  trigger keeps the old value whenever something without a signed-in
  person (webhook, API, automation, the website form) tries to change a
  source that is already set. People who can edit (agents and up, the
  same rule as any other edit; viewers can't) may change it by hand, and
  the change is logged in the card's and contact's activity under Edits:
  "set the lead source to Meta ad", "changed the lead source from
  WhatsApp to Referral". Why: a returning person must keep the channel
  that first brought them; a wrong guess must still be fixable.
- *A returning person's new card carries its own source.* The contact
  keeps the first; each new Opportunity card is stamped with the channel
  of the message (or form) that opened it, so the Dashboard counts each
  enquiry where it came from.
- *How each source is set.* WhatsApp message → WhatsApp, or Meta ad when
  the message carries Meta's ad referral (with the ad's headline, id and
  link). Website form → Website with page, referrer and utm tags. Public
  API `POST /api/v1/contacts` → Website unless the caller sends
  `lead_source` (and optionally `lead_source_detail`); an unknown value
  is refused. (**Replaced by** 2026-12-25, round 2: the API's default
  is Other.) CSV import (contacts, and a broadcast's CSV) and numbers
  first met in an API broadcast → Imported. A person adding a contact →
  Added by hand. A card added by hand takes its contact's source (the
  card form shows it and lets you change it). Anything else → Other.
  Meta lead forms (part 7) plug in with `meta_lead_form` and
  `form_id` / `form_name`.
- *WAHA limit (the chat site, chat.grittaai.com).* The official Cloud API
  always passes the ad on a chat started from a click-to-WhatsApp ad.
  WAHA (WhatsApp Web) passes it only when WhatsApp Web includes the ad
  context on the first message, which it doesn't always do; such leads
  show as WhatsApp. They can be corrected by hand, and the change is
  logged. Nothing in the app can recover the ad afterwards.
- *Existing rows were filled in once (back-fill), marked
  `"backfill": true`.* Contacts: an ad referral on their first chat →
  Meta ad; made by a person (the activity log names one) → Added by hand;
  their own first message started the chat → WhatsApp; anything else
  (made by hand or imported before the activity log, nothing says which)
  → Other, shown as "Added before lead sources were tracked". Cards: an ad
  referral within an hour of the card opening → Meta ad; an Opportunity
  card opened with a chat → WhatsApp; otherwise the contact's source. The
  back-fill writes no activity entries (nobody changed anything).
- *Where it shows.* A chip on every card (Opportunity and custom boards,
  laptop and phone), in the contacts list, in the contact panel (inbox
  sidebar and contact page) and in the card's details. Editing happens in
  the card's details, the card form and the contact panels (a pencil next
  to the chip, for agents and up); the chip on a board card only shows,
  because tapping or dragging a board card already opens or moves it.
- *Filters.* Boards (both kinds) filter the cards already loaded on
  screen, single choice "Lead source: All", kept in the address
  (`?source=`) and carried across board tabs. Contacts filter in the
  database, together with tags (`filter_contacts_by_tags` takes
  `p_lead_sources`). The Opportunity board's summary chips still count
  the whole board.
- *Dashboard "Leads by source".* Under the Sales row, in the same
  `dashboard_overview` call (no extra round trip): the same leads the
  Leads tile counts for the chosen period (Today / 7 / 30 / 90 days),
  under the same visibility rules (agents: their own), per source with
  how many are won now ("Became clients") and the value won. Each row
  opens the board filtered to that source. (**Replaced by** 2026-12-25,
  round 2: Contacts filtered, for an account with no Opportunity board.)
- *Website form.* Settings › Deals & currency (owners and admins) shows
  a copyable HTML + JavaScript snippet that posts name, WhatsApp number,
  email and message, plus the page address, the referrer and any utm
  tags, to `POST /api/forms/<form key>`. Each account has one public form
  key (`wf_` + 32 hex, in `website_forms`; not a secret: it only says
  which account a lead is for) that owners and admins can replace. Abuse
  guards: optional list of allowed sites (checked against the browser's
  Origin; **replaced by** 2026-12-25, round 2: the list is required, an
  empty one accepts nothing), a hidden honeypot field (a bot that fills it gets a normal
  "thanks" and nothing is saved), rate limits per IP and per form (the
  existing in-process limiter), size limits. The snippet posts form-
  encoded data so browsers send it without a CORS preflight, and it still
  works without JavaScript (a plain thank-you page). Numbers typed
  without + get the account's country code (from the currency at first,
  changeable). The form finds the person by phone or adds them (source
  Website), saves the message as a note, and opens an Opportunity card
  with source Website, like a WhatsApp message would. No notification is
  sent for a website lead yet (new-lead notifications are tied to chats);
  the card shows on the board at the next refresh. (**Replaced by**
  2026-12-25, round 2: a known person's contact is left as it is, and
  owners and admins are told of each website lead.) Why a key per
  account and not the API key: the snippet lives in public page source,
  so it must carry nothing that can read or change data.
- *Referred by* stores the referring contact's id only; the name is read
  with the viewer's own access ("another contact" if they can't see it).

**Where it lives.** `supabase/migrations/080_lead_source.sql`,
`src/lib/lead-source/`, `src/app/api/forms/[key]/route.ts`,
`src/components/lead-source/lead-source.tsx`,
`src/components/dashboard/leads-by-source.tsx`,
`src/components/settings/website-form-card.tsx`, the card renderer in
`src/lib/audit/card-activity.ts`.

**How to undo.** The columns can stay; to stop showing the source remove
the chip/filter/tile components. Dropping the triggers
`*_keep_lead_source` would let the system overwrite sources again.

---

## 2026-12-25 · A card's assignee is a profile id; the rules now compare it with the caller's profile

**Decided by:** Monirul ("Fix both"), built by Claude.

**Decision.** `deals.assigned_to` stays what it has always been: the
assignee's `profiles.id` (002's foreign key; the deal form's Assigned to
picker lists profiles). Every database rule that reads it now compares it
with the caller's profile id instead of their user id (`auth.uid()`): the
cards rule (`deals_select`, `deals_update`), "an agent has this contact"
(`agent_has_contact`), who can open a card's history (`can_view_deal_row`)
and the dashboard's numbers for agents (`dashboard_overview`). A new helper,
`my_profile_id()`, returns the caller's profile id; the rules call it once
per query. An agent now sees, edits and moves a card assigned to them, sees
its contact, and their dashboard counts it.

**Why.** The rules compared a profile id with a user id, which never match
(a profile's id is its own random uuid), so "assigned to" never showed an
agent anything: agents couldn't see or move the cards given to them.
Comparing with the profile id (rather than changing the column to hold user
ids) keeps the existing data, the foreign key, the deal form, the board's
assignee names and the "a deal was given to you" notification (072, which
already reads it as a profile id) as they are.

**Replaces** the note in "2026-12-24 · Every card has an Activity tab
(part 4)" that the card's history mirrors the cards rule "including its
known quirk": both now compare with the profile id, so the history still
opens for exactly the people who can open the card.

**Where it lives.** `supabase/migrations/079_fix_deal_assignee_and_contact_delete.sql`
(section 1); tests in `db/tests/fix_deal_assignee_and_contact_delete.sql`
and `e2e/browser/fix-assigned-delete.browser.test.ts`.

**How to undo.** A new migration that puts back 070's `deals_select` /
`deals_update` and `agent_has_contact`, 078's `can_view_deal_row` and 071's
`dashboard_overview` (never edit 079 itself).

---

## 2026-12-25 · Deleting a contact keeps its cards and clears their chat link

**Decided by:** Monirul ("Fix both"), built by Claude.

**Decision.** A card made from a WhatsApp enquiry points at its chat
(`deals.conversation_id`). Deleting the contact deletes its chats, and the
card now loses only its chat link (`deals_conversation_id_fkey` is
`ON DELETE SET NULL`, was NO ACTION). The card stays on its board, in its
stage, with its assignee, value and history; it already lost its contact
link the same way (`deals_contact_id_fkey`, SET NULL since 004), and the
Opportunity board names such a card by its title. A partial index on
`deals(conversation_id)` makes the chat delete find the cards quickly.

**Why.** With NO ACTION the card still pointing at the deleted chat made
the whole delete fail, so a contact that came from a WhatsApp enquiry could
not be deleted at all. Keeping the card (rather than deleting it with the
contact) matches what already happens to cards on other contacts and keeps
the sales history and dashboard numbers. No other key on the tables a
contact delete reaches blocks it (the db test checks this, so a new
blocking key fails CI).

**Where it lives.** `supabase/migrations/079_fix_deal_assignee_and_contact_delete.sql`
(section 2), `supabase/ci/verify-schema.sql`.

**How to undo.** A new migration that sets the key back to NO ACTION
(contacts from WhatsApp enquiries then can't be deleted again), or to
CASCADE (their cards would be deleted with them).

---

## 2026-12-24 · The compact strips and the keyboard frame need a visible inbox

**Decided by:** Claude, while fixing the inbox on phones (keyboard fix round 3).

**Decision.** Two things key off "the inbox is on screen": the `fill-banner:`
variant in `src/app/globals.css` (banners become one strip while
`[data-shell-banners]` has a `[data-app-fill]` sibling) and the keyboard
frame hook (`inboxShown` in `use-visual-viewport-frame.ts`, which also checks
`checkVisibility()`). Today a screen you leave is unmounted, so presence and
visibility are the same thing.

**Why.** If the app ever keeps hidden screens in the page (Next's
`cacheComponents` keeps visited screens mounted and hidden), a hidden inbox
would still be a sibling of the banners: every banner would turn into the
compact strip on every screen, and the frame would follow the keyboard where
it shouldn't. The hook already ignores a hidden inbox; the CSS selector does
not (CSS can't test visibility), so turning on `cacheComponents` needs the
selector changed first (e.g. a `data-` mark on `<main>` set only while the
inbox is shown).

**Where it lives.** `@custom-variant fill-banner` in `src/app/globals.css`,
`inboxShown` and `useVisualViewportFrame` in
`src/components/layout/use-visual-viewport-frame.ts`.

**How to undo.** Nothing to undo; read this before enabling
`cacheComponents`.

---

## 2026-12-24 · Toasts land on the visible screen while an iPhone keyboard is open

**Decided by:** Claude, while fixing the inbox on phones (keyboard fix round).

**Decision.** While iPhone Safari has the visible screen panned down for the
keyboard, toasts start that much lower (`--pushup-toasts-view-top`, the
visible screen's top, which on the inbox is also the app frame's top), and
the "below the banner" position is recomputed when the visible screen
resizes or moves and when the app frame follows it. Values are written only
when they change. On a laptop and on Android nothing changes.

**Why.** With the keyboard open, a toast was placed 64px from the top of the
whole page, which was above the part the person could see, so they missed
it. The visible screen's top rather than only the frame's: on screens other
than the inbox the frame stays put, and the toast should still land where
the person is looking.

**Where it lives.** `src/components/layout/use-toasts-below-banners.ts`,
`src/components/themed-toaster.tsx`.

**How to undo.** Remove `TOAST_VIEW_TOP_VAR` from both files and the
`visualViewport` listeners from the hook.

## 2026-12-24 · On a phone, the "Tap the ✨" hint hides while you type

**Decided by:** Claude, while fixing the inbox on phones (keyboard fix round).

**Decision.** On phone widths (below `md`) the small "Tap the ✨ to draft a
reply with AI" line under the composer hides while the message box has
focus, and comes back when it loses focus. Laptops and tablets keep it
always. Pure CSS (`group-has-[textarea:focus]`), no state.

**Why.** With the keyboard open the composer block took about 142px of a
short screen, the hint about 30px of it. Hiding it only while typing keeps
it there for people discovering the ✨ button (it's visible every time the
keyboard is closed), rather than removing it from phones altogether.

**Where it lives.** `composer-draft-hint` in
`src/components/inbox/message-composer.tsx`.

**How to undo.** Remove the `max-md:group-has-[textarea:focus]/composer:hidden`
class from the hint.

## 2026-12-24 · The app frame shrinks for a phone keyboard

**Decided by:** Claude, while fixing the inbox on phones (keyboard fix round).

**Decision.** When a phone's on-screen keyboard opens, the pinned app frame
ends right above it, so the chat composer stays visible and the top bar
stays on screen. Android Chrome: the page's viewport setting asks the browser
to shrink the page itself for the keyboard (`interactiveWidget:
"resizes-content"`). iPhone Safari ignores that setting, so there the shell
reads `window.visualViewport` and, only on the inbox and only while the
visible part of the screen is smaller than the page (or panned down), sets
the frame's top and height to it through two CSS variables. Pinch zoom is
left alone, laptops never match, and the variables are written only when
the numbers change (no React state, no re-render per frame). On every other
screen the frame stays pinned to the whole page (corrected the same day,
after review): those screens scroll inside `<main>` and Safari's own panning
already brings the field you tap into view, while moving the frame as well
could leave that field hidden. When the frame goes back to the whole page
while you are typing in a field on another screen, that field is scrolled
back into view; not on the inbox (round 3), where the frame itself keeps the
composer on screen and a scroll could shift an overflow-hidden wrapper. The
inbox counts only while it is actually visible under `<main>` (read from the
shell's own `<main>`).

**Why.** Without it, Android panned the whole page up (top bar and chat
header off the screen) and iPhone Safari put the keyboard over the composer
or pushed the chat header off the top, so you couldn't see what you typed.

**Where it lives.** `viewport` in `src/app/layout.tsx`,
`src/components/layout/use-visual-viewport-frame.ts` (and its unit test),
the frame in `src/app/(dashboard)/dashboard-shell.tsx`. Browser tests: "keeps
the composer on screen and the chat at the newest message when the screen
shrinks" and "leaves the frame alone on a laptop and on screens other than
the inbox" in `e2e/browser/click-through.browser.test.ts` (a shorter window
for Android; a faked `visualViewport` for iPhone; no real keyboard).

**How to undo.** Remove `interactiveWidget` from the viewport, the
`useVisualViewportFrame` call, and go back to `fixed inset-0` on the frame.

## 2026-12-24 · An open chat stays at its newest message when it changes size

**Decided by:** Claude, while fixing the inbox on phones (keyboard fix round).

**Decision.** If you are at the newest message of a chat, or within 80px of
it, you stay there whenever the message area changes size (keyboard opening
or closing, a banner appearing or closing, the window resized) or its
content grows after it was drawn (a photo loading). If you scrolled up to
read older messages, you are left where you were. A chat opened straight
from its link lands on its newest message too, also when its messages
arrive before the contact does.

**Why.** Opening the keyboard shrank the message area and left the newest
messages hidden under the composer, and a chat opened by link sometimes
stopped short of the newest message. 80px is about one short message: close
enough that you were clearly reading the end of the chat.

**Where it lives.** `PIN_SLACK_PX` and the ResizeObserver in
`src/components/inbox/message-thread.tsx`.

**How to undo.** Remove that effect (and `loading`/`threadShown` from the
scroll-to-bottom effect's dependencies).

## 2026-12-24 · Banners above the inbox are one compact strip on phones

**Decided by:** Claude, while fixing the inbox on phones (keyboard fix round).

**Decision.** On phone widths (below `md`), while the inbox is open, each
banner above the page (notifications, account access) is one line that runs
edge to edge under the top bar: icon, a short title, its button and its
close (X). The long text is not shown in the strip at all; it shows in full
on every other screen. The short titles are written to fit a 360px-wide
phone whole ("Notifications off", "Notifications blocked", "Account not
linked", "Permissions didn't load"; the full titles were cut, e.g.
"Notifications are blo…"), and the button drops its icon there for room.
After Try again with notifications still blocked, the strip's short title
turns into a short "Still blocked" (amber, fading in again on every tap), so
the tap visibly answers; the long "Still blocked" line is only in the full
banner (corrected the same day, round 3: before, the strip showed no change
at all). One
exception: on an iPhone in Safari the banner has no button and the
Add-to-Home-Screen steps are the whole message, so the strip shows those
steps (a shorter wording, up to two lines of small text) instead of the
title. Buttons stay 44px tall on phones. No tooltip on the banner box or
its title (a screen reader read the text twice; the title's tooltip was
removed in round 3, since the short titles are whole and the full text is on
every other screen). Every language's short wording is written to fit the
same 360px strip: the iPhone steps are no longer than the English (Spanish
and Portuguese were shortened, they were cut at two lines), and the
Portuguese "Permissions didn't load" is "Permissões falharam" (the longer
wording sat cut next to "Tentar novamente"). In the strip, the button may use
a shorter word than the full banner (`tryAgainShort`): Portuguese "Repetir"
instead of "Tentar novamente", which left "Ainda bloqueados" cut at 360px.

**Why.** On a short phone screen with a banner showing, the chat had only
about 40px left for messages. The title and the button are what matter
while chatting; the long how-to text is still on every other screen. The
first version (same day) also showed the start of the text cut with "…",
which on a phone left a single stray letter ("G…") squeezed beside the
title, so it was dropped after review.

**Where it lives.** the `fill-banner:` variant in `src/app/globals.css`,
`APP_FILL_BANNERS` in `src/components/layout/app-fill.ts`, the banners in
`src/components/notifications/notification-permission-banner.tsx` and
`src/components/layout/account-access-alert.tsx`; the short strings are the
`…TitleShort` and `iosBodyShort` keys in every `messages/*.json`.

**How to undo.** Remove the `fill-banner:` classes and `APP_FILL_BANNERS`.

## 2026-12-24 · A short composer placeholder on narrow windows and touch screens

**Decided by:** Claude, while fixing the inbox on phones (keyboard fix round).

**Decision.** With a mouse and keyboard on a window at least `sm` wide
(640px), the composer says "Type a message... (Shift+Enter for new line)" as
before. Everywhere else it says the same short "Type a message…": a narrow
window, and every touch screen (`pointer: coarse`, phones and tablets) at
any width. (First version, same day: phones said "Type a message" without
the "…" and touch tablets still showed the Shift+Enter hint; made one
wording after review, and the unused `typeMessagePlaceholderTouch` string
was removed.)

**Why.** On a narrow window the long placeholder was cut off mid-word, and
a touch keyboard has no Shift+Enter, so the hint means nothing there.

**Where it lives.** `typeMessagePlaceholderShort` in every `messages/*.json`,
used in `src/components/inbox/message-composer.tsx` (`useMediaQuery` in
`src/hooks/use-media-query.ts`).

**How to undo.** Set `longPlaceholder` in the composer back to `enterSends`.

---

## 2026-12-25 · Card activity, review round 2 (part 4)

**Decided by:** Claude, fixing what the reviewer and tester found.

- *Won, lost and reopened are one line with the move.* A drag to Won used
  to show "moved the card from Replied to Won" and "marked the card won".
  Now it reads **"marked the card won (from Replied)"**, **"marked the card
  lost: Too expensive (from Replied)"** and **"reopened the card and moved
  it from Lost to Replied"**; a stage move that doesn't change won / lost
  stays "moved the card from A to B". One change is one entry, and two
  updates of the card in the same instant by the same actor (same
  transaction) are folded into one before they become lines. Why: the
  status is what matters; the stage it left is the useful extra.
- *A lost reason edit shows old → new* ("changed why it was lost from Too
  expensive to Not the right time"); set for the first time it reads "set
  why it was lost: …", cleared "cleared why it was lost (…)".
- *A contact change names both sides only when the viewer can see them*:
  "linked the card to Asha" (none before), "unlinked the card from Asha",
  and "another contact" for a contact the viewer can't see or that is gone.
- *The WhatsApp day line shows its time once*, under the line ("6
  messages, last reply from Asha" · 4:58 PM), not in the sentence too.
- *"AI reply" shows only on chat-day lines for now* (from
  `messages.ai_generated`): AI replies don't change the card or contact, so
  there is no activity-log entry to label. The `ai` actor kind is ready in
  `audit_log` for when an AI action writes something.
- *Flows are named like automations*: a tag a flow adds or removes reads
  "Automation: <flow name>". Other flow writes (none show on a card today)
  still read "System".
- *Only the write pays for naming the actor*: an automation's or flow's
  ownership reads use the plain system client; only the insert / delete
  goes through the named client (three extra Data API calls: begin, the
  setting, commit).
- *Opening a card doesn't open everything linked to it*: a coaching client
  (or later a call) linked by `deal_id` shows only if the viewer could see
  it anyway (the coaching clients rule from 070: the client they coach, or
  one whose contact they can see). The browser gets only the fields the tab
  shows (a client's goal and weights stay out).
- *Big accounts*: names in a line are looked up by id and the agent
  visibility check runs on the matched rows only, so an agent's card in a
  20,000-contact account opens in milliseconds, not ~1 minute; a later
  page reads chat messages only up to the end of the cursor's day.
- *Filter chips wrap on laptops* so all six show in the card panel; on
  phones they stay one row that scrolls sideways (44px chips).

## 2026-12-24 · Every card has an Activity tab (part 4)

**Decided by:** Monirul (the feature, the filters, who sees it, one chat line
per day); the details below marked *Decided by Claude* are Claude's choices
while building it.

**Decision.** Opening any card (the Opportunity board's enquiry sheet, or a
custom board's deal sheet) shows an **Activity** tab next to Chat / Details:
every action on that card, newest first, grouped by day, with who did it and
when. Filter chips narrow it to All, Stage moves, Edits, Notes, Calls,
Messages. Anyone who can open the card sees it, agents and viewers included;
the Settings activity log stays owner/admin only. Entries are written by
database triggers into `audit_log`, which nobody can edit or delete.

**Where.** Migration `078_card_activity.sql` (`card_activity(deal, filter,
cursor, limit, tz)`, `card_activity_kinds`, `can_view_deal_row`, tag
triggers, actor columns), `src/lib/audit/card-activity.ts` (turns rows into
lines), `src/components/boards/card-activity.tsx` (the tab),
`src/components/coaching/enquiry-detail-sheet.tsx`,
`src/components/pipelines/deal-form.tsx`, `db/tests/card_activity.sql`.

**Details decided by Claude, and why:**

- *Reordering a card inside its own stage is not shown* on the card. It is
  noise in a card's story (dragging one card shifts its neighbours too); it
  stays in the Settings activity log. Undo: drop the `action <> 'reorder'`
  filter in `card_activity`.
- *Automatic actions say "System"*, as the spec says, not "Pushup CRM" as
  the design showed: the spec was the approved wording, and "System" reads
  plainly in every language.
- *Automation steps are named*: the automation engine writes tags, contact
  fields and new cards through a data client that sets `app.actor_kind` /
  `app.actor_label` for that one transaction, so the line reads
  "Automation: Welcome flow". Only automation writes pay for the extra
  transaction. Without a signed-in person, any other write reads "System".
- *"Created from a WhatsApp enquiry"* is inferred: a card created with no
  person behind it that carries a chat id came from WhatsApp; with a person
  it is "by hand"; with an automation it names the automation. Website/API
  and Meta come with part 5 (lead source), which plugs into the same line.
- *Chat lines show only chats the viewer can open*, and contact entries
  (name, phone, tags, contact notes, coaching client) only when the viewer
  can see the contact, so the tab never shows more than the rest of the app.
- *A day is the viewer's own day* (the browser's time zone), so "6 messages
  today" matches the clock on their phone.
- *Filters*: won / lost / reopened count as Stage moves; becoming a coaching
  client counts as an Edit; the card's own notes field counts as Notes.
- *Calls* (part 6) and *lead source* (part 5) are already pluggable: a new
  table needs one line in `card_activity_kinds` and a renderer in
  `card-activity.ts`; no change to the screen.
- *Archive / restore* does not exist yet, and a deleted card cannot be
  opened, so the "deleted" line is ready but is not reachable from a board.
- *Loads when the tab opens*, 50 entries a page with "Show older"; no
  refresh loop (no extra database wake-ups). Reopening the card reloads it.
- *Who can see a card* mirrors the cards rule (`deals_select`) exactly as
  it behaves today, including its known quirk: `deals.assigned_to` holds a
  profile id but the rule compares it to the user id, so an agent sees a
  card through "assigned to" only where those ids happen to match. Not fixed
  here on purpose; fixing the rule should fix both together.

**Undo.** Remove the Activity tab from the two sheets; the function and the
log entries can stay.

## 2026-12-24 · The inbox fills the screen under any banner; toasts stay below banners

**Decided by:** Claude, while fixing the inbox on phones (part 3 fix round).

**Decision.** The inbox no longer sizes itself as `100vh − 3.5rem`. Its root
carries `data-app-fill`; while such a screen is on, `<main>` turns into a
column (`has-[>[data-app-fill]]:flex`) and the inbox takes exactly the room
left under the top bar and any banner above the page (`flex-1 min-h-0`),
edge to edge as before. Under a banner it starts below the banner's own gap
instead of being pulled up over its bottom edge. Every other screen keeps
plain block layout and scrolls inside `<main>` as before. Toasts start 8px
under the lowest banner while one shows (the shell publishes the banner's
bottom edge as `--pushup-banners-bottom`), and under the top bar otherwise.

**Why.** On iPhone Safari and Android Chrome, 100vh is the screen height with
the address bar hidden, so the inbox was taller than the visible screen: the
composer started below the fold and, with the keyboard open, the chat header
went off the top. A banner ("Notifications are blocked") pushed it down
further, on laptops too. The owner wants the composer always visible.
(This change fixed the 100vh and banner part. It did not by itself keep the
composer above an open phone keyboard; that came later the same day, see
"The app frame shrinks for a phone keyboard".) Toasts
had landed on the banner and hidden its close (X) for a few seconds; below
the banner they cover neither the top bar nor the banner's buttons. Bottom
corner toasts were not chosen because they would cover the inbox composer.

**Where it lives.** `src/components/layout/app-fill.ts`,
`src/components/layout/use-toasts-below-banners.ts`,
`src/app/(dashboard)/dashboard-shell.tsx`, `src/components/themed-toaster.tsx`,
the inbox root in `src/app/(dashboard)/inbox/page.tsx` and
`InboxPageSkeleton`. Browser test: "the inbox fits the screen" in
`e2e/browser/click-through.browser.test.ts` (it makes the window shorter; it
opens no on-screen keyboard).

**How to undo.** Remove `data-app-fill`/`APP_FILL_SCREEN` from the inbox and
give it a fixed height again (use `100dvh`, not `100vh`, if so); remove
`belowBanners()` from the toaster offsets to put toasts back at 72px/64px.

## 2026-12-24 · Cards keep the order the team drags them into

**Asked for by:** Monirul (Boards plan, part 3: Drag and drop cards; "All as suggested").

**Decision.** Inside a stage, cards stay in the order people drag them into,
after a reload and for everyone in the account. The order is one number per
card (`deals.position`, smallest at the top), spread 1024 apart, so a move
writes only the moved card: it takes the number halfway between the cards
above and below the drop spot. Every move goes through one database call,
`move_deal`, which works the number out from where those two cards are when
the call arrives (so two people moving cards at once both keep their moves)
and renumbers a stage only when a gap is used up. A card dragged to another
stage lands where it was let go, not at the top.

**Why.** The plan asked for a team-wide order that survives a reload, with
cheap moves (one row) and no lost moves when two people drag at once.

**Where it lives.** `supabase/migrations/076_card_order.sql`,
`src/lib/pipelines/card-order.ts`, `move-card.ts`, `card-move-guard.ts`,
`src/components/boards/card-drag.tsx`, both board views; tests
`db/tests/card_order.sql`, `src/lib/pipelines/card-order.test.ts`, the
"card drag (part 3)" block in `e2e/browser/boards.browser.test.ts`.

**To undo.** Sort the cards by `created_at` again in `columnsOf`
(`card-order.ts`) and `buildEnquiryBoard`; the column can stay.

---

## 2026-12-24 · New cards, and cards moved to another stage some other way, go to the top

**Asked for by:** Monirul ("a new card lands at the top of its stage").
The second half is **Decided by Claude**.

**Decision.** A database trigger gives every new card the top place in its
stage, wherever it was made (deal form, Add card, a WhatsApp chat, the public
API, imports, automations). A card whose stage changes by anything other than
a drag (the deal form, the WhatsApp reply that moves New to Replied, Make
client from a card's menu, a card's "Move to" menu) also goes to the top of
its new stage. A card dragged onto Won that then goes through Make client
lands where it was dropped, like any drag (the board moves it back to the
drop spot once the client is made).

**Why.** A trigger can't be forgotten by a new code path. The top is where
people look for what just happened, and it matches where new cards go.

**Where it lives.** `place_deal_in_stage` in `076_card_order.sql`.

**To undo.** For moves made another way: in `place_deal_in_stage`, return
early on UPDATE and the card keeps its old number (it then lands wherever
that number falls in the new stage).

---

## 2026-12-24 · The Opportunity board no longer sorts itself by waiting time

**Decided by:** Claude (follows from "drag a card up or down and it stays there").

**Decision.** The Opportunity board used to sort each stage by who has waited
longest for a reply. It now shows the team's own order like every other
board. Migration 076 seeded that order once from the old sort, so nothing
moved on the day it went live; the waiting badges are unchanged.

**Why.** A board that re-sorts itself would undo every drag a moment later.

**Where it lives.** `buildEnquiryBoard` in `src/lib/coaching/enquiry-board.ts`;
the seeding in `backfill_deal_positions` (076).

**To undo.** Put the old `WAIT_ORDER` sort back in `buildEnquiryBoard` (it is in
git history); dragging up and down would then only stick on other boards.

---

## 2026-12-24 · Every board drags cards the same way: hold on a phone, keyboard everywhere

**Asked for by:** Monirul (part 3 plan).

**Decision.** On every board a card starts dragging after a 5px mouse move,
or after pressing and holding it for a quarter of a second on a phone (a
quick swipe still scrolls the board, a short tap still opens the card, and
the board scrolls sideways when the card nears an edge). With a keyboard:
focus a card, Space picks it up, the up and down arrows move it one place
inside its stage (never out of it: up on the top card does nothing), left
and right move it into the stage next to it at the same height on the
screen, Space drops it, Escape or Tab puts it back (so Tab never carries
the focus away while a card is still held). Enter still opens the card. If
the board goes away while a card is held (a click on a menu link or another
board's tab), the move is dropped silently and nothing is saved.
Each card is one tab stop: its own button (the card's name on Opportunity)
is the keyboard handle; there is no focusable wrapper around it. Other
boards used to start a drag the moment a finger moved, which made them
hard to scroll on a phone.

**Why the keyboard rules (decided by Claude).** dnd-kit's stock arrow keys
also aim at the stages' drop areas, so the up arrow on a stage's top card
could jump the card to another stage by accident. Space only, not Enter, so
that Enter keeps opening the card like any button; one tab stop so screen
readers don't meet a button inside a button.

**Where it lives.** `src/components/boards/card-drag.tsx` (the arrow keys:
`keyboardCoordinates`, worked out by `keyboardStep` in
`src/lib/pipelines/card-order.ts`; the handle: `useCardActivator`), the
sensors in `column-drag.tsx` (`BoardMouseSensor`, `BoardTouchSensor`,
`COLUMN_TOUCH_START`), and the keyboard sensor in
`src/lib/dnd/board-keyboard-sensor.ts` (`BoardKeyboardSensor`: it listens
for the arrow keys from the moment a card is picked up; dnd-kit's own
sensor only starts a moment later, and an arrow pressed straight after
Space could be lost).

**To undo.** Change `COLUMN_TOUCH_START` (it is shared with column dragging).
For dnd-kit's stock arrow keys, pass `sortableKeyboardCoordinates` as the
keyboard sensor's `coordinateGetter`; to let Enter pick a card up too, drop
`CARD_KEYBOARD_CODES`.

---

## 2026-12-24 · Grab hand for people who can drag cards, plain arrow for viewers

**Asked for by:** Monirul (part 3 plan: "the normal arrow cursor for them and
the grab hand for everyone else").

**Decision.** Owners, admins and agents see the open hand on a card (closed
while dragging); viewers, who can only open cards, see the plain arrow. This
is the one place the "hand cursor on everything clickable" rule gives way,
as the plan asked. The buttons inside a card (its name, its menu) keep the
pointing hand. The browser tests' hand-cursor checks allow the grab hand
only on a draggable card's own main button (`data-card-main`), so any other
control inside a card that loses the pointing hand still fails them.

**Where it lives.** `cardCursor` in `card-drag.tsx`.

**To undo.** Make `cardCursor(false)` return `cursor-pointer`.

---

## 2026-12-24 · While a card is dragged: a dashed empty spot where it lands, a solid lifted copy that keeps clear of the stage header

**Decided by:** Claude (from the tester's and reviewer's screenshots of part 3).

**Decision.** On both boards, while a card is dragged, its place in the
list is an empty dashed outline the card's size, in the primary colour on
a light primary tint, with no text, so it reads clearly in the dark and
the light theme. The card itself follows the pointer as a solid copy (no
see-through, so no doubled names or amounts) with a deep shadow and a thin
primary ring. The copy never rises above the top of the stage's card list,
so the stage's name, total and hint stay readable when a card is dragged
to the top; where the card lands still follows the pointer. Held with the
keyboard, the copy gets a wide primary ring set off from the card (wider
than the normal focus ring), so a keyboard user can always see which card
they are carrying. (Before: the card's own place showed the card faded to
35%, under a slightly see-through copy that could cover the stage header,
and a card held with the keyboard looked almost the same as a focused one.)

**Where it lives.** `SortableCard`, `CardOverlay` and `keepBelowStageHeader`
in `src/components/boards/card-drag.tsx`; the lists carry
`data-card-stage-list` in `coaching/enquiry-board.tsx` and
`pipelines/pipeline-board.tsx`.

**To undo.** In `SortableCard`, drop the placeholder and put back
`opacity: isDragging ? 0.35 : 1`; remove `modifiers` from the boards'
`DragOverlay`; render the cards in the overlay without `CardOverlay`.

---

## 2026-12-24 · View-only roles don't see the board's change actions

**Asked for by:** Monirul (standing rule: a role without access doesn't see
the action).

**Decision.** On every board, someone who can't move cards (a viewer; the
same right the card drag checks) no longer sees "Add card" under each
column, the "Drag a card to move it to another stage" half of the line
under "Boards", or "Drop a card here" in an empty column (it reads "Nothing
here", as on the Opportunity board). Their cards don't select text when
pressed and dragged either. Everything they can do, opening a card, is the
same.

**Where it lives.** `BoardsHeader` in `src/components/boards/board-tabs.tsx`
(`Boards.subtitleViewOnly`), `StageColumn` in
`src/components/pipelines/pipeline-board.tsx` (`Pipelines.board.emptyColumn`),
the view-only branch of `SortableCard` in `card-drag.tsx`.

**To undo.** Show the column button and the full line whatever the role
(drop the `canDrag` / `canMoveCards` checks).

---

## 2026-12-24 · Toasts sit under the top bar; the app frame never scrolls

**Decided by:** Claude.

**Decision.** Pop-up messages (toasts) appear just under the app's top bar,
on the right on a laptop and across the top on a phone, so they never cover
the theme button or the user's name. The app frame (menu, top bar, page) is
pinned to the visible screen and can't be scrolled itself, only the page
area under the top bar scrolls. On a phone the browser test found the top
bar 32px off the top of the screen after a card was scrolled into view:
the page itself had become scrollable, and bringing the card to the middle
of the screen scrolled it. On a real phone the same happens (100vh is
taller than the visible screen while the address bar shows).

**Where it lives.** `TOAST_OFFSET` / `TOAST_MOBILE_OFFSET` in
`src/components/themed-toaster.tsx`; the frame's `fixed inset-0
overflow-clip` in `src/app/(dashboard)/dashboard-shell.tsx` (and
`ShellSkeleton`).

**To undo.** Remove `offset` and `mobileOffset` from the Toaster; put back
`h-screen overflow-hidden` on the frame.

---

## 2026-12-24 · A move inside a stage is logged as "Reordered", and isn't counted as work on the card

**Decided by:** Claude.

**Decision.** The activity log gets one entry per move. A move to another
stage is the usual "Changed" entry with the stage from and to (and the
status on the Opportunity board). A move up or down inside a stage is a new
"Reordered" entry naming the stage it stayed in, so it never reads as a
stage change. The number itself is never shown, and renumbering a stage
writes nothing. A move inside a stage doesn't change the card's "last
updated" time, because that time feeds "idle deals" on the Dashboard.

**Where it lives.** `audit_deal_reorder` and the `audit_deals` /
`set_updated_at` triggers in `076_card_order.sql`; `ACTIVITY_ACTIONS` in
`src/lib/audit/activity.ts`.

**To undo.** Drop the `audit_deal_reorder` trigger (moves inside a stage
would then not be logged at all).

---

## 2026-12-24 · Boards pick up teammates' changes every minute while someone is using them

**Decided by:** Claude.

**Decision.** Every board (Opportunity and the others) reloads its cards
every minute while the tab is visible and someone is using the page, so
teammates' moves show without a manual reload. After five minutes with no
input (no pointer, key, touch, wheel or scroll) the reloads stop; the next
input, or the tab coming back into view, starts them again with one reload
at once. Nothing runs while the tab is hidden. (Before, other boards
reloaded every minute while visible, and the Opportunity board every minute
even when hidden; coming back to a tab reloaded twice, once for the focus
and once for the visibility change. Now one reload.) The Opportunity
cards' waiting times keep ticking on the screen's own clock, with no
database call. The Boards page's tab names and open counts follow the same
rule (before, they reloaded every minute and on every window focus, even
with nobody at the screen). Three other screens that polled the database
on a plain timer now use the same idle rule with their own pace: the
Clients list (every two minutes; before, every two minutes even when
hidden), the Check-ins count in the menu (every two minutes; it is on
every screen, and before it asked even when hidden) and the Dashboard
figures (every minute; before, every minute while visible, even with
nobody at the screen; its "updated … ago" clock still ticks without the
database). After a drop, if the database placed the card somewhere
other than the screen guessed (a teammate moved cards there meanwhile),
the board reloads at once. A failed move puts the card back with a toast.

**Why.** "Two people moving at once both keep their moves" should also be
visible to both of them. The owner's rule is no always-on database: a board
left open on a screen nobody touches must not keep Aurora awake, so the
database can pause when nobody is looking.

**Where it lives.** `src/lib/boards/idle-refresh.ts` (`BOARD_REFRESH_MS`,
`BOARD_IDLE_AFTER_MS`), used through `src/hooks/use-idle-refresh.ts` in
`src/components/boards/pipeline-board-view.tsx`,
`opportunity-board-view.tsx`, `src/app/(dashboard)/boards/page.tsx`,
`src/app/(dashboard)/clients/page.tsx`,
`src/app/(dashboard)/dashboard/page.tsx` and
`src/hooks/use-checkins-to-review.ts`. Left as they were: Broadcasts
(polls only while a broadcast is sending and the tab is visible), the
WhatsApp connect screen (polls only while a QR or connection is pending),
and the presence heartbeat (`src/components/presence/presence-heartbeat.tsx`,
every 30 seconds while any tab is open, hidden or not). The heartbeat keeps
the database awake while a tab is open; stopping it when idle would show
idle teammates as offline instead of away, which is a presence decision
left for the owner.

**To undo.** Raise `BOARD_IDLE_AFTER_MS` to keep reloading longer, or remove
the `useIdleRefresh` calls; cards then refresh on reload only (for the
Clients list, the Check-ins count and the Dashboard, put back their
`setInterval`).

---

## 2026-12-24 · New accounts start on Indian rupees; existing accounts keep theirs

**Asked for by:** Monirul (Boards plan, part 2: Currency).

**Decision.** `accounts.default_currency` now defaults to INR (it was USD).
No existing account is changed: a coach who chose dollars or euros keeps
them. The app's own fallback (`DEFAULT_CURRENCY`, used only before an
account's currency is known) is INR too, and rupees are listed first in
every currency picker.

**Why.** Pushup's coaches are mostly in India. Changing existing accounts
would silently relabel amounts people typed in another currency.

**Where it lives.** `supabase/migrations/075_default_currency_inr.sql`,
`src/lib/currency.ts`, test `db/tests/default_currency.sql`.

**To undo.** A new migration setting the column default back to 'USD', and
`DEFAULT_CURRENCY = "USD"`.

## 2026-12-24 · A card added without a currency takes its account's

**Decided by:** Claude, while building part 2 (Currency).

**Decision.** `deals.currency` no longer has its own default ('USD' since
the first migration). A database trigger fills a missing currency from the
card's account when the card is created. A currency given on creation is
kept. Cards already saved are not touched.

**Why.** WhatsApp enquiry cards and Add enquiry are opened without a
currency, so they were stamped USD even in rupee accounts. Copying the
account's default into the column default can't work (a column default
can't look up another table).

**Where it lives.** `fill_deal_currency()` and trigger `deals_fill_currency`
in migration 075.

**To undo.** Drop the trigger and set the column default again.

## 2026-12-24 · One currency per account, but a deal keeps the currency it was saved in

**Asked for by:** Monirul (Boards plan, part 2).

**Decision.** Totals (board columns, the board summary, the Dashboard) are
always in the account's currency. A single deal saved earlier in another
currency still shows its own symbol on its card, in the contact's deal list
and in the inbox sidebar. A deal with no saved currency, or an amount of 0,
shows in the account's currency (old enquiry cards were stamped USD at 0
whatever the account used, and a 0 carries no real currency choice). The
deal form still lets someone pick a currency for one deal; it starts on the
account's.

**Why.** Matches the approved plan without relabelling money people already
entered.

**Where it lives.** `dealCurrency()` in `src/lib/currency.ts`, used by
`deal-card.tsx`, `deal-form.tsx`, `contact-detail-view.tsx`,
`contact-sidebar.tsx`.

## 2026-12-24 · Changing the account currency moves deals still in the old currency

**Decided by:** Claude, after review of part 2 (Currency). Monirul can
change this.

**Decision.** When an owner or admin changes the account currency in
Settings > Deals, every deal of that account whose currency is the old
account currency, or that has none, is relabelled to the new currency in
the same step. A deal deliberately saved in a different currency keeps its
own (an EUR deal in a USD account stays EUR when the account moves to INR).
Amounts are **not** converted: a $1,000 deal becomes ₹1,000; only the label
changes. Before saving, Settings shows a line under the picker: "Deals in
US Dollar will show in Indian Rupee. Amounts aren't converted."

**Why.** Every account made before migration 075 started on USD (the old
default), so the deals saved from the deal form hold 'USD'. Without this, a
coach who switches to rupees would keep seeing $ on those cards, and the
totals (always in the account currency) would add them up under ₹. In
practice those deals were typed in the coach's own money with the wrong
label. Converting with an exchange rate would change numbers people typed.

**Where it lives.** `set_account_currency(p_account_id, p_currency)` in
migration 075 (admin and up, same rule as before; each relabelled deal and
the account change go to the audit log), called by
`src/components/settings/deals-settings.tsx`. Test:
`db/tests/default_currency.sql`, browser block "currency (part 2)".

**To undo.** Remove the deals UPDATE from `set_account_currency` (the
account still switches; deals keep their saved label).

## 2026-12-24 · The money icon follows the currency; currencies without one show their symbol as text

**Asked for by:** Monirul (Boards plan, part 2).

**Decision.** The little money icon (deal form's value box, a contact's deal
rows, the inbox sidebar's Deals heading, the board summary's value tile, the
Dashboard's open deal value tile) is ₹ for INR, € for EUR, £ for GBP, ¥ for
JPY and CNY, and $ for dollar currencies (USD, CAD, AUD, NZD, SGD, HKD) and
the pesos that write "$" (MXN, COP). Currencies with no drawn icon (AED
dirham, ZAR rand, NGN naira, BRL real...) show their symbol as text in the
same spot at the same height; the deal form's value box leaves more room
for it. The Settings picker shows each choice as "₹ Indian Rupee", the deal
form's picker as "₹ INR".

**Why.** A dollar icon next to a rupee amount reads as wrong. Drawing a new
icon per currency isn't worth it when the symbol itself is clear.

**Where it lives.** `src/components/ui/currency-icon.tsx`.

## 2026-12-24 · Indian grouping for rupees, the usual grouping for everything else

**Asked for by:** Monirul (Boards plan, part 2).

**Decision.** Rupee amounts use Indian grouping (₹1,20,000; ₹1,23,45,678).
Every other currency uses the usual 1,234,567 grouping ($120,000, €120,000),
whatever language the browser is set to, so an account reads the same on
every device.

**Why.** A fixed format keeps the same number looking the same for the
whole team.

**Where it lives.** `formatCurrency` in `src/lib/currency.ts`.

## 2026-12-24 · Shortened rupee totals count lakhs and crores

**Decided by:** Claude, while building part 2 (Currency). Monirul can change
this.

**Decision.** Where a money total is shortened (the Dashboard's Sales row
shortens amounts of a million and up), rupees are counted in lakhs and
crores: ₹12.0L, ₹2.5Cr.
Before this, main shortened every currency the international way, so the
same amounts read ₹1.2M and ₹25.0M. Other currencies keep k/M ($1.2M).

**Why.** That is how Indian coaches read money: "12 lakh" and "2.5 crore"
are the everyday words, while "1.2M rupees" has to be converted in their
head.

**Where it lives.** `formatCurrencyShort` in `src/lib/currency.ts`.

**To undo.** Drop the INR branch in `formatCurrencyShort` so rupees use the
same k/M shortening as everything else.

## 2026-12-24 · Owners and admins move stages by dragging them on the board

**Asked for by:** Monirul (approved after the clickable "Drag stages" demo).

**Decision.** On every board, the Opportunity board included, an owner or an
admin can drag a stage column to a new place right on the board; there is no
need to open Edit board or Edit stages. Agents and viewers see the board as
before: no grab cursor, no grip, nothing to drag at column level, and their
card dragging is unchanged.

**Why.** Reordering stages is a quick, visual change; a trip to a settings
sheet for it was the friction Monirul pointed at. Owners and admins are the roles
that could already change stages (Edit board / Edit stages use
`useCan("edit-settings")`, and the database's `pipeline_stages_modify` rule
is admin and up), so the same people get the faster way.

**Where it lives.** `src/components/boards/column-drag.tsx` (the drag),
`src/components/boards/use-stage-reorder.ts` (save, toast, Undo),
`src/components/coaching/enquiry-board.tsx`,
`src/components/pipelines/pipeline-board.tsx`.

**To switch back.** Pass `canMove: false` in `columnMove` from
`opportunity-board-view.tsx` and `pipeline-board-view.tsx`.

## 2026-12-24 · Grab a stage anywhere on its column, except its cards and buttons

**Asked for by:** Monirul ("I should be able to drag from anywhere of the
box").

**Decision.** On a laptop a column is grabbed anywhere in its box: header,
hint, empty space, padding, the "Drop a card here" area. A press on a card
still drags the card (to another stage), and a press on a button or link
inside the column (Add card, a card's menu) still just clicks it. The drag
starts after a 5px move, so plain clicks keep working. While dragging, a
tilted copy of the column follows the pointer, the original fades, an accent
line shows the side it will land on, the board scrolls by itself near its
edges, and the hand cursor stays closed.

**Why.** Grabbing only by the name was the problem in the first demo. Cards
keep their own drag because moving a card between stages is the board's
everyday action; buttons stay buttons so nothing that used to be a click
turns into an accidental move.

**Where it lives.** `src/components/boards/column-drag.tsx` (`startsOnControl`,
the sensors, `dropTargetAt` in `src/lib/pipelines/stage-order.ts`).

## 2026-12-24 · Phones: press and hold a stage, then drag; no arrow buttons

**Asked for by:** Monirul ("those buttons should not be there. It should be
same the dragging").

**Decision.** On a phone a column moves the same way as on a laptop: press
and hold it for a quarter of a second (it sinks a little and the phone buzzes
where it can), then drag. A quick swipe still scrolls the board sideways.
There are no move-left / move-right buttons on the board. Keyboard users get
a handle in each column header, unseen until it has the focus: Space picks the
stage up, the arrow keys move it, Space drops it, Escape puts it back, and a
screen reader hears each step in plain words.

**Why.** Monirul found the arrow buttons ugly and wanted one way of moving stages
everywhere. The hold is what tells a move from a scroll, the same rule the
Opportunity board's cards already use. The hidden keyboard handle keeps the
board usable without a mouse without adding a button to tap.

**Where it lives.** `src/components/boards/column-drag.tsx` (`COLUMN_TOUCH_START`,
`ColumnHandle`).

## 2026-12-24 · A stage move saves at once for everyone, with Undo

**Decided by:** Claude, building the approved demo.

**Decision.** Dropping a stage shows the new order straight away and saves it
for the whole team in one call (`reorder_pipeline_stages`, migration 074).
A toast says "<Stage> now sits after <Other stage>. Saved for everyone." (or
"<Stage> is now first.") with Undo, which puts the old order back and saves
that. If the save fails, the board goes back as it was and says so; if
someone added or deleted a stage meanwhile, the board reloads. The call only
changes positions, never names or colours, and is refused for agents and
viewers and for a list that doesn't hold each of the board's stages once.

**Why.** Stage order is shared by the whole team, so there is nothing to
"save" separately; Undo covers a drop in the wrong place. One call instead of
one write per stage, because each database call is slow (Data API). Writing
only positions means a rename someone makes at the same moment isn't undone.

**Where it lives.** `supabase/migrations/074_reorder_board_stages.sql`,
`src/lib/pipelines/reorder-stages.ts`, `src/components/boards/use-stage-reorder.ts`.
Tested in `db/tests/stage_reorder.sql`.

**Quick moves, Undo and refreshes** (added after review). Moves made one
after another are saved one after another, so the team always ends up with
the last order on screen. If a save fails, the moves made after it are
dropped and the board goes back to the last order that was saved, with the
error shown. Undo belongs to the latest move only: a new move takes the
previous toast away, and an Undo that no longer matches the board does
nothing. The board's 1-minute and on-focus refresh never puts an older
stage order back over a move made while it was loading. Edit stages and
Edit board load the saved order when they open, so their Save can't undo a
drag. Letting go of a column more than 80px above or below the board puts
it back where it was.

## 2026-12-24 · Every stage can move, New, Won and Lost too

**Asked for by:** Monirul (the demo moves New after Replied).
**Replaces:** the Edit stages rule that New always came first and Won and Lost
always last.

**Decision.** Any stage can be moved anywhere, on the board and with the
arrows in the Edit stages sheet. New, Won and Lost still can't be deleted
(they show a lock). The board shows columns in the order they are saved in,
nothing is pinned. A stage added in Edit stages goes before Won and Lost when
they end the board, otherwise at the end.

**Why.** Everything the board does goes by a stage's key, never by its place:
new WhatsApp chats land in the stage keyed `new` (`open_enquiry_for_contact`,
migration 069), Won makes a client and Lost asks why by key, the dashboard
counts calls booked by key, and automations name a stage by id. We checked
`src/`, the migrations and the MCP server: nothing picks "the first stage" by
position on the Opportunity board. So moving New, Won or Lost changes only
what people see.

**Where it lives.** `src/lib/coaching/enquiry-stages.ts` (`orderStages`,
`canMove`, `addStage`), `src/components/coaching/enquiry-stages-sheet.tsx`.

## 2026-12-24 · On other boards, "Add card" starts in the first column

**Decided by:** Claude (checked while building stage dragging).

**Decision.** On boards other than Opportunity, the header's "Add card" opens
the card form with the leftmost column picked (each column's own "+ Add card"
picks that column). That stays as it is after columns move: whatever column
is first is where a new card starts, and the form lets you pick another.

**Why.** These boards have no "new" stage of their own; the leftmost column is
the natural start, and following the order the coach chose is what they would
expect. No automation, webhook or database function puts cards on these
boards by position.

**Where it lives.** `src/components/boards/pipeline-board-view.tsx`
(`handleAddDeal`), `src/components/pipelines/deal-form.tsx`.

## 2026-12-24 · Everything on a board is a "card"

**Decided by:** Claude, finishing Boards part 1 (follows "Add card" in the
approved design).

**Decision.** On every board, what a coach adds, opens, moves and deletes
is a "card", in all four languages: "Add card" and "Edit card" (dialog
titles and buttons), "Drop a card here", "No cards yet", "Card added",
"Delete card", "Could not load this board". The Opportunity board's add
dialog is "Add card" too, not "Add an enquiry". "Deal" stays only where it
names a number or a setting: "Total Deals", "Avg Deal Size", "Pipeline
value", the dashboard's "open deals" and Settings › Deals & currency. The
Opportunity board's Edit stages sheet still counts "enquiries" ("Move its 1
enquiry to"); that sheet is about the people waiting there.

**Why.** The header button already says "Add card" on every board. Opening
a dialog titled "Add Deal" or "Add an enquiry" from it, or seeing "Drop a
deal here" under it, mixed three words for one thing.

**Where it lives.** `messages/*.json` (`Pipelines.page`, `Pipelines.board`,
`Pipelines.form`, `Pipelines.settings`, `Coaching.enquiries`).

**To switch back.** Change those message texts back; no code depends on
them.

## 2026-12-24 · Pipelines are called Boards

**Asked for by:** Monirul ("rename Pipelines to Boards", "Add board").

**Decision.** Everywhere a coach reads it, "Pipeline(s)" is now "Board(s)":
the menu, the page title, "Add board", "Edit board", the dashboard card, the
automation builder and the Deals & currency settings, in all four languages.
"Pipeline value" stays as the name of the money number (dashboard tile and
board totals), because it is the usual sales term for "value of open deals".
The database tables keep their names (`pipelines`, `pipeline_stages`).

**Why.** Coaches think of these as boards of cards, not sales pipelines, and
the Opportunity board isn't a "pipeline" to them at all.

**Where it lives.** `messages/*.json` (`Sidebar`, `Header`, `Boards`,
`Pipelines.*`), `src/components/layout/sidebar.tsx`.

**To switch back.** Change the message texts back; no code depends on them.

## 2026-12-24 · One Boards screen, Opportunity first; old links redirect

**Asked for by:** Monirul (Boards plan, part 1).

**Decision.** `/boards` replaces the Enquiries and Pipelines screens. Tabs
across the top: the Opportunity board first (what Enquiries was), then each
other board, oldest first, then "Add board" (owners and admins only). Each
tab shows its open cards. The open board is in the URL
(`/boards?board=<id>`; no `board` = Opportunity), so links and refresh keep
the tab; a link to a deleted board opens Opportunity. The Opportunity tab
shows exactly what Enquiries showed; other tabs show what Pipelines showed
for that board. `/enquiries` and `/pipelines` redirect (307) to `/boards`
with their query string. The menu's Sales group is Boards, Contacts.

**Why.** Two screens for the same kind of thing made coaches hunt for their
cards; one screen with tabs puts every board one tap away.

**Where it lives.** `src/app/(dashboard)/boards/page.tsx`,
`src/components/boards/`, `src/lib/pipelines/boards.ts`, the redirects in
`next.config.ts` (the old `enquiries/` and `pipelines/` pages are gone:
the redirects run before any page would).

**Tab names.** The Opportunity tab shows its name in the coach's language
(Oportunidad, 기회, Oportunidade) while the board still has the app's default
name ("Opportunity", or the old "Enquiries"); a name the coach chose shows as
they wrote it. Tab counts come from one database call
(`board_open_counts`), under the same row-level security as the boards, so an
agent's counts are only the cards they can open.

**Header buttons.** Every board's main button is "Add card", as in the
design; Opportunity also has "Edit stages", other boards "Edit board".

**Viewers.** Viewers see the Opportunity board read-only.
`ensure_enquiries_pipeline` gives any member the board's id; only making the
board (first use) needs agent or above. A Viewer on an account whose board
isn't made yet sees the default columns, empty.

**To switch back.** Restore the two pages from git history and drop the
redirects.

## 2026-12-24 · Existing "Enquiries" boards are renamed "Opportunity"

**Asked for by:** Monirul (enquiry board's default name "Opportunity").

**Decision.** Migration 073 makes new accounts' enquiries board as
"Opportunity" and renames existing ones still called "Enquiries". A board the
coach already renamed keeps their name.

**Why.** Everyone who never touched the name gets the new one; nobody loses a
name they chose. The app finds this board by `is_enquiries`, never by name,
so the rename changes only what people see.

**Where it lives.** `supabase/migrations/073_boards_opportunity.sql`,
`db/tests/boards_opportunity.sql`.

**To switch back.** A new migration putting 'Enquiries' back in
`ensure_enquiries_pipeline` (and renaming boards still called
"Opportunity").

## 2026-12-24 · New accounts no longer get a "Sales Pipeline" board

**Decided by:** Claude, building Boards (agreed in the plan).

**Decision.** The old Pipelines screen made a "Sales Pipeline" board with five
stages the first time an account opened it. The Boards screen does not: a new
account sees the Opportunity board and "Add board". Accounts that already
have that board keep it.

**Why.** The Opportunity board always exists, so a new coach is never looking
at an empty screen, and an unasked-for second board just confused people
("which one do I use?").

**Where it lives.** `src/app/(dashboard)/boards/page.tsx` (no seeding).

**To switch back.** Seed a board in `loadBoards` when the account has only
the Opportunity board.

## 2026-12-24 · "Add board" starts from a template

**Asked for by:** Monirul (Boards plan, approved design "Add board").

**Decision.** "Add board" asks for a name and a starting template, then shows
the stages to rename, remove, add to and reorder by dragging:
- **Sales:** New, Contacted, Call booked, Proposal sent, Won, Lost
- **Renewals:** Due soon, Reminded, Renewed, Not renewing
- **Blank:** two stages, To do and Done ("Start with two stages and add your
  own", as in the design)

Stage names come out in the coach's language. Every stage needs a name and
no two can share one. Stages reorder by mouse or keyboard (focus a handle,
Space, arrow keys, Space). If saving the stages fails, the half-made board is
removed again and the dialog stays open. A note says card values use the account's currency
(Settings › Deals & currency); boards don't have a currency of their own.

**Why.** Most new boards are sales or renewals; starting from the right
stages saves typing, and the list stays fully editable for anything else.

**Where it lives.** `src/components/boards/add-board-dialog.tsx`,
`src/lib/pipelines/board-templates.ts`.

**To switch back.** Edit `BOARD_TEMPLATES`.

## 2026-12-23 · Dashboard Sales row: what each number counts

**Asked for by:** Monirul ("just below that, create a section where you will
show number of leads, ... close deal, and pipeline value, and on deals, and
how many appointments are booked"). How each number is counted was decided
by Claude while building it.

**Decision.** A "Sales" row sits right under the messaging tiles (Waiting
for a reply, Unassigned, ...) on the Dashboard, with five tiles. Every tile
follows the Today / 7 / 30 / 90 days switch at the top:

- **Leads:** enquiry cards opened in the period (one per new enquiry, as the
  Enquiries board makes them). An account with no Enquiries board counts new
  contacts instead. The small badge compares with the period before.
- **Closed deals:** deals marked Won in the period, on any board, with their
  total value ("₹26,998 won"). Lost deals count nowhere.
- **Pipeline value:** the value of every deal that is open right now, on any
  board, with "+₹… added" for deals opened in the period.
- **Open deals:** deals open right now, with "N new" opened in the period.
- **Calls booked:** cards moved into the Enquiries board's "Call booked"
  stage in the period. If the board has no such stage, the tile says "No
  Call booked stage yet".

**Why.**
- Pipeline value and open deals are "right now" numbers because a pipeline
  is what is open today; a pipeline value "for last 7 days" has no clear
  meaning. The "added in the period" line is what changes with the switch.
- The CRM has no calendar or appointments table, and coaches mark a booked
  call by moving the card to "Call booked". So that move is the booking. A
  new `deals.call_booked_at` column, stamped by a database trigger whenever a
  card enters that stage, makes it countable by date. Cards already in "Call
  booked" when this shipped got their last-updated time as the booking time;
  older moves were never recorded, so the first weeks undercount a little.
  Moving a card back into "Call booked" stamps the newer time.
- Leads come from the Enquiries board because that is where a new enquiry
  lands (one card each, even for a returning contact), which matches what a
  coach means by a lead better than "new chats".

**Who sees what.** Owners, admins and viewers see the whole account. An agent
counts only the deals they can open on the Pipelines screen (deals they
created or are assigned, and deals on contacts they have: their chats, their
coaching clients, contacts they added). The Dashboard's older deal numbers
(Deals won, the pipeline card) used a narrower rule for agents (only deals
they created or were assigned) and now use this same rule, so the Sales row
and the tiles under it never disagree.

**Speed and cost.** The numbers come from the same single database call the
Dashboard already makes (`dashboard_overview`), so there is no extra round
trip and no extra AWS cost. No new indexes: the counts read the account's
deals once through the existing account index.

**Phones.** Two tiles a row, Calls booked across the bottom, every tile at
least 44px to tap. A pipeline value of a million or more shows short
(₹1.2M) so it fits a phone-width tile; hovering shows the exact figure.

**Where it lives.** `supabase/migrations/071_dashboard_sales.sql` (column,
trigger, the `sales` block in `dashboard_overview`),
`src/components/dashboard/sales-row.tsx`, tests in
`db/tests/dashboard_sales.sql` and
`e2e/browser/dashboard-sales.browser.test.ts`.

**To switch it back.** Remove `<SalesRow>` from
`src/app/(dashboard)/dashboard/page.tsx`. The column and trigger are
harmless to keep.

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

---

## 2026-12-23 · Built for phones first, desktop left as it is

**Decided by:** Monirul ("this will be mostly used in phone… Do not change
anything for the PC version").

**Decision.** On screens narrower than 768px, everything you tap is at
least 44x44 CSS pixels: buttons, links, tabs, menu items, form fields,
switches, checkboxes and list rows. Text in those controls goes up a step
(15–16px). Small icons that can't grow, such as the "how is this
calculated" info marks, get an invisible tap area around them instead. All
of this uses Tailwind's `max-md:` prefix (or a `max-width: 767px` media
query), so the desktop layout at 768px and wider is unchanged.

**Why.** 44px is the size Apple and Google recommend for a fingertip.
Before this, most controls were 28–32px tall on a phone and needed a
precise tap. 768px matches the breakpoint the rest of the app already uses
for phone layouts.

**Where it lives.** The shared controls in `src/components/ui/` (Button,
Input, Select, DropdownMenu, Tabs, Checkbox, Switch, RadioGroup), a
phone-only minimum height for native fields in `src/app/globals.css`, and
`max-md:` classes on screens that set their own sizes. The browser test
`e2e/browser/click-through.browser.test.ts` ("on a phone") opens every
screen at 390x844 and writes the list of anything still under 44px to
`phone-taps.md`.

---

## 2026-12-23 · No scroll bar under rows of tabs or chips on phones

**Decided by:** Monirul (the Check-ins tabs showed a scroll bar).

**Decision.** Rows you swipe sideways on a phone (Check-ins tabs, Clients
filters, client profile tabs, the enquiry and pipeline boards; settings
sections already had none) still scroll, but show no scroll bar. Desktop keeps its scroll bars.

**Why.** On a phone the bar adds clutter and you swipe anyway.

**Where it lives.** The `scrollbar-none` utility in `src/app/globals.css`,
used as `max-md:scrollbar-none`.

---

## 2026-12-23 · Tap anywhere on a contact to add them as a client

**Decided by:** Monirul ("tapping on the number does not add it").

**Decision.** In Add client, each contact is one big button: tapping the
name, the number or the Choose label all pick that contact. This applies on
desktop too (the row looks the same there, it just reacts to a click
anywhere on it).

**Why.** People tap the name or number, not the small button at the end.

**Where it lives.** `src/components/coaching/contact-picker-dialog.tsx`.

---

## 2026-12-23 · Cards that open as a whole are measured as a whole

**Decided by:** Claude, while building the phone sizes.

**Decision.** When a whole card or row is the thing you tap (an enquiry
card, a client row), it carries `data-tap-surface`, and the phone tap test
measures the card rather than the small text link inside it.

**Why.** The real tap area is the card, so it shouldn't be listed as too
small.

**Where it lives.** `data-tap-surface` in `enquiry-card.tsx` and the
Clients list; the check in the phone browser test.

---

## 2026-12-23 · Chat header on phones shows the name, not the round initial

**Decided by:** Claude, while building the phone sizes.

**Decision.** On phones the open chat's header hides the round initial next
to the contact's name. Desktop keeps it.

**Why.** With fingertip-sized back, refresh, status and assign buttons, the
initial pushed the name to "Riya Sha…". The name matters more; the chat list
already shows the initial.

**Where it lives.** `src/components/inbox/message-thread.tsx` (`max-md:hidden`
on the avatar).

---

## 2026-12-24 · Notifications are always on

**Decided by:** Monirul ("The notification should be by default on ... make
sure the notification is always on. The settings should not be by default
off").

**Decision.** There is no switch to turn notifications off. Every teammate
who may get them (everyone but Viewers) gets an in-app alert, a pop-up on
each device where the browser allows it, and a push to phones and closed
tabs. Settings shows whether this device allows them and sends a test; the
chime is the only thing a person can turn off.

**Why.** Missed lead messages cost sales. Before this, pop-ups were off until
someone found a switch in Settings, and nothing arrived when no CRM tab was
open.

**Where it lives.** `src/components/settings/browser-notifications-card.tsx`,
`src/hooks/use-browser-notifications.ts`, `src/lib/notifications/push-client.ts`.

---

## 2026-12-24 · Permission is asked at install, then on every open until given

**Decided by:** Monirul ("if permission is needed, it should be asked during
install only, and if it by any means gets rejected, the permission it should
ask every time").

**Decision.** Installing the app (the Install button) asks for notification
permission straight after the install is accepted. While permission isn't
given, a banner at the top of every screen asks again on every app open:
"Turn on" when it was never answered, and how to allow it plus "Try again"
when it was blocked. Hiding the banner lasts only for that visit. On iPhone
in Safari the banner explains that notifications need the app on the Home
Screen first (Apple only allows them there). Viewers never see the banner
because they get no notifications.

**Why.** Browsers only let a site ask from a tap, and once someone blocks
notifications only they can unblock them in the browser's settings. A banner
on every open is the most a site is allowed to do, and it can't be missed.

**Where it lives.** `src/components/notifications/notification-permission-banner.tsx`,
`src/hooks/use-install-app.ts`.

---

## 2026-12-24 · Notifications reach everyone responsible

**Decided by:** Monirul ("every message, every action, every assignment, the
agent should get notified ... The admin also should get notified"); who gets
what in detail by Claude.

**Decision.**
- A lead's message: the assigned agent, plus every owner and admin (before,
  owners and admins heard only about unassigned chats).
- An assignment: the new assignee (unless they took it themselves), every
  owner and admin ("Priya assigned Pooja to Ravi", or "Pooja was assigned to
  Ravi" when it was automatic), and the agent it was taken from.
- A status change by a teammate: the assignee and every owner and admin,
  never the person who made it.
- A coaching client's check-in: their coach and every owner and admin.
- Viewers get none; nobody is told about their own action.

**Why.** Owners and admins oversee the whole inbox and asked to hear about
everything; agents need to know when a chat is taken from them so they stop
working it.

**Where it lives.** `supabase/migrations/072_notify_everyone_and_push.sql`
(triggers), `inboundRecipients` in `src/lib/notifications/team.ts`, test
`db/tests/notify_everyone.sql`.

---

## 2026-12-24 · Phone and closed-tab pop-ups use Web Push, built in

**Decided by:** Claude, while fixing notifications.

**Decision.** Pop-ups that arrive with no CRM tab open use the browsers' own
free push services (Google, Apple, Mozilla, Microsoft) through standard Web
Push. The signing and encryption are written in the app with Node's own
crypto (checked against the standard's published example), so nothing new
is installed. Each browser that allows notifications saves a subscription;
the server's signing key is made on first use and stored encrypted in the
database. Signing out removes this device's subscription.

**Why.** No extra AWS cost (no new service or always-on server), no new
package, and it works on Android, desktop, and iPhone once the app is on the
Home Screen.

**Where it lives.** `src/lib/notifications/web-push.ts`,
`src/lib/notifications/web-push-crypto.ts`, `src/app/api/push/`, the push
handlers in `src/lib/pwa/sw-source.ts`.

## 2026-12-24: "Every assignment" covers deals and coaching clients too

Giving someone a deal or making them the coach for a client tells them, and every owner and admin, just like a chat assignment. When an owner or admin takes a chat away so that nobody has it, the other owners and admins are told too.
Why: the request was that every assignment and every action reaches the person it concerns and the admins; deals and clients are assignments as much as chats are.

## 2026-12-24: The install-time ask is a first try, the banner is the guarantee

Right after someone installs the app, it asks for notification permission. Browsers only allow that question straight after a tap, so some (Safari, Firefox) may skip it; the banner then asks on the first open of the installed app, and on every open after that until notifications are allowed.
Why: the app can't force a browser to show its permission question, so asking at install plus asking on every open is the closest way to "asked at install, and every time after if refused".

## 2026-12-24: The renumber lock ships as migration 077
- **Decision:** 076 went live in the version that passed review first; the later guard that makes a stage renumber wait for a card move in that stage is migration 077.
- **Why:** applied migrations are checksummed and never edited, so the change to 076 stopped the database deploy. Same end state as before, now in two steps. Decided by Claude.

## 2026-12-25: The phone chip row on a card's Activity tab fades at its edges
- **Decision:** on phones the filter chips stay one sideways row, and an edge fades out wherever more chips sit off that side (right edge at rest, both part-way, left at the end). It is a CSS mask on the row, updated on scroll and resize, so it looks right in dark and light and never covers a chip's tap. Laptops keep the wrapped chips, no fade.
- **Why:** with the scrollbar hidden, nothing showed that the row scrolls; the half-cut chip was the only cue. Decided by Claude.

## 2026-12-25: Cards are indexed by their contact
- **Decision:** migration 078 adds `deals_contact_idx` on `deals (contact_id)`. Before it, the only index there covered open cards, so an agent's contact check (does this contact have a card of mine?) scanned every card for every contact: an agent's contacts count took about 4 s at 5,000 contacts, about 0.7 s with the index. A two-column or covering index measured the same, so it is the plain one.
- **Why:** agents' contact lists and card histories ran that check per contact, and it grew with every card in the account. One small index, no extra AWS cost. Decided by Claude.

## 2026-12-25: A notification's chat link is checked at commit
- **Decision:** `notifications_conversation_id_fkey` is now DEFERRABLE INITIALLY DEFERRED (migration 078).
- **Why:** deleting a contact deletes its chats and clears the contact on its notifications; Postgres runs those in an order set by internal ids, and in one order a notification touched earlier in the same transaction failed the chat check before it was cleaned up, so the contact couldn't be deleted. Checked at commit, the notification is already gone; a notification for a chat that doesn't exist still fails, at commit. The failing order doesn't happen on today's production schema, and the app deletes a contact in a single statement, so this is a guard for later rather than a fix for something users hit now. Migration 078 also sets a 5-second lock timeout before these two changes, so a busy table makes the deploy stop and roll back cleanly instead of making the app wait. Decided by Claude.

## 2026-12-25: The old Vercel project builds only `main`
- **Decision:** a root `vercel.json` sets `git.deploymentEnabled` to `{"*": false, "**": false, "main": true}`, so the Vercel project still linked to this repo (prakash-deys-projects/wacrm-55pi, which serves internal-crm.grittaai.com) builds `main` and skips every other branch: `clients`, `ci-screenshots`, `claude/...` work branches and the rest. `*` covers branch names without a slash, `**` those with one; a branch matching any `true` rule still deploys, so `main` keeps building as before. Vercel reads `vercel.json` from the commit it is deploying, so the steps in `browser-e2e.yml` and `speed-profile.yml` that commit to `ci-screenshots` also write the same file at that branch's root. Nothing else in the file, so how `main` builds on Vercel is unchanged; Amplify (crm.grittaai.com from `main`, chat.grittaai.com from `clients`) doesn't read this file.
- **Why:** every push to every branch built on Vercel; `ci-screenshots` (screenshots only) always failed there and the many builds hit the free plan's rate limit, so the owner got constant "deployment failed" emails. The owner chose "Build only main". Done with repo files only: no Vercel or GitHub setting changed. Based on https://vercel.com/docs/project-configuration/git-configuration (git.deploymentEnabled, minimatch globs, "at least one rule true deploys").
- **Undo:** delete `vercel.json` and the `vercel.json` lines in the two workflows (and the file on the `ci-screenshots` branch), or add a branch to the list with `true`.
