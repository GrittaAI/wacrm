-- tenant_isolation.sql
--
-- Proves the property the whole multi-coach design rests on: with the
-- per-request settings src/server/platform/db withTenant() applies
-- (SET LOCAL ROLE authenticated + app.user_id), one coach can't read,
-- change or add rows in another coach's account.
--
-- Runs inside one transaction and rolls back, so it leaves nothing
-- behind. Any failed expectation raises and fails the CI job.

BEGIN;

-- Two coaches sign up. The auth.users trigger from migration 017
-- creates each one's account, profile and owner membership.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'coach-a@example.test', '{"full_name":"Coach A"}'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'coach-b@example.test', '{"full_name":"Coach B"}');

-- Each coach has one client (inserted as the owner: system context).
INSERT INTO contacts (user_id, account_id, phone, name)
SELECT u.id, a.id, p.phone, p.name
FROM (VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001'::uuid, '+910000000001', 'Client of A'),
  ('bbbbbbbb-0000-4000-8000-000000000002'::uuid, '+910000000002', 'Client of B')
) AS p(uid, phone, name)
JOIN auth.users u ON u.id = p.uid
JOIN accounts a ON a.owner_user_id = u.id;

-- Act as Coach A, exactly as withTenant() does.
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'aaaaaaaa-0000-4000-8000-000000000001', true);

DO $$
DECLARE
  v_visible INT;
  v_changed INT;
  v_b_account UUID;
BEGIN
  -- Reads: only A's client is visible.
  SELECT count(*) INTO v_visible FROM contacts;
  IF v_visible <> 1 THEN
    RAISE EXCEPTION 'Coach A sees % contacts, expected 1', v_visible;
  END IF;
  IF EXISTS (SELECT 1 FROM contacts WHERE name = 'Client of B') THEN
    RAISE EXCEPTION 'Coach A can read Coach B''s client';
  END IF;

  -- B's account id is not discoverable either.
  SELECT id INTO v_b_account FROM accounts
  WHERE owner_user_id = 'bbbbbbbb-0000-4000-8000-000000000002';
  IF v_b_account IS NOT NULL THEN
    RAISE EXCEPTION 'Coach A can read Coach B''s account row';
  END IF;

  -- Writes: updating or deleting B's rows touches nothing.
  UPDATE contacts SET name = 'hijacked' WHERE name = 'Client of B';
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 0 THEN
    RAISE EXCEPTION 'Coach A updated % of Coach B''s contacts', v_changed;
  END IF;

  DELETE FROM contacts WHERE name = 'Client of B';
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 0 THEN
    RAISE EXCEPTION 'Coach A deleted % of Coach B''s contacts', v_changed;
  END IF;
END $$;

-- Inserting into B's account must be refused by the insert policy.
RESET ROLE;
CREATE TEMP TABLE _b_account ON COMMIT DROP AS
  SELECT id FROM accounts WHERE owner_user_id = 'bbbbbbbb-0000-4000-8000-000000000002';
GRANT SELECT ON _b_account TO authenticated;
SET LOCAL ROLE authenticated;

DO $$
BEGIN
  BEGIN
    INSERT INTO contacts (user_id, account_id, phone, name)
    SELECT 'aaaaaaaa-0000-4000-8000-000000000001', id, '+910000000099', 'planted'
    FROM _b_account;
    RAISE EXCEPTION 'Coach A inserted a contact into Coach B''s account';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL; -- expected: new row violates row-level security policy
  END;
END $$;

-- With no user set, an authenticated session sees nothing at all.
SELECT set_config('app.user_id', '', true);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM contacts) THEN
    RAISE EXCEPTION 'An authenticated session without a user can read contacts';
  END IF;
END $$;

ROLLBACK;

\echo 'tenant isolation: passed'
