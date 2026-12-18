# Platform modules

Server-side adapters for the infrastructure the app runs on. Each module
owns one capability, hides its vendor SDK, and exposes a small typed API
from its `index.ts`.

```
src/app (routes, pages)
   │
   ▼
src/lib/<feature>            domain logic: contacts, inbox, broadcasts, coach progress…
   │   imports only the public index of a platform module
   ▼
src/server/platform/<module>  db · auth · storage · realtime · email
   │   the only code that imports @aws-sdk/*
   ▼
AWS (infra/ CDK stack)
```

| Module     | Status  | Backed by                                                                                                                                  |
| ---------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `db`       | Phase 1 | Aurora PostgreSQL via RDS Data API, tenant-scoped transactions for row-level security                                                      |
| `auth`     | Phase 3 | Cognito user pool                                                                                                                          |
| `storage`  | Phase 5 | S3, signed URLs, keys prefixed by account id; area `progress-photos` plugs into `ProgressMediaStore` (`src/lib/coach-progress/capture.ts`) |
| `realtime` | Phase 5 | AppSync Events, `/user/<sub>/…` channels                                                                                                   |
| `email`    | Phase 3 | SES                                                                                                                                        |

Rules (enforced by ESLint where possible):

1. Only `src/server/platform/**` may import `@aws-sdk/*`.
2. Import a module through its index (`@/server/platform/db`), never its
   internal files.
3. Every `index.ts` starts with `import "server-only"`, so a platform
   module can never end up in a browser bundle.
4. Work done for a signed-in user goes through `withTenant()`. The
   untenanted helpers are for system jobs only and should be rare and
   obvious in review.
