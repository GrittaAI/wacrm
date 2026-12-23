# Role permissions: browser test

## Checks
- Owner: menu shows Broadcasts, Automations, Flows and AI Agents
- Owner: Settings lists every section, including API keys and Activity log
- Owner: opening WhatsApp shows the QR code at once, with no unofficial warning and no server fields
- Owner: after the phone is linked, Restart and Log out are shown
- Admin: Settings has Activity log but no API keys
- Admin: opening the API keys address shows the overview instead
- Admin: WhatsApp screen shows only whether the phone is linked; no Link, Restart or Log out
- Admin: no AI key fields, a note that only the owner changes them; the model stays editable
- Admin: invite offers Agent, Viewer (no Admin)
- Admin: can read the activity log, cannot download it
- Admin: sees every contact and can delete
- Agent: menu has no Broadcasts, Automations, Flows or AI Agents
- Agent: the dashboard New button offers only a contact or a deal
- Agent: opening /broadcasts directly goes to the inbox
- Agent: Settings lists only Appearance, Login & security, Your profile
- Agent: the WhatsApp settings address shows their profile instead
- Agent: sees only their assigned customer, and no Delete
- Viewer: menu has no Broadcasts, Automations, Flows or AI Agents
- Viewer: the dashboard has no New button
- Viewer: contacts show no Add, Import, Edit or Delete
- Viewer: cannot open the activity log
- Archive job: 401 without the secret, 200 with it
- Owner: activity log shows Ravi Agent creating and changing a contact, and the refused attempts
- Owner: Download CSV saved activity-log-2026-12-23.csv
- Admin: activity log shows team changes but not the owner-only entries (refused attempts, WhatsApp)

## Server answers (called directly, no screen)
| Action | owner | admin | agent | viewer |
|---|---|---|---|---|
| Read the activity log | 200 | 200 | 403 | 403 |
| Download the activity log | 200 | 403 | 403 | 403 |
| Link or relink the phone |  | 403 | 403 | 403 |
| List API keys | 200 | 403 | 403 | 403 |
| Read API keys through the data API | refused | refused | refused | refused |
| Read the WhatsApp secret through the data API | refused | refused | refused | refused |
| Send a broadcast |  |  | 403 | 403 |

Calls to the stand-in WhatsApp server: 8
- GET /api/sessions/acct_097c86ef3ad24b7fb47dcd95
- POST /api/sessions
- GET /api/sessions/acct_097c86ef3ad24b7fb47dcd95
- GET /api/acct_097c86ef3ad24b7fb47dcd95/auth/qr?format=image
- GET /api/sessions/acct_097c86ef3ad24b7fb47dcd95
- GET /api/sessions/acct_097c86ef3ad24b7fb47dcd95
- GET /api/sessions/acct_097c86ef3ad24b7fb47dcd95
- GET /api/sessions/acct_097c86ef3ad24b7fb47dcd95

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-menu.png | /dashboard | Asha Owner (owner): full menu, including Broadcasts, Automations, Flows and AI Agents |
| 2 | 02-owner-settings.png | /settings | Asha Owner (owner): Settings lists every section, API keys and Activity log included |
| 3 | 03-owner-whatsapp-qr.png | /settings?tab=whatsapp | Asha Owner (owner): opening WhatsApp shows the QR code straight away; no unofficial warning |
| 4 | 04-owner-whatsapp-linked.png | /settings?tab=whatsapp | Asha Owner (owner): phone linked; owner sees Restart and Log out |
| 5 | 05-admin-menu.png | /dashboard | Priya Admin (admin): admin menu includes marketing areas |
| 6 | 06-admin-settings.png | /settings | Priya Admin (admin): Settings without API keys |
| 7 | 07-admin-whatsapp.png | /settings?tab=whatsapp | Priya Admin (admin): WhatsApp: status only, with a note that only the owner can link or unlink |
| 8 | 08-admin-ai-agents.png | /agents | Priya Admin (admin): AI Agents: admins see the provider in use, no key fields |
| 9 | 09-admin-invite-roles.png | /settings?tab=members | Priya Admin (admin): invite dialog: admins can invite agents and viewers only |
| 10 | 10-admin-activity.png | /settings?tab=activity | Priya Admin (admin): activity log without the Download button |
| 11 | 11-admin-contacts.png | /contacts | Priya Admin (admin): contacts: admins see Delete |
| 12 | 12-agent-menu.png | /dashboard | Ravi Agent (agent): no Broadcasts, Automations, Flows or AI Agents; New offers only a contact or deal |
| 13 | 13-agent-broadcasts-redirect.png | /inbox | Ravi Agent (agent): typing the Broadcasts address lands on the inbox |
| 14 | 14-agent-settings.png | /settings | Ravi Agent (agent): Settings: only their own profile, login and appearance |
| 15 | 15-agent-contacts.png | /contacts | Ravi Agent (agent): contacts: only the customer assigned to them, no Delete |
| 16 | 16-viewer-menu.png | /dashboard | Vik Viewer (viewer): viewer menu: no marketing areas and no New button |
| 17 | 17-viewer-contacts.png | /contacts | Vik Viewer (viewer): contacts: no Add, Import, Edit or Delete |
| 18 | 18-viewer-settings.png | /settings?tab=activity | Vik Viewer (viewer): the activity log address shows their profile |
| 19 | 19-owner-activity.png | /settings?tab=activity | Asha Owner (owner): the agent’s contact changes and the admin’s refused attempts, by name and time |
| 20 | 20-owner-activity-entry.png | /settings?tab=activity | Asha Owner (owner): an entry opened: before and after values |
| 21 | 21-admin-activity-filtered.png | /settings?tab=activity | Priya Admin (admin): admins see team changes, not the owner-only entries |

Uncaught page errors: 0
