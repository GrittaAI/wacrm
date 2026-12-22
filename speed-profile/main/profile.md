Data API delay per call: 50 ms

| Click | Address changed (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) |
|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | 1644 | 15 | 1 | 96 | 0 |  | 0 |
| Click /inbox | 128 | 832 | 7 | 1 | 42 | 341 | /api/data | 2288 |
| Click /enquiries | 59 | 749 | 5 | 1 | 30 | 330 | /api/data | 1625 |
| Click /contacts | 72 | 1124 | 6 | 1 | 36 | 333 | /api/data | 1958 |
| Click /clients | 63 | 751 | 4 | 1 | 24 | 328 | /api/data | 1296 |
| Click /check-ins | 55 | 738 | 4 | 1 | 24 | 324 | /api/data | 1294 |
| Click /broadcasts | 66 | 435 | 2 | 1 | 12 | 323 | /api/data | 643 |
| Click /automations | 67 | 437 | 2 | 1 | 12 | 323 | /api/data | 644 |
| Click /notifications | 60 | 428 | 2 | 1 | 12 | 324 | /api/data | 645 |
| Click /settings | 124 | 1187 | 9 | 1 | 84 | 1012 | /api/account/invitations | 6157 |
| Click /dashboard | 44 | 1049 | 8 | 1 | 60 | 954 | /api/whatsapp/health | 3938 |
| Open a chat in Inbox | - | 1029 | 8 | 1 | 60 | 940 | /api/ai/config | 4150 |
| Open another chat | - | 713 | 7 | 1 | 42 | 637 | /api/data | 2711 |
| Open a contact | - | 715 | 7 | 0 | 42 | 648 | /api/data | 2714 |
| Reload Dashboard | - | 1251 | 15 | 30 | 97 | 963 | /api/whatsapp/health | 6295 |

```json
{
  "firstVisit": {
    "serverResponseMs": 267,
    "htmlKb": 51,
    "firstPaintMs": 340,
    "domReadyMs": 334,
    "jsFiles": 25,
    "jsKb": 485,
    "jsUnzippedKb": 1571,
    "cssKb": 27,
    "settledMs": 1644,
    "apiRequests": 15,
    "dbCalls": 96
  }
}
```
