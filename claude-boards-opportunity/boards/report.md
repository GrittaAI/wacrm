# Boards (part 1): browser test

## Checks
- While a board loads, a column-shaped shimmer (board-skeleton) shows and no loading text, on Opportunity and on another board
- Menu: Sales group shows Boards then Contacts; no Pipelines or Enquiries entries; clicking Boards opens /boards titled Boards
- FAILED: "Payment pending" column title wraps onto two lines at 1440px (35px tall; a one-line title such as New is 18px)
- /boards opens on the Opportunity tab (first, selected, no ?board=), tabs show 3 and 3 open cards; Edit stages, Add card and Add board are shown to the owner; one subtitle; six columns fit at 1440px with the sidebar open (every column header inside the window, no sideways scroll), "Payment pending" on one line; the tab count (3) equals the open cards shown
- Hand cursor on both tabs, Add board and every other control on /boards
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
- Create board: the dialog closes, a third tab "Corporate wellness" (0) opens with URL ?board=<its id>, columns New, Call booked, Discovery call, Onboarding, Won, Lost, all six fitting at 1440px with the sidebar open (every column header inside the window, no sideways scroll)
- Saved in the database: stages New, Call booked, Discovery call, Onboarding, Won, Lost at positions 0-5, on the owner's account, not the Opportunity board
- Opportunity board: a card's detail sheet opens with the chat, and Edit stages opens its sheet
- A fresh account's enquiries board is made as 'Opportunity'; migration 073 renames an old 'Enquiries' board to Opportunity and leaves a renamed one ('Leads') alone; the tab shows that name
- Edit board: keyboard reorder (focus the handle, Space, ArrowUp x1, Space) moves Onboarding above Discovery call; no drag key reached the page; the dialog stays open
- Edit board: Escape during a keyboard drag puts the stage back and leaves the dialog open
- Edit board: typing a space and arrow keys in a stage name box edits the text ("New leads") and moves no stage
- Edit board: Save keeps the new order and name on the board and in the database (New leads, Call booked, Onboarding, Discovery call, Won, Lost)
- Deleting Corporate wellness from Edit board removes it from the database and its tab, and the screen goes to /boards on the Opportunity tab (not stuck loading)
- Admin: Add board, Edit stages, Add card (both boards) and Edit board are all shown
- Agent: Boards in the menu; Opportunity shows only their own enquiry (count 1); Add card shown on both boards; no Add board, Edit stages or Edit board; each tab count equals the open cards they see (Opportunity 1, renewals 0: no cards)
- Viewer: Boards in the menu; both tabs; on Coaching renewals no Add board, Edit board or Add card; tab count 3 equals the open cards shown
- Viewer: Opportunity board loads every card (Riya, Karan, Neha, Meera; tab count 3 = open cards shown), no load error, cards not draggable, no Edit stages, Add card, Edit board or Add board
- Viewer in an account whose Opportunity board doesn't exist yet: six empty columns (New, Replied, Call booked, Payment pending, Won, Lost), no load error, no buttons, nothing created in the database (tabs: Opportunity)
- Light mode: /boards (both tabs) and the Add board dialog
- Phone 390x844 (dark): tab row swipes with no scroll bar, no sideways page scroll, tabs 44px tall, nothing under 44x44 on Opportunity, Coaching renewals or in Add board
- Phone 390x844 (light): tab row swipes with no scroll bar, no sideways page scroll, tabs 44px tall, nothing under 44x44 on Opportunity, Coaching renewals or in Add board
- Spanish Opportunity tab: not checked in a browser (the language is chosen at build time by NEXT_PUBLIC_APP_LOCALE, not per session or profile, so it would need a second build); the Spanish title the tab would show is "Oportunidad" (messages/es.json)
- No uncaught page errors in any of the runs above

## Phone tap targets and cursors
- Opportunity at 1440px, column title heights (one line is about 17px): New: 18px, Replied: 18px, Call booked: 18px, Payment pending: 35px, Won: 18px, Lost: 18px
- Opportunity at 1440px, column headers (left-right px): New 277-433; Replied 471-627; Call booked 665-821; Payment pending 859-1015; Won 1053-1209; Lost 1247-1403
- Add board: name box focused on open: true
- Add board: the new stage's box is focused after Add stage: true
- Add board on a laptop: dialog scrollTop 0, scrollHeight 810, clientHeight 810
- Add board keyboard reorder: after Space the handle's aria-pressed=true, live region ""; ArrowUp pressed 2 times, live region then ""; keys that reached the document: none
- Add board dialog, drag handles' cursor: grab
- Corporate wellness at 1440px, column headers (left-right px): New 277-309; Call booked 471-556; Discovery call 665-766; Onboarding 859-943; Won 1053-1084; Lost 1247-1277
- Edit board keyboard reorder: ArrowUp pressed 1 times; keys that reached the page during the drag: none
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
| 2 | 02-owner-loading-board.png | /boards?board=935491c6-f1b4-486a-8c2e-b2b473a11199 | Asha Owner (owner): Coaching renewals loading: column-shaped shimmer, no text |
| 3 | 03-owner-menu.png | /dashboard | Asha Owner (owner): Menu: Sales group is Boards, Contacts; no Pipelines or Enquiries |
| 4 | 04-owner-opportunity.png | /boards | Asha Owner (owner): Boards opens on Opportunity (3 open), then Coaching renewals (3 open), then + Add board |
| 5 | 05-owner-renewals.png | /boards?board=935491c6-f1b4-486a-8c2e-b2b473a11199 | Asha Owner (owner): Coaching renewals tab: its four stages and deals; URL ?board=<id> |
| 6 | 06-owner-renewals-reloaded.png | /boards?board=935491c6-f1b4-486a-8c2e-b2b473a11199 | Asha Owner (owner): After a reload the same tab is still open |
| 7 | 07-owner-enquiries-redirect.png | /boards | Asha Owner (owner): /enquiries lands on /boards, Opportunity tab |
| 8 | 08-owner-bogus-board.png | /boards | Asha Owner (owner): A link to a board that does not exist goes back to /boards (Opportunity) |
| 9 | 09-owner-add-board-sales.png | /boards | Asha Owner (owner): Add board: Sales template picked, stages New, Contacted, Call booked, Proposal sent, Won, Lost; ₹ note |
| 10 | 10-owner-add-board-renewals.png | /boards | Asha Owner (owner): Renewals template: Due soon, Reminded, Renewed, Not renewing |
| 11 | 11-owner-add-board-blank.png | /boards | Asha Owner (owner): Blank template: "Start with two stages and add your own", stages To do and Done |
| 12 | 12-owner-add-board-empty-stage.png | /boards | Asha Owner (owner): An unnamed stage: "Every stage needs a name." and the box marked |
| 13 | 13-owner-add-board-duplicate.png | /boards | Asha Owner (owner): A second "won": "Two stages can't have the same name." |
| 14 | 14-owner-add-board-edited.png | /boards | Asha Owner (owner): Ready to create "Corporate wellness": New, Call booked, Discovery call, Onboarding, Won, Lost |
| 15 | 15-owner-corporate-created.png | /boards?board=89e772ea-8044-4085-8d9c-28bfc265800b | Asha Owner (owner): Corporate wellness created: its tab is open (0 cards) with the stages in the chosen order; all six columns fit |
| 16 | 16-owner-opportunity-card.png | /boards | Asha Owner (owner): Opportunity card opened: Karan's latest message |
| 17 | 17-owner-opportunity-edit-stages.png | /boards | Asha Owner (owner): Opportunity board: Edit stages sheet opens |
| 18 | 18-old-renamed-opportunity.png | /boards | Omar Oldboard (old): A board that was still called 'Enquiries' now shows as Opportunity (only tab) |
| 19 | 19-renamed-kept-leads.png | /boards | Lata Leads (renamed): A board the coach had renamed 'Leads' keeps its name, still first |
| 20 | 20-owner-edit-board-reordered.png | /boards?board=89e772ea-8044-4085-8d9c-28bfc265800b | Asha Owner (owner): Edit board after keyboard reorder and typing: New leads, Call booked, Onboarding, Discovery call, Won, Lost |
| 21 | 21-owner-edit-board-saved.png | /boards?board=89e772ea-8044-4085-8d9c-28bfc265800b | Asha Owner (owner): Corporate wellness after Save: New leads, Call booked, Onboarding, Discovery call, Won, Lost |
| 22 | 22-owner-edit-board.png | /boards?board=89e772ea-8044-4085-8d9c-28bfc265800b | Asha Owner (owner): Edit board for Corporate wellness |
| 23 | 23-owner-delete-confirm.png | /boards?board=89e772ea-8044-4085-8d9c-28bfc265800b | Asha Owner (owner): Delete board asks to confirm |
| 24 | 24-owner-board-deleted.png | /boards | Asha Owner (owner): After deleting Corporate wellness: back on Opportunity, its tab gone |
| 25 | 25-admin-renewals.png | /boards?board=935491c6-f1b4-486a-8c2e-b2b473a11199 | Priya Admin (admin): Admin: Coaching renewals with Edit board, Add card and Add board |
| 26 | 26-agent-opportunity.png | /boards | Ravi Agent (agent): Agent: only Riya (their chat), count 1; Add card, no Edit stages, no Add board |
| 27 | 27-agent-renewals.png | /boards?board=935491c6-f1b4-486a-8c2e-b2b473a11199 | Ravi Agent (agent): Agent: Coaching renewals (tab count 0); Add card, no Edit board |
| 28 | 28-viewer-renewals.png | /boards?board=935491c6-f1b4-486a-8c2e-b2b473a11199 | Vik Viewer (viewer): Viewer: Coaching renewals with no Edit board, Add card or Add board |
| 29 | 29-viewer-opportunity.png | /boards | Vik Viewer (viewer): Viewer: Opportunity cards, read-only, no Edit stages / Add card / Add board |
| 30 | 30-viewer-no-board-yet.png | /boards | Vik Viewer (viewer): Viewer, account with no Opportunity board yet: six empty default columns, no error (tabs: Opportunity) |
| 31 | 31-owner-light-opportunity.png | /boards | Asha Owner (owner): Light mode: Opportunity tab |
| 32 | 32-owner-light-renewals.png | /boards?board=935491c6-f1b4-486a-8c2e-b2b473a11199 | Asha Owner (owner): Light mode: Coaching renewals tab |
| 33 | 33-owner-light-add-board.png | /boards?board=935491c6-f1b4-486a-8c2e-b2b473a11199 | Asha Owner (owner): Light mode: Add board dialog |
| 34 | 34-owner-phone-dark-opportunity.png | /boards | Asha Owner (owner): Phone (dark): Opportunity tab, tabs row with no scroll bar |
| 35 | 35-owner-phone-dark-renewals.png | /boards?board=935491c6-f1b4-486a-8c2e-b2b473a11199 | Asha Owner (owner): Phone (dark): Coaching renewals tab |
| 36 | 36-owner-phone-dark-add-board.png | /boards?board=935491c6-f1b4-486a-8c2e-b2b473a11199 | Asha Owner (owner): Phone (dark): Add board dialog |
| 37 | 37-owner-phone-dark-add-board-bottom.png | /boards?board=935491c6-f1b4-486a-8c2e-b2b473a11199 | Asha Owner (owner): Phone (dark): Add board dialog scrolled to Create board |
| 38 | 38-owner-phone-light-opportunity.png | /boards | Asha Owner (owner): Phone (light): Opportunity tab, tabs row with no scroll bar |
| 39 | 39-owner-phone-light-renewals.png | /boards?board=935491c6-f1b4-486a-8c2e-b2b473a11199 | Asha Owner (owner): Phone (light): Coaching renewals tab |
| 40 | 40-owner-phone-light-add-board.png | /boards?board=935491c6-f1b4-486a-8c2e-b2b473a11199 | Asha Owner (owner): Phone (light): Add board dialog |
| 41 | 41-owner-phone-light-add-board-bottom.png | /boards?board=935491c6-f1b4-486a-8c2e-b2b473a11199 | Asha Owner (owner): Phone (light): Add board dialog scrolled to Create board |

Uncaught page errors: 0
