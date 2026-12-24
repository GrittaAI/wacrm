-- ============================================================
-- 076: Cards keep their order inside a stage.
--
-- Drag a card up or down in its stage and it stays there, after a
-- reload and for everyone on the team. A new card lands at the top of
-- its stage; a card dragged to another stage lands where it was let go.
--
-- deals.position (double precision): the card's place in its stage,
-- smallest first. Places are spread out (1024 apart) so a move writes
-- just the moved card: its new place is halfway between the cards
-- above and below it. When two cards end up too close to split (after
-- dozens of drops into the same gap) the stage is renumbered once, in
-- the same order, and the move goes on.
--
-- Ties (two cards with the same place, e.g. two chats arriving in the
-- same instant) read newest first, then by id: the order the app sorts
-- by (src/lib/pipelines/card-order.ts compareCards). Keep the two in step.
--
-- Moves go through one call:
--
--   move_deal(p_deal_id, p_stage_id, p_before_id, p_after_id, p_lost_reason)
--
-- p_before_id / p_after_id are the cards just above and just below the
-- spot where the card was dropped, as the mover's screen showed them
-- (NULL for none). The new place is worked out here from where those
-- cards are NOW, so two people moving cards at the same moment both
-- keep their moves: the calls for one stage take turns (a lock per
-- stage, held to the end of the call), and the second one places its
-- card next to its neighbour as the first one left it.
--
-- On the Opportunity board (is_enquiries) a move to another stage also
-- sets the card's status from the stage it lands in, as the board did
-- in the app before (src/lib/coaching/enquiries.ts dealStatusFor): Won
-- -> won, Lost -> lost (with p_lost_reason), any other -> open. Other
-- boards keep the status as it is, as before.
--
-- Who: owners, admins and agents (agents only on cards they may
-- change: the deals_update policy, 070). Viewers can't move cards.
-- SECURITY INVOKER, so row-level security applies to the move as to
-- any UPDATE of the caller's own; the explicit checks only turn
-- "nothing happened" into a clear error.
--
-- Every existing trigger still runs on the UPDATE: stage history in the
-- activity log (audit_deals), call_booked_at (071), closed_at (059),
-- assignment notifications (072). The activity log:
--   - a move to another stage is the usual "update" entry, with the
--     stage (and status, on Opportunity) from -> to;
--   - a move inside a stage is one "reorder" entry with the stage it
--     stayed in (from = to), so it shows in the card's history without
--     reading as a stage change;
--   - `position` itself is never listed in an entry, and renumbering a
--     stage writes nothing.
-- A move inside a stage doesn't count as working on the card, so it
-- leaves updated_at alone (it feeds "idle deals" on the Dashboard).
--
-- Cards made anywhere else (the deal form, Add card, a WhatsApp chat
-- via open_enquiry_for_contact, the public API, imports, automations)
-- get their place from a trigger: the top of their stage. A card moved
-- to another stage by anything other than move_deal (the deal form,
-- the WhatsApp reply that moves New to Replied, Make client) also goes
-- to the top of the stage it lands in.
--
-- Existing cards keep the order the boards show today: newest first on
-- every board, and on the Opportunity board the order it sorted by
-- (longest waiting reply first, then most recent activity), worked out
-- once here from each contact's latest chat.
-- ============================================================

ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS position DOUBLE PRECISION;

-- The activity log never lists `position` (a move shows as its stage
-- change, or as a "reorder" entry below). Set before the backfill so
-- the backfill writes no entries.
DROP TRIGGER IF EXISTS audit_deals ON public.deals;
CREATE TRIGGER audit_deals AFTER INSERT OR UPDATE OR DELETE ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('deals', 'title', '', 'updated_at,call_booked_at,position', '');

-- A move inside a stage (only `position` changed) isn't work on the
-- card: updated_at stays. Any other change stamps it as before.
DROP TRIGGER IF EXISTS set_updated_at ON public.deals;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.deals
  FOR EACH ROW
  WHEN (
    OLD.position IS NOT DISTINCT FROM NEW.position
    OR (to_jsonb(OLD) - 'position' - 'updated_at') IS DISTINCT FROM (to_jsonb(NEW) - 'position' - 'updated_at')
  )
  EXECUTE FUNCTION public.update_updated_at_column();

-- Back-fill: today's order on each board, 1024 apart. Only fills cards
-- with no place yet, so it can run again safely (db/tests/card_order.sql
-- runs it on cards of its own). Only `position` changes, so updated_at
-- stays (trigger above) and the activity log writes nothing.
CREATE OR REPLACE FUNCTION public.backfill_deal_positions()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  WITH latest_chat AS (
    SELECT DISTINCT ON (c.contact_id)
      c.contact_id, c.last_message_at, c.last_inbound_at, c.last_reply_at
    FROM conversations c
    WHERE c.contact_id IS NOT NULL
    ORDER BY c.contact_id, c.last_message_at DESC NULLS LAST
  ),
  facts AS (
    SELECT
      d.id,
      d.stage_id,
      d.created_at,
      COALESCE(pl.is_enquiries, false) AS opportunity,
      -- Waiting for a reply, as the Opportunity board's cards show it:
      -- 0 overdue (a day or more), 1 waiting (an hour or more), 2 fresh,
      -- 3 nothing waiting (also every card in Won and Lost).
      CASE
        WHEN s.stage_key IN ('won', 'lost') OR lc.last_inbound_at IS NULL THEN 3
        WHEN lc.last_reply_at IS NOT NULL AND lc.last_reply_at >= lc.last_inbound_at THEN 3
        WHEN lc.last_inbound_at <= now() - interval '1 day' THEN 0
        WHEN lc.last_inbound_at <= now() - interval '1 hour' THEN 1
        ELSE 2
      END AS wait_rank,
      lc.last_inbound_at,
      COALESCE(lc.last_message_at, d.updated_at, d.created_at) AS last_activity
    FROM deals d
    JOIN pipelines pl ON pl.id = d.pipeline_id
    LEFT JOIN pipeline_stages s ON s.id = d.stage_id
    LEFT JOIN latest_chat lc ON lc.contact_id = d.contact_id
    WHERE d.position IS NULL
  ),
  ranked AS (
    SELECT
      f.id,
      row_number() OVER (
        PARTITION BY f.stage_id
        ORDER BY
          CASE WHEN f.opportunity THEN f.wait_rank ELSE 0 END,
          -- Waiting cards: the longest wait first.
          CASE WHEN f.opportunity AND f.wait_rank < 3 THEN f.last_inbound_at END ASC NULLS LAST,
          -- The rest: the most recent activity first.
          CASE WHEN f.opportunity AND f.wait_rank = 3 THEN f.last_activity END DESC NULLS LAST,
          f.created_at DESC NULLS LAST,
          f.id
      ) AS rn
    FROM facts f
  )
  UPDATE deals d
  SET position = r.rn * 1024
  FROM ranked r
  WHERE d.id = r.id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

ALTER FUNCTION public.backfill_deal_positions() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.backfill_deal_positions() FROM PUBLIC, anon, authenticated;

SELECT public.backfill_deal_positions();

ALTER TABLE public.deals ALTER COLUMN position SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_deals_stage_position ON public.deals (stage_id, position);

-- ------------------------------------------------------------
-- New cards at the top; cards moved by other means to the top of the
-- stage they land in.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.place_deal_in_stage()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.position IS NOT NULL THEN
      RETURN NEW;
    END IF;
  ELSIF NEW.stage_id IS NOT DISTINCT FROM OLD.stage_id
     OR COALESCE(current_setting('app.deal_move', true), '') = 'on'
     OR NEW.position IS DISTINCT FROM OLD.position THEN
    -- Same stage, a move_deal call (it sets the place itself), or the
    -- caller chose a place: keep it.
    RETURN NEW;
  END IF;
  -- Above every card in the stage, whoever can see them (definer).
  SELECT COALESCE(min(d.position), 1024) - 1024 INTO NEW.position
  FROM deals d
  WHERE d.stage_id = NEW.stage_id AND d.id <> NEW.id;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.place_deal_in_stage() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.place_deal_in_stage() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS deals_place_in_stage ON public.deals;
CREATE TRIGGER deals_place_in_stage
  BEFORE INSERT OR UPDATE OF stage_id ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.place_deal_in_stage();

-- ------------------------------------------------------------
-- Activity log: a move inside a stage.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.audit_deal_reorder()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_name TEXT;
  v_role account_role_enum;
BEGIN
  -- Only people's moves inside one stage; stage moves are the usual
  -- "update" entry, renumbering (app.deal_renumber) is no one's move.
  IF v_uid IS NULL
     OR NEW.stage_id IS DISTINCT FROM OLD.stage_id
     OR NEW.position IS NOT DISTINCT FROM OLD.position
     OR COALESCE(current_setting('app.deal_renumber', true), '') = 'on'
     OR NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = NEW.account_id) THEN
    RETURN NULL;
  END IF;
  SELECT p.full_name, p.account_role INTO v_name, v_role
  FROM profiles p WHERE p.user_id = v_uid;
  INSERT INTO audit_log (
    account_id, actor_user_id, actor_name, actor_role, action, category,
    record_table, record_id, record_label, changes, owner_only
  ) VALUES (
    NEW.account_id, v_uid, v_name, v_role, 'reorder', 'deals',
    'deals', NEW.id::text, left(NEW.title, 200),
    jsonb_build_object('stage_id', jsonb_build_array(OLD.stage_id, NEW.stage_id)),
    false
  );
  RETURN NULL;
END;
$$;

ALTER FUNCTION public.audit_deal_reorder() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.audit_deal_reorder() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS audit_deal_reorder ON public.deals;
CREATE TRIGGER audit_deal_reorder AFTER UPDATE OF position ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.audit_deal_reorder();

-- ------------------------------------------------------------
-- Renumbering a stage (rare): same order, 1024 apart. Definer, so the
-- cards an agent can't see keep their place among the others too. It
-- only respaces the order everyone already sees, so any member who can
-- move cards (owner, admin, agent) of the stage's account may run it
-- (move_deal is SECURITY INVOKER and calls it, so they need EXECUTE).
-- It takes the stage's lock, like move_deal, so it never runs in the
-- middle of a move there.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.renumber_stage_cards(p_stage_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account UUID;
BEGIN
  SELECT pl.account_id INTO v_account
  FROM pipeline_stages s JOIN pipelines pl ON pl.id = s.pipeline_id
  WHERE s.id = p_stage_id;
  IF v_account IS NULL OR NOT is_account_member(v_account, 'agent') THEN
    RAISE EXCEPTION 'Stage not found' USING ERRCODE = '22023';
  END IF;
  -- The same per-stage lock move_deal takes (advisory locks are
  -- re-entrant, so a call from inside move_deal just holds it again): a
  -- direct call can't renumber a stage while a move is working out a
  -- place there.
  PERFORM pg_advisory_xact_lock(hashtextextended('deal_stage:' || p_stage_id::text, 0));
  PERFORM set_config('app.deal_renumber', 'on', true);
  WITH ranked AS (
    SELECT d.id, row_number() OVER (ORDER BY d.position, d.created_at DESC NULLS LAST, d.id) AS rn
    FROM deals d
    WHERE d.stage_id = p_stage_id
  )
  UPDATE deals d
  SET position = r.rn * 1024
  FROM ranked r
  WHERE d.id = r.id AND d.position IS DISTINCT FROM (r.rn * 1024)::double precision;
  PERFORM set_config('app.deal_renumber', '', true);
END;
$$;

ALTER FUNCTION public.renumber_stage_cards(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.renumber_stage_cards(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.renumber_stage_cards(UUID) TO authenticated, service_role;

-- ------------------------------------------------------------
-- The move.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.move_deal(
  p_deal_id UUID,
  p_stage_id UUID,
  p_before_id UUID DEFAULT NULL,
  p_after_id UUID DEFAULT NULL,
  p_lost_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_pipeline UUID;
  v_from_stage UUID;
  v_role account_role_enum;
  v_stage_pipeline UUID;
  v_stage_key TEXT;
  v_opportunity BOOLEAN;
  v_lo DOUBLE PRECISION;
  v_hi DOUBLE PRECISION;
  v_pos DOUBLE PRECISION;
  v_anchor DOUBLE PRECISION;
  v_tries INT := 0;
  v_status TEXT;
  v_lost TEXT;
  v_count INT;
  v_row deals%ROWTYPE;
BEGIN
  IF p_deal_id IS NULL OR p_stage_id IS NULL THEN
    RAISE EXCEPTION 'A card and a stage are needed' USING ERRCODE = '22023';
  END IF;

  -- What the caller can see of the card (RLS): someone outside the
  -- account, or an agent the card is hidden from, gets "not found".
  SELECT account_id, pipeline_id, stage_id INTO v_account, v_pipeline, v_from_stage
  FROM deals WHERE id = p_deal_id;
  IF v_account IS NULL THEN
    RAISE EXCEPTION 'Card not found' USING ERRCODE = '22023';
  END IF;
  v_role := member_role(v_account);
  IF v_role IS NULL OR v_role NOT IN ('owner', 'admin', 'agent') THEN
    RAISE EXCEPTION 'Only owners, admins and agents can move cards' USING ERRCODE = '42501';
  END IF;

  SELECT s.pipeline_id, s.stage_key, COALESCE(pl.is_enquiries, false)
    INTO v_stage_pipeline, v_stage_key, v_opportunity
  FROM pipeline_stages s JOIN pipelines pl ON pl.id = s.pipeline_id
  WHERE s.id = p_stage_id;
  IF v_stage_pipeline IS NULL OR v_stage_pipeline <> v_pipeline THEN
    RAISE EXCEPTION 'That stage is not on this card''s board' USING ERRCODE = '22023';
  END IF;

  -- Moves touching the same stages take turns, always locking stages in
  -- the same order, so two at once can't deadlock.
  PERFORM pg_advisory_xact_lock(hashtextextended('deal_stage:' || least(v_from_stage, p_stage_id)::text, 0));
  IF v_from_stage <> p_stage_id THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('deal_stage:' || greatest(v_from_stage, p_stage_id)::text, 0));
  END IF;

  -- Lock the card; with RLS this also needs the right to change it.
  SELECT * INTO v_row FROM deals WHERE id = p_deal_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'You can''t move this card' USING ERRCODE = '42501';
  END IF;

  LOOP
    v_tries := v_tries + 1;
    v_lo := NULL;
    v_hi := NULL;
    v_anchor := NULL;

    IF p_before_id IS NOT NULL THEN
      SELECT position INTO v_anchor FROM deals
      WHERE id = p_before_id AND stage_id = p_stage_id AND id <> p_deal_id;
    END IF;

    IF v_anchor IS NOT NULL THEN
      -- Just below the card that was above the drop.
      v_lo := v_anchor;
      SELECT min(position) INTO v_hi FROM deals
      WHERE stage_id = p_stage_id AND id <> p_deal_id AND id <> p_before_id AND position >= v_lo;
    ELSE
      IF p_after_id IS NOT NULL THEN
        SELECT position INTO v_anchor FROM deals
        WHERE id = p_after_id AND stage_id = p_stage_id AND id <> p_deal_id;
      END IF;
      IF v_anchor IS NOT NULL THEN
        -- Just above the card that was below the drop.
        v_hi := v_anchor;
        SELECT max(position) INTO v_lo FROM deals
        WHERE stage_id = p_stage_id AND id <> p_deal_id AND id <> p_after_id AND position <= v_hi;
      ELSIF p_before_id IS NOT NULL AND p_after_id IS NULL THEN
        -- Dropped at the bottom, and the card above has gone since.
        SELECT max(position) INTO v_lo FROM deals
        WHERE stage_id = p_stage_id AND id <> p_deal_id;
      ELSE
        -- Dropped at the top (or both neighbours have gone).
        SELECT min(position) INTO v_hi FROM deals
        WHERE stage_id = p_stage_id AND id <> p_deal_id;
      END IF;
    END IF;

    v_pos := CASE
      WHEN v_lo IS NULL AND v_hi IS NULL THEN 0
      WHEN v_lo IS NULL THEN v_hi - 1024
      WHEN v_hi IS NULL THEN v_lo + 1024
      ELSE (v_lo + v_hi) / 2
    END;

    -- Room between the two (and no tie with either)? Otherwise
    -- renumber the stage once and work it out again.
    EXIT WHEN v_lo IS NULL OR v_hi IS NULL OR (v_pos > v_lo AND v_pos < v_hi AND v_hi - v_lo > 1e-6);
    IF v_tries > 1 THEN
      RAISE EXCEPTION 'Could not find a place for the card' USING ERRCODE = '55000';
    END IF;
    PERFORM renumber_stage_cards(p_stage_id);
  END LOOP;

  PERFORM set_config('app.deal_move', 'on', true);
  IF p_stage_id = v_row.stage_id THEN
    -- Inside the stage: only the place changes.
    UPDATE deals SET position = v_pos
    WHERE id = p_deal_id
    RETURNING * INTO v_row;
  ELSIF v_opportunity THEN
    v_status := CASE v_stage_key WHEN 'won' THEN 'won' WHEN 'lost' THEN 'lost' ELSE 'open' END;
    v_lost := CASE WHEN v_stage_key = 'lost' THEN p_lost_reason END;
    UPDATE deals
    SET stage_id = p_stage_id, position = v_pos, status = v_status, lost_reason = v_lost
    WHERE id = p_deal_id
    RETURNING * INTO v_row;
  ELSE
    UPDATE deals SET stage_id = p_stage_id, position = v_pos
    WHERE id = p_deal_id
    RETURNING * INTO v_row;
  END IF;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  PERFORM set_config('app.deal_move', '', true);
  IF v_count = 0 THEN
    RAISE EXCEPTION 'You can''t move this card' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'stage_id', v_row.stage_id,
    'position', v_row.position,
    'status', v_row.status,
    'lost_reason', v_row.lost_reason,
    'closed_at', v_row.closed_at,
    'updated_at', v_row.updated_at
  );
END;
$$;

ALTER FUNCTION public.move_deal(UUID, UUID, UUID, UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.move_deal(UUID, UUID, UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.move_deal(UUID, UUID, UUID, UUID, TEXT) TO authenticated, service_role;
