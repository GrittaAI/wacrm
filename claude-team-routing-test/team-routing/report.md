# Team routing test

## Findings
- BUG: after Done, pressing "Invite member" again reopens the old "Invite sent" screen with the previous link, so a second teammate cannot be invited until the page is reloaded or the dialog is closed with X/Esc
- Team after invites: Asha Verma (owner), Priya Admin (admin), Ravi Kumar (agent), Sana Khan (agent), Tom Dsouza (agent)
- Saved auto-assign settings: mode round_robin, pool of 3 agents, 1 country rule(s)
- Who each new chat went to: Omar Haddad → Sana Khan; Rohan Gupta → Tom Dsouza; Kavya Nair → Ravi Kumar; Imran Shaikh → Sana Khan; Pooja Desai → Tom Dsouza; Arjun Mehta → Ravi Kumar; Sneha Pillai → Sana Khan
- Chats per agent: Ravi Kumar 2, Sana Khan 3, Tom Dsouza 2; owner and admin got 0
- Follow-up from Rohan Gupta: was Tom Dsouza, still Tom Dsouza
- With Tom out of office, Divya Rao went to Ravi Kumar
- Made Kavya Nair a coaching client (status 201)
- Ravi Kumar (3 chats assigned): Inbox shows [Kavya Nair, Arjun Mehta, Divya Rao]; Contacts shows 8/8; Enquiries shows 8/8; Clients shows [Kavya Nair]; Dashboard names 4. Readable rows: conversations 3, messages 3, contacts 8, deals 8, coaching_clients 1
- Sana Khan (3 chats assigned): Inbox shows [Imran Shaikh, Sneha Pillai, Omar Haddad]; Contacts shows 8/8; Enquiries shows 8/8; Clients shows [Kavya Nair]; Dashboard names 5. Readable rows: conversations 3, messages 3, contacts 8, deals 8, coaching_clients 1
- Tom Dsouza (2 chats assigned): Inbox shows [Rohan Gupta, Pooja Desai]; Contacts shows 8/8; Enquiries shows 8/8; Clients shows [Kavya Nair]; Dashboard names 5. Readable rows: conversations 2, messages 3, contacts 8, deals 8, coaching_clients 1
- Ravi opening Omar Haddad's chat link (Sana Khan's): message text on screen no; messages readable 0
- Priya Admin (0 chats assigned): Inbox shows [Rohan Gupta, Kavya Nair, Imran Shaikh, Pooja Desai, Arjun Mehta, Sneha Pillai, Omar Haddad, Divya Rao]; Contacts shows 8/8; Enquiries shows 8/8; Clients shows [Kavya Nair]; Dashboard names 7. Readable rows: conversations 8, messages 9, contacts 8, deals 8, coaching_clients 1
- Asha (owner) (0 chats assigned): Inbox shows [Rohan Gupta, Kavya Nair, Imran Shaikh, Pooja Desai, Arjun Mehta, Sneha Pillai, Omar Haddad, Divya Rao]; Contacts shows 8/8; Enquiries shows 8/8; Clients shows [Kavya Nair]; Dashboard names 7. Readable rows: conversations 8, messages 9, contacts 8, deals 8, coaching_clients 1
- AI provider for this run: LLM_API_KEY (NVIDIA NIM key) (openai_compatible, model meta/llama-3.3-70b-instruct)
- NVIDIA lists 33 models; trying: meta/llama-3.3-70b-instruct, meta/llama-4-maverick-17b-128e-instruct, openai/gpt-oss-120b, openai/gpt-oss-20b, qwen/qwen3-next-80b-a3b-instruct, mistralai/mistral-medium-3-instruct
- NVIDIA's own answer for meta/llama-3.3-70b-instruct: 410 {"type":"about:blank","title":"Gone","status":410,"detail":"The model 'meta/llama-3.3-70b-instruct' has reached its end of life on 2026-08-26T09:00:00Z and is no longer available."}

- Key check through the app's Test key endpoint: meta/llama-3.3-70b-instruct: 400 {"error":"OpenAI-compatible provider API error (410)","code":"provider_error"} | meta/llama-4-maverick-17b-128e-instruct: 400 {"error":"OpenAI-compatible provider API error (410)","code":"provider_error"} | openai/gpt-oss-120b: 400 {"error":"OpenAI-compatible provider API error (410)","code":"provider_error"} | openai/gpt-oss-20b: 400 {"error":"OpenAI-compatible provider API error (410)","code":"provider_error"} | qwen/qwen3-next-80b-a3b-instruct: 400 {"error":"OpenAI-compatible provider API error (410)","code":"provider_error"} | mistralai/mistral-medium-3-instruct: 400 {"error":"OpenAI-compatible provider API error (404)","code":"provider_error"}
- The key did not pass the app's own key check with any model tried, so the AI could not be saved
- After pressing Save on the AI setup: OpenAI-compatible provider API error (410)
- Handed-off chat (Ritu Sharma, unassigned) visible to an agent: no
- With auto-assign and AI auto-reply both on: chat went to Sana Khan; AI reply: (no reply)

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-members-before.png | /settings?tab=members | Owner: Team members before inviting anyone |
| 2 | 02-invite-dialog.png | /settings?tab=members | Owner: invite dialog for an agent |
| 3 | 03-invite-created.png | /settings?tab=members | Owner: invite link created (sent to the stand-in WhatsApp) |
| 4 | 04-agent-join-page.png | /join/bernD-6qIKlOEixqNt8eevibz0Xh-REZr-s4amf10iU | Ravi Kumar: the invite page |
| 5 | 05-invite-dialog-stale.png | /settings?tab=members | Owner: pressing Invite member again shows the previous invite link, not a new form |
| 6 | 06-members-after.png | /settings?tab=members | Owner: Team members with 3 agents and 1 admin |
| 7 | 07-auto-assign-off.png | /settings?tab=inbox | Owner: Auto-assign card, off |
| 8 | 08-auto-assign-rules.png | /settings?tab=inbox | Owner: round robin over Ravi, Sana, Tom; +971 goes to Sana |
| 9 | 09-tom-out-of-office.png | /settings?tab=profile | Tom: marked himself out of office for 1 day |
| 10 | 10-owner-inbox.png | /inbox | Owner: Inbox shows all 8 chats |
| 11 | 11-owner-chat-assignee.png | /inbox?c=58571b8c-4365-45ef-8013-872c46a4c5dd | Owner: Rohan Gupta's chat, assigned to Tom Dsouza |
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
| 26 | 26-tom-dsouza-dashboard.png | /dashboard | Tom Dsouza: dashboard shows 5 of 8 test customers |
| 27 | 27-ravi-opens-other-chat-link.png | /inbox?c=aa2ff43c-edae-4223-ac23-e7bc57c0c535 | Ravi opens Omar Haddad's chat link (assigned to Sana Khan) |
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
| 39 | 39-ai-setup-after-save.png | /agents | Owner: AI setup right after Save |
| 40 | 40-ravi-inbox-after-ai.png | /inbox | Ravi (agent): Inbox after the AI handed Ritu's chat to the unassigned queue |

Uncaught page errors: 0
