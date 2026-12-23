# Boards (part 1): browser test

## Checks
- While a board loads, a column-shaped shimmer (board-skeleton) shows and no loading text, on Opportunity and on another board
- Menu: Sales group shows Boards then Contacts; no Pipelines or Enquiries entries; clicking Boards opens /boards titled Boards
- /boards opens on the Opportunity tab (first, selected, no ?board=), tabs show 3 and 3 open cards; Edit stages, Add enquiry and Add board are shown to the owner
- Hand cursor on both tabs, Add board and every other control on /boards
- Clicking the second tab opens Coaching renewals (its stages Due soon, Reminded, Renewed, Not renewing and its deals), URL ?board=<its id>, tab selected
- A reload keeps the Coaching renewals tab open
- Clicking Opportunity goes back to plain /boards
- /enquiries redirects to /boards; /pipelines?x=1 to /boards?x=1; /pipelines?board=<id> opens that board on /boards
- /boards?board=<unknown id> goes back to /boards on the Opportunity tab
- /boards?board=<another account's board> goes back to /boards (Opportunity) and shows nothing of the other account
- Add board opens with Sales picked, stages New, Contacted, Call booked, Proposal sent, Won, Lost, a note naming ₹, and Create disabled until named
- Renewals template gives Due soon, Reminded, Renewed, Not renewing; Blank gives one stage (New) whose remove button is disabled
- Create with an unnamed stage shows "Every stage needs a name.", with a duplicate (case ignored) "Two stages can't have the same name."; nothing is saved
- Opportunity board: a card's detail sheet opens with the chat, and Edit stages opens its sheet
- A fresh account's enquiries board is made as 'Opportunity'; migration 073 renames an old 'Enquiries' board to Opportunity and leaves a renamed one ('Leads') alone; the tab shows that name
- Admin: Add board, Edit stages, Add enquiry, Edit board and Add deal are all shown
- Agent: Boards in the menu; Opportunity shows only their own enquiry (count 1); Add enquiry and Add deal shown; no Add board, Edit stages or Edit board (renewals tab count shown to them: 0)
- Viewer: Boards in the menu; both tabs; on Coaching renewals no Add board, Edit board or Add deal
- Light mode: /boards (both tabs) and the Add board dialog
- Phone 390x844 (dark): tab row swipes with no scroll bar, no sideways page scroll, tabs 44px tall, nothing under 44x44 on Opportunity, Coaching renewals or in Add board
- Phone 390x844 (light): tab row swipes with no scroll bar, no sideways page scroll, tabs 44px tall, nothing under 44x44 on Opportunity, Coaching renewals or in Add board
- No uncaught page errors in any of the runs above

## Phone tap targets and cursors
- Add board: name box focused on open: true
- Add board: the new stage's box is focused after Add stage: true
- Add board on a laptop: dialog scrollTop 0, scrollHeight 810, clientHeight 810
- Add board keyboard reorder: ArrowUp pressed 8 times to move Onboarding up two places
- Phone dark: tab row scrollbar-width none, overflow-x auto, scroll-bar height 0px, swipeable true
- Phone dark, Opportunity: nothing under 44x44
- Phone dark, Coaching renewals: nothing under 44x44
- Phone dark, Add board dialog: nothing under 44x44
- Phone light: tab row scrollbar-width none, overflow-x auto, scroll-bar height 0px, swipeable true
- Phone light, Opportunity: nothing under 44x44
- Phone light, Coaching renewals: nothing under 44x44
- Phone light, Add board dialog: nothing under 44x44

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-loading-opportunity.png | /boards | Asha Owner (owner): Opportunity board loading: column-shaped shimmer, no text |
| 2 | 02-owner-loading-board.png | /boards?board=af401cb4-9487-43ac-ab8b-e7a3ef45130c | Asha Owner (owner): Coaching renewals loading: column-shaped shimmer, no text |
| 3 | 03-owner-menu.png | /dashboard | Asha Owner (owner): Menu: Sales group is Boards, Contacts; no Pipelines or Enquiries |
| 4 | 04-owner-opportunity.png | /boards | Asha Owner (owner): Boards opens on Opportunity (3 open), then Coaching renewals (3 open), then + Add board |
| 5 | 05-owner-renewals.png | /boards?board=af401cb4-9487-43ac-ab8b-e7a3ef45130c | Asha Owner (owner): Coaching renewals tab: its four stages and deals; URL ?board=<id> |
| 6 | 06-owner-renewals-reloaded.png | /boards?board=af401cb4-9487-43ac-ab8b-e7a3ef45130c | Asha Owner (owner): After a reload the same tab is still open |
| 7 | 07-owner-enquiries-redirect.png | /boards | Asha Owner (owner): /enquiries lands on /boards, Opportunity tab |
| 8 | 08-owner-bogus-board.png | /boards | Asha Owner (owner): A link to a board that does not exist goes back to /boards (Opportunity) |
| 9 | 09-owner-add-board-sales.png | /boards | Asha Owner (owner): Add board: Sales template picked, stages New, Contacted, Call booked, Proposal sent, Won, Lost; ₹ note |
| 10 | 10-owner-add-board-renewals.png | /boards | Asha Owner (owner): Renewals template: Due soon, Reminded, Renewed, Not renewing |
| 11 | 11-owner-add-board-blank.png | /boards | Asha Owner (owner): Blank template: one stage, New, which cannot be removed |
| 12 | 12-owner-add-board-empty-stage.png | /boards | Asha Owner (owner): An unnamed stage: "Every stage needs a name." and the box marked |
| 13 | 13-owner-add-board-duplicate.png | /boards | Asha Owner (owner): A second "won": "Two stages can't have the same name." |
| 14 | 14-owner-opportunity-card.png | /boards | Asha Owner (owner): Opportunity card opened: Karan's latest message |
| 15 | 15-owner-opportunity-edit-stages.png | /boards | Asha Owner (owner): Opportunity board: Edit stages sheet opens |
| 16 | 16-old-renamed-opportunity.png | /boards | Omar Oldboard (old): A board that was still called 'Enquiries' now shows as Opportunity (only tab) |
| 17 | 17-renamed-kept-leads.png | /boards | Lata Leads (renamed): A board the coach had renamed 'Leads' keeps its name, still first |
| 18 | 18-admin-renewals.png | /boards?board=af401cb4-9487-43ac-ab8b-e7a3ef45130c | Priya Admin (admin): Admin: Coaching renewals with Edit board, Add deal and Add board |
| 19 | 19-agent-opportunity.png | /boards | Ravi Agent (agent): Agent: only Riya (their chat), count 1; Add enquiry, no Edit stages, no Add board |
| 20 | 20-agent-renewals.png | /boards?board=af401cb4-9487-43ac-ab8b-e7a3ef45130c | Ravi Agent (agent): Agent: Coaching renewals (tab count 0); Add deal, no Edit board |
| 21 | 21-viewer-renewals.png | /boards?board=af401cb4-9487-43ac-ab8b-e7a3ef45130c | Vik Viewer (viewer): Viewer: Coaching renewals with no Edit board, Add deal or Add board |
| 22 | 22-viewer-opportunity.png | /boards | Vik Viewer (viewer): Viewer: Opportunity board did NOT load its cards |
| 23 | 23-owner-light-opportunity.png | /boards | Asha Owner (owner): Light mode: Opportunity tab |
| 24 | 24-owner-light-renewals.png | /boards?board=af401cb4-9487-43ac-ab8b-e7a3ef45130c | Asha Owner (owner): Light mode: Coaching renewals tab |
| 25 | 25-owner-light-add-board.png | /boards?board=af401cb4-9487-43ac-ab8b-e7a3ef45130c | Asha Owner (owner): Light mode: Add board dialog |
| 26 | 26-owner-phone-dark-opportunity.png | /boards | Asha Owner (owner): Phone (dark): Opportunity tab, tabs row with no scroll bar |
| 27 | 27-owner-phone-dark-renewals.png | /boards?board=af401cb4-9487-43ac-ab8b-e7a3ef45130c | Asha Owner (owner): Phone (dark): Coaching renewals tab |
| 28 | 28-owner-phone-dark-add-board.png | /boards?board=af401cb4-9487-43ac-ab8b-e7a3ef45130c | Asha Owner (owner): Phone (dark): Add board dialog |
| 29 | 29-owner-phone-dark-add-board-bottom.png | /boards?board=af401cb4-9487-43ac-ab8b-e7a3ef45130c | Asha Owner (owner): Phone (dark): Add board dialog scrolled to Create board |
| 30 | 30-owner-phone-light-opportunity.png | /boards | Asha Owner (owner): Phone (light): Opportunity tab, tabs row with no scroll bar |
| 31 | 31-owner-phone-light-renewals.png | /boards?board=af401cb4-9487-43ac-ab8b-e7a3ef45130c | Asha Owner (owner): Phone (light): Coaching renewals tab |
| 32 | 32-owner-phone-light-add-board.png | /boards?board=af401cb4-9487-43ac-ab8b-e7a3ef45130c | Asha Owner (owner): Phone (light): Add board dialog |
| 33 | 33-owner-phone-light-add-board-bottom.png | /boards?board=af401cb4-9487-43ac-ab8b-e7a3ef45130c | Asha Owner (owner): Phone (light): Add board dialog scrolled to Create board |

Uncaught page errors: 0
