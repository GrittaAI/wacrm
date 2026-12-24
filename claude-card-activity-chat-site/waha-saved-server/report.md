# WhatsApp link from the saved server: browser test

## Checks
- Second coach: QR shown; a new session (acct_b1c308fffe7e44b888695c31) was made on the saved server
- Every call to the WhatsApp server used the saved key
- First coach's link is untouched: still session "default", still connected
- The WhatsApp screen's data never includes the key
- Third coach: sees "can link only one number" and to contact support, with no connector or plan named
- First coach's link still untouched; nothing saved for the third coach
- Owner: heading "Connect your WhatsApp", QR shown, no provider picker, no WAHA, self-hosted or Cloud API wording
- Admin: same single option, no picker, no connector wording; only the owner can link
- Owner sending Cloud API settings straight to the server: refused (403), account stays on QR linking
- Settings: no Templates section or tile for the owner on this site

Calls to the stand-in WhatsApp server: 12
- GET /api/sessions/acct_b1c308fffe7e44b888695c31
- POST /api/sessions
- GET /api/sessions/acct_b1c308fffe7e44b888695c31
- GET /api/acct_b1c308fffe7e44b888695c31/auth/qr?format=image
- GET /api/sessions/acct_b1c308fffe7e44b888695c31
- GET /api/acct_b1c308fffe7e44b888695c31/auth/qr?format=image
- GET /api/sessions/acct_23e50eccf1a24529b7fbe4db
- POST /api/sessions
- GET /api/sessions/acct_b1c308fffe7e44b888695c31
- GET /api/acct_b1c308fffe7e44b888695c31/auth/qr?format=image
- GET /api/sessions/acct_b1c308fffe7e44b888695c31
- GET /api/sessions/acct_b1c308fffe7e44b888695c31

## Screenshots
| # | File | What it shows |
|---|---|---|
| 1 | 01-second-coach-qr.png | Second coach opens WhatsApp: the QR shows, using the server saved in the database |
| 2 | 02-third-coach-server-full.png | Third coach on a one-number server: a plain message instead of a broken link |
| 3 | 03-owner-connect-your-whatsapp.png | Owner: one option, Connect your WhatsApp, with the QR code; no provider picker |
| 4 | 04-admin-connect-your-whatsapp.png | Admin: the same single option, with a note that only the owner links the phone |
| 5 | 05-settings-no-templates.png | Owner: Settings menu without Templates, which need the Cloud API |
