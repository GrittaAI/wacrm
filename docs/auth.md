# Sign-in (Cognito)

Users sign in with email and password against the Cognito user pool
from the CDK stack (`infra/`). The app never sends tokens to the
browser: they live in httpOnly cookies and are verified on the server
against the pool's public keys.

## Environment

| Variable               | Required | Example                | Notes                                                              |
| ---------------------- | -------- | ---------------------- | ------------------------------------------------------------------ |
| `COGNITO_USER_POOL_ID` | yes      | `ap-south-1_XXXXXXXXX` | Stack output `CognitoUserPoolId`                                   |
| `COGNITO_CLIENT_ID`    | yes      | `3g4q…`                | Stack output `CognitoClientId` (the `wacrm-web` client: no secret) |
| `AWS_REGION`           | no       | `ap-south-1`           | Defaults to the region in the pool id                              |
| `AUTH_COOKIE_DOMAIN`   | no       | `.crm.grittaai.com`    | Share the session across subdomains. Unset: cookies are host-only  |

Sign-in, sign-up and refresh are unauthenticated Cognito APIs, so they
need no AWS credentials. Token verification downloads the pool's JWKS
once per server process.

## Flows

| Flow            | Pages                                         | What happens                                                                                                            |
| --------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Sign up         | `/signup`                                     | Cognito emails a 6-digit code; the same page takes the code, then signs the user in                                     |
| Sign in         | `/login`                                      | Unconfirmed users are sent back to `/signup?confirm=1` (a fresh code is sent)                                           |
| Forgot password | `/forgot-password` → `/reset-password?email=` | Cognito emails a reset code; the new password signs the user in                                                         |
| Change password | Settings → Profile                            | Cognito checks the current password                                                                                     |
| Change email    | Settings → Profile                            | Cognito emails a code to the new address; entering it refreshes the session and updates `auth.users` / `profiles.email` |
| Sign out        | menu; Settings → "Sign out of all devices"    | Revokes this browser's refresh token, or all of them (`GlobalSignOut`)                                                  |

`/auth/callback` only redirects links from emails Supabase sent before
the switch (see [auth-emails.md](./auth-emails.md)).

## Sessions

Three cookies, all `HttpOnly; Secure; SameSite=Lax; Path=/`:

| Cookie     | Holds         | Lifetime                      |
| ---------- | ------------- | ----------------------------- |
| `wacrm_at` | access token  | until the token expires (1 h) |
| `wacrm_it` | ID token      | same                          |
| `wacrm_rt` | refresh token | 30 days                       |

- `src/middleware.ts` verifies the tokens on every request and
  refreshes them when they expire within 5 minutes, so pages always
  render with a valid session. It also enforces the route protection
  (signed-out visitors go to `/login`; signed-in visitors skip the auth
  pages; `/api/whatsapp/*` answers 401). It runs on the Node.js runtime.
- Tampered or foreign tokens clear the cookies; a revoked refresh token
  signs the user out; Cognito being unreachable keeps the cookies and
  treats the request as signed out.
- Access tokens are checked locally, so after "sign out of all devices"
  other devices keep working until their access token expires (at most
  an hour), then fail to refresh.
- `Secure` cookies work on `http://localhost` in Chrome and Firefox;
  Safari drops them, so use one of those for local development.

## Code

- `src/server/platform/auth` — the module. `getSession()` /
  `requireUser()` for server components, route handlers and server
  actions; `signIn`, `signUp`, `confirmSignUp`, `forgotPassword`,
  `confirmForgotPassword`, `signOut`, `changePassword`,
  `requestEmailChange` / `confirmEmailChange`, `refreshSession` for
  server actions and route handlers; `refreshProxySession()` for the
  middleware. Failures are `AuthError` with a `code`.
- `src/lib/auth/actions.ts` — server actions the UI calls; they answer
  `{ ok: true, … }` or `{ ok: false, code }`, and the UI shows
  `AuthErrors.<code>` from `messages/*.json`.
- `GET /api/auth/session` — the signed-in user for client components;
  `useAuth()` (dashboard) calls it once and again when the tab regains
  focus.

The user's id is the Cognito `sub`. On every sign-in the module upserts
`auth.users (id = sub, email)`; the first insert fires
`handle_new_user`, which creates the user's account and profile.
