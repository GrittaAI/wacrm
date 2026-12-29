-- ============================================================
-- 081: Google Sheet leads, and accounts that show only their leads.
--
-- Two things (docs/DECISIONS.md, 2026-12-29):
--
-- A. Lead sheets. An owner or admin pastes a Google Sheet link; every
--    row becomes a card on the board and stage they pick, with source
--    "Meta lead form". The app reads the sheet each minute outside the
--    database and calls sheet_add_leads() only when it changed, so a
--    quiet sheet never wakes the database.
--      lead_sheets       one connected tab: where it is, which columns
--                        hold what, which board it feeds, how it went;
--      lead_sheet_rows   the rows already taken, so a row is only ever
--                        taken once, and the ones that need fixing.
--    Both are server-only (no browser role reads them); Settings goes
--    through /api/lead-sheets.
--
-- B. accounts.leads_only. When on, nobody in the account (owner
--    included) sees a chat unless the person has a card on a board or is
--    a coaching client. Every message is still saved, so the switch can
--    be turned off again with nothing lost; what is hidden is hidden by
--    the database, not by the screen:
--      chat_hidden(account, contact)     the rule for chats;
--      contact_hidden(account, contact)  the same for people the CRM
--                                        only knows from such a chat
--                                        (someone added by hand or
--                                        imported stays in Contacts);
--    used by the policies on conversations (messages and reactions
--    follow their conversation), contacts (their tags, notes and the
--    rest follow), notifications and the activity log, by
--    dashboard_overview, and by the server where it works without a
--    person (webhook, live events, public API).
--    Off by default: no account changes until its owner turns it on.
-- ============================================================

SET LOCAL lock_timeout = '5s';

-- ------------------------------------------------------------
-- 1. The switch. Only the owner may turn it (it decides what every
--    admin sees), whichever way the row is written.
-- ------------------------------------------------------------
ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS leads_only BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.guard_leads_only()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.leads_only IS DISTINCT FROM OLD.leads_only
     AND auth.uid() IS NOT NULL
     AND NOT is_account_member(NEW.id, 'owner') THEN
    RAISE EXCEPTION 'Only the owner can change which chats are shown' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.guard_leads_only() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.guard_leads_only() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS accounts_guard_leads_only ON public.accounts;
CREATE TRIGGER accounts_guard_leads_only BEFORE UPDATE OF leads_only ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.guard_leads_only();

-- ------------------------------------------------------------
-- 2. The rule. SECURITY DEFINER so policies can use it without
--    recursing into the policies of the tables it reads.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.chat_hidden(p_account_id UUID, p_contact_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM accounts a WHERE a.id = p_account_id AND a.leads_only)
    AND NOT EXISTS (SELECT 1 FROM deals d WHERE d.contact_id = p_contact_id AND d.account_id = p_account_id)
    AND NOT EXISTS (SELECT 1 FROM coaching_clients cc WHERE cc.contact_id = p_contact_id AND cc.account_id = p_account_id)
$$;

-- People the CRM knows only because they wrote to the number. A row
-- being inserted isn't found here yet, so INSERT ... RETURNING works.
CREATE OR REPLACE FUNCTION public.contact_hidden(p_account_id UUID, p_contact_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT chat_hidden(p_account_id, p_contact_id)
    AND EXISTS (
      SELECT 1 FROM contacts c
      WHERE c.id = p_contact_id
        AND (c.lead_source IN ('whatsapp', 'meta_ad')
             OR (c.lead_source = 'other'
                 AND EXISTS (SELECT 1 FROM conversations v WHERE v.contact_id = c.id)))
    )
$$;

-- By the chat's own id, for rows that only carry that.
CREATE OR REPLACE FUNCTION public.conversation_hidden(p_conversation_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT chat_hidden(v.account_id, v.contact_id) FROM conversations v WHERE v.id = p_conversation_id), false)
$$;

-- For the server's work without a person: what an incoming message may
-- do. 'open' = the account shows everything, 'lead' = leads only and
-- this is one, 'hidden' = leads only and this isn't.
CREATE OR REPLACE FUNCTION public.chat_scope(p_account_id UUID, p_contact_id UUID)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = p_account_id AND a.leads_only) THEN 'open'
    WHEN chat_hidden(p_account_id, p_contact_id) THEN 'hidden'
    ELSE 'lead' END
$$;

-- Which of these contacts are hidden, for the public API's lists.
CREATE OR REPLACE FUNCTION public.hidden_contacts(p_account_id UUID, p_contact_ids UUID[], p_chats BOOLEAN)
RETURNS UUID[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(array_agg(x.id), '{}')
  FROM unnest(p_contact_ids) AS x(id)
  WHERE CASE WHEN p_chats THEN chat_hidden(p_account_id, x.id) ELSE contact_hidden(p_account_id, x.id) END
$$;

-- Whether the caller's own account has the mode on (a person belongs to
-- one account). Policies ask it as (SELECT my_leads_only()), which runs
-- once per query, so an account that shows everything pays nothing per row.
CREATE OR REPLACE FUNCTION public.my_leads_only()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles p JOIN accounts a ON a.id = p.account_id
    WHERE p.user_id = auth.uid() AND a.leads_only)
$$;

-- Whether an activity log entry is about a hidden person: the person,
-- their chat, or a note, card or client record that names them.
CREATE OR REPLACE FUNCTION public.audit_entry_hidden(p_account_id UUID, p_table TEXT, p_id TEXT, p_changes JSONB)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH entry AS (
    SELECT CASE WHEN p_id ~ '^[0-9a-f-]{36}$' THEN p_id::uuid END AS id
  )
  SELECT COALESCE(CASE p_table
      WHEN 'contacts' THEN (SELECT contact_hidden(p_account_id, e.id) FROM entry e)
      WHEN 'conversations' THEN (SELECT conversation_hidden(e.id) FROM entry e)
      WHEN 'contact_notes' THEN (SELECT contact_hidden(p_account_id, n.contact_id) FROM entry e JOIN contact_notes n ON n.id = e.id)
    END, false)
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(p_changes -> 'contact_id') = 'array' THEN p_changes -> 'contact_id' ELSE '[]'::jsonb END) AS c(id)
      WHERE c.id ~ '^[0-9a-f-]{36}$' AND contact_hidden(p_account_id, c.id::uuid))
$$;

-- Adding someone by hand (or by import, or the public API) whose number
-- already belongs to a hidden person: that person becomes the one being
-- added, as if new, so nothing says they had written. Their chat stays
-- hidden until they have a card. NULL when there is no such person.
CREATE OR REPLACE FUNCTION public.adopt_hidden_contact(
  p_account_id UUID, p_phone TEXT, p_name TEXT, p_email TEXT, p_company TEXT, p_source TEXT, p_as_user UUID DEFAULT NULL)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_id UUID;
BEGIN
  IF v_uid IS NOT NULL AND NOT is_account_member(p_account_id, 'agent') THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;
  IF NOT (p_source = ANY (lead_source_values())) OR p_source IN ('whatsapp', 'meta_ad') THEN
    RAISE EXCEPTION 'Unknown lead source' USING ERRCODE = '22023';
  END IF;
  SELECT c.id INTO v_id FROM contacts c
  WHERE c.account_id = p_account_id
    AND c.phone_normalized = regexp_replace(p_phone, '\D', '', 'g')
    AND c.phone_normalized <> ''
    AND contact_hidden(p_account_id, c.id)
  FOR UPDATE;
  IF v_id IS NULL THEN RETURN NULL; END IF;
  -- keep_first_lead_source (080) lets only a person change a source: the
  -- server names whom it adds the contact for.
  IF v_uid IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM profiles p WHERE p.user_id = p_as_user AND p.account_id = p_account_id) THEN
      RAISE EXCEPTION 'No such member' USING ERRCODE = '22023';
    END IF;
    PERFORM set_config('app.user_id', p_as_user::text, true);
  END IF;
  UPDATE contacts SET
    user_id = COALESCE(v_uid, p_as_user),
    name = COALESCE(NULLIF(btrim(p_name), ''), phone),
    email = NULLIF(btrim(p_email), ''),
    company = NULLIF(btrim(p_company), ''),
    lead_source = p_source,
    lead_source_detail = '{}'::jsonb,
    updated_at = now()
  WHERE id = v_id;
  IF v_uid IS NULL THEN PERFORM set_config('app.user_id', '', true); END IF;
  RETURN v_id;
END;
$$;

ALTER FUNCTION public.my_leads_only() OWNER TO postgres;
ALTER FUNCTION public.audit_entry_hidden(UUID, TEXT, TEXT, JSONB) OWNER TO postgres;
ALTER FUNCTION public.adopt_hidden_contact(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.my_leads_only() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.audit_entry_hidden(UUID, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.adopt_hidden_contact(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_leads_only() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.audit_entry_hidden(UUID, TEXT, TEXT, JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.adopt_hidden_contact(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, UUID) TO authenticated, service_role;
ALTER FUNCTION public.chat_hidden(UUID, UUID) OWNER TO postgres;
ALTER FUNCTION public.contact_hidden(UUID, UUID) OWNER TO postgres;
ALTER FUNCTION public.conversation_hidden(UUID) OWNER TO postgres;
ALTER FUNCTION public.chat_scope(UUID, UUID) OWNER TO postgres;
ALTER FUNCTION public.hidden_contacts(UUID, UUID[], BOOLEAN) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.chat_hidden(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.contact_hidden(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.conversation_hidden(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.chat_scope(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hidden_contacts(UUID, UUID[], BOOLEAN) FROM PUBLIC, anon, authenticated;
-- Policies run as the caller, so the browser role needs these three.
GRANT EXECUTE ON FUNCTION public.chat_hidden(UUID, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.contact_hidden(UUID, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.conversation_hidden(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.chat_scope(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.hidden_contacts(UUID, UUID[], BOOLEAN) TO service_role;

-- ------------------------------------------------------------
-- 3. Policies.
-- ------------------------------------------------------------
-- Chats (065/070's rules, and not hidden). messages and
-- message_reactions reach their conversation through this policy, so
-- they follow it.
DROP POLICY IF EXISTS conversations_select ON public.conversations;
DROP POLICY IF EXISTS conversations_insert ON public.conversations;
DROP POLICY IF EXISTS conversations_update ON public.conversations;
DROP POLICY IF EXISTS conversations_delete ON public.conversations;
CREATE POLICY conversations_select ON public.conversations FOR SELECT
  USING (can_view_conversation(account_id, assigned_agent_id) AND NOT ((SELECT my_leads_only()) AND chat_hidden(account_id, contact_id)));
CREATE POLICY conversations_insert ON public.conversations FOR INSERT
  WITH CHECK (can_work_conversation(account_id, assigned_agent_id) AND NOT ((SELECT my_leads_only()) AND chat_hidden(account_id, contact_id)));
CREATE POLICY conversations_update ON public.conversations FOR UPDATE
  USING (can_work_conversation(account_id, assigned_agent_id) AND NOT ((SELECT my_leads_only()) AND chat_hidden(account_id, contact_id)))
  WITH CHECK (can_work_conversation(account_id, assigned_agent_id) AND NOT ((SELECT my_leads_only()) AND chat_hidden(account_id, contact_id)));
CREATE POLICY conversations_delete ON public.conversations FOR DELETE
  USING (is_account_member(account_id, 'admin') AND NOT ((SELECT my_leads_only()) AND chat_hidden(account_id, contact_id)));

-- Contacts: 070's row check, and not hidden. Everything that asks
-- whether a contact may be seen (the policy, card activity) uses it.
CREATE OR REPLACE FUNCTION public.can_view_contact_row(
  target_account_id UUID,
  p_contact_id UUID,
  p_creator UUID
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  -- a.leads_only first: the check costs nothing while the mode is off.
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    JOIN accounts a ON a.id = p.account_id
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      AND (
        p.account_role IN ('owner', 'admin', 'viewer')
        OR (p.account_role = 'agent'
            AND public.agent_has_contact(p_contact_id, p_creator, p.user_id))
      )
      AND (NOT a.leads_only OR NOT contact_hidden(target_account_id, p_contact_id))
  );
$$;
ALTER FUNCTION public.can_view_contact_row(UUID, UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.can_view_contact_row(UUID, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_contact_row(UUID, UUID, UUID) TO authenticated, service_role;

DROP POLICY IF EXISTS contacts_delete ON public.contacts;
CREATE POLICY contacts_delete ON public.contacts FOR DELETE
  USING (is_account_member(account_id, 'admin') AND NOT ((SELECT my_leads_only()) AND contact_hidden(account_id, id)));

-- Which ad someone came from names them too.
DROP POLICY IF EXISTS ad_referrals_select ON public.ad_referrals;
CREATE POLICY ad_referrals_select ON public.ad_referrals FOR SELECT USING (
  (member_role(account_id) IN ('owner', 'admin', 'viewer')
   AND (contact_id IS NULL OR NOT ((SELECT my_leads_only()) AND contact_hidden(account_id, contact_id))))
  OR (member_role(account_id) = 'agent'
      AND contact_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = ad_referrals.contact_id))
);

-- Alerts already sent about a chat that is hidden now.
DROP POLICY IF EXISTS notifications_select ON public.notifications;
CREATE POLICY notifications_select ON public.notifications FOR SELECT
  USING (auth.uid() = user_id AND (conversation_id IS NULL OR NOT ((SELECT my_leads_only()) AND conversation_hidden(conversation_id))));

-- The activity log.
DROP POLICY IF EXISTS audit_log_select ON public.audit_log;
CREATE POLICY audit_log_select ON public.audit_log FOR SELECT USING (
  (is_account_member(account_id, 'owner')
   OR (is_account_member(account_id, 'admin') AND NOT owner_only))
  AND NOT ((SELECT my_leads_only()) AND audit_entry_hidden(account_id, record_table, record_id, changes))
);

-- What flows and automations did with someone hidden now (a run's events
-- follow the run).
DROP POLICY IF EXISTS flow_runs_select ON public.flow_runs;
CREATE POLICY flow_runs_select ON public.flow_runs FOR SELECT
  USING (is_account_member(account_id, 'admin')
         AND (contact_id IS NULL OR NOT ((SELECT my_leads_only()) AND chat_hidden(account_id, contact_id))));
DROP POLICY IF EXISTS automation_logs_select ON public.automation_logs;
CREATE POLICY automation_logs_select ON public.automation_logs FOR SELECT
  USING (is_account_member(account_id, 'admin')
         AND (contact_id IS NULL OR NOT ((SELECT my_leads_only()) AND chat_hidden(account_id, contact_id))));

-- ------------------------------------------------------------
-- 4. The Dashboard: 080's function; it runs past the policies, so it
--    leaves hidden chats and people out itself (v_leads_only first: an
--    account that shows everything pays nothing for the check).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dashboard_overview(p_days integer, p_tz text DEFAULT 'UTC'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_account UUID;
  v_uid UUID := auth.uid();
  v_pid UUID;  -- the caller's profile id: deals.assigned_to holds one (079)
  v_all BOOLEAN := false;
  v_leads_only BOOLEAN := false;  -- 081
  v_manager BOOLEAN := false;
  v_role account_role_enum;
  v_tz TEXT := 'UTC';
  v_now TIMESTAMPTZ := now();
  v_start TIMESTAMPTZ;
  v_prev_start TIMESTAMPTZ;
  v_prev_end TIMESTAMPTZ;
  v_unit TEXT;
  v_step INTERVAL;
  v_target INTEGER;
  v_attention JSONB;
  v_replies JSONB;
  v_volume JSONB;
  v_kpis JSONB;
  v_pipeline JSONB;
  v_campaigns JSONB;
  v_setup JSONB;
  v_sales JSONB;
  v_has_enquiries BOOLEAN;
BEGIN
  SELECT p.account_id, p.account_role, p.id
    INTO v_account, v_role, v_pid
  FROM profiles p
  WHERE p.user_id = auth.uid();

  -- Owners, admins and viewers see the whole account; agents see their
  -- own chats and deals. Broadcast and automation numbers are for
  -- owners and admins only (070).
  v_all := v_role IN ('owner', 'admin', 'viewer');
  v_manager := v_role IN ('owner', 'admin');

  IF v_account IS NULL THEN
    RAISE EXCEPTION 'caller is not a member of an account' USING ERRCODE = '42501';
  END IF;

  SELECT a.leads_only INTO v_leads_only FROM accounts a WHERE a.id = v_account;

  IF p_days IS NULL OR p_days NOT IN (1, 7, 30, 90) THEN
    RAISE EXCEPTION 'p_days must be one of 1, 7, 30, 90' USING ERRCODE = '22023';
  END IF;

  IF p_tz IS NOT NULL THEN
    BEGIN
      PERFORM v_now AT TIME ZONE p_tz;
      v_tz := p_tz;
    EXCEPTION WHEN invalid_parameter_value THEN
      v_tz := 'UTC';
    END;
  END IF;

  v_start := (date_trunc('day', v_now AT TIME ZONE v_tz) - make_interval(days => p_days - 1)) AT TIME ZONE v_tz;
  v_prev_start := v_start - make_interval(days => p_days);
  v_prev_end := v_now - make_interval(days => p_days);
  v_unit := CASE WHEN p_days = 1 THEN 'hour' ELSE 'day' END;
  v_step := CASE WHEN p_days = 1 THEN interval '1 hour' ELSE interval '1 day' END;

  SELECT a.reply_target_minutes INTO v_target FROM accounts a WHERE a.id = v_account;
  v_target := COALESCE(v_target, 5);

  WITH awaiting AS (
    SELECT
      c.id,
      c.contact_id,
      c.assigned_agent_id,
      c.last_message_text,
      c.last_inbound_at,
      (c.ai_autoreply_disabled AND c.ai_handoff_summary IS NOT NULL) AS handed_off,
      COALESCE((
        SELECT min(m.created_at)
        FROM messages m
        WHERE m.conversation_id = c.id
          AND m.sender_type = 'customer'
          AND m.created_at > COALESCE(c.last_reply_at, '-infinity'::timestamptz)
      ), c.last_inbound_at) AS waiting_since
    FROM conversations c
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid) AND (NOT v_leads_only OR NOT chat_hidden(v_account, c.contact_id))
      AND c.status <> 'closed'
      AND c.last_inbound_at IS NOT NULL
      AND (c.last_reply_at IS NULL OR c.last_reply_at < c.last_inbound_at)
  ),
  failed AS (
    SELECT m.id, m.conversation_id, m.content_text, m.error_code, m.error_title, m.created_at,
           ct.name AS contact_name, ct.phone AS contact_phone
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    LEFT JOIN contacts ct ON ct.id = c.contact_id
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid) AND (NOT v_leads_only OR NOT chat_hidden(v_account, c.contact_id))
      AND m.sender_type <> 'customer'
      AND m.status = 'failed'
      AND m.created_at >= v_now - interval '24 hours'
  )
  SELECT jsonb_build_object(
    'waiting', (SELECT count(*) FROM awaiting),
    'oldestWaitingSince', (SELECT min(waiting_since) FROM awaiting),
    'waitingOverTarget', (SELECT count(*) FROM awaiting WHERE waiting_since < v_now - make_interval(mins => v_target)),
    'unassigned', (
      SELECT count(*) FROM conversations c
      WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid) AND (NOT v_leads_only OR NOT chat_hidden(v_account, c.contact_id)) AND c.status = 'open' AND c.assigned_agent_id IS NULL
    ),
    'windowsClosing', (
      SELECT count(*) FROM awaiting
      WHERE last_inbound_at > v_now - interval '24 hours'
        AND last_inbound_at <= v_now - interval '22 hours'
    ),
    'failed', (SELECT count(*) FROM failed),
    'failedMessages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id,
        'conversationId', f.conversation_id,
        'contactName', f.contact_name,
        'contactPhone', f.contact_phone,
        'preview', left(f.content_text, 120),
        'errorCode', f.error_code,
        'errorTitle', f.error_title,
        'at', f.created_at
      ) ORDER BY f.created_at DESC)
      FROM (SELECT * FROM failed ORDER BY created_at DESC LIMIT 10) f
    ), '[]'::jsonb),
    'queue', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'conversationId', q.id,
        'contactName', ct.name,
        'contactPhone', ct.phone,
        'avatarUrl', ct.avatar_url,
        'preview', left(q.last_message_text, 120),
        'waitingSince', q.waiting_since,
        'windowClosesAt', q.last_inbound_at + interval '24 hours',
        'assignedAgentId', q.assigned_agent_id,
        'handedOff', COALESCE(q.handed_off, false)
      ) ORDER BY q.waiting_since)
      FROM (SELECT * FROM awaiting ORDER BY waiting_since LIMIT 6) q
      LEFT JOIN contacts ct ON ct.id = q.contact_id
    ), '[]'::jsonb)
  ) INTO v_attention;

  WITH msgs AS (
    SELECT m.id, m.conversation_id, m.sender_type, m.ai_generated, m.status, m.created_at
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid) AND (NOT v_leads_only OR NOT chat_hidden(v_account, c.contact_id))
      AND m.created_at >= v_prev_start - interval '1 day'
  ),
  streams AS (
    SELECT
      'human'::text AS kind,
      conversation_id,
      created_at,
      sender_type = 'customer' AS is_customer,
      lag(sender_type = 'customer') OVER (PARTITION BY conversation_id ORDER BY created_at, id) AS prev_customer
    FROM msgs
    WHERE sender_type = 'customer' OR (sender_type = 'agent' AND status <> 'failed')
    UNION ALL
    SELECT
      'ai'::text,
      conversation_id,
      created_at,
      sender_type = 'customer',
      lag(sender_type = 'customer') OVER (PARTITION BY conversation_id ORDER BY created_at, id)
    FROM msgs
    WHERE sender_type = 'customer' OR (ai_generated AND status <> 'failed')
  ),
  turns AS (
    SELECT
      s.kind,
      s.created_at AS asked_at,
      r.sender_id AS reply_agent,
      extract(epoch FROM r.created_at - s.created_at) / 60.0 AS minutes
    FROM streams s
    CROSS JOIN LATERAL (
      SELECT m2.sender_id, m2.created_at
      FROM messages m2
      WHERE m2.conversation_id = s.conversation_id
        AND m2.created_at > s.created_at
        AND m2.status <> 'failed'
        AND CASE WHEN s.kind = 'human' THEN m2.sender_type = 'agent' ELSE m2.ai_generated END
      ORDER BY m2.created_at, m2.id
      LIMIT 1
    ) r
    WHERE s.is_customer
      AND s.prev_customer IS NOT TRUE
      AND s.created_at >= v_prev_start
  ),
  members AS (
    SELECT p.user_id, p.full_name, p.avatar_url, p.account_role
    FROM profiles p
    WHERE p.account_id = v_account
  )
  SELECT jsonb_build_object(
    'medianHuman', (
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
      FROM turns WHERE kind = 'human' AND asked_at >= v_start
    ),
    'medianHumanPrevious', (
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
      FROM turns WHERE kind = 'human' AND asked_at >= v_prev_start AND asked_at < v_prev_end
    ),
    'team', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'userId', mb.user_id,
        'name', mb.full_name,
        'avatarUrl', mb.avatar_url,
        'role', mb.account_role,
        'presence', mp.status,
        'lastSeenAt', mp.last_seen_at,
        'open', (
          SELECT count(*) FROM conversations c
          WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid) AND (NOT v_leads_only OR NOT chat_hidden(v_account, c.contact_id)) AND c.status <> 'closed' AND c.assigned_agent_id = mb.user_id
        ),
        'replies', (
          SELECT count(*) FROM turns
          WHERE kind = 'human' AND reply_agent = mb.user_id AND asked_at >= v_start
        ),
        'medianMinutes', (
          SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
          FROM turns
          WHERE kind = 'human' AND reply_agent = mb.user_id AND asked_at >= v_start
        )
      ) ORDER BY mb.full_name NULLS LAST)
      FROM members mb
      LEFT JOIN member_presence mp ON mp.user_id = mb.user_id AND mp.account_id = v_account
    ), '[]'::jsonb),
    'ai', jsonb_build_object(
      'replies', (
        SELECT count(*)
        FROM messages m
        JOIN conversations c ON c.id = m.conversation_id
        WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid) AND (NOT v_leads_only OR NOT chat_hidden(v_account, c.contact_id)) AND m.ai_generated AND m.created_at >= v_start
      ),
      'medianMinutes', (
        SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
        FROM turns WHERE kind = 'ai' AND asked_at >= v_start
      )
    )
  ) INTO v_replies;

  WITH buckets AS (
    SELECT b
    FROM generate_series(
      date_trunc(v_unit, v_start AT TIME ZONE v_tz),
      date_trunc(v_unit, v_now AT TIME ZONE v_tz),
      v_step
    ) AS b
  ),
  period_msgs AS (
    SELECT m.sender_type, m.created_at AT TIME ZONE v_tz AS local_at
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid) AND (NOT v_leads_only OR NOT chat_hidden(v_account, c.contact_id))
      AND m.created_at >= v_start
  ),
  msg_counts AS (
    SELECT date_trunc(v_unit, local_at) AS b,
           count(*) FILTER (WHERE sender_type = 'customer') AS incoming,
           count(*) FILTER (WHERE sender_type <> 'customer') AS outgoing
    FROM period_msgs
    GROUP BY 1
  ),
  conv_counts AS (
    SELECT date_trunc(v_unit, created_at AT TIME ZONE v_tz) AS b, count(*) AS n
    FROM conversations
    WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND (NOT v_leads_only OR NOT chat_hidden(v_account, contact_id)) AND created_at >= v_start
    GROUP BY 1
  ),
  resolved_counts AS (
    SELECT date_trunc(v_unit, closed_at AT TIME ZONE v_tz) AS b, count(*) AS n
    FROM conversations
    WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND (NOT v_leads_only OR NOT chat_hidden(v_account, contact_id)) AND status = 'closed' AND closed_at >= v_start
    GROUP BY 1
  ),
  won_counts AS (
    SELECT date_trunc(v_unit, closed_at AT TIME ZONE v_tz) AS b, count(*) AS n
    FROM deals
    WHERE account_id = v_account AND (v_all OR assigned_to = v_pid OR user_id = v_uid OR (contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = deals.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND status = 'won' AND closed_at >= v_start
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'series', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        't', to_char(bk.b, 'YYYY-MM-DD"T"HH24":"MI'),
        'incoming', COALESCE(mc.incoming, 0),
        'outgoing', COALESCE(mc.outgoing, 0),
        'newConversations', COALESCE(cc.n, 0),
        'resolved', COALESCE(rc.n, 0),
        'dealsWon', COALESCE(wc.n, 0)
      ) ORDER BY bk.b)
      FROM buckets bk
      LEFT JOIN msg_counts mc ON mc.b = bk.b
      LEFT JOIN conv_counts cc ON cc.b = bk.b
      LEFT JOIN resolved_counts rc ON rc.b = bk.b
      LEFT JOIN won_counts wc ON wc.b = bk.b
    ), '[]'::jsonb),
    'hourly', (
      SELECT jsonb_agg(COALESCE(h.n, 0) ORDER BY hr.hour)
      FROM generate_series(0, 23) AS hr(hour)
      LEFT JOIN (
        SELECT extract(hour FROM local_at)::int AS hour, count(*) AS n
        FROM period_msgs
        WHERE sender_type = 'customer'
        GROUP BY 1
      ) h ON h.hour = hr.hour
    )
  ) INTO v_volume;

  SELECT jsonb_build_object(
    'newConversations', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND (NOT v_leads_only OR NOT chat_hidden(v_account, contact_id)) AND created_at >= v_start
    ),
    'newConversationsPrevious', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND (NOT v_leads_only OR NOT chat_hidden(v_account, contact_id)) AND created_at >= v_prev_start AND created_at < v_prev_end
    ),
    'resolved', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND (NOT v_leads_only OR NOT chat_hidden(v_account, contact_id)) AND status = 'closed' AND closed_at >= v_start
    ),
    'resolvedPrevious', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND (NOT v_leads_only OR NOT chat_hidden(v_account, contact_id)) AND status = 'closed' AND closed_at >= v_prev_start AND closed_at < v_prev_end
    ),
    'dealsWon', (
      SELECT count(*) FROM deals
      WHERE account_id = v_account AND (v_all OR assigned_to = v_pid OR user_id = v_uid OR (contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = deals.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND status = 'won' AND closed_at >= v_start
    ),
    'dealsWonPrevious', (
      SELECT count(*) FROM deals
      WHERE account_id = v_account AND (v_all OR assigned_to = v_pid OR user_id = v_uid OR (contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = deals.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND status = 'won' AND closed_at >= v_prev_start AND closed_at < v_prev_end
    ),
    'dealsWonValue', (
      SELECT COALESCE(sum(value), 0) FROM deals
      WHERE account_id = v_account AND (v_all OR assigned_to = v_pid OR user_id = v_uid OR (contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = deals.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND status = 'won' AND closed_at >= v_start
    ),
    'broadcastDelivered', (
      SELECT COALESCE(sum(delivered_count), 0) FROM broadcasts
      WHERE v_manager AND account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_start
    ),
    'broadcastRead', (
      SELECT COALESCE(sum(read_count), 0) FROM broadcasts
      WHERE v_manager AND account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_start
    ),
    'broadcastDeliveredPrevious', (
      SELECT COALESCE(sum(delivered_count), 0) FROM broadcasts
      WHERE v_manager AND account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_prev_start
        AND COALESCE(scheduled_at, created_at) < v_prev_end
    ),
    'broadcastReadPrevious', (
      SELECT COALESCE(sum(read_count), 0) FROM broadcasts
      WHERE v_manager AND account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_prev_start
        AND COALESCE(scheduled_at, created_at) < v_prev_end
    )
  ) INTO v_kpis;

  SELECT jsonb_build_object(
    'pipelines', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', pl.id, 'name', pl.name) ORDER BY pl.created_at, pl.id)
      FROM pipelines pl
      WHERE pl.account_id = v_account
    ), '[]'::jsonb),
    'stages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id,
        'pipelineId', s.pipeline_id,
        'name', s.name,
        'color', s.color,
        'dealCount', (SELECT count(*) FROM deals d WHERE d.stage_id = s.id AND (v_all OR d.assigned_to = v_pid OR d.user_id = v_uid OR (d.contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = d.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND d.status = 'open'),
        'totalValue', (SELECT COALESCE(sum(d.value), 0) FROM deals d WHERE d.stage_id = s.id AND (v_all OR d.assigned_to = v_pid OR d.user_id = v_uid OR (d.contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = d.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND d.status = 'open')
      ) ORDER BY s.position, s.created_at)
      FROM pipeline_stages s
      JOIN pipelines pl ON pl.id = s.pipeline_id
      WHERE pl.account_id = v_account
    ), '[]'::jsonb),
    'stats', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'pipelineId', pl.id,
        'won', (
          SELECT count(*) FROM deals d
          WHERE d.pipeline_id = pl.id AND (v_all OR d.assigned_to = v_pid OR d.user_id = v_uid OR (d.contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = d.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND d.status = 'won' AND d.closed_at >= v_start
        ),
        'lost', (
          SELECT count(*) FROM deals d
          WHERE d.pipeline_id = pl.id AND (v_all OR d.assigned_to = v_pid OR d.user_id = v_uid OR (d.contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = d.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND d.status = 'lost' AND d.closed_at >= v_start
        ),
        'avgDaysToWin', (
          SELECT avg(extract(epoch FROM d.closed_at - d.created_at) / 86400.0) FROM deals d
          WHERE d.pipeline_id = pl.id AND (v_all OR d.assigned_to = v_pid OR d.user_id = v_uid OR (d.contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = d.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND d.status = 'won' AND d.closed_at >= v_start
        ),
        'idleDeals', (
          SELECT count(*) FROM deals d
          WHERE d.pipeline_id = pl.id AND (v_all OR d.assigned_to = v_pid OR d.user_id = v_uid OR (d.contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = d.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND d.status = 'open' AND d.updated_at < v_now - interval '7 days'
        )
      ))
      FROM pipelines pl
      WHERE pl.account_id = v_account
    ), '[]'::jsonb)
  ) INTO v_pipeline;

  SELECT jsonb_build_object(
    'latestBroadcast', (
      SELECT jsonb_build_object(
        'id', b.id,
        'name', b.name,
        'status', b.status,
        'at', COALESCE(b.scheduled_at, b.created_at),
        'recipients', b.total_recipients,
        'delivered', b.delivered_count,
        'read', b.read_count,
        'replied', b.replied_count,
        'failed', b.failed_count
      )
      FROM broadcasts b
      WHERE b.account_id = v_account AND b.status IN ('sending', 'sent', 'failed')
      ORDER BY COALESCE(b.scheduled_at, b.created_at) DESC
      LIMIT 1
    ),
    'automationRuns', (
      SELECT count(*) FROM automation_logs
      WHERE account_id = v_account AND created_at >= v_start
    ),
    'automationFailed', (
      SELECT count(*) FROM automation_logs
      WHERE account_id = v_account AND created_at >= v_start AND status = 'failed'
    ),
    'flowFailed', (
      SELECT count(*) FROM flow_runs
      WHERE account_id = v_account AND status = 'failed' AND ended_at >= v_start
    ),
    'topFailingFlow', (
      SELECT jsonb_build_object('id', f.id, 'name', f.name, 'failed', count(*))
      FROM flow_runs r
      JOIN flows f ON f.id = r.flow_id
      WHERE r.account_id = v_account AND r.status = 'failed' AND r.ended_at >= v_start
      GROUP BY f.id, f.name
      ORDER BY count(*) DESC, f.name
      LIMIT 1
    ),
    'templatesApproved', (
      SELECT count(*) FROM message_templates
      WHERE account_id = v_account AND status = 'APPROVED'
    ),
    'templatesRejected', (
      SELECT count(*) FROM message_templates
      WHERE account_id = v_account AND status = 'REJECTED'
    )
  ) INTO v_campaigns;

  IF NOT v_manager THEN
    v_campaigns := NULL;
  END IF;

  SELECT jsonb_build_object(
    'whatsappConnected', EXISTS (
      SELECT 1 FROM whatsapp_config WHERE account_id = v_account AND status = 'connected'
    ),
    'hasContacts', EXISTS (SELECT 1 FROM contacts WHERE account_id = v_account),
    'hasApprovedTemplate', EXISTS (
      SELECT 1 FROM message_templates WHERE account_id = v_account AND status = 'APPROVED'
    ),
    'memberCount', (SELECT count(*) FROM profiles WHERE account_id = v_account),
    'hasConversations', EXISTS (SELECT 1 FROM conversations WHERE account_id = v_account)
  ) INTO v_setup;

  -- Sales (071): leads, closed deals, open deals, pipeline value and
  -- calls booked. Agents count what they see on the Enquiries board and
  -- in Pipelines: their own deals and deals on contacts they have.
  v_has_enquiries := EXISTS (
    SELECT 1 FROM pipelines WHERE account_id = v_account AND is_enquiries
  );

  WITH vis AS (
    SELECT d.status, d.value, d.created_at, d.closed_at, d.call_booked_at, d.contact_id, d.lead_source,
           COALESCE(pl.is_enquiries, false) AS is_enquiry
    FROM deals d
    JOIN pipelines pl ON pl.id = d.pipeline_id
    LEFT JOIN contacts ct ON ct.id = d.contact_id
    WHERE d.account_id = v_account
      AND (v_all OR d.assigned_to = v_pid OR d.user_id = v_uid
           OR (ct.id IS NOT NULL AND agent_has_contact(ct.id, ct.user_id, v_uid)))
  ),
  new_contacts AS (
    SELECT c.id, c.created_at, c.lead_source
    FROM contacts c
    WHERE NOT v_has_enquiries
      AND c.account_id = v_account
      AND c.created_at >= v_prev_start
      AND (v_all OR agent_has_contact(c.id, c.user_id, v_uid))
      AND (NOT v_leads_only OR NOT contact_hidden(v_account, c.id))
  ),
  -- 080: won cards per contact, aggregated once and joined by contact
  -- (a lateral scan of vis per new contact was quadratic: 13 s for a
  -- 20k-contact account with no Opportunity board).
  won_by_contact AS (
    SELECT v.contact_id, count(*) AS n, sum(v.value) AS v
    FROM vis v
    WHERE NOT v_has_enquiries AND v.status = 'won' AND v.contact_id IS NOT NULL
    GROUP BY v.contact_id
  )
  SELECT jsonb_build_object(
    'leadSource', CASE WHEN v_has_enquiries THEN 'enquiries' ELSE 'contacts' END,
    'leads', CASE WHEN v_has_enquiries
      THEN (SELECT count(*) FROM vis WHERE is_enquiry AND created_at >= v_start)
      ELSE (SELECT count(*) FROM new_contacts WHERE created_at >= v_start) END,
    'leadsPrevious', CASE WHEN v_has_enquiries
      THEN (SELECT count(*) FROM vis WHERE is_enquiry AND created_at >= v_prev_start AND created_at < v_prev_end)
      ELSE (SELECT count(*) FROM new_contacts WHERE created_at >= v_prev_start AND created_at < v_prev_end) END,
    'closed', (SELECT count(*) FROM vis WHERE status = 'won' AND closed_at >= v_start),
    'closedPrevious', (SELECT count(*) FROM vis WHERE status = 'won' AND closed_at >= v_prev_start AND closed_at < v_prev_end),
    'closedValue', (SELECT COALESCE(sum(value), 0) FROM vis WHERE status = 'won' AND closed_at >= v_start),
    'openDeals', (SELECT count(*) FROM vis WHERE status = 'open'),
    'openDealsNew', (SELECT count(*) FROM vis WHERE status = 'open' AND created_at >= v_start),
    'pipelineValue', (SELECT COALESCE(sum(value), 0) FROM vis WHERE status = 'open'),
    'pipelineValueNew', (SELECT COALESCE(sum(value), 0) FROM vis WHERE status = 'open' AND created_at >= v_start),
    'callsBooked', (SELECT count(*) FROM vis WHERE call_booked_at >= v_start),
    'callsBookedPrevious', (SELECT count(*) FROM vis WHERE call_booked_at >= v_prev_start AND call_booked_at < v_prev_end),
    'hasBookingStage', EXISTS (
      SELECT 1 FROM pipeline_stages s
      JOIN pipelines pl ON pl.id = s.pipeline_id
      WHERE pl.account_id = v_account AND s.stage_key = 'call_booked'
    ),
    -- 080: the period's leads per source (the same leads the Leads tile
    -- counts); won and won value are those leads won by now.
    'leadsBySource', CASE WHEN v_has_enquiries THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object('source', x.lead_source, 'leads', x.leads, 'won', x.won, 'wonValue', x.won_value)
                       ORDER BY x.leads DESC, x.lead_source)
      FROM (
        SELECT v.lead_source, count(*) AS leads,
               count(*) FILTER (WHERE v.status = 'won') AS won,
               COALESCE(sum(v.value) FILTER (WHERE v.status = 'won'), 0) AS won_value
        FROM vis v
        WHERE v.is_enquiry AND v.created_at >= v_start
        GROUP BY v.lead_source
      ) x
    ), '[]'::jsonb)
    ELSE COALESCE((
      SELECT jsonb_agg(jsonb_build_object('source', x.lead_source, 'leads', x.leads, 'won', x.won, 'wonValue', x.won_value)
                       ORDER BY x.leads DESC, x.lead_source)
      FROM (
        SELECT nc.lead_source, count(*) AS leads,
               count(*) FILTER (WHERE w.n > 0) AS won,
               COALESCE(sum(w.v), 0) AS won_value
        FROM new_contacts nc
        LEFT JOIN won_by_contact w ON w.contact_id = nc.id
        WHERE nc.created_at >= v_start
        GROUP BY nc.lead_source
      ) x
    ), '[]'::jsonb) END
  ) INTO v_sales;

  RETURN jsonb_build_object(
    'generatedAt', v_now,
    'timeZone', v_tz,
    'days', p_days,
    'unit', v_unit,
    'periodStart', v_start,
    'previousStart', v_prev_start,
    'previousEnd', v_prev_end,
    'replyTargetMinutes', v_target,
    'attention', v_attention,
    'replies', v_replies,
    'volume', v_volume,
    'kpis', v_kpis,
    'pipeline', v_pipeline,
    'campaigns', v_campaigns,
    'setup', v_setup,
    'sales', v_sales
  );
END;
$$;

ALTER FUNCTION public.dashboard_overview(INTEGER, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dashboard_overview(INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dashboard_overview(INTEGER, TEXT) TO authenticated;

-- ------------------------------------------------------------
-- 5. "Google Sheet" as the one who did it, in the activity log and a
--    card's Activity (as the website form is, 080), and three alerts.
-- ------------------------------------------------------------
ALTER TABLE public.audit_log DROP CONSTRAINT IF EXISTS audit_log_actor_kind_check;
ALTER TABLE public.audit_log
  ADD CONSTRAINT audit_log_actor_kind_check
  CHECK (actor_kind IS NULL OR actor_kind IN ('automation', 'ai', 'website_form', 'google_sheet')) NOT VALID;

CREATE OR REPLACE FUNCTION public.audit_current_actor(OUT kind TEXT, OUT label TEXT)
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
BEGIN
  kind := NULLIF(current_setting('app.actor_kind', true), '');
  IF kind IS NULL OR kind NOT IN ('automation', 'ai', 'website_form', 'google_sheet') OR auth.uid() IS NOT NULL THEN
    kind := NULL;
    label := NULL;
    RETURN;
  END IF;
  label := left(NULLIF(current_setting('app.actor_label', true), ''), 200);
END;
$$;
ALTER FUNCTION public.audit_current_actor() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.audit_current_actor() FROM PUBLIC, anon, authenticated;

-- 080's row trigger: a note the sheet wrote is logged like the website form's.
CREATE OR REPLACE FUNCTION public.audit_row_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_category TEXT := TG_ARGV[0];
  v_label_col TEXT := NULLIF(TG_ARGV[1], '');
  v_owner_only BOOLEAN := COALESCE(TG_ARGV[2], '') = 'owner';
  v_ignore TEXT[] := string_to_array(COALESCE(NULLIF(TG_ARGV[3], ''), 'updated_at'), ',');
  v_users_only BOOLEAN := COALESCE(TG_ARGV[4], '') = 'users';
  v_uid UUID := auth.uid();
  v_old JSONB;
  v_new JSONB;
  v_row JSONB;
  v_changes JSONB := '{}'::jsonb;
  v_key TEXT;
  v_account UUID;
  v_name TEXT;
  v_role account_role_enum;
  v_action TEXT;
  v_kind TEXT;
  v_kind_label TEXT;
BEGIN
  -- Users-only tables (a note, a template...) skip what no person did,
  -- except what the website form wrote (080, round 4, M2): its note on a
  -- person then shows as "Website form added a note" in every card's
  -- Activity, like the card it opened.
  IF v_users_only AND v_uid IS NULL
     AND COALESCE((SELECT a.kind FROM audit_current_actor() a), '') NOT IN ('website_form', 'google_sheet') THEN
    RETURN NULL;
  END IF;

  v_ignore := v_ignore || ARRAY['updated_at'];

  IF TG_OP = 'INSERT' THEN
    v_action := 'create';
    v_row := to_jsonb(NEW);
    FOR v_key IN SELECT jsonb_object_keys(v_row) LOOP
      IF v_key = ANY (v_ignore) OR v_key IN ('created_at', 'account_id') THEN
        CONTINUE;
      END IF;
      IF v_row -> v_key IS NULL OR v_row -> v_key = 'null'::jsonb THEN
        CONTINUE;
      END IF;
      v_changes := v_changes || jsonb_build_object(
        v_key,
        jsonb_build_array(NULL,
          CASE WHEN audit_secret_column(v_key) THEN to_jsonb('(set)'::text) ELSE v_row -> v_key END)
      );
    END LOOP;
  ELSIF TG_OP = 'UPDATE' THEN
    v_action := 'update';
    v_old := to_jsonb(OLD);
    v_new := to_jsonb(NEW);
    v_row := v_new;
    FOR v_key IN SELECT jsonb_object_keys(v_new) LOOP
      IF v_key = ANY (v_ignore) THEN
        CONTINUE;
      END IF;
      IF (v_old -> v_key) IS DISTINCT FROM (v_new -> v_key) THEN
        v_changes := v_changes || jsonb_build_object(
          v_key,
          CASE WHEN audit_secret_column(v_key)
            THEN jsonb_build_array(to_jsonb('(hidden)'::text), to_jsonb('(changed)'::text))
            ELSE jsonb_build_array(v_old -> v_key, v_new -> v_key)
          END
        );
      END IF;
    END LOOP;
    IF v_changes = '{}'::jsonb THEN
      RETURN NULL;
    END IF;
  ELSE
    v_action := 'delete';
    v_row := to_jsonb(OLD);
    FOR v_key IN SELECT jsonb_object_keys(v_row) LOOP
      IF v_key = ANY (v_ignore) OR v_key IN ('created_at', 'account_id') THEN
        CONTINUE;
      END IF;
      IF v_row -> v_key IS NULL OR v_row -> v_key = 'null'::jsonb THEN
        CONTINUE;
      END IF;
      v_changes := v_changes || jsonb_build_object(
        v_key,
        jsonb_build_array(
          CASE WHEN audit_secret_column(v_key) THEN to_jsonb('(hidden)'::text) ELSE v_row -> v_key END,
          NULL)
      );
    END LOOP;
  END IF;

  IF TG_TABLE_NAME = 'accounts' THEN
    v_account := (v_row ->> 'id')::uuid;
  ELSE
    v_account := (v_row ->> 'account_id')::uuid;
  END IF;
  -- No entry when the account itself is being deleted (its log goes
  -- with it).
  IF v_account IS NULL
     OR NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = v_account) THEN
    RETURN NULL;
  END IF;

  IF v_uid IS NOT NULL THEN
    SELECT p.full_name, p.account_role INTO v_name, v_role
    FROM profiles p WHERE p.user_id = v_uid;
  ELSE
    SELECT a.kind, a.label INTO v_kind, v_kind_label FROM audit_current_actor() a;
  END IF;

  INSERT INTO audit_log (
    account_id, actor_user_id, actor_name, actor_role, action, category,
    record_table, record_id, record_label, changes, owner_only,
    actor_kind, actor_label
  ) VALUES (
    v_account, v_uid, v_name, v_role, v_action, v_category,
    TG_TABLE_NAME, v_row ->> 'id',
    CASE WHEN v_label_col IS NOT NULL THEN left(v_row ->> v_label_col, 200) END,
    v_changes, v_owner_only,
    v_kind, v_kind_label
  );

  RETURN NULL;
END;
$$;

ALTER FUNCTION public.audit_row_change() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.audit_row_change() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'conversation_assigned',
    'new_conversation',
    'new_message',
    'status_changed',
    'team_assigned',
    'team_status_changed',
    'conversation_unassigned',
    'checkin_submitted',
    'deal_assigned',
    'client_assigned',
    'website_lead',
    'website_lead_summary',
    'sheet_lead',
    'sheet_leads_summary',
    'sheet_error'
  )) NOT VALID;

-- ------------------------------------------------------------
-- 6. Lead sheets.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lead_sheets (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id           UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  created_by           UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  -- The id in the sheet's link, and which tab (its gid; -1 = the first
  -- tab, when the link names none).
  spreadsheet_id       TEXT NOT NULL CHECK (spreadsheet_id ~ '^[A-Za-z0-9_-]{20,100}$'),
  gid                  BIGINT NOT NULL DEFAULT 0 CHECK (gid >= -1),
  title                TEXT NOT NULL DEFAULT '' CHECK (length(title) <= 200),
  -- How it is read: shared with our address, or open to anyone with the link.
  access               TEXT NOT NULL CHECK (access IN ('email', 'link')),
  -- Heading of the column that holds each thing: {"phone": "...", "name": ..., "email": ..., "ad": ..., "lead_id": ...}.
  columns              JSONB NOT NULL CHECK (jsonb_typeof(columns) = 'object' AND columns ? 'phone' AND length(columns::text) <= 2000),
  default_country_code TEXT CHECK (default_country_code IS NULL OR default_country_code ~ '^[1-9][0-9]{0,3}$'),
  pipeline_id          UUID REFERENCES public.pipelines(id) ON DELETE SET NULL,
  stage_id             UUID REFERENCES public.pipeline_stages(id) ON DELETE SET NULL,
  -- NULL while it works, else why it doesn't (src/lib/lead-sheets/errors.ts).
  error                TEXT CHECK (error IS NULL OR length(error) <= 40),
  -- Of the sheet as last taken in; the minute check compares with it.
  content_hash         TEXT,
  last_synced_at       TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account_id, spreadsheet_id, gid)
);

CREATE TABLE IF NOT EXISTS public.lead_sheet_rows (
  sheet_id    UUID NOT NULL REFERENCES public.lead_sheets(id) ON DELETE CASCADE,
  -- The lead's id in the sheet, else their number; 'bad:<hash>' for a row
  -- whose number can't be used.
  row_key     TEXT NOT NULL CHECK (length(row_key) <= 200),
  account_id  UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  row_number  INT,
  -- added: a card was made; existing: they had a card; client: a
  -- coaching client; bad_phone: needs fixing in the sheet.
  result      TEXT NOT NULL CHECK (result IN ('added', 'existing', 'client', 'bad_phone')),
  name        TEXT CHECK (name IS NULL OR length(name) <= 200),
  phone       TEXT CHECK (phone IS NULL OR length(phone) <= 100),
  contact_id  UUID REFERENCES public.contacts(id) ON DELETE SET NULL,
  deal_id     UUID REFERENCES public.deals(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (sheet_id, row_key)
);
CREATE INDEX IF NOT EXISTS lead_sheet_rows_account_idx ON public.lead_sheet_rows (account_id);
CREATE INDEX IF NOT EXISTS lead_sheet_rows_contact_idx ON public.lead_sheet_rows (contact_id);
CREATE INDEX IF NOT EXISTS lead_sheet_rows_deal_idx ON public.lead_sheet_rows (deal_id);

ALTER TABLE public.lead_sheets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_sheet_rows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lead_sheets, public.lead_sheet_rows FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lead_sheets, public.lead_sheet_rows TO service_role;

-- Takes a batch of a sheet's rows, each {key, row, name, phone (digits),
-- variants (the forms the number may be saved under), email, detail,
-- notes}.
-- A row already taken is skipped, so running twice, or twice at once,
-- adds nothing twice. Returns the rows it took.
CREATE OR REPLACE FUNCTION public.sheet_add_leads(p_sheet_id UUID, p_rows JSONB)
RETURNS TABLE (row_key TEXT, result TEXT, contact_id UUID, deal_id UUID, name TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_sheet lead_sheets%ROWTYPE;
  v_owner UUID;
  v_stage UUID;
  v_row JSONB;
  v_key TEXT;
  v_phone TEXT;
  v_name TEXT;
  v_detail JSONB;
  v_contact UUID;
  v_contact_name TEXT;
  v_conversation UUID;
  v_deal UUID;
  v_result TEXT;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'System only' USING ERRCODE = '42501';
  END IF;
  -- One sync of a sheet at a time.
  SELECT * INTO v_sheet FROM lead_sheets WHERE id = p_sheet_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  -- The stage picked, else (it was deleted) the board's first.
  SELECT s.id INTO v_stage
  FROM pipeline_stages s JOIN pipelines p ON p.id = s.pipeline_id
  WHERE p.id = v_sheet.pipeline_id AND p.account_id = v_sheet.account_id
  ORDER BY (s.id = v_sheet.stage_id) DESC NULLS LAST, s.position
  LIMIT 1;
  IF v_stage IS NULL THEN
    RAISE EXCEPTION 'lead_sheet_no_board' USING ERRCODE = '55000';
  END IF;
  SELECT owner_user_id INTO v_owner FROM accounts WHERE id = v_sheet.account_id;

  FOR v_row IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    v_key := v_row ->> 'key';
    v_phone := v_row ->> 'phone';
    v_name := COALESCE(NULLIF(btrim(v_row ->> 'name'), ''), v_phone);
    v_detail := CASE WHEN jsonb_typeof(v_row -> 'detail') = 'object' THEN v_row -> 'detail' ELSE '{}'::jsonb END;
    INSERT INTO lead_sheet_rows AS r (sheet_id, row_key, account_id, row_number, result, name, phone)
    VALUES (v_sheet.id, v_key, v_sheet.account_id, (v_row ->> 'row')::int, 'added', left(v_name, 200), v_phone)
    ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_contact := NULL;
    v_deal := NULL;
    v_conversation := NULL;
    SELECT c.id INTO v_contact FROM contacts c
    WHERE c.account_id = v_sheet.account_id
      AND c.phone_normalized IN (SELECT jsonb_array_elements_text(v_row -> 'variants'))
    ORDER BY (c.phone_normalized = v_phone) DESC, c.created_at
    LIMIT 1;
    IF v_contact IS NULL THEN
      INSERT INTO contacts (user_id, account_id, phone, name, email, lead_source, lead_source_detail)
      VALUES (v_owner, v_sheet.account_id, v_phone, v_name, NULLIF(v_row ->> 'email', ''), 'meta_lead_form', v_detail)
      ON CONFLICT DO NOTHING
      RETURNING id INTO v_contact;
      IF v_contact IS NULL THEN
        -- The webhook added them in between.
        SELECT c.id INTO v_contact FROM contacts c
        WHERE c.account_id = v_sheet.account_id AND c.phone_normalized = v_phone LIMIT 1;
      END IF;
    END IF;

    -- The lock open_enquiry_for_contact takes, so a message arriving at
    -- the same moment can't open a second card.
    PERFORM pg_advisory_xact_lock(hashtext('enquiry:' || v_contact::TEXT));
    IF EXISTS (SELECT 1 FROM coaching_clients cc WHERE cc.contact_id = v_contact AND cc.status IN ('active', 'paused')) THEN
      v_result := 'client';
    ELSE
      SELECT d.id INTO v_deal FROM deals d
      WHERE d.contact_id = v_contact AND d.account_id = v_sheet.account_id
        -- The first pass over a sheet brings in its past: a person with
        -- any card, closed ones too, isn't a new lead (a sheet removed
        -- and connected again would reopen everyone lost).
        AND (d.status = 'open' OR v_sheet.last_synced_at IS NULL)
      ORDER BY (d.status = 'open') DESC, d.created_at DESC LIMIT 1;
      IF v_deal IS NOT NULL THEN
        v_result := 'existing';
      ELSE
        SELECT v.id INTO v_conversation FROM conversations v
        WHERE v.account_id = v_sheet.account_id AND v.contact_id = v_contact LIMIT 1;
        SELECT COALESCE(NULLIF(btrim(c.name), ''), c.phone) INTO v_contact_name FROM contacts c WHERE c.id = v_contact;
        INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, contact_id, conversation_id,
                           title, value, status, lead_source, lead_source_detail)
        VALUES (v_owner, v_sheet.account_id, v_sheet.pipeline_id, v_stage, v_contact, v_conversation,
                v_contact_name, 0, 'open', 'meta_lead_form', v_detail)
        RETURNING id INTO v_deal;
        v_result := 'added';
      END IF;
    END IF;
    -- Their other answers in the sheet, kept as a note on the person.
    IF v_result <> 'client' AND NULLIF(btrim(v_row ->> 'notes'), '') IS NOT NULL
       -- Not twice, when a sheet is disconnected and connected again.
       AND NOT EXISTS (SELECT 1 FROM contact_notes n
                       WHERE n.contact_id = v_contact AND n.note_text = left(v_row ->> 'notes', 4000)) THEN
      INSERT INTO contact_notes (contact_id, account_id, user_id, note_text)
      VALUES (v_contact, v_sheet.account_id, v_owner, left(v_row ->> 'notes', 4000));
    END IF;
    UPDATE lead_sheet_rows r SET result = v_result, contact_id = v_contact, deal_id = v_deal
    WHERE r.sheet_id = v_sheet.id AND r.row_key = v_key;

    row_key := v_key;
    result := v_result;
    contact_id := v_contact;
    deal_id := v_deal;
    name := v_name;
    RETURN NEXT;
  END LOOP;
END;
$$;
ALTER FUNCTION public.sheet_add_leads(UUID, JSONB) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.sheet_add_leads(UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sheet_add_leads(UUID, JSONB) TO service_role;

-- After a pass over the whole sheet: the rows that need fixing, as they
-- are now (a fixed or removed row leaves the list), and how it went.
CREATE OR REPLACE FUNCTION public.sheet_finish_sync(p_sheet_id UUID, p_bad JSONB, p_hash TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'System only' USING ERRCODE = '42501';
  END IF;
  DELETE FROM lead_sheet_rows WHERE sheet_id = p_sheet_id AND result = 'bad_phone';
  INSERT INTO lead_sheet_rows (sheet_id, row_key, account_id, row_number, result, name, phone)
  SELECT s.id, b ->> 'key', s.account_id, (b ->> 'row')::int, 'bad_phone', left(b ->> 'name', 200), left(b ->> 'phone', 100)
  FROM lead_sheets s, jsonb_array_elements(p_bad) b
  WHERE s.id = p_sheet_id
  ON CONFLICT DO NOTHING;
  UPDATE lead_sheets SET error = NULL, content_hash = p_hash, last_synced_at = now(), updated_at = now()
  WHERE id = p_sheet_id;
END;
$$;
ALTER FUNCTION public.sheet_finish_sync(UUID, JSONB, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.sheet_finish_sync(UUID, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sheet_finish_sync(UUID, JSONB, TEXT) TO service_role;
