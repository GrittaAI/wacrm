/**
 * Runs once when a Next.js server instance starts, before it handles
 * requests (see node_modules/next/dist/docs/01-app/03-api-reference/
 * 03-file-conventions/instrumentation.md).
 *
 * On AWS, secrets (ENCRYPTION_KEY, AUTOMATION_CRON_SECRET,
 * META_WEBHOOK_VERIFY_TOKEN, META_APP_SECRET) live in Secrets Manager
 * and are named by APP_SECRET_ARNS; they are copied into process.env
 * here. Code that uses them reads process.env when it runs, never at
 * module load, so the values are seen by every request.
 *
 * On Amplify Hosting this first attempt fails (the compute role's
 * credentials aren't available until a request is served); the request
 * proxy (src/middleware.ts) then retries until it succeeds. See
 * ensureAppSecrets().
 *
 * The import is dynamic and behind the NEXT_RUNTIME check so the AWS
 * SDK never lands in an edge bundle.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (!process.env.APP_SECRET_ARNS) return;

  const { ensureAppSecrets } = await import('@/server/platform/secrets');
  await ensureAppSecrets();
}
