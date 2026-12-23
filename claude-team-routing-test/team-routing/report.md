# Team routing test

## Findings
- Who each new chat went to: Omar Haddad → nobody; Rohan Gupta → nobody; Kavya Nair → nobody; Imran Shaikh → nobody; Pooja Desai → nobody; Arjun Mehta → nobody; Sneha Pillai → nobody
- Chats per agent: Ravi Kumar 0, Sana Khan 0, Tom Dsouza 0; owner and admin got 0
- Follow-up from Rohan Gupta: was null, still null
- Made Kavya Nair a coaching client (status 201)
- Ravi Kumar (0 chats assigned): Inbox shows []; Contacts shows 7/8; Enquiries shows 7/8; Clients shows [Kavya Nair]; Dashboard names 3. Readable rows: conversations 0, messages 0, contacts 7, deals 7, coaching_clients 1
- AI provider for this run: none (stand-in model on localhost)
- Handed-off chat (Ritu Sharma, unassigned) visible to an agent: no

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-members-before.png | /settings?tab=members | Owner: Team members before inviting anyone |
| 2 | 02-invite-dialog.png | /settings?tab=members | Owner: invite dialog for an agent |
| 3 | 03-invite-created.png | /settings?tab=members | Owner: invite link created (sent to the stand-in WhatsApp) |
| 4 | 04-agent-join-page.png | /join/loJpxEbCuJzO6z9fiyIAbTXUNGKFKKnWbUGK3aq351w | Ravi Kumar: the invite page |
| 5 | 05-auto-assign-off.png | /settings?tab=inbox | Owner: Auto-assign card, off |
| 6 | 06-owner-inbox.png | /inbox | Owner: Inbox shows all 8 chats |
| 7 | 07-owner-chat-assignee.png | /inbox?c=f31d1258-1970-48e2-a06b-5e4b5ea9ad5c | Owner: Rohan Gupta's chat, assigned to null |
| 8 | 08-ravi-kumar-inbox.png | /inbox | Ravi Kumar: inbox shows 0 of 8 test customers |
| 9 | 09-ravi-kumar-contacts.png | /contacts | Ravi Kumar: contacts shows 7 of 8 test customers |
| 10 | 10-ravi-kumar-enquiries.png | /enquiries | Ravi Kumar: enquiries shows 7 of 8 test customers |
| 11 | 11-ravi-kumar-clients.png | /clients | Ravi Kumar: clients shows 1 of 8 test customers |
| 12 | 12-ravi-kumar-dashboard.png | /dashboard | Ravi Kumar: dashboard shows 3 of 8 test customers |
| 13 | 13-ravi-inbox-after-ai.png | /inbox | Ravi (agent): Inbox after the AI handed Ritu's chat to the unassigned queue |

Uncaught page errors: 0
