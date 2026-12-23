# Using WAHA instead of the WhatsApp Cloud API

wacrm can send and receive WhatsApp messages through one of two providers, chosen per account in **Settings → WhatsApp**:

| | Official Cloud API (Meta) | WAHA (self-hosted) |
|---|---|---|
| Setup | Meta app, business verification, access token | Run a WAHA container, scan a QR code |
| Templates & broadcasts | Yes | **No** (the app returns `provider_unsupported`) |
| Buttons / lists | Native | Sent as a numbered text menu; a reply of `1`, `2`, … or the option title is matched back to the button for Flows |
| Ban risk | None | WAHA drives WhatsApp Web, which breaks WhatsApp's terms. Numbers can be banned, so use a spare number. |

WAHA is offered only where `NEXT_PUBLIC_WAHA_ENABLED=true` (set at build time). Without it, Settings shows only the Cloud API and the WAHA setup routes answer 403; accounts already on WAHA keep working. See [aws.md](./aws.md#client-site-with-whatsapp-web-waha).

Everything else (inbox, contacts, automations, flows, AI auto-reply, reactions, typing indicator, media) runs through the same code for both providers.

## 1. Run WAHA

```bash
docker run -d --name waha -p 3100:3000 \
  -e WAHA_API_KEY=change-me \
  devlikeapro/waha            # on Apple Silicon: devlikeapro/waha:arm
```

For local development you can instead copy `docker-compose.override.example.yml` to `docker-compose.override.yml` (gitignored) and set `WAHA_API_KEY` and `WAHA_DASHBOARD_PASSWORD` in `.env.local`. Never commit real keys or passwords.

## 2. Give the site its WAHA server

The WAHA server is part of the deployment, not a CRM setting: nobody signed in to the CRM can see or change it. Set these on the site (Amplify environment variables, or `.env.local` locally):

| Variable | Value |
|---|---|
| `WAHA_BASE_URL` | The address the *wacrm server* uses to reach WAHA. With wacrm in Docker and WAHA on the host, use `http://host.docker.internal:3100`. |
| `WAHA_API_KEY` | The `WAHA_API_KEY` value set on the WAHA server. |
| `WAHA_SESSION` | Optional. `default` for the free WAHA Core image, which supports only one session. Leave unset on WAHA Plus to give each account its own session. |
| `WAHA_WEBHOOK_BASE_URL` | Optional. The address *WAHA* uses to reach wacrm. Unset uses `NEXT_PUBLIC_SITE_URL`. For local Docker use `http://host.docker.internal:3001`. |
| `WAHA_ALLOWED_HOSTS` | Recommended. The WAHA hostname, so only that server is ever used. |

## 3. Link the phone

The account owner opens **Settings → WhatsApp**, chooses **WAHA (self-hosted)** and presses **Link phone**. Admins see only whether WhatsApp is connected; agents and viewers don't see the screen.

Accounts linked before these variables existed keep the server saved on their account, so they need nothing changed.

wacrm then creates or updates the WAHA session and registers a signed webhook (`/api/waha/webhook/<key>`, HMAC-SHA512). It keeps any other webhooks already on that session.

When the QR code appears, scan it from **WhatsApp → Linked devices** on the phone. The status changes to **Connected** within a few seconds.

To go back to the official API, choose **Official WhatsApp Cloud API** and save Meta credentials. That replaces the WAHA settings.

## Known limitations

- Group chats, status broadcasts and channels are ignored.
- Messages typed on the phone itself are not imported.
- If WAHA cannot resolve a sender's `@lid` to a phone number, the message is dropped.
- Inbound media is always copied to Supabase storage, because WAHA file URLs need the API key.
