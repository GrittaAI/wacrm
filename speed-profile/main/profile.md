Data API delay per call: 50 ms

| Click | Address changed (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | 1693 | 15 | 1 | 96 | 0 |  | 0 | - |  |
| Click /inbox | 121 | 833 | 7 | 1 | 42 | 344 | /api/data | 2309 | 806 | div.h-5.w-5.animate-spin.rounded-full in main |
| Click /enquiries | 58 | 751 | 5 | 1 | 30 | 327 | /api/data | 1625 | 725 | div.h-72.min-w-[240px].flex-1.animate-pulse in main |
| Click /contacts | 70 | 1086 | 6 | 1 | 36 | 338 | /api/data | 1967 | 1067 | svg.[object.SVGAnimatedString] in main |
| Click /clients | 65 | 761 | 4 | 1 | 24 | 326 | /api/data | 1295 | 730 | div.h-16.animate-pulse.rounded-xl.border in main |
| Click /check-ins | 63 | 749 | 4 | 1 | 24 | 325 | /api/data | 1293 | 722 | div.h-16.animate-pulse.rounded-xl.border in main |
| Click /broadcasts | 63 | 433 | 2 | 1 | 12 | 325 | /api/data | 649 | 396 | svg.[object.SVGAnimatedString] in main |
| Click /automations | 58 | 429 | 2 | 1 | 12 | 327 | /api/data | 652 | 391 | svg.[object.SVGAnimatedString] in main |
| Click /notifications | 52 | 423 | 2 | 1 | 12 | 325 | /api/data | 646 | 384 | svg.[object.SVGAnimatedString] in main |
| Click /settings | 70 | 1126 | 9 | 1 | 84 | 1021 | /api/account/invitations | 6176 | 1113 | svg.[object.SVGAnimatedString] in main |
| Click /dashboard | 53 | 1057 | 8 | 1 | 60 | 955 | /api/whatsapp/health | 3961 | 1025 | div.animate-pulse.rounded-md.bg-muted.h-10 in main |
| Open a chat in Inbox | - | 1033 | 8 | 1 | 60 | 949 | /api/ai/config | 4086 | 1019 | div.h-5.w-5.animate-spin.rounded-full in main |
| Open another chat | - | 728 | 7 | 1 | 42 | 644 | /api/data | 2773 | 706 | div.h-5.w-5.animate-spin.rounded-full in main |
| Open a contact | - | 710 | 7 | 0 | 42 | 653 | /api/data | 2709 | 706 | svg.[object.SVGAnimatedString] in div |
| Reload Dashboard | - | 1249 | 15 | 30 | 97 | 959 | /api/whatsapp/health | 6300 | 1219 | div.animate-pulse.rounded-md.bg-muted.h-10 in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 277,
    "htmlKb": 51,
    "firstPaintMs": 348,
    "domReadyMs": 337,
    "jsFiles": 25,
    "jsKb": 485,
    "jsUnzippedKb": 1571,
    "cssKb": 27,
    "settledMs": 1693,
    "apiRequests": 15,
    "dbCalls": 96
  }
}
```
