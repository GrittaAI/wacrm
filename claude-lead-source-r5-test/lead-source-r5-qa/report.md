# Lead source (part 5) round 5: tester browser run

## Findings
- MEDIUM: Refusals in a quick burst: Settings did not catch up to 8 within 15 s without another refusal (took -1 s, last seen 7; DB right after the burst 4) [003-owner-settings-refused-caught-up-8.png]
- MEDIUM: A second quick burst: Settings did not reach 12 within 15 s (took -1 s, last seen 11; DB right after 7) [004-owner-settings-refused-caught-up-12.png]
- LOW: Refused count settled at 11, expected exactly 12 (no double counting) [004-owner-settings-refused-caught-up-12.png]
- LOW: Refused count (L1): 12 posts refused in three bursts, Settings says "(11 posts)" [005-owner-settings-refused-12.png]
- MEDIUM: One IPv4 visitor in 7 spellings was not counted as one: first 10 [400,400,400,400,400,400,400,400,400,400], 11th 429 {"error":"Rate limit exceeded","retry_after_seconds":60}, another visitor 400 [034-visitor-busy-ipv6-spellings-es.png]
- MEDIUM: Card drag: stage unchanged, in column 0, chip "Meta ad" [048-owner-drag-moved.png]

## Checks
- PASS: With no site listed Settings says the form is off and shows the site-builder help line [001-owner-settings-form-off.png]
- FAIL (MEDIUM): Refusals in a quick burst: Settings did not catch up to 8 within 15 s without another refusal (took -1 s, last seen 7; DB right after the burst 4) [003-owner-settings-refused-caught-up-8.png]
- FAIL (MEDIUM): A second quick burst: Settings did not reach 12 within 15 s (took -1 s, last seen 11; DB right after 7) [004-owner-settings-refused-caught-up-12.png]
- FAIL (LOW): Refused count settled at 11, expected exactly 12 (no double counting) [004-owner-settings-refused-caught-up-12.png]
- FAIL (LOW): Refused count (L1): 12 posts refused in three bursts, Settings says "(11 posts)" [005-owner-settings-refused-12.png]
- PASS: Every control on the Website form card, Add it and Dismiss included, shows the hand cursor [005-owner-settings-refused-12.png]
- PASS: L3: on a phone Add it and Dismiss sit under the words (44/44 px tall), the words use the notice's width (300/326 px, 3 lines), the address doesn't break mid-part [006-admin-phone-refused-notice.png]
- PASS: Phone: every control on the Website form card (copy, sites box, country code, save, notice buttons) is at least 44px [006-admin-phone-refused-notice.png]
- PASS: R5 Anya Agent (agent): no Website form or refused notice in Settings, and neither the key nor the site in the page's answers [007-agent-settings-no-form.png]
- PASS: R5 Veer Viewer (viewer): no Website form or refused notice in Settings, and neither the key nor the site in the page's answers [008-viewer-settings-no-form.png]
- PASS: Add it saves http://coach-r5.test:PORT, says "http://coach-r5.test:PORT added. Its forms are accepted within a minute.", and clears both notices [009-owner-settings-added.png]
- PASS: M1: a second site refused seconds after Add it shows at once: "Posts from https://coachmira-r5-site-0042-usrfiles.filesusr.com were refused (1 post)…" [010-owner-settings-second-site.png]
- PASS: L3: with a long site-builder address the phone notice still fits (4 lines, buttons under the words, no sideways scroll) [011-admin-phone-long-address.png]
- PASS: After Add it the site's form works within 5 s (1 tries), as the toast promises ("within a minute") [012-visitor-site-added-works.png]
- PASS: www and bare are one site: http://coach-r5.test:PORT listed, the form at http://www.coach-r5.test:PORT works (contact saved as Website) and isn't noted as refused [013-visitor-www-works.png]
- PASS: Dismiss says "Notice dismissed", the notice stays gone after a reload and the list is kept [014-owner-settings-dismissed.png]
- PASS: M1: right after Dismiss, a visitor on another unlisted site shows at once as "(1 post)" [015-owner-settings-third-site.png]
- PASS: Two people: the admin saves https://admin-site-r5.example, the owner (page loaded before) presses Add it: both kept (3 sites in the database and in the owner's box), notice gone [017-owner-two-add-it-keeps-admin-site.png]
- PASS: A Save on a page that is behind is refused with "Someone changed the site list while you were editing. Your changes are on the new list now: check it and save again.", changes nothing, and the box shows the new list with the admin's own addition (4 sites) [018-admin-two-stale-save-told.png]
- PASS: Saving again keeps every site: 4 sites, the owner's http://other-r5.test:PORT included [019-admin-two-stale-save-again.png]
- PASS: A stale Save that takes a site off and adds one: told the list changed; the box keeps the removal and the addition and the admin's https://admin-second-r5.example [020-owner-two-stale-save-merged.png]
- PASS: Saving again stores exactly that list (4 sites) [021-owner-two-stale-save-merged-saved.png]
- PASS: Dismiss doesn't change the site list: with the admin's https://admin-during-dismiss-r5.example saved meanwhile, Dismiss clears only the notice and the owner's box shows all 5 sites [022-owner-two-dismiss-keeps-list.png]
- PASS: 19 sites shown and the admin saved the 20th: Add it says "Your list is full (20 sites). Remove one to add another.", changes nothing, the box now shows the 20 saved sites and the notice stays [024-owner-two-add-it-list-full-box.png]
- PASS: Save with 21 sites says "Your list is full (20 sites). Remove one to add another." and saves nothing [025-owner-two-save-21.png]
- PASS: A known person (R5 Kavya Known) sends 3 messages with another name and an email typed: each "Thanks! We'll message you on WhatsApp soon.", each a note "From the website form:", still one contact and one card, name, email and source unchanged, nobody notified [026-visitor-known-3-sent.png]
- PASS: L2: the 4th post in the hour gets 429 (reason "person") and the visitor reads "We've already got your messages. Please message us on WhatsApp or try again later."; nothing calls them a new lead [027-visitor-known-4th.png]
- PASS: L2: the Spanish snippet says "Ya recibimos tus mensajes. Escríbenos por WhatsApp o inténtalo más tarde." [028-visitor-known-5th-es.png]
- PASS: M2: the card's Activity shows "Website form added a note" for each of the 3 messages, and the Notes filter keeps them [029-owner-known-activity.png]
- PASS: Over the per-minute limit the visitor reads "We can't take more messages right now. Please message us on WhatsApp or try again later." (Spanish "Ahora no podemos recibir más mensajes. Escríbenos por WhatsApp o inténtalo más tarde.") and nothing is saved [032-visitor-busy-es.png]
- PASS: One IPv6 visitor written long, short, upper case and bracketed (CloudFront viewer header vs X-Forwarded-For differing each time) counts as one: the 11th reads "We can't take more messages right now. Please message us on WhatsApp or try again later." (Spanish "Ahora no podemos recibir más mensajes. Escríbenos por WhatsApp o inténtalo más tarde."), another IPv6 visitor still gets through [033-visitor-busy-ipv6-spellings.png]
- FAIL (MEDIUM): One IPv4 visitor in 7 spellings was not counted as one: first 10 [400,400,400,400,400,400,400,400,400,400], 11th 429 {"error":"Rate limit exceeded","retry_after_seconds":60}, another visitor 400 [034-visitor-busy-ipv6-spellings-es.png]
- PASS: 4 website leads at the same moment after 5: owner and admin each have exactly one unread "4 more website leads in the last hour" and 5 single notices; no single notice for the 4; agent and viewer none [035-owner-notifications-summary-4-at-once.png]
- PASS: The menu badge reads "9", matching the 9 unread in the database [035-owner-notifications-summary-4-at-once.png]
- PASS: Phone: the admin's Notifications shows the one "4 more website leads in the last hour" [036-admin-phone-notifications-summary.png]
- PASS: Tapping the summary opens the Opportunity board filtered to Website: all 9 new cards, every chip "Website" [037-owner-summary-opened-board.png]
- PASS: Opening the summary marks the owner's read and leaves the admin's unread [037-owner-summary-opened-board.png]
- PASS: A 10th lead after the summary was read: it reads "5 more website leads in the last hour" and is unread again for the owner and the admin; no single notice; still one summary item [038-owner-notifications-summary-10th.png]
- PASS: The menu badge: none after Mark all as read, "1" right after a reload once the 10th lead made the summary unread again [038-owner-notifications-summary-10th.png]
- PASS: A new WhatsApp chat gets source WhatsApp (contact and card); a chat that starts from a Meta ad gets Meta ad
- PASS: Opportunity board: every card's chip names its channel (WhatsApp, Meta ad, Meta lead form, Website, Referral, Added by hand, Imported, Other) [039-owner-board-chips.png]
- PASS: Activity of the wa card reads "System created the card from a WhatsApp message" [040-owner-activity-wa.png]
- PASS: Activity of the ad card reads "System created the card from a Meta ad" [041-owner-activity-ad.png]
- PASS: Activity of the web card reads "System created the card from the website form" [042-owner-activity-web.png]
- PASS: A card the form opened reads "Website form created the card from the website form" and "Website form added a note" (its message) [043-owner-activity-website-form.png]
- PASS: Contacts: each row carries its channel chip (WhatsApp, Meta ad, Meta lead form, Referral, Added by hand, Imported, Other, Website) [044-owner-contacts-chips.png]
- PASS: Contacts filtered to Website lists only Website contacts (13, the form's new people among them) [045-owner-contacts-filter-website.png]
- FAIL (MEDIUM): Card drag: stage unchanged, in column 0, chip "Meta ad" [048-owner-drag-moved.png]
- PASS: While it loads the Website form card shows 3 shimmer blocks and no loading words [050-owner-shimmer-settings.png]
- PASS: While it loads the board shows 21 shimmer blocks and no loading words [051-owner-shimmer-board.png]
- PASS: Phone, viewer: board chips show, the card sheet has no "Change lead source", the board and Contacts don't scroll sideways [053-viewer-phone-card-sheet.png]

## Notes (measurements)
- Burst catch-up 1: statuses [403,403,403,403,403,403,403]; DB right after the burst 4; Settings showed 8 after -1 s (last seen 7)
- Burst catch-up 2: DB right after 7; Settings showed 12 after -1 s (last seen 11)
- Phone notice (bare site): {"below":true,"heights":[44,44],"widths":[74,88],"wordsWidth":300,"noticeWidth":326,"lines":3,"partsOnOneLine":true,"over":0}; card controls under 44px: none; sideways {"main":0,"document":0}
- M1 after Add it: post 403 2 s after Add it; DB {"allowed_origins":["http://coach-r5.test:PORT"],"refused_origin":"https://coachmira-r5-site-0042-usrfiles.filesusr.com","refused_count":1}; notice "Posts from https://coachmira-r5-site-0042-usrfiles.filesusr.com were refused (1 post). If it is your site, add it so its forms reach you. Add it Dismiss"
- Phone notice (long Wix address): {"below":true,"heights":[44,44],"widths":[74,88],"wordsWidth":300,"noticeWidth":326,"lines":4,"partsOnOneLine":false,"over":0}; sideways {"main":0,"document":0}
- Add it → the site works after 5 s, 1 tries ("Thanks! We'll message you on WhatsApp soon.")
- The dismissed site posts again 6 s later (403): DB {"allowed_origins":["http://coach-r5.test:PORT"],"refused_origin":"http://third-r5.test:41621","refused_count":1} (shows again: true)
- Two people, start: post 403; DB {"allowed_origins":["http://coach-r5.test:PORT"],"refused_origin":"http://other-r5.test:41621","refused_count":1}; owner notice "Posts from http://other-r5.test:PORT were refused (1 post). If it is your site, add it so its forms reach you. Add it Dismiss"; admin notice "Posts from http://other-r5.test:PORT were refused (1 post). If it is your site, add it so its forms reach you. Add it Dismiss"
- Two people 1 (Add it on a stale page): admin toast true; owner toast true; DB {"allowed_origins":["http://coach-r5.test:PORT","http://other-r5.test:41621","https://admin-site-r5.example"],"refused_origin":null,"refused_count":0}; owner box ["http://coach-r5.test:PORT","http://other-r5.test:41621","https://admin-site-r5.example"]; notice gone true
- Two people 5 (full): shown 19; admin toast true; full toast true; DB 20 sites, refused http://other-r5.test:PORT; box 20
- Known person: ["Thanks! We'll message you on WhatsApp soon.","Thanks! We'll message you on WhatsApp soon.","Thanks! We'll message you on WhatsApp soon."]; 4th 429 {"error":"Your messages are in already, please try later","reason":"person"} → "We've already got your messages. Please message us on WhatsApp or try again later."; es 5th "Ya recibimos tus mensajes. Escríbenos por WhatsApp o inténtalo más tarde."; notes ["From the website form:\nR5 Do you have morning slots?","From the website form:\nR5 Is the plan veg friendly?","From the website form:\nR5 Can I pay monthly?"]; contacts with the number 1; cards 1; notices 4 → 4; contact {"id":"5a59dc13-f2f3-4382-a8ef-5fdcb691e485","name":"R5 Kavya Known","email":null,"lead_source":"whatsapp"}
- Kavya's Activity: ["Website form added a note","Website form added a note","Website form added a note","System created the card from a WhatsApp message"]; Notes filter: ["Website form added a note","Website form added a note","Website form added a note"]
- The agent assigned to Kavya's chat has no Kavya card on the board (card not assigned to them)
- Per-minute limit: first 10 [400,400,400,400,400,400,400,400,400,400]; then "We can't take more messages right now. Please message us on WhatsApp or try again later." / "Ahora no podemos recibir más mensajes. Escríbenos por WhatsApp o inténtalo más tarde."; saved false
- IPv6 spellings: first 10 [400,400,400,400,400,400,400,400,400,400]; 11th (browser) "We can't take more messages right now. Please message us on WhatsApp or try again later.", 12th (es) "Ahora no podemos recibir más mensajes. Escríbenos por WhatsApp o inténtalo más tarde."; another IPv6 visitor 400; saved false
- IPv4 spellings: first 10 [400,400,400,400,400,400,400,400,400,400]; 11th (::FFFF:) 429 {"error":"Rate limit exceeded","retry_after_seconds":60}; another IPv4 visitor 400
- Summary: posts 6-9 200/200/200/200; plain notices per lead [2,2,2,2,2,0,0,0,0]; summaries [["owner","4",false],["admin","4",false]]; agent/viewer notices 0
- Admin phone Notifications: shown true, items 1; under 44px: none
- 10th lead: 200; summaries [["owner","5",false],["admin","5",false]]; plain notices 0; badge before "", after "1"; unread 1
- Card drag "list-top" (press at 70% of the card, on div "Meta ad3m ago" cursor grab; mid-drag {"overlay":1,"dragging":1,"outline":0} [046-owner-drag-mid-list-top.png]): toast false, moved false
- Card drag "column" (press at 50% of the card, on p "+919844500002" cursor grab; mid-drag {"overlay":1,"dragging":1,"outline":0} [047-owner-drag-mid-column.png]): toast false, moved false
- Card move by keyboard: moved false
- Console errors on the board during the drag: none
- Findings: 6; uncaught page errors: 0

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 001-owner-settings-form-off.png | /settings?tab=deals | R5 Mira Owner (owner): Settings › Website form before any site is listed: the form-off notice and the site-builder help line |
| 2 | 002-visitor-site-not-listed.png | http://coach-r5.test:PORT/ | Visitor: The coach's site before it is listed: the form says "Something went wrong. Please try again." |
| 3 | 003-owner-settings-refused-caught-up-8.png | /settings?tab=deals | R5 Mira Owner (owner): 8 refusals in two bursts, then none: Settings read "(7 posts)" not within 25 s (database had 4 right after the burst) |
| 4 | 004-owner-settings-refused-caught-up-12.png | /settings?tab=deals | R5 Mira Owner (owner): 4 more at once right after: Settings read "(11 posts)" not within 25 s (database had 7 right after) |
| 5 | 005-owner-settings-refused-12.png | /settings?tab=deals | R5 Mira Owner (owner): After 12 refused posts from http://coach-r5.test:PORT: "Posts from http://coach-r5.test:PORT were refused (11 posts). If it is your site, add it so its forms reach you. Add it Dismiss" |
| 6 | 006-admin-phone-refused-notice.png | /settings?tab=deals | R5 Dhruv Admin (admin): Phone, dark: the admin's refused-site notice; layout {"below":true,"heights":[44,44],"widths":[74,88],"wordsWidth":300,"noticeWidth":326,"lines":3,"partsOnOneLine":true,"over":0} |
| 7 | 007-agent-settings-no-form.png | /settings?tab=deals | R5 Anya Agent (agent): R5 Anya Agent: Settings › Deals tab, no Website form and no refused-site notice |
| 8 | 008-viewer-settings-no-form.png | /settings?tab=deals | R5 Veer Viewer (viewer): R5 Veer Viewer: Settings › Deals tab, no Website form and no refused-site notice |
| 9 | 009-owner-settings-added.png | /settings?tab=deals | R5 Mira Owner (owner): Add it: toast true, notice gone true, list ["http://coach-r5.test:PORT"] |
| 10 | 010-owner-settings-second-site.png | /settings?tab=deals | R5 Mira Owner (owner): Seconds after Add it, a post from https://coachmira-r5-site-0042-usrfiles.filesusr.com (403): "Posts from https://coachmira-r5-site-0042-usrfiles.filesusr.com were refused (1 post). If it is your site, add it so its forms reach you. Add it Dismiss" |
| 11 | 011-admin-phone-long-address.png | /settings?tab=deals | R5 Dhruv Admin (admin): Phone, light: the notice with the long Wix address; layout {"below":true,"heights":[44,44],"widths":[74,88],"wordsWidth":300,"noticeWidth":326,"lines":4,"partsOnOneLine":false,"over":0} |
| 12 | 012-visitor-site-added-works.png | http://coach-r5.test:PORT/ | Visitor: After Add it: "Thanks! We'll message you on WhatsApp soon." after 5 s (1 tries) |
| 13 | 013-visitor-www-works.png | http://www.coach-r5.test:PORT/plans | Visitor: The same form at http://www.coach-r5.test:PORT: "Thanks! We'll message you on WhatsApp soon." |
| 14 | 014-owner-settings-dismissed.png | /settings?tab=deals | R5 Mira Owner (owner): Dismiss: toast true, gone true, after a reload 0 notices; list ["http://coach-r5.test:PORT"] |
| 15 | 015-owner-settings-third-site.png | /settings?tab=deals | R5 Mira Owner (owner): Straight after Dismiss a visitor on http://third-r5.test:PORT ("Something went wrong. Please try again."): "Posts from http://third-r5.test:PORT were refused (1 post). If it is your site, add it so its forms reach you. Add it Dismiss" |
| 16 | 016-admin-two-admin-saves-site.png | /settings?tab=deals | R5 Dhruv Admin (admin): Phone: the admin saves https://admin-site-r5.example while the owner's Settings is open (toast true) |
| 17 | 017-owner-two-add-it-keeps-admin-site.png | /settings?tab=deals | R5 Mira Owner (owner): Add it on a page loaded before the admin saved https://admin-site-r5.example: list ["http://coach-r5.test:PORT","http://other-r5.test:41621","https://admin-site-r5.example"]; box ["http://coach-r5.test:PORT","http://other-r5.test:41621","https://admin-site-r5.example"] |
| 18 | 018-admin-two-stale-save-told.png | /settings?tab=deals | R5 Dhruv Admin (admin): Phone: the admin saves a page that is behind: toast "Someone changed the site list while you were editing. Your changes are on the new list now: check it and save again."; box ["http://coach-r5.test:PORT","http://other-r5.test:41621","https://admin-site-r5.example","https://admin-second-r5.example"] |
| 19 | 019-admin-two-stale-save-again.png | /settings?tab=deals | R5 Dhruv Admin (admin): Phone: the admin saves again: toast true; list ["http://coach-r5.test:PORT","http://other-r5.test:41621","https://admin-second-r5.example","https://admin-site-r5.example"] |
| 20 | 020-owner-two-stale-save-merged.png | /settings?tab=deals | R5 Mira Owner (owner): The owner took https://admin-site-r5.example off and added https://owner-site-r5.example on a page that is behind: toast "Someone changed the site list while you were editing. Your changes are on the new list now: check it and save again."; box ["http://coach-r5.test:PORT","http://other-r5.test:41621","https://admin-second-r5.example","https://owner-site-r5.example"] |
| 21 | 021-owner-two-stale-save-merged-saved.png | /settings?tab=deals | R5 Mira Owner (owner): Saved again: ["http://coach-r5.test:PORT","http://other-r5.test:41621","https://admin-second-r5.example","https://owner-site-r5.example"] |
| 22 | 022-owner-two-dismiss-keeps-list.png | /settings?tab=deals | R5 Mira Owner (owner): Dismiss on a page loaded before the admin saved https://admin-during-dismiss-r5.example: list ["http://coach-r5.test:PORT","http://other-r5.test:41621","https://admin-during-dismiss-r5.example","https://admin-second-r5.example","https://owner-site-r5.example"]; box ["http://coach-r5.test:PORT","http://other-r5.test:41621","https://admin-during-dismiss-r5.example","https://admin-second-r5.example","https://owner-site-r5.example"] |
| 23 | 023-owner-two-add-it-list-full.png | /settings?tab=deals | R5 Mira Owner (owner): 19 shown, the admin saved the 20th; Add it: "Your list is full (20 sites). Remove one to add another."; box 20 sites, notice still there 1 |
| 24 | 024-owner-two-add-it-list-full-box.png | /settings?tab=deals | R5 Mira Owner (owner): The box after "list full": 20 sites, the admin's https://full19-r5.example among them true |
| 25 | 025-owner-two-save-21.png | /settings?tab=deals | R5 Mira Owner (owner): Save with 21 sites: "Your list is full (20 sites). Remove one to add another."; saved 20 |
| 26 | 026-visitor-known-3-sent.png | http://coach-r5.test:PORT/ | Visitor: Phone: a known person sends 3 messages: "Thanks! We'll message you on WhatsApp soon.", "Thanks! We'll message you on WhatsApp soon.", "Thanks! We'll message you on WhatsApp soon." |
| 27 | 027-visitor-known-4th.png | http://coach-r5.test:PORT/ | Visitor: Phone: the 4th post in the hour (HTTP 429): "We've already got your messages. Please message us on WhatsApp or try again later." |
| 28 | 028-visitor-known-5th-es.png | http://coach-r5.test:PORT/es | Visitor: Phone, the Spanish snippet: a 5th post: "Ya recibimos tus mensajes. Escríbenos por WhatsApp o inténtalo más tarde." |
| 29 | 029-owner-known-activity.png | /boards | R5 Mira Owner (owner): Kavya's card Activity: 3 "Website form added a note" lines |
| 30 | 030-owner-known-activity-notes.png | /boards | R5 Mira Owner (owner): The Notes filter: ["Website form added a note","Website form added a note","Website form added a note"] |
| 31 | 031-visitor-busy.png | http://coach-r5.test:PORT/ | Visitor: The same visitor's 11th post in a minute: "We can't take more messages right now. Please message us on WhatsApp or try again later." |
| 32 | 032-visitor-busy-es.png | http://coach-r5.test:PORT/es | Visitor: The Spanish snippet, same visitor: "Ahora no podemos recibir más mensajes. Escríbenos por WhatsApp o inténtalo más tarde." |
| 33 | 033-visitor-busy-ipv6-spellings.png | http://coach-r5.test:PORT/ | Visitor: Phone: the 11th post in a minute from one IPv6 visitor written 6 ways: "We can't take more messages right now. Please message us on WhatsApp or try again later." |
| 34 | 034-visitor-busy-ipv6-spellings-es.png | http://coach-r5.test:PORT/es | Visitor: Phone, Spanish snippet, same IPv6 visitor: "Ahora no podemos recibir más mensajes. Escríbenos por WhatsApp o inténtalo más tarde." |
| 35 | 035-owner-notifications-summary-4-at-once.png | /notifications | R5 Mira Owner (owner): Owner › Notifications after 9 website leads (4 at once): 5 single notices, 1 summary "4 more website leads in the last hour"; badge "9", unread in the database 9 |
| 36 | 036-admin-phone-notifications-summary.png | /notifications | R5 Dhruv Admin (admin): Phone: the admin's Notifications: 1 summary "4 more website leads in the last hour" |
| 37 | 037-owner-summary-opened-board.png | /boards?source=website | R5 Mira Owner (owner): The summary opened /boards?source=website: 9/9 new cards, chips Website |
| 38 | 038-owner-notifications-summary-10th.png | /notifications | R5 Mira Owner (owner): After Mark all as read (badge "") and a 10th lead (HTTP 200): "5 more website leads in the last hour", 1 summary item, badge "1" right after the reload |
| 39 | 039-owner-board-chips.png | /boards | R5 Mira Owner (owner): Opportunity board: chips Meta ad, WhatsApp, Website, Other, Imported, Added by hand, Referral, Meta lead form |
| 40 | 040-owner-activity-wa.png | /boards | R5 Mira Owner (owner): Activity of the wa card: ["System created the card from a WhatsApp message","WhatsApp 1 message, no reply yet"] |
| 41 | 041-owner-activity-ad.png | /boards | R5 Mira Owner (owner): Activity of the ad card: ["System added the tag Meta ad","WhatsApp 1 message, no reply yet"] |
| 42 | 042-owner-activity-web.png | /boards | R5 Mira Owner (owner): Activity of the web card: ["System created the card from the website form"] |
| 43 | 043-owner-activity-website-form.png | /boards | R5 Mira Owner (owner): Activity of a card the form opened: ["Website form created the card from the website form","Website form added a note"] |
| 44 | 044-owner-contacts-chips.png | /contacts | R5 Mira Owner (owner): Contacts: chips WhatsApp, Meta ad, Meta lead form, Referral, Added by hand, Imported, Other, Website |
| 45 | 045-owner-contacts-filter-website.png | /contacts?source=website | R5 Mira Owner (owner): Contacts filtered to Website: 13 rows |
| 46 | 046-owner-drag-mid-list-top.png | /boards | R5 Mira Owner (owner): mid-drag (list-top), the mouse still pressed over Replied |
| 47 | 047-owner-drag-mid-column.png | /boards | R5 Mira Owner (owner): mid-drag (column), the mouse still pressed over Replied |
| 48 | 048-owner-drag-moved.png | /boards | R5 Mira Owner (owner): Meera's card dragged to Replied: in column 0, chip "Meta ad" |
| 49 | 049-owner-drag-activity.png | /boards | R5 Mira Owner (owner): Meera's Activity after the drag: ["System created the card from a Meta ad"] |
| 50 | 050-owner-shimmer-settings.png | /settings?tab=deals | R5 Mira Owner (owner): Settings › Website form while its data is held back: 3 shimmer blocks, loading word none |
| 51 | 051-owner-shimmer-board.png | /boards | R5 Mira Owner (owner): Boards while its data is held back: 21 shimmer blocks, loading word none |
| 52 | 052-viewer-phone-board.png | /boards | R5 Veer Viewer (viewer): Phone, viewer: the Opportunity board with 22 chips; sideways {"main":0,"document":0} |
| 53 | 053-viewer-phone-card-sheet.png | /boards | R5 Veer Viewer (viewer): Phone, viewer: a Website card's sheet; "Change lead source" buttons 0 |
| 54 | 054-viewer-phone-contacts.png | /contacts | R5 Veer Viewer (viewer): Phone, viewer: Contacts; sideways {"main":0,"document":0} |

Uncaught page errors: 0
