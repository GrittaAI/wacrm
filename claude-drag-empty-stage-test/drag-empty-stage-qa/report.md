# QA: dragging a card into an empty stage (tester run)

PASS 184 · FAIL 0

## Checks
- PASS Opportunity: empty Replied list stretches to the long column (the layout the bug needs) (2035px vs 2019px) [01-owner-opportunity-board-before.png]
- PASS Opportunity, owner: draggable cards show a hand cursor (grab or pointer) (card grab, button pointer) [01-owner-opportunity-board-before.png]
- PASS Opportunity, mouse, top of the empty list: drop point on screen (y=480) [02-owner-opportunity-board-top-held.png]
- PASS Opportunity, mouse, top of the empty list: while held the dashed placeholder is in Replied, none left in New (in Replied: 1, in New: 0) [02-owner-opportunity-board-top-held.png]
- PASS Opportunity, mouse, top of the empty list: "Chetan Verma" saved in Replied [03-owner-opportunity-board-top-dropped.png]
- PASS Opportunity, mouse, top of the empty list: Replied shows only "Chetan Verma" (shows ["Chetan Verma"]) [03-owner-opportunity-board-top-dropped.png]
- PASS Opportunity, mouse, top of the empty list: "Chetan Verma" left New on screen [03-owner-opportunity-board-top-dropped.png]
- PASS Opportunity, mouse, top of the empty list: toast "Moved Chetan Verma to Replied" [03-owner-opportunity-board-top-dropped.png]
- PASS Opportunity, mouse, top of the empty list: audit log has one stage move New → Replied (1 move(s)) [03-owner-opportunity-board-top-dropped.png]
- PASS Opportunity, mouse, top of the empty list: after a reload "Chetan Verma" is still in Replied (["Chetan Verma"]) [03-owner-opportunity-board-top-dropped.png]
- PASS Opportunity, mouse, middle of the empty list: drop point on screen (y=470) [05-owner-opportunity-board-middle-held.png]
- PASS Opportunity, mouse, middle of the empty list: while held the dashed placeholder is in Replied, none left in New (in Replied: 1, in New: 0) [05-owner-opportunity-board-middle-held.png]
- PASS Opportunity, mouse, middle of the empty list: "Kavya Verma" saved in Replied [06-owner-opportunity-board-middle-dropped.png]
- PASS Opportunity, mouse, middle of the empty list: Replied shows only "Kavya Verma" (shows ["Kavya Verma"]) [06-owner-opportunity-board-middle-dropped.png]
- PASS Opportunity, mouse, middle of the empty list: "Kavya Verma" left New on screen [06-owner-opportunity-board-middle-dropped.png]
- PASS Opportunity, mouse, middle of the empty list: toast "Moved Kavya Verma to Replied" [06-owner-opportunity-board-middle-dropped.png]
- PASS Opportunity, mouse, middle of the empty list: audit log has one stage move New → Replied (1 move(s)) [06-owner-opportunity-board-middle-dropped.png]
- PASS Opportunity, mouse, middle of the empty list: after a reload "Kavya Verma" is still in Replied (["Kavya Verma"]) [06-owner-opportunity-board-middle-dropped.png]
- PASS Opportunity, mouse, bottom of the empty list: drop point on screen (y=780) [08-owner-opportunity-board-bottom-held.png]
- PASS Opportunity, mouse, bottom of the empty list: while held the dashed placeholder is in Replied, none left in New (in Replied: 1, in New: 0) [08-owner-opportunity-board-bottom-held.png]
- PASS Opportunity, mouse, bottom of the empty list: "Uday Verma" saved in Replied [09-owner-opportunity-board-bottom-dropped.png]
- PASS Opportunity, mouse, bottom of the empty list: Replied shows only "Uday Verma" (shows ["Uday Verma"]) [09-owner-opportunity-board-bottom-dropped.png]
- PASS Opportunity, mouse, bottom of the empty list: "Uday Verma" left New on screen [09-owner-opportunity-board-bottom-dropped.png]
- PASS Opportunity, mouse, bottom of the empty list: toast "Moved Uday Verma to Replied" [09-owner-opportunity-board-bottom-dropped.png]
- PASS Opportunity, mouse, bottom of the empty list: audit log has one stage move New → Replied (1 move(s)) [09-owner-opportunity-board-bottom-dropped.png]
- PASS Opportunity, mouse, bottom of the empty list: after a reload "Uday Verma" is still in Replied (["Uday Verma"]) [09-owner-opportunity-board-bottom-dropped.png]
- PASS Opportunity, mouse, on the empty stage's header: drop point on screen (y=402) [11-owner-opportunity-board-header-held.png]
- PASS Opportunity, mouse, on the empty stage's header: while held the dashed placeholder is in Replied, none left in New (in Replied: 1, in New: 0) [11-owner-opportunity-board-header-held.png]
- PASS Opportunity, mouse, on the empty stage's header: "Bhavna Verma" saved in Replied [12-owner-opportunity-board-header-dropped.png]
- PASS Opportunity, mouse, on the empty stage's header: Replied shows only "Bhavna Verma" (shows ["Bhavna Verma"]) [12-owner-opportunity-board-header-dropped.png]
- PASS Opportunity, mouse, on the empty stage's header: "Bhavna Verma" left New on screen [12-owner-opportunity-board-header-dropped.png]
- PASS Opportunity, mouse, on the empty stage's header: toast "Moved Bhavna Verma to Replied" [12-owner-opportunity-board-header-dropped.png]
- PASS Opportunity, mouse, on the empty stage's header: audit log has one stage move New → Replied (1 move(s)) [12-owner-opportunity-board-header-dropped.png]
- PASS Opportunity, keyboard: Space picks up "Gauri Verma"
- PASS Opportunity, keyboard: right arrow announces "Gauri Verma is now in Replied, place 1 of 1."
- PASS Opportunity, keyboard: placeholder in Replied
- PASS Opportunity, keyboard: Space drops it ("Dropped Gauri Verma in Replied, place 1 of 1.") [13-owner-opportunity-board-keyboard-held.png]
- PASS Opportunity, keyboard: "Gauri Verma" saved in Replied [13-owner-opportunity-board-keyboard-held.png]
- PASS Opportunity, keyboard: Replied shows only "Gauri Verma" (shows ["Gauri Verma"]) [13-owner-opportunity-board-keyboard-held.png]
- PASS Opportunity, keyboard: "Gauri Verma" left New on screen [13-owner-opportunity-board-keyboard-held.png]
- PASS Opportunity, keyboard: toast "Moved Gauri Verma to Replied" [13-owner-opportunity-board-keyboard-held.png]
- PASS Opportunity, keyboard: audit log has one stage move New → Replied (1 move(s)) [13-owner-opportunity-board-keyboard-held.png]
- PASS Opportunity, keyboard: after a reload "Gauri Verma" is still in Replied (["Gauri Verma"]) [13-owner-opportunity-board-keyboard-held.png]
- PASS Opportunity: card history shows "Asha Owner … moved the card from New to Replied" (Asha Owner Owner moved the card from New to Replied 5:54 AM | System created the card 5:54 AM | WhatsApp 1 message, no reply yet 5:54 AM Open chat) [15-owner-opportunity-board-history.png]
- PASS Opportunity: test setup, "Yash Gupta" mid-screen before the drag (y 418)
- PASS Opportunity: "Bhavna Verma" dropped on Call booked's 2nd card is saved in Call booked (["Zoya Khan","Bhavna Verma","Yash Gupta"]) [16-owner-opportunity-board-to-full2-held.png]
- PASS Opportunity: Call booked shows the same order as saved (["Zoya Khan","Bhavna Verma","Yash Gupta"]) [16-owner-opportunity-board-to-full2-held.png]
- PASS Opportunity: it takes the 2nd card's place (where it was dropped, not the top) (place 2) [16-owner-opportunity-board-to-full2-held.png]
- PASS Opportunity: audit log has the move New → Call booked [16-owner-opportunity-board-to-full2-held.png]
- PASS Opportunity: Replied still empty [16-owner-opportunity-board-to-full2-held.png]
- PASS Opportunity: test setup, the 6th card's press point mid-screen (y 592)
- PASS Opportunity: reorder inside New: "Farhan Verma" (6th) dropped on the 4th card is saved in 4th place (saved place 4) [18-owner-opportunity-board-reorder-held.png]
- PASS Opportunity: reorder: screen order equals saved order [18-owner-opportunity-board-reorder-held.png]
- PASS Opportunity: reorder: Replied still empty [18-owner-opportunity-board-reorder-held.png]
- PASS Opportunity: dropped in the column gap nearer Replied: lands in Replied (landed in Replied) [20-owner-opportunity-board-gap-left-held.png]
- PASS Opportunity: dropped in the column gap nearer Call booked: lands in Call booked (landed in Call booked) [22-owner-opportunity-board-gap-right-held.png]
- PASS Opportunity, Escape: before Escape the placeholder was in Replied (placeholders there: 1)
- PASS Opportunity, Escape: the card stays in New at its place, nothing saved
- PASS Opportunity, Escape: the screen shows it back in its place
- PASS Opportunity, Escape: nothing in the card history
- PASS Opportunity: released over the menu, outside the board, the card stays in New at its place (stage New, place 10 of 21) [25-owner-opportunity-board-outside-held.png]
- PASS Sales deals: empty Qualified list stretches to the long column (the layout the bug needs) (3111px vs 3111px) [27-owner-pipeline-board-before.png]
- PASS Sales deals, owner: draggable cards show a hand cursor (grab or pointer) (card grab, button grab) [27-owner-pipeline-board-before.png]
- PASS Sales deals, mouse, top of the empty list: drop point on screen (y=478) [28-owner-pipeline-board-top-held.png]
- PASS Sales deals, mouse, top of the empty list: while held the dashed placeholder is in Qualified, none left in Lead (in Qualified: 1, in Lead: 0) [28-owner-pipeline-board-top-held.png]
- PASS Sales deals, mouse, top of the empty list: "Chetan 3-month plan" saved in Qualified [29-owner-pipeline-board-top-dropped.png]
- PASS Sales deals, mouse, top of the empty list: Qualified shows only "Chetan 3-month plan" (shows ["Chetan 3-month plan"]) [29-owner-pipeline-board-top-dropped.png]
- PASS Sales deals, mouse, top of the empty list: "Chetan 3-month plan" left Lead on screen [29-owner-pipeline-board-top-dropped.png]
- PASS Sales deals, mouse, top of the empty list: audit log has one stage move Lead → Qualified (1 move(s)) [29-owner-pipeline-board-top-dropped.png]
- PASS Sales deals, mouse, top of the empty list: after a reload "Chetan 3-month plan" is still in Qualified (["Chetan 3-month plan"]) [29-owner-pipeline-board-top-dropped.png]
- PASS Sales deals, mouse, middle of the empty list: drop point on screen (y=394) [31-owner-pipeline-board-middle-held.png]
- PASS Sales deals, mouse, middle of the empty list: while held the dashed placeholder is in Qualified, none left in Lead (in Qualified: 1, in Lead: 0) [31-owner-pipeline-board-middle-held.png]
- PASS Sales deals, mouse, middle of the empty list: "Kavya 3-month plan" saved in Qualified [32-owner-pipeline-board-middle-dropped.png]
- PASS Sales deals, mouse, middle of the empty list: Qualified shows only "Kavya 3-month plan" (shows ["Kavya 3-month plan"]) [32-owner-pipeline-board-middle-dropped.png]
- PASS Sales deals, mouse, middle of the empty list: "Kavya 3-month plan" left Lead on screen [32-owner-pipeline-board-middle-dropped.png]
- PASS Sales deals, mouse, middle of the empty list: audit log has one stage move Lead → Qualified (1 move(s)) [32-owner-pipeline-board-middle-dropped.png]
- PASS Sales deals, mouse, middle of the empty list: after a reload "Kavya 3-month plan" is still in Qualified (["Kavya 3-month plan"]) [32-owner-pipeline-board-middle-dropped.png]
- PASS Sales deals, mouse, bottom of the empty list: drop point on screen (y=757) [34-owner-pipeline-board-bottom-held.png]
- PASS Sales deals, mouse, bottom of the empty list: while held the dashed placeholder is in Qualified, none left in Lead (in Qualified: 1, in Lead: 0) [34-owner-pipeline-board-bottom-held.png]
- PASS Sales deals, mouse, bottom of the empty list: "Uday 3-month plan" saved in Qualified [35-owner-pipeline-board-bottom-dropped.png]
- PASS Sales deals, mouse, bottom of the empty list: Qualified shows only "Uday 3-month plan" (shows ["Uday 3-month plan"]) [35-owner-pipeline-board-bottom-dropped.png]
- PASS Sales deals, mouse, bottom of the empty list: "Uday 3-month plan" left Lead on screen [35-owner-pipeline-board-bottom-dropped.png]
- PASS Sales deals, mouse, bottom of the empty list: audit log has one stage move Lead → Qualified (1 move(s)) [35-owner-pipeline-board-bottom-dropped.png]
- PASS Sales deals, mouse, bottom of the empty list: after a reload "Uday 3-month plan" is still in Qualified (["Uday 3-month plan"]) [35-owner-pipeline-board-bottom-dropped.png]
- PASS Sales deals, mouse, on the empty stage's header: drop point on screen (y=483) [37-owner-pipeline-board-header-held.png]
- PASS Sales deals, mouse, on the empty stage's header: while held the dashed placeholder is in Qualified, none left in Lead (in Qualified: 1, in Lead: 0) [37-owner-pipeline-board-header-held.png]
- PASS Sales deals, mouse, on the empty stage's header: "Bhavna 3-month plan" saved in Qualified [38-owner-pipeline-board-header-dropped.png]
- PASS Sales deals, mouse, on the empty stage's header: Qualified shows only "Bhavna 3-month plan" (shows ["Bhavna 3-month plan"]) [38-owner-pipeline-board-header-dropped.png]
- PASS Sales deals, mouse, on the empty stage's header: "Bhavna 3-month plan" left Lead on screen [38-owner-pipeline-board-header-dropped.png]
- PASS Sales deals, mouse, on the empty stage's header: audit log has one stage move Lead → Qualified (1 move(s)) [38-owner-pipeline-board-header-dropped.png]
- PASS Sales deals, keyboard: Space picks up "Gauri 3-month plan"
- PASS Sales deals, keyboard: right arrow announces "Gauri 3-month plan is now in Qualified, place 1 of 1."
- PASS Sales deals, keyboard: placeholder in Qualified
- PASS Sales deals, keyboard: Space drops it ("Dropped Gauri 3-month plan in Qualified, place 1 of 1.") [39-owner-pipeline-board-keyboard-held.png]
- PASS Sales deals, keyboard: "Gauri 3-month plan" saved in Qualified [39-owner-pipeline-board-keyboard-held.png]
- PASS Sales deals, keyboard: Qualified shows only "Gauri 3-month plan" (shows ["Gauri 3-month plan"]) [39-owner-pipeline-board-keyboard-held.png]
- PASS Sales deals, keyboard: "Gauri 3-month plan" left Lead on screen [39-owner-pipeline-board-keyboard-held.png]
- PASS Sales deals, keyboard: audit log has one stage move Lead → Qualified (1 move(s)) [39-owner-pipeline-board-keyboard-held.png]
- PASS Sales deals, keyboard: after a reload "Gauri 3-month plan" is still in Qualified (["Gauri 3-month plan"]) [39-owner-pipeline-board-keyboard-held.png]
- PASS Sales deals: card history shows "Asha Owner … moved the card from Lead to Qualified" (Asha Owner Owner moved the card from Lead to Qualified 5:55 AM | System created the card 5:54 AM | WhatsApp 1 message, no reply yet 5:54 AM Open chat) [41-owner-pipeline-board-history.png]
- PASS Sales deals: test setup, "Yash annual plan" mid-screen before the drag (y 376)
- PASS Sales deals: "Bhavna 3-month plan" dropped on Proposal's 2nd card is saved in Proposal (["Zoya annual plan","Bhavna 3-month plan","Yash annual plan"]) [42-owner-pipeline-board-to-full2-held.png]
- PASS Sales deals: Proposal shows the same order as saved (["Zoya annual plan","Bhavna 3-month plan","Yash annual plan"]) [42-owner-pipeline-board-to-full2-held.png]
- PASS Sales deals: it takes the 2nd card's place (where it was dropped, not the top) (place 2) [42-owner-pipeline-board-to-full2-held.png]
- PASS Sales deals: audit log has the move Lead → Proposal [42-owner-pipeline-board-to-full2-held.png]
- PASS Sales deals: Qualified still empty [42-owner-pipeline-board-to-full2-held.png]
- PASS Sales deals: test setup, the 6th card's press point mid-screen (y 664)
- PASS Sales deals: reorder inside Lead: "Farhan 3-month plan" (6th) dropped on the 4th card is saved in 4th place (saved place 4) [44-owner-pipeline-board-reorder-held.png]
- PASS Sales deals: reorder: screen order equals saved order [44-owner-pipeline-board-reorder-held.png]
- PASS Sales deals: reorder: Qualified still empty [44-owner-pipeline-board-reorder-held.png]
- PASS Sales deals: dropped in the column gap nearer Qualified: lands in Qualified (landed in Qualified) [46-owner-pipeline-board-gap-left-held.png]
- PASS Sales deals: dropped in the column gap nearer Proposal: lands in Proposal (landed in Proposal) [48-owner-pipeline-board-gap-right-held.png]
- PASS Sales deals, Escape: before Escape the placeholder was in Qualified (placeholders there: 1)
- PASS Sales deals, Escape: the card stays in Lead at its place, nothing saved
- PASS Sales deals, Escape: the screen shows it back in its place
- PASS Sales deals, Escape: nothing in the card history
- PASS Sales deals: released over the menu, outside the board, the card stays in Lead at its place (stage Lead, place 10 of 21) [51-owner-pipeline-board-outside-held.png]
- PASS Opportunity: while held over the empty Lost, the placeholder is there
- PASS Opportunity: dropping into empty Lost asks "Why didn't Mansi Verma sign up?" [53-owner-opp-lost-held.png]
- PASS Opportunity: saved in Lost with status lost (lost) [54-owner-opp-lost-reason.png]
- PASS Opportunity: Lost shows the card [54-owner-opp-lost-reason.png]
- PASS Opportunity: audit log has New → Lost [54-owner-opp-lost-reason.png]
- PASS Sales deals (9 stages) is wider than the screen and scrolls sideways (1680 vs 1152)
- PASS Sales deals, scrolled: while held over the empty Closed, the placeholder is there [56-owner-sales-scrolled.png]
- PASS Sales deals, scrolled sideways: Active → empty Closed is saved [57-owner-sales-scrolled-held.png]
- PASS Sales deals, scrolled: audit log has Active → Closed [57-owner-sales-scrolled-held.png]
- PASS Sales deals, scrolled: after a reload Closed shows the card [57-owner-sales-scrolled-held.png]
- PASS Sales deals: a card held near the right edge scrolls the board sideways to the end (scrollLeft 528 of 528)
- PASS Sales deals, after the edge scroll: placeholder in the empty Closed
- PASS Sales deals: Lead → Closed after the edge scroll is saved [59-owner-sales-edge-held.png]
- PASS Sales deals, edge scroll: audit log has Lead → Closed [59-owner-sales-edge-held.png]
- PASS Phone, Opportunity, board scrolled sideways under the held card: a quarter-second hold lifts "Bhavna Verma"
- PASS Phone, Opportunity, board scrolled sideways under the held card: while held over the empty Replied, the placeholder is there and not in New (in Replied: 1, in New: 0; board scrollLeft 283) [61-owner-phone-opportunity-board-scrolled-held.png]
- PASS Phone, Opportunity, board scrolled sideways under the held card: the drop into empty Replied is saved (in Replied) [61-owner-phone-opportunity-board-scrolled-held.png]
- PASS Phone, Opportunity, board scrolled sideways under the held card: card history matches the save [61-owner-phone-opportunity-board-scrolled-held.png]
- PASS Phone, Opportunity, board scrolled sideways under the held card: the drop opened nothing [61-owner-phone-opportunity-board-scrolled-held.png]
- PASS Phone, Opportunity, board scrolled sideways under the held card: after a reload the screen matches the save [62-owner-phone-opportunity-board-scrolled-dropped.png]
- PASS Phone, Opportunity: nothing to tap under 44x44 on the board [62-owner-phone-opportunity-board-scrolled-dropped.png]
- PASS Phone, Sales deals, board scrolled sideways under the held card: a quarter-second hold lifts "Bhavna 3-month plan"
- PASS Phone, Sales deals, board scrolled sideways under the held card: while held over the empty Qualified, the placeholder is there and not in Lead (in Qualified: 1, in Lead: 0; board scrollLeft 283) [64-owner-phone-pipeline-board-scrolled-held.png]
- PASS Phone, Sales deals, board scrolled sideways under the held card: the drop into empty Qualified is saved (in Qualified) [64-owner-phone-pipeline-board-scrolled-held.png]
- PASS Phone, Sales deals, board scrolled sideways under the held card: card history matches the save [64-owner-phone-pipeline-board-scrolled-held.png]
- PASS Phone, Sales deals, board scrolled sideways under the held card: the drop opened nothing [64-owner-phone-pipeline-board-scrolled-held.png]
- PASS Phone, Sales deals, board scrolled sideways under the held card: after a reload the screen matches the save [65-owner-phone-pipeline-board-scrolled-dropped.png]
- PASS Phone, Sales deals: nothing to tap under 44x44 on the board [65-owner-phone-pipeline-board-scrolled-dropped.png]
- PASS Phone, Opportunity, carried to the right edge (auto-scroll): a quarter-second hold lifts "Chetan Verma"
- PASS Phone, Opportunity: a card held at the right edge scrolls the board sideways (scrollLeft 0 → 253)
- PASS Phone, Opportunity, carried to the right edge (auto-scroll): while held over the empty Replied, the placeholder is there and not in New (in Replied: 1, in New: 0; scrollLeft 0 → 253) [67-owner-phone-opportunity-board-edge-held.png]
- PASS Phone, Opportunity, carried to the right edge (auto-scroll): the drop into empty Replied is saved (in Replied) [67-owner-phone-opportunity-board-edge-held.png]
- PASS Phone, Opportunity, carried to the right edge (auto-scroll): card history matches the save [67-owner-phone-opportunity-board-edge-held.png]
- PASS Phone, Opportunity, carried to the right edge (auto-scroll): the drop opened nothing [67-owner-phone-opportunity-board-edge-held.png]
- PASS Phone, Opportunity, carried to the right edge (auto-scroll): after a reload the screen matches the save [68-owner-phone-opportunity-board-edge-dropped.png]
- PASS Phone, Opportunity: nothing to tap under 44x44 on the board [68-owner-phone-opportunity-board-edge-dropped.png]
- PASS Owner: columns show the grab hand
- PASS Owner: an empty spot mid-screen on the Replied column to grab
- PASS Owner: while held over the right half of Call booked, the drop line is on its right (after)
- PASS Owner: the lifted column copy is under the pointer
- PASS Owner: Replied now after Call booked, saved (new, call_booked, replied, payment_pending, won, lost) [70-owner-column-drag-held.png]
- PASS Owner: toast "Replied now sits after Call booked. Saved for everyone." [70-owner-column-drag-held.png]
- PASS Owner: after the column move, a New card dropped into the empty Replied (now 3rd) is saved there [71-owner-column-drag-saved.png]
- PASS Owner: the card drop moved no column [71-owner-column-drag-saved.png]
- PASS Admin: every column is draggable (9 of 9)
- PASS Admin: Qualified dragged after Proposal, saved (Lead, Proposal, Qualified, Negotiation) [73-admin-column-drag-held.png]
- PASS Admin: a Lead card dropped into the empty Negotiation is saved [74-admin-column-drag-saved.png]
- PASS Admin: audit log has Lead → Negotiation [74-admin-column-drag-saved.png]
- PASS Agent, Opportunity: New shows only their 15 chats (15 shown)
- PASS Agent: no draggable columns
- PASS Agent: their cards show a hand cursor (grab)
- PASS Agent, Opportunity: their card dropped into the empty Payment pending is saved [76-agent-opp-held.png]
- PASS Agent, Opportunity: audit log has New → Payment pending [76-agent-opp-held.png]
- PASS Agent, Sales deals: Lead shows only their 15 assigned deals (15 shown) [77-agent-opp-saved.png]
- PASS Agent, Sales deals, keyboard: their deal moved into the empty Qualified is saved [78-agent-sales-keyboard-held.png]
- PASS Agent, Sales deals: audit log has Lead → Qualified [78-agent-sales-keyboard-held.png]
- PASS Viewer, Opportunity: no draggable cards
- PASS Viewer, Opportunity: no draggable columns
- PASS Viewer, Opportunity: cards don't show the grab hand (pointer)
- PASS Viewer, Opportunity: a drag into the empty stage changes nothing in the database
- PASS Viewer, Opportunity: nothing moved on screen
- PASS Viewer, Sales deals: no draggable cards [80-viewer-opportunity-board-drag-nothing.png]
- PASS Viewer, Sales deals: no draggable columns [80-viewer-opportunity-board-drag-nothing.png]
- PASS Viewer, Sales deals: cards don't show the grab hand (default) [80-viewer-opportunity-board-drag-nothing.png]
- PASS Viewer, Sales deals: a drag into the empty stage changes nothing in the database [80-viewer-opportunity-board-drag-nothing.png]
- PASS Viewer, Sales deals: nothing moved on screen [80-viewer-opportunity-board-drag-nothing.png]
- PASS No uncaught page errors in any page [81-viewer-pipeline-board-drag-nothing.png]

## Notes
- Opportunity, owner: card cursor "grab", the card's main button cursor "pointer"
- Opportunity: empty Replied shows "Drop here"
- Opportunity: after dropping "Bhavna Verma" on "Yash Gupta", Call booked is ["Zoya Khan","Bhavna Verma","Yash Gupta"]
- Sales deals, owner: card cursor "grab", the card's main button cursor "grab"
- Sales deals: empty Qualified shows "Drop a card here"
- Sales deals: after dropping "Bhavna 3-month plan" on "Yash annual plan", Proposal is ["Zoya annual plan","Bhavna 3-month plan","Yash annual plan"]
- Opportunity at 1440px: board scrollWidth 1152, visible 1152 (all six columns fit, no sideways scroll)
- Phone, Opportunity, board scrolled sideways under the held card, under 44x44 after the drag: nothing
- Phone, Sales deals, board scrolled sideways under the held card, under 44x44 after the drag: nothing
- Phone, Opportunity edge auto-scroll: scrollLeft 0 → 253; Replied's left edge 141 when the finger left the edge, 75 after
- Phone, Opportunity, carried to the right edge (auto-scroll), under 44x44 after the drag: nothing
- Owner column drag: grabbed 549,480, held at 789,480; drop line on Call booked: after; lifted copy 697,383 182x320
- Owner: the column-move toast was still up after the card drop (Undo not pressed, order reset by the test).
- Viewer, Opportunity: card cursor "pointer"
- Viewer, Sales deals: card cursor "default"
- Run summary: 184 checks passed, 0 failed, 0 uncaught page errors.

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-opportunity-board-before.png | /boards | Asha Owner (owner): Opportunity: 21 in New, Replied empty (2035px tall list) |
| 2 | 02-owner-opportunity-board-top-held.png | /boards | Asha Owner (owner): Opportunity: "Chetan Verma" held, mouse, top of the empty list (pointer 549,480) |
| 3 | 03-owner-opportunity-board-top-dropped.png | /boards | Asha Owner (owner): Opportunity: dropped mouse, top of the empty list |
| 4 | 04-owner-opportunity-board-top-reloaded.png | /boards | Asha Owner (owner): Opportunity: after a reload, "Chetan Verma" still in Replied |
| 5 | 05-owner-opportunity-board-middle-held.png | /boards | Asha Owner (owner): Opportunity: "Kavya Verma" held, mouse, middle of the empty list (pointer 549,470) |
| 6 | 06-owner-opportunity-board-middle-dropped.png | /boards | Asha Owner (owner): Opportunity: dropped mouse, middle of the empty list |
| 7 | 07-owner-opportunity-board-middle-reloaded.png | /boards | Asha Owner (owner): Opportunity: after a reload, "Kavya Verma" still in Replied |
| 8 | 08-owner-opportunity-board-bottom-held.png | /boards | Asha Owner (owner): Opportunity: "Uday Verma" held, mouse, bottom of the empty list (pointer 549,780) |
| 9 | 09-owner-opportunity-board-bottom-dropped.png | /boards | Asha Owner (owner): Opportunity: dropped mouse, bottom of the empty list |
| 10 | 10-owner-opportunity-board-bottom-reloaded.png | /boards | Asha Owner (owner): Opportunity: after a reload, "Uday Verma" still in Replied |
| 11 | 11-owner-opportunity-board-header-held.png | /boards | Asha Owner (owner): Opportunity: "Bhavna Verma" held, mouse, on the empty stage's header (pointer 549,402) |
| 12 | 12-owner-opportunity-board-header-dropped.png | /boards | Asha Owner (owner): Opportunity: dropped mouse, on the empty stage's header |
| 13 | 13-owner-opportunity-board-keyboard-held.png | /boards | Asha Owner (owner): Opportunity, keyboard: "Gauri Verma" moved right into empty Replied |
| 14 | 14-owner-opportunity-board-keyboard-reloaded.png | /boards | Asha Owner (owner): Opportunity, keyboard: after a reload "Gauri Verma" in Replied |
| 15 | 15-owner-opportunity-board-history.png | /boards | Asha Owner (owner): Opportunity: "Esha Verma" Activity tab after the drop into Replied |
| 16 | 16-owner-opportunity-board-to-full2-held.png | /boards | Asha Owner (owner): Opportunity: "Bhavna Verma" held over "Yash Gupta" in Call booked |
| 17 | 17-owner-opportunity-board-to-full2-saved.png | /boards | Asha Owner (owner): Opportunity: "Bhavna Verma" in Call booked |
| 18 | 18-owner-opportunity-board-reorder-held.png | /boards | Asha Owner (owner): Opportunity: "Farhan Verma" (6th) held over the 4th card of New |
| 19 | 19-owner-opportunity-board-reorder-saved.png | /boards | Asha Owner (owner): Opportunity: "Farhan Verma" 3rd in New |
| 20 | 20-owner-opportunity-board-gap-left-held.png | /boards | Asha Owner (owner): Opportunity: "Harsh Verma" held in the gap between Replied and Call booked, nearer Replied (x=643) |
| 21 | 21-owner-opportunity-board-gap-left-saved.png | /boards | Asha Owner (owner): Opportunity: after the gap drop "Harsh Verma" is in Replied |
| 22 | 22-owner-opportunity-board-gap-right-held.png | /boards | Asha Owner (owner): Opportunity: "Ishita Verma" held in the gap between Replied and Call booked, nearer Call booked (x=649) |
| 23 | 23-owner-opportunity-board-gap-right-saved.png | /boards | Asha Owner (owner): Opportunity: after the gap drop "Ishita Verma" is in Call booked |
| 24 | 24-owner-opportunity-board-escape-after.png | /boards | Asha Owner (owner): Opportunity: Escape pressed while "Lokesh Verma" was held over Replied; it is back in New |
| 25 | 25-owner-opportunity-board-outside-held.png | /boards | Asha Owner (owner): Opportunity: "Jatin Verma" held over the left menu, outside the board |
| 26 | 26-owner-opportunity-board-outside-after.png | /boards | Asha Owner (owner): Opportunity: after releasing outside the board |
| 27 | 27-owner-pipeline-board-before.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: 21 in Lead, Qualified empty (3111px tall list) |
| 28 | 28-owner-pipeline-board-top-held.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: "Chetan 3-month plan" held, mouse, top of the empty list (pointer 540,478) |
| 29 | 29-owner-pipeline-board-top-dropped.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: dropped mouse, top of the empty list |
| 30 | 30-owner-pipeline-board-top-reloaded.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: after a reload, "Chetan 3-month plan" still in Qualified |
| 31 | 31-owner-pipeline-board-middle-held.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: "Kavya 3-month plan" held, mouse, middle of the empty list (pointer 540,394) |
| 32 | 32-owner-pipeline-board-middle-dropped.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: dropped mouse, middle of the empty list |
| 33 | 33-owner-pipeline-board-middle-reloaded.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: after a reload, "Kavya 3-month plan" still in Qualified |
| 34 | 34-owner-pipeline-board-bottom-held.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: "Uday 3-month plan" held, mouse, bottom of the empty list (pointer 540,757) |
| 35 | 35-owner-pipeline-board-bottom-dropped.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: dropped mouse, bottom of the empty list |
| 36 | 36-owner-pipeline-board-bottom-reloaded.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: after a reload, "Uday 3-month plan" still in Qualified |
| 37 | 37-owner-pipeline-board-header-held.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: "Bhavna 3-month plan" held, mouse, on the empty stage's header (pointer 540,483) |
| 38 | 38-owner-pipeline-board-header-dropped.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: dropped mouse, on the empty stage's header |
| 39 | 39-owner-pipeline-board-keyboard-held.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals, keyboard: "Gauri 3-month plan" moved right into empty Qualified |
| 40 | 40-owner-pipeline-board-keyboard-reloaded.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals, keyboard: after a reload "Gauri 3-month plan" in Qualified |
| 41 | 41-owner-pipeline-board-history.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: "Esha 3-month plan" Activity tab after the drop into Qualified |
| 42 | 42-owner-pipeline-board-to-full2-held.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: "Bhavna 3-month plan" held over "Yash annual plan" in Proposal |
| 43 | 43-owner-pipeline-board-to-full2-saved.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: "Bhavna 3-month plan" in Proposal |
| 44 | 44-owner-pipeline-board-reorder-held.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: "Farhan 3-month plan" (6th) held over the 4th card of Lead |
| 45 | 45-owner-pipeline-board-reorder-saved.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: "Farhan 3-month plan" 3rd in Lead |
| 46 | 46-owner-pipeline-board-gap-left-held.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: "Harsh 3-month plan" held in the gap between Qualified and Proposal, nearer Qualified (x=631) |
| 47 | 47-owner-pipeline-board-gap-left-saved.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: after the gap drop "Harsh 3-month plan" is in Qualified |
| 48 | 48-owner-pipeline-board-gap-right-held.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: "Ishita 3-month plan" held in the gap between Qualified and Proposal, nearer Proposal (x=637) |
| 49 | 49-owner-pipeline-board-gap-right-saved.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: after the gap drop "Ishita 3-month plan" is in Proposal |
| 50 | 50-owner-pipeline-board-escape-after.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: Escape pressed while "Lokesh 3-month plan" was held over Qualified; it is back in Lead |
| 51 | 51-owner-pipeline-board-outside-held.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: "Jatin 3-month plan" held over the left menu, outside the board |
| 52 | 52-owner-pipeline-board-outside-after.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: after releasing outside the board |
| 53 | 53-owner-opp-lost-held.png | /boards | Asha Owner (owner): Opportunity: "Mansi Verma" held mid-column over the empty last stage Lost |
| 54 | 54-owner-opp-lost-reason.png | /boards | Asha Owner (owner): Opportunity: reason asked, "Stopped replying" picked |
| 55 | 55-owner-opp-lost-saved.png | /boards | Asha Owner (owner): Opportunity: "Mansi Verma" in Lost |
| 56 | 56-owner-sales-scrolled.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals scrolled to the far right (scrollLeft 528): Active has "Wasim yearly plan", Closed is empty |
| 57 | 57-owner-sales-scrolled-held.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals, scrolled: "Wasim yearly plan" held over the empty last stage Closed |
| 58 | 58-owner-sales-scrolled-saved.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: after a reload "Wasim yearly plan" is in Closed |
| 59 | 59-owner-sales-edge-held.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: "Divya 3-month plan" carried to the right edge (board scrolled to 528), now over the empty Closed |
| 60 | 60-owner-sales-edge-saved.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Sales deals: "Divya 3-month plan" in Closed |
| 61 | 61-owner-phone-opportunity-board-scrolled-held.png | /boards | Asha Owner (owner): Phone, Opportunity: "Bhavna Verma" held, board scrolled sideways under the held card (board scrollLeft 283); finger at x=195 over Replied |
| 62 | 62-owner-phone-opportunity-board-scrolled-dropped.png | /boards | Asha Owner (owner): Phone, Opportunity: dropped; "Bhavna Verma" is in Replied |
| 63 | 63-owner-phone-opportunity-board-scrolled-reloaded.png | /boards | Asha Owner (owner): Phone, Opportunity: after a reload |
| 64 | 64-owner-phone-pipeline-board-scrolled-held.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Phone, Sales deals: "Bhavna 3-month plan" held, board scrolled sideways under the held card (board scrollLeft 283); finger at x=195 over Qualified |
| 65 | 65-owner-phone-pipeline-board-scrolled-dropped.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Phone, Sales deals: dropped; "Bhavna 3-month plan" is in Qualified |
| 66 | 66-owner-phone-pipeline-board-scrolled-reloaded.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Asha Owner (owner): Phone, Sales deals: after a reload |
| 67 | 67-owner-phone-opportunity-board-edge-held.png | /boards | Asha Owner (owner): Phone, Opportunity: "Chetan Verma" held, carried to the right edge (auto-scroll) (scrollLeft 0 → 253); finger at x=225 over Replied |
| 68 | 68-owner-phone-opportunity-board-edge-dropped.png | /boards | Asha Owner (owner): Phone, Opportunity: dropped; "Chetan Verma" is in Replied |
| 69 | 69-owner-phone-opportunity-board-edge-reloaded.png | /boards | Asha Owner (owner): Phone, Opportunity: after a reload |
| 70 | 70-owner-column-drag-held.png | /boards | Asha Owner (owner): Owner: the empty Replied column lifted mid-screen and held over the right half of Call booked |
| 71 | 71-owner-column-drag-saved.png | /boards | Asha Owner (owner): Owner: columns New, Call booked, Replied, ... |
| 72 | 72-owner-column-drag-card-after.png | /boards | Asha Owner (owner): Owner: "Chetan Verma" dropped into Replied after the column move |
| 73 | 73-admin-column-drag-held.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Arun Admin (admin): Admin, Sales deals: the empty Qualified column held over the right half of Proposal |
| 74 | 74-admin-column-drag-saved.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Arun Admin (admin): Admin, Sales deals: Lead, Proposal, Qualified, ... |
| 75 | 75-admin-card-into-empty.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Arun Admin (admin): Admin, Sales deals: "Farhan 3-month plan" in Negotiation |
| 76 | 76-agent-opp-held.png | /boards | Gita Agent (agent): Agent, Opportunity: "Jatin Verma" held over the empty Payment pending |
| 77 | 77-agent-opp-saved.png | /boards | Gita Agent (agent): Agent, Opportunity: "Jatin Verma" in Payment pending |
| 78 | 78-agent-sales-keyboard-held.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Gita Agent (agent): Agent, Sales deals, keyboard: "Esha 3-month plan" moved right into Qualified |
| 79 | 79-agent-sales-keyboard-saved.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Gita Agent (agent): Agent, Sales deals: "Esha 3-month plan" in Qualified |
| 80 | 80-viewer-opportunity-board-drag-nothing.png | /boards | Vik Viewer (viewer): Viewer, Opportunity: after trying to drag "Chetan Verma" into the empty stage, nothing moved |
| 81 | 81-viewer-pipeline-board-drag-nothing.png | /boards?board=85168704-8818-4b41-80d5-3077004a45aa | Vik Viewer (viewer): Viewer, Sales deals: after trying to drag "Chetan 3-month plan" into the empty stage, nothing moved |

Uncaught page errors: 0
