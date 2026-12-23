# Role permissions: browser test

## Checks
- Owner: menu shows Broadcasts, Automations, Flows and AI Agents
- Owner: Settings lists every section, including API keys and Activity log
- Owner: after the phone is linked, Restart and Log out are shown
- Admin: Settings has Activity log but no API keys
- Admin: opening the API keys address shows the overview instead
- Admin: WhatsApp screen shows only whether the phone is linked; no Link, Restart or Log out
- Agent: menu has no Broadcasts, Automations, Flows or AI Agents
- Agent: opening /broadcasts directly goes to the inbox
- Viewer: menu has no Broadcasts, Automations, Flows or AI Agents
- Viewer: contacts show no Add, Import, Edit or Delete
- Viewer: cannot open the activity log
- Archive job: 401 without the secret, 200 with it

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

Calls to the stand-in WhatsApp server: 4
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default
- GET /api/sessions/default

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-menu.png | /dashboard | Asha Owner (owner): full menu, including Broadcasts, Automations, Flows and AI Agents |
| 2 | 02-owner-settings.png | /settings | Asha Owner (owner): Settings lists every section, API keys and Activity log included |
| 3 | 03-owner-whatsapp-linked.png | /settings?tab=whatsapp | Asha Owner (owner): phone linked; owner sees Restart and Log out |
| 4 | 04-admin-menu.png | /dashboard | Priya Admin (admin): admin menu includes marketing areas |
| 5 | 05-admin-settings.png | /settings | Priya Admin (admin): Settings without API keys |
| 6 | 06-admin-whatsapp.png | /settings?tab=whatsapp | Priya Admin (admin): WhatsApp: status only, with a note that only the owner can link or unlink |
| 7 | 07-agent-menu.png | /dashboard | Ravi Agent (agent): no Broadcasts, Automations, Flows or AI Agents in the menu |
| 8 | 08-agent-broadcasts-redirect.png | /inbox | Ravi Agent (agent): typing the Broadcasts address lands on the inbox |
| 9 | 09-viewer-menu.png | /dashboard | Vik Viewer (viewer): viewer menu: no marketing areas |
| 10 | 10-viewer-contacts.png | /contacts | Vik Viewer (viewer): contacts: no Add, Import, Edit or Delete |
| 11 | 11-viewer-settings.png | /settings?tab=activity | Vik Viewer (viewer): the activity log address shows their profile |

Uncaught page errors: 0
