-- boards_opportunity.sql
--
-- Migration 073: the enquiries board is called "Opportunity".
--
--   - a new account's enquiries board is made as 'Opportunity'
--   - an existing board still named 'Enquiries' is renamed
--   - a board the coach renamed ('My leads') keeps its name
--   - a normal board that happens to be called 'Enquiries' is untouched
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
  ('dddddddd-7300-4000-8000-000000000003', 'bo-renamed@example.test', '{"full_name":"Renamed coach"}');

CREATE TEMP TABLE bo_ids (name TEXT PRIMARY KEY, id UUID);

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

SELECT 'boards opportunity: passed' AS result;
ROLLBACK;
