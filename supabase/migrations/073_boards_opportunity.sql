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
-- ensure_enquiries_pipeline keeps the body, owner, grants, SECURITY
-- DEFINER and search_path of its 068 definition; only the name it
-- inserts changes.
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
  IF auth.uid() IS NOT NULL AND NOT is_account_member(p_account_id, 'agent') THEN
    RAISE EXCEPTION 'Not a member of this account' USING ERRCODE = '42501';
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
