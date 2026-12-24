# Boards (part 1): browser test

## Checks
- While a board loads, a column-shaped shimmer (board-skeleton) shows and no loading text, on Opportunity and on another board; it has six columns at the same left edge and width as the six real Opportunity columns (within 2px: 264+182, 458+182, 652+182, 846+182, 1040+182, 1234+182)
- Menu: Sales group shows Boards then Contacts; no Pipelines or Enquiries entries; clicking Boards opens /boards titled Boards
- Wording on the Opportunity tab (whole page, menu included): no "pipeline" (other than "Pipeline value") and no "enquir..."
- /boards opens on the Opportunity tab (first, selected, no ?board=), tabs show 3 and 3 open cards; Edit stages, Add card and Add board are shown to the owner; one subtitle; six columns fit at 1440px with the sidebar open (every column header inside the window, no sideways scroll), "Payment pending" on one line; the tab count (3) equals the open cards shown
- Hand cursor on both tabs, Add board and every other control on /boards
- Coaching renewals: no "pipeline" (other than "Pipeline value") or "enquir..." on the page; Add card opens a sheet titled "Add card" with no "pipeline", "enquir..." or "deal" in it
- Clicking the second tab opens Coaching renewals (its stages Due soon, Reminded, Renewed, Not renewing and its deals), URL ?board=<its id>, tab selected, button "Add card", tab count equals the open cards shown
- A reload keeps the Coaching renewals tab open
- Clicking Opportunity goes back to plain /boards
- /enquiries redirects to /boards; /pipelines?x=1 to /boards?x=1; /pipelines?board=<id> opens that board on /boards
- /boards?board=<unknown id> goes back to /boards on the Opportunity tab
- /boards?board=<another account's board> goes back to /boards (Opportunity) and shows nothing of the other account
- Add board opens with Sales picked, stages New, Contacted, Call booked, Proposal sent, Won, Lost, a note naming ₹, and Create disabled until named
- Renewals template gives Due soon, Reminded, Renewed, Not renewing; Blank ("Start with two stages and add your own") gives To do and Done, and the last stage left cannot be removed
- Typing in Add board: the board name and a stage name typed key by key keep their spaces and arrow-key edits ("Corporate wellness", "Discovery call"); ArrowUp/ArrowDown in a stage box move no stage
- Create with an unnamed stage shows "Every stage needs a name.", with a duplicate (case ignored) "Two stages can't have the same name."; nothing is saved
- Keyboard reorder (focus the handle, Space, ArrowUp x2, Space) moves Onboarding up two places: New, Discovery call, Call booked, Onboarding, Won, Lost; no drag key reached the page
- Escape during a keyboard drag in Add board puts the stage back and leaves the dialog open
- Mouse drag of Call booked above Discovery call: New, Call booked, Discovery call, Onboarding, Won, Lost
- Hand cursor on the template options, Cancel, Create board, Add stage and each remove button (drag handles show the grab cursor)
- Empty board: each of the six empty columns says "Drop a card here"; no "pipeline" (other than "Pipeline value") or "enquir..." on the page
- Create board: the dialog closes, a third tab "Corporate wellness" (0) opens with URL ?board=<its id>, columns New, Call booked, Discovery call, Onboarding, Won, Lost, all six fitting at 1440px with the sidebar open (every column header inside the window, no sideways scroll)
- Saved in the database: stages New, Call booked, Discovery call, Onboarding, Won, Lost at positions 0-5, on the owner's account, not the Opportunity board
- Opportunity board: a card's detail sheet opens with the chat, Add card opens its dialog, and Edit stages opens its sheet
- No "pipeline" (other than "Pipeline value") or "enquir..." in the card sheet, the Add card dialog or the Edit stages sheet
- A fresh account's enquiries board is made as 'Opportunity'; migration 073 renames an old 'Enquiries' board to Opportunity and leaves a renamed one ('Leads') alone; the tab shows that name
- Edit board: keyboard reorder (focus the handle, Space, ArrowUp x1, Space) moves Onboarding above Discovery call; no drag key reached the page; the dialog stays open
- Edit board: Escape during a keyboard drag puts the stage back and leaves the dialog open
- Edit board: typing a space and arrow keys in a stage name box edits the text ("New leads") and moves no stage
- Edit board: Save keeps the new order and name on the board and in the database (New leads, Call booked, Onboarding, Discovery call, Won, Lost)
- Deleting Corporate wellness from Edit board removes it from the database and its tab, and the screen goes to /boards on the Opportunity tab (not stuck loading)
- Dashboard (English build): the Board card's picker shows "Opportunity" for the owner's enquiries board; for a coach with only that board the card's link is /boards?board=93529687-71b1-47fa-82d0-c36714d36adb and opens /boards on the Opportunity tab; no "Enquiries"/"pipeline" in the card
- Admin: Add board, Edit stages, Add card (both boards) and Edit board are all shown
- Agent: Boards in the menu; Opportunity shows only their own enquiry (count 1); Add card shown on both boards; no Add board, Edit stages or Edit board; each tab count equals the open cards they see (Opportunity 1, renewals 0: no cards)
- Viewer: Boards in the menu; both tabs; on Coaching renewals no Add board, Edit board or Add card; tab count 3 equals the open cards shown
- Viewer: Opportunity board loads every card (Riya, Karan, Neha, Meera; tab count 3 = open cards shown), no load error, cards not draggable, no Edit stages, Add card, Edit board or Add board
- Viewer in an account whose Opportunity board doesn't exist yet: six empty columns (New, Replied, Call booked, Payment pending, Won, Lost), no load error, no buttons, nothing created in the database (tabs: Opportunity)
- Light mode: /boards (both tabs) and the Add board dialog
- Phone 390x844 (dark): tab row swipes with no scroll bar, no sideways page scroll, tabs 44px tall, nothing under 44x44 on Opportunity, Coaching renewals or in Add board
- Phone 390x844 (dark): Edit board fits the screen, has no Add board button, and nothing in it is under 44x44 (top and scrolled to the bottom)
- Phone 390x844 (light): tab row swipes with no scroll bar, no sideways page scroll, tabs 44px tall, nothing under 44x44 on Opportunity, Coaching renewals or in Add board
- Phone 390x844 (light): Edit board fits the screen, has no Add board button, and nothing in it is under 44x44 (top and scrolled to the bottom)
- Spanish Opportunity tab: not checked in a browser (the language is chosen at build time by NEXT_PUBLIC_APP_LOCALE, not per session or profile, so it would need a second build); the Spanish title the tab would show is "Oportunidad" (messages/es.json)
- No uncaught page errors in any of the runs above

## Phone tap targets and cursors
- Loading shimmer vs Opportunity columns at 1440px (left+width px): shimmer 264+182, 458+182, 652+182, 846+182, 1040+182, 1234+182; real 264+182, 458+182, 652+182, 846+182, 1040+182, 1234+182
- Loading shimmer on Coaching renewals (4 stages) at 1440px: shimmer 264+182, 458+182, 652+182, 846+182, 1040+182, 1234+182; real 264+279, 555+279, 846+279, 1137+279
- Opportunity at 1440px, column title heights (one line is about 17px): New: 16px, Replied: 16px, Call booked: 16px, Payment pending: 16px, Won: 16px, Lost: 16px
- Opportunity at 1440px, column headers (left-right px): New 275-435; Replied 469-629; Call booked 663-823; Payment pending 857-1017; Won 1051-1211; Lost 1245-1405
- Add board: name box focused on open: true
- Add board: the new stage's box is focused after Add stage: true
- Add board on a laptop: dialog scrollTop 0, scrollHeight 810, clientHeight 810
- Add board keyboard reorder: after Space the handle's aria-pressed=true, live region ""; ArrowUp pressed 2 times, live region then ""; keys that reached the document: none
- Add board dialog, drag handles' cursor: grab
- Corporate wellness at 1440px, column headers (left-right px): New 277-306; Call booked 471-549; Discovery call 665-758; Onboarding 859-936; Won 1053-1081; Lost 1247-1274
- Known leftover (allowed, not a failure): the Edit stages sheet's "Move its # enquiry to" (moveCardsTo) still says enquiry, kept because click-through.browser.test.ts asserts it; it shows only when a stage with cards is marked for deletion (not on screen in this run)
- Edit board keyboard reorder: ArrowUp pressed 1 times; keys that reached the page during the drag: none
- Dashboard board card link for a coach with only Opportunity: /boards?board=93529687-71b1-47fa-82d0-c36714d36adb
- Phone dark: tab row scrollbar-width none, overflow-x auto, scroll-bar height 0px, swipeable true
- Phone dark, Opportunity: nothing under 44x44
- Phone dark, Coaching renewals: nothing under 44x44
- Phone dark, Add board dialog: nothing under 44x44
- Phone dark, Edit board dialog: nothing under 44x44
- Phone dark, Edit board dialog scrolled down: nothing under 44x44
- Phone light: tab row scrollbar-width none, overflow-x auto, scroll-bar height 0px, swipeable true
- Phone light, Opportunity: nothing under 44x44
- Phone light, Coaching renewals: nothing under 44x44
- Phone light, Add board dialog: nothing under 44x44
- Phone light, Edit board dialog: nothing under 44x44
- Phone light, Edit board dialog scrolled down: nothing under 44x44

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-loading-opportunity.png | /boards | Asha Owner (owner): Opportunity board loading: column-shaped shimmer, no text |
| 2 | 02-owner-loading-board.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Asha Owner (owner): Coaching renewals loading: column-shaped shimmer, no text |
| 3 | 03-owner-menu.png | /dashboard | Asha Owner (owner): Menu: Sales group is Boards, Contacts; no Pipelines or Enquiries |
| 4 | 04-owner-opportunity.png | /boards | Asha Owner (owner): Boards opens on Opportunity (3 open), then Coaching renewals (3 open), then + Add board |
| 5 | 05-owner-renewals.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Asha Owner (owner): Coaching renewals tab: its four stages and deals; URL ?board=<id> |
| 6 | 06-owner-renewals-add-card.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Asha Owner (owner): Add card on Coaching renewals: the sheet is titled "Add card" |
| 7 | 07-owner-renewals-reloaded.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Asha Owner (owner): After a reload the same tab is still open |
| 8 | 08-owner-enquiries-redirect.png | /boards | Asha Owner (owner): /enquiries lands on /boards, Opportunity tab |
| 9 | 09-owner-bogus-board.png | /boards | Asha Owner (owner): A link to a board that does not exist goes back to /boards (Opportunity) |
| 10 | 10-owner-add-board-sales.png | /boards | Asha Owner (owner): Add board: Sales template picked, stages New, Contacted, Call booked, Proposal sent, Won, Lost; ₹ note |
| 11 | 11-owner-add-board-renewals.png | /boards | Asha Owner (owner): Renewals template: Due soon, Reminded, Renewed, Not renewing |
| 12 | 12-owner-add-board-blank.png | /boards | Asha Owner (owner): Blank template: "Start with two stages and add your own", stages To do and Done |
| 13 | 13-owner-add-board-empty-stage.png | /boards | Asha Owner (owner): An unnamed stage: "Every stage needs a name." and the box marked |
| 14 | 14-owner-add-board-duplicate.png | /boards | Asha Owner (owner): A second "won": "Two stages can't have the same name." |
| 15 | 15-owner-add-board-edited.png | /boards | Asha Owner (owner): Ready to create "Corporate wellness": New, Call booked, Discovery call, Onboarding, Won, Lost |
| 16 | 16-owner-corporate-created.png | /boards?board=6a639573-9cff-4c76-afe6-00e474dde8b5 | Asha Owner (owner): Corporate wellness created: its tab is open (0 cards) with the stages in the chosen order; all six columns fit, each "Drop a card here" |
| 17 | 17-owner-opportunity-card.png | /boards | Asha Owner (owner): Opportunity card opened: Karan's latest message |
| 18 | 18-owner-opportunity-add-card.png | /boards | Asha Owner (owner): Opportunity board: Add card dialog |
| 19 | 19-owner-opportunity-edit-stages.png | /boards | Asha Owner (owner): Opportunity board: Edit stages sheet opens |
| 20 | 20-old-renamed-opportunity.png | /boards | Omar Oldboard (old): A board that was still called 'Enquiries' now shows as Opportunity (only tab) |
| 21 | 21-renamed-kept-leads.png | /boards | Lata Leads (renamed): A board the coach had renamed 'Leads' keeps its name, still first |
| 22 | 22-owner-edit-board-reordered.png | /boards?board=6a639573-9cff-4c76-afe6-00e474dde8b5 | Asha Owner (owner): Edit board after keyboard reorder and typing: New leads, Call booked, Onboarding, Discovery call, Won, Lost |
| 23 | 23-owner-edit-board-saved.png | /boards?board=6a639573-9cff-4c76-afe6-00e474dde8b5 | Asha Owner (owner): Corporate wellness after Save: New leads, Call booked, Onboarding, Discovery call, Won, Lost |
| 24 | 24-owner-edit-board.png | /boards?board=6a639573-9cff-4c76-afe6-00e474dde8b5 | Asha Owner (owner): Edit board for Corporate wellness |
| 25 | 25-owner-delete-confirm.png | /boards?board=6a639573-9cff-4c76-afe6-00e474dde8b5 | Asha Owner (owner): Delete board asks to confirm |
| 26 | 26-owner-board-deleted.png | /boards | Asha Owner (owner): After deleting Corporate wellness: back on Opportunity, its tab gone |
| 27 | 27-owner-dashboard-board-card.png | /dashboard | Asha Owner (owner): Dashboard: the Board card shows Opportunity in its board picker |
| 28 | 28-old-dashboard-board-card.png | /dashboard | Omar Oldboard (old): Dashboard (one board): the Board card links to /boards?board=93529687-71b1-47fa-82d0-c36714d36adb |
| 29 | 29-admin-renewals.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Priya Admin (admin): Admin: Coaching renewals with Edit board, Add card and Add board |
| 30 | 30-agent-opportunity.png | /boards | Ravi Agent (agent): Agent: only Riya (their chat), count 1; Add card, no Edit stages, no Add board |
| 31 | 31-agent-renewals.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Ravi Agent (agent): Agent: Coaching renewals (tab count 0); Add card, no Edit board |
| 32 | 32-viewer-renewals.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Vik Viewer (viewer): Viewer: Coaching renewals with no Edit board, Add card or Add board |
| 33 | 33-viewer-opportunity.png | /boards | Vik Viewer (viewer): Viewer: Opportunity cards, read-only, no Edit stages / Add card / Add board |
| 34 | 34-viewer-no-board-yet.png | /boards | Vik Viewer (viewer): Viewer, account with no Opportunity board yet: six empty default columns, no error (tabs: Opportunity) |
| 35 | 35-owner-light-opportunity.png | /boards | Asha Owner (owner): Light mode: Opportunity tab |
| 36 | 36-owner-light-renewals.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Asha Owner (owner): Light mode: Coaching renewals tab |
| 37 | 37-owner-light-add-board.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Asha Owner (owner): Light mode: Add board dialog |
| 38 | 38-owner-phone-dark-opportunity.png | /boards | Asha Owner (owner): Phone (dark): Opportunity tab, tabs row with no scroll bar |
| 39 | 39-owner-phone-dark-renewals.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Asha Owner (owner): Phone (dark): Coaching renewals tab |
| 40 | 40-owner-phone-dark-add-board.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Asha Owner (owner): Phone (dark): Add board dialog |
| 41 | 41-owner-phone-dark-add-board-bottom.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Asha Owner (owner): Phone (dark): Add board dialog scrolled to Create board |
| 42 | 42-owner-phone-dark-edit-board.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Asha Owner (owner): Phone (dark): Edit board for Coaching renewals |
| 43 | 43-owner-phone-dark-edit-board-bottom.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Asha Owner (owner): Phone (dark): Edit board scrolled to Save / Delete board |
| 44 | 44-owner-phone-light-opportunity.png | /boards | Asha Owner (owner): Phone (light): Opportunity tab, tabs row with no scroll bar |
| 45 | 45-owner-phone-light-renewals.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Asha Owner (owner): Phone (light): Coaching renewals tab |
| 46 | 46-owner-phone-light-add-board.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Asha Owner (owner): Phone (light): Add board dialog |
| 47 | 47-owner-phone-light-add-board-bottom.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Asha Owner (owner): Phone (light): Add board dialog scrolled to Create board |
| 48 | 48-owner-phone-light-edit-board.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Asha Owner (owner): Phone (light): Edit board for Coaching renewals |
| 49 | 49-owner-phone-light-edit-board-bottom.png | /boards?board=182bb26a-290f-4302-91e9-126136a8160d | Asha Owner (owner): Phone (light): Edit board scrolled to Save / Delete board |

Uncaught page errors: 0
