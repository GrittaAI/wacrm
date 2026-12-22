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

-- Coaching (068): each coach has a check-in form, makes their contact a
-- client, has one check-in (private link token hashed) and one meal in
-- the food diary, plus an Enquiries board with an open enquiry for a
-- second, not-yet-client contact.
INSERT INTO contacts (user_id, account_id, phone, name)
SELECT a.owner_user_id, a.id, '+9100000000' || right(a.slug, 1) || '9', 'Lead of ' || upper(right(a.slug, 1))
FROM accounts a WHERE a.slug IN ('coach-a', 'coach-b');

INSERT INTO checkin_forms (account_id, name, questions, is_default)
SELECT id, 'Weekly check-in', '[{"id":"weight","label":"Weight","type":"number"}]'::jsonb, TRUE
FROM accounts WHERE slug IN ('coach-a', 'coach-b');

INSERT INTO coaching_clients (account_id, contact_id, package_name, start_date, length_weeks, end_date, form_id)
SELECT c.account_id, c.id, '12-week fat loss', DATE '2026-12-01', 12, DATE '2027-02-23', f.id
FROM contacts c JOIN checkin_forms f ON f.account_id = c.account_id
WHERE c.name LIKE 'Client of %';

INSERT INTO checkin_submissions (account_id, client_id, week_number, due_at, token_hash, token_expires_at)
SELECT cc.account_id, cc.id, 1, NOW(),
       encode(sha256(convert_to('token-' || ct.name, 'UTF8')), 'hex'), NOW() + INTERVAL '7 days'
FROM coaching_clients cc JOIN contacts ct ON ct.id = cc.contact_id;

INSERT INTO food_log_entries (account_id, client_id, log_date, meal, storage_key, taken_at, caption)
SELECT cc.account_id, cc.id, DATE '2026-12-02', 'lunch', cc.account_id || '/whatsapp-media/lunch.jpg', NOW(),
       'Lunch of ' || ct.name
FROM coaching_clients cc JOIN contacts ct ON ct.id = cc.contact_id;

DO $$
DECLARE
  v_a UUID;
  v_b UUID;
  v_b_client UUID;
  v_b_form UUID;
  v_lead UUID;
  v_deal UUID;
BEGIN
  SELECT id INTO v_a FROM accounts WHERE slug = 'coach-a';
  SELECT id INTO v_b FROM accounts WHERE slug = 'coach-b';

  -- Enquiries board: created once per account, with six keyed stages.
  IF ensure_enquiries_pipeline(v_a) <> ensure_enquiries_pipeline(v_a) THEN
    RAISE EXCEPTION 'ensure_enquiries_pipeline made two boards';
  END IF;
  IF (SELECT count(*) FROM pipeline_stages s JOIN pipelines p ON p.id = s.pipeline_id
      WHERE p.account_id = v_a AND p.is_enquiries AND s.stage_key IS NOT NULL) <> 6 THEN
    RAISE EXCEPTION 'Enquiries board does not have its six stages';
  END IF;

  -- A first message opens one enquiry for a lead, and only one.
  SELECT id INTO v_lead FROM contacts WHERE name = 'Lead of A';
  v_deal := open_enquiry_for_contact(v_a, v_lead, NULL);
  IF v_deal IS NULL THEN
    RAISE EXCEPTION 'open_enquiry_for_contact did not open an enquiry for a lead';
  END IF;
  IF open_enquiry_for_contact(v_a, v_lead, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'open_enquiry_for_contact opened a second enquiry';
  END IF;
  -- Marked Lost: a goodbye within 7 days doesn't reopen them...
  UPDATE deals SET status = 'lost', closed_at = NOW() WHERE id = v_deal;
  IF open_enquiry_for_contact(v_a, v_lead, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'open_enquiry_for_contact reopened a lead closed today';
  END IF;
  -- ...but writing again later puts them back in New.
  UPDATE deals SET closed_at = NOW() - INTERVAL '8 days', updated_at = NOW() - INTERVAL '8 days'
  WHERE id = v_deal;
  IF open_enquiry_for_contact(v_a, v_lead, NULL) IS NULL THEN
    RAISE EXCEPTION 'open_enquiry_for_contact did not reopen a returning lead';
  END IF;
  -- Leave one enquiry for the lead, as the checks below expect.
  DELETE FROM deals WHERE contact_id = v_lead AND id <> v_deal;
  PERFORM open_enquiry_for_contact(v_b, (SELECT id FROM contacts WHERE name = 'Lead of B'), NULL);
  -- ...but never for a coaching client, or for another account's contact.
  IF open_enquiry_for_contact(v_a, (SELECT id FROM contacts WHERE name = 'Client of A'), NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'open_enquiry_for_contact opened an enquiry for a client';
  END IF;
  IF open_enquiry_for_contact(v_a, (SELECT id FROM contacts WHERE name = 'Lead of B'), NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'open_enquiry_for_contact opened an enquiry on another account''s contact';
  END IF;

  -- Composite keys: rows can't point across accounts, even as system.
  SELECT id INTO v_b_client FROM coaching_clients WHERE account_id = v_b;
  SELECT id INTO v_b_form FROM checkin_forms WHERE account_id = v_b;
  BEGIN
    INSERT INTO coaching_clients (account_id, contact_id, package_name, start_date, length_weeks, end_date)
    VALUES (v_a, (SELECT id FROM contacts WHERE name = 'Lead of B'), 'x', DATE '2026-12-01', 4, DATE '2026-12-29');
    RAISE EXCEPTION 'a client in account A pointed at Coach B''s contact';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    UPDATE coaching_clients SET form_id = v_b_form WHERE account_id = v_a;
    RAISE EXCEPTION 'a client in account A used Coach B''s form';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO checkin_submissions (account_id, client_id, week_number, due_at)
    VALUES (v_a, v_b_client, 2, NOW());
    RAISE EXCEPTION 'a check-in in account A pointed at Coach B''s client';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO food_log_entries (account_id, client_id, log_date, meal, storage_key, taken_at)
    VALUES (v_a, v_b_client, DATE '2026-12-02', 'dinner', 'k', NOW());
    RAISE EXCEPTION 'a meal in account A pointed at Coach B''s client';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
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
  IF v_visible <> 2 THEN
    RAISE EXCEPTION 'Coach A sees % contacts, expected 2 (a client and a lead)', v_visible;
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

  -- Coaching: one of each, all A's.
  IF (SELECT count(*) FROM checkin_forms) <> 1
     OR (SELECT count(*) FROM coaching_clients) <> 1
     OR (SELECT count(*) FROM checkin_submissions) <> 1
     OR (SELECT count(*) FROM food_log_entries) <> 1 THEN
    RAISE EXCEPTION 'Coach A sees coaching rows that are not theirs';
  END IF;
  IF EXISTS (SELECT 1 FROM food_log_entries WHERE caption LIKE '%Client of B') THEN
    RAISE EXCEPTION 'Coach A can read Coach B''s food diary';
  END IF;
  IF (SELECT count(*) FROM pipelines WHERE is_enquiries) <> 1
     OR (SELECT count(*) FROM deals) <> 1 THEN
    RAISE EXCEPTION 'Coach A sees another account''s Enquiries board or enquiries';
  END IF;

  UPDATE coaching_clients SET package_name = 'hijacked' WHERE account_id NOT IN (SELECT id FROM accounts);
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 0 THEN
    RAISE EXCEPTION 'Coach A updated % of Coach B''s clients', v_changed;
  END IF;
  UPDATE checkin_submissions SET feedback = 'hijacked';
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 1 THEN
    RAISE EXCEPTION 'Coach A changed % check-ins, expected only their own', v_changed;
  END IF;
  DELETE FROM food_log_entries WHERE caption LIKE '%Client of B';
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 0 THEN
    RAISE EXCEPTION 'Coach A deleted % of Coach B''s meals', v_changed;
  END IF;

  -- Coaches can't open enquiries by hand through the system function.
  BEGIN
    PERFORM open_enquiry_for_contact((SELECT id FROM accounts), (SELECT id FROM contacts LIMIT 1), NULL);
    RAISE EXCEPTION 'Coach A could call open_enquiry_for_contact';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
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
    INSERT INTO coaching_clients (account_id, contact_id, package_name, start_date, length_weeks, end_date)
    SELECT b.id, c.id, 'planted', DATE '2026-12-01', 4, DATE '2026-12-29'
    FROM _b_account b, contacts c WHERE c.name = 'Lead of A';
    RAISE EXCEPTION 'Coach A inserted a client into Coach B''s account';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL; -- expected
  END;

  BEGIN
    INSERT INTO checkin_forms (account_id, name) SELECT id, 'planted' FROM _b_account;
    RAISE EXCEPTION 'Coach A inserted a check-in form into Coach B''s account';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL; -- expected
  END;

  BEGIN
    PERFORM ensure_enquiries_pipeline(id) FROM _b_account;
    RAISE EXCEPTION 'Coach A created an Enquiries board in Coach B''s account';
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

-- The public check-in page (signed out) reaches exactly one check-in,
-- by its link token, and can't read any table directly.
RESET ROLE;
SET LOCAL ROLE anon;
DO $$
DECLARE
  v_page JSONB;
BEGIN
  v_page := checkin_get(encode(sha256(convert_to('token-Client of A', 'UTF8')), 'hex'));
  IF v_page IS NULL OR v_page->>'client_first_name' <> 'Client' OR (v_page->>'week_number')::INT <> 1 THEN
    RAISE EXCEPTION 'checkin_get did not return the check-in for a valid link: %', v_page;
  END IF;
  IF checkin_get(encode(sha256(convert_to('token-guess', 'UTF8')), 'hex')) IS NOT NULL
     OR checkin_get('not-a-hash') IS NOT NULL THEN
    RAISE EXCEPTION 'checkin_get answered an unknown link';
  END IF;
  v_page := checkin_save(encode(sha256(convert_to('token-Client of A', 'UTF8')), 'hex'),
                         '{"weight": 79.4}'::jsonb, '[]'::jsonb, 'Good week', TRUE);
  IF v_page->>'status' <> 'submitted' THEN
    RAISE EXCEPTION 'checkin_save did not submit: %', v_page;
  END IF;
  IF checkin_save(encode(sha256(convert_to('token-guess', 'UTF8')), 'hex'),
                  '{}'::jsonb, '[]'::jsonb, NULL, TRUE) IS NOT NULL THEN
    RAISE EXCEPTION 'checkin_save accepted an unknown link';
  END IF;
  BEGIN
    PERFORM 1 FROM checkin_submissions;
    RAISE EXCEPTION 'anon can read checkin_submissions';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM open_enquiry_for_contact(gen_random_uuid(), gen_random_uuid(), NULL);
    RAISE EXCEPTION 'anon can call open_enquiry_for_contact';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM checkin_submissions
                 WHERE status = 'submitted' AND answers->>'weight' = '79.4' AND client_note = 'Good week') THEN
    RAISE EXCEPTION 'the client''s check-in answers were not saved';
  END IF;
  IF (SELECT count(*) FROM checkin_submissions WHERE status = 'submitted') <> 1 THEN
    RAISE EXCEPTION 'checkin_save changed more than one check-in';
  END IF;
END $$;

ROLLBACK;

\echo 'tenant isolation: passed'
