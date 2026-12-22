Data API delay per call: 50 ms; app server delay per page request: 300 ms

| Click | Address changed (ms) | Screen appears (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |
|---|---|---|---|---|---|---|---|---|---|---|---|
| First visit: Dashboard | - | - | 3512 | 15 | 1 | 96 | 0 |  | 0 | - |  |
| Click /inbox | 397 | 414 | 1099 | 7 | 1 | 42 | 347 | /api/data | 2342 | 1092 | div.h-5.w-5.animate-spin.rounded-full in main |
| Click /enquiries | 346 | 354 | 1037 | 5 | 1 | 30 | 331 | /api/data | 1623 | 1013 | div.h-72.min-w-[240px].flex-1.animate-pulse in main |
| Click /contacts | 373 | 380 | 1422 | 6 | 1 | 36 | 337 | /api/data | 1970 | 1371 | svg.[object.SVGAnimatedString] in main |
| Click /clients | 348 | 356 | 1038 | 4 | 1 | 24 | 328 | /api/data | 1305 | 1014 | div.h-16.animate-pulse.rounded-xl.border in main |
| Click /check-ins | 352 | 356 | 1036 | 4 | 1 | 24 | 327 | /api/data | 1303 | 1013 | div.h-16.animate-pulse.rounded-xl.border in main |
| Click /broadcasts | 365 | 369 | 736 | 2 | 1 | 12 | 325 | /api/data | 649 | 698 | svg.[object.SVGAnimatedString] in main |
| Click /automations | 356 | 359 | 726 | 2 | 1 | 12 | 324 | /api/data | 648 | 686 | svg.[object.SVGAnimatedString] in main |
| Click /notifications | 357 | 360 | 724 | 2 | 1 | 12 | 324 | /api/data | 647 | 687 | svg.[object.SVGAnimatedString] in main |
| Click /settings | 370 | 377 | 1422 | 9 | 1 | 84 | 999 | /api/account/invitations | 6039 | 1386 | svg.[object.SVGAnimatedString] in main |
| Click /dashboard | 347 | 355 | 1324 | 8 | 1 | 60 | 952 | /api/whatsapp/health | 3907 | 1310 | div.animate-pulse.rounded-md.bg-muted.h-10 in main |
| Again: /inbox | 351 | 359 | 1035 | 7 | 1 | 42 | 342 | /api/data | 2313 | 1024 | div.h-5.w-5.animate-spin.rounded-full in main |
| Again: /enquiries | 323 | 328 | 1005 | 5 | 1 | 30 | 324 | /api/data | 1606 | 973 | div.h-72.min-w-[240px].flex-1.animate-pulse in main |
| Again: /contacts | 349 | 353 | 1361 | 6 | 1 | 36 | 331 | /api/data | 1966 | 1342 | svg.[object.SVGAnimatedString] in main |
| Again: /clients | 349 | 356 | 1040 | 4 | 1 | 24 | 326 | /api/data | 1294 | 1007 | div.h-16.animate-pulse.rounded-xl.border in main |
| Again: /check-ins | 353 | 356 | 1036 | 4 | 1 | 24 | 328 | /api/data | 1298 | 1010 | div.h-16.animate-pulse.rounded-xl.border in main |
| Again: /broadcasts | 345 | 347 | 712 | 2 | 1 | 12 | 321 | /api/data | 642 | 673 | svg.[object.SVGAnimatedString] in main |
| Again: /automations | 345 | 348 | 714 | 2 | 1 | 12 | 323 | /api/data | 645 | 674 | svg.[object.SVGAnimatedString] in main |
| Again: /notifications | 344 | 347 | 711 | 2 | 1 | 12 | 322 | /api/data | 644 | 673 | svg.[object.SVGAnimatedString] in main |
| Again: /settings | 347 | 352 | 1338 | 9 | 1 | 84 | 957 | /api/account/members | 5567 | 1314 | svg.[object.SVGAnimatedString] in main |
| Again: /dashboard | 356 | 365 | 1343 | 8 | 1 | 60 | 955 | /api/whatsapp/health | 3940 | 1323 | div.animate-pulse.rounded-md.bg-muted.h-10 in main |
| Open a chat in Inbox | - | 44 | 1048 | 8 | 1 | 60 | 954 | /api/ai/config | 4046 | 1003 | div.h-5.w-5.animate-spin.rounded-full in main |
| Open another chat | - | 32 | 683 | 7 | 1 | 42 | 641 | /api/data | 2737 | 677 | div.h-5.w-5.animate-spin.rounded-full in main |
| Open a contact | - | - | 728 | 7 | 0 | 42 | 643 | /api/data | 2650 | 689 | svg.[object.SVGAnimatedString] in div |
| Reload Dashboard | - | - | 3019 | 15 | 29 | 96 | 973 | /api/whatsapp/health | 6237 | 2983 | div.animate-pulse.rounded-md.bg-muted.h-10 in main |

```json
{
  "firstVisit": {
    "serverResponseMs": 158,
    "htmlKb": 51,
    "firstPaintMs": 512,
    "domReadyMs": 499,
    "jsFiles": 25,
    "jsKb": 485,
    "jsUnzippedKb": 1571,
    "cssKb": 27,
    "settledMs": 3512,
    "apiRequests": 15,
    "dbCalls": 96
  }
}
```
