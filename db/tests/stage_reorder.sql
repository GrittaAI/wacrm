-- stage_reorder.sql
--
-- Migration 074: reorder_pipeline_stages, the call behind dragging a
-- stage column on a board.
--
--   - an owner and an admin can reorder (positions become 0..n-1 in the
--     order given), on the Opportunity board and on another board
--   - names, colours and stage_key are left alone
--   - New can be moved off the first place, and a new chat still lands
--     in New afterwards (by stage_key, not by position)
--   - an agent and a viewer are refused, and nothing changes
--   - someone outside the account is refused (board not found)
--   - a list that misses a stage, repeats one, adds another board's
--     stage or is empty is refused, and nothing changes
--   - anon can't call it at all
--
-- Runs as the app does (role authenticated, app.user_id set), inside
-- one transaction that rolls back. Run from the repo root:
--   psql -v ON_ERROR_STOP=1 -q -f db/tests/stage_reorder.sql

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('dddddddd-7400-4000-8000-000000000001', 'sr-owner@example.test',    '{"full_name":"Owner"}'),
  ('dddddddd-7400-4000-8000-000000000002', 'sr-admin@example.test',    '{"full_name":"Admin"}'),
  ('dddddddd-7400-4000-8000-000000000003', 'sr-agent@example.test',    '{"full_name":"Agent"}'),
  ('dddddddd-7400-4000-8000-000000000004', 'sr-viewer@example.test',   '{"full_name":"Viewer"}'),
  ('dddddddd-7400-4000-8000-000000000005', 'sr-outsider@example.test', '{"full_name":"Outsider"}');

UPDATE profiles p
SET account_id = a.id,
    account_role = CASE p.user_id
      WHEN 'dddddddd-7400-4000-8000-000000000002' THEN 'admin'::account_role_enum
      WHEN 'dddddddd-7400-4000-8000-000000000003' THEN 'agent'::account_role_enum
      ELSE 'viewer'::account_role_enum
    END
FROM accounts a
WHERE a.owner_user_id = 'dddddddd-7400-4000-8000-000000000001'
  AND p.user_id IN ('dddddddd-7400-4000-8000-000000000002', 'dddddddd-7400-4000-8000-000000000003', 'dddddddd-7400-4000-8000-000000000004');
DELETE FROM accounts WHERE owner_user_id IN ('dddddddd-7400-4000-8000-000000000002', 'dddddddd-7400-4000-8000-000000000003', 'dddddddd-7400-4000-8000-000000000004');

CREATE TEMP TABLE sr_ids (name TEXT PRIMARY KEY, id UUID);
GRANT ALL ON sr_ids TO authenticated;

DO $$
DECLARE
  v_acct UUID := (SELECT id FROM accounts WHERE owner_user_id = 'dddddddd-7400-4000-8000-000000000001');
  v_other_acct UUID := (SELECT id FROM accounts WHERE owner_user_id = 'dddddddd-7400-4000-8000-000000000005');
  v_board UUID;
  v_other UUID;
BEGIN
  IF v_acct IS NULL OR v_other_acct IS NULL THEN
    RAISE EXCEPTION 'signup did not create the test accounts';
  END IF;
  INSERT INTO sr_ids VALUES ('acct', v_acct);
  INSERT INTO sr_ids VALUES ('opp', ensure_enquiries_pipeline(v_acct));

  INSERT INTO pipelines (user_id, account_id, name)
    VALUES ('dddddddd-7400-4000-8000-000000000001', v_acct, 'Renewals') RETURNING id INTO v_board;
  INSERT INTO sr_ids VALUES ('renewals', v_board);
  INSERT INTO pipeline_stages (pipeline_id, name, position, color) VALUES
    (v_board, 'Due soon', 0, '#111111'),
    (v_board, 'Reminded', 1, '#222222'),
    (v_board, 'Renewed',  2, '#333333');

  -- A board in someone else's account.
  INSERT INTO pipelines (user_id, account_id, name)
    VALUES ('dddddddd-7400-4000-8000-000000000005', v_other_acct, 'Theirs') RETURNING id INTO v_other;
  INSERT INTO sr_ids VALUES ('theirs', v_other);
  INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES (v_other, 'Only', 0);
  INSERT INTO sr_ids SELECT 'theirs_stage', id FROM pipeline_stages WHERE pipeline_id = v_other;
END $$;

-- stage ids of a board, by name (or stage_key on Opportunity), in the
-- order given.
CREATE OR REPLACE FUNCTION pg_temp.ids_of(p_board TEXT, p_names TEXT[]) RETURNS UUID[]
LANGUAGE sql AS $$
  SELECT array_agg(s.id ORDER BY n.ord)
  FROM unnest(p_names) WITH ORDINALITY AS n(name, ord)
  JOIN pipeline_stages s
    ON s.pipeline_id = (SELECT id FROM sr_ids WHERE name = p_board)
   AND coalesce(s.stage_key, s.name) = n.name;
$$;

-- The board's stages, left to right, as "name" or "stage_key".
CREATE OR REPLACE FUNCTION pg_temp.order_of(p_board TEXT) RETURNS TEXT
LANGUAGE sql AS $$
  SELECT string_agg(coalesce(stage_key, name) || '@' || position, ',' ORDER BY position, name)
  FROM pipeline_stages WHERE pipeline_id = (SELECT id FROM sr_ids WHERE name = p_board);
$$;

CREATE OR REPLACE FUNCTION pg_temp.expect(p_label TEXT, p_got TEXT, p_want TEXT) RETURNS VOID
LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    RAISE EXCEPTION '%: got %, expected %', p_label, p_got, p_want;
  END IF;
END $$;

-- refused(label, board, names, errcode): the call fails with that code
-- and the board's order is unchanged.
CREATE OR REPLACE FUNCTION pg_temp.refused(p_label TEXT, p_board TEXT, p_ids UUID[], p_code TEXT) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE
  v_before TEXT := pg_temp.order_of(p_board);
BEGIN
  BEGIN
    PERFORM reorder_pipeline_stages((SELECT id FROM sr_ids WHERE name = p_board), p_ids);
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> p_code THEN
      RAISE EXCEPTION '%: failed with % (%), expected %', p_label, SQLSTATE, SQLERRM, p_code;
    END IF;
    PERFORM pg_temp.expect(p_label || ' left the order alone', pg_temp.order_of(p_board), v_before);
    RETURN;
  END;
  RAISE EXCEPTION '%: was allowed', p_label;
END $$;

SET LOCAL ROLE authenticated;

-- Owner: New after Replied on Opportunity.
SELECT set_config('app.user_id', 'dddddddd-7400-4000-8000-000000000001', true);
SELECT reorder_pipeline_stages(
  (SELECT id FROM sr_ids WHERE name = 'opp'),
  pg_temp.ids_of('opp', ARRAY['replied', 'new', 'call_booked', 'payment_pending', 'won', 'lost'])
);
SELECT pg_temp.expect('owner moves New after Replied', pg_temp.order_of('opp'),
  'replied@0,new@1,call_booked@2,payment_pending@3,won@4,lost@5');

-- Admin: Won first and Lost before Call booked; names and keys stay.
SELECT set_config('app.user_id', 'dddddddd-7400-4000-8000-000000000002', true);
SELECT reorder_pipeline_stages(
  (SELECT id FROM sr_ids WHERE name = 'opp'),
  pg_temp.ids_of('opp', ARRAY['won', 'replied', 'new', 'lost', 'call_booked', 'payment_pending'])
);
SELECT pg_temp.expect('admin moves Won and Lost', pg_temp.order_of('opp'),
  'won@0,replied@1,new@2,lost@3,call_booked@4,payment_pending@5');
SELECT pg_temp.expect('names and keys unchanged',
  (SELECT string_agg(stage_key || '=' || name, ',' ORDER BY stage_key) FROM pipeline_stages
   WHERE pipeline_id = (SELECT id FROM sr_ids WHERE name = 'opp')),
  'call_booked=Call booked,lost=Lost,new=New,payment_pending=Payment pending,replied=Replied,won=Won');

-- Admin on another board; colours stay.
SELECT reorder_pipeline_stages(
  (SELECT id FROM sr_ids WHERE name = 'renewals'),
  pg_temp.ids_of('renewals', ARRAY['Renewed', 'Due soon', 'Reminded'])
);
SELECT pg_temp.expect('admin reorders Renewals', pg_temp.order_of('renewals'), 'Renewed@0,Due soon@1,Reminded@2');
SELECT pg_temp.expect('colours unchanged',
  (SELECT string_agg(name || '=' || color, ',' ORDER BY name) FROM pipeline_stages
   WHERE pipeline_id = (SELECT id FROM sr_ids WHERE name = 'renewals')),
  'Due soon=#111111,Reminded=#222222,Renewed=#333333');

-- Agent and viewer: refused, nothing changes.
SELECT set_config('app.user_id', 'dddddddd-7400-4000-8000-000000000003', true);
SELECT pg_temp.refused('agent', 'opp', pg_temp.ids_of('opp', ARRAY['new', 'replied', 'call_booked', 'payment_pending', 'won', 'lost']), '42501');
SELECT pg_temp.refused('agent on Renewals', 'renewals', pg_temp.ids_of('renewals', ARRAY['Due soon', 'Reminded', 'Renewed']), '42501');
SELECT set_config('app.user_id', 'dddddddd-7400-4000-8000-000000000004', true);
SELECT pg_temp.refused('viewer', 'opp', pg_temp.ids_of('opp', ARRAY['new', 'replied', 'call_booked', 'payment_pending', 'won', 'lost']), '42501');

-- Outsider: can't see the board at all.
SELECT set_config('app.user_id', 'dddddddd-7400-4000-8000-000000000005', true);
SELECT pg_temp.refused('outsider', 'opp', pg_temp.ids_of('opp', ARRAY['new', 'replied', 'call_booked', 'payment_pending', 'won', 'lost']), '22023');

-- Lists that don't match the board, as the owner.
SELECT set_config('app.user_id', 'dddddddd-7400-4000-8000-000000000001', true);
SELECT pg_temp.refused('a stage missing', 'renewals', pg_temp.ids_of('renewals', ARRAY['Due soon', 'Reminded']), '22023');
SELECT pg_temp.refused('a stage twice', 'renewals', pg_temp.ids_of('renewals', ARRAY['Due soon', 'Reminded', 'Reminded']), '22023');
SELECT pg_temp.refused('empty list', 'renewals', ARRAY[]::UUID[], '22023');
SELECT pg_temp.refused('another board''s stage', 'renewals',
  pg_temp.ids_of('renewals', ARRAY['Due soon', 'Reminded']) || pg_temp.ids_of('opp', ARRAY['new']), '22023');
-- Another account's stage swapped in for one of ours.
SELECT pg_temp.refused('another account''s stage', 'renewals',
  pg_temp.ids_of('renewals', ARRAY['Due soon', 'Reminded']) || (SELECT id FROM sr_ids WHERE name = 'theirs_stage'), '22023');
SELECT pg_temp.expect('Renewals still as the admin left it', pg_temp.order_of('renewals'), 'Renewed@0,Due soon@1,Reminded@2');

RESET ROLE;
SELECT set_config('app.user_id', '', true);

-- A new chat still lands in New, wherever New now sits (position 2).
DO $$
DECLARE
  v_acct UUID := (SELECT id FROM sr_ids WHERE name = 'acct');
  v_contact UUID;
  v_deal UUID;
  v_key TEXT;
BEGIN
  INSERT INTO contacts (user_id, account_id, phone, name)
    VALUES ('dddddddd-7400-4000-8000-000000000001', v_acct, '+919800074001', 'Moved New')
    RETURNING id INTO v_contact;
  v_deal := open_enquiry_for_contact(v_acct, v_contact, NULL);
  IF v_deal IS NULL THEN
    RAISE EXCEPTION 'no enquiry was opened for the new chat';
  END IF;
  SELECT s.stage_key INTO v_key FROM deals d JOIN pipeline_stages s ON s.id = d.stage_id WHERE d.id = v_deal;
  IF v_key IS DISTINCT FROM 'new' THEN
    RAISE EXCEPTION 'a new chat landed in %, expected new', v_key;
  END IF;
END $$;

-- Signed-out callers can't even call it.
SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM reorder_pipeline_stages(gen_random_uuid(), ARRAY[gen_random_uuid()]);
    RAISE EXCEPTION 'anon can call reorder_pipeline_stages';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

SELECT 'stage reorder: passed' AS result;

ROLLBACK;
