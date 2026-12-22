Data API delay per call: 50 ms; app server delay per page request: 300 ms

| Click | Address changed (ms) | Screen appears (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | - | 3432 | 15 | 1 | 96 | 0 |  | 0 | - |  |
| Click /inbox | 78 | 91 | 1161 | 7 | 2 | 42 | 348 | /api/data | 2350 | 1119 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Click /enquiries | 40 | 45 | 1043 | 5 | 1 | 30 | 333 | /api/data | 1635 | 1017 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Click /contacts | 57 | 61 | 1418 | 6 | 1 | 36 | 336 | /api/data | 1978 | 1385 | div.skeleton-shimmer.size-4.rounded in main |
| Click /clients | 48 | 56 | 1049 | 4 | 1 | 24 | 325 | /api/data | 1296 | 1011 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /check-ins | 45 | 49 | 1035 | 4 | 1 | 24 | 330 | /api/data | 1313 | 1010 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /broadcasts | 41 | 44 | 722 | 2 | 1 | 12 | 325 | /api/data | 646 | 675 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /automations | 50 | 54 | 724 | 2 | 1 | 12 | 322 | /api/data | 644 | 679 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /notifications | 51 | 55 | 730 | 2 | 1 | 12 | 327 | /api/data | 651 | 682 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /settings | 53 | 58 | 1411 | 9 | 1 | 84 | 1003 | /api/account/invitations | 5673 | 1382 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Click /dashboard | 55 | 60 | 1336 | 8 | 1 | 60 | 954 | /api/whatsapp/health | 3616 | 1317 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Again: /inbox | 58 | 72 | 1053 | 7 | 1 | 42 | 342 | /api/data | 2316 | 1037 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Again: /enquiries | 34 | 39 | 1024 | 5 | 1 | 30 | 328 | /api/data | 1621 | 983 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Again: /contacts | 42 | 46 | 1349 | 6 | 1 | 39 | 334 | /api/data | 1949 | 1324 | div.skeleton-shimmer.size-4.rounded in main |
| Again: /clients | 43 | 51 | 1035 | 4 | 1 | 24 | 325 | /api/data | 1289 | 987 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /check-ins | 42 | 46 | 1028 | 4 | 1 | 24 | 323 | /api/data | 1286 | 1003 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /broadcasts | 57 | 60 | 685 | 2 | 1 | 12 | 326 | /api/data | 648 | 682 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /automations | 53 | 56 | 729 | 2 | 1 | 12 | 322 | /api/data | 644 | 676 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /notifications | 57 | 61 | 683 | 2 | 1 | 12 | 324 | /api/data | 648 | 679 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /settings | 56 | 59 | 1357 | 9 | 1 | 84 | 953 | /api/account/invitations | 5286 | 1315 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Again: /dashboard | 44 | 50 | 1326 | 8 | 1 | 60 | 957 | /api/whatsapp/health | 3665 | 1308 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Open a chat in Inbox | - | 42 | 1050 | 8 | 1 | 60 | 952 | /api/ai/config | 4023 | 1003 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open another chat | - | 44 | 705 | 7 | 1 | 42 | 648 | /api/data | 2774 | 698 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open a contact | - | - | 741 | 7 | 0 | 42 | 658 | /api/data | 2744 | 708 | div.skeleton-shimmer.size-12.rounded-full in div |
| Reload Dashboard | - | - | 3187 | 15 | 30 | 96 | 954 | /api/whatsapp/health | 7797 | 3185 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 173,
    "htmlKb": 52,
    "firstPaintMs": 784,
    "domReadyMs": 547,
    "jsFiles": 26,
    "jsKb": 490,
    "jsUnzippedKb": 1582,
    "cssKb": 28,
    "settledMs": 3432,
    "apiRequests": 15,
    "dbCalls": 96
  }
}
```
