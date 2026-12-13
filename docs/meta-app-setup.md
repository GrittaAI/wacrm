# Creating a Meta App for WhatsApp

wacrm talks to WhatsApp through the official **WhatsApp Cloud API**,
which is reached through a **Meta App** (Meta for Developers). This is
not Meta AI — the AI reply assistant is separate and uses your own
OpenAI / Anthropic key under **Settings → AI Assistant**.

The Meta App gives wacrm:

| Value | Where it goes | Why |
| --- | --- | --- |
| App Secret | `META_APP_SECRET` in `.env.local` | Verifies the signature on every inbound webhook, so nobody can post fake messages into the CRM. Without the right secret every inbound message is rejected. |
| App ID | `META_APP_ID` in `.env.local` (optional) | Only needed to create message templates with an image header. |
| Phone Number ID, WABA ID, access token | **Settings → WhatsApp** in wacrm | Sending messages and reading the number. |

You need a Facebook account and about 20–30 minutes. Meta renames
dashboard menus from time to time, so labels may differ slightly.

## 1. Create the Meta App

1. Go to [developers.facebook.com](https://developers.facebook.com) and
   log in (click **Get Started** to register as a developer if it's
   your first time).
2. **My Apps → Create App**.
3. Use case: **"Connect with customers through WhatsApp"** (or app
   type **Business** if you're shown types instead).
4. Name it (e.g. "WACRM") and pick or create a **Business portfolio**.
5. Open **App Settings → Basic** and copy:
   - **App Secret** (click *Show*) → `META_APP_SECRET`
   - **App ID** → `META_APP_ID` (optional)

## 2. Add WhatsApp and get the IDs

1. In the app's left menu open **WhatsApp → API Setup** (add the
   WhatsApp product first if prompted).
2. Meta gives you a free **test phone number**. Note down:
   - **Phone Number ID** — the long digit id, *not* the phone number
   - **WhatsApp Business Account ID** (WABA ID)
3. Under **To**, add your own WhatsApp number as a test recipient and
   confirm the code Meta sends you.

## 3. Create a permanent access token

The token on the API Setup page expires after 24 hours. Create a
permanent one:

1. [business.facebook.com](https://business.facebook.com) → **Settings
   → Users → System Users** → **Add** a system user with the **Admin**
   role.
2. **Add assets** → assign your **app** and your **WhatsApp account**
   with full control.
3. **Generate token** → select your app → tick:
   - `whatsapp_business_management`
   - `whatsapp_business_messaging`
4. Set it to never expire and copy the token. Meta shows it only once.

## 4. Give Meta a public HTTPS URL

Meta must be able to reach the webhook over HTTPS, so `localhost` will
not work.

- **Production:** use your deployment's domain, e.g.
  `https://crm.example.com`.
- **Local development:** run a tunnel to the local app (port 3001 in
  the local Docker setup, 3000 with `npm run dev`):

  ```sh
  npx cloudflared tunnel --url http://localhost:3001
  # or: ngrok http 3001
  ```

  It prints a URL like `https://something.trycloudflare.com`. Free
  tunnel URLs change on every restart, so you'd update the callback URL
  in step 7 each time.

## 5. Put the secret into the app

In `.env.local`, replace the placeholder values:

```
META_APP_SECRET=<your App Secret>
META_APP_ID=<your App ID>
```

These are read at runtime, so a restart is enough (no rebuild):

```sh
docker compose --env-file .env.local up -d --force-recreate app
```

(With `npm run dev`, just restart the dev server.)

## 6. Connect inside wacrm

1. Open **Settings → WhatsApp** and enter:
   - Phone Number ID
   - WhatsApp Business Account ID
   - Permanent access token
   - **Verify token** — any random string you make up; it must match
     step 7
2. Click **Save Configuration**. wacrm checks the credentials with Meta
   and subscribes your WhatsApp Business Account to the app. If it
   shows an error, see
   [whatsapp-connection-troubleshooting.md](./whatsapp-connection-troubleshooting.md).

## 7. Register the webhook in Meta

1. Meta App → **WhatsApp → Configuration → Webhook → Edit**.
2. Set:
   - **Callback URL:** `https://<your-public-url>/api/whatsapp/webhook`
   - **Verify token:** the same string entered in wacrm
3. **Verify and save**, then under **Webhook fields** subscribe to
   **`messages`**.

## 8. Test it

Send a WhatsApp message from your phone to the test number. It should
appear in the wacrm inbox.

## Good to know

- The test number can only message up to 5 verified recipients. To use
  a real business number, add it in WhatsApp Manager and complete
  Meta's business verification.
- Keep the App Secret and access token private. Never commit them —
  `.env.local` is gitignored.
- Several WhatsApp Business Accounts, or several Meta Apps, on one
  deployment: see [multi-waba.md](./multi-waba.md).
