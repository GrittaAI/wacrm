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
- Dashboard (English build): the Board card's picker shows "Opportunity" for the owner's enquiries board; for a coach with only that board the card's link is /boards?board=2e8d5874-8ef4-4d23-94c0-2b31e11856f0 and opens /boards on the Opportunity tab; no "Enquiries"/"pipeline" in the card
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
- Owner, Opportunity, mouse: grabbing New in an empty part of its column (its bottom padding, not a card, button or the title) and dropping it on the right half of Replied shows a lifted copy, fades New, draws the drop line on the right of Replied and keeps the hand closed; the board becomes Replied, New, Call booked, Payment pending, Won, Lost, the toast says "New now sits after Replied. Saved for everyone." and the database has the new order
- Undo on the toast puts New back first, on the board and in the database
- After moving New after Replied again and reloading, the board still shows Replied, New, Call booked, Payment pending, Won, Lost
- After the column move, dragging the card Karan Mehta onto Call booked moves the card (database too) and leaves the columns where they are
- Owner, Coaching renewals (not Opportunity), mouse: dragging Not renewing by its empty "Drop a card here" area onto the left half of Due soon makes it first; toast "Not renewing is now first. Saved for everyone."; the database has the new order
- Edit board lists the stages in the order set on the board (Not renewing, Due soon, Reminded, Renewed)
- Coaching renewals: after the column move, dragging the card "Arjun 12-week renewal" onto Reminded moves the card (database too) and no column
- Keyboard: focusing the hidden handle "Move stage New", Space picks it up ("Picked up stage New. It is stage 1 of 6."), the right arrow moves it ("New is now stage 2 of 6.", the handle keeps the focus, nothing saved yet), Space drops it ("Dropped stage New at stage 2 of 6.") and saves it with the toast
- Keyboard: Space, left arrow, Escape puts New back where it was ("Move cancelled. New is back in its place.") and saves nothing
- Agent: no draggable columns, no grip or keyboard handle, column cursor "auto" (not grab); dragging New onto Replied (Opportunity) and Not renewing onto Due soon (Coaching renewals) changes nothing on screen or in the database; their card Riya Sharma still drags to Replied
- Viewer: no draggable columns, no grip or keyboard handle, column cursor "auto" (not grab); dragging New onto Replied (Opportunity) and Not renewing onto Due soon (Coaching renewals) changes nothing on screen or in the database; no card drag (read only)
- Phone: a quick swipe across the board scrolls it sideways (scrollLeft 0 to 312) and moves no column
- Phone 390x844 (touch): pressing and holding Replied, then dragging it to the left edge, scrolls the board back and drops it before New (drop line on the left of New); the board and database become Replied, New, ...; toast "Replied is now first. Saved for everyone."; no move-left/right buttons on the board; nothing to tap under 44x44, the toast's Undo included
- Currency switch: a card added from the deal form while on dollars ($4,500, saved as USD) reads ₹4,500 after the owner switches the account to rupees; Settings warned "Deals in US Dollar will show in Indian Rupee. Amounts aren't converted." before saving; the amount stayed 4500
- Currency INR: Settings lists "₹ Indian Rupee" first (each choice with its symbol, hand cursor) and saves it; on Coaching renewals the ₹1,20,000 card, Due soon total ₹1,41,498 and summary ₹1,78,496 (₹ icon); the deal form shows the ₹ icon and "₹ INR"; the Dashboard's open deal value tile shows the ₹ icon and ₹1,66,497
- Currency EUR: the board summary (€178,496) and column totals switch to €, the summary icon is €, the cards that were in rupees now read €120,000 and €4,500 (no ₹ card counted under €), and a new card's form starts on € EUR
- Currency AED (no drawn icon): Settings lists "د.إ UAE Dirham"; the board summary and the deal form show "د.إ" as text in the icon spot, as tall as the icon, without overlapping the amount
- A card added to a stage (here straight into the database, as every way of adding one does) gets the top place in that stage: "Priya 3-month renewal" tops Due soon, "Rohan 6-month renewal" tops Reminded
- Owner, Coaching renewals, mouse: cards show the open hand (body "grabbing" while dragging); dragging "Arjun 12-week renewal" from the bottom of Due soon onto the top card puts it first (Arjun 12-week renewal, Priya 3-month renewal, Karan monthly renewal) on screen and in the database; only that card was written (the others' places and times unchanged), its "last updated" time stayed, the activity log has one "reorder" entry with the stage it stayed in and no "update" entry; a reload shows the same order
- Owner, Coaching renewals, mouse: dragging "Karan monthly renewal" from Due soon onto the top part of Meera in Reminded lands it between Rohan and Meera (Rohan 6-month renewal, Karan monthly renewal, Meera 6-month renewal), on screen and in the database, not at the top; the activity log has one "update" entry with the stage from Due soon to Reminded and nothing about the place; no column was lifted or moved (columns still Due soon, Reminded, Renewed, Not renewing)
- Owner, Opportunity, mouse: dragging "Karan Mehta" onto the top part of "Isha Menon" in Lost asks "Why didn't Karan Mehta sign up?" (nothing saved yet); picking "Stopped replying" and "Mark as lost" saves it lost (reason no_reply) between Tara Joshi and Isha Menon (Tara Joshi, Karan Mehta, Isha Menon), on screen and in the database, not at the top
- Keyboard, Coaching renewals: each card is one tab stop (its own button, with the drag hint; no focusable wrapper); Space picks it up ("Picked up card Karan monthly renewal.", nothing opens), the up arrow moves it ("... is now in Due soon, place 2 of 3.", nothing saved yet), Space drops it ("Dropped ... place 2 of 3.") and saves it without opening it; Space, up arrow, Escape says "Move cancelled. Karan monthly renewal is back in its place." and changes nothing; Space, down arrow, Tab cancels the same way (no card left held, nothing saved); Enter opens the card and picks nothing up
- Keyboard, Coaching renewals: "Priya 3-month renewal" (second in Due soon) with the right arrow goes into Reminded at the same height ("... is now in Reminded, place 2 of 3."), Space drops it there (Rohan 6-month renewal, Priya 3-month renewal, Meera 6-month renewal), saved, logged as one stage move; the top card "Arjun 12-week renewal" with up, up, left stays put (no "is now in" line), Space drops it back in place 1 of 2, nothing saved or logged, no column moved
- Phone 390x844 (touch), Opportunity: pressing and holding "Karan Mehta" for a quarter of a second, then dragging it up over "Riya Sharma", puts it first in New on screen and in the database, with no toast and nothing opened; a short tap on "Riya Sharma" opens the card and moves nothing
- Phone 390x844 (touch), Coaching renewals: press and hold "Priya 3-month renewal", drag it over "Arjun 12-week renewal" puts it first in Due soon (screen and database), with no column lifted or moved; a short tap on "Arjun 12-week renewal" opens the card and moves nothing; holding "Karan monthly renewal" near the right edge scrolls the board sideways (scrollLeft 0 to 878) and the drop lands it in the stage on screen where it was let go (Not renewing, place 1, the same on screen and in the database); nothing to tap under 44x44
- Viewer: no draggable cards on either board, card cursor "default" (Coaching renewals) and "default" (Opportunity), the plain arrow; dragging a card onto another changes nothing on screen or in the database
- Light mode, mouse: dragging a card up inside its stage works on Coaching renewals and on Opportunity (screen and database)
- Agent (Opportunity, mouse): sees only their own enquiry "Riya Sharma" with the grab hand; dragging it from New into Replied (which held 0 card(s)) saves it in Replied (database, activity log "update") and shows it there
- Owner, Coaching renewals: the "Add card" button under Reminded opens the sheet on Reminded; adding "Isha 4-week renewal" puts it at the top of Reminded, on screen and in the database (Isha 4-week renewal, Rohan 6-month renewal, Meera 6-month renewal)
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
- Dashboard board card link for a coach with only Opportunity: /boards?board=2e8d5874-8ef4-4d23-94c0-2b31e11856f0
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
- Column drag mid-way: ghost true, indicator side after, original opacity 0.35, body cursor grabbing
- Column drag mid-way, lifted copy: {"under":true,"box":"503,173 182x320","opacity":1,"solid":true}
- Coaching renewals drag mid-way, lifted copy: {"under":true,"box":"180,436 279x320","opacity":1,"solid":true}
- agent: text selected by the column drag: ""
- viewer: text selected by the column drag: ""
- Phone quick swipe on the Opportunity board: scrollLeft 0 -> 312
- Phone press-and-hold drag: Replied column started at x=16, drop line on New: before
- Phone drag, lifted copy half-way, after the board scrolled back, at the end: [{"under":true,"box":"-63,604 300x259","opacity":1,"solid":true},{"under":true,"box":"-142,604 300x259","opacity":1,"solid":true},{"under":true,"box":"-143,604 300x259","opacity":1,"solid":true}]
- Phone after a stage move (toast with Undo on screen): nothing under 44x44
- Phone toast Undo button: 63x44
- Dashboard open deal value in rupees: ₹1,66,497
- AED text symbol in the board summary: 16x16px (the icon it replaces is 16x16)
- Deal form AED symbol ends at 23px into the box; text starts at 40px
- Phone, Coaching renewals after scrolling cards into view: top bar at 0px, page scrolled 0px (page 844px tall, screen 844px), shell scrolled 0/0px
- Phone card drag to the right edge: scrollLeft 0 -> 878
- Phone card drag to the right edge: dropped in Not renewing, place 1 of 1
- Phone, Coaching renewals after card drags: nothing under 44x44

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-loading-opportunity.png | /boards | Asha Owner (owner): Opportunity board loading: column-shaped shimmer, no text |
| 2 | 02-owner-loading-board.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Coaching renewals loading: column-shaped shimmer, no text |
| 3 | 03-owner-menu.png | /dashboard | Asha Owner (owner): Menu: Sales group is Boards, Contacts; no Pipelines or Enquiries |
| 4 | 04-owner-opportunity.png | /boards | Asha Owner (owner): Boards opens on Opportunity (3 open), then Coaching renewals (3 open), then + Add board |
| 5 | 05-owner-renewals.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Coaching renewals tab: its four stages and deals; URL ?board=<id> |
| 6 | 06-owner-renewals-add-card.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Add card on Coaching renewals: the sheet is titled "Add card" |
| 7 | 07-owner-renewals-reloaded.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): After a reload the same tab is still open |
| 8 | 08-owner-enquiries-redirect.png | /boards | Asha Owner (owner): /enquiries lands on /boards, Opportunity tab |
| 9 | 09-owner-bogus-board.png | /boards | Asha Owner (owner): A link to a board that does not exist goes back to /boards (Opportunity) |
| 10 | 10-owner-add-board-sales.png | /boards | Asha Owner (owner): Add board: Sales template picked, stages New, Contacted, Call booked, Proposal sent, Won, Lost; ₹ note |
| 11 | 11-owner-add-board-renewals.png | /boards | Asha Owner (owner): Renewals template: Due soon, Reminded, Renewed, Not renewing |
| 12 | 12-owner-add-board-blank.png | /boards | Asha Owner (owner): Blank template: "Start with two stages and add your own", stages To do and Done |
| 13 | 13-owner-add-board-empty-stage.png | /boards | Asha Owner (owner): An unnamed stage: "Every stage needs a name." and the box marked |
| 14 | 14-owner-add-board-duplicate.png | /boards | Asha Owner (owner): A second "won": "Two stages can't have the same name." |
| 15 | 15-owner-add-board-edited.png | /boards | Asha Owner (owner): Ready to create "Corporate wellness": New, Call booked, Discovery call, Onboarding, Won, Lost |
| 16 | 16-owner-corporate-created.png | /boards?board=ad7fac2f-87b1-4ee2-a4b7-26f096ae97c5 | Asha Owner (owner): Corporate wellness created: its tab is open (0 cards) with the stages in the chosen order; all six columns fit, each "Drop a card here" |
| 17 | 17-owner-opportunity-card.png | /boards | Asha Owner (owner): Opportunity card opened: Karan's latest message |
| 18 | 18-owner-opportunity-add-card.png | /boards | Asha Owner (owner): Opportunity board: Add card dialog |
| 19 | 19-owner-opportunity-edit-stages.png | /boards | Asha Owner (owner): Opportunity board: Edit stages sheet opens |
| 20 | 20-old-renamed-opportunity.png | /boards | Omar Oldboard (old): A board that was still called 'Enquiries' now shows as Opportunity (only tab) |
| 21 | 21-renamed-kept-leads.png | /boards | Lata Leads (renamed): A board the coach had renamed 'Leads' keeps its name, still first |
| 22 | 22-owner-edit-board-reordered.png | /boards?board=ad7fac2f-87b1-4ee2-a4b7-26f096ae97c5 | Asha Owner (owner): Edit board after keyboard reorder and typing: New leads, Call booked, Onboarding, Discovery call, Won, Lost |
| 23 | 23-owner-edit-board-saved.png | /boards?board=ad7fac2f-87b1-4ee2-a4b7-26f096ae97c5 | Asha Owner (owner): Corporate wellness after Save: New leads, Call booked, Onboarding, Discovery call, Won, Lost |
| 24 | 24-owner-edit-board.png | /boards?board=ad7fac2f-87b1-4ee2-a4b7-26f096ae97c5 | Asha Owner (owner): Edit board for Corporate wellness |
| 25 | 25-owner-delete-confirm.png | /boards?board=ad7fac2f-87b1-4ee2-a4b7-26f096ae97c5 | Asha Owner (owner): Delete board asks to confirm |
| 26 | 26-owner-board-deleted.png | /boards | Asha Owner (owner): After deleting Corporate wellness: back on Opportunity, its tab gone |
| 27 | 27-owner-dashboard-board-card.png | /dashboard | Asha Owner (owner): Dashboard: the Board card shows Opportunity in its board picker |
| 28 | 28-old-dashboard-board-card.png | /dashboard | Omar Oldboard (old): Dashboard (one board): the Board card links to /boards?board=2e8d5874-8ef4-4d23-94c0-2b31e11856f0 |
| 29 | 29-admin-renewals.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Priya Admin (admin): Admin: Coaching renewals with Edit board, Add card and Add board |
| 30 | 30-agent-opportunity.png | /boards | Ravi Agent (agent): Agent: only Riya (their chat), count 1; Add card, no Edit stages, no Add board |
| 31 | 31-agent-renewals.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Ravi Agent (agent): Agent: Coaching renewals (tab count 0); Add card, no Edit board |
| 32 | 32-viewer-renewals.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Vik Viewer (viewer): Viewer: Coaching renewals with no Edit board, Add card or Add board |
| 33 | 33-viewer-opportunity.png | /boards | Vik Viewer (viewer): Viewer: Opportunity cards, read-only, no Edit stages / Add card / Add board |
| 34 | 34-viewer-no-board-yet.png | /boards | Vik Viewer (viewer): Viewer, account with no Opportunity board yet: six empty default columns, no error (tabs: Opportunity) |
| 35 | 35-owner-light-opportunity.png | /boards | Asha Owner (owner): Light mode: Opportunity tab |
| 36 | 36-owner-light-renewals.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Light mode: Coaching renewals tab |
| 37 | 37-owner-light-add-board.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Light mode: Add board dialog |
| 38 | 38-owner-phone-dark-opportunity.png | /boards | Asha Owner (owner): Phone (dark): Opportunity tab, tabs row with no scroll bar |
| 39 | 39-owner-phone-dark-renewals.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Phone (dark): Coaching renewals tab |
| 40 | 40-owner-phone-dark-add-board.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Phone (dark): Add board dialog |
| 41 | 41-owner-phone-dark-add-board-bottom.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Phone (dark): Add board dialog scrolled to Create board |
| 42 | 42-owner-phone-dark-edit-board.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Phone (dark): Edit board for Coaching renewals |
| 43 | 43-owner-phone-dark-edit-board-bottom.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Phone (dark): Edit board scrolled to Save / Delete board |
| 44 | 44-owner-phone-light-opportunity.png | /boards | Asha Owner (owner): Phone (light): Opportunity tab, tabs row with no scroll bar |
| 45 | 45-owner-phone-light-renewals.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Phone (light): Coaching renewals tab |
| 46 | 46-owner-phone-light-add-board.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Phone (light): Add board dialog |
| 47 | 47-owner-phone-light-add-board-bottom.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Phone (light): Add board dialog scrolled to Create board |
| 48 | 48-owner-phone-light-edit-board.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Phone (light): Edit board for Coaching renewals |
| 49 | 49-owner-phone-light-edit-board-bottom.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Phone (light): Edit board scrolled to Save / Delete board |
| 50 | 50-owner-stage-drag-mid.png | /boards | Asha Owner (owner): Dragging New (grabbed in an empty part of the column): lifted copy follows the mouse, New fades, accent line on the right of Replied |
| 51 | 51-owner-stage-drag-saved.png | /boards | Asha Owner (owner): Dropped: Replied, New, ...; toast "New now sits after Replied. Saved for everyone." with Undo |
| 52 | 52-owner-stage-drag-undone.png | /boards | Asha Owner (owner): Undo: New is first again, saved for everyone |
| 53 | 53-owner-stage-drag-reloaded.png | /boards | Asha Owner (owner): After a reload: Replied, New, ... (the order is saved) |
| 54 | 54-owner-stage-drag-card-still-moves.png | /boards | Asha Owner (owner): After the column move a card still drags between stages: Karan Mehta into Call booked |
| 55 | 55-owner-stage-drag-board-mid.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Coaching renewals: dragging Not renewing by its empty area, drop line on the left of Due soon |
| 56 | 56-owner-stage-drag-board-saved.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Coaching renewals: Not renewing is now first; toast with Undo |
| 57 | 57-owner-stage-drag-edit-board.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Edit board lists the stages in the order set by dragging on the board |
| 58 | 58-owner-stage-drag-board-card.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Coaching renewals: after the column move, Arjun 12-week renewal drags into Reminded |
| 59 | 59-owner-stage-keyboard-moving.png | /boards | Asha Owner (owner): Keyboard: New picked up with Space and moved right with an arrow key (handle shown, column outlined) |
| 60 | 60-owner-stage-keyboard-saved.png | /boards | Asha Owner (owner): Keyboard: Space dropped New after Replied; saved with a toast |
| 61 | 61-agent-stage-drag-agent-nothing.png | /boards | Ravi Agent (agent): agent: dragging a column does nothing, no grab hand |
| 62 | 62-viewer-stage-drag-viewer-nothing.png | /boards | Vik Viewer (viewer): viewer: dragging a column does nothing, no grab hand |
| 63 | 63-owner-phone-stage-drag-mid.png | /boards | Asha Owner (owner): Phone: Replied held, then dragged to the left edge; the board scrolled back and the drop line is on the left of New |
| 64 | 64-owner-phone-stage-drag-saved.png | /boards | Asha Owner (owner): Phone: Replied is now first; toast "Replied is now first. Saved for everyone." with a fingertip-sized Undo |
| 70 | 70-owner-currency-follow-before.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Coaching renewals in a dollar account: "Nutrition add-on, saved in dollars" added from the deal form reads $4,500 |
| 71 | 71-owner-currency-follow-settings.png | /settings?tab=deals | Asha Owner (owner): Settings after saving rupees; before saving, the line under the picker said "Deals in US Dollar will show in Indian Rupee. Amounts aren't converted." |
| 72 | 72-owner-currency-follow-after.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): After switching the account to rupees: "Nutrition add-on, saved in dollars" now reads ₹4,500 (relabelled, not converted) |
| 73 | 73-owner-currency-settings-inr.png | /settings?tab=deals | Asha Owner (owner): Settings, Deals & currency: "₹ Indian Rupee" picked and saved (was US Dollar); each choice shows its symbol |
| 74 | 74-owner-currency-board-inr.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Coaching renewals in rupees: the card shows ₹1,20,000, Due soon totals ₹1,41,498, the summary's value tile has the ₹ icon and ₹1,78,496 |
| 75 | 75-owner-currency-deal-form-inr.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Deal form for the ₹1,20,000 card: the value box shows the ₹ icon; currency "₹ INR" |
| 76 | 76-owner-currency-dashboard-inr.png | /dashboard | Asha Owner (owner): Dashboard Sales row: the open deal value tile has the ₹ icon and ₹1,66,497 (Indian grouping) |
| 77 | 77-owner-currency-board-eur.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Coaching renewals after switching to euros: summary €178,496 with the € icon, Due soon €141,498; the cards that were in rupees now read €120,000 and €4,500 (no ₹ left) |
| 78 | 78-owner-currency-deal-form-eur.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Add card in a euro account: the value box shows the € icon; currency "€ EUR" |
| 79 | 79-owner-currency-board-aed.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Coaching renewals in dirhams: the summary's value tile shows "د.إ" as text where the icon goes |
| 80 | 80-owner-currency-deal-form-aed.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Add card in a dirham account: "د.إ" as text in the value box, with room before the amount |
| 90 | 90-owner-card-drag-mid.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Coaching renewals (dark): Arjun 12-week renewal dragged up over Priya; the others slide down to make room, the hand is closed |
| 91 | 91-owner-card-drag-saved.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Dropped: Arjun 12-week renewal is now first in Due soon |
| 92 | 92-owner-card-drag-reloaded.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): After a reload: Arjun 12-week renewal is still first (saved for the team) |
| 93 | 93-owner-card-drag-cross-mid.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Dragging Karan monthly renewal into Reminded, between Rohan and Meera |
| 94 | 94-owner-card-drag-cross-saved.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Karan monthly renewal is in Reminded between Rohan and Meera, where it was dropped |
| 95 | 95-owner-card-drag-lost-mid.png | /boards | Asha Owner (owner): Opportunity: dragging Karan Mehta into Lost, between Tara Joshi and Isha Menon |
| 96 | 96-owner-card-drag-lost-reason.png | /boards | Asha Owner (owner): Dropped on Lost: "Why didn't Karan Mehta sign up?" with "Stopped replying" picked |
| 97 | 97-owner-card-drag-lost-saved.png | /boards | Asha Owner (owner): Karan Mehta is in Lost between Tara Joshi and Isha Menon, where it was dropped |
| 98 | 98-owner-card-keyboard-moving.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Keyboard: Karan monthly renewal picked up with Space and moved up one place with the arrow key |
| 99 | 99-owner-card-keyboard-saved.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Keyboard: Space dropped Karan monthly renewal in second place, saved |
| 100 | 100-owner-card-keyboard-enter-opens.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Keyboard: Enter on Karan monthly renewal opens the card |
| 101 | 101-owner-card-keyboard-right-moving.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Keyboard: Priya 3-month renewal moved right into Reminded, between Rohan and Meera |
| 102 | 102-owner-card-keyboard-right-saved.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Keyboard: Priya 3-month renewal dropped in Reminded between Rohan and Meera, saved |
| 103 | 103-owner-phone-card-drag-opportunity-mid.png | /boards | Asha Owner (owner): Phone, Opportunity: Karan Mehta held a quarter of a second, then dragged up over Riya Sharma |
| 104 | 104-owner-phone-card-drag-opportunity-saved.png | /boards | Asha Owner (owner): Phone, Opportunity: Karan Mehta is now first in New, saved |
| 105 | 105-owner-phone-card-tap-opens.png | /boards | Asha Owner (owner): Phone, Opportunity: a short tap on Riya Sharma opens the card |
| 106 | 106-owner-phone-card-drag-board-mid.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Phone, Coaching renewals: Priya 3-month renewal held, then dragged up over Arjun 12-week renewal |
| 107 | 107-owner-phone-card-drag-board-saved.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Phone, Coaching renewals: Priya 3-month renewal is now first in Due soon |
| 108 | 108-owner-phone-card-tap-opens-board.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Phone, Coaching renewals: a short tap on Arjun 12-week renewal opens the card |
| 109 | 109-owner-phone-card-drag-edge.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Phone, Coaching renewals: a held card near the right edge scrolls the board to the next stage |
| 116 | 116-owner-phone-card-drag-edge-saved.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Phone, Coaching renewals: after the edge scroll, Karan monthly renewal is in Not renewing, place 1 of 1 |
| 110 | 110-viewer-card-drag-viewer-board.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Vik Viewer (viewer): Viewer, Coaching renewals: plain arrow on cards; dragging one does nothing |
| 111 | 111-viewer-card-drag-viewer-opportunity.png | /boards | Vik Viewer (viewer): Viewer, Opportunity: plain arrow on cards; dragging one does nothing |
| 112 | 112-owner-light-card-drag-board-mid.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Light mode, Coaching renewals: dragging Priya 3-month renewal up over Arjun 12-week renewal |
| 113 | 113-owner-light-card-drag-board-saved.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Light mode, Coaching renewals: Priya 3-month renewal is now first |
| 114 | 114-owner-light-card-drag-opportunity-mid.png | /boards | Asha Owner (owner): Light mode, Opportunity: dragging Karan Mehta up over Riya Sharma |
| 115 | 115-owner-light-card-drag-opportunity-saved.png | /boards | Asha Owner (owner): Light mode, Opportunity: Karan Mehta is now first in New |
| 117 | 117-agent-card-drag-agent-mid.png | /boards | Ravi Agent (agent): Agent, Opportunity: dragging their enquiry Riya Sharma into Replied; a dashed outline marks where it lands |
| 118 | 118-agent-card-drag-agent-saved.png | /boards | Ravi Agent (agent): Agent, Opportunity: Riya Sharma is in Replied, saved |
| 119 | 119-owner-card-add-lands-top.png | /boards?board=d15d05dd-a225-4182-8b42-61d9a05164f2 | Asha Owner (owner): Add card under Reminded: "Isha 4-week renewal" is first in Reminded |

Uncaught page errors: 0
