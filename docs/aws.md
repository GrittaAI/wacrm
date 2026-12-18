# AWS infrastructure

The CRM is moving from Supabase to AWS-native services. The resources
live in `infra/` as an AWS CDK app (stack `Wacrm`, region `ap-south-1`).

| Need         | AWS service                                | Notes                                                                           |
| ------------ | ------------------------------------------ | ------------------------------------------------------------------------------- |
| Hosting      | Amplify Hosting                            | App `wacrm`, auto-deploys `main`, domain `crm.grittaai.com`                     |
| Database     | Aurora PostgreSQL Serverless v2 + Data API | No open port; the app queries over HTTPS with IAM. Pauses after 10 idle minutes |
| Logins       | Cognito user pool                          | Email + password                                                                |
| Files        | S3 (private)                               | Keys prefixed with the account id; signed URLs only                             |
| Live updates | AppSync Events                             | Server publishes (IAM); browsers subscribe to `/user/<their sub>/…` only        |
| Email        | SES                                        | Domain identity for `grittaai.com`                                              |

## Tenant isolation

Every coach is one `accounts` row. Server code talks to the database
through `src/server/platform/db` (see `src/server/platform/README.md` for the module layout):

- `withTenant({ accountId, userId }, tx => …)` runs in one transaction
  with `app.account_id` / `app.user_id` set, and row-level security
  policies read those settings. Use it for anything done on behalf of a
  signed-in user.
- `query()` / `transaction()` run without a tenant. Only for system work
  (webhooks, cron, migrations).

## Files

The media bucket is private (public access blocked). Objects live at
`<accountId>/<area>/<uuid>.<ext>`; browsers upload with presigned PUTs
from `POST /api/storage/uploads` and read through
`/api/storage/files/<key>`, which redirects to a presigned GET after
checking the session's account. The bucket's CORS rule allows `GET` and
`PUT` from `https://crm.grittaai.com` and `https://*.crm.grittaai.com`
only, so uploads from `localhost` need a dev bucket with its own CORS
rule.

## Environment variables

| Variable                          | Used by     | Example                                                   |
| --------------------------------- | ----------- | --------------------------------------------------------- |
| `AWS_REGION`                      | all modules | `ap-south-1`                                              |
| `DB_CLUSTER_ARN`, `DB_SECRET_ARN` | `db`        | stack outputs                                             |
| `MEDIA_BUCKET`                    | `storage`   | stack output `MediaBucket`                                |
| `EMAIL_FROM`                      | `email`     | `Gritta AI <no-reply@grittaai.com>` (on the SES identity) |
| `EMAIL_REPLY_TO` (optional)       | `email`     | `support@grittaai.com`                                    |

Credentials come from the default AWS chain (the Amplify SSR compute
role in production). The role needs `s3:GetObject`, `s3:PutObject`,
`s3:DeleteObject` on the bucket's objects and `ses:SendEmail` on the
identity.

## Coach subdomains

Each coach can have `<slug>.crm.grittaai.com` (`accounts.slug`, migration
064); `crm.grittaai.com` stays the main app and login. One deployment
serves every subdomain:

- `src/lib/tenancy/host.ts` maps the Host (or `x-forwarded-host`) to
  root / tenant / unknown. Root: the apex, `www.`, `localhost`, and
  Amplify preview hosts (`<branch>.<appId>.amplifyapp.com`). Dev
  subdomains: `<slug>.localhost:3000`.
- `src/lib/tenancy/server.ts` (`requireTenant()`, `enforceTenantHost()`)
  404s a coach subdomain unless the signed-in user is a member of that
  account. A slug that doesn't exist looks the same as one you can't
  open. The dashboard layout calls `enforceTenantHost()`; middleware is
  unchanged.
- DNS/Amplify need a wildcard `*.crm.grittaai.com` record and domain
  association (not in `infra/` yet).

| Env var              | Default            | Purpose                                                       |
| -------------------- | ------------------ | ------------------------------------------------------------- |
| `TENANT_ROOT_DOMAIN` | `crm.grittaai.com` | Apex whose subdomains are coach slugs (self-hosted / staging) |

## Database schema

See [`db/README.md`](../db/README.md): the existing migrations run on
Aurora on top of a small compatibility bootstrap, applied with
`npm run db:migrate`.

## Deploy

```bash
cd infra
npm ci
npx cdk diff      # review first
npx cdk deploy
```

Without CLI credentials (or before `cdk bootstrap`), synthesize a
self-contained template and create the stack in the CloudFormation console
(Create stack, upload template, name it `Wacrm`, acknowledge IAM):

```bash
cd infra
WACRM_BOOTSTRAPLESS=1 npx cdk synth Wacrm > /tmp/wacrm.yaml
```

The template has no assets or bootstrap parameters, so it works in an
account that has never run `cdk bootstrap`.

The stack's outputs are the app's environment variables
(`DB_CLUSTER_ARN`, `DB_SECRET_ARN`, Cognito ids, bucket, events domains)
and the SSR compute role to attach to the Amplify app.

## App environment variables

| Variable               | Module            | Source                                                       |
| ---------------------- | ----------------- | ------------------------------------------------------------ |
| `DB_CLUSTER_ARN`       | `db`              | Stack output                                                 |
| `DB_SECRET_ARN`        | `db`              | Stack output                                                 |
| `DB_NAME`              | `db` (optional)   | Defaults to `wacrm`                                          |
| `DB_REGION`            | `db` (optional)   | Defaults to `AWS_REGION`                                     |
| `COGNITO_USER_POOL_ID` | `auth`            | Stack output `CognitoUserPoolId`                             |
| `COGNITO_CLIENT_ID`    | `auth`            | Stack output `CognitoClientId`                               |
| `AWS_REGION`           | all               | `ap-south-1` (auth falls back to the pool id's region)       |
| `AUTH_COOKIE_DOMAIN`   | `auth` (optional) | e.g. `.crm.grittaai.com` to share sessions across subdomains |

See [auth.md](./auth.md) for how sign-in and sessions work, and
[data.md](./data.md) for how app queries reach Aurora. There are no
Supabase variables any more (`NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are gone).

### Environment variables

| Variable                             | Where   | Value                                                                                          |
| ------------------------------------ | ------- | ---------------------------------------------------------------------------------------------- |
| `EVENTS_HTTP_DOMAIN`                 | server  | Output `EventsHttpDomain` (`<id>.appsync-api.ap-south-1.amazonaws.com`). Unset = no publishing |
| `EVENTS_REGION`                      | server  | Optional; derived from the default domain, else `AWS_REGION`                                   |
| `NEXT_PUBLIC_EVENTS_REALTIME_DOMAIN` | browser | Output `EventsRealtimeDomain`. Unset = no live updates                                         |
| `NEXT_PUBLIC_EVENTS_HTTP_DOMAIN`     | browser | Optional; only for a custom domain (derived from the realtime domain otherwise)                |

Publishing uses the default AWS credential chain (the SSR compute role,
which has `appsync:EventPublish`). See [`realtime.md`](realtime.md) for
channels, topics and payloads.

The SES identity prints DKIM CNAME records; add them at Hostinger, then
request production access to leave the SES sandbox.
