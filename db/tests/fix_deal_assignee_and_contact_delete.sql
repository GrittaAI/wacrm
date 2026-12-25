-- fix_deal_assignee_and_contact_delete.sql
--
-- Migration 079: two fixes.
--
-- 1. A card's assignee. deals.assigned_to holds the assignee's profile
--    id (the deal form picks a profile); the rules now compare it with
--    the caller's profile id, so:
--      - an agent sees, and can change and move, a card assigned to
--        them, and its contact (agent_has_contact)
--      - an agent doesn't see a card assigned to someone else
--      - the dashboard counts an agent's assigned cards (sales block,
--        pipeline stages and stats, kpis.dealsWon)
--      - the card's history (card_activity) opens for the assignee
--      - the policy looks the caller's profile up once (an InitPlan),
--        not once per card
-- 2. Deleting a contact whose card came from a WhatsApp enquiry works:
--    its chats go, the card stays (contact and chat link cleared), and
--    no other key on the tables a contact delete reaches blocks it.
--
-- Runs as the app does (role authenticated, app.user_id set), inside
-- one transaction that rolls back. Run from the repo root:
--   psql -v ON_ERROR_STOP=1 -q -f db/tests/fix_deal_assignee_and_contact_delete.sql

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('eeeeeeee-7900-4000-8000-000000000001', 'fx-owner@example.test',  '{"full_name":"Oona Owner"}'),
  ('eeeeeeee-7900-4000-8000-000000000002', 'fx-ada@example.test',    '{"full_name":"Ada Agent"}'),
  ('eeeeeeee-7900-4000-8000-000000000003', 'fx-ben@example.test',    '{"full_name":"Ben Agent"}'),
  ('eeeeeeee-7900-4000-8000-000000000004', 'fx-viewer@example.test', '{"full_name":"Vee Viewer"}');

UPDATE profiles p
SET account_id = a.id,
    account_role = CASE p.user_id
      WHEN 'eeeeeeee-7900-4000-8000-000000000004' THEN 'viewer'
      ELSE 'agent' END::account_role_enum
FROM accounts a
WHERE a.owner_user_id = 'eeeeeeee-7900-4000-8000-000000000001'
  AND p.user_id IN ('eeeeeeee-7900-4000-8000-000000000002', 'eeeeeeee-7900-4000-8000-000000000003',
                    'eeeeeeee-7900-4000-8000-000000000004');
DELETE FROM accounts WHERE owner_user_id IN ('eeeeeeee-7900-4000-8000-000000000002', 'eeeeeeee-7900-4000-8000-000000000003',
                                             'eeeeeeee-7900-4000-8000-000000000004');

CREATE TEMP TABLE fx_ids (name TEXT PRIMARY KEY, id UUID);
GRANT ALL ON fx_ids TO authenticated;

CREATE OR REPLACE FUNCTION pg_temp.id(p_name TEXT) RETURNS UUID
LANGUAGE sql AS $$ SELECT id FROM fx_ids WHERE name = p_name $$;

CREATE OR REPLACE FUNCTION pg_temp.expect(p_label TEXT, p_got TEXT, p_want TEXT) RETURNS VOID
LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    RAISE EXCEPTION '%: got %, expected %', p_label, p_got, p_want;
  END IF;
END $$;

-- Act as a member (by user id), or as postgres again with NULL.
CREATE OR REPLACE FUNCTION pg_temp.act_as(p_user UUID) RETURNS VOID
LANGUAGE plpgsql AS $$
BEGIN
  IF p_user IS NULL THEN
    PERFORM set_config('role', 'postgres', true);
    PERFORM set_config('app.user_id', '', true);
  ELSE
    PERFORM set_config('app.user_id', p_user::text, true);
    PERFORM set_config('role', 'authenticated', true);
  END IF;
END $$;

-- The dashboard as a member.
CREATE OR REPLACE FUNCTION pg_temp.dash(p_user UUID) RETURNS JSONB
LANGUAGE plpgsql AS $$
DECLARE v JSONB;
BEGIN
  PERFORM pg_temp.act_as(p_user);
  v := dashboard_overview(7, 'UTC');
  PERFORM pg_temp.act_as(NULL);
  RETURN v;
END $$;

-- ------------------------------------------------------------
-- Setup as postgres. Oona's account, its Opportunity board and a Sales
-- board. Ada and Ben are agents; none of the contacts is theirs by any
-- other route (not made by them, no chat of theirs, no client), so the
-- only thing that shows them a card is its assignee.
--   Carla  (Opportunity, New)    assigned to Ada
--   Dev    (Opportunity, New)    assigned to Ben
--   Solo   (Sales, no contact)   assigned to Ada, open
--   Win    (Sales, no contact)   assigned to Ada, won this week
-- ------------------------------------------------------------
DO $$
DECLARE
  v_owner UUID := 'eeeeeeee-7900-4000-8000-000000000001';
  v_acct UUID := (SELECT id FROM accounts WHERE owner_user_id = 'eeeeeeee-7900-4000-8000-000000000001');
  v_ada_p UUID := (SELECT id FROM profiles WHERE user_id = 'eeeeeeee-7900-4000-8000-000000000002');
  v_ben_p UUID := (SELECT id FROM profiles WHERE user_id = 'eeeeeeee-7900-4000-8000-000000000003');
  v_enq UUID; v_new UUID; v_call UUID;
  v_sales UUID; v_open UUID; v_closing UUID;
  v_carla UUID; v_dev UUID; v_id UUID;
BEGIN
  -- The bug needs a profile id that isn't the user id (profiles.id is
  -- its own random uuid).
  IF v_ada_p = 'eeeeeeee-7900-4000-8000-000000000002'::uuid THEN
    RAISE EXCEPTION 'setup: profile id equals user id, the test would prove nothing';
  END IF;
  INSERT INTO fx_ids VALUES ('acct', v_acct), ('ada_profile', v_ada_p), ('ben_profile', v_ben_p);

  v_enq := ensure_enquiries_pipeline(v_acct);
  SELECT id INTO v_new  FROM pipeline_stages WHERE pipeline_id = v_enq AND stage_key = 'new';
  SELECT id INTO v_call FROM pipeline_stages WHERE pipeline_id = v_enq AND stage_key = 'call_booked';
  INSERT INTO pipelines (user_id, account_id, name) VALUES (v_owner, v_acct, 'Sales') RETURNING id INTO v_sales;
  INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES (v_sales, 'Open', 0) RETURNING id INTO v_open;
  INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES (v_sales, 'Closing', 1) RETURNING id INTO v_closing;
  INSERT INTO fx_ids VALUES ('enq', v_enq), ('new', v_new), ('call', v_call), ('sales', v_sales), ('open', v_open), ('closing', v_closing);

  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_owner, v_acct, '+919790000001', 'Carla') RETURNING id INTO v_carla;
  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_owner, v_acct, '+919790000002', 'Dev') RETURNING id INTO v_dev;
  INSERT INTO fx_ids VALUES ('carla', v_carla), ('dev', v_dev);

  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, assigned_to)
    VALUES (v_owner, v_acct, v_carla, v_enq, v_new, 'Carla card', 1000, v_ada_p) RETURNING id INTO v_id;
  INSERT INTO fx_ids VALUES ('carla_card', v_id);
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, assigned_to)
    VALUES (v_owner, v_acct, v_dev, v_enq, v_new, 'Dev card', 2000, v_ben_p) RETURNING id INTO v_id;
  INSERT INTO fx_ids VALUES ('dev_card', v_id);
  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, title, value, assigned_to)
    VALUES (v_owner, v_acct, v_sales, v_open, 'Solo card', 4000, v_ada_p) RETURNING id INTO v_id;
  INSERT INTO fx_ids VALUES ('solo_card', v_id);
  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, title, value, assigned_to, status, closed_at)
    VALUES (v_owner, v_acct, v_sales, v_closing, 'Win card', 8000, v_ada_p, 'won', now()) RETURNING id INTO v_id;
  INSERT INTO fx_ids VALUES ('win_card', v_id);
END $$;

-- ------------------------------------------------------------
-- 1a. Who sees which card, and which contact.
-- ------------------------------------------------------------
DO $$
DECLARE
  v_ada UUID := 'eeeeeeee-7900-4000-8000-000000000002';
  v_ben UUID := 'eeeeeeee-7900-4000-8000-000000000003';
  v_seen TEXT;
BEGIN
  PERFORM pg_temp.act_as(v_ada);
  SELECT string_agg(title, ',' ORDER BY title) INTO v_seen FROM deals WHERE account_id = pg_temp.id('acct');
  PERFORM pg_temp.expect('Ada sees her assigned cards only', v_seen, 'Carla card,Solo card,Win card');
  SELECT string_agg(name, ',' ORDER BY name) INTO v_seen FROM contacts WHERE account_id = pg_temp.id('acct');
  PERFORM pg_temp.expect('Ada sees the contact of her assigned card', v_seen, 'Carla');
  PERFORM pg_temp.act_as(v_ben);
  SELECT string_agg(title, ',' ORDER BY title) INTO v_seen FROM deals WHERE account_id = pg_temp.id('acct');
  PERFORM pg_temp.expect('Ben sees his assigned card only', v_seen, 'Dev card');
  SELECT string_agg(name, ',' ORDER BY name) INTO v_seen FROM contacts WHERE account_id = pg_temp.id('acct');
  PERFORM pg_temp.expect('Ben sees the contact of his assigned card', v_seen, 'Dev');
  -- Owner and viewer still see every card.
  PERFORM pg_temp.act_as('eeeeeeee-7900-4000-8000-000000000004');
  SELECT string_agg(title, ',' ORDER BY title) INTO v_seen FROM deals WHERE account_id = pg_temp.id('acct');
  PERFORM pg_temp.expect('viewer sees every card', v_seen, 'Carla card,Dev card,Solo card,Win card');
  PERFORM pg_temp.act_as(NULL);
END $$;

-- ------------------------------------------------------------
-- 1b. Ada can change and move her assigned cards, not Ben's.
-- ------------------------------------------------------------
DO $$
DECLARE
  v_ada UUID := 'eeeeeeee-7900-4000-8000-000000000002';
  v_n INT;
  v_res JSONB;
BEGIN
  PERFORM pg_temp.act_as(v_ada);
  UPDATE deals SET value = 1500 WHERE id = pg_temp.id('carla_card');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM pg_temp.expect('Ada edits her assigned card', v_n::text, '1');
  -- A drag on the board (move_deal, invoker: RLS decides).
  v_res := move_deal(pg_temp.id('carla_card'), pg_temp.id('call'));
  v_res := move_deal(pg_temp.id('solo_card'), pg_temp.id('closing'));
  UPDATE deals SET value = 1 WHERE id = pg_temp.id('dev_card');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM pg_temp.expect('Ada edits Ben''s card', v_n::text, '0');
  BEGIN
    v_res := move_deal(pg_temp.id('dev_card'), pg_temp.id('call'));
    RAISE EXCEPTION 'Ada moved Ben''s card';
  EXCEPTION WHEN invalid_parameter_value OR insufficient_privilege THEN NULL;
  END;
  PERFORM pg_temp.act_as(NULL);
  PERFORM pg_temp.expect('Carla card moved', (SELECT stage_id FROM deals WHERE id = pg_temp.id('carla_card'))::text, pg_temp.id('call')::text);
  PERFORM pg_temp.expect('Carla card value', (SELECT value FROM deals WHERE id = pg_temp.id('carla_card'))::numeric::bigint::text, '1500');
  PERFORM pg_temp.expect('Solo card moved', (SELECT stage_id FROM deals WHERE id = pg_temp.id('solo_card'))::text, pg_temp.id('closing')::text);
  PERFORM pg_temp.expect('Dev card untouched', (SELECT stage_id FROM deals WHERE id = pg_temp.id('dev_card'))::text, pg_temp.id('new')::text);
  PERFORM pg_temp.expect('Dev card value untouched', (SELECT value FROM deals WHERE id = pg_temp.id('dev_card'))::numeric::bigint::text, '2000');
END $$;

-- ------------------------------------------------------------
-- 1c. The dashboard counts Ada's assigned cards.
-- ------------------------------------------------------------
DO $$
DECLARE
  v JSONB;
  v_stage JSONB;
BEGIN
  v := pg_temp.dash('eeeeeeee-7900-4000-8000-000000000002');
  PERFORM pg_temp.expect('Ada sales.openDeals', v #>> '{sales,openDeals}', '2');
  PERFORM pg_temp.expect('Ada sales.pipelineValue', (v #>> '{sales,pipelineValue}')::numeric::bigint::text, '5500');
  PERFORM pg_temp.expect('Ada sales.closed', v #>> '{sales,closed}', '1');
  PERFORM pg_temp.expect('Ada sales.closedValue', (v #>> '{sales,closedValue}')::numeric::bigint::text, '8000');
  PERFORM pg_temp.expect('Ada sales.leads (enquiry cards)', v #>> '{sales,leads}', '1');
  PERFORM pg_temp.expect('Ada sales.callsBooked', v #>> '{sales,callsBooked}', '1');
  PERFORM pg_temp.expect('Ada kpis.dealsWon', v #>> '{kpis,dealsWon}', '1');
  PERFORM pg_temp.expect('Ada kpis.dealsWonValue', (v #>> '{kpis,dealsWonValue}')::numeric::bigint::text, '8000');
  SELECT s INTO v_stage FROM jsonb_array_elements(v #> '{pipeline,stages}') s WHERE s ->> 'id' = pg_temp.id('closing')::text;
  PERFORM pg_temp.expect('Ada pipeline Closing dealCount', v_stage ->> 'dealCount', '1');
  PERFORM pg_temp.expect('Ada pipeline Closing totalValue', (v_stage ->> 'totalValue')::numeric::bigint::text, '4000');
  SELECT s INTO v_stage FROM jsonb_array_elements(v #> '{pipeline,stats}') s WHERE s ->> 'pipelineId' = pg_temp.id('sales')::text;
  PERFORM pg_temp.expect('Ada pipeline Sales won', v_stage ->> 'won', '1');

  v := pg_temp.dash('eeeeeeee-7900-4000-8000-000000000003');
  PERFORM pg_temp.expect('Ben sales.openDeals', v #>> '{sales,openDeals}', '1');
  PERFORM pg_temp.expect('Ben sales.closed', v #>> '{sales,closed}', '0');
  PERFORM pg_temp.expect('Ben kpis.dealsWon', v #>> '{kpis,dealsWon}', '0');

  v := pg_temp.dash('eeeeeeee-7900-4000-8000-000000000001');
  PERFORM pg_temp.expect('owner sales.openDeals', v #>> '{sales,openDeals}', '3');
  PERFORM pg_temp.expect('owner sales.closed', v #>> '{sales,closed}', '1');
END $$;

-- ------------------------------------------------------------
-- 1d. The card's history opens for its assignee, not for Ben.
-- ------------------------------------------------------------
DO $$
DECLARE
  v_n INT;
BEGIN
  PERFORM pg_temp.act_as('eeeeeeee-7900-4000-8000-000000000002');
  SELECT count(*) INTO v_n FROM card_activity(pg_temp.id('carla_card'));
  IF v_n < 2 THEN
    RAISE EXCEPTION 'Ada''s history of her assigned card: % entries, expected the card made and its move', v_n;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM card_activity(pg_temp.id('carla_card'), 'stage') h WHERE h.changes ? 'stage_id') THEN
    RAISE EXCEPTION 'Ada''s history of her assigned card has no stage move';
  END IF;
  SELECT count(*) INTO v_n FROM card_activity(pg_temp.id('solo_card'));
  IF v_n < 1 THEN
    RAISE EXCEPTION 'Ada''s history of her assigned card with no contact is empty';
  END IF;
  PERFORM pg_temp.act_as('eeeeeeee-7900-4000-8000-000000000003');
  BEGIN
    PERFORM * FROM card_activity(pg_temp.id('carla_card'));
    RAISE EXCEPTION 'Ben read the history of Ada''s card';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  PERFORM pg_temp.act_as(NULL);
END $$;

-- ------------------------------------------------------------
-- 1e. The policy looks the caller's profile up once per query.
-- ------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'eeeeeeee-7900-4000-8000-000000000002', true);
DO $$
DECLARE
  v_plan TEXT := '';
  l TEXT;
BEGIN
  FOR l IN EXECUTE 'EXPLAIN (FORMAT TEXT) SELECT id FROM deals' LOOP
    v_plan := v_plan || l || E'\n';
  END LOOP;
  IF v_plan !~ 'InitPlan' THEN
    RAISE EXCEPTION 'deals_select does not look the profile up once (no InitPlan): %', v_plan;
  END IF;
END $$;
RESET ROLE;
SELECT set_config('app.user_id', '', true);

-- ------------------------------------------------------------
-- 2. Deleting a contact whose card came from a WhatsApp enquiry.
-- ------------------------------------------------------------
DO $$
BEGIN
  IF (SELECT confdeltype FROM pg_constraint WHERE conname = 'deals_conversation_id_fkey'
        AND conrelid = 'public.deals'::regclass) IS DISTINCT FROM 'n' THEN
    RAISE EXCEPTION 'deals_conversation_id_fkey is not ON DELETE SET NULL';
  END IF;
  IF to_regclass('public.idx_deals_conversation') IS NULL THEN
    RAISE EXCEPTION 'idx_deals_conversation is missing';
  END IF;
END $$;

-- No key on a table a contact delete reaches (through cascades) can
-- block it: each is cascade or set null.
DO $$
DECLARE
  v_bad TEXT;
BEGIN
  WITH RECURSIVE reach(t) AS (
    SELECT 'public.contacts'::regclass
    UNION
    SELECT c.conrelid::regclass FROM pg_constraint c JOIN reach ON c.confrelid = reach.t
    WHERE c.contype = 'f' AND c.confdeltype = 'c'
  )
  SELECT string_agg(c.conname, ', ') INTO v_bad
  FROM pg_constraint c
  WHERE c.contype = 'f' AND c.confrelid IN (SELECT t FROM reach) AND c.confdeltype IN ('a', 'r');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'keys that block deleting a contact: %', v_bad;
  END IF;
END $$;

-- The WhatsApp way: a contact, its chat with messages, the enquiry card
-- the system opens for it (open_enquiry_for_contact, with the chat
-- link), and the card assigned and moved. Then the owner deletes the
-- contact from the Contacts page.
DO $$
DECLARE
  v_owner UUID := 'eeeeeeee-7900-4000-8000-000000000001';
  v_acct UUID := pg_temp.id('acct');
  v_contact UUID;
  v_conv UUID;
  v_card UUID;
  v_n INT;
  v_row deals%ROWTYPE;
BEGIN
  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_owner, v_acct, '+919790000099', 'Esha Enquiry') RETURNING id INTO v_contact;
  INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id)
    VALUES (v_owner, v_acct, v_contact, 'eeeeeeee-7900-4000-8000-000000000002') RETURNING id INTO v_conv;
  INSERT INTO messages (conversation_id, sender_type, content_text)
    VALUES (v_conv, 'customer', 'Hi, I want to join');
  v_card := open_enquiry_for_contact(v_acct, v_contact, v_conv);
  IF v_card IS NULL THEN
    RAISE EXCEPTION 'setup: no enquiry card was opened';
  END IF;
  PERFORM pg_temp.expect('enquiry card has its chat', (SELECT conversation_id FROM deals WHERE id = v_card)::text, v_conv::text);
  INSERT INTO fx_ids VALUES ('esha', v_contact), ('esha_conv', v_conv), ('esha_card', v_card);

  -- Something touched earlier in the same transaction, as in a real
  -- session (078's ordering case): the card is moved and reassigned.
  PERFORM pg_temp.act_as(v_owner);
  UPDATE deals SET assigned_to = pg_temp.id('ada_profile') WHERE id = v_card;
  PERFORM move_deal(v_card, pg_temp.id('call'));

  DELETE FROM contacts WHERE id = v_contact;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM pg_temp.expect('owner deleted the contact', v_n::text, '1');
  PERFORM pg_temp.act_as(NULL);

  PERFORM pg_temp.expect('contact gone', (SELECT count(*) FROM contacts WHERE id = v_contact)::text, '0');
  PERFORM pg_temp.expect('chat gone', (SELECT count(*) FROM conversations WHERE id = v_conv)::text, '0');
  SELECT * INTO v_row FROM deals WHERE id = v_card;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the card was deleted with its contact';
  END IF;
  PERFORM pg_temp.expect('card chat link cleared', v_row.conversation_id::text, NULL);
  PERFORM pg_temp.expect('card contact cleared', v_row.contact_id::text, NULL);
  PERFORM pg_temp.expect('card keeps its board', v_row.pipeline_id::text, pg_temp.id('enq')::text);
  PERFORM pg_temp.expect('card keeps its stage', v_row.stage_id::text, pg_temp.id('call')::text);
  PERFORM pg_temp.expect('card keeps its assignee', v_row.assigned_to::text, pg_temp.id('ada_profile')::text);
  PERFORM pg_temp.expect('card keeps its title', v_row.title, 'Esha Enquiry');

  -- The owner still sees it on the board, and so does its assignee.
  PERFORM pg_temp.act_as(v_owner);
  PERFORM pg_temp.expect('owner sees the card', (SELECT count(*) FROM deals WHERE id = v_card)::text, '1');
  PERFORM pg_temp.act_as('eeeeeeee-7900-4000-8000-000000000002');
  PERFORM pg_temp.expect('assignee sees the card', (SELECT count(*) FROM deals WHERE id = v_card)::text, '1');
  PERFORM pg_temp.act_as(NULL);
END $$;

-- Bulk delete (the Contacts page's select-and-delete): two enquiry
-- contacts with chats and cards at once.
DO $$
DECLARE
  v_owner UUID := 'eeeeeeee-7900-4000-8000-000000000001';
  v_acct UUID := pg_temp.id('acct');
  v_c1 UUID; v_c2 UUID; v_v1 UUID; v_v2 UUID; v_d1 UUID; v_d2 UUID;
  v_n INT;
BEGIN
  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_owner, v_acct, '+919790000101', 'Bulk One') RETURNING id INTO v_c1;
  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_owner, v_acct, '+919790000102', 'Bulk Two') RETURNING id INTO v_c2;
  INSERT INTO conversations (user_id, account_id, contact_id) VALUES (v_owner, v_acct, v_c1) RETURNING id INTO v_v1;
  INSERT INTO conversations (user_id, account_id, contact_id) VALUES (v_owner, v_acct, v_c2) RETURNING id INTO v_v2;
  v_d1 := open_enquiry_for_contact(v_acct, v_c1, v_v1);
  v_d2 := open_enquiry_for_contact(v_acct, v_c2, v_v2);
  PERFORM pg_temp.act_as(v_owner);
  DELETE FROM contacts WHERE id IN (v_c1, v_c2);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM pg_temp.expect('bulk delete', v_n::text, '2');
  PERFORM pg_temp.act_as(NULL);
  PERFORM pg_temp.expect('bulk: cards stay without chats',
    (SELECT count(*) FROM deals WHERE id IN (v_d1, v_d2) AND conversation_id IS NULL AND contact_id IS NULL)::text, '2');
END $$;

SELECT 'fix deal assignee and contact delete: passed' AS result;
ROLLBACK;
