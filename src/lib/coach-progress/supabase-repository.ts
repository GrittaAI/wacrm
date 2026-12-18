import type { SupabaseClient } from '@supabase/supabase-js';

import type { ProgressRepository } from './capture';
import { resolveProgressSettings } from './settings';
import type { ProgressSettingsRow } from './types';

/**
 * ProgressRepository over a service-role Supabase client (the inbound
 * webhook). Service role bypasses RLS, so every query filters by
 * account_id explicitly; the composite foreign keys in migration 064
 * additionally refuse an entry/photo that crosses accounts.
 *
 * Swapped for a withTenant()-based adapter when the webhook moves to
 * the db platform module; the capture rules don't change.
 */
export function supabaseProgressRepository(
  db: SupabaseClient
): ProgressRepository {
  return {
    async loadSettings(accountId) {
      const { data } = await db
        .from('coach_progress_settings')
        .select('enabled, client_tag_names, caption_keywords, timezone')
        .eq('account_id', accountId)
        .maybeSingle();
      return resolveProgressSettings(data as ProgressSettingsRow | null);
    },

    async contactTagNames(accountId, contactId) {
      const { data, error } = await db
        .from('contact_tags')
        .select('tags!inner(name, account_id)')
        .eq('contact_id', contactId)
        .eq('tags.account_id', accountId);
      if (error) throw new Error(`contact tags: ${error.message}`);
      const rows = (data ?? []) as unknown as Array<{
        tags: { name: string } | Array<{ name: string }> | null;
      }>;
      return rows.flatMap((row) =>
        Array.isArray(row.tags)
          ? row.tags.map((t) => t.name)
          : row.tags
            ? [row.tags.name]
            : []
      );
    },

    async ensureEntry({ accountId, contactId, entryDate, source }) {
      // ON CONFLICT DO NOTHING, then read: an entry the coach already
      // started by hand that day keeps its source, weight and notes.
      const { error: insertError } = await db
        .from('coach_progress_entries')
        .upsert(
          {
            account_id: accountId,
            contact_id: contactId,
            entry_date: entryDate,
            source,
          },
          { onConflict: 'contact_id,entry_date', ignoreDuplicates: true }
        );
      if (insertError) {
        throw new Error(`progress entry: ${insertError.message}`);
      }
      const { data, error } = await db
        .from('coach_progress_entries')
        .select('id')
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .eq('entry_date', entryDate)
        .single();
      if (error || !data) {
        throw new Error(`progress entry: ${error?.message ?? 'not found'}`);
      }
      return data.id as string;
    },

    async addMedia(input) {
      const { error } = await db.from('coach_progress_media').insert({
        account_id: input.accountId,
        entry_id: input.entryId,
        storage_key: input.storageKey,
        kind: input.kind,
        mime_type: input.mimeType,
        caption: input.caption,
        taken_at: input.takenAt,
        message_id: input.messageId,
      });
      // Unique per message_id: a webhook redelivery is a no-op.
      if (error?.code === '23505') return false;
      if (error) throw new Error(`progress media: ${error.message}`);
      return true;
    },
  };
}
