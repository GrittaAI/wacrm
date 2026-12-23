# Role permissions: browser test

## Checks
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

Calls to the stand-in WhatsApp server: 0

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-menu.png | /dashboard | Asha Owner (owner): full menu, including Broadcasts, Automations, Flows and AI Agents |
| 2 | 02-agent-menu.png | /dashboard | Ravi Agent (agent): no Broadcasts, Automations, Flows or AI Agents in the menu |
| 3 | 03-agent-broadcasts-redirect.png | /inbox | Ravi Agent (agent): typing the Broadcasts address lands on the inbox |
| 4 | 04-viewer-menu.png | /dashboard | Vik Viewer (viewer): viewer menu: no marketing areas |
| 5 | 05-viewer-contacts.png | /contacts | Vik Viewer (viewer): contacts: no Add, Import, Edit or Delete |
| 6 | 06-viewer-settings.png | /settings?tab=activity | Vik Viewer (viewer): the activity log address shows their profile |

Uncaught page errors: 0
