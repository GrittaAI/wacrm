# Lead source (part 5) round 4: tester browser run

## Findings
- LOW: Add it on a page loaded before another tab (or another admin) saved a site rewrites the list from the page's copy plus the refused site, dropping the site saved meanwhile: with 19 shown and 20 saved, the 20th (https://site19-r4.example) was dropped (message "site added", list 20); with 1 shown and 2 saved, https://added-in-another-tab-r4.example was dropped (list now ["http://coach-r4.test:PORT","http://third-r4.test:35923"]) [017-owner-settings-stale-add.png]
- MEDIUM: Card drag: stage unchanged, in column 0, chip "Meta ad" [037-owner-drag-moved.png]

## Checks
- PASS: With no site listed Settings says the form is off and shows the site-builder help line [001-owner-settings-form-off.png]
- PASS: L1: 9 refused posts in three bursts show as "(9 posts)" with Add it and Dismiss [003-owner-settings-refused-9.png]
- PASS: Every control on the Website form card, Add it and Dismiss included, shows the hand cursor [003-owner-settings-refused-9.png]
- PASS: L3: on a phone Add it and Dismiss sit under the words (44/44 px tall), the words use the notice's width (300/326 px, 3 lines), the address doesn't break mid-part [004-admin-phone-refused-notice.png]
- PASS: Phone: every control on the Website form card (copy, sites box, country code, save, notice buttons) is at least 44px [004-admin-phone-refused-notice.png]
- PASS: R4 Anya Agent (agent): no Website form or refused notice in Settings, and neither the key nor the site in the page's answers [005-agent-settings-no-form.png]
- PASS: R4 Veer Viewer (viewer): no Website form or refused notice in Settings, and neither the key nor the site in the page's answers [006-viewer-settings-no-form.png]
- PASS: Add it saves http://coach-r4.test:PORT, says "http://coach-r4.test:PORT added. Its forms are accepted within a minute.", and clears both notices [007-owner-settings-added.png]
- PASS: M1: a second site refused seconds after Add it shows at once: "Posts from https://coachmira-r4-site-0042-usrfiles.filesusr.com were refused (1 post)…" [008-owner-settings-second-site.png]
- PASS: L3: with a long site-builder address the phone notice still fits (4 lines, buttons under the words, no sideways scroll) [009-admin-phone-long-address.png]
- PASS: After Add it the site's form works within 5 s (1 tries), as the toast promises ("within a minute") [010-visitor-site-added-works.png]
- PASS: www and bare are one site: http://coach-r4.test:PORT listed, the form at http://www.coach-r4.test:PORT works (contact saved as Website) and isn't noted as refused [011-visitor-www-works.png]
- PASS: Dismiss says "Notice dismissed", the notice stays gone after a reload and the list is kept [012-owner-settings-dismissed.png]
- PASS: M1: right after Dismiss, a visitor on another unlisted site shows at once as "(1 post)" [013-owner-settings-third-site.png]
- PASS: Save with 21 sites says "Your list is full (20 sites). Remove one to add another." and saves nothing [014-owner-settings-full-save.png]
- PASS: Add it with 20 sites listed says "Your list is full (20 sites). Remove one to add another."; the list and the notice stay [015-owner-settings-full-add.png]
- FAIL (LOW): Add it on a page loaded before another tab (or another admin) saved a site rewrites the list from the page's copy plus the refused site, dropping the site saved meanwhile: with 19 shown and 20 saved, the 20th (https://site19-r4.example) was dropped (message "site added", list 20); with 1 shown and 2 saved, https://added-in-another-tab-r4.example was dropped (list now ["http://coach-r4.test:PORT","http://third-r4.test:35923"]) [017-owner-settings-stale-add.png]
- PASS: A known person (R4 Kavya Known) sends 3 messages with another name and an email typed: each "Thanks! We'll message you on WhatsApp soon.", each a note "From the website form:", still one contact and one card, name, email and source unchanged, nobody notified [018-visitor-known-3-sent.png]
- PASS: L2: the 4th post in the hour gets 429 (reason "person") and the visitor reads "We've already got your messages. Please message us on WhatsApp or try again later."; nothing calls them a new lead [019-visitor-known-4th.png]
- PASS: L2: the Spanish snippet says "Ya recibimos tus mensajes. Escríbenos por WhatsApp o inténtalo más tarde." [020-visitor-known-5th-es.png]
- PASS: M2: the card's Activity shows "Website form added a note" for each of the 3 messages, and the Notes filter keeps them [021-owner-known-activity.png]
- PASS: Over the per-minute limit the visitor reads "We can't take more messages right now. Please message us on WhatsApp or try again later." (Spanish "Ahora no podemos recibir más mensajes. Escríbenos por WhatsApp o inténtalo más tarde.") and nothing is saved [024-visitor-busy-es.png]
- PASS: 8 website leads in an hour: owner and admin each get 5 "New website lead" notices and one unread "3 more website leads in the last hour" ("Open the board to see them all."); agent and viewer get none [025-owner-notifications-summary.png]
- PASS: Tapping the summary opens the Opportunity board filtered to Website: all 8 new cards, every chip "Website" [026-owner-summary-opened-board.png]
- PASS: A 9th lead after the summary was read: it reads "4 more website leads in the last hour" and is unread again; no single notice [027-owner-notifications-summary-9th.png]
- PASS: A new WhatsApp chat gets source WhatsApp (contact and card); a chat that starts from a Meta ad gets Meta ad
- PASS: Opportunity board: every card's chip names its channel (WhatsApp, Meta ad, Meta lead form, Website, Referral, Added by hand, Imported, Other) [028-owner-board-chips.png]
- PASS: Activity of the wa card reads "System created the card from a WhatsApp message" [029-owner-activity-wa.png]
- PASS: Activity of the ad card reads "System created the card from a Meta ad" [030-owner-activity-ad.png]
- PASS: Activity of the web card reads "System created the card from the website form" [031-owner-activity-web.png]
- PASS: A card the form opened reads "Website form created the card from the website form" and "Website form added a note" (its message) [032-owner-activity-website-form.png]
- PASS: Contacts: each row carries its channel chip (WhatsApp, Meta ad, Meta lead form, Referral, Added by hand, Imported, Other, Website) [033-owner-contacts-chips.png]
- PASS: Contacts filtered to Website lists only Website contacts (12, the form's new people among them) [034-owner-contacts-filter-website.png]
- FAIL (MEDIUM): Card drag: stage unchanged, in column 0, chip "Meta ad" [037-owner-drag-moved.png]
- PASS: While it loads the Website form card shows 3 shimmer blocks and no loading words [039-owner-shimmer-settings.png]
- PASS: While it loads the board shows 21 shimmer blocks and no loading words [040-owner-shimmer-board.png]
- PASS: Phone, viewer: board chips show, the card sheet has no "Change lead source", the board and Contacts don't scroll sideways [042-viewer-phone-card-sheet.png]

## Notes (measurements)
- Refusals: visitor "Something went wrong. Please try again.", script [403,403,403,403,403,403,403,403]; DB after the burst of 5 and 6 s quiet: {"allowed_origins":[],"refused_origin":"http://coach-r4.test:35923","refused_count":4}; after the 9th: {"allowed_origins":[],"refused_origin":"http://coach-r4.test:35923","refused_count":9}
- Between bursts the shown count lags: 8 refused, Settings would read 4 until another refusal comes (design: counted in memory, written with the next write)
- Phone notice (bare site): {"below":true,"heights":[44,44],"widths":[74,88],"wordsWidth":300,"noticeWidth":326,"lines":3,"partsOnOneLine":true,"over":0}; card controls under 44px: none; sideways {"main":0,"document":0}
- M1 after Add it: post 403 2 s after Add it; DB {"allowed_origins":["http://coach-r4.test:PORT"],"refused_origin":"https://coachmira-r4-site-0042-usrfiles.filesusr.com","refused_count":1}; notice "Posts from https://coachmira-r4-site-0042-usrfiles.filesusr.com were refused (1 post). If it is your site, add it so its forms reach you. Add it Dismiss"
- Phone notice (long Wix address): {"below":true,"heights":[44,44],"widths":[74,88],"wordsWidth":300,"noticeWidth":326,"lines":4,"partsOnOneLine":false,"over":0}; sideways {"main":0,"document":0}
- Add it → the site works after 5 s, 1 tries ("Thanks! We'll message you on WhatsApp soon.")
- The dismissed site posts again 6 s later (403): DB {"allowed_origins":["http://coach-r4.test:PORT"],"refused_origin":"http://third-r4.test:35923","refused_count":1} (shows again: true)
- Stale page Add it with the list full behind it: message false; list 20; includes the site saved meanwhile false
- Stale page Add it (list not full): list became ["http://coach-r4.test:PORT","http://third-r4.test:35923"]
- Known person: ["Thanks! We'll message you on WhatsApp soon.","Thanks! We'll message you on WhatsApp soon.","Thanks! We'll message you on WhatsApp soon."]; 4th 429 {"error":"Your messages are in already, please try later","reason":"person"} → "We've already got your messages. Please message us on WhatsApp or try again later."; es 5th "Ya recibimos tus mensajes. Escríbenos por WhatsApp o inténtalo más tarde."; notes ["From the website form:\nR4 Do you have morning slots?","From the website form:\nR4 Is the plan veg friendly?","From the website form:\nR4 Can I pay monthly?"]; contacts with the number 1; cards 1; notices 4 → 4; contact {"id":"a43b556b-e7af-420f-b4af-5fd853e387c2","name":"R4 Kavya Known","email":null,"lead_source":"whatsapp"}
- Kavya's Activity: ["Website form added a note","Website form added a note","Website form added a note","System created the card from a WhatsApp message"]; Notes filter: ["Website form added a note","Website form added a note","Website form added a note"]
- The agent assigned to Kavya's chat has no Kavya card on the board (card not assigned to them)
- Per-minute limit: first 10 [400,400,400,400,400,400,400,400,400,400]; then "We can't take more messages right now. Please message us on WhatsApp or try again later." / "Ahora no podemos recibir más mensajes. Escríbenos por WhatsApp o inténtalo más tarde."; saved false
- Burst: plain notices per lead [2,2,2,2,2,0,0,0]; summaries [{"who":"owner","title":"3","read":false},{"who":"admin","title":"3","read":false}]; cards ["website","website","website","website","website","website","website","website"]
- After opening it the owner's summary read_at: set
- Card drag "list-top" (press at 70% of the card, on div "Meta ad1m ago" cursor grab; mid-drag {"overlay":1,"dragging":1,"outline":0} [035-owner-drag-mid-list-top.png]): toast false, moved false
- Card drag "column" (press at 50% of the card, on p "+919844500002" cursor grab; mid-drag {"overlay":1,"dragging":1,"outline":0} [036-owner-drag-mid-column.png]): toast false, moved false
- Card move by keyboard: moved false
- Console errors on the board during the drag: none
- Findings: 2; uncaught page errors: 0

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 001-owner-settings-form-off.png | /settings?tab=deals | R4 Mira Owner (owner): Settings › Website form before any site is listed: the form-off notice and the site-builder help line |
| 2 | 002-visitor-site-not-listed.png | http://coach-r4.test:PORT/ | Visitor: The coach's site before it is listed: the form says "Something went wrong. Please try again." |
| 3 | 003-owner-settings-refused-9.png | /settings?tab=deals | R4 Mira Owner (owner): After 9 refused posts from http://coach-r4.test:PORT: "Posts from http://coach-r4.test:PORT were refused (9 posts). If it is your site, add it so its forms reach you. Add it Dismiss" |
| 4 | 004-admin-phone-refused-notice.png | /settings?tab=deals | R4 Dhruv Admin (admin): Phone, dark: the admin's refused-site notice; layout {"below":true,"heights":[44,44],"widths":[74,88],"wordsWidth":300,"noticeWidth":326,"lines":3,"partsOnOneLine":true,"over":0} |
| 5 | 005-agent-settings-no-form.png | /settings?tab=deals | R4 Anya Agent (agent): R4 Anya Agent: Settings › Deals tab, no Website form and no refused-site notice |
| 6 | 006-viewer-settings-no-form.png | /settings?tab=deals | R4 Veer Viewer (viewer): R4 Veer Viewer: Settings › Deals tab, no Website form and no refused-site notice |
| 7 | 007-owner-settings-added.png | /settings?tab=deals | R4 Mira Owner (owner): Add it: toast true, notice gone true, list ["http://coach-r4.test:PORT"] |
| 8 | 008-owner-settings-second-site.png | /settings?tab=deals | R4 Mira Owner (owner): Seconds after Add it, a post from https://coachmira-r4-site-0042-usrfiles.filesusr.com (403): "Posts from https://coachmira-r4-site-0042-usrfiles.filesusr.com were refused (1 post). If it is your site, add it so its forms reach you. Add it Dismiss" |
| 9 | 009-admin-phone-long-address.png | /settings?tab=deals | R4 Dhruv Admin (admin): Phone, light: the notice with the long Wix address; layout {"below":true,"heights":[44,44],"widths":[74,88],"wordsWidth":300,"noticeWidth":326,"lines":4,"partsOnOneLine":false,"over":0} |
| 10 | 010-visitor-site-added-works.png | http://coach-r4.test:PORT/ | Visitor: After Add it: "Thanks! We'll message you on WhatsApp soon." after 5 s (1 tries) |
| 11 | 011-visitor-www-works.png | http://www.coach-r4.test:PORT/plans | Visitor: The same form at http://www.coach-r4.test:PORT: "Thanks! We'll message you on WhatsApp soon." |
| 12 | 012-owner-settings-dismissed.png | /settings?tab=deals | R4 Mira Owner (owner): Dismiss: toast true, gone true, after a reload 0 notices; list ["http://coach-r4.test:PORT"] |
| 13 | 013-owner-settings-third-site.png | /settings?tab=deals | R4 Mira Owner (owner): Straight after Dismiss a visitor on http://third-r4.test:PORT ("Something went wrong. Please try again."): "Posts from http://third-r4.test:PORT were refused (1 post). If it is your site, add it so its forms reach you. Add it Dismiss" |
| 14 | 014-owner-settings-full-save.png | /settings?tab=deals | R4 Mira Owner (owner): Save with 21 sites: "Your list is full (20 sites). Remove one to add another."; saved list 1 |
| 15 | 015-owner-settings-full-add.png | /settings?tab=deals | R4 Mira Owner (owner): Add it with 20 listed: "Your list is full (20 sites). Remove one to add another."; list 20, notice still there |
| 16 | 016-owner-settings-full-stale.png | /settings?tab=deals | R4 Mira Owner (owner): Page showed 19, the 20th saved meanwhile; Add it: "other message"; list 20 |
| 17 | 017-owner-settings-stale-add.png | /settings?tab=deals | R4 Mira Owner (owner): Add it on a page loaded before another tab saved a site: list now ["http://coach-r4.test:PORT","http://third-r4.test:35923"] |
| 18 | 018-visitor-known-3-sent.png | http://coach-r4.test:PORT/ | Visitor: Phone: a known person sends 3 messages: "Thanks! We'll message you on WhatsApp soon.", "Thanks! We'll message you on WhatsApp soon.", "Thanks! We'll message you on WhatsApp soon." |
| 19 | 019-visitor-known-4th.png | http://coach-r4.test:PORT/ | Visitor: Phone: the 4th post in the hour (HTTP 429): "We've already got your messages. Please message us on WhatsApp or try again later." |
| 20 | 020-visitor-known-5th-es.png | http://coach-r4.test:PORT/es | Visitor: Phone, the Spanish snippet: a 5th post: "Ya recibimos tus mensajes. Escríbenos por WhatsApp o inténtalo más tarde." |
| 21 | 021-owner-known-activity.png | /boards | R4 Mira Owner (owner): Kavya's card Activity: 3 "Website form added a note" lines |
| 22 | 022-owner-known-activity-notes.png | /boards | R4 Mira Owner (owner): The Notes filter: ["Website form added a note","Website form added a note","Website form added a note"] |
| 23 | 023-visitor-busy.png | http://coach-r4.test:PORT/ | Visitor: The same visitor's 11th post in a minute: "We can't take more messages right now. Please message us on WhatsApp or try again later." |
| 24 | 024-visitor-busy-es.png | http://coach-r4.test:PORT/es | Visitor: The Spanish snippet, same visitor: "Ahora no podemos recibir más mensajes. Escríbenos por WhatsApp o inténtalo más tarde." |
| 25 | 025-owner-notifications-summary.png | /notifications | R4 Mira Owner (owner): Owner › Notifications after 8 website leads: 5 single notices and "3 more website leads in the last hour" |
| 26 | 026-owner-summary-opened-board.png | /boards?source=website | R4 Mira Owner (owner): The summary opened /boards?source=website: 8/8 burst cards, chips Website |
| 27 | 027-owner-notifications-summary-9th.png | /notifications | R4 Mira Owner (owner): After a 9th lead the summary reads "4 more website leads in the last hour" and is unread again |
| 28 | 028-owner-board-chips.png | /boards | R4 Mira Owner (owner): Opportunity board: chips Meta ad, WhatsApp, Website, Other, Imported, Added by hand, Referral, Meta lead form |
| 29 | 029-owner-activity-wa.png | /boards | R4 Mira Owner (owner): Activity of the wa card: ["System created the card from a WhatsApp message","WhatsApp 1 message, no reply yet"] |
| 30 | 030-owner-activity-ad.png | /boards | R4 Mira Owner (owner): Activity of the ad card: ["System added the tag Meta ad","WhatsApp 1 message, no reply yet"] |
| 31 | 031-owner-activity-web.png | /boards | R4 Mira Owner (owner): Activity of the web card: ["System created the card from the website form"] |
| 32 | 032-owner-activity-website-form.png | /boards | R4 Mira Owner (owner): Activity of a card the form opened: ["Website form created the card from the website form","Website form added a note"] |
| 33 | 033-owner-contacts-chips.png | /contacts | R4 Mira Owner (owner): Contacts: chips WhatsApp, Meta ad, Meta lead form, Referral, Added by hand, Imported, Other, Website |
| 34 | 034-owner-contacts-filter-website.png | /contacts?source=website | R4 Mira Owner (owner): Contacts filtered to Website: 12 rows |
| 35 | 035-owner-drag-mid-list-top.png | /boards | R4 Mira Owner (owner): mid-drag (list-top), the mouse still pressed over Replied |
| 36 | 036-owner-drag-mid-column.png | /boards | R4 Mira Owner (owner): mid-drag (column), the mouse still pressed over Replied |
| 37 | 037-owner-drag-moved.png | /boards | R4 Mira Owner (owner): Meera's card dragged to Replied: in column 0, chip "Meta ad" |
| 38 | 038-owner-drag-activity.png | /boards | R4 Mira Owner (owner): Meera's Activity after the drag: ["System created the card from a Meta ad"] |
| 39 | 039-owner-shimmer-settings.png | /settings?tab=deals | R4 Mira Owner (owner): Settings › Website form while its data is held back: 3 shimmer blocks, loading word none |
| 40 | 040-owner-shimmer-board.png | /boards | R4 Mira Owner (owner): Boards while its data is held back: 21 shimmer blocks, loading word none |
| 41 | 041-viewer-phone-board.png | /boards | R4 Veer Viewer (viewer): Phone, viewer: the Opportunity board with 21 chips; sideways {"main":0,"document":0} |
| 42 | 042-viewer-phone-card-sheet.png | /boards | R4 Veer Viewer (viewer): Phone, viewer: a Website card's sheet; "Change lead source" buttons 0 |
| 43 | 043-viewer-phone-contacts.png | /contacts | R4 Veer Viewer (viewer): Phone, viewer: Contacts; sideways {"main":0,"document":0} |

Uncaught page errors: 0
