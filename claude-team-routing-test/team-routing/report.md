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
- AI provider for this run: LLM_API_KEY (NVIDIA NIM key) (openai_compatible, model meta/llama-3.3-70b-instruct)
- NVIDIA's catalogue (33): bigcode/starcoder2-15b, fastino/gliner2-pii, google/gemma-3-12b-it, google/gemma-3-4b-it, minimaxai/minimax-m3.1-flash, moonshotai/kimi-k3.1-pro, nvidia/ai-synthetic-video-detector, nvidia/cosmos-reason2-8b, nvidia/embed-qa-4, nvidia/ising-calibration-1.5-31b, nvidia/llama-3.1-nemoguard-8b-topic-control, nvidia/llama-3.1-nemotron-safety-guard-8b-v3, nvidia/llama-3.2-nemoretriever-1b-vlm-embed-v1, nvidia/llama-3.2-nv-embedqa-1b-v1, nvidia/nemotron-3-nano-omni-30b-a3b-reasoning, nvidia/nemotron-3-ultra-550b-a55b, nvidia/nemotron-3.5-bolt-e4b, nvidia/nemotron-3.5-decision-8b, nvidia/nemotron-3.5-embed-1b, nvidia/nemotron-3.5-embed-8b, nvidia/nemotron-3.5-lightning-30b-a3b, nvidia/nemotron-3.5-super-vl-120b-a12b, nvidia/nv-embedqa-mistral-7b-v2, nvidia/nvclip, nvidia/riva-translate-4b-instruct-v2, perplexity-ai/pplx-decider-v1.3, poolside/laguna-xs-2.1, qwen/qwen4-35b-a3b, snowflake/arctic-embed-l, stepfun-ai/step-5-preview, thinkingmachines/inkling-2-mini, thinkingmachines/inkling-2-small, z-ai/glm-5.3-flash
- NVIDIA ping per model: google/gemma-3-12b-it 404, google/gemma-3-4b-it 404, nvidia/riva-translate-4b-instruct-v2 0, bigcode/starcoder2-15b 404, fastino/gliner2-pii 0, minimaxai/minimax-m3.1-flash 0, moonshotai/kimi-k3.1-pro 0, nvidia/ai-synthetic-video-detector 404, nvidia/cosmos-reason2-8b 404, nvidia/ising-calibration-1.5-31b 400, nvidia/nemotron-3-nano-omni-30b-a3b-reasoning 200, nvidia/nemotron-3-ultra-550b-a55b 200, nvidia/nemotron-3.5-bolt-e4b 0, nvidia/nemotron-3.5-decision-8b 404, nvidia/nemotron-3.5-lightning-30b-a3b 200
- Key check through the app's Test key endpoint: nvidia/nemotron-3-nano-omni-30b-a3b-reasoning: 200 {"ok":true}
- After pressing Save on the AI setup: AI assistant saved.
- Handed-off chat (Ritu Sharma, unassigned) visible to an agent: no
- With auto-assign and AI auto-reply both on: chat went to Sana Khan; AI reply: (no reply)

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-members-before.png | /settings?tab=members | Owner: Team members before inviting anyone |
| 2 | 02-invite-dialog.png | /settings?tab=members | Owner: invite dialog for an agent |
| 3 | 03-invite-created.png | /settings?tab=members | Owner: invite link created (sent to the stand-in WhatsApp) |
| 4 | 04-agent-join-page.png | /join/lMNyCdiraY9XPXuXg5r6Z0iJG6RzeoLFJ5xgkk-9AMQ | Ravi Kumar: the invite page |
| 5 | 05-invite-dialog-stale.png | /settings?tab=members | Owner: pressing Invite member again shows the previous invite link, not a new form |
| 6 | 06-members-after.png | /settings?tab=members | Owner: Team members with 3 agents and 1 admin |
| 7 | 07-auto-assign-off.png | /settings?tab=inbox | Owner: Auto-assign card, off |
| 8 | 08-auto-assign-rules.png | /settings?tab=inbox | Owner: round robin over Ravi, Sana, Tom; +971 goes to Sana |
| 9 | 09-tom-out-of-office.png | /settings?tab=profile | Tom: marked himself out of office for 1 day |
| 10 | 10-owner-inbox.png | /inbox | Owner: Inbox shows all 8 chats |
| 11 | 11-owner-chat-assignee.png | /inbox?c=c2fa4367-dc2d-406c-8a16-d110bd2795b8 | Owner: Rohan Gupta's chat, assigned to Ravi Kumar |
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
| 27 | 27-ravi-opens-other-chat-link.png | /inbox?c=77d453dd-1771-496a-9dc7-37cd2c911377 | Ravi opens Omar Haddad's chat link (assigned to Sana Khan) |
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
| 40 | 40-ai-setup-saved.png | /agents | Owner: AI setup saved |
| 41 | 41-ai-handoff-option.png | /agents | Owner: where hand-offs go |
| 42 | 42-ai-chat-nikhil.png | /inbox?c=ef94dde7-fed7-4002-a913-48dba4237d61 | Owner: an AI-answered chat in the Inbox |
| 43 | 43-ai-chat-handoff.png | /inbox?c=4f11561a-90e7-402b-ad6e-bb65390622b1 | Owner: chat the AI handed to a human |
| 44 | 44-ravi-inbox-after-ai.png | /inbox | Ravi (agent): Inbox after the AI handed Ritu's chat to the unassigned queue |

Uncaught page errors: 0
