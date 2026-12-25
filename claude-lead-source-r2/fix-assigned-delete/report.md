# Assigned cards and contact delete (migration 079): browser test

## Checks
- Agent (laptop): the board shows "Kiran 3-month plan", assigned to him by his profile id, and not "Tara 6-month plan" (assigned to another agent)
- Agent (laptop): opened his card and moved it Trial → Proposal sent with the Stage picker; saved in the database
- Agent (laptop): dragged his card Proposal sent → Joined; saved, still there after a reload
- Agent: his dashboard counts the assigned card (open deals 1, pipeline value 9999)
- Agent (phone, 390px): opened his card and moved it Joined → Trial with the Stage picker; saved in the database
- Other agent: sees "Tara 6-month plan" (assigned to her), not "Kiran 3-month plan"
- Owner deleted Zoya Khan (a WhatsApp enquiry) from Contacts: toast "Contact deleted"; contact and chat gone; her card kept, on the Opportunity board, with no chat or contact link
- Opportunity board after the delete still shows Zoya Khan's card
- Phone (390px): Zoya Khan's card still on the Opportunity board after the delete

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-agent-laptop-board.png | /boards?board=5b9d9d26-a95a-4133-a0ec-f0b872b5137a | Ravi Agent (agent): Personal training board: Kiran 3-month plan (assigned to Ravi) in Trial; Tara's card (Neha's) not shown |
| 2 | 02-agent-laptop-card-open.png | /boards?board=5b9d9d26-a95a-4133-a0ec-f0b872b5137a | Ravi Agent (agent): Kiran 3-month plan opened: the deal form, Stage = Trial, Assigned to = Ravi Agent |
| 3 | 03-agent-laptop-stage-picked.png | /boards?board=5b9d9d26-a95a-4133-a0ec-f0b872b5137a | Ravi Agent (agent): Stage picker set to Proposal sent |
| 4 | 04-agent-laptop-moved.png | /boards?board=5b9d9d26-a95a-4133-a0ec-f0b872b5137a | Ravi Agent (agent): Saved: Kiran 3-month plan now in Proposal sent |
| 5 | 05-agent-laptop-dragged.png | /boards?board=5b9d9d26-a95a-4133-a0ec-f0b872b5137a | Ravi Agent (agent): Dragged: Kiran 3-month plan now in Joined (after a reload) |
| 6 | 06-agent-laptop-dashboard.png | /dashboard | Ravi Agent (agent): Dashboard: his open deals and pipeline value count his assigned card |
| 7 | 07-agent-phone-board.png | /boards?board=5b9d9d26-a95a-4133-a0ec-f0b872b5137a | Ravi Agent (agent): Phone: the board with Kiran 3-month plan in Joined |
| 8 | 08-agent-phone-card-open.png | /boards?board=5b9d9d26-a95a-4133-a0ec-f0b872b5137a | Ravi Agent (agent): Phone: Kiran 3-month plan opened, Stage = Joined |
| 9 | 09-agent-phone-stage-picked.png | /boards?board=5b9d9d26-a95a-4133-a0ec-f0b872b5137a | Ravi Agent (agent): Phone: Stage picker set to Trial |
| 10 | 10-agent-phone-moved.png | /boards?board=5b9d9d26-a95a-4133-a0ec-f0b872b5137a | Ravi Agent (agent): Phone: saved, Kiran 3-month plan back in Trial |
| 11 | 11-other-laptop-board.png | /boards?board=5b9d9d26-a95a-4133-a0ec-f0b872b5137a | Neha Agent (other): Neha: sees Tara 6-month plan (hers), not Kiran 3-month plan (Ravi's) |
| 12 | 12-owner-opportunity-before.png | /boards | Asha Owner (owner): Opportunity board: Zoya Khan's card from WhatsApp, in New |
| 13 | 13-owner-contacts-before.png | /contacts | Asha Owner (owner): Contacts: Zoya Khan listed |
| 14 | 14-owner-contacts-confirm.png | /contacts | Asha Owner (owner): Confirm: "Are you sure you want to delete Zoya Khan?" |
| 15 | 15-owner-contacts-after.png | /contacts | Asha Owner (owner): Deleted: toast "Contact deleted", Zoya Khan gone from the list |
| 16 | 16-owner-opportunity-after.png | /boards | Asha Owner (owner): Opportunity board after the delete: Zoya Khan's card still there (named by its title) |
| 17 | 17-owner-phone-opportunity-after.png | /boards | Asha Owner (owner): Phone: Zoya Khan's card still on the Opportunity board |

Uncaught page errors: 0
