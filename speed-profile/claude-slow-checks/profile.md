Data API delay per call: 50 ms; app server delay per page request: 300 ms

| Click | Address changed (ms) | Screen appears (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | - | 3270 | 15 | 1 | 64 | 0 |  | 0 | - |  |
| Click /inbox | 69 | 86 | 458 | 6 | 1 | 24 | 243 | /api/data | 1384 | 407 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Click /enquiries | 32 | 41 | 511 | 5 | 0 | 20 | 221 | /api/data | 1091 | 485 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Click /contacts | 53 | 63 | 536 | 5 | 0 | 20 | 226 | /api/data | 1100 | 516 | div.skeleton-shimmer.size-4.rounded in main |
| Click /clients | 56 | 64 | 533 | 4 | 0 | 16 | 221 | /api/data | 876 | 509 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /check-ins | 48 | 52 | 516 | 4 | 0 | 16 | 217 | /api/data | 863 | 490 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /broadcasts | 45 | 50 | 308 | 2 | 0 | 8 | 219 | /api/data | 437 | 272 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /automations | 50 | 55 | 316 | 2 | 0 | 8 | 224 | /api/data | 443 | 282 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /notifications | 48 | 53 | 315 | 2 | 0 | 8 | 223 | /api/data | 443 | 280 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /settings | 49 | 56 | 573 | 9 | 0 | 56 | 503 | /api/data | 3783 | 570 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Click /dashboard | 57 | 65 | 564 | 8 | 0 | 40 | 442 | /api/data | 2480 | 516 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Again: /inbox | 54 | 64 | 333 | 6 | 0 | 24 | 233 | /api/data | 1356 | 301 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Again: /enquiries | 37 | 42 | 509 | 5 | 0 | 20 | 222 | /api/data | 1085 | 484 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Again: /contacts | 44 | 50 | 523 | 5 | 0 | 20 | 224 | /api/data | 1098 | 500 | div.skeleton-shimmer.size-4.rounded in main |
| Again: /clients | 49 | 55 | 521 | 4 | 0 | 16 | 219 | /api/data | 865 | 494 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /check-ins | 43 | 45 | 512 | 4 | 0 | 16 | 217 | /api/data | 865 | 482 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /broadcasts | 42 | 46 | 305 | 2 | 0 | 8 | 218 | /api/data | 435 | 267 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /automations | 44 | 48 | 310 | 3 | 0 | 12 | 216 | /api/data | 644 | 279 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /notifications | 48 | 50 | 311 | 2 | 0 | 8 | 218 | /api/data | 435 | 271 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /settings | 50 | 55 | 522 | 9 | 0 | 56 | 453 | /api/data | 3359 | 515 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Again: /dashboard | 52 | 61 | 526 | 8 | 0 | 40 | 444 | /api/data | 2502 | 510 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Open a chat in Inbox | - | 76 | 573 | 8 | 1 | 40 | 451 | /api/data | 2640 | 536 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open another chat | - | 37 | 516 | 7 | 1 | 28 | 428 | /api/data | 1849 | 472 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open a contact | - | - | 520 | 7 | 0 | 28 | 431 | /api/data | 1806 | 481 | div.skeleton-shimmer.size-12.rounded-full in div |
| Reload Dashboard | - | - | 2878 | 15 | 30 | 64 | 616 | /api/data | 5170 | 2872 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 148,
    "htmlKb": 53,
    "firstPaintMs": 724,
    "domReadyMs": 487,
    "jsFiles": 52,
    "jsKb": 1562,
    "jsUnzippedKb": 2656,
    "cssKb": 28,
    "settledMs": 3270,
    "apiRequests": 15,
    "dbCalls": 64
  }
}
```
