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

-- Coach OS (064): each coach has a subdomain, settings, and one
-- progress check-in with a photo for their client.
UPDATE accounts SET slug = 'coach-a'
WHERE owner_user_id = 'aaaaaaaa-0000-4000-8000-000000000001';
UPDATE accounts SET slug = 'coach-b'
WHERE owner_user_id = 'bbbbbbbb-0000-4000-8000-000000000002';

INSERT INTO coach_progress_settings (account_id)
SELECT id FROM accounts;

INSERT INTO coach_progress_entries (account_id, contact_id, entry_date, weight_kg, notes, source)
SELECT c.account_id, c.id, DATE '2026-12-01', 80.5, 'Week 1 of ' || c.name, 'whatsapp'
FROM contacts c;

INSERT INTO coach_progress_media (account_id, entry_id, storage_key, taken_at)
SELECT e.account_id, e.id, 'account-' || e.account_id || '/inbound/front.jpg', NOW()
FROM coach_progress_entries e;

-- Slugs: unique, lowercase, DNS-safe, not reserved. And an entry can't
-- point at another account's contact, even from system context.
DO $$
DECLARE
  v_a UUID;
  v_b_contact UUID;
  v_bad TEXT;
BEGIN
  SELECT id INTO v_a FROM accounts
  WHERE owner_user_id = 'aaaaaaaa-0000-4000-8000-000000000001';

  FOREACH v_bad IN ARRAY ARRAY['coach-b', 'www', 'admin', 'Coach-A', 'ab', 'a--b', 'xn--abc', '-abc', 'abc-', '1abc', 'coach_a', 'coach.a']
  LOOP
    BEGIN
      UPDATE accounts SET slug = v_bad WHERE id = v_a;
      RAISE EXCEPTION 'slug % was accepted', v_bad;
    EXCEPTION WHEN check_violation OR unique_violation THEN
      NULL; -- expected
    END;
  END LOOP;

  SELECT id INTO v_b_contact FROM contacts WHERE name = 'Client of B';
  BEGIN
    INSERT INTO coach_progress_entries (account_id, contact_id, entry_date)
    VALUES (v_a, v_b_contact, DATE '2026-12-02');
    RAISE EXCEPTION 'an entry in account A pointed at Coach B''s contact';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL; -- expected
  END;
END $$;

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
  -- Coach OS: only A's slug, settings, entry and photo are visible.
  IF EXISTS (SELECT 1 FROM accounts WHERE slug = 'coach-b') THEN
    RAISE EXCEPTION 'Coach A can resolve Coach B''s subdomain';
  END IF;
  IF (SELECT count(*) FROM accounts WHERE slug = 'coach-a') <> 1 THEN
    RAISE EXCEPTION 'Coach A cannot resolve their own subdomain';
  END IF;
  SELECT count(*) INTO v_visible FROM coach_progress_settings;
  IF v_visible <> 1 THEN
    RAISE EXCEPTION 'Coach A sees % progress settings rows, expected 1', v_visible;
  END IF;
  SELECT count(*) INTO v_visible FROM coach_progress_entries;
  IF v_visible <> 1 THEN
    RAISE EXCEPTION 'Coach A sees % progress entries, expected 1', v_visible;
  END IF;
  IF EXISTS (SELECT 1 FROM coach_progress_entries WHERE notes LIKE '%Client of B') THEN
    RAISE EXCEPTION 'Coach A can read Coach B''s progress entry';
  END IF;
  SELECT count(*) INTO v_visible FROM coach_progress_media;
  IF v_visible <> 1 THEN
    RAISE EXCEPTION 'Coach A sees % progress photos, expected 1', v_visible;
  END IF;

  UPDATE coach_progress_entries SET notes = 'hijacked' WHERE notes LIKE '%Client of B';
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 0 THEN
    RAISE EXCEPTION 'Coach A updated % of Coach B''s progress entries', v_changed;
  END IF;
  UPDATE coach_progress_settings SET enabled = FALSE;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 1 THEN
    RAISE EXCEPTION 'Coach A changed % progress settings rows, expected only their own', v_changed;
  END IF;
  DELETE FROM coach_progress_media
  WHERE account_id NOT IN (SELECT id FROM accounts);
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 0 THEN
    RAISE EXCEPTION 'Coach A deleted % of Coach B''s progress photos', v_changed;
  END IF;
  DELETE FROM coach_progress_entries WHERE notes LIKE '%Client of B';
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 0 THEN
    RAISE EXCEPTION 'Coach A deleted % of Coach B''s progress entries', v_changed;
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

  BEGIN
    INSERT INTO coach_progress_entries (account_id, contact_id, entry_date)
    SELECT b.id, c.id, DATE '2026-12-03'
    FROM _b_account b, contacts c;
    RAISE EXCEPTION 'Coach A inserted a progress entry into Coach B''s account';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL; -- expected
  END;

  BEGIN
    INSERT INTO coach_progress_settings (account_id) SELECT id FROM _b_account;
    RAISE EXCEPTION 'Coach A inserted progress settings into Coach B''s account';
  EXCEPTION WHEN insufficient_privilege OR unique_violation THEN
    NULL; -- expected
  END;
END $$;

-- With no user set, an authenticated session sees nothing at all.
SELECT set_config('app.user_id', '', true);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM contacts) THEN
    RAISE EXCEPTION 'An authenticated session without a user can read contacts';
  END IF;
  IF EXISTS (SELECT 1 FROM coach_progress_entries)
     OR EXISTS (SELECT 1 FROM coach_progress_media)
     OR EXISTS (SELECT 1 FROM accounts WHERE slug IS NOT NULL) THEN
    RAISE EXCEPTION 'An authenticated session without a user can read progress data';
  END IF;
END $$;

ROLLBACK;

\echo 'tenant isolation: passed'
