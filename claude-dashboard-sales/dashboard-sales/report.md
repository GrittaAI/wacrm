# Dashboard Sales row: browser test

## Checks
- While loading, the Sales row shows five shimmer tiles and no loading text
- Owner, 7 days: leads 3, closed 2 (₹26,998 won), open deals 6 (4 new), calls 2
- Owner, 30 days: leads 5, closed 3, pipeline ₹36,998 (+₹36,998 added), open deals 6 (6 new), calls 2
- Leads and Calls booked open the Enquiries board; Closed deals, Pipeline value and Open deals open Pipelines
- Agent, 7 days: leads 1, closed 0, pipeline ₹0, open deals 1, calls 0 (only the enquiry from their own chat)
- Viewer, 7 days: same numbers as the owner
- Phone (390x844): two tiles a row, Calls booked spans both, no numbers cut short, nothing to tap under 44x44, no sideways scroll
- No uncaught page errors in any of the runs above

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-loading.png | /dashboard?range=1 | Asha Owner (owner): Sales row shimmers in the shape of its five tiles while the numbers load |
| 2 | 02-owner-7-days.png | /dashboard?range=7 | Asha Owner (owner): 7 days: 3 leads, 2 closed (₹26,998), pipeline ₹36,998, 6 open, 2 calls |
| 3 | 03-owner-30-days.png | /dashboard?range=30 | Asha Owner (owner): 30 days: 5 leads, 3 closed, pipeline ₹36,998 (all added this month), 6 open, 2 calls |
| 4 | 04-owner-leads-opens-enquiries.png | /enquiries | Asha Owner (owner): Tapping Leads opens the Enquiries board |
| 5 | 05-owner-light.png | /dashboard?range=7 | Asha Owner (owner): Sales row in light mode, 7 days |
| 6 | 06-agent-7-days.png | /dashboard?range=7 | Ravi Agent (agent): Agent, 7 days: only Riya (their chat): 1 lead, 1 open deal |
| 7 | 07-viewer-7-days.png | /dashboard?range=7 | Vik Viewer (viewer): Viewer, 7 days: same numbers as the owner |
| 8 | 08-owner-phone.png | /dashboard?range=7 | Asha Owner (owner): Phone: two tiles a row, Calls booked across the bottom; every tile at least 44x44 |
| 9 | 09-owner-phone-full.png | /dashboard?range=7 | Asha Owner (owner): Phone: the whole Dashboard |
| 10 | 10-viewer-phone-light.png | /dashboard?range=1 | Vik Viewer (viewer): Viewer on a phone, light mode, Today |

Uncaught page errors: 0
