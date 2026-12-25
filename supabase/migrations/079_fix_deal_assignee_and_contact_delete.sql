-- ============================================================
-- 079: two fixes (DECISIONS.md, 2026-12-25)
--
-- 1. A card's assignee. deals.assigned_to holds the assignee's
--    profiles.id (002's foreign key; the deal form picks a profile),
--    but the rules compared it with the caller's user id (auth.uid()),
--    so an agent never saw or moved a card just because it was
--    assigned to them. Every rule that reads assigned_to now compares
--    it with the caller's profile id:
--      - my_profile_id()          new helper: the caller's profile id
--      - agent_has_contact         (070) a card assigned to the agent
--      - deals_select / deals_update policies (070)
--      - can_view_deal_row         (078) the card's history
--      - dashboard_overview        (071) the agent's sales numbers
--    Each function is its latest version (070 / 071 / 078) with only
--    the assigned_to comparison changed. idx_deals_assigned_to (002)
--    already indexes the column; the profile lookup runs once per
--    query (an InitPlan), not once per card.
--
-- 2. Deleting a contact. Deleting a contact deletes its chats
--    (conversations_contact_id_fkey, cascade), but a card made from a
--    WhatsApp enquiry still pointed at its chat with ON DELETE NO
--    ACTION (deals_conversation_id_fkey), so the delete failed. The
--    card now stays and loses only its chat link (SET NULL), the same
--    way it already loses its contact (deals_contact_id_fkey, 004,
--    SET NULL). No other key on the tables a contact delete reaches
--    blocks it (checked in db/tests/fix_deal_assignee_and_contact_delete.sql).
-- ============================================================

-- Fail fast instead of queuing the app behind these locks if a table
-- is busy; db-deploy rolls the file back and it can simply be re-run.
SET LOCAL lock_timeout = '5s';

-- ------------------------------------------------------------
-- 1. The caller's profile id.
-- ------------------------------------------------------------

-- One profile per user (profiles.user_id is UNIQUE). Definer, so the
-- lookup doesn't run profiles' own policy inside deals' policies.
-- Callers wrap it in (SELECT ...) so it runs once per query.
CREATE OR REPLACE FUNCTION public.my_profile_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.id FROM profiles p WHERE p.user_id = auth.uid();
$$;
ALTER FUNCTION public.my_profile_id() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.my_profile_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_profile_id() TO authenticated, service_role;

-- An agent "has" a contact when they created it, or it is linked to a
-- chat assigned to them, a deal of theirs or a client they coach.
-- (070; p_uid is a user id, a card's assignee a profile id.)
CREATE OR REPLACE FUNCTION public.agent_has_contact(
  p_contact_id UUID,
  p_creator UUID,
  p_uid UUID
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_uid IS NOT NULL AND (
    p_creator = p_uid
    OR EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.contact_id = p_contact_id AND c.assigned_agent_id = p_uid
    )
    OR EXISTS (
      SELECT 1 FROM deals d
      WHERE d.contact_id = p_contact_id
        AND (d.assigned_to = (SELECT pr.id FROM profiles pr WHERE pr.user_id = p_uid)
             OR d.user_id = p_uid)
    )
    OR EXISTS (
      SELECT 1 FROM coaching_clients cc
      WHERE cc.contact_id = p_contact_id AND cc.coach_user_id = p_uid
    )
  );
$$;
ALTER FUNCTION public.agent_has_contact(UUID, UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.agent_has_contact(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_has_contact(UUID, UUID, UUID) TO service_role;

-- Deals: agents see and change their own deals (made by them or
-- assigned to them) and deals on contacts they have; only owners and
-- admins delete (070, unchanged). Insert and delete are unchanged.
DROP POLICY IF EXISTS deals_select ON deals;
DROP POLICY IF EXISTS deals_update ON deals;
CREATE POLICY deals_select ON deals FOR SELECT USING (
  member_role(account_id) IN ('owner', 'admin', 'viewer')
  OR (member_role(account_id) = 'agent' AND (
        assigned_to = (SELECT my_profile_id()) OR user_id = auth.uid()
        OR (contact_id IS NOT NULL
            AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = deals.contact_id))))
);
CREATE POLICY deals_update ON deals FOR UPDATE USING (
  is_account_member(account_id, 'admin')
  OR (member_role(account_id) = 'agent' AND (
        assigned_to = (SELECT my_profile_id()) OR user_id = auth.uid()
        OR (contact_id IS NOT NULL
            AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = deals.contact_id))))
) WITH CHECK (
  -- An agent may only point a deal at a contact they already have, so
  -- moving a deal can't open up someone else's contact.
  is_account_member(account_id, 'admin')
  OR (member_role(account_id) = 'agent' AND (
        contact_id IS NULL
        OR EXISTS (SELECT 1 FROM contacts c WHERE c.id = deals.contact_id)))
);

-- Whether the caller can open a card: the deals_select policy above,
-- spelled out for definer code (which RLS doesn't reach). Its contact
-- subquery runs under contacts' own policy there, so here it calls that
-- policy's check (can_view_contact_row). Keep the two in step with
-- deals_select. (078; the assignee is now compared with the caller's
-- profile id, as in deals_select.)
CREATE OR REPLACE FUNCTION public.can_view_deal_row(
  p_account_id UUID,
  p_assigned_to UUID,
  p_user_id UUID,
  p_contact_id UUID
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  -- COALESCE: a policy treats NULL as "no"; callers of this get false.
  SELECT COALESCE(
    member_role(p_account_id) IN ('owner', 'admin', 'viewer')
    OR (member_role(p_account_id) = 'agent' AND (
          p_assigned_to = (SELECT my_profile_id()) OR p_user_id = auth.uid()
          OR (p_contact_id IS NOT NULL
              AND EXISTS (SELECT 1 FROM contacts c
                          WHERE c.id = p_contact_id
                            AND can_view_contact_row(c.account_id, c.id, c.user_id))))),
    false)
$$;
ALTER FUNCTION public.can_view_deal_row(UUID, UUID, UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.can_view_deal_row(UUID, UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_view_deal_row(UUID, UUID, UUID, UUID) TO service_role;

-- The dashboard (071's version): an agent's sales numbers count the
-- cards assigned to them (v_pid, their profile id). Everything else is
-- 071's function as it stands.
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
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid)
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
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid)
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
      WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid) AND c.status = 'open' AND c.assigned_agent_id IS NULL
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
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid)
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
          WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid) AND c.status <> 'closed' AND c.assigned_agent_id = mb.user_id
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
        WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid) AND m.ai_generated AND m.created_at >= v_start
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
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid)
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
    WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND created_at >= v_start
    GROUP BY 1
  ),
  resolved_counts AS (
    SELECT date_trunc(v_unit, closed_at AT TIME ZONE v_tz) AS b, count(*) AS n
    FROM conversations
    WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND status = 'closed' AND closed_at >= v_start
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
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND created_at >= v_start
    ),
    'newConversationsPrevious', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND created_at >= v_prev_start AND created_at < v_prev_end
    ),
    'resolved', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND status = 'closed' AND closed_at >= v_start
    ),
    'resolvedPrevious', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND status = 'closed' AND closed_at >= v_prev_start AND closed_at < v_prev_end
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
    SELECT d.status, d.value, d.created_at, d.closed_at, d.call_booked_at,
           COALESCE(pl.is_enquiries, false) AS is_enquiry
    FROM deals d
    JOIN pipelines pl ON pl.id = d.pipeline_id
    LEFT JOIN contacts ct ON ct.id = d.contact_id
    WHERE d.account_id = v_account
      AND (v_all OR d.assigned_to = v_pid OR d.user_id = v_uid
           OR (ct.id IS NOT NULL AND agent_has_contact(ct.id, ct.user_id, v_uid)))
  ),
  new_contacts AS (
    SELECT c.created_at
    FROM contacts c
    WHERE NOT v_has_enquiries
      AND c.account_id = v_account
      AND c.created_at >= v_prev_start
      AND (v_all OR agent_has_contact(c.id, c.user_id, v_uid))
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
    )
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
-- 2. Deleting a contact keeps its cards and clears their chat link.
-- ------------------------------------------------------------

-- The SET NULL looks the cards up by chat when a chat is deleted.
CREATE INDEX IF NOT EXISTS idx_deals_conversation
  ON public.deals (conversation_id) WHERE conversation_id IS NOT NULL;

ALTER TABLE public.deals DROP CONSTRAINT IF EXISTS deals_conversation_id_fkey;
ALTER TABLE public.deals
  ADD CONSTRAINT deals_conversation_id_fkey FOREIGN KEY (conversation_id)
  REFERENCES public.conversations(id) ON DELETE SET NULL;

-- If the old key had another name, the DROP above did nothing and a key
-- that blocks the delete would remain: stop the migration instead.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.deals'::regclass AND contype = 'f'
      AND confrelid = 'public.conversations'::regclass AND confdeltype <> 'n'
  ) THEN
    RAISE EXCEPTION 'a key on deals.conversation_id that blocks deletes remains';
  END IF;
END $$;
