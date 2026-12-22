Data API delay per call: 50 ms; app server delay per page request: 300 ms

| Click | Address changed (ms) | Screen appears (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | - | 3808 | 15 | 1 | 96 | 0 |  | 0 | - |  |
| Click /inbox | 83 | 105 | 797 | 7 | 1 | 42 | 349 | /api/data | 2360 | 789 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Click /enquiries | 46 | 60 | 749 | 5 | 0 | 30 | 330 | /api/data | 1639 | 731 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Click /contacts | 62 | 77 | 1125 | 6 | 0 | 36 | 343 | /api/data | 1981 | 1081 | div.skeleton-shimmer.size-4.rounded in main |
| Click /clients | 61 | 71 | 749 | 4 | 0 | 24 | 329 | /api/data | 1302 | 732 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /check-ins | 59 | 64 | 737 | 4 | 0 | 24 | 326 | /api/data | 1291 | 715 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /broadcasts | 75 | 80 | 448 | 2 | 0 | 12 | 327 | /api/data | 653 | 411 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /automations | 56 | 64 | 429 | 2 | 0 | 12 | 326 | /api/data | 652 | 394 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /notifications | 58 | 65 | 432 | 2 | 0 | 12 | 325 | /api/data | 647 | 394 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /settings | 62 | 72 | 1117 | 9 | 0 | 84 | 1019 | /api/account/invitations | 6147 | 1106 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Click /dashboard | 59 | 71 | 1034 | 8 | 0 | 60 | 959 | /api/whatsapp/health | 4068 | 1033 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Again: /inbox | 60 | 73 | 756 | 7 | 0 | 42 | 345 | /api/data | 2323 | 747 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Again: /enquiries | 36 | 41 | 718 | 5 | 0 | 30 | 328 | /api/data | 1626 | 697 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Again: /contacts | 52 | 60 | 1069 | 6 | 0 | 36 | 338 | /api/data | 1963 | 1051 | div.skeleton-shimmer.size-4.rounded in main |
| Again: /clients | 52 | 61 | 1309 | 5 | 0 | 30 | 331 | /api/data | 1636 | 1298 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /check-ins | 56 | 60 | 733 | 4 | 0 | 24 | 322 | /api/data | 1286 | 708 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /broadcasts | 57 | 62 | 426 | 2 | 0 | 12 | 324 | /api/data | 646 | 390 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /automations | 48 | 55 | 418 | 2 | 0 | 12 | 326 | /api/data | 652 | 384 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /notifications | 44 | 49 | 413 | 2 | 0 | 12 | 325 | /api/data | 648 | 377 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /settings | 51 | 58 | 1047 | 9 | 0 | 84 | 953 | /api/account/members | 5584 | 1018 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Again: /dashboard | 59 | 71 | 1078 | 8 | 0 | 60 | 963 | /api/whatsapp/health | 4045 | 1039 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Open a chat in Inbox | - | 62 | 1081 | 8 | 1 | 60 | 961 | /api/ai/config | 4192 | 1031 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open another chat | - | 46 | 740 | 7 | 1 | 42 | 641 | /api/data | 2764 | 695 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open a contact | - | - | 750 | 7 | 0 | 42 | 655 | /api/data | 2740 | 711 | div.skeleton-shimmer.size-12.rounded-full in div |
| Reload Dashboard | - | - | 3233 | 15 | 32 | 96 | 967 | /api/whatsapp/health | 8109 | 3188 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 212,
    "htmlKb": 53,
    "firstPaintMs": 900,
    "domReadyMs": 629,
    "jsFiles": 52,
    "jsKb": 1562,
    "jsUnzippedKb": 2656,
    "cssKb": 28,
    "settledMs": 3808,
    "apiRequests": 15,
    "dbCalls": 96
  }
}
```
