Data API delay per call: 50 ms; app server delay per page request: 300 ms

| Click | Address changed (ms) | Screen appears (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | - | 3421 | 15 | 1 | 96 | 0 |  | 0 | - |  |
| Click /inbox | 63 | 80 | 757 | 7 | 1 | 42 | 338 | /api/data | 2308 | 742 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Click /enquiries | 36 | 44 | 716 | 5 | 0 | 30 | 328 | /api/data | 1617 | 698 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Click /contacts | 56 | 66 | 1060 | 6 | 0 | 36 | 331 | /api/data | 1928 | 1037 | div.skeleton-shimmer.size-4.rounded in main |
| Click /clients | 55 | 64 | 735 | 4 | 0 | 24 | 322 | /api/data | 1281 | 708 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /check-ins | 49 | 53 | 721 | 4 | 0 | 24 | 320 | /api/data | 1271 | 693 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /broadcasts | 56 | 61 | 422 | 2 | 0 | 12 | 319 | /api/data | 638 | 383 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /automations | 54 | 57 | 419 | 2 | 0 | 12 | 320 | /api/data | 635 | 380 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /notifications | 48 | 52 | 414 | 2 | 0 | 12 | 320 | /api/data | 637 | 376 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /settings | 54 | 61 | 1088 | 9 | 0 | 84 | 985 | /api/account/invitations | 5849 | 1052 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Click /dashboard | 47 | 54 | 1051 | 8 | 0 | 60 | 956 | /api/whatsapp/health | 3893 | 1013 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Again: /inbox | 55 | 67 | 749 | 7 | 0 | 42 | 346 | /api/data | 2327 | 740 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Again: /enquiries | 40 | 44 | 714 | 5 | 0 | 30 | 325 | /api/data | 1596 | 689 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Again: /contacts | 45 | 51 | 1030 | 6 | 0 | 36 | 331 | /api/data | 1919 | 1012 | div.skeleton-shimmer.size-4.rounded in main |
| Again: /clients | 49 | 55 | 724 | 4 | 0 | 24 | 321 | /api/data | 1269 | 691 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /check-ins | 43 | 46 | 714 | 4 | 0 | 24 | 325 | /api/data | 1272 | 692 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Again: /broadcasts | 49 | 53 | 414 | 2 | 0 | 12 | 320 | /api/data | 639 | 375 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /automations | 54 | 57 | 417 | 2 | 0 | 12 | 319 | /api/data | 636 | 378 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /notifications | 52 | 55 | 414 | 2 | 0 | 12 | 321 | /api/data | 636 | 379 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Again: /settings | 57 | 62 | 1038 | 9 | 0 | 84 | 942 | /api/account/invitations | 5484 | 1010 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Again: /dashboard | 51 | 61 | 1032 | 8 | 0 | 60 | 947 | /api/whatsapp/health | 3904 | 1011 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Open a chat in Inbox | - | 133 | 1120 | 8 | 1 | 60 | 943 | /api/ai/config | 4025 | 1084 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open another chat | - | 39 | 728 | 7 | 1 | 42 | 636 | /api/data | 2689 | 679 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open a contact | - | - | 722 | 7 | 0 | 42 | 633 | /api/data | 2650 | 678 | div.skeleton-shimmer.size-12.rounded-full in div |
| Reload Dashboard | - | - | 3100 | 15 | 30 | 96 | 953 | /api/whatsapp/health | 7818 | 3055 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 143,
    "htmlKb": 53,
    "firstPaintMs": 708,
    "domReadyMs": 484,
    "jsFiles": 52,
    "jsKb": 1562,
    "jsUnzippedKb": 2656,
    "cssKb": 28,
    "settledMs": 3421,
    "apiRequests": 15,
    "dbCalls": 96
  }
}
```
