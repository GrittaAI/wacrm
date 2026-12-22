Data API delay per call: 50 ms; app server delay per page request: 300 ms

| Click | Address changed (ms) | Screen appears (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | - | 3569 | 15 | 1 | 96 | 0 |  | 0 | - |  |
| Click /inbox | 386 | 402 | 1088 | 7 | 1 | 42 | 344 | /api/data | 2348 | 1074 | div.h-5.w-5.animate-spin.rounded-full in main |
| Click /enquiries | 349 | 356 | 1036 | 5 | 1 | 30 | 325 | /api/data | 1612 | 1010 | div.h-72.min-w-[240px].flex-1.animate-pulse in main |
| Click /contacts | 362 | 368 | 1433 | 6 | 1 | 36 | 337 | /api/data | 1968 | 1358 | svg.[object.SVGAnimatedString] in main |
| Click /clients | 363 | 372 | 1052 | 4 | 1 | 24 | 331 | /api/data | 1316 | 1030 | div.h-16.animate-pulse.rounded-xl.border in main |
| Click /check-ins | 353 | 357 | 1043 | 4 | 1 | 24 | 327 | /api/data | 1297 | 1009 | div.h-16.animate-pulse.rounded-xl.border in main |
| Click /broadcasts | 357 | 361 | 728 | 2 | 1 | 12 | 329 | /api/data | 655 | 693 | svg.[object.SVGAnimatedString] in main |
| Click /automations | 354 | 357 | 724 | 2 | 1 | 12 | 326 | /api/data | 651 | 686 | svg.[object.SVGAnimatedString] in main |
| Click /notifications | 359 | 362 | 730 | 2 | 1 | 12 | 331 | /api/data | 661 | 696 | svg.[object.SVGAnimatedString] in main |
| Click /settings | 364 | 371 | 1418 | 9 | 1 | 84 | 1004 | /api/account/invitations | 6081 | 1382 | svg.[object.SVGAnimatedString] in main |
| Click /dashboard | 341 | 349 | 1362 | 8 | 1 | 60 | 959 | /api/whatsapp/health | 3918 | 1310 | div.animate-pulse.rounded-md.bg-muted.h-10 in main |
| Again: /inbox | 355 | 361 | 1048 | 7 | 1 | 42 | 342 | /api/data | 2328 | 1034 | div.h-5.w-5.animate-spin.rounded-full in main |
| Again: /enquiries | 333 | 338 | 1018 | 5 | 1 | 30 | 326 | /api/data | 1617 | 991 | div.h-72.min-w-[240px].flex-1.animate-pulse in main |
| Again: /contacts | 343 | 347 | 1342 | 6 | 1 | 36 | 333 | /api/data | 1946 | 1322 | svg.[object.SVGAnimatedString] in main |
| Again: /clients | 348 | 355 | 1029 | 4 | 1 | 24 | 323 | /api/data | 1288 | 1002 | div.h-16.animate-pulse.rounded-xl.border in main |
| Again: /check-ins | 349 | 352 | 1029 | 4 | 1 | 24 | 323 | /api/data | 1291 | 1003 | div.h-16.animate-pulse.rounded-xl.border in main |
| Again: /broadcasts | 350 | 352 | 717 | 2 | 1 | 12 | 325 | /api/data | 648 | 681 | svg.[object.SVGAnimatedString] in main |
| Again: /automations | 343 | 345 | 710 | 2 | 1 | 12 | 320 | /api/data | 640 | 670 | svg.[object.SVGAnimatedString] in main |
| Again: /notifications | 351 | 354 | 717 | 2 | 1 | 12 | 322 | /api/data | 644 | 678 | svg.[object.SVGAnimatedString] in main |
| Again: /settings | 343 | 348 | 1338 | 9 | 1 | 84 | 953 | /api/account/invitations | 5561 | 1311 | svg.[object.SVGAnimatedString] in main |
| Again: /dashboard | 355 | 365 | 1337 | 8 | 1 | 60 | 949 | /api/whatsapp/health | 3904 | 1317 | div.animate-pulse.rounded-md.bg-muted.h-10 in main |
| Open a chat in Inbox | - | 103 | 1110 | 8 | 1 | 60 | 959 | /api/ai/config | 4042 | 1069 | div.h-5.w-5.animate-spin.rounded-full in main |
| Open another chat | - | 40 | 731 | 7 | 1 | 42 | 637 | /api/data | 2687 | 682 | div.h-5.w-5.animate-spin.rounded-full in main |
| Open a contact | - | - | 741 | 7 | 0 | 42 | 644 | /api/data | 2651 | 704 | svg.[object.SVGAnimatedString] in div |
| Reload Dashboard | - | - | 3291 | 15 | 30 | 96 | 953 | /api/whatsapp/health | 6179 | 3278 | div.animate-pulse.rounded-md.bg-muted.h-10 in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 158,
    "htmlKb": 51,
    "firstPaintMs": 512,
    "domReadyMs": 508,
    "jsFiles": 25,
    "jsKb": 485,
    "jsUnzippedKb": 1571,
    "cssKb": 27,
    "settledMs": 3569,
    "apiRequests": 15,
    "dbCalls": 96
  }
}
```
