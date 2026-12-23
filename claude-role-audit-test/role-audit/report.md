# Role audit

## What each role sees (UI)
- owner: menu shows Pushup CRM / Dashboard / Inbox / Notifications / SALES / Enquiries / Contacts / COACHING / Clients / Check-ins / MARKETING / Broadcasts / Automations / Flows / BETA / AI Agents / Settings / A / Asha Owner / asha.owner.287280@e2e.test
- owner: Settings sections listed: overview, whatsapp, inbox, members, api, templates, quick-replies, fields, deals, coaching, profile
- owner: WhatsApp screen shows WAHA server address "http://localhost:4595" (editable); Save clickable; Restart clickable; Log out clickable; Import chats clickable
- owner: Broadcasts "New broadcast" clickable
- owner: Contacts lists Meera Joshi, Karan Malhotra
- admin: menu shows Pushup CRM / Dashboard / Inbox / Notifications / SALES / Enquiries / Contacts / COACHING / Clients / Check-ins / MARKETING / Broadcasts / Automations / Flows / BETA / AI Agents / Settings / Asha Owner / ADMIN / P / Priya Admin / priya.admin.ea087d@e2e.test
- admin: Settings sections listed: overview, whatsapp, inbox, members, api, templates, quick-replies, fields, deals, coaching, profile
- admin: WhatsApp screen shows WAHA server address "http://localhost:4595" (editable); Save clickable; Restart clickable; Log out clickable; Import chats clickable
- admin: Broadcasts "New broadcast" clickable
- admin: Contacts lists Meera Joshi, Karan Malhotra
- agent: menu shows Pushup CRM / Dashboard / Inbox / Notifications / 1 / SALES / Enquiries / Contacts / COACHING / Clients / Check-ins / MARKETING / Broadcasts / Automations / Flows / BETA / AI Agents / Settings / Asha Owner / AGENT / R / Ravi Agent / ravi.agent.4a7759@e2e.test
- agent: Settings sections listed: overview, whatsapp, inbox, members, api, templates, quick-replies, fields, deals, coaching, profile
- agent: WhatsApp screen shows WAHA server address "http://localhost:4595" (editable); Save greyed out; Restart hidden; Log out hidden; Import chats hidden
- agent: Broadcasts "New broadcast" clickable
- agent: Contacts lists Meera Joshi, Karan Malhotra
- viewer: menu shows Pushup CRM / Dashboard / Inbox / Notifications / SALES / Enquiries / Contacts / COACHING / Clients / Check-ins / MARKETING / Broadcasts / Automations / Flows / BETA / AI Agents / Settings / Asha Owner / VIEWER / V / Vik Viewer / vik.viewer.5126b8@e2e.test
- viewer: Settings sections listed: overview, whatsapp, inbox, members, api, templates, quick-replies, fields, deals, coaching, profile
- viewer: WhatsApp screen shows WAHA server address "http://localhost:4595" (editable); Save greyed out; Restart hidden; Log out hidden; Import chats hidden
- viewer: Broadcasts "New broadcast" greyed out
- viewer: Contacts lists Meera Joshi, Karan Malhotra
- agent: Restart button not shown

## Server checks (called directly, no UI)
| Action | owner | admin | agent | viewer |
|---|---|---|---|---|
| Read WAHA settings (GET /api/whatsapp/waha) | 200: sees server http://localhost:4595, session | 200: sees server http://localhost:4595, session | 200: sees server http://localhost:4595, session | 200: sees server http://localhost:4595, session |
| Read WhatsApp connection (GET /api/whatsapp/config) | 200: connected, provider, waha | 200: connected, provider, waha | 200: connected, provider, waha | 200: connected, provider, waha |
| Data API: read stored WhatsApp secrets | access_token (encrypted), waha_webhook_secret (encrypted), verify_token (plain text), server address | access_token (encrypted), waha_webhook_secret (encrypted), server address | access_token (encrypted), waha_webhook_secret (encrypted), server address | access_token (encrypted), waha_webhook_secret (encrypted), server address |
| Data API: read AI provider key | gets api_key (encrypted) | gets api_key (encrypted) | gets api_key (encrypted) | gets api_key (encrypted) |
| Read AI setup (GET /api/ai/config) | 200 | 200 | 200 | 200 |
| List team members (GET /api/account/members) | 200 | 200 | 200 | 200 |
| List invite links (GET /api/account/invitations) | 200 | 200 | 403 | 403 |
| List API keys (GET /api/account/api-keys) | 200 | 200 | 200 | 200 |
| Create a contact | allowed | allowed | allowed | refused (42501) |
| Delete a contact someone else owns | DELETED | DELETED | DELETED | refused (no rows) |
| Create a broadcast (message to many contacts) | allowed | allowed | allowed | refused (42501) |
| Change auto-assign rules (data API) | CHANGED | CHANGED | refused (no rows) | refused (no rows) |
| Create an invite link for a new admin | 201 | 201 | 403 | 403 |
| Restart the WhatsApp (WAHA) session | 200 | 200 | 403 | 403 |
| Change WAHA server settings (POST /api/whatsapp/waha) | 200 | 200 | 403: This action requires the 'admin' role or higher | 403: This action requires the 'admin' role or higher |
| Disconnect WhatsApp (DELETE /api/whatsapp/config) | allowed by code (not run, would disconnect) | allowed by code (not run, would disconnect) | 403 | 403 |

WAHA server calls received: 31
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- POST /api/sessions/default/restart
- GET /api/sessions/default
- GET /api/sessions/default
- PUT /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- POST /api/sessions/default/restart
- GET /api/sessions/default
- GET /api/sessions/default
- PUT /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-menu.png | /dashboard | Asha Owner (owner): main menu and dashboard |
| 2 | 02-owner-settings-overview.png | /settings?tab=overview | Asha Owner (owner): Settings > overview |
| 3 | 03-owner-settings-whatsapp.png | /settings?tab=whatsapp | Asha Owner (owner): Settings > whatsapp |
| 4 | 04-owner-settings-inbox.png | /settings?tab=inbox | Asha Owner (owner): Settings > inbox |
| 5 | 05-owner-settings-members.png | /settings?tab=members | Asha Owner (owner): Settings > members |
| 6 | 06-owner-settings-api.png | /settings?tab=api | Asha Owner (owner): Settings > api |
| 7 | 07-owner-settings-templates.png | /settings?tab=templates | Asha Owner (owner): Settings > templates |
| 8 | 08-owner-settings-quick-replies.png | /settings?tab=quick-replies | Asha Owner (owner): Settings > quick-replies |
| 9 | 09-owner-settings-fields.png | /settings?tab=fields | Asha Owner (owner): Settings > fields |
| 10 | 10-owner-settings-deals.png | /settings?tab=deals | Asha Owner (owner): Settings > deals |
| 11 | 11-owner-settings-coaching.png | /settings?tab=coaching | Asha Owner (owner): Settings > coaching |
| 12 | 12-owner-settings-profile.png | /settings?tab=profile | Asha Owner (owner): Settings > profile |
| 13 | 13-owner-ai-agents.png | /agents | Asha Owner (owner): AI Agents setup page |
| 14 | 14-owner-broadcasts.png | /broadcasts | Asha Owner (owner): Broadcasts |
| 15 | 15-owner-automations.png | /automations | Asha Owner (owner): Automations |
| 16 | 16-owner-contacts.png | /contacts | Asha Owner (owner): Contacts (both test customers exist; one chat is assigned to Ravi, one to nobody) |
| 17 | 17-owner-inbox.png | /inbox | Asha Owner (owner): Inbox |
| 18 | 18-admin-menu.png | /dashboard | Priya Admin (admin): main menu and dashboard |
| 19 | 19-admin-settings-overview.png | /settings?tab=overview | Priya Admin (admin): Settings > overview |
| 20 | 20-admin-settings-whatsapp.png | /settings?tab=whatsapp | Priya Admin (admin): Settings > whatsapp |
| 21 | 21-admin-settings-inbox.png | /settings?tab=inbox | Priya Admin (admin): Settings > inbox |
| 22 | 22-admin-settings-members.png | /settings?tab=members | Priya Admin (admin): Settings > members |
| 23 | 23-admin-settings-api.png | /settings?tab=api | Priya Admin (admin): Settings > api |
| 24 | 24-admin-settings-templates.png | /settings?tab=templates | Priya Admin (admin): Settings > templates |
| 25 | 25-admin-settings-quick-replies.png | /settings?tab=quick-replies | Priya Admin (admin): Settings > quick-replies |
| 26 | 26-admin-settings-fields.png | /settings?tab=fields | Priya Admin (admin): Settings > fields |
| 27 | 27-admin-settings-deals.png | /settings?tab=deals | Priya Admin (admin): Settings > deals |
| 28 | 28-admin-settings-coaching.png | /settings?tab=coaching | Priya Admin (admin): Settings > coaching |
| 29 | 29-admin-settings-profile.png | /settings?tab=profile | Priya Admin (admin): Settings > profile |
| 30 | 30-admin-ai-agents.png | /agents | Priya Admin (admin): AI Agents setup page |
| 31 | 31-admin-broadcasts.png | /broadcasts | Priya Admin (admin): Broadcasts |
| 32 | 32-admin-automations.png | /automations | Priya Admin (admin): Automations |
| 33 | 33-admin-contacts.png | /contacts | Priya Admin (admin): Contacts (both test customers exist; one chat is assigned to Ravi, one to nobody) |
| 34 | 34-admin-inbox.png | /inbox | Priya Admin (admin): Inbox |
| 35 | 35-agent-menu.png | /dashboard | Ravi Agent (agent): main menu and dashboard |
| 36 | 36-agent-settings-overview.png | /settings?tab=overview | Ravi Agent (agent): Settings > overview |
| 37 | 37-agent-settings-whatsapp.png | /settings?tab=whatsapp | Ravi Agent (agent): Settings > whatsapp |
| 38 | 38-agent-settings-inbox.png | /settings?tab=inbox | Ravi Agent (agent): Settings > inbox |
| 39 | 39-agent-settings-members.png | /settings?tab=members | Ravi Agent (agent): Settings > members |
| 40 | 40-agent-settings-api.png | /settings?tab=api | Ravi Agent (agent): Settings > api |
| 41 | 41-agent-settings-templates.png | /settings?tab=templates | Ravi Agent (agent): Settings > templates |
| 42 | 42-agent-settings-quick-replies.png | /settings?tab=quick-replies | Ravi Agent (agent): Settings > quick-replies |
| 43 | 43-agent-settings-fields.png | /settings?tab=fields | Ravi Agent (agent): Settings > fields |
| 44 | 44-agent-settings-deals.png | /settings?tab=deals | Ravi Agent (agent): Settings > deals |
| 45 | 45-agent-settings-coaching.png | /settings?tab=coaching | Ravi Agent (agent): Settings > coaching |
| 46 | 46-agent-settings-profile.png | /settings?tab=profile | Ravi Agent (agent): Settings > profile |
| 47 | 47-agent-ai-agents.png | /agents | Ravi Agent (agent): AI Agents setup page |
| 48 | 48-agent-broadcasts.png | /broadcasts | Ravi Agent (agent): Broadcasts |
| 49 | 49-agent-automations.png | /automations | Ravi Agent (agent): Automations |
| 50 | 50-agent-contacts.png | /contacts | Ravi Agent (agent): Contacts (both test customers exist; one chat is assigned to Ravi, one to nobody) |
| 51 | 51-agent-inbox.png | /inbox | Ravi Agent (agent): Inbox |
| 52 | 52-viewer-menu.png | /dashboard | Vik Viewer (viewer): main menu and dashboard |
| 53 | 53-viewer-settings-overview.png | /settings?tab=overview | Vik Viewer (viewer): Settings > overview |
| 54 | 54-viewer-settings-whatsapp.png | /settings?tab=whatsapp | Vik Viewer (viewer): Settings > whatsapp |
| 55 | 55-viewer-settings-inbox.png | /settings?tab=inbox | Vik Viewer (viewer): Settings > inbox |
| 56 | 56-viewer-settings-members.png | /settings?tab=members | Vik Viewer (viewer): Settings > members |
| 57 | 57-viewer-settings-api.png | /settings?tab=api | Vik Viewer (viewer): Settings > api |
| 58 | 58-viewer-settings-templates.png | /settings?tab=templates | Vik Viewer (viewer): Settings > templates |
| 59 | 59-viewer-settings-quick-replies.png | /settings?tab=quick-replies | Vik Viewer (viewer): Settings > quick-replies |
| 60 | 60-viewer-settings-fields.png | /settings?tab=fields | Vik Viewer (viewer): Settings > fields |
| 61 | 61-viewer-settings-deals.png | /settings?tab=deals | Vik Viewer (viewer): Settings > deals |
| 62 | 62-viewer-settings-coaching.png | /settings?tab=coaching | Vik Viewer (viewer): Settings > coaching |
| 63 | 63-viewer-settings-profile.png | /settings?tab=profile | Vik Viewer (viewer): Settings > profile |
| 64 | 64-viewer-ai-agents.png | /agents | Vik Viewer (viewer): AI Agents setup page |
| 65 | 65-viewer-broadcasts.png | /broadcasts | Vik Viewer (viewer): Broadcasts |
| 66 | 66-viewer-automations.png | /automations | Vik Viewer (viewer): Automations |
| 67 | 67-viewer-contacts.png | /contacts | Vik Viewer (viewer): Contacts (both test customers exist; one chat is assigned to Ravi, one to nobody) |
| 68 | 68-viewer-inbox.png | /inbox | Vik Viewer (viewer): Inbox |

Uncaught page errors: 0
