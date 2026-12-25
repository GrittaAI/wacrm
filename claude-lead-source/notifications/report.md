# Notifications: browser test

## Checks
- Agent, not asked yet: the banner asks; after allowing, it goes away
- Agent who closes the prompt: "Hide for now" hides it for this visit only; the next visit asks again
- Admin, blocked: the banner explains how to allow notifications; Try again asks again and says it is still blocked
- Admin, Settings: notifications have no off switch; the card shows the browser is blocking them, with Try again
- Agent on a phone: the banner shows, and its buttons are at least 44x44
- Agent on a phone: the Settings notifications card buttons are at least 44x44
- Viewer: no banner
- Owner, allowed: no banner; Settings shows "On for this device" and the test button works
- New lead: the owner and the admin are told; agents and the viewer are not
- Assignment: Ravi Agent is told it is theirs; the admin is told who got it; the owner who did it is not
- Status change by the agent: the owner and the admin are told
- New message on an assigned chat: Ravi Agent, the owner and the admin are told; Sana Agent and the viewer are not
- Check-in sent: the coach and the admin are told
- Asha Owner (owner): the Notifications page lists their 4 notification(s): New message from Neha Kapoor; Conversation status changed; Check-in received
- Priya Admin (admin): the Notifications page lists their 6 notification(s): New message from Neha Kapoor; Conversation assigned; Conversation status changed; Check-in received; Client assigned
- Ravi Agent (agent): the Notifications page lists their 2 notification(s): New message from Neha Kapoor; New conversation assigned
- Sana Agent (agent): the Notifications page lists their 0 notification(s): No notifications yet
- Vik Viewer (viewer): the Notifications page lists their 0 notification(s): No notifications yet
- Phone push sign-up: saves a Google push address; refuses any other address and anyone signed out

## Who got what (notification rows written for each event)
| Event | Asha Owner (owner) | Priya Admin (admin) | Ravi Agent (agent) | Sana Agent (agent) | Vik Viewer (viewer) |
|---|---|---|---|---|---|
| New lead writes in (nobody assigned) | new_conversation | new_conversation | (nothing) | (nothing) | (nothing) |
| Owner assigns the chat to Ravi Agent | (nothing) | team_assigned | conversation_assigned | (nothing) | (nothing) |
| Ravi Agent marks the chat Pending | team_status_changed | team_status_changed | (nothing) | (nothing) | (nothing) |
| The lead writes again (assigned to Ravi) | new_message | new_message | new_message | (nothing) | (nothing) |
| The client sends their weekly check-in (coach: owner) | checkin_submitted | checkin_submitted | (nothing) | (nothing) | (nothing) |

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-agent-banner-ask.png | /inbox | Ravi Agent (agent): not asked yet: "Turn on notifications" banner at the top of the app |
| 2 | 02-agent-banner-allowed.png | /inbox | Ravi Agent (agent): after tapping Turn on and allowing: the banner is gone |
| 3 | 03-admin-banner-blocked.png | /dashboard | Priya Admin (admin): blocked in the browser: how to allow it, and Try again (still blocked after trying) |
| 4 | 04-admin-settings-blocked.png | /settings?tab=profile | Priya Admin (admin): Settings > Profile: no off switch; shows blocked, how to fix it, Try again |
| 5 | 05-agent2-phone-banner-ask.png | /inbox | Sana Agent (agent): phone: the Turn on banner |
| 6 | 06-agent2-phone-settings-blocked.png | /settings?tab=profile | Sana Agent (agent): phone: Settings > Profile notifications card, blocked |
| 7 | 07-viewer-no-banner.png | /dashboard | Vik Viewer (viewer): viewer: no notification banner |
| 8 | 08-owner-settings-on.png | /settings?tab=profile | Asha Owner (owner): allowed: "On for this device", the test notification goes out |
| 9 | 09-owner-assign.png | /inbox?c=01c3461a-9b7b-466c-86a9-94c49b612da0 | Asha Owner (owner): Inbox: owner assigns Neha Kapoor to Ravi Agent |
| 10 | 10-agent-status.png | /inbox?c=01c3461a-9b7b-466c-86a9-94c49b612da0 | Ravi Agent (agent): Inbox: the agent marks the chat Pending |
| 11 | 11-owner-bell.png | /notifications | Asha Owner (owner): Notifications page, 4 notification(s) |
| 12 | 12-owner-bell-phone.png | /notifications | Asha Owner (owner): phone: Notifications page, 4 notification(s) |
| 13 | 13-admin-bell.png | /notifications | Priya Admin (admin): Notifications page, 6 notification(s) |
| 14 | 14-admin-bell-phone.png | /notifications | Priya Admin (admin): phone: Notifications page, 6 notification(s) |
| 15 | 15-agent-bell.png | /notifications | Ravi Agent (agent): Notifications page, 2 notification(s) |
| 16 | 16-agent-bell-phone.png | /notifications | Ravi Agent (agent): phone: Notifications page, 2 notification(s) |
| 17 | 17-agent2-bell.png | /notifications | Sana Agent (agent): Notifications page, 0 notification(s) |
| 18 | 18-agent2-bell-phone.png | /notifications | Sana Agent (agent): phone: Notifications page, 0 notification(s) |
| 19 | 19-viewer-bell.png | /notifications | Vik Viewer (viewer): Notifications page, 0 notification(s) |
| 20 | 20-viewer-bell-phone.png | /notifications | Vik Viewer (viewer): phone: Notifications page, 0 notification(s) |

Uncaught page errors: 0
