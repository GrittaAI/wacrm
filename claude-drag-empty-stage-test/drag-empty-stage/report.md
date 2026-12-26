# Dragging a card into an empty stage next to a full one: browser test

## Checks
- Opportunity: 21 cards in New; the empty Replied list is 2035px tall, the same as New's (2019px), the layout where the drop used to fail
- Opportunity, mouse: "Chetan Verma" (3rd of 21 in New) held over the top of the empty Replied list shows its placeholder in Replied (none left in New); the drop saves it in Replied with the toast "Moved Chetan Verma to Replied", the card history logs the stage move New → Replied, and a reload shows it there
- Opportunity, mouse: "Ojas Verma" (15th of 21) dragged straight across into the empty Replied, 1411px down its list, shows its placeholder there; the drop saves it in Replied (logged New → Replied) and a reload shows it there
- Opportunity, keyboard: on "Harsh Verma" (8th of 21), Space picks it up, the right arrow takes it into the empty Replied ("Harsh Verma is now in Replied, place 1 of 1.", placeholder there, nothing saved yet), Space drops it ("Dropped Harsh Verma in Replied, place 1 of 1."), saved and logged New → Replied, nothing opened, and a reload shows it there
- Opportunity, mouse: inside the full New, "Divya Verma" (4th) dropped on the 2nd card takes 2nd place, on screen and in the database; Replied stays empty
- Personal training: 21 cards in Trial; the empty Proposal sent list is 2286px tall, the same as Trial's (2286px), the layout where the drop used to fail
- Personal training, mouse: "Chetan 3-month plan" (3rd of 21 in Trial) held over the top of the empty Proposal sent list shows its placeholder in Proposal sent (none left in Trial); the drop saves it in Proposal sent, the card history logs the stage move Trial → Proposal sent, and a reload shows it there
- Personal training, mouse: "Ojas 3-month plan" (15th of 21) dragged straight across into the empty Proposal sent, 1580px down its list, shows its placeholder there; the drop saves it in Proposal sent (logged Trial → Proposal sent) and a reload shows it there
- Personal training, keyboard: on "Harsh 3-month plan" (8th of 21), Space picks it up, the right arrow takes it into the empty Proposal sent ("Harsh 3-month plan is now in Proposal sent, place 1 of 1.", placeholder there, nothing saved yet), Space drops it ("Dropped Harsh 3-month plan in Proposal sent, place 1 of 1."), saved and logged Trial → Proposal sent, nothing opened, and a reload shows it there
- Personal training, mouse: inside the full Trial, "Divya 3-month plan" (4th) dropped on the 2nd card takes 2nd place, on screen and in the database; Proposal sent stays empty

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-opportunity-board-before.png | /boards | Asha Owner (owner): Opportunity: 21 cards in New, Replied empty (its list 2035px tall, as tall as New's) |
| 2 | 02-owner-opportunity-board-mouse-top-mid.png | /boards | Asha Owner (owner): Opportunity, mouse: Chetan Verma held at the top of the empty Replied; its dashed placeholder is in Replied |
| 3 | 03-owner-opportunity-board-mouse-top-saved.png | /boards | Asha Owner (owner): Opportunity, mouse: dropped; Chetan Verma is in Replied, saved, toast "Moved Chetan Verma to Replied" |
| 4 | 04-owner-opportunity-board-mouse-top-reloaded.png | /boards | Asha Owner (owner): Opportunity: after a reload Chetan Verma is still in Replied |
| 5 | 05-owner-opportunity-board-mouse-mid-mid.png | /boards | Asha Owner (owner): Opportunity, mouse: Ojas Verma (15th card) held straight across in Replied, 1411px down its list; the placeholder moved over |
| 6 | 06-owner-opportunity-board-mouse-mid-saved.png | /boards | Asha Owner (owner): Opportunity, mouse: dropped mid-column; Ojas Verma is in Replied, saved |
| 7 | 07-owner-opportunity-board-mouse-mid-reloaded.png | /boards | Asha Owner (owner): Opportunity: after a reload Ojas Verma is still in Replied |
| 8 | 08-owner-opportunity-board-keyboard-moving.png | /boards | Asha Owner (owner): Opportunity, keyboard: Harsh Verma picked up with Space and moved right into the empty Replied |
| 9 | 09-owner-opportunity-board-keyboard-saved.png | /boards | Asha Owner (owner): Opportunity, keyboard: Space dropped Harsh Verma in Replied, saved |
| 10 | 10-owner-opportunity-board-keyboard-reloaded.png | /boards | Asha Owner (owner): Opportunity: after a reload Harsh Verma is still in Replied |
| 11 | 11-owner-opportunity-board-reorder-mid.png | /boards | Asha Owner (owner): Opportunity, mouse: Divya Verma held over the 2nd card of New; the cards below slide down |
| 12 | 12-owner-opportunity-board-reorder-saved.png | /boards | Asha Owner (owner): Opportunity, mouse: Divya Verma dragged onto the 2nd card takes 2nd place in New; Replied still empty |
| 13 | 13-owner-pipeline-board-before.png | /boards?board=90f95f8b-b911-4df7-810d-d3e00ff304bc | Asha Owner (owner): Personal training: 21 cards in Trial, Proposal sent empty (its list 2286px tall, as tall as Trial's) |
| 14 | 14-owner-pipeline-board-mouse-top-mid.png | /boards?board=90f95f8b-b911-4df7-810d-d3e00ff304bc | Asha Owner (owner): Personal training, mouse: Chetan 3-month plan held at the top of the empty Proposal sent; its dashed placeholder is in Proposal sent |
| 15 | 15-owner-pipeline-board-mouse-top-saved.png | /boards?board=90f95f8b-b911-4df7-810d-d3e00ff304bc | Asha Owner (owner): Personal training, mouse: dropped; Chetan 3-month plan is in Proposal sent, saved |
| 16 | 16-owner-pipeline-board-mouse-top-reloaded.png | /boards?board=90f95f8b-b911-4df7-810d-d3e00ff304bc | Asha Owner (owner): Personal training: after a reload Chetan 3-month plan is still in Proposal sent |
| 17 | 17-owner-pipeline-board-mouse-mid-mid.png | /boards?board=90f95f8b-b911-4df7-810d-d3e00ff304bc | Asha Owner (owner): Personal training, mouse: Ojas 3-month plan (15th card) held straight across in Proposal sent, 1580px down its list; the placeholder moved over |
| 18 | 18-owner-pipeline-board-mouse-mid-saved.png | /boards?board=90f95f8b-b911-4df7-810d-d3e00ff304bc | Asha Owner (owner): Personal training, mouse: dropped mid-column; Ojas 3-month plan is in Proposal sent, saved |
| 19 | 19-owner-pipeline-board-mouse-mid-reloaded.png | /boards?board=90f95f8b-b911-4df7-810d-d3e00ff304bc | Asha Owner (owner): Personal training: after a reload Ojas 3-month plan is still in Proposal sent |
| 20 | 20-owner-pipeline-board-keyboard-moving.png | /boards?board=90f95f8b-b911-4df7-810d-d3e00ff304bc | Asha Owner (owner): Personal training, keyboard: Harsh 3-month plan picked up with Space and moved right into the empty Proposal sent |
| 21 | 21-owner-pipeline-board-keyboard-saved.png | /boards?board=90f95f8b-b911-4df7-810d-d3e00ff304bc | Asha Owner (owner): Personal training, keyboard: Space dropped Harsh 3-month plan in Proposal sent, saved |
| 22 | 22-owner-pipeline-board-keyboard-reloaded.png | /boards?board=90f95f8b-b911-4df7-810d-d3e00ff304bc | Asha Owner (owner): Personal training: after a reload Harsh 3-month plan is still in Proposal sent |
| 23 | 23-owner-pipeline-board-reorder-mid.png | /boards?board=90f95f8b-b911-4df7-810d-d3e00ff304bc | Asha Owner (owner): Personal training, mouse: Divya 3-month plan held over the 2nd card of Trial; the cards below slide down |
| 24 | 24-owner-pipeline-board-reorder-saved.png | /boards?board=90f95f8b-b911-4df7-810d-d3e00ff304bc | Asha Owner (owner): Personal training, mouse: Divya 3-month plan dragged onto the 2nd card takes 2nd place in Trial; Proposal sent still empty |

Uncaught page errors: 0
