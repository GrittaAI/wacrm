Data API delay per call: 50 ms

| Click | Address changed (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) |
|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | 2116 | 15 | 1 | 96 | 0 |  | 0 |
| Click /inbox | 81 | 841 | 7 | 2 | 42 | 339 | /api/data | 2301 |
| Click /enquiries | 47 | 1052 | 5 | 1 | 30 | 328 | /api/data | 1630 |
| Click /contacts | 52 | 1381 | 6 | 1 | 36 | 339 | /api/data | 1974 |
| Click /clients | 50 | 1054 | 4 | 1 | 24 | 328 | /api/data | 1301 |
| Click /check-ins | 60 | 1061 | 4 | 1 | 24 | 327 | /api/data | 1300 |
| Click /broadcasts | 58 | 699 | 2 | 1 | 12 | 328 | /api/data | 651 |
| Click /automations | 70 | 708 | 2 | 1 | 12 | 332 | /api/data | 657 |
| Click /notifications | 63 | 698 | 2 | 1 | 12 | 322 | /api/data | 644 |
| Click /settings | 59 | 1427 | 9 | 1 | 84 | 1037 | /api/account/invitations | 5870 |
| Click /dashboard | 47 | 1066 | 8 | 1 | 60 | 958 | /api/whatsapp/health | 4007 |
| Open a chat in Inbox | - | 1052 | 8 | 1 | 60 | 947 | /api/ai/config | 4035 |
| Open another chat | - | 726 | 7 | 1 | 42 | 646 | /api/data | 2802 |
| Open a contact | - | 707 | 7 | 0 | 42 | 648 | /api/data | 2665 |
| Reload Dashboard | - | 1316 | 15 | 30 | 96 | 958 | /api/whatsapp/health | 8039 |

```json
{
  "firstVisit": {
    "serverResponseMs": 260,
    "htmlKb": 52,
    "firstPaintMs": 604,
    "domReadyMs": 342,
    "jsFiles": 26,
    "jsKb": 490,
    "jsUnzippedKb": 1582,
    "cssKb": 28,
    "settledMs": 2116,
    "apiRequests": 15,
    "dbCalls": 96
  }
}
```
