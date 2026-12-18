import { json, query, uuid } from '@/server/platform/db';
import type { AuthUser } from './tokens';

/**
 * Make sure `auth.users` has a row for this Cognito user. The row's id is
 * the Cognito `sub`, which is what RLS's auth.uid() compares against, and
 * inserting it fires the account/profile bootstrap trigger
 * (handle_new_user reads `raw_user_meta_data.full_name`).
 *
 * Runs on every sign-in: a no-op once the row exists, except that it
 * keeps the email in step after an email change (auth.users and the
 * profile's copy, which Supabase used to sync for us). Untenanted on
 * purpose: the user has no account yet the first time.
 *
 * One statement, so the insert/update and the profile sync commit
 * together. `xmax <> 0` is true only for the ON CONFLICT update branch;
 * a fresh insert gets its profile from the trigger instead.
 */
export async function ensureAppUser(user: AuthUser): Promise<void> {
  await query(
    `WITH upserted AS (
       INSERT INTO auth.users (id, email, raw_user_meta_data)
       VALUES (:id, :email, :meta)
       ON CONFLICT (id) DO UPDATE
         SET email = EXCLUDED.email, updated_at = now()
         WHERE auth.users.email IS DISTINCT FROM EXCLUDED.email
       RETURNING id, email, (xmax <> 0) AS was_updated
     )
     UPDATE public.profiles p
        SET email = upserted.email
       FROM upserted
      WHERE upserted.was_updated AND p.user_id = upserted.id`,
    {
      id: uuid(user.id),
      email: user.email,
      meta: json({ full_name: user.name ?? '' }),
    }
  );
}
