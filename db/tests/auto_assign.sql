-- auto_assign.sql
--
-- Migration 067: only owners/admins change the auto-assign rules; a
-- member sets their own out of office, an admin can set anyone's in
-- their account, and nobody can reach into another account.
--
-- Runs inside one transaction and rolls back, so it leaves nothing
-- behind. Any failed expectation raises and fails the CI job.

BEGIN;

-- Account A: owner + agent. Account B: a separate owner.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('bbbbbbbb-2222-4000-8000-000000000001', 'aa-owner@example.test', '{"full_name":"A Owner"}'),
  ('bbbbbbbb-2222-4000-8000-000000000002', 'aa-agent@example.test', '{"full_name":"A Agent"}'),
  ('bbbbbbbb-2222-4000-8000-000000000003', 'bb-owner@example.test', '{"full_name":"B Owner"}');

UPDATE profiles p
SET account_id = a.id, account_role = 'agent'
FROM accounts a
WHERE a.owner_user_id = 'bbbbbbbb-2222-4000-8000-000000000001'
  AND p.user_id = 'bbbbbbbb-2222-4000-8000-000000000002';
DELETE FROM accounts WHERE owner_user_id = 'bbbbbbbb-2222-4000-8000-000000000002';

SET LOCAL ROLE authenticated;

-- ---- Agent of A ----------------------------------------------------
SELECT set_config('app.user_id', 'bbbbbbbb-2222-4000-8000-000000000002', true);

DO $$
DECLARE
  v_n INT;
  v_until TIMESTAMPTZ;
BEGIN
  -- Rules are admin-only: the update matches no row for an agent.
  UPDATE accounts SET auto_assign = '{"enabled":true}'
  WHERE owner_user_id = 'bbbbbbbb-2222-4000-8000-000000000001';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'An agent changed the auto-assign rules';
  END IF;

  -- Own out of office: allowed.
  v_until := set_out_of_office('bbbbbbbb-2222-4000-8000-000000000002', now() + interval '2 days');
  IF v_until IS NULL THEN
    RAISE EXCEPTION 'Agent could not set their own out of office';
  END IF;

  -- The owner's: refused.
  BEGIN
    PERFORM set_out_of_office('bbbbbbbb-2222-4000-8000-000000000001', now() + interval '1 day');
    RAISE EXCEPTION 'Agent set the owner''s out of office';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

-- ---- Owner of A ----------------------------------------------------
SELECT set_config('app.user_id', 'bbbbbbbb-2222-4000-8000-000000000001', true);

DO $$
DECLARE
  v_n INT;
  v_until TIMESTAMPTZ;
BEGIN
  UPDATE accounts SET auto_assign = '{"enabled":true,"mode":"least_busy"}'
  WHERE owner_user_id = 'bbbbbbbb-2222-4000-8000-000000000001';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'The owner could not save the auto-assign rules';
  END IF;

  -- Not an object: rejected by the CHECK.
  BEGIN
    UPDATE accounts SET auto_assign = '[]'
    WHERE owner_user_id = 'bbbbbbbb-2222-4000-8000-000000000001';
    RAISE EXCEPTION 'auto_assign accepted a non-object';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Admin brings the agent back; a past time also means "back".
  v_until := set_out_of_office('bbbbbbbb-2222-4000-8000-000000000002', NULL);
  IF v_until IS NOT NULL THEN
    RAISE EXCEPTION 'Clearing out of office returned %', v_until;
  END IF;
  v_until := set_out_of_office('bbbbbbbb-2222-4000-8000-000000000002', now() - interval '1 hour');
  IF v_until IS NOT NULL THEN
    RAISE EXCEPTION 'A past out-of-office time was stored';
  END IF;
  SELECT count(*) INTO v_n FROM profiles
  WHERE user_id = 'bbbbbbbb-2222-4000-8000-000000000002' AND out_of_office_until IS NOT NULL;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'Agent is still out of office after being cleared';
  END IF;

  -- Another account's member: refused.
  BEGIN
    PERFORM set_out_of_office('bbbbbbbb-2222-4000-8000-000000000003', now() + interval '1 day');
    RAISE EXCEPTION 'Owner of A set out of office for a member of B';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

ROLLBACK;
