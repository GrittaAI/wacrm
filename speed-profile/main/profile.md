Data API delay per call: 50 ms; app server delay per page request: 300 ms

| Click | Address changed (ms) | Screen appears (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | - | 3674 | 15 | 1 | 64 | 0 |  | 0 | - |  |
| Click /inbox | 84 | 106 | 437 | 6 | 1 | 24 | 248 | /api/data | 1428 | 434 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Click /enquiries | 35 | 45 | 520 | 5 | 0 | 20 | 230 | /api/data | 1120 | 504 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Click /contacts | 61 | 75 | 599 | 5 | 0 | 20 | 231 | /api/data | 1121 | 546 | div.skeleton-shimmer.size-4.rounded in main |
| Click /clients | 45 | 55 | 527 | 4 | 0 | 16 | 222 | /api/data | 881 | 502 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /check-ins | 45 | 49 | 518 | 4 | 0 | 16 | 220 | /api/data | 879 | 497 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /broadcasts | 54 | 60 | 320 | 2 | 0 | 8 | 222 | /api/data | 441 | 287 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /automations | 44 | 53 | 317 | 2 | 0 | 8 | 228 | /api/data | 453 | 286 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /notifications | 54 | 60 | 322 | 2 | 0 | 8 | 224 | /api/data | 442 | 288 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /settings | 61 | 71 | 855 | 9 | 0 | 56 | 729 | /api/account/invitations | 4580 | 813 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Click /dashboard | 50 | 61 | 720 | 8 | 0 | 40 | 652 | /api/whatsapp/health | 2887 | 716 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Again: /inbox | 61 | 73 | 352 | 6 | 0 | 24 | 250 | /api/data | 1446 | 335 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Again: /enquiries | 34 | 39 | 508 | 5 | 0 | 20 | 228 | /api/data | 1108 | 493 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Again: /contacts | 52 | 60 | 552 | 5 | 0 | 20 | 235 | /api/data | 1123 | 525 | div.skeleton-shimmer.size-4.rounded in main |
| Again: /clients | 45 | 51 | 527 | 4 | 0 | 16 | 229 | /api/data | 888 | 506 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /check-ins | 44 | 48 | 518 | 4 | 0 | 16 | 221 | /api/data | 876 | 493 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /broadcasts | 55 | 60 | 321 | 2 | 0 | 8 | 222 | /api/data | 442 | 286 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /automations | 48 | 54 | 317 | 2 | 0 | 8 | 223 | /api/data | 445 | 281 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /notifications | 45 | 49 | 310 | 2 | 0 | 8 | 223 | /api/data | 443 | 276 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /settings | 48 | 56 | 734 | 9 | 0 | 56 | 648 | /api/account/members | 3838 | 713 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Again: /dashboard | 60 | 71 | 739 | 8 | 0 | 40 | 660 | /api/whatsapp/health | 2924 | 736 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Open a chat in Inbox | - | 63 | 741 | 8 | 1 | 40 | 656 | /api/ai/config | 2991 | 729 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open another chat | - | 33 | 487 | 7 | 1 | 28 | 442 | /api/data | 1976 | 484 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open a contact | - | - | 546 | 7 | 0 | 28 | 445 | /api/data | 1905 | 509 | div.skeleton-shimmer.size-12.rounded-full in div |
| Reload Dashboard | - | - | 3058 | 15 | 30 | 64 | 663 | /api/whatsapp/health | 5725 | 3020 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 196,
    "htmlKb": 53,
    "firstPaintMs": 856,
    "domReadyMs": 550,
    "jsFiles": 52,
    "jsKb": 1562,
    "jsUnzippedKb": 2656,
    "cssKb": 28,
    "settledMs": 3674,
    "apiRequests": 15,
    "dbCalls": 64
  }
}
```
