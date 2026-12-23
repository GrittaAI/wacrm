-- ============================================================
-- 073: Pipelines are now "Boards", and the enquiries board is called
-- "Opportunity".
--
-- The app shows one Boards screen with the enquiries board as its
-- first tab. That board (pipelines.is_enquiries) is now named
-- 'Opportunity' when it is first made, and existing boards still
-- carrying the old default name 'Enquiries' are renamed. A coach who
-- already renamed their board keeps their own name.
--
-- Code never matches this board by name, only by is_enquiries, so the
-- rename changes nothing but what people see.
--
-- ensure_enquiries_pipeline keeps the owner, grants, SECURITY DEFINER,
-- search_path and advisory lock of its 068 definition. Two changes:
--   - it names a new board 'Opportunity';
--   - any member of the account, a Viewer too, gets the existing board's
--     id (Viewers see the Opportunity board). Only making the board when
--     it's missing stays agent and up: for a Viewer on an account with
--     no board yet it returns NULL and creates nothing.
--
-- board_open_counts gives the Boards screen's tab counts (open cards per
-- board) in one call instead of one count per board.
-- ============================================================

CREATE OR REPLACE FUNCTION public.ensure_enquiries_pipeline(p_account_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pipeline UUID;
  v_owner UUID;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF NOT is_account_member(p_account_id, 'viewer') THEN
      RAISE EXCEPTION 'Not a member of this account' USING ERRCODE = '42501';
    END IF;
    -- Below agent: read only. The existing board's id, or NULL.
    IF NOT is_account_member(p_account_id, 'agent') THEN
      SELECT id INTO v_pipeline
      FROM pipelines WHERE account_id = p_account_id AND is_enquiries;
      RETURN v_pipeline;
    END IF;
  END IF;

  -- Two first messages at once must not create two boards.
  PERFORM pg_advisory_xact_lock(hashtext('enquiries:' || p_account_id::TEXT));

  SELECT id INTO v_pipeline
  FROM pipelines WHERE account_id = p_account_id AND is_enquiries;
  IF v_pipeline IS NOT NULL THEN
    RETURN v_pipeline;
  END IF;

  SELECT owner_user_id INTO v_owner FROM accounts WHERE id = p_account_id;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'Account not found' USING ERRCODE = '22023';
  END IF;

  INSERT INTO pipelines (user_id, account_id, name, is_enquiries)
  VALUES (v_owner, p_account_id, 'Opportunity', TRUE)
  RETURNING id INTO v_pipeline;

  INSERT INTO pipeline_stages (pipeline_id, name, position, color, stage_key) VALUES
    (v_pipeline, 'New',             0, '#3b82f6', 'new'),
    (v_pipeline, 'Replied',         1, '#14b8a6', 'replied'),
    (v_pipeline, 'Call booked',     2, '#f59e0b', 'call_booked'),
    (v_pipeline, 'Payment pending', 3, '#f97316', 'payment_pending'),
    (v_pipeline, 'Won',             4, '#22c55e', 'won'),
    (v_pipeline, 'Lost',            5, '#64748b', 'lost');

  RETURN v_pipeline;
END;
$$;

ALTER FUNCTION public.ensure_enquiries_pipeline(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.ensure_enquiries_pipeline(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ensure_enquiries_pipeline(UUID) TO authenticated, service_role;

-- Boards still on the old default name take the new one; a board the
-- coach renamed keeps its name.
UPDATE public.pipelines
SET name = 'Opportunity'
WHERE is_enquiries AND name = 'Enquiries';

-- ------------------------------------------------------------
-- Tab counts: open cards per board, in one call.
--
-- SECURITY INVOKER, so the deals_select policy (070) decides what each
-- person counts, exactly as on the boards themselves: owners, admins and
-- viewers count every open card; an agent counts only the cards they can
-- open. A board with no open cards has no row (the app shows 0).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.board_open_counts(p_account_id UUID)
RETURNS TABLE (pipeline_id UUID, open_count BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT d.pipeline_id, count(*)::BIGINT
  FROM deals d
  WHERE d.account_id = p_account_id
    AND d.status = 'open'
  GROUP BY d.pipeline_id;
$$;

ALTER FUNCTION public.board_open_counts(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.board_open_counts(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.board_open_counts(UUID) TO authenticated, service_role;
