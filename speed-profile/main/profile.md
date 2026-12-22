Data API delay per call: 50 ms; app server delay per page request: 300 ms

| Click | Address changed (ms) | Screen appears (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | - | 3575 | 15 | 1 | 96 | 0 |  | 0 | - |  |
| Click /inbox | 406 | 425 | 1170 | 7 | 1 | 42 | 353 | /api/data | 2375 | 1114 | div.h-5.w-5.animate-spin.rounded-full in main |
| Click /enquiries | 347 | 355 | 1045 | 5 | 1 | 30 | 341 | /api/data | 1666 | 1032 | div.h-72.min-w-[240px].flex-1.animate-pulse in main |
| Click /contacts | 368 | 376 | 1428 | 6 | 1 | 36 | 337 | /api/data | 1985 | 1381 | svg.[object.SVGAnimatedString] in main |
| Click /clients | 354 | 364 | 1050 | 4 | 1 | 24 | 330 | /api/data | 1308 | 1027 | div.h-16.animate-pulse.rounded-xl.border in main |
| Click /check-ins | 360 | 364 | 1055 | 4 | 1 | 24 | 341 | /api/data | 1343 | 1044 | div.h-16.animate-pulse.rounded-xl.border in main |
| Click /broadcasts | 355 | 358 | 724 | 2 | 1 | 12 | 328 | /api/data | 655 | 691 | svg.[object.SVGAnimatedString] in main |
| Click /automations | 357 | 360 | 727 | 2 | 1 | 12 | 328 | /api/data | 655 | 691 | svg.[object.SVGAnimatedString] in main |
| Click /notifications | 357 | 361 | 729 | 2 | 1 | 12 | 325 | /api/data | 649 | 689 | svg.[object.SVGAnimatedString] in main |
| Click /settings | 368 | 376 | 1430 | 9 | 1 | 84 | 1032 | /api/account/invitations | 6249 | 1417 | svg.[object.SVGAnimatedString] in main |
| Click /dashboard | 347 | 356 | 1336 | 8 | 1 | 60 | 959 | /api/whatsapp/health | 3963 | 1318 | div.animate-pulse.rounded-md.bg-muted.h-10 in main |
| Again: /inbox | 353 | 362 | 1044 | 7 | 1 | 42 | 341 | /api/data | 2321 | 1036 | div.h-5.w-5.animate-spin.rounded-full in main |
| Again: /enquiries | 338 | 343 | 1024 | 5 | 1 | 30 | 329 | /api/data | 1629 | 1000 | div.h-72.min-w-[240px].flex-1.animate-pulse in main |
| Again: /contacts | 346 | 350 | 1403 | 6 | 1 | 36 | 332 | /api/data | 1966 | 1338 | svg.[object.SVGAnimatedString] in main |
| Again: /clients | 340 | 348 | 1028 | 4 | 1 | 24 | 326 | /api/data | 1301 | 1003 | div.h-16.animate-pulse.rounded-xl.border in main |
| Again: /check-ins | 340 | 343 | 1023 | 4 | 1 | 24 | 327 | /api/data | 1300 | 999 | div.h-16.animate-pulse.rounded-xl.border in main |
| Again: /broadcasts | 348 | 351 | 718 | 2 | 1 | 12 | 337 | /api/data | 674 | 692 | svg.[object.SVGAnimatedString] in main |
| Again: /automations | 343 | 346 | 713 | 2 | 1 | 12 | 322 | /api/data | 643 | 674 | svg.[object.SVGAnimatedString] in main |
| Again: /notifications | 343 | 345 | 711 | 2 | 1 | 12 | 323 | /api/data | 645 | 672 | svg.[object.SVGAnimatedString] in main |
| Again: /settings | 344 | 350 | 1340 | 9 | 1 | 84 | 959 | /api/account/members | 5599 | 1314 | svg.[object.SVGAnimatedString] in main |
| Again: /dashboard | 353 | 364 | 1378 | 8 | 1 | 60 | 967 | /api/whatsapp/health | 4031 | 1334 | div.animate-pulse.rounded-md.bg-muted.h-10 in main |
| Open a chat in Inbox | - | 50 | 1067 | 8 | 1 | 60 | 963 | /api/ai/config | 4116 | 1020 | div.h-5.w-5.animate-spin.rounded-full in main |
| Open another chat | - | 44 | 754 | 7 | 1 | 42 | 652 | /api/data | 2787 | 701 | div.h-5.w-5.animate-spin.rounded-full in main |
| Open a contact | - | - | 748 | 7 | 0 | 42 | 653 | /api/data | 2719 | 712 | svg.[object.SVGAnimatedString] in div |
| Reload Dashboard | - | - | 3325 | 15 | 30 | 96 | 969 | /api/whatsapp/health | 6342 | 3291 | div.animate-pulse.rounded-md.bg-muted.h-10 in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 186,
    "htmlKb": 51,
    "firstPaintMs": 544,
    "domReadyMs": 538,
    "jsFiles": 25,
    "jsKb": 485,
    "jsUnzippedKb": 1571,
    "cssKb": 27,
    "settledMs": 3575,
    "apiRequests": 15,
    "dbCalls": 96
  }
}
```
