# Lead source (part 5): browser test

## Checks
- Opportunity board, owner: Priya Kapoor shows "WhatsApp", Neha Gupta "Meta ad" (tooltip names the ad), Dev Malhotra "Referral"
- Opportunity board filter: "Meta ad" leaves only Neha Gupta and puts ?source=meta_ad in the address; "Website" (none yet) shows "No cards from Website here." and Show all sources brings back all three
- Owner changed Priya Kapoor's card from WhatsApp to Referral (referred by Kabir Mehta, note "Met at the Bandra gym"): saved on the card (her contact stays WhatsApp); the card shows "Referred by Kabir Mehta · Met at the Bandra gym"; Activity reads "Asha Owner Owner changed the lead source from WhatsApp to Referral" and keeps it under the Edits chip
- Coaching renewals (custom board): Sana's card "Imported", Arjun's "Added by hand" (taken from the contact); the filter to Imported keeps ?board= and ?source= and shows only Sana's card; the card form shows the source
- Contacts: rows show Meta ad / WhatsApp / Added by hand; the filter to Meta ad leaves only Neha Gupta; her contact shows "Ad: Diwali 21-day challenge" and a change button for the owner
- Inbox contact panel (laptop): Priya Kapoor shows WhatsApp, her contact's first source, while her card reads Referral
- Website form with no website listed: Settings shows "The form is off until you add your website below…"; a post from any site, or with no Origin, gets 403 and makes no contact
- Settings › Deals & currency: the website form code posts to http://localhost:3190/api/forms/<the account's key>; Copy code puts exactly that code on the clipboard; the country code starts at 91 (rupees). Round 3: the post refused while no site was listed shows in Settings as "Posts from http://coach-asha.test:42073 were refused (1 post)" (saved on website_forms as refused_origin/refused_count), with a help line for site builders; Add it saves the allowed list as [http://coach-asha.test:42073] in one click and clears the notice
- Form endpoint: a post from a site not on the list gets 403 with no CORS header; a post with the hidden honeypot field filled gets a quiet 200; neither makes a contact
- Form endpoint: a chunked 200 KB post with no Content-Length gets 413 and makes no contact (the 16 KB cap counts the bytes as they arrive); a small chunked post from the coach's site is saved as Website
- A visitor sent the form from the coach's site (http://www.coach-asha.test:42073/coaching?utm_source=instagram&utm_medium=paid&utm_campaign=new-year-12wk): contact Meera Iyer (+91 98116 00009, meera.iyer@example.com) with lead source Website and detail utm_source=instagram, utm_medium=paid, utm_campaign=new-year-12wk and the page address; an Opportunity card with source Website and the same detail; the message kept as a note
- Round 3: Meera Iyer sent the form twice more (new messages, another name typed) while their card is open: both 200, both messages kept as notes on the contact, the name unchanged, still one card and still the one notification from the first post
- Round 3: on the coach's site, a mistyped WhatsApp number ("98-11") shows "Please check your WhatsApp number." (the 400 answer names the field), not "Something went wrong"
- Opportunity board filtered to Website shows Meera Iyer's card with the Website chip; its sheet shows "www.coach-asha.test:42073/coaching · new-year-12wk" and its Activity starts "created the card from the website form"
- Signed WhatsApp Cloud API webhook message with an ad referral (headline "New Year 12-week transformation") from Rohan Desai: contact and Opportunity card with lead source Meta ad and the ad's id, headline, link and kind; the sheet shows "Ad: New Year 12-week transformation"; Activity: System created the card from a Meta ad / System added the tag Meta ad / WhatsApp 1 message, no reply yet
- Dashboard "Leads by source" (owner): 7 days meta_ad=2/0, referral=1/0, website=1/0; 30 days meta_ad=2/0, referral=2/0, website=1/0 (the 20-day-old referral joins); Today as 7 days; clicking the Meta ad row's Leads number (hand cursor there; round 3) opens /boards?source=meta_ad with Neha Gupta and Rohan Desai; the headings Source / Leads / Became clients / Value won each sit over their own column (measured, 2px)
- Contacts: /contacts?source=meta_ad opens with the filter on "Meta ad" and lists only Neha Gupta and Rohan Desai; a reload keeps it; picking Website puts ?source=website in the address; All takes it out
- An account with no Opportunity board: the tile counts new contacts per source (Added by hand 2, Imported 1) and says Contacts shows everyone from a source; tapping Added by hand opens /contacts?source=manual with the filter set and the imported contact hidden
- Agent (light mode): the chips show on the Opportunity board; the change button shows on a card the agent can see; the Dashboard tile shows the agent's visible leads
- Viewer: chips on the Opportunity board, the custom board card form, Contacts and the inbox contact panel, with no "Change lead source" button on any of them; no Website form in Settings
- Phone (390px), viewer: Opportunity cards show their chips; the card shows Referral with no change button
- Phone (390px), owner in light mode: the Lead source filter, the change button, the tile rows and the website form buttons are at least 44x44; no screen scrolls sideways; the tile's headings sit over their columns and its English and Spanish words fit (nothing cut off)
- Phone (390px), owner in dark mode: the tile shows; Contacts filtered to Website lists the website visitor
- Uncaught page errors in the run: 0

## Notes (tap sizes, cursors, tile rows)
- Priya's card Activity after the edit: Asha Owner Owner changed the lead source from WhatsApp to Referral | System created the card from a WhatsApp message | WhatsApp 1 message, no reply yet
- Chunked posts with no Content-Length: 200 KB -> HTTP 413; a small one -> HTTP 200
- Tile headings against the first row (laptop): [{"heading":"Source","shown":true,"headingX":[288,408],"cellX":[288,408]},{"heading":"Share of leads","shown":true,"headingX":[420,1076],"cellX":[420,1076]},{"heading":"Leads","shown":true,"headingX":[1088,1152],"cellX":[1088,1152]},{"heading":"Became clients","shown":true,"headingX":[1164,1268],"cellX":[1164,1268]},{"heading":"Value won","shown":true,"headingX":[1280,1392],"cellX":[1280,1392]}]
- Contacts rows with ?source=meta_ad: 0 before All
- Agent's Leads by source, 7 days: referral=1/0
- Phone, owner light, under 44x44 in the card's lead source field: none
- Phone, owner light, under 44x44 in Leads by source: none
- Tile headings against the first row (phone): [{"heading":"Source","shown":true,"headingX":[40,168],"cellX":[40,168]},{"heading":"Share of leads","shown":true,"headingX":[176,214],"cellX":[176,214]},{"heading":"Leads","shown":true,"headingX":[222,270],"cellX":[222,270]},{"heading":"Became clients","shown":true,"headingX":[278,350],"cellX":[278,350]},{"heading":"Value won","shown":false,"headingX":[0,0],"cellX":null}]
- Phone tile with Spanish words: {"over":[],"split":[],"wide":0}
- Phone, owner light, under 44x44 in the Website form card: none

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-opportunity-chips.png | /boards | Asha Owner (owner): Opportunity board: WhatsApp, Meta ad and Referral chips on the cards |
| 2 | 02-owner-opportunity-filter-meta-ad.png | /boards?source=meta_ad | Asha Owner (owner): Opportunity board filtered to Meta ad: only Neha Gupta |
| 3 | 03-owner-opportunity-filter-empty.png | /boards?source=website | Asha Owner (owner): Filtered to Website before any website lead: "No cards from Website here." with Show all sources |
| 4 | 04-owner-edit-referral.png | /boards | Asha Owner (owner): Change lead source: Referral, referred by Kabir Mehta, with a note |
| 5 | 05-owner-edit-saved.png | /boards | Asha Owner (owner): Saved: the card reads Referral, "Referred by Kabir Mehta · Met at the Bandra gym" |
| 6 | 06-owner-edit-activity.png | /boards | Asha Owner (owner): Activity, Edits: "Asha Owner changed the lead source from WhatsApp to Referral" |
| 7 | 07-owner-custom-board-chips.png | /boards?board=c865a01e-37e1-4ead-a08d-9f7bb79ce4e3 | Asha Owner (owner): Coaching renewals: Imported and Added by hand chips |
| 8 | 08-owner-custom-board-filter.png | /boards?board=c865a01e-37e1-4ead-a08d-9f7bb79ce4e3&source=import | Asha Owner (owner): Coaching renewals filtered to Imported: only Sana's card |
| 9 | 09-owner-custom-board-card-form.png | /boards?board=c865a01e-37e1-4ead-a08d-9f7bb79ce4e3&source=import | Asha Owner (owner): Sana's card form: Lead source Imported with the change button |
| 10 | 10-owner-contacts-chips.png | /contacts | Asha Owner (owner): Contacts: each row shows its lead source |
| 11 | 11-owner-contacts-filter.png | /contacts?source=meta_ad | Asha Owner (owner): Contacts filtered to Meta ad: only Neha Gupta |
| 12 | 12-owner-contacts-panel.png | /contacts?source=meta_ad | Asha Owner (owner): Neha Gupta's contact: Lead source Meta ad, "Ad: Diwali 21-day challenge", change button |
| 13 | 13-owner-inbox-panel.png | /inbox?c=8838edb9-8f12-4ca3-abc3-9c02f242e875 | Asha Owner (owner): Inbox: Priya Kapoor's contact panel, Lead source WhatsApp (her first source; the card is Referral) |
| 14 | 14-owner-settings-website-form.png | /settings?tab=deals | Asha Owner (owner): Settings › Deals & currency: Website form code, Copy code, allowed websites, country code 91 |
| 15 | 15-owner-settings-form-off.png | /settings?tab=deals | Asha Owner (owner): No website listed yet: "The form is off until you add your website below" |
| 16 | 16-owner-settings-refused-notice.png | /settings?tab=deals | Asha Owner (owner): Round 3: "Posts from http://coach-asha.test:42073 were refused (1 post)" with Add it and Dismiss; the site-builder help line |
| 17 | 17-owner-settings-origin-saved.png | /settings?tab=deals | Asha Owner (owner): Add it: the refused site is now the allowed website; the notice and "form is off" are gone |
| 18 | 18-visitor-coach-site-form.png | (coach website, www)/coaching?utm_source=instagram&utm_medium=paid&utm_campaign=new-year-12wk | Website visitor: The coach's own website with the pasted form, filled in (arrived with utm tags) |
| 19 | 19-visitor-coach-site-sent.png | (coach website, www)/coaching?utm_source=instagram&utm_medium=paid&utm_campaign=new-year-12wk | Website visitor: Sent: "Thanks! We'll message you on WhatsApp soon." |
| 20 | 20-visitor-coach-site-bad-number.png | (coach website, www)/coaching | Website visitor: Round 3: a mistyped number ("98-11") shows "Please check your WhatsApp number." |
| 21 | 21-owner-website-card.png | /boards?source=website | Asha Owner (owner): Opportunity, filtered to Website: Meera Iyer's card, "www.coach-asha.test:42073/coaching · new-year-12wk" |
| 22 | 22-owner-meta-ad-card.png | /boards | Asha Owner (owner): Rohan Desai's card from the webhook: Meta ad, "Ad: New Year 12-week transformation" |
| 23 | 23-owner-dashboard-7-days.png | /dashboard?range=7 | Asha Owner (owner): Dashboard, 7 days: Leads by source, Meta ad 2, Referral 1, Website 1; Leads / Became clients / Value won over their own columns |
| 24 | 24-owner-dashboard-30-days.png | /dashboard?range=30 | Asha Owner (owner): Dashboard, 30 days: Referral 2 (Dev's card from 20 days ago joins) |
| 25 | 25-owner-dashboard-to-board.png | /boards?source=meta_ad | Asha Owner (owner): Tapping Meta ad on the tile: the Opportunity board filtered to Meta ad |
| 26 | 26-owner-contacts-source-from-url.png | /contacts?source=meta_ad | Asha Owner (owner): Contacts opened at /contacts?source=meta_ad: the filter reads Meta ad, only Neha and Rohan |
| 27 | 27-solo-solo-dashboard-contacts.png | /dashboard?range=7 | Sol Solo (solo): An account with no Opportunity board: Leads by source counts new contacts (Added by hand 2, Imported 1) |
| 28 | 28-solo-solo-contacts-filtered.png | /contacts?source=manual | Sol Solo (solo): Tapping Added by hand: Contacts opens with the filter set, the imported contact hidden |
| 29 | 29-agent-light-priya-card.png | /boards | Ravi Agent (agent): Agent, light mode: Priya Kapoor's card, Referral with the change button |
| 30 | 30-agent-light-dashboard.png | /dashboard?range=7 | Ravi Agent (agent): Agent, light mode: Leads by source with the agent's own visibility |
| 31 | 31-viewer-card-no-edit.png | /boards | Vik Viewer (viewer): Viewer: Priya Kapoor's card shows Referral and no change button |
| 32 | 32-viewer-contact-no-edit.png | /contacts | Vik Viewer (viewer): Viewer: Neha Gupta's contact shows Meta ad and no change button |
| 33 | 33-viewer-phone-board.png | /boards | Vik Viewer (viewer): Phone, viewer: Opportunity cards with their chips |
| 34 | 34-viewer-phone-card.png | /boards | Vik Viewer (viewer): Phone, viewer: Priya Kapoor's card, Referral, nothing to change |
| 35 | 35-owner-phone-light-board.png | /boards | Asha Owner (owner): Phone, light mode: Opportunity board with chips and the Lead source filter |
| 36 | 36-owner-phone-light-editor.png | /boards | Asha Owner (owner): Phone, light mode: the lead source editor open on Priya's card |
| 37 | 37-owner-phone-light-dashboard.png | /dashboard?range=7 | Asha Owner (owner): Phone, light mode: Leads by source (rows 44px tall) |
| 38 | 38-owner-phone-light-dashboard-es.png | /dashboard?range=7 | Asha Owner (owner): Phone: the tile with Spanish words swapped in ("Origen", "Clientes", "Anuncio de Meta", "Recomendación"): nothing cut off or split mid-word |
| 39 | 39-owner-phone-light-settings.png | /settings?tab=deals | Asha Owner (owner): Phone, light mode: the Website form card (code scrolls inside its box) |
| 40 | 40-owner-phone-dark-dashboard.png | /dashboard?range=30 | Asha Owner (owner): Phone, dark mode: Leads by source, 30 days |
| 41 | 41-owner-phone-dark-contacts-filter.png | /contacts?source=website | Asha Owner (owner): Phone, dark mode: Contacts filtered to Website, Meera Iyer |

Uncaught page errors: 0
