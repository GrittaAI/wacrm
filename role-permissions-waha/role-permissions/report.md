# Role permissions: browser test

## Checks
- Owner: menu shows Broadcasts, Automations, Flows and AI Agents
- Owner: Settings lists every section, including API keys and Activity log
- Owner: opening WhatsApp shows the QR code at once, with no unofficial warning and no server fields
- Owner: after the phone is linked, Restart and Log out are shown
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

Calls to the stand-in WhatsApp server: 6
- GET /api/sessions/acct_a8e71a654105470da972bb9d
- POST /api/sessions
- GET /api/sessions/acct_a8e71a654105470da972bb9d
- GET /api/acct_a8e71a654105470da972bb9d/auth/qr?format=image
- GET /api/sessions/acct_a8e71a654105470da972bb9d
- GET /api/sessions/acct_a8e71a654105470da972bb9d

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-menu.png | /dashboard | Asha Owner (owner): full menu, including Broadcasts, Automations, Flows and AI Agents |
| 2 | 02-owner-settings.png | /settings | Asha Owner (owner): Settings lists every section, API keys and Activity log included |
| 3 | 03-owner-whatsapp-qr.png | /settings?tab=whatsapp | Asha Owner (owner): opening WhatsApp shows the QR code straight away; no unofficial warning |
| 4 | 04-owner-whatsapp-linked.png | /settings?tab=whatsapp | Asha Owner (owner): phone linked; owner sees Restart and Log out |
| 5 | 05-admin-menu.png | /dashboard | Priya Admin (admin): admin menu includes marketing areas |
| 6 | 06-agent-menu.png | /dashboard | Ravi Agent (agent): no Broadcasts, Automations, Flows or AI Agents; New offers only a contact or deal |
| 7 | 07-agent-broadcasts-redirect.png | /inbox | Ravi Agent (agent): typing the Broadcasts address lands on the inbox |
| 8 | 08-agent-settings.png | /settings | Ravi Agent (agent): Settings: only their own profile, login and appearance |
| 9 | 09-agent-contacts.png | /contacts | Ravi Agent (agent): contacts: only the customer assigned to them, no Delete |
| 10 | 10-viewer-menu.png | /dashboard | Vik Viewer (viewer): viewer menu: no marketing areas and no New button |
| 11 | 11-viewer-contacts.png | /contacts | Vik Viewer (viewer): contacts: no Add, Import, Edit or Delete |
| 12 | 12-viewer-settings.png | /settings?tab=activity | Vik Viewer (viewer): the activity log address shows their profile |
| 13 | 13-owner-activity.png | /settings?tab=activity | Asha Owner (owner): the agent’s contact changes and the admin’s refused attempts, by name and time |
| 14 | 14-owner-activity-entry.png | /settings?tab=activity | Asha Owner (owner): an entry opened: before and after values |
| 15 | 15-admin-activity-filtered.png | /settings?tab=activity | Priya Admin (admin): admins see team changes, not the owner-only entries |

Uncaught page errors: 0
