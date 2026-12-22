-- ============================================================
-- 069: Enquiries — every new WhatsApp enquiry lands in New.
--
-- Until now only a person's very first message opened an enquiry, so
-- someone who had written before the board existed, or whose enquiry
-- was closed long ago, could message again and never show up.
--
-- open_enquiry_for_contact now runs on every message from someone who
-- isn't a coaching client, and opens a card in New when they have no
-- open enquiry, unless one of theirs was closed (Won or Lost) in the
-- last 7 days: a "thanks, bye" after being marked Lost shouldn't put
-- them straight back on the board.
-- ============================================================

CREATE OR REPLACE FUNCTION public.open_enquiry_for_contact(
  p_account_id UUID,
  p_contact_id UUID,
  p_conversation_id UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pipeline UUID;
  v_stage UUID;
  v_owner UUID;
  v_title TEXT;
  v_deal UUID;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'System only' USING ERRCODE = '42501';
  END IF;

  -- The contact must belong to the account.
  SELECT coalesce(nullif(btrim(name), ''), phone) INTO v_title
  FROM contacts WHERE id = p_contact_id AND account_id = p_account_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- Clients (active or paused) are looked after in Coaching. Checked
  -- before the lock: this runs on every message, and most of a
  -- coach's messages come from clients.
  IF EXISTS (
    SELECT 1 FROM coaching_clients
    WHERE contact_id = p_contact_id AND status IN ('active', 'paused')
  ) THEN
    RETURN NULL;
  END IF;

  SELECT id INTO v_pipeline
  FROM pipelines WHERE account_id = p_account_id AND is_enquiries;
  IF v_pipeline IS NOT NULL AND EXISTS (
    SELECT 1 FROM deals
    WHERE pipeline_id = v_pipeline AND contact_id = p_contact_id AND status = 'open'
  ) THEN
    RETURN NULL;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('enquiry:' || p_contact_id::TEXT));

  IF EXISTS (
    SELECT 1 FROM coaching_clients
    WHERE contact_id = p_contact_id AND status IN ('active', 'paused')
  ) THEN
    RETURN NULL;
  END IF;

  v_pipeline := ensure_enquiries_pipeline(p_account_id);

  IF EXISTS (
    SELECT 1 FROM deals
    WHERE pipeline_id = v_pipeline AND contact_id = p_contact_id
      AND (
        status = 'open'
        OR coalesce(closed_at, updated_at, created_at) > NOW() - INTERVAL '7 days'
      )
  ) THEN
    RETURN NULL;
  END IF;

  SELECT id INTO v_stage FROM pipeline_stages
  WHERE pipeline_id = v_pipeline AND stage_key = 'new';
  IF v_stage IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT owner_user_id INTO v_owner FROM accounts WHERE id = p_account_id;

  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, contact_id,
                     conversation_id, title, value, status)
  VALUES (v_owner, p_account_id, v_pipeline, v_stage, p_contact_id,
          p_conversation_id, v_title, 0, 'open')
  RETURNING id INTO v_deal;
  RETURN v_deal;
END;
$$;

ALTER FUNCTION public.open_enquiry_for_contact(UUID, UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.open_enquiry_for_contact(UUID, UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.open_enquiry_for_contact(UUID, UUID, UUID) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.open_enquiry_for_contact(UUID, UUID, UUID) TO service_role;
