# Lead source (part 5) round 3 tester browser run (round 4: findings fail the run)

## Findings
- none

## Checks
- PASS: Settings shows the site-builder help line: "Using Wix, Squarespace or another site builder? Its custom HTML box may run the form from another address (Wix uses one ending in filesusr.com). If so, it shows above as refused, and you can add it in one click." [001-owner-settings-off-help.png]
- PASS: No site listed: the visitor's form says "Something went wrong. Please try again."; script posts get 403; nothing saved [002-visitor-site-not-listed.png]
- PASS: Owner: Settings shows "Posts from http://coach-r3." with Add it and Dismiss [003-owner-settings-refused-notice.png]
- PASS: Every refused post is counted: 4 refused posts (three within seconds, one 5.5 s later) show as "(4 posts)" [003-owner-settings-refused-notice.png]
- PASS: Every button on the Website form card, Add it and Dismiss included, shows the hand cursor [003-owner-settings-refused-notice.png]
- PASS: Phone: Add it and Dismiss sit under the words (44/44 px tall), and the address may break only after "://", before a dot or the port (3 break points) [004-admin-phone-refused-notice.png]
- PASS: Admin on a phone (dark) sees the same notice; Add it and Dismiss are at least 44px; nothing scrolls sideways; the Spanish notice, buttons and help line fit [004-admin-phone-refused-notice.png]
- PASS: R3 Anya Agent (agent): no Website form and no refused-site notice on Settings; neither the form key nor the refused site is in any of the page's answers [006-agent-settings-no-notice.png]
- PASS: R3 Veer Viewer (viewer): no Website form and no refused-site notice on Settings; neither the form key nor the refused site is in any of the page's answers [007-viewer-settings-no-notice.png]
- PASS: Add it saves http://coach-r3.test:43633 as the only site, shows "http://coach-r3.test:43633 added. Its forms are accepted within a minute.", clears both notices and puts the site in the box [008-owner-settings-added.png]
- PASS: After Add it the visitor's form on http://coach-r3.test:43633 works within 1 s (1 try): "Thanks! We'll message you on WhatsApp soon." [009-visitor-site-added-works.png]
- PASS: Bare site listed: the form at www.coach-r3.test works too ("Thanks! We'll message you on WhatsApp soon.", contact saved as Website) [010-visitor-www-works.png]
- PASS: A second unlisted site right after Add it shows in Settings at once: "Posts from http://elsewhere-r3." (2 posts) [011-owner-settings-second-site.png]
- PASS: A refused note for a site already on the list (www. in front of the listed one) shows no notice [012-owner-settings-listed-site-no-notice.png]
- PASS: A full list says "Your list is full (20 sites). Remove one to add another." both on Save with 21 sites and on Add it with 20 listed; nothing changes [014-owner-settings-list-full-add.png]
- PASS: Empty site list = form off: the visitor's form says "Something went wrong. Please try again."; posts from the bare site, with no Origin and from another site all get 403; nothing saved [015-visitor-b-form-off.png]
- PASS: With no site listed Settings shows both "The form is off…" and "Posts from https://example." (the site the visitor used) [016-solo-b-off-and-refused.png]
- PASS: Dismiss hides the notice (toast "Notice dismissed"), it stays hidden after a reload, the list stays empty and the off notice stays [017-solo-b-dismissed.png]
- PASS: Right after Dismiss, a post from another site (403) shows at once: "Posts from http://elsewhere-r3." [018-solo-b-after-dismiss-new-site.png]
- PASS: Only http://www.coach-r3.test:PORT listed: the form at the bare site works ("Thanks! We'll message you on WhatsApp soon.") [019-visitor-b-bare-works.png]
- PASS: A bad number shows "Please check your WhatsApp number." [020-visitor-bad-phone.png]
- PASS: A bad email the browser lets through ("tanvi@gmail") shows "Please check your email address." and nothing is saved; one the browser refuses gets the browser's own message [021-visitor-bad-email.png]
- PASS: The Spanish snippet says "Revisa tu número de WhatsApp." for a bad number and "Revisa tu correo electrónico." for a bad email [022-visitor-es-errors.png]
- PASS: A brand-new person (R3 Tanvi New) gets a contact and an Opportunity card from Website, the email kept, the message as a note "From the website form:\nHi! Can you help me lose 5 kg before March?"; owner and admin are told, agent and viewer aren't [023-visitor-new-person-sent.png]
- PASS: A known person (R3 Kavya Known, WhatsApp, card open) sends 3 new messages from the site with another name typed: each "Thanks! We'll message you on WhatsApp soon.", each kept as a note starting "From the website form:", no new card, the name and source unchanged, nobody notified [024-visitor-known-3-sent.png]
- PASS: The 4th post within the hour is refused with 429 ({"error":"Your messages are in already, please try later","reason":"person"}, Retry-After 3600) and writes nothing [025-visitor-known-4th-refused.png]
- PASS: The visitor is told: "We've already got your messages. Please message us on WhatsApp or try again later." (the 429 says "Your messages are in already, please try later", reason person) [025-visitor-known-4th-refused.png]
- PASS: The contact panel › Notes shows each message under "From the website form:" [026-owner-known-notes.png]
- PASS: Kavya's card Activity shows "Website form added a note" for each message [027-owner-known-activity.png]
- PASS: Owner's Notifications shows "New website lead: R3 Tanvi New" and nothing for R3 Kavya Known [028-owner-notifications.png]
- PASS: A known person with no card (R3 Imran Import, Imported) sends the form: a new Opportunity card from Website, the contact keeps Imported and its name, and owner and admin are told (a card opened)
- PASS: The 6th and 7th website leads in an hour send no notice each: owner and admin get one "2 more website leads in the last hour" (the 6th made it, the 7th raised the count), which opens the board filtered to Website [029-owner-notifications-summary.png]
- PASS: After "Make new code" the old key answers 404 at once (its copy was fresh) and the old snippet says "Something went wrong. Please try again."; nothing saved [032-visitor-old-code.png]
- PASS: The new code works at once ("Thanks! We'll message you on WhatsApp soon.") and the site list is kept [033-visitor-new-code.png]
- PASS: 90-day tile matches every Opportunity card that came in ({"import":"1/0","manual":"1/0","meta_ad":"1/0","meta_lead_form":"1/0","other":"1/1","referral":"1/0","website":"10/1","whatsapp":"1/0"}), all 8 sources listed [034-owner-tile-90.png]
- PASS: The hand cursor shows on every part of a tile row (name, bar, numbers, gaps, edges): {"name":"pointer","bar":"pointer","leads":"pointer","clients":"pointer","value":"pointer","gap":"pointer","topEdge":"pointer","rightPad":"pointer"} [035-owner-tile-row-hover.png]
- PASS: Clicking the Website row on its name, numbers, value, the gap, the top edge and the right padding each opens /boards?source=website [036-owner-tile-opened-board.png]
- PASS: The notes match the numbers: the tile counts 10 Website leads in 90 days and says the board shows open cards and those closed in the last 30 days; the board shows 9 ("Shows open cards and cards closed in the last 30 days."), the difference being 1 card closed 45 days ago [036-owner-tile-opened-board.png]
- PASS: Agent's tile counts only the cards it can see: {"referral":1,"whatsapp":1} [037-agent-tile.png]
- PASS: Viewer sees the same numbers as the owner [038-viewer-phone-tile.png]
- PASS: Phone: every tile row is at least 44px tall and nothing scrolls sideways [038-viewer-phone-tile.png]
- PASS: Phone: the Spanish tile note wraps inside the tile [039-viewer-phone-tile-es-note.png]
- PASS: Phone: a tap on the row's numbers opens /boards?source=website [040-viewer-phone-tile-tap.png]
- PASS: While data is held back the Leads by source tile shows its own shimmer rows and no loading words [041-owner-shimmer-dashboard.png]
- PASS: While it loads the Website form card shows 3 shimmer blocks and no loading words [042-owner-shimmer-website-form.png]
- PASS: Contacts panel edit (Added by hand → Other "R3 Saw the poster"): the row behind reads "Other" at once and after closing, no reload; the contact's card keeps its own source (Added by hand) [043-owner-contacts-edit-open.png]
- PASS: Contacts: picking Other puts ?source=other in the address; only Other rows (2: Ojas and now Manav); a reload keeps the filter and the button reads "Lead source: Other" [045-owner-contacts-filter-reload.png]
- PASS: On the board filtered to Meta ad the sheet stays open after the change and says "This card is no longer from Meta ad, so it leaves this filtered board when you close it." [046-owner-phone-filtered-edit.png]
- PASS: Phone: the Spanish "no longer from" line wraps inside the sheet [047-owner-phone-filtered-edit-es.png]
- PASS: Activity reads "R3 Mira Owner Owner changed the lead source from Meta ad to Other" [048-owner-phone-filtered-activity.png]
- PASS: Closing the sheet drops the card from the board filtered to Meta ad [049-owner-phone-filtered-closed.png]
- PASS: Add Contact gives "Added by hand"; when R3 Hari Hand then messages from a Meta ad, the new card is Meta ad and the contact keeps "Added by hand"
- PASS: CSV import: the new row is "Imported"; Kavya (already known) is skipped and keeps WhatsApp and her name [050-owner-import-complete.png]
- PASS: Opportunity board: every card's chip matches its source with its own words; all 8 sources show (Imported, Added by hand, Meta ad, Meta lead form, Other, Referral, Website, WhatsApp) [051-owner-board-chips.png]
- PASS: Contacts: each row carries its first source (Kavya stays WhatsApp after the form; Imran stays Imported after his Website card) [052-owner-contacts-chips.png]
- PASS: Public API: no source → "Other"; "referral" kept; an existing contact keeps WhatsApp; an unknown source → 400
- PASS: The website-form card's Activity reads "Website form created the card from the website form" (no "System") [053-owner-activity-website-form.png]
- PASS: Viewer sees the Website chip but no Change lead source button on the card sheet or the contact panel [055-viewer-phone-contact.png]
- PASS: Viewer on a phone: the board sheet and the contact panel don't scroll sideways [055-viewer-phone-contact.png]
- PASS: Add it on a page loaded before the admin saved https://admin-r5.example adds http://elsewhere-r3.test:43633 to the list as it is now (3 sites, the admin's kept), clears the notice and shows all three in the box [057-owner-r5-add-it-keeps-admin-site.png]
- PASS: A Save over a list the admin changed meanwhile is refused with "Someone changed the site list while you were editing. Your changes are on the new list now: check it and save again.", changes nothing, and puts the owner's new site on the new list; saving again keeps all 5 sites [059-owner-r5-stale-save-then-saved.png]
- PASS: Add it on a page showing 19 sites, after someone else saved the 20th, says "Your list is full (20 sites). Remove one to add another.", changes nothing and shows the 20 saved sites [060-owner-r5-add-it-full-list.png]
- PASS: Three website leads posted at the same moment, past five this hour: the owner and the admin each have exactly one summary, "3 more website leads in the last hour" (the database keeps it with the count, so no lead is lost to the race); the agent and viewer none; no plain notice for the three [061-owner-r5-summary-three-at-once.png]

## Notes (measurements)
- Refused notice after 4 refused posts: DB {"form_key":"wf_fb3fa95e361641e89ce83266be12b2fa","allowed_origins":[],"refused_origin":"http://coach-r3.test:43633","refused_count":4}; shown "Posts from http://coach-r3.test:43633 were refused (4 posts). If it is your site, add it so its forms reach you. Add it Dismiss"
- Phone notice layout (L3): {"below":true,"heights":[44,44],"breaks":3,"partsOnOneLine":true,"over":0}
- Admin phone notice: "Posts from http://coach-r3.test:43633 were refused (4 posts). If it is your site, add it so its forms reach you. Add it Dismiss"; under 44px none; sideways {"main":0,"document":0}; Spanish {"over":[],"doc":0}, under 44px none
- Add it → the site's form worked after 1 s, 1 tries ("Thanks! We'll message you on WhatsApp soon.")
- Second refused site right after Add it: posts 403/403; DB {"form_key":"wf_fb3fa95e361641e89ce83266be12b2fa","allowed_origins":["http://coach-r3.test:43633"],"refused_origin":"http://elsewhere-r3.test:43633","refused_count":2}; notice "Posts from http://elsewhere-r3.test:43633 were refused (2 posts). If it is your site, add it so its forms reach you.
Add it
Dismiss"
- List full: Save with 21 → toast true, list 1; Add it with 20 → toast true, list 20
- Account B notice: "Posts from https://example.org were refused (1 post). If it is your site, add it so its forms reach you. Add it Dismiss" (4 posts refused: www, bare, none, example.org)
- Account B, another site right after Dismiss: 403; DB {"form_key":"wf_54123274ba3f4f1dbe6859d693f26513","allowed_origins":[],"refused_origin":"http://elsewhere-r3.test:43633","refused_count":1}; notice "Posts from http://elsewhere-r3.test:43633 were refused (1 post). If it is your site, add it so its forms reach you. Add it Dismiss"
- Snippet: "98-11" → "Please check your WhatsApp number."; "tanvi@gmail" → "Please check your email address."; "tanvi.gmail.com" stopped by the browser: "Please include an '@' in the email address. 'tanvi.gmail.com' is missing an '@'."
- Visitor page sideways on a phone: {"main":0,"document":0}
- Known person: answers ["Thanks! We'll message you on WhatsApp soon.","Thanks! We'll message you on WhatsApp soon.","Thanks! We'll message you on WhatsApp soon."]; 4th HTTP 429 {"error":"Your messages are in already, please try later","reason":"person"} retry-after 3600 → "We've already got your messages. Please message us on WhatsApp or try again later."; notes ["From the website form:\nR3 Do you have evening slots?","From the website form:\nR3 Also, is the diet plan veg?","From the website form:\nR3 And can my sister join too?"]; website_lead notifications 6 → 6; cards 1 → 1
- Summary notice: posts 200/200; after the 6th ["1","1"], after the 7th ["2","2"]; plain notices for them 0
- Rotation: warm 200; old key straight after 404; old snippet "Something went wrong. Please try again."; new "Thanks! We'll message you on WhatsApp soon."; list ["http://coach-r3.test:43633"]
- Tile 90 days: {"import":"1/0","manual":"1/0","meta_ad":"1/0","meta_lead_form":"1/0","other":"1/1","referral":"1/0","website":"10/1","whatsapp":"1/0"}; expected {"import":"1/0","manual":"1/0","meta_ad":"1/0","meta_lead_form":"1/0","other":"1/1","referral":"1/0","website":"10/1","whatsapp":"1/0"}
- Tile Website row cursors: {"name":"pointer","bar":"pointer","leads":"pointer","clients":"pointer","value":"pointer","gap":"pointer","topEdge":"pointer","rightPad":"pointer"}
- Tile row clicks: {"name":"opened","leads":"opened","clients":"opened","value":"opened","gap":"opened","topEdge":"opened","rightPad":"opened"}
- Viewer phone tile: under 44px none; sideways {"main":0,"document":0}; Spanish note {"over":0,"doc":0}
- API: default 201 other; referral 201 referral; existing 200 whatsapp; unknown 400
- Round 5 Add it on a stale page: admin saved ["http://coach-r3.test:43633","https://admin-r5.example"]; after Add it {"form_key":"wf_e4820cf435f144c3881005f97c501f7d","allowed_origins":["http://coach-r3.test:43633","http://elsewhere-r3.test:43633","https://admin-r5.example"],"refused_origin":null,"refused_count":0}; box "http://coach-r3.test:43633 | http://elsewhere-r3.test:43633 | https://admin-r5.example"
- Round 5 stale Save: toast true; DB while refused ["http://coach-r3.test:43633","http://elsewhere-r3.test:43633","https://admin-r5b.example","https://admin-r5.example"]; box "http://coach-r3.test:43633 | http://elsewhere-r3.test:43633 | https://admin-r5b.example | https://admin-r5.example | https://owner-r5.example"; after saving again ["http://coach-r3.test:43633","http://elsewhere-r3.test:43633","https://admin-r5b.example","https://admin-r5.example","https://owner-r5.example"]
- Round 5 full list: toast true; DB 20 sites, refused http://elsewhere-r3.test:43633; box has the 20th: true
- Round 5 summary race: posts 200/200/200; summaries [["admin","3"],["owner","3"]]; plain notices 0; shown true, items 1
- Findings: 0; uncaught page errors: 0

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 001-owner-settings-off-help.png | /settings?tab=deals | R3 Mira Owner (owner): Settings › Website form with no site listed: the "form is off" notice and the site-builder help line |
| 2 | 002-visitor-site-not-listed.png | http://coach-r3.test:PORT/ | Visitor: The coach's site before it is listed: the form says "Something went wrong. Please try again." |
| 3 | 003-owner-settings-refused-notice.png | /settings?tab=deals | R3 Mira Owner (owner): After 4 refused posts from http://coach-r3.test:43633: "Posts from http://coach-r3.test:43633 were refused (4 posts). If it is your site, add it so its forms reach you. Add it Dismiss" |
| 4 | 004-admin-phone-refused-notice.png | /settings?tab=deals | R3 Dhruv Admin (admin): Phone, dark: the admin sees "Posts from http://coach-r3.test:43633 were refused (4 posts)…" |
| 5 | 005-admin-phone-refused-notice-es.png | /settings?tab=deals | R3 Dhruv Admin (admin): Phone: the refused-site notice, its buttons and the help line with the Spanish words swapped in |
| 6 | 006-agent-settings-no-notice.png | /settings?tab=deals | R3 Anya Agent (agent): R3 Anya Agent: Settings › Deals & currency with no Website form and no refused-site notice |
| 7 | 007-viewer-settings-no-notice.png | /settings?tab=deals | R3 Veer Viewer (viewer): R3 Veer Viewer: Settings › Deals & currency with no Website form and no refused-site notice |
| 8 | 008-owner-settings-added.png | /settings?tab=deals | R3 Mira Owner (owner): Add it: "http://coach-r3.test:43633" saved; toast shown: true; the notice gone: true |
| 9 | 009-visitor-site-added-works.png | http://coach-r3.test:PORT/ | Visitor: After Add it the coach's site works: "Thanks! We'll message you on WhatsApp soon." after 1 s (1 tries) |
| 10 | 010-visitor-www-works.png | http://www.coach-r3.test:PORT/plans | Visitor: The same form at http://www.coach-r3.test:PORT: "Thanks! We'll message you on WhatsApp soon." |
| 11 | 011-owner-settings-second-site.png | /settings?tab=deals | R3 Mira Owner (owner): Two posts from another site (403/403) a minute after Add it: notice "Posts from http://elsewhere-r3.test:43633 were refused (2 posts). If it is your site, add it so its forms reach you. Add it Dismiss" |
| 12 | 012-owner-settings-listed-site-no-notice.png | /settings?tab=deals | R3 Mira Owner (owner): A refused note for http://www.coach-r3.test:PORT while http://coach-r3.test:PORT is listed: no notice |
| 13 | 013-owner-settings-list-full-save.png | /settings?tab=deals | R3 Mira Owner (owner): Save with 21 sites: "Your list is full (20 sites). Remove one to add another." |
| 14 | 014-owner-settings-list-full-add.png | /settings?tab=deals | R3 Mira Owner (owner): Add it with 20 sites listed: "Your list is full (20 sites). Remove one to add another." |
| 15 | 015-visitor-b-form-off.png | http://www.coach-r3.test:PORT/b | Visitor: Phone: account B's form (no site listed) at www: "Something went wrong. Please try again." |
| 16 | 016-solo-b-off-and-refused.png | /settings?tab=deals | R3 Neel Solo (solo): Settings with no site: off notice and "Posts from https://example" |
| 17 | 017-solo-b-dismissed.png | /settings?tab=deals | R3 Neel Solo (solo): After Dismiss and a reload: no refused-site notice; the form is still off (no site) |
| 18 | 018-solo-b-after-dismiss-new-site.png | /settings?tab=deals | R3 Neel Solo (solo): A post from another site right after Dismiss (403): "Posts from http://elsewhere-r3" |
| 19 | 019-visitor-b-bare-works.png | http://coach-r3.test:PORT/b | Visitor: Phone: only www listed, the form at the bare site: "Thanks! We'll message you on WhatsApp soon." |
| 20 | 020-visitor-bad-phone.png | http://coach-r3.test:PORT/ | Visitor: Phone: number "98-11" → "Please check your WhatsApp number." |
| 21 | 021-visitor-bad-email.png | http://coach-r3.test:PORT/ | Visitor: Phone: email "tanvi@gmail" → "Please check your email address." |
| 22 | 022-visitor-es-errors.png | http://coach-r3.test:PORT/es | Visitor: Phone, the Spanish snippet: bad number "Revisa tu número de WhatsApp.", bad email "Revisa tu correo electrónico." |
| 23 | 023-visitor-new-person-sent.png | http://coach-r3.test:PORT/plans?utm_source=instagram&utm_campaign=r3-holi | Visitor: A new person sends the form: "Thanks! We'll message you on WhatsApp soon." |
| 24 | 024-visitor-known-3-sent.png | http://coach-r3.test:PORT/ | Visitor: A known person (Kavya, open card) sends 3 messages: "Thanks! We'll message you on WhatsApp soon.", "Thanks! We'll message you on WhatsApp soon.", "Thanks! We'll message you on WhatsApp soon." |
| 25 | 025-visitor-known-4th-refused.png | http://coach-r3.test:PORT/ | Visitor: The 4th post in the hour: HTTP 429, the form says "We've already got your messages. Please message us on WhatsApp or try again later." |
| 26 | 026-owner-known-notes.png | /contacts | R3 Mira Owner (owner): Kavya's contact panel › Notes: the three website-form messages |
| 27 | 027-owner-known-activity.png | /boards | R3 Mira Owner (owner): Kavya's card Activity: notes added by Website form |
| 28 | 028-owner-notifications.png | /notifications | R3 Mira Owner (owner): Owner › Notifications: Tanvi is there, Kavya is not |
| 29 | 029-owner-notifications-summary.png | /notifications | R3 Mira Owner (owner): Owner › Notifications: "2 more website leads in the last hour" |
| 30 | 030-owner-notifications-summary-opened.png | /boards?source=website | R3 Mira Owner (owner): The summary opened /boards?source=website |
| 31 | 031-owner-rotate-confirm.png | /settings?tab=deals | R3 Mira Owner (owner): Make a new form code: the warning before it |
| 32 | 032-visitor-old-code.png | http://coach-r3.test:PORT/old | Visitor: The site still on the old code: "Something went wrong. Please try again." |
| 33 | 033-visitor-new-code.png | http://coach-r3.test:PORT/ | Visitor: The site with the new code: "Thanks! We'll message you on WhatsApp soon." |
| 34 | 034-owner-tile-90.png | /dashboard?range=90 | R3 Mira Owner (owner): Leads by source, 90 days: {"import":"1/0","manual":"1/0","meta_ad":"1/0","meta_lead_form":"1/0","other":"1/1","referral":"1/0","website":"10/1","whatsapp":"1/0"} |
| 35 | 035-owner-tile-row-hover.png | /dashboard?range=90 | R3 Mira Owner (owner): Pointer over the gap in the Website row (cursor pointer) |
| 36 | 036-owner-tile-opened-board.png | /boards?source=website | R3 Mira Owner (owner): The Website row opened /boards?source=website: 9 cards; note "Shows open cards and cards closed in the last 30 days." |
| 37 | 037-agent-tile.png | /dashboard?range=90 | R3 Anya Agent (agent): Agent's tile: {"referral":"1/0","whatsapp":"1/0"} (its board: {"referral":1,"whatsapp":1}) |
| 38 | 038-viewer-phone-tile.png | /dashboard?range=90 | R3 Veer Viewer (viewer): Viewer, phone, light: {"import":"1/0","manual":"1/0","meta_ad":"1/0","meta_lead_form":"1/0","other":"1/1","referral":"1/0","website":"10/1","whatsapp":"1/0"} |
| 39 | 039-viewer-phone-tile-es-note.png | /dashboard?range=90 | R3 Veer Viewer (viewer): Phone: the tile note in Spanish |
| 40 | 040-viewer-phone-tile-tap.png | /boards?source=website | R3 Veer Viewer (viewer): A tap on the Website row's numbers: opened /boards?source=website |
| 41 | 041-owner-shimmer-dashboard.png | /dashboard?range=30 | R3 Mira Owner (owner): Dashboard while its data is held back: Leads by source shimmer 1, loading word none |
| 42 | 042-owner-shimmer-website-form.png | /settings?tab=deals | R3 Mira Owner (owner): Settings › Website form while it loads: 3 shimmer blocks, loading word none |
| 43 | 043-owner-contacts-edit-open.png | /contacts | R3 Mira Owner (owner): Manav changed to Other in the panel: the row behind reads "Other" (panel: "Lead source Other R3 Saw the poster") |
| 44 | 044-owner-contacts-row-updated.png | /contacts | R3 Mira Owner (owner): Panel closed: Manav's row reads "Other" with no reload |
| 45 | 045-owner-contacts-filter-reload.png | /contacts?source=other | R3 Mira Owner (owner): Contacts ?source=other after a reload: 2 rows, filter "Lead source: Other" |
| 46 | 046-owner-phone-filtered-edit.png | /boards?source=meta_ad | R3 Mira Owner (owner): Phone: Meera's card changed to Other on the Meta ad board: sheet open true, "This card is no longer from Meta ad, so it leaves this filtered board when you close it." |
| 47 | 047-owner-phone-filtered-edit-es.png | /boards?source=meta_ad | R3 Mira Owner (owner): Phone: the "no longer from" line in Spanish |
| 48 | 048-owner-phone-filtered-activity.png | /boards?source=meta_ad | R3 Mira Owner (owner): Phone: Meera's card Activity after the change |
| 49 | 049-owner-phone-filtered-closed.png | /boards?source=meta_ad | R3 Mira Owner (owner): Sheet closed: Meera's card left the Meta ad board |
| 50 | 050-owner-import-complete.png | /contacts | R3 Mira Owner (owner): CSV import (one new, one already known) complete |
| 51 | 051-owner-board-chips.png | /boards | R3 Mira Owner (owner): Opportunity board (light): chips import, manual, meta_ad, meta_lead_form, other, referral, website, whatsapp |
| 52 | 052-owner-contacts-chips.png | /contacts | R3 Mira Owner (owner): Contacts (light): a chip on every row |
| 53 | 053-owner-activity-website-form.png | /boards?source=website | R3 Mira Owner (owner): Tanvi's card Activity: Website form created the card from the website form / Website form added a note |
| 54 | 054-viewer-phone-sheet.png | /boards?source=website | R3 Veer Viewer (viewer): Viewer, phone: Tanvi's card sheet, "Lead source Website coach-r3.test:43633/plans · r3-holi", Change buttons 0 |
| 55 | 055-viewer-phone-contact.png | /contacts | R3 Veer Viewer (viewer): Viewer, phone: Tanvi's contact panel, Change buttons 0 |
| 56 | 056-admin-r5-admin-saves-a-site.png | /settings?tab=deals | R3 Dhruv Admin (admin): Phone: the admin saves https://admin-r5.example while the owner's page is open (saved: true) |
| 57 | 057-owner-r5-add-it-keeps-admin-site.png | /settings?tab=deals | R3 Mira Owner (owner): Add it on a page loaded before the admin saved https://admin-r5.example: the list now holds 3 sites |
| 58 | 058-owner-r5-stale-save-refused.png | /settings?tab=deals | R3 Mira Owner (owner): Save on a list the admin changed meanwhile: "Someone changed the site list while you were editing. Your changes are on the new list now: check it and save again."; the box shows the new list with the owner's site |
| 59 | 059-owner-r5-stale-save-then-saved.png | /settings?tab=deals | R3 Mira Owner (owner): Save again: 5 sites, the admin's https://admin-r5b.example and the owner's https://owner-r5.example both kept |
| 60 | 060-owner-r5-add-it-full-list.png | /settings?tab=deals | R3 Mira Owner (owner): Add it with 19 sites on the page and 20 saved meanwhile: "Your list is full (20 sites). Remove one to add another." |
| 61 | 061-owner-r5-summary-three-at-once.png | /notifications | R3 Mira Owner (owner): Three website leads at once past five this hour: one "3 more website leads in the last hour" |

Uncaught page errors: 0
