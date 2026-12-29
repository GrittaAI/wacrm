-- Post-migration assertions for the CI job in
-- `.github/workflows/migrations.yml`.
--
-- `supabase db reset` already fails on any statement Postgres rejects,
-- so this is not about syntax. It's about the quieter failure: a
-- migration that applies cleanly and does nothing. Every DDL statement
-- in this repo is guarded with IF NOT EXISTS / ON CONFLICT so the files
-- can be re-run safely, and that same guard turns a typo'd object name
-- into a silent no-op with a green checkmark.
--
-- Keep this thin. It is a smoke test for "did the migrations actually
-- build the schema", not a spec of it — asserting every column here
-- would just be the migrations restated in a second place, drifting.
DO $$
BEGIN
  -- The core tables, from 001.
  IF to_regclass('public.messages') IS NULL THEN
    RAISE EXCEPTION 'public.messages is missing — migrations did not apply';
  END IF;
  IF to_regclass('public.whatsapp_config') IS NULL THEN
    RAISE EXCEPTION 'public.whatsapp_config is missing — migrations did not apply';
  END IF;

  -- Supabase provides the storage schema; migrations 016/020/023 write
  -- to it. If it is absent the bucket migrations silently accomplish
  -- nothing, which is precisely the case a plain "no errors" run hides.
  IF to_regclass('storage.buckets') IS NULL THEN
    RAISE EXCEPTION
      'storage.buckets is missing — the storage schema was not available when the bucket migrations ran';
  END IF;

  -- Buckets are UPSERTed, so their absence means the INSERT never ran.
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'chat-media') THEN
    RAISE EXCEPTION 'the chat-media bucket row was not created (migration 023)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'flow-media') THEN
    RAISE EXCEPTION 'the flow-media bucket row was not created (migration 016)';
  END IF;

  -- Account scoping (017) is load-bearing for every RLS policy.
  IF to_regclass('public.accounts') IS NULL THEN
    RAISE EXCEPTION 'public.accounts is missing — migration 017 did not apply';
  END IF;

  -- The BSUID index (040) is the only thing stopping a username-only
  -- WhatsApp sender from forking a new contact per inbound message. A
  -- typo in its name would apply cleanly and guarantee nothing.
  IF to_regclass('public.idx_contacts_account_wa_user_id') IS NULL THEN
    RAISE EXCEPTION
      'idx_contacts_account_wa_user_id is missing — migration 040 did not apply';
  END IF;

  -- 041 repairs create_broadcast_with_recipients, which 037/038 shipped
  -- with an ambiguous bare `RETURNING id, contact_id` (SQLSTATE 42702 on
  -- first call — plpgsql resolves names at execution, not CREATE, so a
  -- plain replay can't catch it). Assert the qualified form is what's
  -- actually installed.
  IF pg_get_functiondef(
       'public.create_broadcast_with_recipients(uuid,uuid,text,text,text,integer,uuid[],jsonb)'::regprocedure
     ) NOT LIKE '%RETURNING id, broadcast_recipients.contact_id%' THEN
    RAISE EXCEPTION
      'create_broadcast_with_recipients still has the ambiguous RETURNING — migration 041 did not apply';
  END IF;

  IF to_regprocedure(
       'public.create_broadcast_with_recipients(uuid,uuid,text,text,text,integer,uuid[],jsonb[])'
     ) IS NOT NULL THEN
    RAISE EXCEPTION
      'the JSONB[] overload of create_broadcast_with_recipients still exists — migration 049 did not apply';
  END IF;

  -- The failure-reason columns (042) are only ever written by the
  -- status webhook, which uses an untyped update — a missing column
  -- there is a runtime PostgREST error on every failed send, not a
  -- compile error.
  IF (
    SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'messages'
      AND column_name IN ('error_code', 'error_title', 'error_details')
  ) <> 3 THEN
    RAISE EXCEPTION
      'messages.error_code/error_title/error_details are missing — migration 042 did not apply';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND cmd IN ('SELECT', 'ALL')
      AND (roles && ARRAY['public', 'anon']::name[])
      AND (qual LIKE '%avatars%' OR qual LIKE '%flow-media%' OR qual LIKE '%chat-media%')
  ) THEN
    RAISE EXCEPTION
      'a storage SELECT policy on avatars/flow-media/chat-media still applies to anon — migration 043 did not apply';
  END IF;
  IF (
    SELECT COUNT(*) FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND cmd = 'SELECT'
      AND roles = ARRAY['authenticated']::name[]
      AND policyname IN (
        'Users can read their own avatar',
        'Members can read flow media',
        'Members can read chat media'
      )
  ) <> 3 THEN
    RAISE EXCEPTION
      'the scoped storage SELECT policies are missing — migration 043 did not apply';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(ARRAY[
      'public._bcast_bump(uuid,text,integer)',
      'public.recompute_broadcast_counts(uuid)',
      'public.claim_ai_reply_slot(uuid,integer)',
      'public.record_webhook_failure(uuid,integer)',
      'public.merge_duplicate_contacts()',
      'public.merge_duplicate_conversations()'
    ]::regprocedure[]) AS f(fn)
    WHERE has_function_privilege('anon', f.fn, 'EXECUTE')
       OR has_function_privilege('authenticated', f.fn, 'EXECUTE')
       OR NOT has_function_privilege('service_role', f.fn, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION
      'an internal SECURITY DEFINER function is still executable by anon/authenticated — migration 044 did not apply';
  END IF;

  -- 045 widens the automation_pending_executions status CHECK. It is a
  -- DROP + ADD by name, so a wrong constraint name would leave the old
  -- CHECK in place and every "wait for reply" park would be rejected at
  -- runtime, not at migration time.
  IF pg_get_constraintdef(
       (SELECT oid FROM pg_constraint
        WHERE conname = 'automation_pending_executions_status_check')
     ) NOT LIKE '%awaiting_reply%' THEN
    RAISE EXCEPTION
      'automation_pending_executions_status_check does not allow awaiting_reply — migration 045 did not apply';
  END IF;
  IF to_regclass('public.idx_automation_pending_awaiting_reply') IS NULL THEN
    RAISE EXCEPTION
      'idx_automation_pending_awaiting_reply is missing — migration 045 did not apply';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND column_default LIKE '%uuid_generate_v%'
  ) THEN
    RAISE EXCEPTION
      'a public column default still calls uuid-ossp; use gen_random_uuid() so a fresh hosted db push does not hit 42883';
  END IF;

  IF to_regprocedure('public.dashboard_overview(integer,text)') IS NULL THEN
    RAISE EXCEPTION 'public.dashboard_overview(integer, text) is missing — migration 059 did not apply';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'messages_track_conversation_times') THEN
    RAISE EXCEPTION 'messages_track_conversation_times trigger is missing — migration 059 did not apply';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'conversations_stamp_closed_at')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'deals_stamp_closed_at') THEN
    RAISE EXCEPTION 'closed_at triggers are missing — migration 059 did not apply';
  END IF;
  IF has_function_privilege('anon', 'public.dashboard_overview(integer,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can execute dashboard_overview — migration 059 grants are wrong';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'deals_stamp_call_booked_at') THEN
    RAISE EXCEPTION 'deals_stamp_call_booked_at trigger is missing — migration 071 did not apply';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'deals_fill_currency') THEN
    RAISE EXCEPTION 'deals_fill_currency trigger is missing — migration 075 did not apply';
  END IF;
  IF (SELECT column_default FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'accounts' AND column_name = 'default_currency')
     NOT LIKE '%INR%' THEN
    RAISE EXCEPTION 'accounts.default_currency does not default to INR — migration 075 did not apply';
  END IF;
  IF to_regprocedure('public.set_account_currency(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'set_account_currency is missing — migration 075 did not apply';
  END IF;
  IF has_function_privilege('anon', 'public.set_account_currency(uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can execute set_account_currency — migration 075 grants are wrong';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'deals' AND column_name = 'position'
        AND data_type = 'double precision' AND is_nullable = 'NO') THEN
    RAISE EXCEPTION 'deals.position (double precision, not null) is missing — migration 076 did not apply';
  END IF;
  IF to_regclass('public.idx_deals_stage_position') IS NULL THEN
    RAISE EXCEPTION 'idx_deals_stage_position is missing — migration 076 did not apply';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'deals_place_in_stage')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_deal_reorder') THEN
    RAISE EXCEPTION 'card order triggers are missing — migration 076 did not apply';
  END IF;
  IF to_regprocedure('public.move_deal(uuid,uuid,uuid,uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'move_deal is missing — migration 076 did not apply';
  END IF;
  IF has_function_privilege('anon', 'public.move_deal(uuid,uuid,uuid,uuid,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.renumber_stage_cards(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.backfill_deal_positions()', 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 076 grants are wrong (anon can move or renumber cards, or authenticated can back-fill)';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'audit_log' AND column_name = 'actor_kind')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'audit_log' AND column_name = 'actor_label') THEN
    RAISE EXCEPTION 'audit_log.actor_kind / actor_label are missing — migration 078 did not apply';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_contact_tags') THEN
    RAISE EXCEPTION 'audit_contact_tags trigger is missing — migration 078 did not apply';
  END IF;
  IF to_regclass('public.audit_log_record_idx') IS NULL THEN
    RAISE EXCEPTION 'audit_log_record_idx is missing — migration 078 did not apply';
  END IF;
  IF to_regprocedure('public.card_activity(uuid,text,timestamp with time zone,text,integer,text)') IS NULL THEN
    RAISE EXCEPTION 'card_activity is missing — migration 078 did not apply';
  END IF;
  IF has_function_privilege('anon', 'public.card_activity(uuid,text,timestamp with time zone,text,integer,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.can_view_deal_row(uuid,uuid,uuid,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.card_activity(uuid,text,timestamp with time zone,text,integer,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 078 grants are wrong (anon can read card history, authenticated can call can_view_deal_row, or members cannot read it)';
  END IF;
  -- 078's two fixes: the deals.contact_id index (agent_has_contact) and
  -- the notification's chat key checked at commit (contact deletes).
  IF to_regclass('public.deals_contact_idx') IS NULL THEN
    RAISE EXCEPTION 'deals_contact_idx is missing — migration 078 did not apply';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'notifications_conversation_id_fkey'
                   AND conrelid = 'public.notifications'::regclass
                   AND condeferrable AND condeferred) THEN
    RAISE EXCEPTION 'notifications_conversation_id_fkey is not DEFERRABLE INITIALLY DEFERRED — migration 078 did not apply';
  END IF;
  -- 079: a card's assignee is compared with the caller's profile id,
  -- and deleting a contact clears its cards' chat link.
  IF to_regprocedure('public.my_profile_id()') IS NULL
     OR NOT has_function_privilege('authenticated', 'public.my_profile_id()', 'EXECUTE') THEN
    RAISE EXCEPTION 'my_profile_id is missing or members cannot call it — migration 079 did not apply';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policy
                 WHERE polname = 'deals_select' AND polrelid = 'public.deals'::regclass
                   AND pg_get_expr(polqual, polrelid) LIKE '%my_profile_id()%')
     OR NOT EXISTS (SELECT 1 FROM pg_policy
                 WHERE polname = 'deals_update' AND polrelid = 'public.deals'::regclass
                   AND pg_get_expr(polqual, polrelid) LIKE '%my_profile_id()%') THEN
    RAISE EXCEPTION 'deals_select / deals_update still compare assigned_to with the user id — migration 079 did not apply';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'deals_conversation_id_fkey'
                   AND conrelid = 'public.deals'::regclass
                   AND confdeltype = 'n') THEN
    RAISE EXCEPTION 'deals_conversation_id_fkey is not ON DELETE SET NULL — migration 079 did not apply';
  END IF;
  IF to_regclass('public.idx_deals_conversation') IS NULL THEN
    RAISE EXCEPTION 'idx_deals_conversation is missing — migration 079 did not apply';
  END IF;
  -- 080: lead source on contacts and cards, kept by the database.
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'contacts' AND column_name = 'lead_source' AND is_nullable = 'NO')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'deals' AND column_name = 'lead_source' AND is_nullable = 'NO') THEN
    RAISE EXCEPTION 'lead_source is missing or nullable on contacts/deals — migration 080 did not apply';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'contacts_keep_lead_source' AND tgrelid = 'public.contacts'::regclass AND tgenabled <> 'D')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'deals_keep_lead_source' AND tgrelid = 'public.deals'::regclass AND tgenabled <> 'D') THEN
    RAISE EXCEPTION 'the keep-first-lead-source triggers are missing — migration 080 did not apply';
  END IF;
  IF to_regclass('public.website_forms') IS NULL
     OR has_table_privilege('authenticated', 'public.website_forms', 'SELECT')
     OR has_table_privilege('anon', 'public.website_forms', 'SELECT')
     OR to_regclass('public.website_form_contact_posts') IS NULL
     OR has_table_privilege('authenticated', 'public.website_form_contact_posts', 'SELECT')
     OR has_table_privilege('anon', 'public.website_form_contact_posts', 'SELECT') THEN
    RAISE EXCEPTION 'website_forms / website_form_contact_posts are missing or readable by a browser role — migration 080 did not apply';
  END IF;
  IF to_regprocedure('public.open_enquiry_for_contact(uuid,uuid,uuid,text,jsonb)') IS NULL
     OR has_function_privilege('authenticated', 'public.open_enquiry_for_contact(uuid,uuid,uuid,text,jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.backfill_lead_sources(text,integer)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.website_form_settings(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.update_website_form(uuid,text[],text,boolean,text[])', 'EXECUTE')
     OR to_regprocedure('public.update_website_form(uuid,text[],text,boolean)') IS NOT NULL
     OR NOT has_function_privilege('authenticated', 'public.website_form_add_site(uuid,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.website_form_add_site(uuid,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.website_form_dismiss_refused(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.website_form_dismiss_refused(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.website_form_take_slot(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.website_form_take_known(uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.website_form_note_refused(text,text,integer)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.website_form_take_known(uuid,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.website_form_note_refused(text,text,integer)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.filter_contacts_by_tags(uuid[],text,integer,integer,text[])', 'EXECUTE')
     OR to_regprocedure('public.website_form_keys()') IS NULL
     OR has_function_privilege('authenticated', 'public.website_form_keys()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.website_form_keys()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.website_form_take_notice(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.website_form_take_notice(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 080 functions or grants are wrong';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'contacts_website_form_post' AND tgrelid = 'public.contacts'::regclass AND tgenabled <> 'D') THEN
    RAISE EXCEPTION 'contacts_website_form_post is missing — migration 080 did not apply';
  END IF;

  -- 081: lead sheets are server-only, and hidden chats are hidden by the policies.
  IF to_regclass('public.lead_sheets') IS NULL
     OR has_table_privilege('authenticated', 'public.lead_sheets', 'SELECT')
     OR has_table_privilege('authenticated', 'public.lead_sheet_rows', 'SELECT')
     OR has_function_privilege('authenticated', 'public.sheet_add_leads(uuid,jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.sheet_finish_sync(uuid,jsonb,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.chat_scope(uuid,uuid)', 'EXECUTE')
     OR NOT EXISTS (SELECT 1 FROM pg_policy
                    WHERE polname = 'conversations_select' AND polrelid = 'public.conversations'::regclass
                      AND pg_get_expr(polqual, polrelid) LIKE '%chat_hidden%')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'accounts_guard_leads_only' AND tgrelid = 'public.accounts'::regclass AND tgenabled <> 'D') THEN
    RAISE EXCEPTION 'lead sheets / leads only are missing or open to a browser role — migration 081 did not apply';
  END IF;

  RAISE NOTICE 'schema verification passed';
END
$$;

-- Two things this file has already been burned by, both verified in CI
-- rather than assumed:
--
-- 1. It must contain EXACTLY ONE statement. `supabase db query --file`
--    sends the whole file as a prepared statement, and a second
--    top-level statement fails with the distinctly unhelpful "cannot
--    insert multiple commands into a prepared statement" (commit
--    f91a6c8). Add assertions INSIDE the DO block above; do not append
--    a second one.
--
-- 2. A RAISE in here really does fail the job. A deliberately false
--    assertion (commit 42c7db0, run 31579334056) surfaced as
--    `failed to execute query: error: ...` and exited 1. This is not a
--    decorative green tick.
