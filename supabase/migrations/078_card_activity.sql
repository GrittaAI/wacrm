-- ============================================================
-- 078: Activity history on every card.
--
-- Opening a card on any board shows what happened to it, newest first:
-- who did what and when. It reads the activity log (audit_log, 070) for
-- the card, its contact, the contact's notes and coaching client, plus
-- one line per day of WhatsApp chat. The Settings activity log is
-- unchanged and stays owner/admin only.
--
-- What this adds:
--
--   1. Who did it, when no person did. audit_log gets actor_kind and
--      actor_label. Server code that acts for an automation sets
--      app.actor_kind = 'automation' and app.actor_label = its name for
--      its own transaction (src/server/data createSystemDataClient with
--      an actor); the triggers copy them into the entry. A change made
--      by a signed-in person never takes them (the person is the actor).
--      Kinds: 'automation', 'ai'. Nothing set and no person: "System".
--
--   2. Tags on a contact. contact_tags had no entry at all (it has no
--      account_id, so the generic trigger skipped it). Now adding or
--      removing a tag writes a 'tag_added' / 'tag_removed' entry on the
--      contact, with the tag's name. A tag removed because the contact
--      or the tag itself was deleted writes nothing (that deletion is
--      the entry).
--
--   3. card_activity(deal, filter, before_at, before_key, limit, tz):
--      one page of the card's history (50 by default, at most 100),
--      newest first, keyset-paginated on (occurred_at, entry_key).
--      SECURITY DEFINER (audit_log has no policy for agents and
--      viewers), with an explicit check that the caller can open the
--      card: the deals_select rule (070) exactly as it behaves today,
--      in can_view_deal_row below. Someone who can't open the card, or
--      a card that doesn't exist, gets "Card not found".
--      What the history holds:
--        - the card's own entries: created, stage moves, won / lost /
--          reopened, edits (value, title, assignee, close date, lost
--          reason, currency, contact, board), notes field, deleted;
--          in-stage reorders (076's 'reorder' entries) are left out:
--          they say nothing about the deal (DECISIONS.md);
--        - the contact's entries (name, phone, email, tags), its notes
--          and its coaching client: only when the caller can see the
--          contact (agents may open a card of theirs whose contact they
--          don't have);
--        - rows of any other table linked to the card by a deal_id
--          column (coaching_clients today; calls, part 6, will plug in
--          the same way): found through the create / delete entries'
--          deal_id, so a new table needs no change here, only a kind in
--          card_activity_kinds;
--        - one line per chat per day (in the caller's time zone): how
--          many messages, in and out, and who wrote the last reply
--          (person, AI reply, or an automation / flow); only chats the
--          caller may open (can_view_conversation, 070).
--      Each row carries `kinds` (card_activity_kinds): what the filter
--      chips match on (stage, edit, note, call, message; created,
--      deleted and client rows show under All, client changes under
--      Edits). Rows with no kinds (a change to a field the card doesn't
--      show) are left out. `extra` holds what the screen needs to name
--      things: stage names (and keys), people, boards, contacts, and
--      for a chat line its counts and last reply.
--
-- Nothing here changes what anyone can do; entries stay append-only
-- (070's guard): no grant or policy lets the app change them.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Who did it, when no person did.
-- ------------------------------------------------------------
ALTER TABLE public.audit_log ADD COLUMN IF NOT EXISTS actor_kind TEXT;
ALTER TABLE public.audit_log ADD COLUMN IF NOT EXISTS actor_label TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audit_log_actor_kind_check') THEN
    ALTER TABLE public.audit_log
      ADD CONSTRAINT audit_log_actor_kind_check CHECK (actor_kind IS NULL OR actor_kind IN ('automation', 'ai'));
  END IF;
END;
$$;

-- The actor the server code named for this transaction, when no person
-- is signed in: (kind, label), or (NULL, NULL).
CREATE OR REPLACE FUNCTION public.audit_current_actor(OUT kind TEXT, OUT label TEXT)
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
BEGIN
  kind := NULLIF(current_setting('app.actor_kind', true), '');
  IF kind IS NULL OR kind NOT IN ('automation', 'ai') OR auth.uid() IS NOT NULL THEN
    kind := NULL;
    label := NULL;
    RETURN;
  END IF;
  label := left(NULLIF(current_setting('app.actor_label', true), ''), 200);
END;
$$;
ALTER FUNCTION public.audit_current_actor() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.audit_current_actor() FROM PUBLIC, anon, authenticated;

-- 070's generic row trigger, now also recording the actor above.
-- Otherwise unchanged.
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
  IF v_users_only AND v_uid IS NULL THEN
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

-- ------------------------------------------------------------
-- 2. Tags on a contact.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.audit_contact_tag_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_row contact_tags%ROWTYPE;
  v_account UUID;
  v_contact_name TEXT;
  v_tag TEXT;
  v_name TEXT;
  v_role account_role_enum;
  v_kind TEXT;
  v_kind_label TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_row := NEW;
  ELSE
    v_row := OLD;
  END IF;
  -- The contact or the tag is being deleted (the cascade): that is the
  -- entry, not each tag coming off.
  SELECT c.account_id, coalesce(nullif(btrim(c.name), ''), c.phone) INTO v_account, v_contact_name
  FROM contacts c WHERE c.id = v_row.contact_id;
  SELECT t.name INTO v_tag FROM tags t WHERE t.id = v_row.tag_id;
  IF v_account IS NULL OR v_tag IS NULL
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
    v_account, v_uid, v_name, v_role,
    CASE WHEN TG_OP = 'INSERT' THEN 'tag_added' ELSE 'tag_removed' END,
    'contacts', 'contacts', v_row.contact_id::text, left(v_contact_name, 200),
    CASE WHEN TG_OP = 'INSERT'
      THEN jsonb_build_object('tag', jsonb_build_array(NULL, v_tag), 'tag_id', jsonb_build_array(NULL, v_row.tag_id))
      ELSE jsonb_build_object('tag', jsonb_build_array(v_tag, NULL), 'tag_id', jsonb_build_array(v_row.tag_id, NULL))
    END,
    false, v_kind, v_kind_label
  );
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.audit_contact_tag_change() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.audit_contact_tag_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS audit_contact_tags ON public.contact_tags;
CREATE TRIGGER audit_contact_tags AFTER INSERT OR DELETE ON public.contact_tags
  FOR EACH ROW EXECUTE FUNCTION public.audit_contact_tag_change();

-- ------------------------------------------------------------
-- 3. Reading one card's history.
-- ------------------------------------------------------------

-- One record's entries, newest first.
CREATE INDEX IF NOT EXISTS audit_log_record_idx
  ON public.audit_log (account_id, record_table, record_id, occurred_at DESC, id DESC);
-- Rows linked to a contact or a card by their own contact_id / deal_id
-- (a note, a coaching client, later a call): found through the entry
-- that created or deleted them.
CREATE INDEX IF NOT EXISTS audit_log_linked_contact_idx
  ON public.audit_log (account_id, (coalesce(changes #>> '{contact_id,1}', changes #>> '{contact_id,0}')))
  WHERE action IN ('create', 'delete') AND changes ? 'contact_id';
CREATE INDEX IF NOT EXISTS audit_log_linked_deal_idx
  ON public.audit_log (account_id, (coalesce(changes #>> '{deal_id,1}', changes #>> '{deal_id,0}')))
  WHERE action IN ('create', 'delete') AND changes ? 'deal_id';

-- Whether the caller can open a card: the deals_select policy (070)
-- exactly as it reads today, spelled out for definer code (which RLS
-- doesn't reach). Its contact subquery runs under contacts' own policy
-- there, so here it calls that policy's check (can_view_contact_row).
-- Keep the two in step with deals_select.
--
-- NOTE: deals.assigned_to holds a profiles.id (the deal form picks a
-- profile), while the policy compares it with auth.uid() (a user id).
-- That mismatch is in deals_select itself; it is mirrored here on
-- purpose so the card's history opens for exactly the people who can
-- open the card. Fixing it is a change to deals_select, not to this.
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
          p_assigned_to = auth.uid() OR p_user_id = auth.uid()
          OR (p_contact_id IS NOT NULL
              AND EXISTS (SELECT 1 FROM contacts c
                          WHERE c.id = p_contact_id
                            AND can_view_contact_row(c.account_id, c.id, c.user_id))))),
    false)
$$;
ALTER FUNCTION public.can_view_deal_row(UUID, UUID, UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.can_view_deal_row(UUID, UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_view_deal_row(UUID, UUID, UUID, UUID) TO service_role;

-- What an entry is, for the card's history and its filter chips:
--   stage    a stage move, won, lost, reopened
--   edit     value, title, assignee, close date, lost reason, currency,
--            contact, board; the contact's name / phone / email / tags;
--            the coaching client's status, package or coach
--   note     the card's notes field; the contact's notes
--   call     a call (part 6: the appointments table, when it exists)
--   message  a day of chat (added by card_activity itself)
--   created / deleted / client   (shown under All only; client also
--            under Edits)
-- An empty list: the card's history doesn't show the entry.
-- New kinds of entries (lead source, part 5; calls, part 6) plug in here.
CREATE OR REPLACE FUNCTION public.card_activity_kinds(
  p_table TEXT,
  p_action TEXT,
  p_changes JSONB
) RETURNS TEXT[]
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_table = 'deals' THEN
      CASE p_action
        WHEN 'create' THEN ARRAY['created']
        WHEN 'delete' THEN ARRAY['deleted']
        WHEN 'update' THEN array_remove(ARRAY[
          CASE WHEN p_changes ?| ARRAY['stage_id', 'status'] THEN 'stage' END,
          CASE WHEN p_changes ?| ARRAY['title', 'value', 'currency', 'assigned_to', 'expected_close_date',
                                       'contact_id', 'pipeline_id']
                 OR (p_changes ? 'lost_reason' AND NOT p_changes ? 'status') THEN 'edit' END,
          CASE WHEN p_changes ? 'notes' THEN 'note' END
        ], NULL)
        ELSE ARRAY[]::TEXT[]
      END
    WHEN p_table = 'contacts' THEN
      CASE
        WHEN p_action IN ('tag_added', 'tag_removed') THEN ARRAY['edit']
        WHEN p_action = 'update' AND p_changes ?| ARRAY['name', 'phone', 'email'] THEN ARRAY['edit']
        ELSE ARRAY[]::TEXT[]
      END
    WHEN p_table = 'contact_notes' THEN ARRAY['note']
    WHEN p_table = 'coaching_clients' THEN
      CASE
        WHEN p_action = 'create' THEN ARRAY['client', 'edit']
        WHEN p_action = 'update' AND p_changes ?| ARRAY['status', 'package_name', 'coach_user_id'] THEN ARRAY['edit']
        WHEN p_action = 'delete' THEN ARRAY['edit']
        ELSE ARRAY[]::TEXT[]
      END
    WHEN p_table = 'appointments' THEN ARRAY['call']
    ELSE ARRAY[]::TEXT[]
  END
$$;
ALTER FUNCTION public.card_activity_kinds(TEXT, TEXT, JSONB) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.card_activity_kinds(TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.card_activity_kinds(TEXT, TEXT, JSONB) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.card_activity(
  p_deal_id UUID,
  p_filter TEXT DEFAULT 'all',
  p_before_at TIMESTAMPTZ DEFAULT NULL,
  p_before_key TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 50,
  p_tz TEXT DEFAULT 'UTC'
)
RETURNS TABLE (
  entry_key TEXT,
  occurred_at TIMESTAMPTZ,
  kinds TEXT[],
  action TEXT,
  record_table TEXT,
  record_id TEXT,
  record_label TEXT,
  changes JSONB,
  actor_user_id UUID,
  actor_name TEXT,
  actor_role TEXT,
  actor_kind TEXT,
  actor_label TEXT,
  extra JSONB
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_deal deals%ROWTYPE;
  v_contact_visible BOOLEAN := false;
  v_tz TEXT := COALESCE(NULLIF(btrim(p_tz), ''), 'UTC');
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
  v_filter TEXT := COALESCE(NULLIF(btrim(p_filter), ''), 'all');
BEGIN
  IF p_deal_id IS NULL THEN
    RAISE EXCEPTION 'Card not found' USING ERRCODE = '22023';
  END IF;
  IF v_filter NOT IN ('all', 'stage', 'edit', 'note', 'call', 'message') THEN
    RAISE EXCEPTION 'Unknown filter %', v_filter USING ERRCODE = '22023';
  END IF;
  IF (p_before_at IS NULL) <> (p_before_key IS NULL) THEN
    RAISE EXCEPTION 'A page starts after both a time and a key' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_deal FROM deals d WHERE d.id = p_deal_id;
  IF NOT FOUND
     OR NOT can_view_deal_row(v_deal.account_id, v_deal.assigned_to, v_deal.user_id, v_deal.contact_id) THEN
    RAISE EXCEPTION 'Card not found' USING ERRCODE = '22023';
  END IF;

  IF v_deal.contact_id IS NOT NULL THEN
    SELECT can_view_contact_row(c.account_id, c.id, c.user_id) INTO v_contact_visible
    FROM contacts c WHERE c.id = v_deal.contact_id;
    v_contact_visible := COALESCE(v_contact_visible, false);
  END IF;

  -- An unknown zone reads as UTC rather than failing the history.
  BEGIN
    PERFORM now() AT TIME ZONE v_tz;
  EXCEPTION WHEN OTHERS THEN
    v_tz := 'UTC';
  END;

  RETURN QUERY
  WITH links AS (
    SELECT 'deals'::text AS t, v_deal.id::text AS rid
    UNION
    SELECT 'contacts', v_deal.contact_id::text WHERE v_contact_visible
    UNION
    SELECT 'contact_notes', n.id::text FROM contact_notes n
    WHERE v_contact_visible AND n.contact_id = v_deal.contact_id
    UNION
    SELECT 'coaching_clients', cc.id::text FROM coaching_clients cc
    WHERE (v_contact_visible AND cc.contact_id = v_deal.contact_id) OR cc.deal_id = v_deal.id
    UNION
    -- Rows that are gone now (a deleted note) or kept elsewhere, by the
    -- contact they belonged to.
    SELECT a.record_table, a.record_id FROM audit_log a
    WHERE v_contact_visible
      AND a.account_id = v_deal.account_id
      AND a.action IN ('create', 'delete') AND a.changes ? 'contact_id'
      AND coalesce(a.changes #>> '{contact_id,1}', a.changes #>> '{contact_id,0}') = v_deal.contact_id::text
      AND a.record_table IN ('contact_notes', 'coaching_clients')
    UNION
    -- ... and by the card they belong to (any table with a deal_id).
    SELECT a.record_table, a.record_id FROM audit_log a
    WHERE a.account_id = v_deal.account_id
      AND a.action IN ('create', 'delete') AND a.changes ? 'deal_id'
      AND coalesce(a.changes #>> '{deal_id,1}', a.changes #>> '{deal_id,0}') = v_deal.id::text
      AND a.record_table <> 'deals'
  ),
  logged AS (
    SELECT
      'a' || lpad(a.id::text, 19, '0') AS entry_key,
      a.occurred_at,
      card_activity_kinds(a.record_table, a.action, a.changes) AS kinds,
      a.action,
      a.record_table,
      a.record_id,
      a.record_label,
      a.changes,
      a.actor_user_id,
      COALESCE(a.actor_name, (SELECT p.full_name FROM profiles p WHERE p.user_id = a.actor_user_id)) AS actor_name,
      a.actor_role::text AS actor_role,
      a.actor_kind,
      a.actor_label
    FROM audit_log a
    JOIN links l ON l.t = a.record_table AND l.rid = a.record_id
    WHERE a.account_id = v_deal.account_id
      AND a.action <> 'reorder'
      AND NOT a.owner_only
  ),
  convs AS (
    SELECT c.id
    FROM conversations c
    WHERE c.account_id = v_deal.account_id
      AND ((v_contact_visible AND c.contact_id = v_deal.contact_id) OR c.id = v_deal.conversation_id)
      AND can_view_conversation(c.account_id, c.assigned_agent_id)
  ),
  msgs AS (
    SELECT m.id, m.conversation_id, m.created_at, m.sender_type, m.sender_id, m.sender_name, m.ai_generated,
           (m.created_at AT TIME ZONE v_tz)::date AS day
    FROM messages m
    WHERE m.conversation_id IN (SELECT id FROM convs)
      AND m.created_at IS NOT NULL
  ),
  days AS (
    SELECT conversation_id, day,
           count(*) AS total,
           count(*) FILTER (WHERE sender_type = 'customer') AS inbound,
           max(created_at) AS last_at
    FROM msgs
    GROUP BY conversation_id, day
  ),
  last_msg AS (
    SELECT DISTINCT ON (conversation_id, day) conversation_id, day, sender_type
    FROM msgs
    ORDER BY conversation_id, day, created_at DESC, id DESC
  ),
  last_reply AS (
    SELECT DISTINCT ON (conversation_id, day)
      conversation_id, day, created_at, sender_type, ai_generated,
      COALESCE(
        (SELECT p.full_name FROM profiles p
         WHERE p.account_id = v_deal.account_id AND (p.user_id = msgs.sender_id OR p.id = msgs.sender_id)
         LIMIT 1),
        NULLIF(btrim(sender_name), '')
      ) AS by_name
    FROM msgs
    WHERE sender_type IN ('agent', 'bot')
    ORDER BY conversation_id, day, created_at DESC, id DESC
  ),
  chat AS (
    SELECT
      'm' || to_char(d.day, 'YYYYMMDD') || ':' || d.conversation_id::text AS entry_key,
      d.last_at AS occurred_at,
      ARRAY['message']::text[] AS kinds,
      'messages'::text AS action,
      'conversations'::text AS record_table,
      d.conversation_id::text AS record_id,
      NULL::text AS record_label,
      NULL::jsonb AS changes,
      NULL::uuid AS actor_user_id,
      NULL::text AS actor_name,
      NULL::text AS actor_role,
      NULL::text AS actor_kind,
      NULL::text AS actor_label,
      jsonb_build_object(
        'conversation_id', d.conversation_id,
        'day', to_char(d.day, 'YYYY-MM-DD'),
        'count', d.total,
        'inbound', d.inbound,
        'outbound', d.total - d.inbound,
        'last_from', lm.sender_type,
        'last_reply_at', lr.created_at,
        'last_reply_by', CASE
          WHEN lr.sender_type IS NULL THEN NULL
          WHEN lr.ai_generated THEN 'ai'
          WHEN lr.sender_type = 'bot' THEN 'automation'
          ELSE 'person' END,
        'last_reply_name', CASE WHEN lr.sender_type = 'agent' THEN lr.by_name END
      ) AS extra
    FROM days d
    JOIN last_msg lm ON lm.conversation_id = d.conversation_id AND lm.day = d.day
    LEFT JOIN last_reply lr ON lr.conversation_id = d.conversation_id AND lr.day = d.day
  ),
  merged AS (
    SELECT g.*, NULL::jsonb AS extra FROM logged g WHERE cardinality(g.kinds) > 0
    UNION ALL
    SELECT * FROM chat
  ),
  page AS (
    SELECT * FROM merged mg
    WHERE (v_filter = 'all' OR v_filter = ANY (mg.kinds))
      AND (p_before_at IS NULL OR (mg.occurred_at, mg.entry_key) < (p_before_at, p_before_key))
    ORDER BY mg.occurred_at DESC, mg.entry_key DESC
    LIMIT v_limit
  )
  SELECT
    pg.entry_key, pg.occurred_at, pg.kinds, pg.action, pg.record_table, pg.record_id, pg.record_label,
    pg.changes, pg.actor_user_id, pg.actor_name, pg.actor_role, pg.actor_kind, pg.actor_label,
    CASE WHEN pg.record_table = 'conversations' THEN pg.extra ELSE (
      SELECT jsonb_strip_nulls(jsonb_build_object(
        -- Stages a move went from / to (name and key: the Opportunity
        -- board's stages are named by key in the app's language).
        'stages', (
          SELECT jsonb_object_agg(s.id::text, jsonb_build_object('name', s.name, 'key', s.stage_key))
          FROM pipeline_stages s
          WHERE pg.changes ? 'stage_id'
            AND s.id::text IN (SELECT jsonb_array_elements_text(pg.changes -> 'stage_id'))
        ),
        -- People named by a change (assignee, coach), by profile id or user id.
        'people', (
          SELECT jsonb_object_agg(k.v, p.full_name)
          FROM (
            SELECT jsonb_array_elements_text(pg.changes -> f) AS v
            FROM unnest(ARRAY['assigned_to', 'coach_user_id']) AS f
            WHERE pg.changes ? f
          ) k
          JOIN profiles p ON p.account_id = v_deal.account_id AND (p.id::text = k.v OR p.user_id::text = k.v)
          WHERE k.v IS NOT NULL
        ),
        'boards', (
          SELECT jsonb_object_agg(b.id::text, b.name)
          FROM pipelines b
          WHERE pg.changes ? 'pipeline_id' AND b.account_id = v_deal.account_id
            AND b.id::text IN (SELECT jsonb_array_elements_text(pg.changes -> 'pipeline_id'))
        ),
        -- Contacts a card was moved between (only those the caller sees).
        'contacts', (
          SELECT jsonb_object_agg(c.id::text, coalesce(nullif(btrim(c.name), ''), c.phone))
          FROM contacts c
          WHERE pg.changes ? 'contact_id' AND pg.record_table = 'deals'
            AND c.account_id = v_deal.account_id
            AND c.id::text IN (SELECT jsonb_array_elements_text(pg.changes -> 'contact_id'))
            AND can_view_contact_row(c.account_id, c.id, c.user_id)
        )
      ))
    ) END
  FROM page pg
  ORDER BY pg.occurred_at DESC, pg.entry_key DESC;
END;
$$;

ALTER FUNCTION public.card_activity(UUID, TEXT, TIMESTAMPTZ, TEXT, INTEGER, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.card_activity(UUID, TEXT, TIMESTAMPTZ, TEXT, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.card_activity(UUID, TEXT, TIMESTAMPTZ, TEXT, INTEGER, TEXT) TO authenticated, service_role;
