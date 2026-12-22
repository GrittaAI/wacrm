Data API delay per call: 50 ms; app server delay per page request: 300 ms

| Click | Address changed (ms) | Screen appears (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | - | 3793 | 15 | 1 | 64 | 0 |  | 0 | - |  |
| Click /inbox | 82 | 107 | 660 | 7 | 1 | 28 | 251 | /api/data | 1648 | 623 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Click /enquiries | 39 | 50 | 528 | 5 | 0 | 20 | 237 | /api/data | 1142 | 521 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Click /contacts | 60 | 74 | 817 | 6 | 0 | 24 | 242 | /api/data | 1378 | 777 | div.skeleton-shimmer.size-4.rounded in main |
| Click /clients | 59 | 71 | 547 | 4 | 0 | 16 | 226 | /api/data | 898 | 529 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /check-ins | 54 | 59 | 533 | 4 | 0 | 16 | 229 | /api/data | 896 | 517 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /broadcasts | 46 | 53 | 315 | 2 | 0 | 8 | 223 | /api/data | 446 | 279 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /automations | 56 | 60 | 325 | 2 | 0 | 8 | 226 | /api/data | 451 | 290 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /notifications | 53 | 59 | 323 | 2 | 0 | 8 | 225 | /api/data | 449 | 289 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /settings | 56 | 67 | 803 | 9 | 0 | 56 | 713 | /api/account/invitations | 4453 | 791 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Click /dashboard | 48 | 59 | 754 | 8 | 0 | 40 | 655 | /api/whatsapp/health | 2828 | 717 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Again: /inbox | 52 | 65 | 553 | 7 | 0 | 28 | 252 | /api/data | 1662 | 546 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Again: /enquiries | 44 | 50 | 526 | 5 | 0 | 20 | 226 | /api/data | 1119 | 508 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Again: /contacts | 47 | 54 | 789 | 6 | 0 | 24 | 243 | /api/data | 1365 | 742 | div.skeleton-shimmer.size-4.rounded in main |
| Again: /clients | 51 | 59 | 530 | 4 | 0 | 16 | 225 | /api/data | 889 | 512 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /check-ins | 51 | 53 | 523 | 4 | 0 | 16 | 221 | /api/data | 880 | 501 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /broadcasts | 56 | 61 | 324 | 2 | 0 | 9 | 231 | /api/data | 458 | 297 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /automations | 46 | 51 | 313 | 2 | 0 | 8 | 227 | /api/data | 453 | 282 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /notifications | 61 | 65 | 328 | 2 | 0 | 8 | 226 | /api/data | 445 | 295 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /settings | 60 | 67 | 749 | 9 | 0 | 56 | 660 | /api/account/members | 3962 | 734 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Again: /dashboard | 56 | 69 | 780 | 8 | 0 | 40 | 668 | /api/whatsapp/health | 3136 | 741 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Open a chat in Inbox | - | 54 | 734 | 8 | 1 | 40 | 663 | /api/ai/config | 3008 | 725 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open another chat | - | 47 | 503 | 7 | 1 | 28 | 445 | /api/data | 1985 | 499 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open a contact | - | - | 555 | 7 | 0 | 28 | 455 | /api/data | 1934 | 520 | div.skeleton-shimmer.size-12.rounded-full in div |
| Reload Dashboard | - | - | 3034 | 15 | 30 | 64 | 670 | /api/whatsapp/health | 5782 | 3031 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 219,
    "htmlKb": 53,
    "firstPaintMs": 916,
    "domReadyMs": 579,
    "jsFiles": 52,
    "jsKb": 1562,
    "jsUnzippedKb": 2656,
    "cssKb": 28,
    "settledMs": 3793,
    "apiRequests": 15,
    "dbCalls": 64
  }
}
```
