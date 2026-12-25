# Lead source (part 5): tester browser run

## Checks
- Admin sees Settings › Website form and its code (key wf_d4dc…); with the list empty the card says the form is off and a post with no Origin, or from the coach's own site, gets 403 (no contact); "not a site" shows "Not a website address" and Save is off; "http://127.0.0.1:34715/" plus "http://127.0.0.1:34715" save as one entry [http://127.0.0.1:34715]
- Returning person (WhatsApp): Tara Shah came from the ad "Monsoon shred 8-week"; her card was lost 10 days ago; a plain WhatsApp message opened a new card with source WhatsApp while her contact stayed Meta ad with the ad's id and headline; a further ad message while that card is open made no third card and changed nothing on the contact
- Returning person (website form): Omar Khan (Meta ad "Ramadan fit plan", card lost 10 days ago) sent the website form: a new card with source Website and utm_source=google, utm_medium=cpc, utm_campaign=pt-delhi; the contact stays Meta ad with the ad and gets no utm tags; his name stays "Omar Khan" (the form's "Omar K (form)" doesn't rename him); his contact gets no email from the form (anyone can type his number), and the message is kept as a note marked "From the website form:" (round 3)
- Returning person (ad after the form): Wen Li came from the website form (98227 00003 typed without a code, saved as +91…); after her card was lost an ad message ("Desk-job posture fix") opened a new Meta ad card with the ad's headline, and her contact stayed Website with no ad detail
- The form code pasted on another site (http://127.0.0.1:34719) shows "Something went wrong. Please try again." and saves nothing
- Form endpoint with the list set: no Origin → 403; another origin → 403 with no CORS header; a body declared over 16 KB → 413; no phone → 400 {fields:[phone]}; phones "call me maybe", "12", "+", "<script>1</script>", "+00 000" → 400; a bad email → 400 {fields:[email]}; an unknown or malformed key → 404; none of them saves a contact. A JSON post from the allowed site (after a 204 preflight) works and keeps utm_source
- A chunked 200 KB form post with no Content-Length: HTTP 413 (contact saved: no)
- Script and image tags sent in the form's name, message and utm_campaign are stored as typed and shown as plain text on the Opportunity card, its lead source line, its Activity, the Contacts row and the contact's note; no <img>/<script>/<b> element is made and window.__xss stays unset
- Make a new form code (owner): a warning first; then the code changes, the allowed website list stays; the old key answers 404 and the site still on the old code shows "Something went wrong" (nothing saved); the new code works
- Rate limits: the same visitor gets 429 on the 11th post within a minute (Retry-After 60), also with a made-up X-Real-IP (HTTP 429); another visitor address is its own bucket (HTTP 400); across visitors the form gets its first 429 at post #63 in the minute (limit 60)
- Contacts › Add Contact made Hari Manual with source "Added by hand" (chip and database)
- A CSV import of 3 rows made Isha and Jai "Imported" and skipped Tara (already a contact), whose source stays Meta ad
- Custom board › Add card for Hari (Added by hand) shows and saves "Added by hand" from the contact; a card for Isha (Imported) set to Other with the note "Instagram story" in the form saves other + note, while Isha's contact stays Imported; the chip tooltip reads "Lead source: Other · Instagram story"
- Public API POST /api/v1/contacts: no lead_source → 201 with lead_source "other"; lead_source "website" → website; lead_source "referral" with detail → saved, unknown detail keys dropped, a 500-character ad_name cut to 300; "facebook" → 400 and no contact; posting Tara again with lead_source "import" leaves her Meta ad
- Lina Das (Referral) shows "Referred by Kabir Rao · Gym buddy"; Noor Ahmed, whose referrer contact was deleted, shows "Referred by another contact"; Zoe Fernandes (Other) shows her note "Yoga studio flyer"
- Boards: /boards?source=meta_ad shows only Meta ad cards (Omar Khan=meta_ad, Tara Shah=meta_ad, Wen Li=meta_ad); after a reload the same; switching to Personal training keeps ?source=meta_ad and shows "No cards from Meta ad here."; back to Opportunity still filtered
- Contacts: Meta ad → Omar Khan and Tara Shah; + search "Tara" → Tara; + search "Wen" → none (empty list); tag VIP (Tara, Wen) + Meta ad → Tara; tag VIP + Website → Wen Li
- Contacts ?source=: picking a source puts ?source= in the address; /contacts?source=meta_ad opens with the filter on Meta ad (Omar Khan, Tara Shah) and keeps it after a reload; All takes it out of the address
- Owner tile, 90 days: website=5/0, meta_ad=3/0, referral=2/1, other=1/0, whatsapp=1/0 = the Opportunity board per source (meta_ad=3, other=1, referral=2, website=5, whatsapp=1); Lina's won referral counts under Became clients; 30 days: website=5/0, meta_ad=3/0, referral=2/1, whatsapp=1/0 (Zoe's 60-day-old card drops out); 7 days: website=4/0, referral=2/1, meta_ad=1/0, whatsapp=1/0 (the three cards opened 12 days ago drop out); the Website row opens /boards?source=website
- Agent tile, 90 days: meta_ad=1/0, referral=1/1, whatsapp=1/0, the same as the agent's Opportunity board (Tara's Meta ad and WhatsApp cards, Lina's referral)
- Viewer tile, 90 days: website=5/0, meta_ad=3/0, referral=2/1, other=1/0, whatsapp=1/0, identical to the owner's
- While the Dashboard loads, "Leads by source" shows shimmer rows (aria-busy) and no loading or waking words
- Tile column headings measured against the first row: aligned
- Agent and viewer: Settings › Deals & currency shows no Website form and no key; website_form_settings, rotate_website_form_key and update_website_form all refuse them; the key and allowed site are unchanged
- Phone (390px, light): the lead source editor stays inside the screen on the card sheet (5–325px), the contact panel (48–368px) and the card form (5–325px); controls under 44px: none
- Phone (dark): the filter and the tile rows are at least 44px; Boards and Dashboard don't scroll sideways
- Spanish strings swapped in on a phone: chips ("Anuncio de Meta", "Recomendación"…) and "Origen: Todos" fit with nothing scrolling sideways; the editor's labels, help and buttons fit inside the screen; the tile with "Clientes" doesn't scroll sideways
- Boards: 20 s idle, no data calls apart from the presence heartbeat (0)
- Dashboard: 20 s idle, no data calls apart from the presence heartbeat (0)
- Uncaught page errors in the run: 0

## Findings
- none

## Notes (measurements)
- Form endpoint answers: {"noOrigin":"403","declaredOversize":"413","phone \"call me maybe\"":"400","phone \"12\"":"400","phone \"+\"":"400","phone \"<script>1</script>\"":"400","phone \"+00 000\"":"400"}
- Chunked 200 KB post with no Content-Length: HTTP 413; contact saved: no
- Same visitor, 12 posts in a row: 400, 400, 400, 400, 400, 400, 400, 400, 400, 400, 429, 429 (Retry-After 60)
- Same visitor with a made-up x-real-ip right after: HTTP 429
- Another visitor address right after: HTTP 400
- Per form, many visitors: first 429 on post #63 of this form's posts in the minute (this test sent 63; earlier tests also used this key: 2 posts)
- API answers: default 201 other; referral 201; "facebook" 400 {"error":{"code":"bad_request","message":"'lead_source' must be one of: whatsapp, meta_ad, meta_lead_form, website, referral, manual, import, other"}}; existing Tara 200 meta_ad
- owner: tile 90 days website=5/0, meta_ad=3/0, referral=2/1, other=1/0, whatsapp=1/0; Opportunity board meta_ad=3, other=1, referral=2, website=5, whatsapp=1
- owner: 30 days website=5/0, meta_ad=3/0, referral=2/1, whatsapp=1/0; 7 days website=4/0, referral=2/1, meta_ad=1/0, whatsapp=1/0
- agent: tile 90 days meta_ad=1/0, referral=1/1, whatsapp=1/0; Opportunity board meta_ad=1, referral=1, whatsapp=1
- viewer: tile 90 days website=5/0, meta_ad=3/0, referral=2/1, other=1/0, whatsapp=1/0; Opportunity board meta_ad=3, other=1, referral=2, website=5, whatsapp=1
- Tile headings vs the first row's cells (laptop): {"aligned":true,"pairs":[{"heading":"Source","headingX":[288,408],"cell":"Website","cellX":[288,408],"visible":true},{"heading":"Share of leads","headingX":[420,1076],"cell":"(bar)","cellX":[420,1076],"visible":true},{"heading":"Leads","headingX":[1088,1152],"cell":"5","cellX":[1088,1152],"visible":true},{"heading":"Became clients","headingX":[1164,1268],"cell":"0","cellX":[1164,1268],"visible":true},{"heading":"Value won","headingX":[1280,1392],"cell":"₹0","cellX":[1280,1392],"visible":true}]}
- agent RPCs: read Only owners and admins can see the website form; rotate Only owners and admins can change the website form; update Only owners and admins can change the website form
- viewer RPCs: read Only owners and admins can see the website form; rotate Only owners and admins can change the website form; update Only owners and admins can change the website form
- Phone editor (Opportunity card sheet, Referral with a search hit): box {"left":5,"right":325,"top":144,"bottom":594,"vw":390,"vh":844}; under 44px: none
- Phone editor (contact panel, Referral with a referrer): box {"left":48,"right":368,"top":136,"bottom":540,"vw":390,"vh":844}; under 44px: none
- Phone editor (custom board card form, Other with a note): box {"left":5,"right":325,"top":181,"bottom":493,"vw":390,"vh":844}; under 44px: none
- Phone card form sideways: before {"scrollWidth":292,"clientWidth":292,"scrollLeft":0,"wide":[]}; editor open {"scrollWidth":292,"clientWidth":292,"scrollLeft":0,"wide":[]}; after Cancel {"scrollWidth":292,"clientWidth":292,"scrollLeft":0,"wide":[]}
- Spanish on the phone board: {"over":[],"doc":0}
- Spanish in the phone tile: {"over":[],"split":[],"wide":0,"doc":0}
- Spanish in the phone editor: {"over":[],"left":17,"right":324,"vw":390}
- Boards idle 20 s: 0 /api calls (0 presence heartbeat); others: none
- Dashboard idle 20 s: 0 /api calls (0 presence heartbeat); others: none

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-admin-website-form-off.png | /settings?tab=deals | Arif Admin (admin): Admin: no website listed yet, "The form is off until you add your website below" |
| 2 | 02-admin-website-form-bad-site.png | /settings?tab=deals | Arif Admin (admin): Admin: "not a site" in Allowed websites is refused and Save is off |
| 3 | 03-admin-website-form-saved.png | /settings?tab=deals | Arif Admin (admin): Admin: the coach site saved as the one allowed website (duplicate and trailing slash folded) |
| 4 | 04-owner-tara-two-cards.png | /boards | Uma Owner (owner): Tara Shah: lost card from the Meta ad, new card WhatsApp |
| 5 | 05-owner-tara-contact.png | /contacts | Uma Owner (owner): Tara's contact still Meta ad, "Ad: Monsoon shred 8-week" |
| 6 | 06-owner-omar-website-card.png | /boards | Uma Owner (owner): Omar Khan's new card: Website with the page and campaign (his contact stays Meta ad) |
| 7 | 07-visitor-other-site-refused.png | (other site)/ | Visitor: The same code on a site not in the list: "Something went wrong. Please try again." |
| 8 | 08-owner-xss-card.png | /boards | Uma Owner (owner): A form sent with script tags: the card shows the name and campaign as plain text |
| 9 | 09-owner-xss-contact.png | /contacts | Uma Owner (owner): The same person in Contacts: name and the note show the tags as text |
| 10 | 10-owner-rotate-confirm.png | /settings?tab=deals | Uma Owner (owner): Make a new form code: the warning and Make new code |
| 11 | 11-owner-rotate-done.png | /settings?tab=deals | Uma Owner (owner): New form code made: the code changes, the allowed website stays |
| 12 | 12-visitor-old-snippet-fails.png | (coach site)/old | Visitor: The coach site still on the old code: "Something went wrong" |
| 13 | 13-owner-add-contact-form.png | /contacts | Uma Owner (owner): Add Contact: Hari Manual, +919822700070 |
| 14 | 14-owner-contacts-import.png | /contacts | Uma Owner (owner): Contacts after the CSV import: Isha and Jai Imported |
| 15 | 15-owner-card-form-other.png | /boards?board=697a9a9f-9a48-413a-979e-b8afb7c5257a | Uma Owner (owner): New card for Isha (Imported): lead source set to Other, "Instagram story", before saving |
| 16 | 16-owner-custom-board-hand-cards.png | /boards?board=697a9a9f-9a48-413a-979e-b8afb7c5257a | Uma Owner (owner): Personal training: Hari's card Added by hand, Isha's card Other |
| 17 | 17-owner-referral-contact.png | /contacts | Uma Owner (owner): Lina Das: Referral, "Referred by Kabir Rao · Gym buddy" |
| 18 | 18-owner-other-card.png | /boards | Uma Owner (owner): Zoe Fernandes' card: Other, "Yoga studio flyer" |
| 19 | 19-owner-filter-empty-custom-board.png | /boards?board=697a9a9f-9a48-413a-979e-b8afb7c5257a&source=meta_ad | Uma Owner (owner): Personal training with Meta ad kept from the Opportunity board: "No cards from Meta ad here." |
| 20 | 20-owner-filter-meta-after-tabs.png | /boards?source=meta_ad | Uma Owner (owner): Back on Opportunity, still Meta ad: 3 cards |
| 21 | 21-owner-contacts-filter-search-empty.png | /contacts?source=meta_ad | Uma Owner (owner): Contacts: Meta ad + search "Wen" (a Website contact): no rows |
| 22 | 22-owner-contacts-filter-tag-website.png | /contacts?source=website | Uma Owner (owner): Contacts: tag VIP + Website: only Wen Li |
| 23 | 23-owner-contacts-source-from-url.png | /contacts?source=meta_ad | Uma Owner (owner): Contacts opened at /contacts?source=meta_ad (and reloaded): filter on Meta ad, Omar and Tara |
| 24 | 24-owner-dashboard-90.png | /dashboard?range=90 | Uma Owner (owner): Owner, 90 days: one row per source, matching the Opportunity board |
| 25 | 25-agent-dashboard-90.png | /dashboard?range=90 | Gita Agent (agent): Agent, 90 days: only Tara's two cards and Lina's |
| 26 | 26-viewer-dashboard-90.png | /dashboard?range=90 | Vera Viewer (viewer): Viewer, 90 days: the same as the owner |
| 27 | 27-owner-dashboard-shimmer.png | /dashboard?range=30 | Owner, light: the tile's shimmer rows while the numbers load |
| 28 | 28-owner-tile-headings.png | /dashboard?range=90 | Uma Owner (owner): Leads by source: the headings Leads / Became clients / Value won against the numbers below them |
| 29 | 29-agent-settings-no-form.png | /settings?tab=deals | Gita Agent (agent): Gita Agent: Settings with no Website form |
| 30 | 30-viewer-settings-no-form.png | /settings?tab=deals | Vera Viewer (viewer): Vera Viewer: Settings with no Website form |
| 31 | 31-owner-phone-light-editor-sheet.png | /boards | Uma Owner (owner): Phone, light: the editor on Tara's card (Referral, search hit) inside the screen |
| 32 | 32-owner-phone-light-editor-contact.png | /contacts | Uma Owner (owner): Phone, light: the editor on Lina's contact (Referral, Kabir Rao) |
| 33 | 33-owner-phone-light-card-form.png | /boards?board=697a9a9f-9a48-413a-979e-b8afb7c5257a | Uma Owner (owner): Phone, light: Isha's card form before opening the editor |
| 34 | 34-owner-phone-light-editor-card-form.png | /boards?board=697a9a9f-9a48-413a-979e-b8afb7c5257a | Uma Owner (owner): Phone, light: the editor on Isha's card form (Other) |
| 35 | 35-owner-phone-dark-board-website.png | /boards?source=website | Uma Owner (owner): Phone, dark: Opportunity filtered to Website |
| 36 | 36-owner-phone-dark-tile.png | /dashboard?range=90 | Uma Owner (owner): Phone, dark: Leads by source, 90 days |
| 37 | 37-viewer-phone-es-board.png | /boards | Vera Viewer (viewer): Phone: Spanish chip names and "Origen: Todos" swapped into the board |
| 38 | 38-viewer-phone-es-tile.png | /dashboard?range=90 | Vera Viewer (viewer): Phone: Spanish "Leads por origen" swapped into the tile |
| 39 | 39-owner-phone-es-editor.png | /boards | Uma Owner (owner): Phone: Spanish labels, help and buttons swapped into the editor |

Uncaught page errors: 0
