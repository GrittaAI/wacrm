Data API delay per call: 50 ms

| Click | Address changed (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | 2004 | 15 | 1 | 96 | 0 |  | 0 | - |  |
| Click /inbox | 72 | 1084 | 7 | 2 | 42 | 339 | /api/data | 2261 | 1058 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Click /enquiries | 43 | 1041 | 5 | 1 | 30 | 324 | /api/data | 1611 | 994 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Click /contacts | 50 | 1362 | 6 | 1 | 36 | 333 | /api/data | 1958 | 1335 | div.skeleton-shimmer.size-4.rounded in main |
| Click /clients | 61 | 1065 | 4 | 1 | 24 | 325 | /api/data | 1294 | 1015 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /check-ins | 58 | 1064 | 4 | 1 | 24 | 332 | /api/data | 1311 | 1014 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /broadcasts | 58 | 697 | 2 | 1 | 12 | 322 | /api/data | 644 | 683 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /automations | 58 | 692 | 2 | 1 | 12 | 323 | /api/data | 645 | 683 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /notifications | 48 | 682 | 2 | 1 | 12 | 322 | /api/data | 640 | 671 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /settings | 60 | 1426 | 9 | 1 | 84 | 1016 | /api/account/invitations | 5744 | 1385 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Click /dashboard | 46 | 1037 | 8 | 1 | 60 | 954 | /api/whatsapp/health | 3983 | 1016 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Open a chat in Inbox | - | 1043 | 8 | 1 | 60 | 952 | /api/ai/config | 4019 | 1009 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open another chat | - | 710 | 7 | 1 | 42 | 643 | /api/data | 2754 | 691 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open a contact | - | 712 | 7 | 0 | 42 | 645 | /api/data | 2675 | 706 | div.skeleton-shimmer.size-12.rounded-full in div |
| Reload Dashboard | - | 1286 | 15 | 30 | 96 | 974 | /api/data | 8109 | 1240 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 220,
    "htmlKb": 52,
    "firstPaintMs": 492,
    "domReadyMs": 293,
    "jsFiles": 26,
    "jsKb": 490,
    "jsUnzippedKb": 1582,
    "cssKb": 28,
    "settledMs": 2004,
    "apiRequests": 15,
    "dbCalls": 96
  }
}
```
