# Team routing test

## Findings
- BUG: after Done, pressing "Invite member" again reopens the old "Invite sent" screen with the previous link, so a second teammate cannot be invited until the page is reloaded or the dialog is closed with X/Esc
- Team after invites: Asha Verma (owner), Priya Admin (admin), Ravi Kumar (agent), Sana Khan (agent), Tom Dsouza (agent)
- Saved auto-assign settings: mode round_robin, pool of 3 agents, 1 country rule(s)
- Who each new chat went to: Omar Haddad → Sana Khan; Rohan Gupta → Ravi Kumar; Kavya Nair → Tom Dsouza; Imran Shaikh → Sana Khan; Pooja Desai → Ravi Kumar; Arjun Mehta → Tom Dsouza; Sneha Pillai → Sana Khan
- Chats per agent: Ravi Kumar 2, Sana Khan 3, Tom Dsouza 2; owner and admin got 0
- Follow-up from Rohan Gupta: was Ravi Kumar, still Ravi Kumar
- With Tom out of office, Divya Rao went to Ravi Kumar
- Made Kavya Nair a coaching client (status 201)
- Ravi Kumar (3 chats assigned): Inbox shows [Rohan Gupta, Pooja Desai, Divya Rao]; Contacts shows 8/8; Enquiries shows 8/8; Clients shows [Kavya Nair]; Dashboard names 4. Readable rows: conversations 3, messages 4, contacts 8, deals 8, coaching_clients 1
- Sana Khan (3 chats assigned): Inbox shows [Imran Shaikh, Sneha Pillai, Omar Haddad]; Contacts shows 8/8; Enquiries shows 8/8; Clients shows [Kavya Nair]; Dashboard names 5. Readable rows: conversations 3, messages 3, contacts 8, deals 8, coaching_clients 1
- Tom Dsouza (2 chats assigned): Inbox shows [Kavya Nair, Arjun Mehta]; Contacts shows 8/8; Enquiries shows 8/8; Clients shows [Kavya Nair]; Dashboard names 4. Readable rows: conversations 2, messages 2, contacts 8, deals 8, coaching_clients 1
- Ravi opening Omar Haddad's chat link (Sana Khan's): message text on screen no; messages readable 0
- Priya Admin (0 chats assigned): Inbox shows [Rohan Gupta, Kavya Nair, Imran Shaikh, Pooja Desai, Arjun Mehta, Sneha Pillai, Omar Haddad, Divya Rao]; Contacts shows 8/8; Enquiries shows 8/8; Clients shows [Kavya Nair]; Dashboard names 7. Readable rows: conversations 8, messages 9, contacts 8, deals 8, coaching_clients 1
- Asha (owner) (0 chats assigned): Inbox shows [Rohan Gupta, Kavya Nair, Imran Shaikh, Pooja Desai, Arjun Mehta, Sneha Pillai, Omar Haddad, Divya Rao]; Contacts shows 8/8; Enquiries shows 8/8; Clients shows [Kavya Nair]; Dashboard names 7. Readable rows: conversations 8, messages 9, contacts 8, deals 8, coaching_clients 1
- LLM_API_KEY is set but its format matches no provider this test knows (Groq, OpenAI, Anthropic, OpenRouter, Gemini, xAI), so the stand-in model was used
- AI provider for this run: none (stand-in model on localhost)
- Handed-off chat (Ritu Sharma, unassigned) visible to an agent: no
- With auto-assign and AI auto-reply both on: chat went to Sana Khan; AI reply: (no reply)

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-members-before.png | /settings?tab=members | Owner: Team members before inviting anyone |
| 2 | 02-invite-dialog.png | /settings?tab=members | Owner: invite dialog for an agent |
| 3 | 03-invite-created.png | /settings?tab=members | Owner: invite link created (sent to the stand-in WhatsApp) |
| 4 | 04-agent-join-page.png | /join/EPOVKXmz-q__uSPQTsZZ8nGD76BCKPEVQQXr59WiFPE | Ravi Kumar: the invite page |
| 5 | 05-invite-dialog-stale.png | /settings?tab=members | Owner: pressing Invite member again shows the previous invite link, not a new form |
| 6 | 06-members-after.png | /settings?tab=members | Owner: Team members with 3 agents and 1 admin |
| 7 | 07-auto-assign-off.png | /settings?tab=inbox | Owner: Auto-assign card, off |
| 8 | 08-auto-assign-rules.png | /settings?tab=inbox | Owner: round robin over Ravi, Sana, Tom; +971 goes to Sana |
| 9 | 09-tom-out-of-office.png | /settings?tab=profile | Tom: marked himself out of office for 1 day |
| 10 | 10-owner-inbox.png | /inbox | Owner: Inbox shows all 8 chats |
| 11 | 11-owner-chat-assignee.png | /inbox?c=f9e6023f-bc5e-4021-9f37-05d6e188ecd4 | Owner: Rohan Gupta's chat, assigned to Ravi Kumar |
| 12 | 12-ravi-kumar-inbox.png | /inbox | Ravi Kumar: inbox shows 3 of 8 test customers |
| 13 | 13-ravi-kumar-contacts.png | /contacts | Ravi Kumar: contacts shows 8 of 8 test customers |
| 14 | 14-ravi-kumar-enquiries.png | /enquiries | Ravi Kumar: enquiries shows 8 of 8 test customers |
| 15 | 15-ravi-kumar-clients.png | /clients | Ravi Kumar: clients shows 1 of 8 test customers |
| 16 | 16-ravi-kumar-dashboard.png | /dashboard | Ravi Kumar: dashboard shows 4 of 8 test customers |
| 17 | 17-sana-khan-inbox.png | /inbox | Sana Khan: inbox shows 3 of 8 test customers |
| 18 | 18-sana-khan-contacts.png | /contacts | Sana Khan: contacts shows 8 of 8 test customers |
| 19 | 19-sana-khan-enquiries.png | /enquiries | Sana Khan: enquiries shows 8 of 8 test customers |
| 20 | 20-sana-khan-clients.png | /clients | Sana Khan: clients shows 1 of 8 test customers |
| 21 | 21-sana-khan-dashboard.png | /dashboard | Sana Khan: dashboard shows 5 of 8 test customers |
| 22 | 22-tom-dsouza-inbox.png | /inbox | Tom Dsouza: inbox shows 2 of 8 test customers |
| 23 | 23-tom-dsouza-contacts.png | /contacts | Tom Dsouza: contacts shows 8 of 8 test customers |
| 24 | 24-tom-dsouza-enquiries.png | /enquiries | Tom Dsouza: enquiries shows 8 of 8 test customers |
| 25 | 25-tom-dsouza-clients.png | /clients | Tom Dsouza: clients shows 1 of 8 test customers |
| 26 | 26-tom-dsouza-dashboard.png | /dashboard | Tom Dsouza: dashboard shows 4 of 8 test customers |
| 27 | 27-ravi-opens-other-chat-link.png | /inbox?c=28610a59-a6d6-4789-ad9e-572350071f5c | Ravi opens Omar Haddad's chat link (assigned to Sana Khan) |
| 28 | 28-priya-admin-inbox.png | /inbox | Priya Admin: inbox shows 8 of 8 test customers |
| 29 | 29-priya-admin-contacts.png | /contacts | Priya Admin: contacts shows 8 of 8 test customers |
| 30 | 30-priya-admin-enquiries.png | /enquiries | Priya Admin: enquiries shows 8 of 8 test customers |
| 31 | 31-priya-admin-clients.png | /clients | Priya Admin: clients shows 1 of 8 test customers |
| 32 | 32-priya-admin-dashboard.png | /dashboard | Priya Admin: dashboard shows 7 of 8 test customers |
| 33 | 33-asha-owner--inbox.png | /inbox | Asha (owner): inbox shows 8 of 8 test customers |
| 34 | 34-asha-owner--contacts.png | /contacts | Asha (owner): contacts shows 8 of 8 test customers |
| 35 | 35-asha-owner--enquiries.png | /enquiries | Asha (owner): enquiries shows 8 of 8 test customers |
| 36 | 36-asha-owner--clients.png | /clients | Asha (owner): clients shows 1 of 8 test customers |
| 37 | 37-asha-owner--dashboard.png | /dashboard | Asha (owner): dashboard shows 7 of 8 test customers |
| 38 | 38-ai-setup.png | /agents | Owner: AI setup with auto-reply on (key hidden) |
| 39 | 39-ai-setup-saved.png | /agents | Owner: AI setup saved |
| 40 | 40-ai-handoff-option.png | /agents | Owner: where hand-offs go |
| 41 | 41-ai-chat-nikhil.png | /inbox?c=cdbd90c8-6c4b-4a80-8ebe-c76de731b1e0 | Owner: an AI-answered chat in the Inbox |
| 42 | 42-ai-chat-handoff.png | /inbox?c=fff571fc-b81a-4c7f-940d-dca6eb828460 | Owner: chat the AI handed to a human |
| 43 | 43-ravi-inbox-after-ai.png | /inbox | Ravi (agent): Inbox after the AI handed Ritu's chat to the unassigned queue |

Uncaught page errors: 0
