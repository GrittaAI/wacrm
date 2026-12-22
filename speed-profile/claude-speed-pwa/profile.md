Data API delay per call: 50 ms

| Click | Address changed (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | 1901 | 15 | 1 | 96 | 0 |  | 0 | - |  |
| Click /inbox | 85 | 835 | 7 | 2 | 42 | 339 | /api/data | 2246 | 804 | div.skeleton-shimmer.size-10.shrink-0.rounded-full in main |
| Click /enquiries | 47 | 1042 | 5 | 1 | 30 | 326 | /api/data | 1604 | 995 | div.h-72.min-w-[240px].flex-1.skeleton-shimmer in main |
| Click /contacts | 57 | 1358 | 6 | 1 | 36 | 330 | /api/data | 1933 | 1329 | div.skeleton-shimmer.size-4.rounded in main |
| Click /clients | 46 | 729 | 4 | 1 | 24 | 320 | /api/data | 1270 | 705 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /check-ins | 51 | 1036 | 4 | 1 | 24 | 320 | /api/data | 1276 | 992 | div.h-16.skeleton-shimmer.rounded-xl.border in main |
| Click /broadcasts | 53 | 681 | 2 | 1 | 12 | 319 | /api/data | 636 | 670 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /automations | 69 | 442 | 2 | 1 | 12 | 321 | /api/data | 637 | 398 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /notifications | 55 | 686 | 2 | 1 | 12 | 320 | /api/data | 638 | 676 | div.skeleton-shimmer.rounded-md.h-7.w-44 in main |
| Click /settings | 53 | 1407 | 9 | 1 | 84 | 998 | /api/account/invitations | 5602 | 1360 | div.skeleton-shimmer.rounded-md.mt-0.5.h-3 in main |
| Click /dashboard | 46 | 1029 | 8 | 1 | 60 | 935 | /api/whatsapp/health | 3868 | 999 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |
| Open a chat in Inbox | - | 1036 | 8 | 1 | 60 | 935 | /api/ai/config | 3991 | 992 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open another chat | - | 688 | 7 | 1 | 42 | 634 | /api/data | 2736 | 679 | div.skeleton-shimmer.max-w-[75%].rounded-2xl.w-56 in main |
| Open a contact | - | 755 | 8 | 0 | 48 | 634 | /api/data | 3086 | 705 | div.skeleton-shimmer.size-12.rounded-full in div |
| Reload Dashboard | - | 1260 | 15 | 30 | 96 | 947 | /api/data | 7882 | 1224 | div.skeleton-shimmer.rounded-md.h-10.w-full in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 209,
    "htmlKb": 52,
    "firstPaintMs": 488,
    "domReadyMs": 271,
    "jsFiles": 26,
    "jsKb": 490,
    "jsUnzippedKb": 1582,
    "cssKb": 28,
    "settledMs": 1901,
    "apiRequests": 15,
    "dbCalls": 96
  }
}
```
