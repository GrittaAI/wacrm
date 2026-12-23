# Scheduled jobs (automation waits and flow timeouts)

Two endpoints must be called on a schedule, or automation "wait" steps
never resume and abandoned flows block new triggers for a contact:

- `GET /api/automations/cron`
- `GET /api/flows/cron`

`/api/automations/cron` also sends coaching clients their weekly
check-in links when they are due, and the one evening reminder. The
links are built on `NEXT_PUBLIC_SITE_URL` when it is set, otherwise on
the host the cron request reached, so set it on each deployment.

Both need a shared secret, sent either as `x-cron-secret: <secret>` or
as `Authorization: Bearer <secret>`. The secret is
`AUTOMATION_CRON_SECRET`, or `CRON_SECRET` if only that is set.

## On Vercel

Vercel Cron calls your routes with `Authorization: Bearer $CRON_SECRET`.

1. In the Vercel project, set `CRON_SECRET` (or `AUTOMATION_CRON_SECRET`;
   setting both to the same value is fine).
2. Add a `vercel.json` at the repo root:

   ```json
   {
     "crons": [
       { "path": "/api/automations/cron", "schedule": "*/5 * * * *" },
       { "path": "/api/flows/cron", "schedule": "*/5 * * * *" }
     ]
   }
   ```

   Vercel's Hobby plan only allows daily cron jobs and rejects a deploy
   with a more frequent schedule, which is why this file is not
   committed by default. On Hobby, use an external scheduler instead.

## AWS (EventBridge)

The CDK stack creates EventBridge rules that call both routes every 5
minutes with `x-cron-secret` (the generated `AUTOMATION_CRON_SECRET`).
They start disabled; see [docs/aws.md](aws.md#scheduled-jobs) to turn
them on.

## Anywhere else

Any scheduler that can send a header works, every 1 to 5 minutes:

```sh
curl -fsS -H "x-cron-secret: $AUTOMATION_CRON_SECRET" https://<your host>/api/automations/cron
curl -fsS -H "x-cron-secret: $AUTOMATION_CRON_SECRET" https://<your host>/api/flows/cron
```

Supabase `pg_cron` with `pg_net`, a GitHub Actions schedule, or a
hosted pinger all work.

## Activity log archive (daily)

`GET /api/audit/archive` moves activity log entries older than 12
months out of the database into the account's own storage
(`<account>/audit-archive/*.gz`, gzip-compressed JSON lines), then removes them from the
database. It writes each file before it deletes anything, and a
retried run rewrites the same file. Only the account owner can download
the files. It takes the same secret as the jobs above.

Once a day is enough; each run handles a bounded batch and the next run
carries on. Until the log is a year old it finds nothing to do.

```sh
curl -fsS -H "x-cron-secret: $AUTOMATION_CRON_SECRET" https://<your host>/api/audit/archive
```

On AWS the CDK stack (`infra/lib/wacrm-stack.ts`) adds this as a third
EventBridge rule, once a day, next to the two above. It answers GET and
POST, so `cronHttpMethod` doesn't matter.
