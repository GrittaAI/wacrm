# Role permissions: browser test

## Checks
- Owner: menu shows Broadcasts, Automations, Flows and AI Agents
- Owner: Settings lists every section, including API keys and Activity log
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

Calls to the stand-in WhatsApp server: 2
- GET /api/sessions/default
- GET /api/sessions/default

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-menu.png | /dashboard | Asha Owner (owner): full menu, including Broadcasts, Automations, Flows and AI Agents |
| 2 | 02-owner-settings.png | /settings | Asha Owner (owner): Settings lists every section, API keys and Activity log included |
| 3 | 03-owner-whatsapp-linked.png | /settings?tab=whatsapp | Asha Owner (owner): phone linked; owner sees Restart and Log out |
| 4 | 04-admin-menu.png | /dashboard | Priya Admin (admin): admin menu includes marketing areas |
| 5 | 05-agent-menu.png | /dashboard | Ravi Agent (agent): no Broadcasts, Automations, Flows or AI Agents; New offers only a contact or deal |
| 6 | 06-agent-broadcasts-redirect.png | /inbox | Ravi Agent (agent): typing the Broadcasts address lands on the inbox |
| 7 | 07-agent-settings.png | /settings | Ravi Agent (agent): Settings: only their own profile, login and appearance |
| 8 | 08-agent-contacts.png | /contacts | Ravi Agent (agent): contacts: only the customer assigned to them, no Delete |
| 9 | 09-viewer-menu.png | /dashboard | Vik Viewer (viewer): viewer menu: no marketing areas and no New button |
| 10 | 10-viewer-contacts.png | /contacts | Vik Viewer (viewer): contacts: no Add, Import, Edit or Delete |
| 11 | 11-viewer-settings.png | /settings?tab=activity | Vik Viewer (viewer): the activity log address shows their profile |
| 12 | 12-owner-activity.png | /settings?tab=activity | Asha Owner (owner): the agent’s contact changes and the admin’s refused attempts, by name and time |
| 13 | 13-owner-activity-entry.png | /settings?tab=activity | Asha Owner (owner): an entry opened: before and after values |
| 14 | 14-admin-activity-filtered.png | /settings?tab=activity | Priya Admin (admin): admins see team changes, not the owner-only entries |

Uncaught page errors: 0
