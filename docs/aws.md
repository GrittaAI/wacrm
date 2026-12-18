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
| `COGNITO_USER_POOL_ID` | `auth`            | Stack output `CognitoUserPoolId`                             |
| `COGNITO_CLIENT_ID`    | `auth`            | Stack output `CognitoClientId`                               |
| `AWS_REGION`           | all               | `ap-south-1` (auth falls back to the pool id's region)       |
| `AUTH_COOKIE_DOMAIN`   | `auth` (optional) | e.g. `.crm.grittaai.com` to share sessions across subdomains |

See [auth.md](./auth.md) for how sign-in and sessions work.

The SES identity prints DKIM CNAME records; add them at Hostinger, then
request production access to leave the SES sandbox.
