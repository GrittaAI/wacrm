Data API delay per call: 50 ms; app server delay per page request: 300 ms

| Click | Address changed (ms) | Screen appears (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | - | 3543 | 15 | 1 | 64 | 0 |  | 0 | - |  |
| Click /inbox | 76 | 99 | 427 | 6 | 1 | 24 | 252 | /api/data | 1410 | 424 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Click /enquiries | 40 | 51 | 532 | 5 | 0 | 20 | 227 | /api/data | 1123 | 512 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Click /contacts | 65 | 79 | 607 | 5 | 0 | 20 | 235 | /api/data | 1141 | 553 | div.skeleton-shimmer.size-4.rounded in main |
| Click /clients | 57 | 67 | 542 | 4 | 0 | 16 | 223 | /api/data | 886 | 520 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /check-ins | 55 | 59 | 530 | 4 | 0 | 16 | 222 | /api/data | 882 | 509 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /broadcasts | 51 | 58 | 321 | 2 | 0 | 8 | 223 | /api/data | 446 | 285 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /automations | 59 | 66 | 331 | 2 | 0 | 8 | 227 | /api/data | 451 | 297 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /notifications | 55 | 61 | 326 | 2 | 0 | 8 | 229 | /api/data | 454 | 294 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /settings | 57 | 67 | 807 | 9 | 0 | 56 | 720 | /api/account/invitations | 4496 | 800 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Click /dashboard | 59 | 69 | 765 | 8 | 0 | 40 | 650 | /api/whatsapp/health | 2775 | 722 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Again: /inbox | 54 | 66 | 351 | 6 | 0 | 24 | 256 | /api/data | 1465 | 330 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Again: /enquiries | 31 | 36 | 507 | 5 | 0 | 20 | 224 | /api/data | 1105 | 487 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Again: /contacts | 52 | 60 | 579 | 5 | 0 | 20 | 236 | /api/data | 1130 | 527 | div.skeleton-shimmer.size-4.rounded in main |
| Again: /clients | 51 | 59 | 533 | 4 | 0 | 16 | 229 | /api/data | 895 | 513 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /check-ins | 44 | 48 | 515 | 4 | 0 | 16 | 221 | /api/data | 878 | 497 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /broadcasts | 59 | 62 | 324 | 2 | 0 | 8 | 223 | /api/data | 443 | 289 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /automations | 56 | 61 | 325 | 2 | 0 | 8 | 227 | /api/data | 451 | 292 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /notifications | 61 | 65 | 326 | 2 | 0 | 8 | 225 | /api/data | 448 | 293 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /settings | 44 | 50 | 733 | 9 | 0 | 56 | 647 | /api/account/members | 3862 | 704 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Again: /dashboard | 56 | 68 | 778 | 8 | 0 | 40 | 655 | /api/whatsapp/health | 2787 | 729 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Open a chat in Inbox | - | 65 | 727 | 8 | 1 | 40 | 645 | /api/ai/config | 2874 | 718 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open another chat | - | 31 | 484 | 7 | 1 | 28 | 442 | /api/data | 1980 | 482 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open a contact | - | - | 536 | 7 | 0 | 28 | 446 | /api/data | 1878 | 499 | div.skeleton-shimmer.size-12.rounded-full in div |
| Reload Dashboard | - | - | 3042 | 15 | 30 | 64 | 661 | /api/whatsapp/health | 5618 | 3008 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 195,
    "htmlKb": 53,
    "firstPaintMs": 848,
    "domReadyMs": 585,
    "jsFiles": 52,
    "jsKb": 1562,
    "jsUnzippedKb": 2656,
    "cssKb": 28,
    "settledMs": 3543,
    "apiRequests": 15,
    "dbCalls": 64
  }
}
```
