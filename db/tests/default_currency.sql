-- default_currency.sql
--
-- Migration 075: new accounts start on Indian rupees.
--
--   - an account that already exists keeps the currency it chose (the
--     migration changes no account row): replayed here by pinning a
--     "before" account to USD and one to EUR, then re-running 075's
--     ALTER, which must leave both as they were
--   - a new signup's account (the handle_new_user trigger) starts on INR
--   - an account made by remove_account_member (a removed member gets
--     their own account back) starts on INR too
--   - a deal inserted without a currency takes its account's currency
--     (INR, USD or EUR), by the enquiry function as by the app (role
--     authenticated, app.user_id set); a deal inserted with a currency
--     keeps it; deals saved before are not touched
--
-- Runs inside one transaction that rolls back. Run from the repo root:
--   psql -v ON_ERROR_STOP=1 -q -f db/tests/default_currency.sql

BEGIN;

-- Two accounts from before 075: one chose dollars, one euros.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('eeeeeeee-7500-4000-8000-000000000001', 'dc-usd@example.test', '{"full_name":"Dollar coach"}'),
  ('eeeeeeee-7500-4000-8000-000000000002', 'dc-eur@example.test', '{"full_name":"Euro coach"}');
UPDATE accounts SET default_currency = 'USD' WHERE owner_user_id = 'eeeeeeee-7500-4000-8000-000000000001';
UPDATE accounts SET default_currency = 'EUR' WHERE owner_user_id = 'eeeeeeee-7500-4000-8000-000000000002';

CREATE TEMP TABLE dc_ids (name TEXT PRIMARY KEY, id UUID);
GRANT ALL ON dc_ids TO authenticated;

DO $$
DECLARE
  v_usd UUID := (SELECT id FROM accounts WHERE owner_user_id = 'eeeeeeee-7500-4000-8000-000000000001');
  v_eur UUID := (SELECT id FROM accounts WHERE owner_user_id = 'eeeeeeee-7500-4000-8000-000000000002');
  v_contact UUID;
  v_old UUID;
  v_board UUID;
BEGIN
  IF v_usd IS NULL OR v_eur IS NULL THEN
    RAISE EXCEPTION 'signup did not create the test accounts';
  END IF;
  INSERT INTO dc_ids VALUES ('usd', v_usd), ('eur', v_eur);

  -- A deal saved earlier in pounds, in the dollar account: must stay GBP.
  INSERT INTO contacts (user_id, account_id, phone, name)
    VALUES ('eeeeeeee-7500-4000-8000-000000000001', v_usd, '+910000075001', 'Old GBP deal')
    RETURNING id INTO v_contact;
  v_board := ensure_enquiries_pipeline(v_usd);
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, currency)
    VALUES ('eeeeeeee-7500-4000-8000-000000000001', v_usd, v_contact, v_board,
            (SELECT id FROM pipeline_stages WHERE pipeline_id = v_board AND stage_key = 'new'),
            'Old GBP deal', 5000, 'GBP')
    RETURNING id INTO v_old;
  INSERT INTO dc_ids VALUES ('old_gbp_deal', v_old);
END $$;

-- 075's account change runs again (as it does on a live database that
-- already has these accounts): nothing that exists may move.
ALTER TABLE public.accounts ALTER COLUMN default_currency SET DEFAULT 'INR';

DO $$
BEGIN
  IF (SELECT default_currency FROM accounts WHERE id = (SELECT id FROM dc_ids WHERE name = 'usd')) <> 'USD' THEN
    RAISE EXCEPTION 'an existing USD account was changed';
  END IF;
  IF (SELECT default_currency FROM accounts WHERE id = (SELECT id FROM dc_ids WHERE name = 'eur')) <> 'EUR' THEN
    RAISE EXCEPTION 'an existing EUR account was changed';
  END IF;
  IF (SELECT currency FROM deals WHERE id = (SELECT id FROM dc_ids WHERE name = 'old_gbp_deal')) <> 'GBP' THEN
    RAISE EXCEPTION 'a deal saved in GBP was changed';
  END IF;
END $$;

-- A new signup now, and a member who is removed and gets their own
-- account back.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('eeeeeeee-7500-4000-8000-000000000003', 'dc-new@example.test',    '{"full_name":"New coach"}'),
  ('eeeeeeee-7500-4000-8000-000000000004', 'dc-member@example.test', '{"full_name":"Team member"}');

DO $$
DECLARE
  v_new UUID := (SELECT id FROM accounts WHERE owner_user_id = 'eeeeeeee-7500-4000-8000-000000000003');
  v_cur TEXT;
BEGIN
  SELECT default_currency INTO v_cur FROM accounts WHERE id = v_new;
  IF v_cur IS DISTINCT FROM 'INR' THEN
    RAISE EXCEPTION 'a new account started on %, expected INR', v_cur;
  END IF;
  INSERT INTO dc_ids VALUES ('new', v_new);
END $$;

-- The member joins the dollar account as an agent (what redeeming an
-- invite does), then its owner removes them.
UPDATE profiles SET account_id = (SELECT id FROM dc_ids WHERE name = 'usd'), account_role = 'agent'
WHERE user_id = 'eeeeeeee-7500-4000-8000-000000000004';
DELETE FROM accounts WHERE owner_user_id = 'eeeeeeee-7500-4000-8000-000000000004';

SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'eeeeeeee-7500-4000-8000-000000000001', true);
SELECT remove_account_member('eeeeeeee-7500-4000-8000-000000000004');
SELECT set_config('app.user_id', '', true);
RESET ROLE;

DO $$
DECLARE
  v_cur TEXT;
BEGIN
  SELECT a.default_currency INTO v_cur
  FROM profiles p JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = 'eeeeeeee-7500-4000-8000-000000000004'
    AND a.owner_user_id = 'eeeeeeee-7500-4000-8000-000000000004';
  IF v_cur IS DISTINCT FROM 'INR' THEN
    RAISE EXCEPTION 'a removed member''s own account started on %, expected INR', v_cur;
  END IF;
  IF (SELECT default_currency FROM accounts WHERE id = (SELECT id FROM dc_ids WHERE name = 'usd')) <> 'USD' THEN
    RAISE EXCEPTION 'removing a member changed the dollar account''s currency';
  END IF;
END $$;

-- Deals opened with no currency take their account's; a given one is kept.
DO $$
DECLARE
  v_acct UUID;
  v_name TEXT;
  v_contact UUID;
  v_deal UUID;
  v_cur TEXT;
  v_want TEXT;
BEGIN
  FOR v_name, v_want IN VALUES ('new', 'INR'), ('usd', 'USD'), ('eur', 'EUR') LOOP
    v_acct := (SELECT id FROM dc_ids WHERE name = v_name);
    INSERT INTO contacts (user_id, account_id, phone, name)
      VALUES ((SELECT owner_user_id FROM accounts WHERE id = v_acct), v_acct,
              '+91000007510' || length(v_name)::text || v_want, 'Enquiry ' || v_name)
      RETURNING id INTO v_contact;
    -- The WhatsApp enquiry card (open_enquiry_for_contact names no currency).
    v_deal := open_enquiry_for_contact(v_acct, v_contact, NULL);
    SELECT currency INTO v_cur FROM deals WHERE id = v_deal;
    IF v_cur IS DISTINCT FROM v_want THEN
      RAISE EXCEPTION 'an enquiry card in the % account got %, expected %', v_name, v_cur, v_want;
    END IF;
  END LOOP;
END $$;

-- As the app: the new INR account's owner adds a card without a
-- currency, one with an empty one, and one in dollars.
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'eeeeeeee-7500-4000-8000-000000000003', true);

INSERT INTO pipelines (user_id, account_id, name)
  VALUES ('eeeeeeee-7500-4000-8000-000000000003', (SELECT id FROM dc_ids WHERE name = 'new'), 'Renewals');
INSERT INTO pipeline_stages (pipeline_id, name, position)
  SELECT id, 'Due', 0 FROM pipelines WHERE account_id = (SELECT id FROM dc_ids WHERE name = 'new') AND name = 'Renewals';

INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, title, value)
  SELECT 'eeeeeeee-7500-4000-8000-000000000003', p.account_id, p.id, s.id, 'No currency', 120000
  FROM pipelines p JOIN pipeline_stages s ON s.pipeline_id = p.id
  WHERE p.account_id = (SELECT id FROM dc_ids WHERE name = 'new') AND p.name = 'Renewals';
INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, title, value, currency)
  SELECT 'eeeeeeee-7500-4000-8000-000000000003', p.account_id, p.id, s.id, 'Empty currency', 1, ''
  FROM pipelines p JOIN pipeline_stages s ON s.pipeline_id = p.id
  WHERE p.account_id = (SELECT id FROM dc_ids WHERE name = 'new') AND p.name = 'Renewals';
INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, title, value, currency)
  SELECT 'eeeeeeee-7500-4000-8000-000000000003', p.account_id, p.id, s.id, 'In dollars', 500, 'USD'
  FROM pipelines p JOIN pipeline_stages s ON s.pipeline_id = p.id
  WHERE p.account_id = (SELECT id FROM dc_ids WHERE name = 'new') AND p.name = 'Renewals';

DO $$
DECLARE
  v_acct UUID := (SELECT id FROM dc_ids WHERE name = 'new');
BEGIN
  IF (SELECT currency FROM deals WHERE account_id = v_acct AND title = 'No currency') IS DISTINCT FROM 'INR' THEN
    RAISE EXCEPTION 'a card added with no currency did not take the account''s INR';
  END IF;
  IF (SELECT currency FROM deals WHERE account_id = v_acct AND title = 'Empty currency') IS DISTINCT FROM 'INR' THEN
    RAISE EXCEPTION 'a card added with an empty currency did not take the account''s INR';
  END IF;
  IF (SELECT currency FROM deals WHERE account_id = v_acct AND title = 'In dollars') IS DISTINCT FROM 'USD' THEN
    RAISE EXCEPTION 'a card added in USD was not kept in USD';
  END IF;
END $$;

SELECT set_config('app.user_id', '', true);
RESET ROLE;

-- Nobody signed in can call the fill function directly.
DO $$
BEGIN
  IF has_function_privilege('authenticated', 'public.fill_deal_currency()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.fill_deal_currency()', 'EXECUTE') THEN
    RAISE EXCEPTION 'fill_deal_currency is callable by app roles';
  END IF;
END $$;

SELECT 'default currency: passed' AS result;

ROLLBACK;
