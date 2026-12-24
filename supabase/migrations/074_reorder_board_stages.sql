-- ============================================================
-- 074: Move a board's stages by dragging their columns.
--
-- Owners and admins can now drag a stage column on any board (the
-- Opportunity board too) to a new place. The new order is saved at
-- once for the whole team with one call:
--
--   reorder_pipeline_stages(p_pipeline_id, p_stage_ids)
--
-- p_stage_ids is every stage of the board, in the new left-to-right
-- order. Each stage's position becomes its place in that list (0, 1,
-- 2, ...). Only `position` changes: names, colours and stage_key are
-- left alone, so someone renaming a stage at the same moment isn't
-- overwritten (the Edit stages sheet's save writes whole rows).
--
-- Checks:
--   - the caller must be an owner or admin of the board's account
--     (the same rule as the pipeline_stages_modify policy, 017);
--   - the list must hold each of the board's stages exactly once, so a
--     stage added or deleted by someone else since the board was
--     loaded makes the call fail (the app reloads) instead of leaving
--     a stage without a place.
--
-- SECURITY INVOKER: row-level security still applies to the UPDATE, so
-- this function can't do anything the caller couldn't already do with
-- an UPDATE of their own; the explicit role check only turns "nothing
-- happened" into a clear error. The board's stage rows are locked for
-- the update, so two people dropping at once are applied one after
-- the other.
--
-- Nothing in the database or the app picks a stage by position: new
-- chats land in the Opportunity board's 'new' stage by stage_key
-- (open_enquiry_for_contact, 069), Won and Lost are found by stage_key,
-- and automations name a stage by id. Moving a column changes only
-- the order people see.
-- ============================================================

CREATE OR REPLACE FUNCTION public.reorder_pipeline_stages(p_pipeline_id UUID, p_stage_ids UUID[])
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_listed INT;
  v_distinct INT;
  v_stages INT;
  v_matched INT;
BEGIN
  SELECT account_id INTO v_account FROM pipelines WHERE id = p_pipeline_id;
  IF v_account IS NULL THEN
    RAISE EXCEPTION 'Board not found' USING ERRCODE = '22023';
  END IF;
  IF NOT is_account_member(v_account, 'admin') THEN
    RAISE EXCEPTION 'Only owners and admins can move stages' USING ERRCODE = '42501';
  END IF;

  -- Lock this board's stages while they are checked and renumbered.
  PERFORM 1 FROM pipeline_stages WHERE pipeline_id = p_pipeline_id FOR UPDATE;

  v_listed := coalesce(array_length(p_stage_ids, 1), 0);
  SELECT count(DISTINCT x) INTO v_distinct FROM unnest(p_stage_ids) AS x;
  SELECT count(*) INTO v_stages FROM pipeline_stages WHERE pipeline_id = p_pipeline_id;
  SELECT count(*) INTO v_matched
  FROM pipeline_stages
  WHERE pipeline_id = p_pipeline_id AND id = ANY (p_stage_ids);
  IF v_listed = 0 OR v_listed <> v_distinct OR v_listed <> v_stages OR v_matched <> v_stages THEN
    RAISE EXCEPTION 'The stage list does not match this board''s stages' USING ERRCODE = '22023';
  END IF;

  UPDATE pipeline_stages s
  SET position = o.ord - 1
  FROM unnest(p_stage_ids) WITH ORDINALITY AS o(id, ord)
  WHERE s.id = o.id
    AND s.pipeline_id = p_pipeline_id
    AND s.position IS DISTINCT FROM (o.ord - 1)::INT;
END;
$$;

ALTER FUNCTION public.reorder_pipeline_stages(UUID, UUID[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reorder_pipeline_stages(UUID, UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_pipeline_stages(UUID, UUID[]) TO authenticated, service_role;
