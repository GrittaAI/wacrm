# WhatsApp link from the saved server: browser test

## Checks
- Second coach: QR shown; a new session (acct_2d955d11af4a43eaa1665fe8) was made on the saved server
- Every call to the WhatsApp server used the saved key
- First coach's link is untouched: still session "default", still connected
- The WhatsApp screen's data never includes the key
- Third coach: sees "can link only one number" and how to fix it
- First coach's link still untouched; nothing saved for the third coach

Calls to the stand-in WhatsApp server: 8
- GET /api/sessions/acct_2d955d11af4a43eaa1665fe8
- POST /api/sessions
- GET /api/sessions/acct_2d955d11af4a43eaa1665fe8
- GET /api/acct_2d955d11af4a43eaa1665fe8/auth/qr?format=image
- GET /api/sessions/acct_2d955d11af4a43eaa1665fe8
- GET /api/acct_2d955d11af4a43eaa1665fe8/auth/qr?format=image
- GET /api/sessions/acct_245d32ac0a8747bb9e62e931
- POST /api/sessions

## Screenshots
| # | File | What it shows |
|---|---|---|
| 1 | 01-second-coach-qr.png | Second coach opens WhatsApp: the QR shows, using the server saved in the database |
| 2 | 02-third-coach-server-full.png | Third coach on a one-number server: a plain message instead of a broken link |
