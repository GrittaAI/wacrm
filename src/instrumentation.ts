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
 * The import is dynamic and behind the NEXT_RUNTIME check so the AWS
 * SDK never lands in an edge bundle.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (!process.env.APP_SECRET_ARNS) return;

  const { loadAppSecretsIntoEnv } = await import('@/server/platform/secrets');
  try {
    const { loaded, alreadySet, placeholders } = await loadAppSecretsIntoEnv();
    // Names only, never values.
    console.info(
      `[secrets] loaded ${loaded.length} variable(s) from Secrets Manager: ${loaded.join(', ') || '(none)'}` +
        (alreadySet.length
          ? `; kept from environment: ${alreadySet.join(', ')}`
          : '')
    );
    if (placeholders.length) {
      console.warn(
        `[secrets] still set to the placeholder in Secrets Manager (fill in the console): ${placeholders.join(', ')}`
      );
    }
  } catch (err) {
    // Don't take the whole server down: features that need a missing
    // secret fail closed with their own message (webhooks 401, cron 503,
    // "ENCRYPTION_KEY is not set"), while sign-in and the rest still work.
    console.error(
      '[secrets]',
      err instanceof Error ? err.message : 'failed to load app secrets'
    );
  }
}
