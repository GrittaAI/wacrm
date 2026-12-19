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
src/server/platform/<module>  db · auth · storage · realtime · email · secrets
   │   the only code that imports @aws-sdk/*
   ▼
AWS (infra/ CDK stack)
```

| Module     | Status  | Backed by                                                                                                                                          |
| ---------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `db`       | Phase 1 | Aurora PostgreSQL via RDS Data API, tenant-scoped transactions for row-level security                                                              |
| `data`     | Phase 4 | `src/server/data`: PostgREST-compatible query engine on top of `db`; every app query, browser via `POST /api/data` ([docs](../../../docs/data.md)) |
| `auth`     | Phase 3 | Cognito user pool; httpOnly cookie sessions, tokens verified locally ([docs](../../../docs/auth.md))                                               |
| `storage`  | Live    | S3, signed URLs, keys prefixed by account id; area `progress-photos` plugs into `ProgressMediaStore` (`src/lib/coach-progress/capture.ts`)         |
| `realtime` | Live    | AppSync Events, `/user/<sub>/…` channels                                                                                                           |
| `email`    | Live    | SES v2 `SendEmail`, small subject/html/text template API                                                                                           |
| `secrets`  | Launch  | Secrets Manager; `loadAppSecretsIntoEnv()` fills `process.env` from `APP_SECRET_ARNS` at server start (`src/instrumentation.ts`)                   |

Rules (enforced by ESLint where possible):

1. Only `src/server/platform/**` may import `@aws-sdk/*`.
2. Import a module through its index (`@/server/platform/db`), never its
   internal files.
3. Every `index.ts` starts with `import "server-only"`, so a platform
   module can never end up in a browser bundle.
4. Work done for a signed-in user goes through `withTenant()`. The
   untenanted helpers are for system jobs only and should be rare and
   obvious in review.

## storage

Keys are `<accountId>/<area>/<uuid>[.<ext>]`, areas `avatars`,
`whatsapp-media`, `progress-photos` (limits per area in `keys.ts`).
Every function takes the caller's `accountId` and refuses a key outside
it, so a key from a URL or request body can be passed straight in.

- `createUploadUrl({ accountId, area, contentType, size, ext? })`:
  presigned PUT for a fresh key; content type and exact length are
  signed, so S3 refuses anything else. 10-minute expiry.
- `createDownloadUrl({ accountId, key, filename?, expiresIn? })`:
  presigned GET, 5 minutes by default.
- `putObject` / `getObject` / `headObject` / `deleteObject` /
  `copyObject` for server-side work.

The browser never stores a presigned URL. The database keeps the stable
app URL `/api/storage/files/<key>?name=<file name>`
(`src/lib/storage/object-url.ts`); `GET` on it checks the session's
account and redirects to a fresh presigned GET. Server code that hands
media to WhatsApp swaps it for a presigned link
(`src/lib/storage/server.ts`, `withStoredMediaLinks` in
`src/lib/whatsapp/channel.ts`).

## email

```ts
const welcome = defineEmailTemplate<{ name: string }>({
  subject: (p) => `Welcome, ${p.name}`,
  html: (p) => `<p>Hi ${escapeHtml(p.name)}</p>`,
  text: (p) => `Hi ${p.name}`,
});
await sendTemplatedEmail(welcome, { name }, { to: 'coach@example.com' });
```

Always sent from `EMAIL_FROM`. While SES is in the sandbox, only
verified recipient addresses receive mail.

## secrets

`loadAppSecretsIntoEnv()` reads each secret ARN in `APP_SECRET_ARNS`
(comma-separated) once per process. A secret is a JSON object of
`ENV_NAME -> value`; values are copied into `process.env` only where
the variable isn't set yet, and the placeholder `set-me` is skipped.
Returns names only and never logs values; failures throw
`AppSecretsError` naming the ARN. Code that needs a secret must read
`process.env` when it runs, not at module load. See docs/aws.md,
"App secrets".
