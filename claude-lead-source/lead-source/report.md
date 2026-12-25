# Lead source (part 5): browser test

## Checks
- Opportunity board, owner: Priya Kapoor shows "WhatsApp", Neha Gupta "Meta ad" (tooltip names the ad), Dev Malhotra "Referral"
- Opportunity board filter: "Meta ad" leaves only Neha Gupta and puts ?source=meta_ad in the address; "Website" (none yet) shows "No cards from Website here." and Show all sources brings back all three
- Coaching renewals (custom board): Sana's card "Imported", Arjun's "Added by hand" (taken from the contact); the filter to Imported keeps ?board= and ?source= and shows only Sana's card; the card form shows the source
- Contacts: rows show Meta ad / WhatsApp / Added by hand; the filter to Meta ad leaves only Neha Gupta; her contact shows "Ad: Diwali 21-day challenge" and a change button for the owner
- Inbox contact panel (laptop): Priya Kapoor shows WhatsApp, her contact's first source, while her card reads Referral
- Settings › Deals & currency: the website form code posts to http://localhost:3190/api/forms/<the account's key>; Copy code puts exactly that code on the clipboard; the country code starts at 91 (rupees); the allowed website list saves as [http://127.0.0.1:39181]
- Form endpoint: a post from a site not on the list gets 403 with no CORS header; a post with the hidden honeypot field filled gets a quiet 200; neither makes a contact
- A visitor sent the form from the coach's site (http://127.0.0.1:39181/coaching?utm_source=instagram&utm_medium=paid&utm_campaign=new-year-12wk): contact Meera Iyer (+91 98116 00009, meera.iyer@example.com) with lead source Website and detail utm_source=instagram, utm_medium=paid, utm_campaign=new-year-12wk and the page address; an Opportunity card with source Website and the same detail; the message kept as a note
- Opportunity board filtered to Website shows Meera Iyer's card with the Website chip; its sheet shows "127.0.0.1:39181/coaching · new-year-12wk" and its Activity starts "created the card from the website form"
- Signed WhatsApp Cloud API webhook message with an ad referral (headline "New Year 12-week transformation") from Rohan Desai: contact and Opportunity card with lead source Meta ad and the ad's id, headline, link and kind; the sheet shows "Ad: New Year 12-week transformation"; Activity: System created the card from a Meta ad / System added the tag Meta ad / WhatsApp 1 message, no reply yet
- Dashboard "Leads by source" (owner): 7 days meta_ad=2/0, referral=1/0, website=1/0; 30 days meta_ad=2/0, referral=2/0, website=1/0 (the 20-day-old referral joins); Today as 7 days; tapping Meta ad opens /boards?source=meta_ad with Neha Gupta and Rohan Desai
- Agent (light mode): the chips show on the Opportunity board; the change button shows on a card the agent can see; the Dashboard tile shows the agent's visible leads
- Viewer: chips on the Opportunity board, the custom board card form, Contacts and the inbox contact panel, with no "Change lead source" button on any of them; no Website form in Settings
- Phone (390px), viewer: Opportunity cards show their chips; the card shows Referral with no change button
- Phone (390px), owner in light mode: the Lead source filter, the change button, the tile rows and the website form buttons are at least 44x44; no screen scrolls sideways
- Phone (390px), owner in dark mode: the tile shows; Contacts filtered to Website lists the website visitor
- Uncaught page errors in the run: 0

## Notes (tap sizes, cursors, tile rows)
- Priya's card Activity after the edit: Asha Owner Owner changed the lead source from WhatsApp to Referral | System created the card from a WhatsApp message | WhatsApp 1 message, no reply yet
- Agent's Leads by source, 7 days: referral=1/0
- Phone, owner light, under 44x44 in the card's lead source field: none
- Phone, owner light, under 44x44 in Leads by source: none
- Phone, owner light, under 44x44 in the Website form card: none

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-opportunity-chips.png | /boards | Asha Owner (owner): Opportunity board: WhatsApp, Meta ad and Referral chips on the cards |
| 2 | 02-owner-opportunity-filter-meta-ad.png | /boards?source=meta_ad | Asha Owner (owner): Opportunity board filtered to Meta ad: only Neha Gupta |
| 3 | 03-owner-opportunity-filter-empty.png | /boards?source=website | Asha Owner (owner): Filtered to Website before any website lead: "No cards from Website here." with Show all sources |
| 4 | 04-owner-edit-referral.png | /boards | Asha Owner (owner): Change lead source: Referral, referred by Kabir Mehta, with a note |
| 5 | 05-owner-edit-saved.png | /boards | Asha Owner (owner): Saved: the card reads Referral, "Referred by Kabir Mehta · Met at the Bandra gym" |
| 6 | 06-owner-custom-board-chips.png | /boards?board=8dedd376-d139-42b3-a7c0-ceed38b374e1 | Asha Owner (owner): Coaching renewals: Imported and Added by hand chips |
| 7 | 07-owner-custom-board-filter.png | /boards?board=8dedd376-d139-42b3-a7c0-ceed38b374e1&source=import | Asha Owner (owner): Coaching renewals filtered to Imported: only Sana's card |
| 8 | 08-owner-custom-board-card-form.png | /boards?board=8dedd376-d139-42b3-a7c0-ceed38b374e1&source=import | Asha Owner (owner): Sana's card form: Lead source Imported with the change button |
| 9 | 09-owner-contacts-chips.png | /contacts | Asha Owner (owner): Contacts: each row shows its lead source |
| 10 | 10-owner-contacts-filter.png | /contacts | Asha Owner (owner): Contacts filtered to Meta ad: only Neha Gupta |
| 11 | 11-owner-contacts-panel.png | /contacts | Asha Owner (owner): Neha Gupta's contact: Lead source Meta ad, "Ad: Diwali 21-day challenge", change button |
| 12 | 12-owner-inbox-panel.png | /inbox?c=ff1dec01-9aac-4aea-bf1e-5fc6eb35b0dc | Asha Owner (owner): Inbox: Priya Kapoor's contact panel, Lead source WhatsApp (her first source; the card is Referral) |
| 13 | 13-owner-settings-website-form.png | /settings?tab=deals | Asha Owner (owner): Settings › Deals & currency: Website form code, Copy code, allowed websites, country code 91 |
| 14 | 14-owner-settings-origin-saved.png | /settings?tab=deals | Asha Owner (owner): Allowed websites saved: only the coach's site may send the form |
| 15 | 15-visitor-coach-site-form.png | (coach website)/coaching?utm_source=instagram&utm_medium=paid&utm_campaign=new-year-12wk | Website visitor: The coach's own website with the pasted form, filled in (arrived with utm tags) |
| 16 | 16-visitor-coach-site-sent.png | (coach website)/coaching?utm_source=instagram&utm_medium=paid&utm_campaign=new-year-12wk | Website visitor: Sent: "Thanks! We'll message you on WhatsApp soon." |
| 17 | 17-owner-website-card.png | /boards?source=website | Asha Owner (owner): Opportunity, filtered to Website: Meera Iyer's card, "127.0.0.1:39181/coaching · new-year-12wk" |
| 18 | 18-owner-meta-ad-card.png | /boards | Asha Owner (owner): Rohan Desai's card from the webhook: Meta ad, "Ad: New Year 12-week transformation" |
| 19 | 19-owner-dashboard-7-days.png | /dashboard?range=7 | Asha Owner (owner): Dashboard, 7 days: Leads by source, Meta ad 2, Referral 1, Website 1 |
| 20 | 20-owner-dashboard-30-days.png | /dashboard?range=30 | Asha Owner (owner): Dashboard, 30 days: Referral 2 (Dev's card from 20 days ago joins) |
| 21 | 21-owner-dashboard-to-board.png | /boards?source=meta_ad | Asha Owner (owner): Tapping Meta ad on the tile: the Opportunity board filtered to Meta ad |
| 22 | 22-agent-light-priya-card.png | /boards | Ravi Agent (agent): Agent, light mode: Priya Kapoor's card, Referral with the change button |
| 23 | 23-agent-light-dashboard.png | /dashboard?range=7 | Ravi Agent (agent): Agent, light mode: Leads by source with the agent's own visibility |
| 24 | 24-viewer-card-no-edit.png | /boards | Vik Viewer (viewer): Viewer: Priya Kapoor's card shows Referral and no change button |
| 25 | 25-viewer-contact-no-edit.png | /contacts | Vik Viewer (viewer): Viewer: Neha Gupta's contact shows Meta ad and no change button |
| 26 | 26-viewer-phone-board.png | /boards | Vik Viewer (viewer): Phone, viewer: Opportunity cards with their chips |
| 27 | 27-viewer-phone-card.png | /boards | Vik Viewer (viewer): Phone, viewer: Priya Kapoor's card, Referral, nothing to change |
| 28 | 28-owner-phone-light-board.png | /boards | Asha Owner (owner): Phone, light mode: Opportunity board with chips and the Lead source filter |
| 29 | 29-owner-phone-light-editor.png | /boards | Asha Owner (owner): Phone, light mode: the lead source editor open on Priya's card |
| 30 | 30-owner-phone-light-dashboard.png | /dashboard?range=7 | Asha Owner (owner): Phone, light mode: Leads by source (rows 44px tall) |
| 31 | 31-owner-phone-light-settings.png | /settings?tab=deals | Asha Owner (owner): Phone, light mode: the Website form card (code scrolls inside its box) |
| 32 | 32-owner-phone-dark-dashboard.png | /dashboard?range=30 | Asha Owner (owner): Phone, dark mode: Leads by source, 30 days |
| 33 | 33-owner-phone-dark-contacts-filter.png | /contacts | Asha Owner (owner): Phone, dark mode: Contacts filtered to Website, Meera Iyer |

Uncaught page errors: 0
