# Database (AWS)

Aurora PostgreSQL runs the existing `supabase/migrations/*.sql`
unchanged. `db/bootstrap/000_platform_compat.sql` runs first and
provides the parts of Supabase those migrations expect, mapped to how
the app runs on AWS:

| Migrations use                                | Provided by                                                                                               |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `auth.uid()`                                  | `current_setting('app.user_id')`, set per transaction by `withTenant()` / `withSessionUser()`                                 |
| `auth.users`                                  | Local table keyed by the Cognito `sub`; inserting a user still runs the account/profile bootstrap trigger |
| Roles `authenticated`, `anon`, `service_role` | NOLOGIN roles; `withTenant()` / `withSessionUser()` switch to `authenticated` with `set_config('role', …, true)` (same as `SET LOCAL ROLE`) so the policies apply               |
| `storage.*`                                   | Inert stand-ins until phase 5 moves file access to S3                                                     |
| `supabase_realtime` publication               | Empty; live updates use AppSync Events                                                                    |

## Commands

```bash
# Apply to Aurora (Data API). Needs AWS credentials.
DB_CLUSTER_ARN=… DB_SECRET_ARN=… AWS_REGION=ap-south-1 npm run db:migrate

# Print every statement the runner would send, without touching a database.
npm run db:migrate -- --print
```

`db/bootstrap/*` is idempotent and re-applied on every run. Each
migration is applied once, in its own transaction, and recorded with a
checksum in `public.schema_migrations`. Editing an applied migration
stops the run; add a new one instead.

## Tests

`db/tests/tenant_isolation.sql` signs up two coaches and proves that,
acting as one, you can't read, change, delete or insert the other's
data. CI runs it on Postgres 16 + pgvector after replaying every
migration (`.github/workflows/migrations.yml`, job `aws`).
