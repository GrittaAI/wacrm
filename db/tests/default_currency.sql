-- default_currency.sql
--
-- Migration 075: new accounts start on Indian rupees.
--
--   - accounts from before 075 are replayed by pinning one to USD and
--     one to EUR (075 itself changes no account row; that is checked by
--     reading the migration, not here: it is already applied when this
--     file runs)
--   - a new signup's account (the handle_new_user trigger) starts on INR
--   - an account made by remove_account_member (a removed member gets
--     their own account back) starts on INR too
--   - a deal inserted without a currency takes its account's currency
--     (INR, USD or EUR), by the enquiry function as by the app (role
--     authenticated, app.user_id set); a deal inserted with a currency
--     keeps it; deals saved before are not touched
--   - set_account_currency: switching the dollar account to INR
--     relabels its USD deals and the ones with no currency (NULL or
--     empty) to INR, amounts unchanged; an EUR and a GBP deal keep
--     theirs; another account's USD deal is untouched; each relabelled
--     deal and the account change are in audit_log; agents, viewers and
--     another account's owner are refused and change nothing; a bad
--     code is refused; switching to the same currency is a no-op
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

-- ------------------------------------------------------------
-- set_account_currency: the dollar account switches to rupees.
-- ------------------------------------------------------------

-- An agent and a viewer join the dollar account (what redeeming an
-- invite does).
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('eeeeeeee-7500-4000-8000-000000000005', 'dc-agent@example.test',  '{"full_name":"Dollar agent"}'),
  ('eeeeeeee-7500-4000-8000-000000000006', 'dc-viewer@example.test', '{"full_name":"Dollar viewer"}');
UPDATE profiles SET account_id = (SELECT id FROM dc_ids WHERE name = 'usd'), account_role = 'agent'
WHERE user_id = 'eeeeeeee-7500-4000-8000-000000000005';
UPDATE profiles SET account_id = (SELECT id FROM dc_ids WHERE name = 'usd'), account_role = 'viewer'
WHERE user_id = 'eeeeeeee-7500-4000-8000-000000000006';
DELETE FROM accounts WHERE owner_user_id IN ('eeeeeeee-7500-4000-8000-000000000005',
                                            'eeeeeeee-7500-4000-8000-000000000006');

-- The dollar account's cards: one saved from the deal form in USD, one
-- in EUR, and two whose currency went missing (NULL, empty). Plus the
-- GBP deal and the USD enquiry card from above.
DO $$
DECLARE
  v_usd UUID := (SELECT id FROM dc_ids WHERE name = 'usd');
  v_board UUID := ensure_enquiries_pipeline((SELECT id FROM dc_ids WHERE name = 'usd'));
  v_stage UUID;
  v_name TEXT;
  v_cur TEXT;
  v_id UUID;
BEGIN
  SELECT id INTO v_stage FROM pipeline_stages WHERE pipeline_id = v_board AND stage_key = 'new';
  FOR v_name, v_cur IN VALUES ('sw_usd', 'USD'), ('sw_eur', 'EUR'), ('sw_null', 'USD'), ('sw_empty', 'USD') LOOP
    INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, title, value, currency)
      VALUES ('eeeeeeee-7500-4000-8000-000000000001', v_usd, v_board, v_stage, v_name, 1000, v_cur)
      RETURNING id INTO v_id;
    INSERT INTO dc_ids VALUES (v_name, v_id);
  END LOOP;
  UPDATE deals SET currency = NULL WHERE id = (SELECT id FROM dc_ids WHERE name = 'sw_null');
  UPDATE deals SET currency = ''   WHERE id = (SELECT id FROM dc_ids WHERE name = 'sw_empty');
END $$;

-- Refused for an agent, a viewer and another account's owner; nothing moves.
DO $$
DECLARE
  v_user TEXT;
  v_state TEXT;
BEGIN
  FOREACH v_user IN ARRAY ARRAY['eeeeeeee-7500-4000-8000-000000000005',
                                'eeeeeeee-7500-4000-8000-000000000006',
                                'eeeeeeee-7500-4000-8000-000000000002'] LOOP
    v_state := NULL;
    PERFORM set_config('app.user_id', v_user, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM set_account_currency((SELECT id FROM dc_ids WHERE name = 'usd'), 'INR');
    EXCEPTION WHEN OTHERS THEN
      v_state := SQLSTATE;
    END;
    RESET ROLE;
    PERFORM set_config('app.user_id', '', true);
    IF v_state IS DISTINCT FROM '42501' THEN
      RAISE EXCEPTION 'set_account_currency as % gave %, expected 42501', v_user, COALESCE(v_state, 'success');
    END IF;
  END LOOP;
  IF (SELECT default_currency FROM accounts WHERE id = (SELECT id FROM dc_ids WHERE name = 'usd')) <> 'USD' THEN
    RAISE EXCEPTION 'a refused set_account_currency changed the account';
  END IF;
  IF (SELECT currency FROM deals WHERE id = (SELECT id FROM dc_ids WHERE name = 'sw_usd')) <> 'USD' THEN
    RAISE EXCEPTION 'a refused set_account_currency changed a deal';
  END IF;
END $$;

-- The owner switches the dollar account to rupees.
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'eeeeeeee-7500-4000-8000-000000000001', true);

DO $$
DECLARE
  v_state TEXT;
BEGIN
  BEGIN
    PERFORM set_account_currency((SELECT id FROM dc_ids WHERE name = 'usd'), 'RUPEES');
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE;
  END;
  IF v_state IS DISTINCT FROM '22023' THEN
    RAISE EXCEPTION 'a bad currency code gave %, expected 22023', COALESCE(v_state, 'success');
  END IF;
END $$;

CREATE TEMP TABLE dc_result AS
  SELECT set_account_currency((SELECT id FROM dc_ids WHERE name = 'usd'), 'inr') AS relabelled;
CREATE TEMP TABLE dc_again AS
  SELECT set_account_currency((SELECT id FROM dc_ids WHERE name = 'usd'), 'INR') AS relabelled;

SELECT set_config('app.user_id', '', true);
RESET ROLE;

DO $$
DECLARE
  v_usd UUID := (SELECT id FROM dc_ids WHERE name = 'usd');
  v_name TEXT;
  v_want TEXT;
  v_got TEXT;
  v_moved INT;
BEGIN
  IF (SELECT default_currency FROM accounts WHERE id = v_usd) IS DISTINCT FROM 'INR' THEN
    RAISE EXCEPTION 'the account did not switch to INR';
  END IF;
  FOR v_name, v_want IN VALUES ('sw_usd', 'INR'), ('sw_null', 'INR'), ('sw_empty', 'INR'),
                               ('sw_eur', 'EUR'), ('old_gbp_deal', 'GBP') LOOP
    SELECT currency INTO v_got FROM deals WHERE id = (SELECT id FROM dc_ids WHERE name = v_name);
    IF v_got IS DISTINCT FROM v_want THEN
      RAISE EXCEPTION 'after the switch, deal % is %, expected %', v_name, COALESCE(v_got, 'NULL'), v_want;
    END IF;
  END LOOP;
  -- The USD enquiry card opened earlier in this account moved too.
  IF EXISTS (SELECT 1 FROM deals WHERE account_id = v_usd AND currency = 'USD') THEN
    RAISE EXCEPTION 'a USD deal in the switched account kept USD';
  END IF;
  -- Amounts are labels only: not converted.
  IF (SELECT value FROM deals WHERE id = (SELECT id FROM dc_ids WHERE name = 'sw_usd')) <> 1000 THEN
    RAISE EXCEPTION 'switching currency changed a deal''s amount';
  END IF;
  -- Another account's dollar card is untouched.
  IF (SELECT currency FROM deals WHERE account_id = (SELECT id FROM dc_ids WHERE name = 'new')
        AND title = 'In dollars') IS DISTINCT FROM 'USD' THEN
    RAISE EXCEPTION 'switching one account relabelled another account''s deal';
  END IF;
  -- sw_usd, sw_null, sw_empty and the enquiry card.
  SELECT relabelled INTO v_moved FROM dc_result;
  IF v_moved <> 4 THEN
    RAISE EXCEPTION 'set_account_currency reported % relabelled deals, expected 4', v_moved;
  END IF;
  SELECT relabelled INTO v_moved FROM dc_again;
  IF v_moved <> 0 THEN
    RAISE EXCEPTION 'switching to the same currency again relabelled % deals', v_moved;
  END IF;

  -- The audit log has the account change and each relabelled deal, by the owner.
  IF NOT EXISTS (
    SELECT 1 FROM audit_log
    WHERE account_id = v_usd AND record_table = 'accounts' AND record_id = v_usd::text
      AND action = 'update' AND actor_user_id = 'eeeeeeee-7500-4000-8000-000000000001'
      AND changes -> 'default_currency' = '["USD", "INR"]'::jsonb
  ) THEN
    RAISE EXCEPTION 'the account currency change is not in audit_log';
  END IF;
  FOR v_name IN VALUES ('sw_usd'), ('sw_null'), ('sw_empty') LOOP
    IF NOT EXISTS (
      SELECT 1 FROM audit_log
      WHERE account_id = v_usd AND record_table = 'deals'
        AND record_id = (SELECT id FROM dc_ids WHERE name = v_name)::text
        AND action = 'update' AND actor_user_id = 'eeeeeeee-7500-4000-8000-000000000001'
        AND changes -> 'currency' ->> 1 = 'INR'
    ) THEN
      RAISE EXCEPTION 'relabelling deal % is not in audit_log', v_name;
    END IF;
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM audit_log
    WHERE record_table = 'deals' AND record_id = (SELECT id FROM dc_ids WHERE name = 'sw_eur')::text
      AND changes ? 'currency' AND action = 'update'
  ) THEN
    RAISE EXCEPTION 'the EUR deal was logged as changed';
  END IF;
END $$;

-- Nobody signed out can call the switch.
DO $$
BEGIN
  IF has_function_privilege('anon', 'public.set_account_currency(uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can call set_account_currency';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.set_account_currency(uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'signed-in users cannot call set_account_currency';
  END IF;
END $$;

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
