# WhatsApp link from the saved server: browser test

## Checks
- Second coach: QR shown; a new session (acct_b68d2bf52f294d428cde11c0) was made on the saved server
- Every call to the WhatsApp server used the saved key
- First coach's link is untouched: still session "default", still connected
- The WhatsApp screen's data never includes the key
- Owner: heading "Connect your WhatsApp", QR shown, no provider picker, no WAHA, self-hosted or Cloud API wording
- Owner sending Cloud API settings straight to the server: refused (403), account stays on QR linking

Calls to the stand-in WhatsApp server: 11
- GET /api/sessions/acct_b68d2bf52f294d428cde11c0
- POST /api/sessions
- GET /api/sessions/acct_b68d2bf52f294d428cde11c0
- GET /api/acct_b68d2bf52f294d428cde11c0/auth/qr?format=image
- GET /api/sessions/acct_b68d2bf52f294d428cde11c0
- GET /api/acct_b68d2bf52f294d428cde11c0/auth/qr?format=image
- GET /api/sessions/acct_1d8b3f1adc144e808f17f8ac
- POST /api/sessions
- GET /api/sessions/acct_b68d2bf52f294d428cde11c0
- GET /api/acct_b68d2bf52f294d428cde11c0/auth/qr?format=image
- GET /api/sessions/acct_b68d2bf52f294d428cde11c0

## Screenshots
| # | File | What it shows |
|---|---|---|
| 1 | 01-second-coach-qr.png | Second coach opens WhatsApp: the QR shows, using the server saved in the database |
| 2 | 02-owner-connect-your-whatsapp.png | Owner: one option, Connect your WhatsApp, with the QR code; no provider picker |
| 3 | 03-admin-connect-your-whatsapp.png | Admin: the same single option, with a note that only the owner links the phone |
