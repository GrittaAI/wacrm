-- dashboard_sales.sql
--
-- Migration 071: the Sales row on the Dashboard (dashboard_overview's
-- "sales" block) and the call-booked stamp on deals.
--
--   leads           enquiry cards opened in the period
--   closed          deals marked Won in the period, with value
--   openDeals       deals open now (+ how many opened in the period)
--   pipelineValue   value of deals open now (+ part added in the period)
--   callsBooked     cards moved into "Call booked" in the period
--
-- Owners and viewers count the whole account; an agent counts their
-- own deals and deals on contacts they have. Runs inside one
-- transaction and rolls back, so it leaves nothing behind.

BEGIN;

CREATE TEMP TABLE ds_ids (name TEXT PRIMARY KEY, id UUID);
GRANT ALL ON ds_ids TO authenticated;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('cccccccc-3333-4000-8000-000000000001', 'ds-owner@example.test',  '{"full_name":"Owner"}'),
  ('cccccccc-3333-4000-8000-000000000002', 'ds-agent@example.test',  '{"full_name":"Agent"}'),
  ('cccccccc-3333-4000-8000-000000000003', 'ds-viewer@example.test', '{"full_name":"Viewer"}');

UPDATE profiles p
SET account_id = a.id,
    account_role = CASE p.user_id
      WHEN 'cccccccc-3333-4000-8000-000000000002' THEN 'agent'
      ELSE 'viewer' END::account_role_enum
FROM accounts a
WHERE a.owner_user_id = 'cccccccc-3333-4000-8000-000000000001'
  AND p.user_id IN ('cccccccc-3333-4000-8000-000000000002', 'cccccccc-3333-4000-8000-000000000003');
DELETE FROM accounts WHERE owner_user_id IN ('cccccccc-3333-4000-8000-000000000002', 'cccccccc-3333-4000-8000-000000000003');

DO $$
DECLARE
  v_owner UUID := 'cccccccc-3333-4000-8000-000000000001';
  v_agent UUID := 'cccccccc-3333-4000-8000-000000000002';
  v_acct UUID := (SELECT id FROM accounts WHERE owner_user_id = 'cccccccc-3333-4000-8000-000000000001');
  v_enq UUID; v_new UUID; v_call UUID; v_pay UUID;
  v_sales UUID; v_s_stage UUID;
  v_e1 UUID; v_e2 UUID; v_e3 UUID;
  v_d1 UUID; v_d2 UUID; v_d3 UUID; v_id UUID;
  v_stamp TIMESTAMPTZ;
BEGIN
  INSERT INTO ds_ids VALUES ('account', v_acct);
  v_enq := ensure_enquiries_pipeline(v_acct);
  SELECT id INTO v_new  FROM pipeline_stages WHERE pipeline_id = v_enq AND stage_key = 'new';
  SELECT id INTO v_call FROM pipeline_stages WHERE pipeline_id = v_enq AND stage_key = 'call_booked';
  SELECT id INTO v_pay  FROM pipeline_stages WHERE pipeline_id = v_enq AND stage_key = 'payment_pending';

  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_owner, v_acct, '+910000003001', 'E1') RETURNING id INTO v_e1;
  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_owner, v_acct, '+910000003002', 'E2') RETURNING id INTO v_e2;
  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_owner, v_acct, '+910000003003', 'E3') RETURNING id INTO v_e3;
  -- E2's chat is the agent's, so the agent "has" E2.
  INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id) VALUES (v_owner, v_acct, v_e2, v_agent);

  -- Enquiries: two this week, one ten days ago (previous period).
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value)
    VALUES (v_owner, v_acct, v_e1, v_enq, v_new, 'E1', 0) RETURNING id INTO v_d1;
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value)
    VALUES (v_owner, v_acct, v_e2, v_enq, v_new, 'E2', 0) RETURNING id INTO v_d2;
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, created_at)
    VALUES (v_owner, v_acct, v_e3, v_enq, v_new, 'E3', 0, now() - interval '10 days') RETURNING id INTO v_d3;

  -- Stamp: set on entering Call booked, kept when moving on, and
  -- nobody can write it directly.
  UPDATE deals SET stage_id = v_call WHERE id = v_d1;
  SELECT call_booked_at INTO v_stamp FROM deals WHERE id = v_d1;
  IF v_stamp IS NULL THEN RAISE EXCEPTION 'moving into Call booked did not stamp call_booked_at'; END IF;
  UPDATE deals SET stage_id = v_pay WHERE id = v_d1;
  IF (SELECT call_booked_at FROM deals WHERE id = v_d1) IS DISTINCT FROM v_stamp THEN
    RAISE EXCEPTION 'moving on from Call booked changed the stamp';
  END IF;
  UPDATE deals SET call_booked_at = now() - interval '30 days' WHERE id = v_d1;
  IF (SELECT call_booked_at FROM deals WHERE id = v_d1) IS DISTINCT FROM v_stamp THEN
    RAISE EXCEPTION 'call_booked_at could be written directly';
  END IF;
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, call_booked_at)
    VALUES (v_owner, v_acct, v_e3, v_enq, v_new, 'tmp', 0, now()) RETURNING id INTO v_id;
  IF (SELECT call_booked_at FROM deals WHERE id = v_id) IS NOT NULL THEN
    RAISE EXCEPTION 'a new card outside Call booked came with a stamp';
  END IF;
  DELETE FROM deals WHERE id = v_id;
  UPDATE deals SET stage_id = v_call WHERE id = v_d2;

  -- Another pipeline with money in it.
  INSERT INTO pipelines (user_id, account_id, name) VALUES (v_owner, v_acct, 'Sales') RETURNING id INTO v_sales;
  INSERT INTO pipeline_stages (pipeline_id, name) VALUES (v_sales, 'Open') RETURNING id INTO v_s_stage;
  -- S1: open, this week, added by the agent on their contact E2.
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value)
    VALUES (v_agent, v_acct, v_e2, v_sales, v_s_stage, 'S1', 5000);
  -- S2: won this week.
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status)
    VALUES (v_owner, v_acct, v_e3, v_sales, v_s_stage, 'S2', 3000, 'won');
  -- S3: open, opened 20 days ago.
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, created_at)
    VALUES (v_owner, v_acct, v_e3, v_sales, v_s_stage, 'S3', 2000, now() - interval '20 days');
  -- S4: won 9 days ago (previous period).
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status, created_at, closed_at)
    VALUES (v_owner, v_acct, v_e3, v_sales, v_s_stage, 'S4', 1500, 'won', now() - interval '12 days', now() - interval '9 days');
  -- S5: lost this week (counts nowhere).
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status)
    VALUES (v_owner, v_acct, v_e3, v_sales, v_s_stage, 'S5', 900, 'lost');
END $$;

CREATE OR REPLACE FUNCTION pg_temp.ds_sales(p_user UUID, p_days INT) RETURNS JSONB
LANGUAGE plpgsql AS $$
DECLARE v JSONB;
BEGIN
  PERFORM set_config('app.user_id', p_user::text, true);
  PERFORM set_config('role', 'authenticated', true);
  v := dashboard_overview(p_days, 'UTC') -> 'sales';
  PERFORM set_config('role', 'none', true);
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.ds_expect(p_who TEXT, p_got JSONB, p_want JSONB) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE k TEXT;
BEGIN
  FOR k IN SELECT jsonb_object_keys(p_want) LOOP
    IF p_got -> k IS DISTINCT FROM p_want -> k THEN
      RAISE EXCEPTION '% sales.%: got %, expected % (all: %)', p_who, k, p_got -> k, p_want -> k, p_got;
    END IF;
  END LOOP;
END $$;

DO $$
BEGIN
  PERFORM pg_temp.ds_expect('owner', pg_temp.ds_sales('cccccccc-3333-4000-8000-000000000001', 7), '{
    "leadSource": "enquiries", "leads": 2, "leadsPrevious": 1,
    "closed": 1, "closedPrevious": 1, "closedValue": 3000,
    "openDeals": 5, "openDealsNew": 3, "pipelineValue": 7000, "pipelineValueNew": 5000,
    "callsBooked": 2, "callsBookedPrevious": 0, "hasBookingStage": true
  }'::jsonb);
  PERFORM pg_temp.ds_expect('viewer', pg_temp.ds_sales('cccccccc-3333-4000-8000-000000000003', 7), '{
    "leads": 2, "closed": 1, "openDeals": 5, "pipelineValue": 7000, "callsBooked": 2
  }'::jsonb);
  -- The agent has E2 (their chat) and S1 (their own deal).
  PERFORM pg_temp.ds_expect('agent', pg_temp.ds_sales('cccccccc-3333-4000-8000-000000000002', 7), '{
    "leads": 1, "leadsPrevious": 0, "closed": 0, "closedValue": 0,
    "openDeals": 2, "openDealsNew": 2, "pipelineValue": 5000, "callsBooked": 1
  }'::jsonb);
  -- 30 days takes in E3, S3 and S4.
  PERFORM pg_temp.ds_expect('owner 30 days', pg_temp.ds_sales('cccccccc-3333-4000-8000-000000000001', 30), '{
    "leads": 3, "closed": 2, "closedValue": 4500, "openDeals": 5, "openDealsNew": 5,
    "pipelineValue": 7000, "pipelineValueNew": 7000, "callsBooked": 2
  }'::jsonb);
END $$;

-- Today, a booking in the previous period, and an agent's deal numbers
-- agreeing with each other.
DO $$
DECLARE
  v_acct UUID := (SELECT id FROM ds_ids WHERE name = 'account');
  v_e2 UUID := (SELECT id FROM contacts WHERE account_id = v_acct AND name = 'E2');
  v_e3 UUID := (SELECT id FROM contacts WHERE account_id = v_acct AND name = 'E3');
  v_pipe UUID; v_stage UUID; v_kpis JSONB;
BEGIN
  PERFORM pg_temp.ds_expect('owner today', pg_temp.ds_sales('cccccccc-3333-4000-8000-000000000001', 1), '{
    "leads": 2, "closed": 1, "closedValue": 3000, "callsBooked": 2, "openDealsNew": 3
  }'::jsonb);

  -- E3's card was booked ten days ago (written with the stamp trigger
  -- off, as only the database may set it).
  ALTER TABLE deals DISABLE TRIGGER deals_stamp_call_booked_at;
  UPDATE deals SET call_booked_at = now() - interval '10 days'
  WHERE contact_id = v_e3 AND title = 'E3';
  ALTER TABLE deals ENABLE TRIGGER deals_stamp_call_booked_at;
  PERFORM pg_temp.ds_expect('owner, booking last week', pg_temp.ds_sales('cccccccc-3333-4000-8000-000000000001', 7), '{
    "callsBooked": 2, "callsBookedPrevious": 1
  }'::jsonb);

  -- The owner wins a deal on the agent's contact: the agent's Closed
  -- deals tile and Deals won KPI both count it.
  SELECT id INTO v_pipe FROM pipelines WHERE account_id = v_acct AND name = 'Sales';
  SELECT id INTO v_stage FROM pipeline_stages WHERE pipeline_id = v_pipe LIMIT 1;
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status)
    VALUES ('cccccccc-3333-4000-8000-000000000001', v_acct, v_e2, v_pipe, v_stage, 'S6', 700, 'won');
  PERFORM pg_temp.ds_expect('agent, won on their contact', pg_temp.ds_sales('cccccccc-3333-4000-8000-000000000002', 7), '{
    "closed": 1, "closedValue": 700
  }'::jsonb);
  PERFORM set_config('app.user_id', 'cccccccc-3333-4000-8000-000000000002', true);
  PERFORM set_config('role', 'authenticated', true);
  v_kpis := dashboard_overview(7, 'UTC') -> 'kpis';
  PERFORM set_config('role', 'none', true);
  IF (v_kpis ->> 'dealsWon')::int <> 1 THEN
    RAISE EXCEPTION 'agent kpis.dealsWon: got %, expected 1', v_kpis -> 'dealsWon';
  END IF;
  DELETE FROM deals WHERE title = 'S6' AND account_id = v_acct;
END $$;

-- An account with no Enquiries board counts new contacts as leads.
DO $$
DECLARE v_acct UUID := (SELECT id FROM ds_ids WHERE name = 'account');
BEGIN
  UPDATE pipelines SET is_enquiries = false WHERE account_id = v_acct;
  PERFORM pg_temp.ds_expect('owner, no Enquiries board', pg_temp.ds_sales('cccccccc-3333-4000-8000-000000000001', 7), '{
    "leadSource": "contacts", "leads": 3
  }'::jsonb);
  PERFORM pg_temp.ds_expect('agent, no Enquiries board', pg_temp.ds_sales('cccccccc-3333-4000-8000-000000000002', 7), '{
    "leadSource": "contacts", "leads": 1
  }'::jsonb);
END $$;

SELECT 'dashboard sales: passed' AS result;
ROLLBACK;
