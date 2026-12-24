# Card activity (part 4): browser test

## Checks
- Owner dragged Riya Sharma from New to Replied on the Opportunity board (saved) and added a note on her contact from Contacts
- While the history loads, a timeline-shaped shimmer shows and no loading text
- Opportunity card, owner: Activity shows, newest first under "TODAY, THU, DEC 24": Asha Owner Owner added a note / Asha Owner Owner moved the card from New to Replied / WhatsApp 5 messages, last reply from Asha Owner at 11:44 PM / System created the card from a WhatsApp message; the note's text in a box; "Open chat" links to /inbox?c=<chat>; the footer says nobody can edit or delete it; the in-stage place change from the drag is not shown
- Filters on the Opportunity card: Stage moves shows only the move, Notes only the note, Messages only the WhatsApp line, Edits and Calls say nothing of that kind yet; All brings back all four; the chosen chip is aria-pressed
- Every tab, chip, link and button in the card sheet shows the hand cursor
- "Open chat" on the WhatsApp line opens that chat in the Inbox
- Owner dragged "Arjun 12-week renewal" from Due soon to Reminded and saved value 14999 and notes in its form
- Coaching renewals card, owner: Activity shows Asha Owner Owner changed the value from ₹11,999 to ₹14,999 / Asha Owner Owner changed the card's notes / Asha Owner Owner moved the card from Due soon to Reminded / Asha Owner Owner added the card (₹ with Indian grouping from the account currency); the Save button is hidden on the Activity tab; Edits shows only the value change, Notes only the notes, Messages none (no chat on this card)
- Agent (light mode) opens Riya Sharma (their assigned chat) and sees the same four lines: Asha Owner Owner added a note / Asha Owner Owner moved the card from New to Replied / WhatsApp 5 messages, last reply from Asha Owner at 11:44 PM / System created the card from a WhatsApp message
- Viewer opens "Arjun 12-week renewal" and sees its four lines (value with ₹ first); no Save button
- Phone (390px), viewer: Activity tab opens on Riya Sharma; every tab, chip and link there is at least 44x44; nothing scrolls sideways; the Messages chip narrows it to the WhatsApp line
- Phone (390px), owner in light mode: the custom board card shows its four lines; tabs and chips at least 44x44
- Uncaught page errors in the run: 0

## Notes (tap sizes, cursors)
- Opportunity card, owner, All: Asha Owner Owner added a note | Asha Owner Owner moved the card from New to Replied | WhatsApp 5 messages, last reply from Asha Owner at 11:44 PM | System created the card from a WhatsApp message
- Clickable items in the Opportunity card sheet without the hand cursor: none
- Coaching renewals card, owner, All: Asha Owner Owner changed the value from ₹11,999 to ₹14,999 | Asha Owner Owner changed the card's notes | Asha Owner Owner moved the card from Due soon to Reminded | Asha Owner Owner added the card
- Phone (390px), viewer, under 44x44 in the Activity tab, its tabs and chips: none
- Phone (390px), owner light, deal form Activity: under 44x44: none

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-opportunity-before.png | /boards | Asha Owner (owner): Opportunity board: Riya Sharma in New |
| 2 | 02-owner-opportunity-dragged.png | /boards | Asha Owner (owner): Riya Sharma dragged into Replied |
| 3 | 03-owner-opportunity-card-chat.png | /boards | Asha Owner (owner): Riya Sharma opened: Chat and Activity tabs, Chat first |
| 4 | 04-owner-activity-loading.png | /boards | Asha Owner (owner): Activity tab loading: timeline-shaped shimmer, no loading text |
| 5 | 05-owner-opportunity-activity-all.png | /boards | Asha Owner (owner): Riya Sharma, Activity, All: WhatsApp day line, note, stage move, created from WhatsApp |
| 6 | 06-owner-opportunity-filter-stage.png | /boards | Asha Owner (owner): Filter "Stage moves": only those lines |
| 7 | 07-owner-opportunity-filter-message.png | /boards | Asha Owner (owner): Filter "Messages": only those lines |
| 8 | 08-owner-renewals-dragged.png | /boards?board=0a36233a-04db-45ba-a763-90060ffb6d19 | Asha Owner (owner): Arjun 12-week renewal dragged into Reminded |
| 9 | 09-owner-renewals-edit.png | /boards?board=0a36233a-04db-45ba-a763-90060ffb6d19 | Asha Owner (owner): Edit card: Details and Activity tabs; value 14999 and notes typed |
| 10 | 10-owner-renewals-activity-all.png | /boards?board=0a36233a-04db-45ba-a763-90060ffb6d19 | Asha Owner (owner): Arjun 12-week renewal, Activity, All: value ₹11,999 → ₹14,999, notes, stage move, added by hand |
| 11 | 11-owner-renewals-filter-edit.png | /boards?board=0a36233a-04db-45ba-a763-90060ffb6d19 | Asha Owner (owner): Filter Edits: only the value change |
| 12 | 12-agent-opportunity-activity-light.png | /boards | Ravi Agent (agent): Agent, light mode: Riya Sharma (their chat) Activity, all four lines |
| 13 | 13-viewer-renewals-activity.png | /boards?board=0a36233a-04db-45ba-a763-90060ffb6d19 | Vik Viewer (viewer): Viewer: Arjun 12-week renewal Activity, same four lines |
| 14 | 14-viewer-phone-activity-all.png | /boards | Vik Viewer (viewer): Phone, viewer: Riya Sharma Activity, All |
| 15 | 15-viewer-phone-filter-messages.png | /boards | Vik Viewer (viewer): Phone, viewer: Messages filter, one WhatsApp line with Open chat |
| 16 | 16-owner-phone-renewals-light.png | /boards?board=0a36233a-04db-45ba-a763-90060ffb6d19 | Asha Owner (owner): Phone, light mode: Arjun 12-week renewal Activity |

Uncaught page errors: 0
