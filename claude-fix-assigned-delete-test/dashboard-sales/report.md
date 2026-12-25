# Dashboard Sales row: browser test

## Checks
- While loading, the Sales row shows five shimmer tiles and no loading text
- Owner, Today: leads 2, closed 1 (₹11,999 won), pipeline ₹36,998 (+₹11,999 added), open deals 6 (3 new), calls 2
- The row sits under the messaging tiles and above the KPI tiles; five tiles in one row on a laptop; hand cursor on each
- Owner, 7 days: leads 3, closed 2 (₹26,998 won), open deals 6 (4 new), calls 2
- Owner, 30 days: leads 5, closed 3, pipeline ₹36,998 (+₹36,998 added), open deals 6 (6 new), calls 2
- Tapping Leads opens Boards on the Opportunity tab (Riya shown), and tapping Open deals opens Boards with the Coaching packages tab
- Agent, 7 days: leads 1, closed 0, pipeline ₹0, open deals 1, calls 0 (only the enquiry from their own chat)
- Viewer, 7 days: same numbers as the owner
- Phone (390x844): two tiles a row, Calls booked spans both, no numbers cut short, nothing to tap under 44x44, no sideways scroll
- No uncaught page errors in any of the runs above

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-loading.png | /dashboard?range=1 | Asha Owner (owner): Sales row shimmers in the shape of its five tiles while the numbers load |
| 2 | 02-owner-today.png | /dashboard?range=1 | Asha Owner (owner): Today: 2 leads, 1 closed deal (₹11,999), ₹36,998 pipeline, 6 open deals, 2 calls booked |
| 3 | 03-owner-7-days.png | /dashboard?range=7 | Asha Owner (owner): 7 days: 3 leads, 2 closed (₹26,998), pipeline ₹36,998, 6 open, 2 calls |
| 4 | 04-owner-30-days.png | /dashboard?range=30 | Asha Owner (owner): 30 days: 5 leads, 3 closed, pipeline ₹36,998 (all added this month), 6 open, 2 calls |
| 5 | 05-owner-leads-opens-enquiries.png | /boards | Asha Owner (owner): Tapping Leads opens Boards on the Opportunity tab |
| 6 | 06-owner-light.png | /dashboard?range=7 | Asha Owner (owner): Sales row in light mode, 7 days |
| 7 | 07-agent-7-days.png | /dashboard?range=7 | Ravi Agent (agent): Agent, 7 days: only Riya (their chat): 1 lead, 1 open deal |
| 8 | 08-viewer-7-days.png | /dashboard?range=7 | Vik Viewer (viewer): Viewer, 7 days: same numbers as the owner |
| 9 | 09-owner-phone.png | /dashboard?range=7 | Asha Owner (owner): Phone: two tiles a row, Calls booked across the bottom; every tile at least 44x44 |
| 10 | 10-owner-phone-full.png | /dashboard?range=7 | Asha Owner (owner): Phone: the whole Dashboard |
| 11 | 11-viewer-phone-light.png | /dashboard?range=1 | Vik Viewer (viewer): Viewer on a phone, light mode, Today |

Uncaught page errors: 0
