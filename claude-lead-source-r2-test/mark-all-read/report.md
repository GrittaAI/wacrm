# Mark all as read: browser test

## Checks
- Owner (computer): 3 unread, badge 3, Mark all as read shows the hand cursor
- Owner (computer): after the click no unread dots, no badge, no error message; database has 0 unread
- Owner (computer): still read after a reload
- Owner's Mark all as read left the agent's 3 unread notifications alone
- Agent (phone): 3 unread
- Agent (phone): tapping one notification opens the chat and marks only that one read
- Agent (phone): button is 44px tall; after the tap no unread dots, no error; database has 0 unread
- Agent (phone): still read after a reload, and no badge in the menu
- No data request was refused and no page error was thrown

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-before.png | /notifications | Owner: 3 unread notifications, menu badge shows 3, Mark all as read enabled |
| 2 | 02-owner-after-click.png | /notifications | Owner: after Mark all as read, no unread dots, no badge, no error |
| 3 | 03-owner-after-reload.png | /notifications | Owner: after a reload, everything is still read |
| 4 | 04-agent-phone-before.png | /notifications | Agent on a phone: 3 unread notifications |
| 5 | 05-agent-phone-one-read.png | /notifications | Agent: tapped Pooja Iyer, opened the chat; back on Notifications, 2 left unread |
| 6 | 06-agent-phone-menu-badge.png | /notifications | Agent: the menu shows 2 unread on Notifications |
| 7 | 07-agent-phone-after-tap.png | /notifications | Agent: after tapping Mark all as read, nothing unread, no error |
| 8 | 08-agent-phone-after-reload.png | /notifications | Agent: after a reload, still all read and no badge in the menu |

Refused data requests: 0

Uncaught page errors: 0
