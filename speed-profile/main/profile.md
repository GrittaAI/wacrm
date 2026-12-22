Data API delay per call: 50 ms; app server delay per page request: 300 ms

| Click | Address changed (ms) | Screen appears (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | - | 3898 | 15 | 1 | 96 | 0 |  | 0 | - |  |
| Click /inbox | 93 | 115 | 862 | 7 | 1 | 42 | 350 | /api/data | 2378 | 811 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Click /enquiries | 37 | 48 | 738 | 5 | 0 | 30 | 333 | /api/data | 1656 | 720 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Click /contacts | 63 | 77 | 1130 | 6 | 0 | 36 | 337 | /api/data | 1988 | 1090 | div.skeleton-shimmer.size-4.rounded in main |
| Click /clients | 52 | 63 | 745 | 4 | 0 | 24 | 328 | /api/data | 1303 | 725 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /check-ins | 48 | 52 | 729 | 4 | 0 | 24 | 330 | /api/data | 1315 | 714 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /broadcasts | 46 | 54 | 422 | 2 | 0 | 12 | 327 | /api/data | 653 | 387 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /automations | 49 | 56 | 424 | 2 | 0 | 12 | 328 | /api/data | 655 | 389 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /notifications | 53 | 62 | 431 | 2 | 0 | 12 | 328 | /api/data | 655 | 394 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /settings | 50 | 60 | 1109 | 9 | 0 | 84 | 1028 | /api/account/invitations | 6213 | 1102 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Click /dashboard | 52 | 62 | 1035 | 8 | 0 | 60 | 966 | /api/whatsapp/health | 4102 | 1032 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Again: /inbox | 46 | 59 | 793 | 7 | 0 | 42 | 347 | /api/data | 2358 | 740 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Again: /enquiries | 30 | 36 | 715 | 5 | 0 | 30 | 329 | /api/data | 1637 | 697 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Again: /contacts | 47 | 54 | 1103 | 6 | 0 | 36 | 339 | /api/data | 1982 | 1056 | div.skeleton-shimmer.size-4.rounded in main |
| Again: /clients | 56 | 63 | 1172 | 5 | 0 | 30 | 331 | /api/data | 1645 | 1130 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /check-ins | 47 | 49 | 729 | 4 | 0 | 24 | 328 | /api/data | 1302 | 708 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /broadcasts | 46 | 51 | 416 | 2 | 0 | 12 | 326 | /api/data | 651 | 381 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /automations | 43 | 49 | 415 | 2 | 0 | 12 | 325 | /api/data | 650 | 378 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /notifications | 58 | 62 | 427 | 2 | 0 | 12 | 326 | /api/data | 652 | 391 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /settings | 45 | 52 | 1045 | 9 | 0 | 84 | 956 | /api/account/members | 5629 | 1014 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Again: /dashboard | 49 | 62 | 1093 | 8 | 0 | 60 | 974 | /api/whatsapp/health | 4097 | 1040 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Open a chat in Inbox | - | 71 | 1099 | 8 | 1 | 60 | 973 | /api/ai/config | 4212 | 1052 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open another chat | - | 47 | 719 | 7 | 1 | 42 | 643 | /api/data | 2774 | 700 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open a contact | - | - | 761 | 7 | 0 | 42 | 651 | /api/data | 2719 | 719 | div.skeleton-shimmer.size-12.rounded-full in div |
| Reload Dashboard | - | - | 3271 | 15 | 32 | 96 | 986 | /api/whatsapp/health | 8520 | 3266 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 214,
    "htmlKb": 53,
    "firstPaintMs": 916,
    "domReadyMs": 639,
    "jsFiles": 52,
    "jsKb": 1562,
    "jsUnzippedKb": 2656,
    "cssKb": 28,
    "settledMs": 3898,
    "apiRequests": 15,
    "dbCalls": 96
  }
}
```
