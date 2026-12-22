Data API delay per call: 50 ms

| Click | Address changed (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | 1695 | 15 | 1 | 96 | 0 |  | 0 | - |  |
| Click /inbox | 116 | 817 | 7 | 1 | 42 | 341 | /api/data | 2299 | 805 | div.h-5.w-5.animate-spin.rounded-full in main |
| Click /enquiries | 49 | 739 | 5 | 1 | 30 | 344 | /api/data | 1655 | 731 | div.h-72.min-w-[240px].flex-1.animate-pulse in main |
| Click /contacts | 78 | 1151 | 6 | 1 | 36 | 342 | /api/data | 1974 | 1077 | svg.[object.SVGAnimatedString] in main |
| Click /clients | 58 | 751 | 4 | 1 | 24 | 332 | /api/data | 1302 | 726 | div.h-16.animate-pulse.rounded-xl.border in main |
| Click /check-ins | 66 | 748 | 4 | 1 | 24 | 324 | /api/data | 1283 | 723 | div.h-16.animate-pulse.rounded-xl.border in main |
| Click /broadcasts | 64 | 432 | 2 | 1 | 12 | 324 | /api/data | 645 | 395 | svg.[object.SVGAnimatedString] in main |
| Click /automations | 61 | 431 | 2 | 1 | 12 | 322 | /api/data | 643 | 390 | svg.[object.SVGAnimatedString] in main |
| Click /notifications | 51 | 424 | 2 | 1 | 12 | 324 | /api/data | 646 | 384 | svg.[object.SVGAnimatedString] in main |
| Click /settings | 71 | 1131 | 9 | 1 | 84 | 1034 | /api/account/invitations | 6095 | 1128 | svg.[object.SVGAnimatedString] in main |
| Click /dashboard | 47 | 1040 | 8 | 1 | 60 | 953 | /api/whatsapp/health | 3927 | 1016 | div.animate-pulse.rounded-md.bg-muted.h-10 in main |
| Open a chat in Inbox | - | 1047 | 8 | 1 | 60 | 951 | /api/ai/config | 4146 | 1022 | div.h-5.w-5.animate-spin.rounded-full in main |
| Open another chat | - | 720 | 7 | 1 | 42 | 641 | /api/data | 2776 | 690 | div.h-5.w-5.animate-spin.rounded-full in main |
| Open a contact | - | 705 | 7 | 0 | 42 | 643 | /api/data | 2649 | 701 | svg.[object.SVGAnimatedString] in div |
| Reload Dashboard | - | 1245 | 15 | 30 | 97 | 964 | /api/whatsapp/health | 6302 | 1203 | div.animate-pulse.rounded-md.bg-muted.h-10 in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 259,
    "htmlKb": 51,
    "firstPaintMs": 332,
    "domReadyMs": 321,
    "jsFiles": 25,
    "jsKb": 485,
    "jsUnzippedKb": 1571,
    "cssKb": 27,
    "settledMs": 1695,
    "apiRequests": 15,
    "dbCalls": 96
  }
}
```
