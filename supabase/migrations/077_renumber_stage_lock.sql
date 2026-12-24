-- 077: renumber_stage_cards takes the stage's lock.
--
-- 076 went live before this guard was added to it, so it ships as its
-- own migration (applied migrations are never edited). The per-stage
-- advisory lock is the same one move_deal takes (advisory locks are
-- re-entrant, so a call from inside move_deal just holds it again): a
-- direct call can't renumber a stage while a move is working out a
-- place there. move_deal is SECURITY INVOKER and calls this function,
-- so agents keep EXECUTE.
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
