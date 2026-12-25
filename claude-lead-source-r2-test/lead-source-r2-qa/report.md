# Lead source (part 5) round 2: tester browser run

## Findings
- MEDIUM: A second form from the same visitor with a new message, while their card is open, is answered "Thanks! We'll message you on WhatsApp soon." but the message is saved nowhere in the CRM (not on the contact's notes, not on the card); it only shows in the owner's/admin's notification text. Steps: send the form, then send it again from the same number with a different message; open the contact and the card.
- LOW: A visitor who mistypes their WhatsApp number (e.g. "98-331") sees only "Something went wrong. Please try again."; nothing says the number is the problem, so they retry the same thing. The endpoint answers 400 {fields:["phone"]} but the snippet doesn't use it (the no-JavaScript page does say "check your WhatsApp number").
- HIGH: Kabir's ad: cards [["website",{}]], contact manual {}
- LOW: The public API keeps lead_source_detail.page_url "javascript:alert(1)" as given (the website form keeps only http(s) addresses). It shows as text, not a link, so nothing runs, but it is stored unchecked.
- LOW: After changing Wasim's source in the contact panel, his row in the Contacts list still shows "WhatsApp" until the page is reloaded
- LOW: On a board filtered to a source (e.g. Meta ad), changing a card's lead source in its sheet closes the sheet straight away (the card leaves the filtered list), so the "Lead source saved" result and the card's Activity can't be seen without clearing the filter. Steps: /boards?source=meta_ad, open a card, Change lead source → Other, Save.
- LOW: owner: the tile counts cards the board doesn't show. A Website card opened 70 days ago and won 45 days ago counts in "90 days" (Website 9/1), but the Opportunity board (and the filtered board the row opens) hides closed cards older than 30 days, while the tile's note says "The board shows every card from a source, whenever it came in". Numbers: 90 days: tile {"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"} vs board {"other":"2/1","referral":"2/0","website":"8/0","whatsapp":"2/0"} (all the account's cards: {"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"})
- LOW: admin: the tile counts cards the board doesn't show. A Website card opened 70 days ago and won 45 days ago counts in "90 days" (Website 9/1), but the Opportunity board (and the filtered board the row opens) hides closed cards older than 30 days, while the tile's note says "The board shows every card from a source, whenever it came in". Numbers: 90 days: tile {"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"} vs board {"other":"2/1","referral":"2/0","website":"8/0","whatsapp":"2/0"} (all the account's cards: {"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"})
- LOW: viewer: the tile counts cards the board doesn't show. A Website card opened 70 days ago and won 45 days ago counts in "90 days" (Website 9/1), but the Opportunity board (and the filtered board the row opens) hides closed cards older than 30 days, while the tile's note says "The board shows every card from a source, whenever it came in". Numbers: 90 days: tile {"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"} vs board {"other":"2/1","referral":"2/0","website":"8/0","whatsapp":"2/0"} (all the account's cards: {"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"})
- MEDIUM: Clicking a tile row's right edge went to /dashboard?range=90
- LOW: The Change lead source button on a phone is 43.875x44

## Checks
- PASS: No site listed: the snippet says "Something went wrong. Please try again.", a post gets 403 "This form has no websites added yet", nothing is saved; Settings says the form is off
- PASS: Owner saved "http://127.0.0.1:38719/" and "http://127.0.0.1:38719" and it is kept as ["http://127.0.0.1:38719"]; the off notice goes
- PASS: Phone: the website form card does not scroll sideways and its controls are at least 44px
- PASS: Ira Agent (agent): no Website form on Settings, the form key appears in none of the page's responses, and the database refuses read, update and new key
- PASS: Kiran Viewer (viewer): no Website form on Settings, the form key appears in none of the page's responses, and the database refuses read, update and new key
- PASS: New visitor Priya Website from http://127.0.0.1:38719/plans?utm…&gclid=…: contact and Opportunity card with source Website, page http://127.0.0.1:38719/plans, utm_source/medium/campaign kept, gclid dropped; email kept; the message is a note; owner and admin are told (title "Priya Website"), agent and viewer aren't
- PASS: The same name, number and message sent again a minute later: the visitor sees "Thanks! We'll message you on WhatsApp soon.", and nothing new is written (contacts, cards, notes, notifications unchanged: {"contacts":7,"deals":1,"notes":1,"told":2})
- FAIL (MEDIUM): A second form from the same visitor with a new message, while their card is open, is answered "Thanks! We'll message you on WhatsApp soon." but the message is saved nowhere in the CRM (not on the contact's notes, not on the card); it only shows in the owner's/admin's notification text. Steps: send the form, then send it again from the same number with a different message; open the contact and the card.
- PASS: A bot that fills the hidden field sees "Thanks! We'll message you on WhatsApp soon." (it learns nothing) and nothing is saved
- PASS: The code pasted on another site (http://127.0.0.1:37225) says "Something went wrong. Please try again." and saves nothing
- FAIL (LOW): A visitor who mistypes their WhatsApp number (e.g. "98-331") sees only "Something went wrong. Please try again."; nothing says the number is the problem, so they retry the same thing. The endpoint answers 400 {fields:["phone"]} but the snippet doesn't use it (the no-JavaScript page does say "check your WhatsApp number").
- PASS: Endpoint refusals: phone "call me" → 400; phone "12" → 400; phone "+" → 400; phone "<script>1</script>" → 400; phone "0000000000000000000" → 400; phone "+91 98331" → 400; email "a@b" → 400; 5000-char name → 200; unknown key → 404; bad key → 404; no Origin → 403; Origin: null (sandboxed page) → 403; look-alike origin → 403; none of the refused ones saved a contact; a 5000-character name is cut to 120 characters
- PASS: Oversized posts refused with 413 and nothing saved: declared 20 KB, chunked 40 KB with no Content-Length, JSON 17 KB, multipart 30 KB; a 15 KB post is taken (its message kept as 2023 characters)
- PASS: Script, image and svg tags sent in the form's name, message and utm_campaign show as plain text on the card, in Notifications and in Contacts; nothing runs (no dialog, window.__xss unset)
- PASS: Per visitor: the 11th post in a minute gets 429 with Retry-After 60s; a made-up first X-Forwarded-For hop doesn't reset it (429)
- PASS: Hourly cap on new people: with one slot left the next new person is saved, the one after gets 429 (Retry-After 600s) and is not saved, while a known person (Kabir) still gets through (200)
- FAIL (HIGH): Kabir's ad: cards [["website",{}]], contact manual {}
- PASS: Asha Menon from the ad "New Year 12-week shred": contact and card Meta ad with the headline; Wasim messaging again while his card is open adds no card
- PASS: Contacts › Add Contact: Hari Manual saved with source "Added by hand" (chip and database)
- PASS: CSV import: Isha and Jai saved as "Imported"; Asha (already a contact from the ad) is skipped and stays Meta ad with her name
- PASS: Isha (Imported) sends a WhatsApp message: a new Opportunity card with source WhatsApp; her contact stays Imported
- PASS: Cards added by hand on a custom board take their contact's source: Hari "Added by hand", Isha "Imported" (chips and database)
- FAIL (LOW): The public API keeps lead_source_detail.page_url "javascript:alert(1)" as given (the website form keeps only http(s) addresses). It shows as text, not a link, so nothing runs, but it is stored unchecked.
- PASS: Public API: no lead_source → 201 "other"; null → "other"; "WEBSITE" and 7 → 400 with nothing saved; a non-object detail is ignored ({}); a 5000-char utm_source is cut to 300 and unknown keys dropped; posting an existing contact (Asha) with "import" leaves her Meta ad
- PASS: Chips: the Opportunity board shows Meta ad, Other, Referral, Website, WhatsApp; Contacts shows all seven (WhatsApp, Meta ad, Website, Referral, Added by hand, Imported, Other) each with its own words; Referral reads "Referred by Kabir Rao · Gym buddy", a deleted referrer "Referred by another contact"; Other "Yoga studio flyer"; Website "127.0.0.1:38719/plans · jan-shred"
- FAIL (LOW): After changing Wasim's source in the contact panel, his row in the Contacts list still shows "WhatsApp" until the page is reloaded
- PASS: Owner changed Wasim's contact from WhatsApp to Referral (Kabir Rao, "Brother-in-law") in the Contacts panel; his card keeps WhatsApp; the card's Activity reads "Rhea Owner Owner changed the lead source from WhatsApp to Referral"
- FAIL (LOW): On a board filtered to a source (e.g. Meta ad), changing a card's lead source in its sheet closes the sheet straight away (the card leaves the filtered list), so the "Lead source saved" result and the card's Activity can't be seen without clearing the filter. Steps: /boards?source=meta_ad, open a card, Change lead source → Other, Save.
- PASS: Admin changed Asha's card (Meta ad) to Other "Met at the expo" on a board filtered to Meta ad; her contact stays Meta ad; Activity reads "Dev Admin Admin changed the lead source from Meta ad to Other" and "System created the card from a Meta ad"
- PASS: Agent changed only the note on Lina's card (referrer kept); Activity reads "Ira Agent Agent changed the lead source details"
- PASS: Viewer: sees the chip on the card, the contact and the Inbox panel, with no change button on any; a direct data API update of the card or contact is refused
- PASS: Website-form cards in Activity: Priya Website: "Website form created the card from the website form"; Kabir Rao: "Website form created the card from the website form"
- PASS: Rhea Owner (owner): Notifications shows "New website lead: Priya Website" with the message; tapping it opens /boards?source=website
- PASS: Dev Admin (admin, phone): Notifications shows "New website lead: Priya Website" with the message; tapping it opens /boards?source=website
- PASS: Ira Agent (agent): no website lead notification
- PASS: Kiran Viewer (viewer): no website lead notification
- PASS: Admin made a new form code (after a warning): the old key answers 404 at once (even with its answer cached by a post a moment before) and the old snippet says "Something went wrong. Please try again."; the site list stays; the new snippet works
- PASS: Boards: /boards?source=referral opens filtered ("Lead source: Referral", 2 Referral cards) and stays so after a reload; picking WhatsApp sets ?source=whatsapp; switching to Personal training keeps it and says "No cards from WhatsApp here."; All clears the address
- PASS: Contacts: /contacts?source=import opens with "Lead source: Imported" (Isha, Jai; subtitle "Manage your contact list. 2 total contacts.") and keeps it after a reload; + search "Isha" → Isha; + tag VIP → Isha; VIP + Website → Priya (address ?source=website); VIP + Meta ad → no one
- FAIL (LOW): owner: the tile counts cards the board doesn't show. A Website card opened 70 days ago and won 45 days ago counts in "90 days" (Website 9/1), but the Opportunity board (and the filtered board the row opens) hides closed cards older than 30 days, while the tile's note says "The board shows every card from a source, whenever it came in". Numbers: 90 days: tile {"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"} vs board {"other":"2/1","referral":"2/0","website":"8/0","whatsapp":"2/0"} (all the account's cards: {"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"})
- FAIL (LOW): admin: the tile counts cards the board doesn't show. A Website card opened 70 days ago and won 45 days ago counts in "90 days" (Website 9/1), but the Opportunity board (and the filtered board the row opens) hides closed cards older than 30 days, while the tile's note says "The board shows every card from a source, whenever it came in". Numbers: 90 days: tile {"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"} vs board {"other":"2/1","referral":"2/0","website":"8/0","whatsapp":"2/0"} (all the account's cards: {"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"})
- PASS: Ira Agent (agent): the tile matches the board's cards for Today, 7, 30 and 90 days: 1d {}; 7d {"whatsapp":"1/0"}; 30d {"referral":"1/0","whatsapp":"1/0"}; 90d {"referral":"1/0","whatsapp":"1/0"}
- FAIL (LOW): viewer: the tile counts cards the board doesn't show. A Website card opened 70 days ago and won 45 days ago counts in "90 days" (Website 9/1), but the Opportunity board (and the filtered board the row opens) hides closed cards older than 30 days, while the tile's note says "The board shows every card from a source, whenever it came in". Numbers: 90 days: tile {"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"} vs board {"other":"2/1","referral":"2/0","website":"8/0","whatsapp":"2/0"} (all the account's cards: {"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"})
- PASS: Roles: admin and viewer tiles equal the owner's ({"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"}); the agent's counts only its own cards ({"referral":"1/0","whatsapp":"1/0"})
- FAIL (MEDIUM): Clicking a tile row's right edge went to /dashboard?range=90
- PASS: While data is held back, Dashboard (the Leads by source tile has its own shimmer), Boards and Contacts show shimmer placeholders and no loading or waking words
- PASS: Tile on laptop: headings sit over their columns in English (≤0px) and Spanish (≤0px); no word cut off or split mid-word; nothing scrolls sideways
- PASS: Tile on phone: headings sit over their columns in English (≤0px) and Spanish (≤0px); no word cut off or split mid-word; nothing scrolls sideways; rows are at least 44px
- FAIL (LOW): The Change lead source button on a phone is 43.875x44
- PASS: Phone: Spanish chip names ("Anuncio de Meta", "Recomendación"…) and "Origen: Todos" fit on the board, nothing scrolls sideways
- PASS: Agent on a phone: no sideways scrolling (/dashboard?range=90 0px, /boards 0px, /contacts 0px); no website form in Settings

## Notes (measurements)
- Phone website form card: sideways {"main":0,"document":0}, under 44px: none
- Follow-up form (new message, card open): snippet "Thanks! We'll message you on WhatsApp soon."; on contact notes: false; on the card: false; notifications now 4 (["Do you do online coaching for beginners?","Do you do online coaching for beginners?","Also, what are your prices?","Also, what are your prices?"])
- Endpoint answers: {"phone \"call me\"":400,"phone \"12\"":400,"phone \"+\"":400,"phone \"<script>1</script>\"":400,"phone \"0000000000000000000\"":400,"phone \"+91 98331\"":400,"email \"a@b\"":400,"5000-char name":200,"unknown key":404,"bad key":404,"no Origin":403,"Origin: null (sandboxed page)":403,"look-alike origin":403}
- 5000-character name saved as 120 characters
- Size answers: {"declared":413,"chunked":413,"json17k":413,"multipart30k":413,"under15k":200}
- One visitor, 12 posts in a row: 400, 400, 400, 400, 400, 400, 400, 400, 400, 400, 429, 429 (Retry-After 60)
- Hourly cap (set to one more): first new 200, second new 429 (Retry-After 600), known person 200
- API answers: {"default":[201,"other"],"upper":[400,{"code":"bad_request","message":"'lead_source' must be one of: whatsapp, meta_ad, meta_lead_form, website, referral, manual, import, other"}],"number":[400,null],"detailString":[201,"referral",{}],"longDetail":[201,{"page_url":"javascript:alert(1)","utm_source":"300 chars"}],"existing":[200,"meta_ad"],"nullSource":[201,"other"]}
- Wasim's card Activity: Rhea Owner Owner changed the lead source from WhatsApp to Referral | WhatsApp 1 message, no reply yet | System created the card from a WhatsApp message
- Editing a card on a board filtered to its old source: sheet still open false; card still listed false
- Asha's card Activity: Dev Admin Admin changed the lead source from Meta ad to Other | System created the card from a Meta ad | System added the tag Meta ad | WhatsApp 1 message, no reply yet
- After the change to Other the card still keeps ad_name "New Year 12-week shred" (by design: automatic detail is kept so a wrong guess can be put back)
- Agent update of a hidden card: [] ; detail now {"note":"Met at the expo","ad_id":"120200000088","ad_url":"https://fb.me/120200000088","ad_name":"New Year 12-week shred","ad_type":"ad"}
- Viewer Inbox contact panel: lead source field shown 1
- Phone notifications under 44px (admin): none
- Rotation: warm-up 200; old key right after: 404; old key with honeypot: 404; old snippet "Something went wrong. Please try again."; new "Thanks! We'll message you on WhatsApp soon."
- Contacts filter: ?source=import → ["Isha Import=import","Jai Import=import"] (subtitle "Manage your contact list. 2 total contacts."); search Isha → ["Isha Import=import"]; VIP + import → ["Isha Import=import"]; VIP + Website → ["Priya Website=website"]; VIP + Meta ad → []
- owner tile per period: {"1":{"other":"1/0","referral":"1/0","website":"8/0","whatsapp":"1/0"},"7":{"other":"1/0","referral":"1/0","website":"8/0","whatsapp":"2/0"},"30":{"other":"2/1","referral":"2/0","website":"8/0","whatsapp":"2/0"},"90":{"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"}}; board-based expectation {"1":{"other":"1/0","referral":"1/0","website":"8/0","whatsapp":"1/0"},"7":{"other":"1/0","referral":"1/0","website":"8/0","whatsapp":"2/0"},"30":{"other":"2/1","referral":"2/0","website":"8/0","whatsapp":"2/0"},"90":{"other":"2/1","referral":"2/0","website":"8/0","whatsapp":"2/0"}}
- admin tile per period: {"1":{"other":"1/0","referral":"1/0","website":"8/0","whatsapp":"1/0"},"7":{"other":"1/0","referral":"1/0","website":"8/0","whatsapp":"2/0"},"30":{"other":"2/1","referral":"2/0","website":"8/0","whatsapp":"2/0"},"90":{"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"}}; board-based expectation {"1":{"other":"1/0","referral":"1/0","website":"8/0","whatsapp":"1/0"},"7":{"other":"1/0","referral":"1/0","website":"8/0","whatsapp":"2/0"},"30":{"other":"2/1","referral":"2/0","website":"8/0","whatsapp":"2/0"},"90":{"other":"2/1","referral":"2/0","website":"8/0","whatsapp":"2/0"}}
- agent tile per period: {"1":{},"7":{"whatsapp":"1/0"},"30":{"referral":"1/0","whatsapp":"1/0"},"90":{"referral":"1/0","whatsapp":"1/0"}}; board-based expectation {"1":{},"7":{"whatsapp":"1/0"},"30":{"referral":"1/0","whatsapp":"1/0"},"90":{"referral":"1/0","whatsapp":"1/0"}}
- viewer tile per period: {"1":{"other":"1/0","referral":"1/0","website":"8/0","whatsapp":"1/0"},"7":{"other":"1/0","referral":"1/0","website":"8/0","whatsapp":"2/0"},"30":{"other":"2/1","referral":"2/0","website":"8/0","whatsapp":"2/0"},"90":{"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"}}; board-based expectation {"1":{"other":"1/0","referral":"1/0","website":"8/0","whatsapp":"1/0"},"7":{"other":"1/0","referral":"1/0","website":"8/0","whatsapp":"2/0"},"30":{"other":"2/1","referral":"2/0","website":"8/0","whatsapp":"2/0"},"90":{"other":"2/1","referral":"2/0","website":"8/0","whatsapp":"2/0"}}
- /dashboard?range=30 while loading: 76 shimmer blocks; loading words: none
- /boards while loading: 10 shimmer blocks; loading words: none
- /contacts while loading: 66 shimmer blocks; loading words: none
- Tile laptop: English alignment {"worst":0,"out":[{"col":"0","heading":"Source","dx":0,"wraps":false},{"col":"2","heading":"Leads","dx":0,"wraps":false},{"col":"3","heading":"Became clients","dx":0,"wraps":false},{"col":"4","heading":"Value won","dx":0,"wraps":false},{"col":"0","heading":"Source","dx":0,"wraps":false}]}, fit {"over":[],"split":[],"wide":0,"doc":0}; Spanish alignment {"worst":0,"out":[{"col":"0","heading":"Origen","dx":0,"wraps":false},{"col":"2","heading":"Leads","dx":0,"wraps":false},{"col":"3","heading":"Clientes","dx":0,"wraps":false},{"col":"4","heading":"Valor ganado","dx":0,"wraps":false},{"col":"0","heading":"Origen","dx":0,"wraps":false}]}, fit {"over":[],"split":[],"wide":0,"doc":0}; under 44px none
- Tile phone: English alignment {"worst":0,"out":[{"col":"0","heading":"Source","dx":0,"wraps":false},{"col":"2","heading":"Leads","dx":0,"wraps":false},{"col":"3","heading":"Became clients","dx":0,"wraps":true},{"col":"0","heading":"Source","dx":0,"wraps":false},{"col":"2","heading":"Leads","dx":0,"wraps":false}]}, fit {"over":[],"split":[],"wide":0,"doc":0}; Spanish alignment {"worst":0,"out":[{"col":"0","heading":"Origen","dx":0,"wraps":false},{"col":"2","heading":"Leads","dx":0,"wraps":false},{"col":"3","heading":"Clientes","dx":0,"wraps":false},{"col":"0","heading":"Origen","dx":0,"wraps":false},{"col":"2","heading":"Leads","dx":0,"wraps":false}]}, fit {"over":[],"split":[],"wide":0,"doc":0}; under 44px none
- Phone: /boards?source=website: sideways 0px, filter under 44px: none | /contacts: sideways 0px, filter under 44px: none | /boards?board=1b05d812-68ce-4751-8792-0e34f8a0378d: sideways 0px, filter under 44px: none; Change button 44x44; editor box {"left":54,"right":374,"vw":390}, under 44px none; Spanish editor overflow none
- Findings: 11; uncaught page errors: 0

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 001-owner-settings-form-off.png | /settings?tab=deals | Rhea Owner (owner): Settings › Website form with no site listed: the "form is off" notice |
| 2 | 002-visitor-site-before-listed.png | (coach site)/ | The coach's site before it is listed: "Something went wrong. Please try again." |
| 3 | 003-owner-settings-form-site-saved.png | /settings?tab=deals | Rhea Owner (owner): The coach site saved; the notice is gone |
| 4 | 004-owner-phone-settings-form.png | /settings?tab=deals | Rhea Owner (owner): Phone, dark: Settings › Website form |
| 5 | 005-agent-settings-no-form.png | /settings?tab=deals | Ira Agent (agent): Ira Agent: Settings › Deals & currency with no Website form |
| 6 | 006-viewer-settings-no-form.png | /settings?tab=deals | Kiran Viewer (viewer): Kiran Viewer: Settings › Deals & currency with no Website form |
| 7 | 007-visitor-site-sent.png | (coach site)/plans?utm_source=instagram&utm_medium=paid&utm_campaign=jan-shred&gclid=secret-click-id | Visitor sent the form on the coach's site: "Thanks! We'll message you on WhatsApp soon." |
| 8 | 008-visitor-site-follow-up.png | (coach site)/plans | A follow-up message sent with the same number: "Thanks! We'll message you on WhatsApp soon." |
| 9 | 009-visitor-other-site-refused.png | (other site)/ | The same code on a site not in the list: "Something went wrong. Please try again." |
| 10 | 010-visitor-site-bad-number.png | (coach site)/ | The visitor typed "98-331" as their number: "Something went wrong. Please try again." |
| 11 | 011-owner-xss-card.png | /boards | Rhea Owner (owner): A card from a form with tags in the name and campaign: shown as text |
| 12 | 012-owner-xss-notifications.png | /notifications | Rhea Owner (owner): Notifications: the website lead title shows the tags as text |
| 13 | 013-owner-import-complete.png | /contacts | Rhea Owner (owner): CSV import of 3 rows (one already a contact) complete |
| 14 | 014-owner-custom-board-chips.png | /boards?board=1b05d812-68ce-4751-8792-0e34f8a0378d | Rhea Owner (owner): Personal training: Hari's card "Added by hand", Isha's "Imported" |
| 15 | 015-owner-board-all-chips.png | /boards | Rhea Owner (owner): Opportunity board: chips meta_ad, other, referral, website, whatsapp |
| 16 | 016-owner-contacts-all-chips.png | /contacts | Rhea Owner (owner): Contacts: chips import, manual, meta_ad, other, referral, website, whatsapp |
| 17 | 017-owner-contact-referral.png | /contacts | Rhea Owner (owner): Lina's contact: "Lead source Referral Referred by Kabir Rao · Gym buddy" |
| 18 | 018-owner-card-referrer-deleted.png | /boards | Rhea Owner (owner): Noor's card (referrer deleted): "Lead source Referral Referred by another contact" |
| 19 | 019-owner-card-website-detail.png | /boards | Rhea Owner (owner): Priya's website card: "Lead source Website 127.0.0.1:38719/plans · jan-shred" |
| 20 | 020-owner-contact-edited.png | /contacts | Rhea Owner (owner): Wasim's contact changed to Referral: "Lead source Referral Referred by Kabir Rao · Brother-in-law" |
| 21 | 021-owner-activity-contact-edit.png | /boards | Rhea Owner (owner): Wasim's card Activity after his contact was changed |
| 22 | 022-admin-edit-on-filtered-board.png | /boards?source=meta_ad | Dev Admin (admin): Asha's card changed to Other while the board is filtered to Meta ad (sheet open: false, card still listed: false) |
| 23 | 023-admin-activity-card-edit.png | /boards | Dev Admin (admin): Asha's card Activity: the admin's change |
| 24 | 024-agent-activity-detail-edit.png | /boards | Ira Agent (agent): Lina's card: the agent changed only the note |
| 25 | 025-viewer-card-no-edit.png | /boards | Kiran Viewer (viewer): Viewer: Zoe's card shows the source, no change button |
| 26 | 026-viewer-inbox-no-edit.png | /inbox?c=adbf4db4-5b9b-4998-a549-380e143ad409 | Kiran Viewer (viewer): Viewer: the Inbox contact panel shows the source, no change button |
| 27 | 027-owner-activity-website-form.png | /boards | Rhea Owner (owner): Priya Website's card Activity: "Website form created the card from the website form" |
| 28 | 028-owner-notifications.png | /notifications | Rhea Owner (owner): Rhea Owner: Notifications (website lead shown) |
| 29 | 029-owner-notification-opened.png | /boards?source=website | Rhea Owner (owner): Rhea Owner: the website lead opened /boards?source=website |
| 30 | 030-admin-notifications.png | /notifications | Dev Admin (admin): Dev Admin: Notifications (website lead shown) |
| 31 | 031-admin-notification-opened.png | /boards?source=website | Dev Admin (admin): Dev Admin: the website lead opened /boards?source=website |
| 32 | 032-agent-notifications.png | /notifications | Ira Agent (agent): Ira Agent: Notifications (no website lead) |
| 33 | 033-viewer-notifications.png | /notifications | Kiran Viewer (viewer): Kiran Viewer: Notifications (no website lead) |
| 34 | 034-admin-rotated.png | /settings?tab=deals | Dev Admin (admin): Admin made a new form code; the allowed site stays |
| 35 | 035-visitor-new-code-works.png | (coach site)/new | The site with the new code: "Thanks! We'll message you on WhatsApp soon." |
| 36 | 036-owner-board-filter-whatsapp.png | /boards?source=whatsapp | Rhea Owner (owner): Opportunity filtered to WhatsApp after starting at ?source=referral |
| 37 | 037-owner-custom-board-filter-empty.png | /boards?board=1b05d812-68ce-4751-8792-0e34f8a0378d&source=whatsapp | Rhea Owner (owner): Personal training with WhatsApp kept: "No cards from WhatsApp here.

Show all sources" |
| 38 | 038-owner-contacts-tag-website.png | /contacts?source=website | Rhea Owner (owner): Contacts: tag VIP + Website |
| 39 | 039-owner-contacts-tag-meta-empty.png | /contacts?source=meta_ad | Rhea Owner (owner): Contacts: tag VIP + Meta ad: no one |
| 40 | 040-owner-tile-90.png | /dashboard?range=90 | Rhea Owner (owner): Rhea Owner: Leads by source, 90 days {"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"} |
| 41 | 041-admin-tile-90.png | /dashboard?range=90 | Dev Admin (admin): Dev Admin: Leads by source, 90 days {"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"} |
| 42 | 042-agent-tile-90.png | /dashboard?range=90 | Ira Agent (agent): Ira Agent: Leads by source, 90 days {"referral":"1/0","whatsapp":"1/0"} |
| 43 | 043-viewer-tile-90.png | /dashboard?range=90 | Kiran Viewer (viewer): Kiran Viewer: Leads by source, 90 days {"other":"2/1","referral":"2/0","website":"9/1","whatsapp":"2/0"} |
| 44 | 044-owner-tile-row-opened.png | /dashboard?range=90 | Rhea Owner (owner): Clicking the Referral row's right end opened /dashboard?range=90 |
| 45 | 045-owner-shimmer--dashboard-range-30.png | /dashboard?range=30 | Owner, light: /dashboard?range=30 while its data is held back 3.5 s (76 shimmer blocks) |
| 46 | 046-owner-shimmer--boards.png | /boards | Owner, light: /boards while its data is held back 3.5 s (10 shimmer blocks) |
| 47 | 047-owner-shimmer--contacts.png | /contacts | Owner, light: /contacts while its data is held back 3.5 s (66 shimmer blocks) |
| 48 | 048-viewer-tile-en-laptop.png | /dashboard?range=90 | Kiran Viewer (viewer): Laptop: Leads by source in English (headings off by at most 0px) |
| 49 | 049-viewer-tile-es-laptop.png | /dashboard?range=90 | Kiran Viewer (viewer): Laptop: the tile with the Spanish words swapped in |
| 50 | 050-viewer-tile-en-phone.png | /dashboard?range=90 | Kiran Viewer (viewer): Phone: Leads by source in English (headings off by at most 0px) |
| 51 | 051-viewer-tile-es-phone.png | /dashboard?range=90 | Kiran Viewer (viewer): Phone: the tile with the Spanish words swapped in |
| 52 | 052-owner-phone-custom-board.png | /boards?board=1b05d812-68ce-4751-8792-0e34f8a0378d | Rhea Owner (owner): Phone, light: Personal training board with chips and the filter |
| 53 | 053-owner-phone-contacts.png | /contacts | Rhea Owner (owner): Phone, light: Contacts with chips |
| 54 | 054-owner-phone-editor.png | /contacts | Rhea Owner (owner): Phone, light: the lead source editor on Isha's contact, Referral with a search hit |
| 55 | 055-owner-phone-editor-es.png | /contacts | Rhea Owner (owner): Phone: the editor with Spanish labels, help and buttons swapped in |
| 56 | 056-owner-phone-board-es.png | /boards | Rhea Owner (owner): Phone: Spanish chip names and "Origen: Todos" swapped into the board |
| 57 | 057-agent-phone-dashboard.png | /dashboard?range=90 | Ira Agent (agent): Agent, phone, dark: Leads by source with only the agent's cards |

Uncaught page errors: 0
