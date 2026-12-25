# Assigned cards and contact delete (079): tester QA browser test

## Checks
- the Opportunity board loads (agent A): 30 shimmer placeholder(s), no loading words
- Agent A, Opportunity board: sees "Meera Joshi" (assigned to him by profile id), not "Nikhil Rao" (agent B's) or the owner's unassigned WhatsApp enquiries; the card is draggable
- Hand cursor on every clickable item (agent A, Opportunity board)
- Agent A dragged "Meera Joshi" New -> Replied on the Opportunity board; saved, still there after a reload
- Hand cursor on every clickable item (agent A, card sheet)
- Agent A opened his Opportunity card; the Activity tab shows his move New -> Replied
- Agent A, custom board: sees "Kiran 3-month plan", not "Tara 6-month plan" (agent B's) or "Xena 12-week plan" (nobody's)
- Hand cursor on every clickable item (agent A, custom board)
- Hand cursor on every clickable item (agent A, deal form)
- Agent A saved "Kiran 3-month plan": Trial -> Proposal sent and value 9,999 -> 12,000 (database), still assigned to him
- Agent A dragged "Kiran 3-month plan" Proposal sent -> Joined; saved, still there after a reload
- Agent A, Kiran 3-month plan Activity tab: both moves (Trial -> Proposal sent, Proposal sent -> Joined) listed
- the dashboard loads (agent A): 53 shimmer placeholder(s), no loading words
- Agent A dashboard: Open deals 2 and Pipeline value ₹17,000 = his two assigned cards (screen and dashboard_overview)
- Agent A, Contacts: lists Kiran Rao and Meera Joshi (contacts of his assigned cards); not Tara Singh, Nikhil Rao, Omar Owneronly, Zoya Khan or Priya Control
- Phone: every tap target is at least 44px (agent A, Opportunity card on a phone)
- Phone: every tap target is at least 44px (agent A, card sheet on a phone)
- Phone: every tap target is at least 44px (agent A, deal form on a phone)
- Agent A on a phone (390px): both boards show only his cards; the card sheet, its Activity tab and the deal form open
- Agent B: boards show only her own cards (Nikhil Rao, Tara 6-month plan); a Contacts search for "Kiran" / "Meera" finds nothing
- Agent B by id: reading Ravi's two cards returns nothing; updating Kiran's value changes nothing; move_deal is refused; card history is refused
- Viewer: both boards show every card (assigned to A, B and nobody); no Add card / Edit board / card menu / drag; the form is read-only with no Save; no Make client; Activity readable
- Viewer: a mouse drag of a card moves nothing
- Viewer on a phone: no Add card and no card menus on the Opportunity board
- Owner reassigned "Kiran 3-month plan" Ravi -> Neha (database): Neha now sees the card and Kiran Rao in Contacts; Ravi sees neither
- Owner deleted Zoya Khan from the Contacts row menu: toast "Contact deleted"; contact and chat gone; card kept on Opportunity with no contact or chat link
- Hand cursor on every clickable item (owner, card menu)
- Zoya Khan's card after the delete: menu hides Open chat / Make client; the sheet shows "No WhatsApp chat", no inbox link, no Make client; Activity opens
- Hand cursor on every clickable item (owner, Contacts)
- Owner bulk-deleted Yash Verma and Xena Paul: toast "2 contacts deleted"; contacts and chats gone; both Opportunity cards and "Xena 12-week plan" (custom board) kept with no contact / chat link
- "Xena 12-week plan" (contact deleted): form and Activity open without errors (Save disabled: needs a contact); dragging it to Joined saves
- Inbox (owner): lists Priya Control; no chat for Zoya Khan, Yash Verma or Xena Paul
- Inbox opened with Zoya Khan's deleted chat link: no crash, nothing of hers shown
- Phone: every tap target is at least 44px (owner, sheet of a card with a deleted contact, phone)
- Phone (390px, light): Zoya Khan's kept card opens; the Inbox shows no deleted chats

## Findings (soft: recorded, not failed)
- Low: "Xena 12-week plan" (custom board) after its contact was deleted: the form opens, but Save Changes is disabled until a new contact is picked (deal form needs a contact), so its value / stage / assignee can't be edited from the form; drag still moves it. Pre-existing rule, made more visible now that WhatsApp-enquiry contacts can be deleted.

## Notes
- Agent A, Meera Joshi Activity lines: Ravi Agent Agent moved the card from New to Replied | System created the card
- Agent A, Kiran 3-month plan Activity lines: Ravi Agent Agent moved the card from Proposal sent to Joined | Ravi Agent Agent moved the card from Trial to Proposal sent | Ravi Agent Agent changed the value from ₹9,999 to ₹12,000 | System created the card
- Agent B card_activity on Ravi's card: error {"message":"Card not found","code":"22023","details":null,"hint":null}; move_deal: {"message":"Card not found","code":"22023","details":null,"hint":null}
- The app has no direct link to a single card (cards open only from the board), so the direct-link check is the data API by id above.
- Zoya Khan (deleted contact) Activity lines: Asha Owner Owner unlinked the card from another contact | System created the card from a WhatsApp message; open-chat links: none
- Xena 12-week plan (contact deleted) Activity lines: Asha Owner Owner unlinked the card from another contact | System created the card

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-agentA-opportunity-shimmer.png | /boards | Ravi Agent (agentA): the Opportunity board loads (agent A) |
| 2 | 02-agentA-opportunity-board.png | /boards | Ravi Agent (agentA): Opportunity: Meera Joshi (assigned to Ravi) in New; Nikhil Rao (Neha's) and the owner's enquiries not shown |
| 3 | 03-agentA-opportunity-dragged.png | /boards | Ravi Agent (agentA): Dragged: Meera Joshi now in Replied (after a reload) |
| 4 | 04-agentA-opportunity-sheet.png | /boards | Ravi Agent (agentA): Meera Joshi's card sheet (no chat: "No WhatsApp chat with this person yet"; Make client offered) |
| 5 | 05-agentA-opportunity-activity.png | /boards | Ravi Agent (agentA): Meera Joshi > Activity: "moved the card from New to Replied" by Ravi |
| 6 | 06-agentA-custom-board-light.png | /boards?board=c615c135-8b6a-4768-aa88-81ac7e0b46c0 | Ravi Agent (agentA): Light mode, Personal training: only Kiran 3-month plan (assigned to Ravi) in Trial |
| 7 | 07-agentA-custom-card-edit.png | /boards?board=c615c135-8b6a-4768-aa88-81ac7e0b46c0 | Ravi Agent (agentA): Kiran 3-month plan open: Stage -> Proposal sent, value -> 12000 |
| 8 | 08-agentA-custom-dragged-light.png | /boards?board=c615c135-8b6a-4768-aa88-81ac7e0b46c0 | Ravi Agent (agentA): Light mode: Kiran 3-month plan dragged to Joined, ₹12,000 (after a reload) |
| 9 | 09-agentA-custom-activity-light.png | /boards?board=c615c135-8b6a-4768-aa88-81ac7e0b46c0 | Ravi Agent (agentA): Light mode: Kiran 3-month plan > Activity: Trial -> Proposal sent (with the value change) and Proposal sent -> Joined |
| 10 | 10-agentA-dashboard-shimmer.png | /dashboard | Ravi Agent (agentA): the dashboard loads (agent A) |
| 11 | 11-agentA-dashboard.png | /dashboard | Ravi Agent (agentA): Dashboard Sales: Open deals 2, Pipeline value ₹17,000 (his two assigned cards) |
| 12 | 12-agentA-contacts.png | /contacts | Ravi Agent (agentA): Contacts: Kiran Rao and Meera Joshi (his cards' contacts) only |
| 13 | 13-agentA-phone-opportunity.png | /boards | Ravi Agent (agentA): Phone: Opportunity with Meera Joshi only |
| 14 | 14-agentA-phone-opportunity-activity.png | /boards | Ravi Agent (agentA): Phone: Meera Joshi > Activity |
| 15 | 15-agentA-phone-custom-board.png | /boards?board=c615c135-8b6a-4768-aa88-81ac7e0b46c0 | Ravi Agent (agentA): Phone: Personal training with Kiran 3-month plan only |
| 16 | 16-agentA-phone-deal-form.png | /boards?board=c615c135-8b6a-4768-aa88-81ac7e0b46c0 | Ravi Agent (agentA): Phone: Kiran 3-month plan's form |
| 17 | 17-agentB-opportunity.png | /boards | Neha Agent (agentB): Neha, Opportunity: Nikhil Rao (hers), not Meera Joshi (Ravi's) |
| 18 | 18-agentB-custom-board.png | /boards?board=c615c135-8b6a-4768-aa88-81ac7e0b46c0 | Neha Agent (agentB): Neha, Personal training: Tara 6-month plan (hers), not Kiran 3-month plan (Ravi's) |
| 19 | 19-agentB-contacts-search-kiran.png | /contacts | Neha Agent (agentB): Neha searches Contacts for "Kiran": nothing found |
| 20 | 20-viewer-opportunity-light.png | /boards | Vik Viewer (viewer): Viewer, light: Opportunity shows every card; no Add card, no card menus, no drag |
| 21 | 21-viewer-opportunity-sheet-light.png | /boards | Vik Viewer (viewer): Viewer: Meera Joshi's sheet, Activity readable, no Make client |
| 22 | 22-viewer-custom-board-light.png | /boards?board=c615c135-8b6a-4768-aa88-81ac7e0b46c0 | Vik Viewer (viewer): Viewer, light: Personal training shows all three cards; no Add card, Edit board or drag |
| 23 | 23-viewer-custom-form-light.png | /boards?board=c615c135-8b6a-4768-aa88-81ac7e0b46c0 | Vik Viewer (viewer): Viewer: Kiran 3-month plan's form read-only (fields greyed, no Save) |
| 24 | 24-viewer-phone-opportunity.png | /boards | Vik Viewer (viewer): Viewer, phone: Opportunity, no Add card, no card menus |
| 25 | 25-owner-reassign.png | /boards?board=c615c135-8b6a-4768-aa88-81ac7e0b46c0 | Asha Owner (owner): Owner: Kiran 3-month plan Assigned To changed from Ravi to Neha |
| 26 | 26-agentB-after-reassign.png | /boards?board=c615c135-8b6a-4768-aa88-81ac7e0b46c0 | Neha Agent (agentB): Neha after the reassign: Kiran 3-month plan and Tara 6-month plan |
| 27 | 27-agentA-after-reassign.png | /boards?board=c615c135-8b6a-4768-aa88-81ac7e0b46c0 | Ravi Agent (agentA): Ravi after the reassign: Kiran 3-month plan gone from his board |
| 28 | 28-owner-single-deleted.png | /contacts | Asha Owner (owner): Contacts: "Contact deleted", Zoya Khan gone |
| 29 | 29-owner-opportunity-after-single.png | /boards | Asha Owner (owner): Opportunity: Zoya Khan's card still in New |
| 30 | 30-owner-deleted-card-menu.png | /boards | Asha Owner (owner): Zoya Khan's card menu: no Open chat, no Make client; Move to and Mark as lost remain |
| 31 | 31-owner-deleted-card-sheet.png | /boards | Asha Owner (owner): Zoya Khan's sheet: no chat, no Open chat in Inbox, no Make client |
| 32 | 32-owner-deleted-card-activity.png | /boards | Asha Owner (owner): Zoya Khan's sheet > Activity still opens |
| 33 | 33-owner-bulk-selected.png | /contacts | Asha Owner (owner): Contacts: Yash Verma and Xena Paul ticked, "2 selected", Delete selected |
| 34 | 34-owner-bulk-confirm.png | /contacts | Asha Owner (owner): Confirm: delete 2 selected contacts |
| 35 | 35-owner-bulk-deleted.png | /contacts | Asha Owner (owner): "2 contacts deleted"; Yash Verma and Xena Paul gone, Priya Control still there |
| 36 | 36-owner-opportunity-after-bulk.png | /boards | Asha Owner (owner): Opportunity: Yash Verma's and Xena Paul's cards still there |
| 37 | 37-owner-custom-after-bulk.png | /boards?board=c615c135-8b6a-4768-aa88-81ac7e0b46c0 | Asha Owner (owner): Personal training: "Xena 12-week plan" still in Proposal sent |
| 38 | 38-owner-custom-card-no-contact.png | /boards?board=c615c135-8b6a-4768-aa88-81ac7e0b46c0 | Asha Owner (owner): "Xena 12-week plan" form after its contact was deleted (Contact: none) |
| 39 | 39-owner-custom-card-no-contact-activity.png | /boards?board=c615c135-8b6a-4768-aa88-81ac7e0b46c0 | Asha Owner (owner): "Xena 12-week plan" > Activity still opens |
| 40 | 40-owner-custom-card-no-contact-dragged.png | /boards?board=c615c135-8b6a-4768-aa88-81ac7e0b46c0 | Asha Owner (owner): "Xena 12-week plan" dropped on Joined |
| 41 | 41-owner-inbox-after.png | /inbox | Asha Owner (owner): Inbox: only Priya Control; the deleted contacts' chats are gone |
| 42 | 42-owner-inbox-old-link.png | /inbox?c=c9b7763e-9fa6-4d26-8764-00afbc371eec | Asha Owner (owner): Inbox opened with Zoya Khan's old chat link: no crash, her chat not shown |
| 43 | 43-owner-phone-opportunity-light.png | /boards | Asha Owner (owner): Phone, light: Zoya Khan's card still on the board |
| 44 | 44-owner-phone-deleted-sheet-light.png | /boards | Asha Owner (owner): Phone, light: Zoya Khan's sheet, no chat link, no Make client |
| 45 | 45-owner-phone-inbox-light.png | /inbox | Asha Owner (owner): Phone, light: Inbox with Priya Control only |

Uncaught page errors: 0

Console errors: 0

API responses 5xx: 0
