Data API delay per call: 50 ms; app server delay per page request: 300 ms

| Click | Address changed (ms) | Screen appears (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | - | 3693 | 15 | 1 | 96 | 0 |  | 0 | - |  |
| Click /inbox | 79 | 101 | 858 | 7 | 1 | 42 | 366 | /api/data | 2418 | 811 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Click /enquiries | 42 | 51 | 789 | 5 | 0 | 30 | 360 | /api/data | 1660 | 749 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Click /contacts | 66 | 79 | 1128 | 6 | 0 | 36 | 335 | /api/data | 1977 | 1084 | div.skeleton-shimmer.size-4.rounded in main |
| Click /clients | 56 | 67 | 744 | 4 | 0 | 24 | 329 | /api/data | 1309 | 728 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /check-ins | 52 | 56 | 731 | 4 | 0 | 24 | 329 | /api/data | 1302 | 712 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /broadcasts | 50 | 54 | 438 | 2 | 0 | 12 | 332 | /api/data | 664 | 391 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /automations | 54 | 61 | 430 | 2 | 0 | 12 | 327 | /api/data | 653 | 391 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /notifications | 50 | 56 | 425 | 2 | 0 | 12 | 325 | /api/data | 650 | 385 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /settings | 51 | 62 | 1110 | 9 | 0 | 84 | 1006 | /api/account/invitations | 6071 | 1083 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Click /dashboard | 54 | 64 | 1057 | 8 | 0 | 60 | 957 | /api/whatsapp/health | 4016 | 1026 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Again: /inbox | 45 | 61 | 748 | 7 | 0 | 42 | 346 | /api/data | 2353 | 740 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Again: /enquiries | 41 | 46 | 723 | 5 | 0 | 30 | 329 | /api/data | 1634 | 705 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Again: /contacts | 49 | 56 | 1067 | 6 | 0 | 36 | 341 | /api/data | 1970 | 1051 | div.skeleton-shimmer.size-4.rounded in main |
| Again: /clients | 55 | 63 | 1210 | 5 | 0 | 30 | 331 | /api/data | 1632 | 1186 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /check-ins | 59 | 62 | 737 | 4 | 0 | 24 | 326 | /api/data | 1293 | 718 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /broadcasts | 52 | 57 | 420 | 2 | 0 | 12 | 324 | /api/data | 648 | 385 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /automations | 43 | 49 | 416 | 2 | 0 | 12 | 334 | /api/data | 659 | 386 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /notifications | 57 | 62 | 428 | 2 | 0 | 12 | 326 | /api/data | 652 | 392 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /settings | 60 | 66 | 1059 | 9 | 0 | 84 | 957 | /api/account/invitations | 5673 | 1031 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Again: /dashboard | 43 | 58 | 1052 | 8 | 0 | 60 | 962 | /api/whatsapp/health | 3989 | 1023 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Open a chat in Inbox | - | 54 | 1074 | 8 | 1 | 60 | 963 | /api/ai/config | 4150 | 1024 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open another chat | - | 47 | 710 | 7 | 1 | 42 | 649 | /api/data | 2787 | 703 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open a contact | - | - | 753 | 7 | 0 | 42 | 646 | /api/data | 2685 | 708 | div.skeleton-shimmer.size-12.rounded-full in div |
| Reload Dashboard | - | - | 3201 | 15 | 32 | 96 | 967 | /api/whatsapp/health | 8205 | 3180 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 189,
    "htmlKb": 52,
    "firstPaintMs": 844,
    "domReadyMs": 547,
    "jsFiles": 52,
    "jsKb": 1543,
    "jsUnzippedKb": 2636,
    "cssKb": 28,
    "settledMs": 3693,
    "apiRequests": 15,
    "dbCalls": 96
  }
}
```
