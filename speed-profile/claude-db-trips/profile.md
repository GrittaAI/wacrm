Data API delay per call: 50 ms; app server delay per page request: 300 ms

| Click | Address changed (ms) | Screen appears (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | - | 3375 | 15 | 1 | 64 | 0 |  | 0 | - |  |
| Click /inbox | 91 | 114 | 499 | 6 | 1 | 24 | 242 | /api/data | 1402 | 447 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Click /enquiries | 35 | 47 | 524 | 5 | 0 | 20 | 227 | /api/data | 1116 | 506 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Click /contacts | 60 | 75 | 603 | 5 | 0 | 20 | 237 | /api/data | 1140 | 552 | div.skeleton-shimmer.size-4.rounded in main |
| Click /clients | 62 | 72 | 546 | 4 | 0 | 16 | 222 | /api/data | 883 | 524 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /check-ins | 57 | 62 | 533 | 4 | 0 | 16 | 221 | /api/data | 878 | 510 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /broadcasts | 55 | 61 | 324 | 2 | 0 | 8 | 220 | /api/data | 439 | 285 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /automations | 57 | 64 | 330 | 2 | 0 | 8 | 226 | /api/data | 451 | 296 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /notifications | 54 | 61 | 322 | 2 | 0 | 8 | 224 | /api/data | 443 | 290 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /settings | 62 | 73 | 858 | 9 | 0 | 56 | 719 | /api/account/invitations | 4462 | 804 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Click /dashboard | 48 | 59 | 714 | 8 | 0 | 40 | 649 | /api/whatsapp/health | 2816 | 711 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Again: /inbox | 48 | 62 | 338 | 6 | 0 | 24 | 249 | /api/data | 1394 | 320 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Again: /enquiries | 42 | 47 | 517 | 5 | 0 | 20 | 224 | /api/data | 1101 | 495 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Again: /contacts | 56 | 64 | 545 | 5 | 0 | 20 | 233 | /api/data | 1124 | 528 | div.skeleton-shimmer.size-4.rounded in main |
| Again: /clients | 57 | 64 | 535 | 4 | 0 | 16 | 224 | /api/data | 886 | 511 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /check-ins | 51 | 54 | 521 | 4 | 0 | 16 | 219 | /api/data | 873 | 498 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /broadcasts | 44 | 49 | 310 | 2 | 0 | 8 | 218 | /api/data | 436 | 271 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /automations | 50 | 56 | 318 | 2 | 0 | 8 | 223 | /api/data | 443 | 283 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /notifications | 46 | 52 | 312 | 2 | 0 | 8 | 219 | /api/data | 438 | 274 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /settings | 50 | 56 | 735 | 9 | 0 | 56 | 651 | /api/account/members | 3836 | 715 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Again: /dashboard | 45 | 58 | 719 | 8 | 0 | 40 | 646 | /api/whatsapp/health | 2838 | 708 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Open a chat in Inbox | - | 52 | 719 | 8 | 1 | 40 | 657 | /api/ai/config | 2930 | 717 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open another chat | - | 34 | 504 | 7 | 1 | 28 | 443 | /api/data | 1987 | 485 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open a contact | - | - | 542 | 7 | 0 | 28 | 447 | /api/data | 1901 | 502 | div.skeleton-shimmer.size-12.rounded-full in div |
| Reload Dashboard | - | - | 2984 | 15 | 30 | 64 | 658 | /api/whatsapp/health | 5676 | 2979 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 210,
    "htmlKb": 53,
    "firstPaintMs": 876,
    "domReadyMs": 600,
    "jsFiles": 52,
    "jsKb": 1562,
    "jsUnzippedKb": 2656,
    "cssKb": 28,
    "settledMs": 3375,
    "apiRequests": 15,
    "dbCalls": 64
  }
}
```
