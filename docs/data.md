# Data access

All app data lives in Aurora PostgreSQL and is reached through the RDS
Data API (`@/server/platform/db`). Feature code doesn't write SQL: it
keeps the chainable, PostgREST-style API it used with supabase-js, and a
small query engine turns each chain into one parameterised SQL
statement. Nothing in the app talks to Supabase any more.

```ts
// Server component, route handler, server action: the signed-in user, RLS on
import { createServerDataClient } from '@/lib/data/server';
const db = await createServerDataClient();
const { data, error, count } = await db
  .from('contacts')
  .select('id, name, contact_tags(tags(name))', { count: 'exact' })
  .eq('account_id', accountId)
  .order('created_at', { ascending: false })
  .range(0, 49);

// Browser ('use client'): same API, sent to POST /api/data
import { createDataClient } from '@/lib/data/client';

// Webhooks, cron, API-key requests: no RLS (was the service-role client)
import { createSystemDataClient } from '@/lib/data/server';
```

The engine is a compatibility layer. Hot or complex paths can move to
hand-written repositories later (see the end of this page) without
touching the rest.

## How it works

```
call site ── builder (src/lib/data/builder.ts) ── QueryAst (src/lib/data/ast.ts)
                                                     │
                     browser: fetchExecutor ── POST /api/data ── validateAst
                                                     │
server: Executor (src/server/data/executors.ts) ─────┤
                                                     ▼
              compile(ast, schema) (src/server/data/compile.ts) ── one SQL statement, :p1… params
                                                     ▼
              engine.ts: run through the db module (withTenant / withAnonymous / system),
              parse JSON, single()/maybeSingle(), count, errors → PostgrestError shape
```

- **`src/lib/data/`** (isomorphic): `ast.ts` (serialisable AST),
  `builder.ts` (thenable builder; `{ data, error, count, status,
statusText }` responses), `select-parser.ts`, `or-parser.ts`,
  `validate.ts` (hand-written AST validator used by the HTTP route),
  `client.ts` (browser), `server.ts` (server entry points),
  `paged-query.ts` (fetch past the row cap page by page).
- **`src/server/data/`** (server-only): `schema.ts` reads tables,
  columns, primary/unique keys, foreign keys, functions and the
  `authenticated` grants from `pg_catalog` in one query, lazily, cached
  per process (reloaded at most every 30 s when a name isn't found, so a
  fresh migration is picked up). `compile.ts` turns AST + schema into
  SQL. `engine.ts` runs it. `executors.ts` binds the engine to the db
  module.
- **`src/app/api/data/route.ts`**: the browser transport.

### Compiled SQL

- Every statement returns one row `{ data, count }`; `data` is JSON text
  built in Postgres (`json_agg`, `row_to_json`, `json_build_object`).
- Embeds are correlated subqueries resolved through foreign keys in
  either direction, like PostgREST: to-one → object or `null`, to-many
  → `coalesce(json_agg(...), '[]')`. Nested embeds nest the subqueries.
  `!inner` adds an `EXISTS (...)` on the parent; filters on embedded
  columns (`.eq('tags.name', 'vip')`) filter the embed (and the parent
  when the embed is `!inner`).
- `count: 'exact'` (`planned`/`estimated` are answered exactly) is a
  `count(*)` scalar subquery over the same
  filtered set in the same statement; `head: true` returns only it.
- Mutations are `INSERT/UPDATE/DELETE … RETURNING` inside a CTE, so
  `.select()` after a mutation (with embeds) is the same statement.
  Upsert is `ON CONFLICT (onConflict or primary key) DO UPDATE` / `DO
NOTHING` (`ignoreDuplicates`). A mutation with `.single()` that
  affects 0 or >1 rows is rolled back.
- `rpc()` calls the function with named arguments (`fn(a => :p1)`),
  scalar, set-returning and void functions alike.
- Identifiers are validated against the schema and quoted. Values are
  always parameters (`:p1`, `:p2`, …), typed where Postgres needs it
  (uuid, json, numeric, arrays via JSON). No other `:name` can appear in
  the SQL text: the Data API would read it as a parameter (the compiler
  tests assert this for every snapshot).

## Supported surface

Exactly what the repo uses; anything else throws `UnsupportedQueryError`
when the chain is built, or a `PGRST100`-style error when compiled.

| Area      | Supported                                                                                                                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Select    | `*`, columns, `alias:column`, `column::text` casts, JSON paths (`payload->>key`), embeds `alias:table(...)`, `table!inner(...)`, `table!fk_name(...)`, nested embeds                                         |
| Filters   | `eq neq gt gte lt lte like ilike is in contains containedBy overlaps match not filter(col, op, val) ilikeAnyOf likeAnyOf`, `or('a.eq.1,b.in.(x,y),and(c.is.null,d.gt.2)', { referencedTable/foreignTable })` |
| Modifiers | `order(col, { ascending, nullsFirst, referencedTable/foreignTable })`, `limit`, `range`, `single`, `maybeSingle`, `returns`, `throwOnError`                                                                  |
| Mutations | `insert` (one or many rows), `update`, `upsert({ onConflict, ignoreDuplicates, defaultToNull })`, `delete`, `.select(...)` after any of them, `count: 'exact'`                                               |
| Reads     | `select(cols, { count: 'exact', head: true })`                                                                                                                                                               |
| RPC       | `rpc(fn, args, { count, head })`, filters/order/limit are refused on rpc                                                                                                                                     |

Not supported: aggregates, spread embeds (`...table(...)`), quoted
identifiers, `textSearch`, `csv()`,
`explain()`, `abortSignal()`, filters/order on rpc results, limit/range
on mutations, Supabase Auth/Storage/Realtime (see `auth.md`,
`aws.md`, `realtime.md`).

### Errors

`error` has the PostgrestError shape `{ message, code, details, hint }`:

- `PGRST116`: `single()` got 0 or more than 1 row (`maybeSingle()` with
  more than 1). Callers that check it keep working.
- Postgres SQLSTATEs pass through (`23505` unique violation, `23503`,
  `42501` RLS / permission, `P0001` RAISE, …).
- Unknown names: `PGRST205` table, `42703` column, `PGRST204` column in
  a payload, `PGRST200` no relationship, `PGRST201` ambiguous
  relationship (the hint lists `table!fk_name` choices), `PGRST202`
  function, `PGRST108` filter on a column of an embed that isn't
  selected.
- `PGRST301` with status 401: no session (tenant executor).

## Security model

The same as Supabase's anon key + RLS:

- **Browser** (`POST /api/data`): the body is a query AST, never SQL. It
  is validated shape by shape (`validateAst`) and rejected if malformed.
  It runs with `tenantExecutor()`: the signed-in user from
  `getSession()` (Cognito, `@/server/platform/auth`), account from
  `profiles.account_id` (once per request via React `cache()`), inside
  `withTenant`, i.e. role `authenticated` with `app.user_id` set, so
  `auth.uid()` and every RLS policy apply. 401 without a session. Only
  tables, views and functions that `authenticated` has a grant on (from
  `pg_catalog`) are reachable; others answer `42501`. Reads are capped
  at 1000 rows (`MAX_ROWS`; ask for less with `range`/`limit`, page with
  `paged-query.ts`). The route requires the `x-wacrm-data` header and
  same-origin `sec-fetch-site`, so other sites can't post with the
  user's cookie; internal errors are logged, not returned.
- **Server, user context** (`createServerDataClient()`): the signed-in
  user under RLS, or role `anon` (`withAnonymous`) when signed out, like
  the Supabase server client. `createTenantDataClient()` requires a
  user.
- **System** (`createSystemDataClient()`): no RLS, any table. Replaces
  the service-role clients: WhatsApp/WAHA webhooks, cron, the
  automation/flow/AI engines, API-key requests (`/api/v1`). These call
  sites scope every query by `account_id` themselves; keep it that way
  and keep new uses rare.

The integration tests (`src/server/data/engine.integration.test.ts`)
prove on a migrated Postgres that one coach can't read, update, delete
or insert another coach's rows through the engine, directly or through
embeds.

## Tests

- Unit: `src/lib/data/*.test.ts` (parsers, builder, validator) and
  `src/server/data/compile.test.ts` (SQL snapshots of real call sites
  against a `pg_catalog` fixture, `__fixtures__/schema.json`; refresh it
  with `SCHEMA_SQL` on a migrated database when the schema changes).
- Integration: `engine.integration.test.ts` runs the compiled SQL on
  Postgres 16 through node-postgres (`pg-executor.test-helper.ts`, test
  only), as `authenticated` with `app.user_id` set, inside a rolled-back
  transaction. CI runs it in the migrations workflow's AWS job. Locally:

  ```bash
  npm run --silent db:migrate -- --print | psql -v ON_ERROR_STOP=1 -q
  PGHOST=... PGDATABASE=... npx vitest run src/server/data/engine.integration.test.ts
  ```

  (or set `DATA_TEST_DATABASE_URL`). Skipped when neither is set.

## Adding a hand-written repository

When a query is hot, complex, or needs SQL the engine doesn't speak:

1. Add a server-only module under `src/lib/<feature>/` that imports
   `withTenant` / `query` from `@/server/platform/db` and writes the SQL
   with named parameters (`:account_id`) and typed values (`uuid()`,
   `json()`, `decimal()`).
2. Run user work inside `withTenant(await currentTenant(), tx => …)`
   (`currentTenant` from `@/server/data`) so RLS still applies; use the
   untenanted helpers only where the system client was used before.
3. Expose a small typed function (`listContacts(tenant, filters)`) and
   switch the call sites; browser callers go through a route handler or
   server action instead of `/api/data`.
4. Test it like the engine: unit tests with the db module mocked, and an
   integration test on Postgres if it touches RLS.
