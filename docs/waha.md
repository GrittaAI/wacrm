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

## 2. Connect it in wacrm

In **Settings → WhatsApp**, choose **WAHA (self-hosted)**, fill in the fields below, and press **Save and connect**.

| Field | Value |
|---|---|
| WAHA server URL | The address the *wacrm server* uses to reach WAHA. With wacrm in Docker and WAHA on the host, use `http://host.docker.internal:3100`. |
| API key | The `WAHA_API_KEY` value. Leave it blank later to keep the saved key. |
| Session | `default`. The free WAHA Core image supports only this one session. |
| Webhook base URL | The address *WAHA* uses to reach wacrm. Leave it blank to use `NEXT_PUBLIC_SITE_URL`. For local Docker use `http://host.docker.internal:3001`. |

wacrm then creates or updates the WAHA session and registers a signed webhook (`/api/waha/webhook/<key>`, HMAC-SHA512). It keeps any other webhooks already on that session.

When the QR code appears, scan it from **WhatsApp → Linked devices** on the phone. The status changes to **Connected** within a few seconds.

To go back to the official API, choose **Official WhatsApp Cloud API** and save Meta credentials. That replaces the WAHA settings.

## Known limitations

- Group chats, status broadcasts and channels are ignored.
- Messages typed on the phone itself are not imported.
- If WAHA cannot resolve a sender's `@lid` to a phone number, the message is dropped.
- Inbound media is always copied to Supabase storage, because WAHA file URLs need the API key.
