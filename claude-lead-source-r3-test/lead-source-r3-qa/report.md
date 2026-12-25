# Lead source (part 5) round 3: tester browser run

## Findings
- LOW: Refused-site notice undercounts: 3 posts from http://coach-r3.test:33299 were refused within a few seconds, Settings says "(1 post)". The count is written on the first refusal and then at most every 10 minutes, so posts refused in between are missing until a later refusal (if any) arrives after 10 minutes [003-owner-settings-refused-notice.png]
- MEDIUM: A second site refused soon after Add it never shows in Settings. Steps: a post from an unlisted site; Add it; within 10 minutes the form is posted from another unlisted site (e.g. the Wix filesusr.com address the help line names). Posts get 403/403, but website_forms still reads {"refused_origin":null,"refused_count":0} and Settings shows no notice. Expected "Posts from http://elsewhere-r3.test:33299 were refused" with Add it. Cause: refused_at isn't cleared by Add it/Dismiss and the note is written at most every 10 minutes (in memory and in website_form_note_refused), so a site that posts only within those 10 minutes is never shown [011-owner-settings-second-site.png]
- LOW: When a known person's 4th post in an hour is refused (429), the visitor's form says "Something went wrong. Please try again.", the same words as a broken site, and asks them to try again, which won't work for up to an hour; their message is dropped and nobody sees it. Expected words that say the message can't be taken right now and to message on WhatsApp or try later (the 429's own text is "Too many new leads right now, please try later", which also calls them a new lead) [021-visitor-known-4th-refused.png]
- LOW: Kavya's card Activity: ["System created the card from a WhatsApp message"] [023-owner-known-activity.png]
- LOW: Phone: editor or sheet tabs under 44px: button "Source" 285x42; input "Where did they hear about you?" 285x42; button "Cancel" 75x42; button "Save" 81x42 [040-owner-phone-filtered-edit.png]

## Checks
- PASS: Settings shows the site-builder help line: "Using Wix, Squarespace or another site builder? Its custom HTML box may run the form from another address (Wix uses one ending in filesusr.com). If so, it shows above as refused, and you can add it in one click." [001-owner-settings-off-help.png]
- PASS: No site listed: the visitor's form says "Something went wrong. Please try again."; script posts get 403; nothing saved [002-visitor-site-not-listed.png]
- PASS: Owner: Settings shows "Posts from http://coach-r3." with Add it and Dismiss [003-owner-settings-refused-notice.png]
- FAIL (LOW): Refused-site notice undercounts: 3 posts from http://coach-r3.test:33299 were refused within a few seconds, Settings says "(1 post)". The count is written on the first refusal and then at most every 10 minutes, so posts refused in between are missing until a later refusal (if any) arrives after 10 minutes [003-owner-settings-refused-notice.png]
- PASS: Every button on the Website form card, Add it and Dismiss included, shows the hand cursor [003-owner-settings-refused-notice.png]
- PASS: Admin on a phone (dark) sees the same notice; Add it and Dismiss are at least 44px; nothing scrolls sideways; the Spanish notice, buttons and help line fit [004-admin-phone-refused-notice.png]
- PASS: R3 Anya Agent (agent): no Website form and no refused-site notice on Settings; neither the form key nor the refused site is in any of the page's answers [006-agent-settings-no-notice.png]
- PASS: R3 Veer Viewer (viewer): no Website form and no refused-site notice on Settings; neither the form key nor the refused site is in any of the page's answers [007-viewer-settings-no-notice.png]
- PASS: Add it saves http://coach-r3.test:33299 as the only site, shows "http://coach-r3.test:33299 added. Its forms are accepted within a minute.", clears both notices and puts the site in the box [008-owner-settings-added.png]
- PASS: After Add it the visitor's form on http://coach-r3.test:33299 works within 1 s (1 try): "Thanks! We'll message you on WhatsApp soon." [009-visitor-site-added-works.png]
- PASS: Bare site listed: the form at www.coach-r3.test works too ("Thanks! We'll message you on WhatsApp soon.", contact saved as Website) [010-visitor-www-works.png]
- FAIL (MEDIUM): A second site refused soon after Add it never shows in Settings. Steps: a post from an unlisted site; Add it; within 10 minutes the form is posted from another unlisted site (e.g. the Wix filesusr.com address the help line names). Posts get 403/403, but website_forms still reads {"refused_origin":null,"refused_count":0} and Settings shows no notice. Expected "Posts from http://elsewhere-r3.test:33299 were refused" with Add it. Cause: refused_at isn't cleared by Add it/Dismiss and the note is written at most every 10 minutes (in memory and in website_form_note_refused), so a site that posts only within those 10 minutes is never shown [011-owner-settings-second-site.png]
- PASS: Empty site list = form off: the visitor's form says "Something went wrong. Please try again."; posts from the bare site, with no Origin and from another site all get 403; nothing saved [012-visitor-b-form-off.png]
- PASS: With no site listed Settings shows both "The form is off…" and "Posts from http://www." (the site the visitor used) [013-solo-b-off-and-refused.png]
- PASS: Dismiss hides the notice (toast "Notice dismissed"), it stays hidden after a reload, the list stays empty and the off notice stays [014-solo-b-dismissed.png]
- PASS: Only http://www.coach-r3.test:PORT listed: the form at the bare site works ("Thanks! We'll message you on WhatsApp soon.") [015-visitor-b-bare-works.png]
- PASS: A bad number shows "Please check your WhatsApp number." [016-visitor-bad-phone.png]
- PASS: A bad email the browser lets through ("tanvi@gmail") shows "Please check your email address." and nothing is saved; one the browser refuses gets the browser's own message [017-visitor-bad-email.png]
- PASS: The Spanish snippet says "Revisa tu número de WhatsApp." for a bad number and "Revisa tu correo electrónico." for a bad email [018-visitor-es-errors.png]
- PASS: A brand-new person (R3 Tanvi New) gets a contact and an Opportunity card from Website, the email kept, the message as a note "From the website form:\nHi! Can you help me lose 5 kg before March?"; owner and admin are told, agent and viewer aren't [019-visitor-new-person-sent.png]
- PASS: A known person (R3 Kavya Known, WhatsApp, card open) sends 3 new messages from the site with another name typed: each "Thanks! We'll message you on WhatsApp soon.", each kept as a note starting "From the website form:", no new card, the name and source unchanged, nobody notified [020-visitor-known-3-sent.png]
- PASS: The 4th post within the hour is refused with 429 ({"error":"Too many new leads right now, please try later"}, Retry-After 600) and writes nothing [021-visitor-known-4th-refused.png]
- FAIL (LOW): When a known person's 4th post in an hour is refused (429), the visitor's form says "Something went wrong. Please try again.", the same words as a broken site, and asks them to try again, which won't work for up to an hour; their message is dropped and nobody sees it. Expected words that say the message can't be taken right now and to message on WhatsApp or try later (the 429's own text is "Too many new leads right now, please try later", which also calls them a new lead) [021-visitor-known-4th-refused.png]
- PASS: The contact panel › Notes shows each message under "From the website form:" [022-owner-known-notes.png]
- FAIL (LOW): Kavya's card Activity: ["System created the card from a WhatsApp message"] [023-owner-known-activity.png]
- PASS: Owner's Notifications shows "New website lead: R3 Tanvi New" and nothing for R3 Kavya Known [024-owner-notifications.png]
- PASS: A known person with no card (R3 Imran Import, Imported) sends the form: a new Opportunity card from Website, the contact keeps Imported and its name, and owner and admin are told (a card opened)
- PASS: After "Make new code" the old key answers 404 at once (its copy was fresh) and the old snippet says "Something went wrong. Please try again."; nothing saved [026-visitor-old-code.png]
- PASS: The new code works at once ("Thanks! We'll message you on WhatsApp soon.") and the site list is kept [027-visitor-new-code.png]
- PASS: 90-day tile matches every Opportunity card that came in ({"import":"1/0","manual":"1/0","meta_ad":"1/0","meta_lead_form":"1/0","other":"1/1","referral":"1/0","website":"8/1","whatsapp":"1/0"}), all 8 sources listed [028-owner-tile-90.png]
- PASS: The hand cursor shows on every part of a tile row (name, bar, numbers, gaps, edges): {"name":"pointer","bar":"pointer","leads":"pointer","clients":"pointer","value":"pointer","gap":"pointer","topEdge":"pointer","rightPad":"pointer"} [029-owner-tile-row-hover.png]
- PASS: Clicking the Website row on its name, numbers, value, the gap, the top edge and the right padding each opens /boards?source=website [030-owner-tile-opened-board.png]
- PASS: The notes match the numbers: the tile counts 8 Website leads in 90 days and says the board shows open cards and those closed in the last 30 days; the board shows 7 ("Shows open cards and cards closed in the last 30 days."), the difference being 1 card closed 45 days ago [030-owner-tile-opened-board.png]
- PASS: Agent's tile counts only the cards it can see: {"referral":1,"whatsapp":1} [031-agent-tile.png]
- PASS: Viewer sees the same numbers as the owner [032-viewer-phone-tile.png]
- PASS: Phone: every tile row is at least 44px tall and nothing scrolls sideways [032-viewer-phone-tile.png]
- PASS: Phone: the Spanish tile note wraps inside the tile [033-viewer-phone-tile-es-note.png]
- PASS: Phone: a tap on the row's numbers opens /boards?source=website [034-viewer-phone-tile-tap.png]
- PASS: While data is held back the Leads by source tile shows its own shimmer rows and no loading words [035-owner-shimmer-dashboard.png]
- PASS: While it loads the Website form card shows 3 shimmer blocks and no loading words [036-owner-shimmer-website-form.png]
- PASS: Contacts panel edit (Added by hand → Other "R3 Saw the poster"): the row behind reads "Other" at once and after closing, no reload; the contact's card keeps its own source (Added by hand) [037-owner-contacts-edit-open.png]
- PASS: Contacts: picking Other puts ?source=other in the address; only Other rows (2: Ojas and now Manav); a reload keeps the filter and the button reads "Lead source: Other" [039-owner-contacts-filter-reload.png]
- PASS: On the board filtered to Meta ad the sheet stays open after the change and says "This card is no longer from Meta ad, so it leaves this filtered board when you close it." [040-owner-phone-filtered-edit.png]
- FAIL (LOW): Phone: editor or sheet tabs under 44px: button "Source" 285x42; input "Where did they hear about you?" 285x42; button "Cancel" 75x42; button "Save" 81x42 [040-owner-phone-filtered-edit.png]
- PASS: Phone: the Spanish "no longer from" line wraps inside the sheet [041-owner-phone-filtered-edit-es.png]
- PASS: Activity reads "R3 Mira Owner Owner changed the lead source from Meta ad to Other" [042-owner-phone-filtered-activity.png]
- PASS: Closing the sheet drops the card from the board filtered to Meta ad [043-owner-phone-filtered-closed.png]
- PASS: Add Contact gives "Added by hand"; when R3 Hari Hand then messages from a Meta ad, the new card is Meta ad and the contact keeps "Added by hand"
- PASS: CSV import: the new row is "Imported"; Kavya (already known) is skipped and keeps WhatsApp and her name [044-owner-import-complete.png]
- PASS: Opportunity board: every card's chip matches its source with its own words; all 8 sources show (Imported, Added by hand, Meta ad, Meta lead form, Other, Referral, Website, WhatsApp) [045-owner-board-chips.png]
- PASS: Contacts: each row carries its first source (Kavya stays WhatsApp after the form; Imran stays Imported after his Website card) [046-owner-contacts-chips.png]
- PASS: Public API: no source → "Other"; "referral" kept; an existing contact keeps WhatsApp; an unknown source → 400
- PASS: The website-form card's Activity reads "Website form created the card from the website form" (no "System") [047-owner-activity-website-form.png]
- PASS: Viewer sees the Website chip but no Change lead source button on the card sheet or the contact panel [049-viewer-phone-contact.png]
- PASS: Viewer on a phone: the board sheet and the contact panel don't scroll sideways [049-viewer-phone-contact.png]

## Notes (measurements)
- Refused notice after 3 refused posts: DB {"form_key":"wf_ebd7e8bfb24f4331acfc2779ecbb2ada","allowed_origins":[],"refused_origin":"http://coach-r3.test:33299","refused_count":1}; shown "Posts from http://coach-r3.test:33299 were refused (1 post). If it is your site, add it so its forms reach you. Add it Dismiss"
- Admin phone notice: "Posts from http://coach-r3.test:33299 were refused (1 post). If it is your site, add it so its forms reach you. Add it Dismiss"; under 44px none; sideways {"main":0,"document":0}; Spanish {"over":[],"doc":0}, under 44px none
- Add it → the site's form worked after 1 s, 1 tries ("Thanks! We'll message you on WhatsApp soon.")
- Second refused site right after Add it: posts 403/403; DB {"form_key":"wf_ebd7e8bfb24f4331acfc2779ecbb2ada","allowed_origins":["http://coach-r3.test:33299"],"refused_origin":null,"refused_count":0}; notice ""
- Account B notice: "Posts from http://www.coach-r3.test:33299 were refused (1 post). If it is your site, add it so its forms reach you. Add it Dismiss" (4 posts refused: www, bare, none, example.org)
- Snippet: "98-11" → "Please check your WhatsApp number."; "tanvi@gmail" → "Please check your email address."; "tanvi.gmail.com" stopped by the browser: "Please include an '@' in the email address. 'tanvi.gmail.com' is missing an '@'."
- Visitor page sideways on a phone: {"main":0,"document":0}
- Known person: answers ["Thanks! We'll message you on WhatsApp soon.","Thanks! We'll message you on WhatsApp soon.","Thanks! We'll message you on WhatsApp soon."]; 4th HTTP 429 {"error":"Too many new leads right now, please try later"} retry-after 600 → "Something went wrong. Please try again."; notes ["From the website form:\nR3 Do you have evening slots?","From the website form:\nR3 Also, is the diet plan veg?","From the website form:\nR3 And can my sister join too?"]; website_lead notifications 6 → 6; cards 1 → 1
- Rotation: warm 200; old key straight after 404; old snippet "Something went wrong. Please try again."; new "Thanks! We'll message you on WhatsApp soon."; list ["http://coach-r3.test:33299"]
- Tile 90 days: {"import":"1/0","manual":"1/0","meta_ad":"1/0","meta_lead_form":"1/0","other":"1/1","referral":"1/0","website":"8/1","whatsapp":"1/0"}; expected {"import":"1/0","manual":"1/0","meta_ad":"1/0","meta_lead_form":"1/0","other":"1/1","referral":"1/0","website":"8/1","whatsapp":"1/0"}
- Tile Website row cursors: {"name":"pointer","bar":"pointer","leads":"pointer","clients":"pointer","value":"pointer","gap":"pointer","topEdge":"pointer","rightPad":"pointer"}
- Tile row clicks: {"name":"opened","leads":"opened","clients":"opened","value":"opened","gap":"opened","topEdge":"opened","rightPad":"opened"}
- Viewer phone tile: under 44px none; sideways {"main":0,"document":0}; Spanish note {"over":0,"doc":0}
- API: default 201 other; referral 201 referral; existing 200 whatsapp; unknown 400
- Findings: 5; uncaught page errors: 0

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 001-owner-settings-off-help.png | /settings?tab=deals | R3 Mira Owner (owner): Settings › Website form with no site listed: the "form is off" notice and the site-builder help line |
| 2 | 002-visitor-site-not-listed.png | http://coach-r3.test:PORT/ | Visitor: The coach's site before it is listed: the form says "Something went wrong. Please try again." |
| 3 | 003-owner-settings-refused-notice.png | /settings?tab=deals | R3 Mira Owner (owner): After 3 refused posts from http://coach-r3.test:33299: "Posts from http://coach-r3.test:33299 were refused (1 post). If it is your site, add it so its forms reach you. Add it Dismiss" |
| 4 | 004-admin-phone-refused-notice.png | /settings?tab=deals | R3 Dhruv Admin (admin): Phone, dark: the admin sees "Posts from http://coach-r3.test:33299 were refused (1 post).…" |
| 5 | 005-admin-phone-refused-notice-es.png | /settings?tab=deals | R3 Dhruv Admin (admin): Phone: the refused-site notice, its buttons and the help line with the Spanish words swapped in |
| 6 | 006-agent-settings-no-notice.png | /settings?tab=deals | R3 Anya Agent (agent): R3 Anya Agent: Settings › Deals & currency with no Website form and no refused-site notice |
| 7 | 007-viewer-settings-no-notice.png | /settings?tab=deals | R3 Veer Viewer (viewer): R3 Veer Viewer: Settings › Deals & currency with no Website form and no refused-site notice |
| 8 | 008-owner-settings-added.png | /settings?tab=deals | R3 Mira Owner (owner): Add it: "http://coach-r3.test:33299" saved; toast shown: true; the notice gone: true |
| 9 | 009-visitor-site-added-works.png | http://coach-r3.test:PORT/ | Visitor: After Add it the coach's site works: "Thanks! We'll message you on WhatsApp soon." after 1 s (1 tries) |
| 10 | 010-visitor-www-works.png | http://www.coach-r3.test:PORT/plans | Visitor: The same form at http://www.coach-r3.test:PORT: "Thanks! We'll message you on WhatsApp soon." |
| 11 | 011-owner-settings-second-site.png | /settings?tab=deals | R3 Mira Owner (owner): Two posts from another site (403/403) a minute after Add it: notice "" |
| 12 | 012-visitor-b-form-off.png | http://www.coach-r3.test:PORT/b | Visitor: Phone: account B's form (no site listed) at www: "Something went wrong. Please try again." |
| 13 | 013-solo-b-off-and-refused.png | /settings?tab=deals | R3 Neel Solo (solo): Settings with no site: off notice and "Posts from http://www" |
| 14 | 014-solo-b-dismissed.png | /settings?tab=deals | R3 Neel Solo (solo): After Dismiss and a reload: no refused-site notice; the form is still off (no site) |
| 15 | 015-visitor-b-bare-works.png | http://coach-r3.test:PORT/b | Visitor: Phone: only www listed, the form at the bare site: "Thanks! We'll message you on WhatsApp soon." |
| 16 | 016-visitor-bad-phone.png | http://coach-r3.test:PORT/ | Visitor: Phone: number "98-11" → "Please check your WhatsApp number." |
| 17 | 017-visitor-bad-email.png | http://coach-r3.test:PORT/ | Visitor: Phone: email "tanvi@gmail" → "Please check your email address." |
| 18 | 018-visitor-es-errors.png | http://coach-r3.test:PORT/es | Visitor: Phone, the Spanish snippet: bad number "Revisa tu número de WhatsApp.", bad email "Revisa tu correo electrónico." |
| 19 | 019-visitor-new-person-sent.png | http://coach-r3.test:PORT/plans?utm_source=instagram&utm_campaign=r3-holi | Visitor: A new person sends the form: "Thanks! We'll message you on WhatsApp soon." |
| 20 | 020-visitor-known-3-sent.png | http://coach-r3.test:PORT/ | Visitor: A known person (Kavya, open card) sends 3 messages: "Thanks! We'll message you on WhatsApp soon.", "Thanks! We'll message you on WhatsApp soon.", "Thanks! We'll message you on WhatsApp soon." |
| 21 | 021-visitor-known-4th-refused.png | http://coach-r3.test:PORT/ | Visitor: The 4th post in the hour: HTTP 429, the form says "Something went wrong. Please try again." |
| 22 | 022-owner-known-notes.png | /contacts | R3 Mira Owner (owner): Kavya's contact panel › Notes: the three website-form messages |
| 23 | 023-owner-known-activity.png | /boards | R3 Mira Owner (owner): Kavya's card Activity: notes added by Website form |
| 24 | 024-owner-notifications.png | /notifications | R3 Mira Owner (owner): Owner › Notifications: Tanvi is there, Kavya is not |
| 25 | 025-owner-rotate-confirm.png | /settings?tab=deals | R3 Mira Owner (owner): Make a new form code: the warning before it |
| 26 | 026-visitor-old-code.png | http://coach-r3.test:PORT/old | Visitor: The site still on the old code: "Something went wrong. Please try again." |
| 27 | 027-visitor-new-code.png | http://coach-r3.test:PORT/ | Visitor: The site with the new code: "Thanks! We'll message you on WhatsApp soon." |
| 28 | 028-owner-tile-90.png | /dashboard?range=90 | R3 Mira Owner (owner): Leads by source, 90 days: {"import":"1/0","manual":"1/0","meta_ad":"1/0","meta_lead_form":"1/0","other":"1/1","referral":"1/0","website":"8/1","whatsapp":"1/0"} |
| 29 | 029-owner-tile-row-hover.png | /dashboard?range=90 | R3 Mira Owner (owner): Pointer over the gap in the Website row (cursor pointer) |
| 30 | 030-owner-tile-opened-board.png | /boards?source=website | R3 Mira Owner (owner): The Website row opened /boards?source=website: 7 cards; note "Shows open cards and cards closed in the last 30 days." |
| 31 | 031-agent-tile.png | /dashboard?range=90 | R3 Anya Agent (agent): Agent's tile: {"referral":"1/0","whatsapp":"1/0"} (its board: {"referral":1,"whatsapp":1}) |
| 32 | 032-viewer-phone-tile.png | /dashboard?range=90 | R3 Veer Viewer (viewer): Viewer, phone, light: {"import":"1/0","manual":"1/0","meta_ad":"1/0","meta_lead_form":"1/0","other":"1/1","referral":"1/0","website":"8/1","whatsapp":"1/0"} |
| 33 | 033-viewer-phone-tile-es-note.png | /dashboard?range=90 | R3 Veer Viewer (viewer): Phone: the tile note in Spanish |
| 34 | 034-viewer-phone-tile-tap.png | /boards?source=website | R3 Veer Viewer (viewer): A tap on the Website row's numbers: opened /boards?source=website |
| 35 | 035-owner-shimmer-dashboard.png | /dashboard?range=30 | R3 Mira Owner (owner): Dashboard while its data is held back: Leads by source shimmer 1, loading word none |
| 36 | 036-owner-shimmer-website-form.png | /settings?tab=deals | R3 Mira Owner (owner): Settings › Website form while it loads: 3 shimmer blocks, loading word none |
| 37 | 037-owner-contacts-edit-open.png | /contacts | R3 Mira Owner (owner): Manav changed to Other in the panel: the row behind reads "Other" (panel: "Lead source Other R3 Saw the poster") |
| 38 | 038-owner-contacts-row-updated.png | /contacts | R3 Mira Owner (owner): Panel closed: Manav's row reads "Other" with no reload |
| 39 | 039-owner-contacts-filter-reload.png | /contacts?source=other | R3 Mira Owner (owner): Contacts ?source=other after a reload: 2 rows, filter "Lead source: Other" |
| 40 | 040-owner-phone-filtered-edit.png | /boards?source=meta_ad | R3 Mira Owner (owner): Phone: Meera's card changed to Other on the Meta ad board: sheet open true, "This card is no longer from Meta ad, so it leaves this filtered board when you close it." |
| 41 | 041-owner-phone-filtered-edit-es.png | /boards?source=meta_ad | R3 Mira Owner (owner): Phone: the "no longer from" line in Spanish |
| 42 | 042-owner-phone-filtered-activity.png | /boards?source=meta_ad | R3 Mira Owner (owner): Phone: Meera's card Activity after the change |
| 43 | 043-owner-phone-filtered-closed.png | /boards?source=meta_ad | R3 Mira Owner (owner): Sheet closed: Meera's card left the Meta ad board |
| 44 | 044-owner-import-complete.png | /contacts | R3 Mira Owner (owner): CSV import (one new, one already known) complete |
| 45 | 045-owner-board-chips.png | /boards | R3 Mira Owner (owner): Opportunity board (light): chips import, manual, meta_ad, meta_lead_form, other, referral, website, whatsapp |
| 46 | 046-owner-contacts-chips.png | /contacts | R3 Mira Owner (owner): Contacts (light): a chip on every row |
| 47 | 047-owner-activity-website-form.png | /boards?source=website | R3 Mira Owner (owner): Tanvi's card Activity: Website form created the card from the website form |
| 48 | 048-viewer-phone-sheet.png | /boards?source=website | R3 Veer Viewer (viewer): Viewer, phone: Tanvi's card sheet, "Lead source Website coach-r3.test:33299/plans · r3-holi", Change buttons 0 |
| 49 | 049-viewer-phone-contact.png | /contacts | R3 Veer Viewer (viewer): Viewer, phone: Tanvi's contact panel, Change buttons 0 |

Uncaught page errors: 0
