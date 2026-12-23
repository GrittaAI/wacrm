-- boards_opportunity.sql
--
-- Migration 073: the enquiries board is called "Opportunity".
--
--   - a new account's enquiries board is made as 'Opportunity'
--   - an existing board still named 'Enquiries' is renamed
--   - a board the coach renamed ('My leads') keeps its name
--   - a normal board that happens to be called 'Enquiries' is untouched
--   - a Viewer (as the app runs: role authenticated, app.user_id set)
--     gets the id of the account's existing board, and on an account
--     with no board yet gets NULL and no board is made
--   - someone outside the account is still refused
--   - board_open_counts (the tab counts) gives, per board, the same
--     number of open cards each role can see on that board: everything
--     for owners and viewers, only their own cards for an agent
--
-- The migration is re-applied inside this transaction (\ir below) after
-- the old-style boards are set up, so its UPDATE is what's tested, not
-- a copy of it. Runs inside one transaction and rolls back, so it
-- leaves nothing behind. Run from the repo root:
--   psql -v ON_ERROR_STOP=1 -q -f db/tests/boards_opportunity.sql

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('dddddddd-7300-4000-8000-000000000001', 'bo-new@example.test',     '{"full_name":"New coach"}'),
  ('dddddddd-7300-4000-8000-000000000002', 'bo-old@example.test',     '{"full_name":"Old coach"}'),
  ('dddddddd-7300-4000-8000-000000000003', 'bo-renamed@example.test', '{"full_name":"Renamed coach"}'),
  ('dddddddd-7300-4000-8000-000000000004', 'bo-empty@example.test',   '{"full_name":"Coach with no board"}'),
  ('dddddddd-7300-4000-8000-000000000005', 'bo-viewer1@example.test', '{"full_name":"Viewer of old"}'),
  ('dddddddd-7300-4000-8000-000000000006', 'bo-viewer2@example.test', '{"full_name":"Viewer of empty"}'),
  ('dddddddd-7300-4000-8000-000000000007', 'bo-outsider@example.test','{"full_name":"Outsider"}'),
  ('dddddddd-7300-4000-8000-000000000008', 'bo-agent@example.test',   '{"full_name":"Agent of old"}');

-- The two viewers join their coach's account as viewers.
UPDATE profiles p
SET account_id = a.id, account_role = 'viewer'
FROM accounts a
WHERE (p.user_id = 'dddddddd-7300-4000-8000-000000000005' AND a.owner_user_id = 'dddddddd-7300-4000-8000-000000000002')
   OR (p.user_id = 'dddddddd-7300-4000-8000-000000000006' AND a.owner_user_id = 'dddddddd-7300-4000-8000-000000000004');
-- And an agent joins the old coach's account.
UPDATE profiles p
SET account_id = a.id, account_role = 'agent'
FROM accounts a
WHERE p.user_id = 'dddddddd-7300-4000-8000-000000000008' AND a.owner_user_id = 'dddddddd-7300-4000-8000-000000000002';
DELETE FROM accounts WHERE owner_user_id IN ('dddddddd-7300-4000-8000-000000000005', 'dddddddd-7300-4000-8000-000000000006', 'dddddddd-7300-4000-8000-000000000008');

CREATE TEMP TABLE bo_ids (name TEXT PRIMARY KEY, id UUID);
GRANT ALL ON bo_ids TO authenticated;

-- Boards made the old way, before 073: named 'Enquiries'.
DO $$
DECLARE
  v_old UUID := (SELECT id FROM accounts WHERE owner_user_id = 'dddddddd-7300-4000-8000-000000000002');
  v_renamed UUID := (SELECT id FROM accounts WHERE owner_user_id = 'dddddddd-7300-4000-8000-000000000003');
  v_id UUID;
BEGIN
  IF v_old IS NULL OR v_renamed IS NULL THEN
    RAISE EXCEPTION 'signup did not create the test accounts';
  END IF;

  INSERT INTO pipelines (user_id, account_id, name, is_enquiries)
    VALUES ('dddddddd-7300-4000-8000-000000000002', v_old, 'Enquiries', TRUE) RETURNING id INTO v_id;
  INSERT INTO bo_ids VALUES ('old', v_id);

  INSERT INTO pipelines (user_id, account_id, name, is_enquiries)
    VALUES ('dddddddd-7300-4000-8000-000000000003', v_renamed, 'My leads', TRUE) RETURNING id INTO v_id;
  INSERT INTO bo_ids VALUES ('renamed', v_id);

  -- A normal board that is called 'Enquiries' is not the enquiries board.
  INSERT INTO pipelines (user_id, account_id, name, is_enquiries)
    VALUES ('dddddddd-7300-4000-8000-000000000003', v_renamed, 'Enquiries', FALSE) RETURNING id INTO v_id;
  INSERT INTO bo_ids VALUES ('plain', v_id);
END $$;

-- Apply migration 073 again, now that the old boards exist.
\ir ../../supabase/migrations/073_boards_opportunity.sql

DO $$
DECLARE
  v_new_acct UUID := (SELECT id FROM accounts WHERE owner_user_id = 'dddddddd-7300-4000-8000-000000000001');
  v_old_acct UUID := (SELECT id FROM accounts WHERE owner_user_id = 'dddddddd-7300-4000-8000-000000000002');
  v_board UUID;
  v_name TEXT;
BEGIN
  -- A new account gets 'Opportunity', with the six enquiry stages.
  v_board := ensure_enquiries_pipeline(v_new_acct);
  SELECT name INTO v_name FROM pipelines WHERE id = v_board;
  IF v_name IS DISTINCT FROM 'Opportunity' THEN
    RAISE EXCEPTION 'new account board: got %, expected Opportunity', v_name;
  END IF;
  IF (SELECT count(*) FROM pipeline_stages WHERE pipeline_id = v_board) <> 6 THEN
    RAISE EXCEPTION 'new account board should have 6 stages';
  END IF;
  IF ensure_enquiries_pipeline(v_new_acct) IS DISTINCT FROM v_board THEN
    RAISE EXCEPTION 'asking again made a second board';
  END IF;

  -- The old 'Enquiries' board is renamed and still the one returned.
  SELECT name INTO v_name FROM pipelines WHERE id = (SELECT id FROM bo_ids WHERE name = 'old');
  IF v_name IS DISTINCT FROM 'Opportunity' THEN
    RAISE EXCEPTION 'old Enquiries board: got %, expected Opportunity', v_name;
  END IF;
  IF ensure_enquiries_pipeline(v_old_acct) IS DISTINCT FROM (SELECT id FROM bo_ids WHERE name = 'old') THEN
    RAISE EXCEPTION 'old account got a new board instead of its own';
  END IF;

  -- A board the coach renamed keeps its name.
  SELECT name INTO v_name FROM pipelines WHERE id = (SELECT id FROM bo_ids WHERE name = 'renamed');
  IF v_name IS DISTINCT FROM 'My leads' THEN
    RAISE EXCEPTION 'renamed board: got %, expected My leads', v_name;
  END IF;

  -- A normal board called 'Enquiries' is left alone.
  SELECT name INTO v_name FROM pipelines WHERE id = (SELECT id FROM bo_ids WHERE name = 'plain');
  IF v_name IS DISTINCT FROM 'Enquiries' THEN
    RAISE EXCEPTION 'plain board: got %, expected Enquiries', v_name;
  END IF;
END $$;

-- Viewers, under row-level security as the app runs.
INSERT INTO bo_ids SELECT 'old_acct', id FROM accounts WHERE owner_user_id = 'dddddddd-7300-4000-8000-000000000002';
INSERT INTO bo_ids SELECT 'empty_acct', id FROM accounts WHERE owner_user_id = 'dddddddd-7300-4000-8000-000000000004';
DO $$
BEGIN
  IF (SELECT count(*) FROM bo_ids WHERE name IN ('old_acct', 'empty_acct') AND id IS NOT NULL) <> 2 THEN
    RAISE EXCEPTION 'viewer test accounts missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pipelines WHERE account_id = (SELECT id FROM bo_ids WHERE name = 'empty_acct') AND is_enquiries) THEN
    RAISE EXCEPTION 'the empty account should start with no enquiries board';
  END IF;
END $$;

-- Cards for the tab counts, on the old account: the Opportunity board has
-- three open (one made by the agent) and one won; a second board has one
-- open card the agent can't see.
DO $$
DECLARE
  v_acct UUID := (SELECT id FROM bo_ids WHERE name = 'old_acct');
  v_owner UUID := 'dddddddd-7300-4000-8000-000000000002';
  v_agent UUID := 'dddddddd-7300-4000-8000-000000000008';
  v_opp UUID := (SELECT id FROM bo_ids WHERE name = 'old');
  v_second UUID; v_opp_stage UUID; v_second_stage UUID;
BEGIN
  INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES (v_opp, 'New', 0) RETURNING id INTO v_opp_stage;
  INSERT INTO pipelines (user_id, account_id, name) VALUES (v_owner, v_acct, 'Second') RETURNING id INTO v_second;
  INSERT INTO bo_ids VALUES ('second', v_second);
  INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES (v_second, 'Start', 0) RETURNING id INTO v_second_stage;
  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, title, status) VALUES
    (v_owner, v_acct, v_opp, v_opp_stage, 'Owner open 1', 'open'),
    (v_owner, v_acct, v_opp, v_opp_stage, 'Owner open 2', 'open'),
    (v_agent, v_acct, v_opp, v_opp_stage, 'Agent open', 'open'),
    (v_owner, v_acct, v_opp, v_opp_stage, 'Owner won', 'won'),
    (v_owner, v_acct, v_second, v_second_stage, 'Second open', 'open');
END $$;

-- counts_ok(who, expected opportunity count, expected second count):
-- board_open_counts matches both the expected numbers and a plain
-- per-board count under the same person's row-level security.
CREATE OR REPLACE FUNCTION pg_temp.counts_ok(p_who TEXT, p_opp BIGINT, p_second BIGINT) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE
  v_acct UUID := (SELECT id FROM bo_ids WHERE name = 'old_acct');
  v_board RECORD;
  v_grouped BIGINT;
  v_plain BIGINT;
BEGIN
  FOR v_board IN
    SELECT b.id, CASE b.name WHEN 'old' THEN p_opp ELSE p_second END AS expected
    FROM bo_ids b WHERE b.name IN ('old', 'second')
  LOOP
    SELECT coalesce((SELECT c.open_count FROM board_open_counts(v_acct) c WHERE c.pipeline_id = v_board.id), 0) INTO v_grouped;
    SELECT count(*) INTO v_plain FROM deals WHERE pipeline_id = v_board.id AND status = 'open';
    IF v_grouped <> v_board.expected OR v_grouped <> v_plain THEN
      RAISE EXCEPTION '% tab count: got %, expected % (board shows %)', p_who, v_grouped, v_board.expected, v_plain;
    END IF;
  END LOOP;
END $$;

SET LOCAL ROLE authenticated;

SELECT set_config('app.user_id', 'dddddddd-7300-4000-8000-000000000002', true);
SELECT pg_temp.counts_ok('owner', 3, 1);
SELECT set_config('app.user_id', 'dddddddd-7300-4000-8000-000000000005', true);
SELECT pg_temp.counts_ok('viewer', 3, 1);
SELECT set_config('app.user_id', 'dddddddd-7300-4000-8000-000000000008', true);
SELECT pg_temp.counts_ok('agent', 1, 0);
-- Someone outside the account counts nothing.
SELECT set_config('app.user_id', 'dddddddd-7300-4000-8000-000000000007', true);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM board_open_counts((SELECT id FROM bo_ids WHERE name = 'old_acct'))) THEN
    RAISE EXCEPTION 'an outsider got tab counts';
  END IF;
END $$;

-- A Viewer gets the existing board's id.
SELECT set_config('app.user_id', 'dddddddd-7300-4000-8000-000000000005', true);
DO $$
DECLARE
  v_got UUID := ensure_enquiries_pipeline((SELECT id FROM bo_ids WHERE name = 'old_acct'));
BEGIN
  IF v_got IS DISTINCT FROM (SELECT id FROM bo_ids WHERE name = 'old') THEN
    RAISE EXCEPTION 'viewer got % instead of the existing board', v_got;
  END IF;
END $$;

-- A Viewer on an account with no board gets NULL, and nothing is made.
SELECT set_config('app.user_id', 'dddddddd-7300-4000-8000-000000000006', true);
DO $$
DECLARE
  v_got UUID := ensure_enquiries_pipeline((SELECT id FROM bo_ids WHERE name = 'empty_acct'));
BEGIN
  IF v_got IS NOT NULL THEN
    RAISE EXCEPTION 'viewer on an account with no board got %, expected NULL', v_got;
  END IF;
END $$;

-- Someone outside the account is still refused.
SELECT set_config('app.user_id', 'dddddddd-7300-4000-8000-000000000007', true);
DO $$
DECLARE
  v_refused BOOLEAN := FALSE;
BEGIN
  BEGIN
    PERFORM ensure_enquiries_pipeline((SELECT id FROM bo_ids WHERE name = 'old_acct'));
  EXCEPTION WHEN insufficient_privilege THEN
    v_refused := TRUE;
  END;
  IF NOT v_refused THEN
    RAISE EXCEPTION 'an outsider was not refused';
  END IF;
END $$;

SELECT set_config('app.user_id', '', true);
RESET ROLE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pipelines WHERE account_id = (SELECT id FROM bo_ids WHERE name = 'empty_acct')) THEN
    RAISE EXCEPTION 'a viewer''s call made a board';
  END IF;
END $$;

SELECT 'boards opportunity: passed' AS result;
ROLLBACK;
