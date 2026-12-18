# Auth emails

Sign-in moved from Supabase Auth to Cognito (see [auth.md](./auth.md)).
Cognito emails **codes**, not links: the sign-up confirmation code is
typed into `/signup`, the password-reset code into `/reset-password`,
and the email-change code into Settings → Profile. Nothing has to be
configured for links to return to your domain any more.

The emails come from the user pool's own sender until SES is wired up
(`infra/`); customise their wording in the user pool's message
templates.

## Old links

Emails Supabase sent before the switch point at `/auth/callback`. That
route can no longer turn them into a session, so it redirects:

| Link                                        | Goes to                                         |
| ------------------------------------------- | ----------------------------------------------- |
| Password reset (`next=/reset-password`)     | `/forgot-password`, to request a code           |
| Anything else (confirmation, invite, magic) | `/login?error=link_invalid` (or `link_expired`) |

`/login` explains both errors.
