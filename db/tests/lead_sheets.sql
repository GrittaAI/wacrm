-- lead_sheets.sql
--
-- Migration 081: a connected Google Sheet's rows become cards once each,
-- and an account set to leads only hides every chat, person, alert and
-- log entry of people who are neither on a board nor coaching clients,
-- from every role.
--
-- Runs inside one transaction and rolls back.

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('aaaaaaaa-0081-4000-8000-000000000001', 'owner@example.test',  '{"full_name":"Owner"}'),
  ('aaaaaaaa-0081-4000-8000-000000000002', 'admin@example.test',  '{"full_name":"Admin"}'),
  ('aaaaaaaa-0081-4000-8000-000000000003', 'viewer@example.test', '{"full_name":"Viewer"}'),
  ('aaaaaaaa-0081-4000-8000-000000000004', 'agent@example.test',  '{"full_name":"Agent"}');
UPDATE profiles p
SET account_id = a.id,
    account_role = (CASE p.user_id
      WHEN 'aaaaaaaa-0081-4000-8000-000000000002' THEN 'admin'
      WHEN 'aaaaaaaa-0081-4000-8000-000000000003' THEN 'viewer'
      ELSE 'agent' END)::account_role_enum
FROM accounts a
WHERE a.owner_user_id = 'aaaaaaaa-0081-4000-8000-000000000001'
  AND p.user_id IN ('aaaaaaaa-0081-4000-8000-000000000002', 'aaaaaaaa-0081-4000-8000-000000000003',
                    'aaaaaaaa-0081-4000-8000-000000000004');
DELETE FROM accounts WHERE owner_user_id IN
  ('aaaaaaaa-0081-4000-8000-000000000002', 'aaaaaaaa-0081-4000-8000-000000000003', 'aaaaaaaa-0081-4000-8000-000000000004');

CREATE TEMP TABLE ids ON COMMIT DROP AS
SELECT a.id AS account, NULL::uuid AS board, NULL::uuid AS stage, NULL::uuid AS sheet
FROM accounts a WHERE a.owner_user_id = 'aaaaaaaa-0081-4000-8000-000000000001';
GRANT SELECT ON ids TO authenticated;

WITH p AS (
  INSERT INTO pipelines (user_id, account_id, name)
  SELECT 'aaaaaaaa-0081-4000-8000-000000000001', account, 'Ads' FROM ids RETURNING id
) UPDATE ids SET board = (SELECT id FROM p);
INSERT INTO pipeline_stages (pipeline_id, name, position, color) SELECT board, 'First', 0, '#111111' FROM ids;
INSERT INTO pipeline_stages (pipeline_id, name, position, color) SELECT board, 'Picked', 1, '#222222' FROM ids;
UPDATE ids SET stage = (SELECT s.id FROM pipeline_stages s WHERE s.pipeline_id = ids.board AND s.name = 'Picked');

-- People who wrote in (Friend, Ravi), one added by hand with a chat
-- (Hand), one who is a client (Client), one on a card already (Carded).
INSERT INTO contacts (user_id, account_id, phone, name, lead_source)
SELECT 'aaaaaaaa-0081-4000-8000-000000000001', account, v.phone, v.name, v.source
FROM ids CROSS JOIN (VALUES
  ('919000000001', 'Friend', 'whatsapp'), ('919000000002', 'Ravi', 'whatsapp'),
  ('919000000003', 'Hand', 'manual'), ('919000000004', 'Client', 'whatsapp'),
  ('919000000005', 'Carded', 'whatsapp')) AS v(phone, name, source);
INSERT INTO conversations (user_id, account_id, contact_id)
SELECT c.user_id, c.account_id, c.id FROM contacts c JOIN ids ON ids.account = c.account_id;
INSERT INTO messages (conversation_id, sender_type, content_text)
SELECT v.id, 'customer', 'hello' FROM conversations v JOIN ids ON ids.account = v.account_id;
INSERT INTO coaching_clients (account_id, contact_id, status, package_name, start_date, length_weeks, end_date)
SELECT ids.account, c.id, 'active', 'Basic', current_date, 12, current_date + 84 FROM ids JOIN contacts c ON c.account_id = ids.account AND c.name = 'Client';
INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, contact_id, title, value, status)
SELECT c.user_id, c.account_id, ids.board, ids.stage, c.id, 'Carded', 0, 'open'
FROM ids JOIN contacts c ON c.account_id = ids.account AND c.name = 'Carded';
INSERT INTO notifications (account_id, user_id, type, conversation_id, contact_id, title)
SELECT v.account_id, v.user_id, 'new_message', v.id, v.contact_id, c.name
FROM conversations v JOIN contacts c ON c.id = v.contact_id JOIN ids ON ids.account = v.account_id;

CREATE FUNCTION pg_temp.seen(p_user UUID) RETURNS TABLE (chats TEXT, msgs INT, people TEXT, alerts TEXT, log INT, waiting INT)
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('app.user_id', p_user::text, true);
  RETURN QUERY SELECT
    (SELECT string_agg(coalesce(c.name, '?'), ',' ORDER BY c.name) FROM conversations v LEFT JOIN contacts c ON c.id = v.contact_id),
    (SELECT count(*)::int FROM messages),
    (SELECT string_agg(c.name, ',' ORDER BY c.name) FROM contacts c),
    (SELECT string_agg(n.title, ',' ORDER BY n.title) FROM notifications n),
    (SELECT count(*)::int FROM audit_log l WHERE l.record_table = 'contacts' AND l.record_label = 'Friend'),
    (SELECT count(*)::int FROM conversations v WHERE v.id IS NOT NULL);
END $$;

-- ---- Off (every account today): nothing changes ---------------------
SET LOCAL ROLE authenticated;
DO $$
DECLARE r RECORD;
BEGIN
  SELECT * INTO r FROM pg_temp.seen('aaaaaaaa-0081-4000-8000-000000000001');
  IF r.chats <> 'Carded,Client,Friend,Hand,Ravi' OR r.msgs <> 5 OR r.people <> r.chats OR r.alerts <> r.chats OR r.log <> 1 THEN
    RAISE EXCEPTION 'an account that shows everything changed: %', r;
  END IF;
END $$;

-- An admin can't turn it on; the owner can.
SELECT set_config('app.user_id', 'aaaaaaaa-0081-4000-8000-000000000002', true);
DO $$
BEGIN
  UPDATE accounts SET leads_only = true WHERE id = (SELECT account FROM ids);
  RAISE EXCEPTION 'an admin turned leads only on';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SELECT set_config('app.user_id', 'aaaaaaaa-0081-4000-8000-000000000001', true);
UPDATE accounts SET leads_only = true WHERE id = (SELECT account FROM ids);

-- ---- On: owner, admin and viewer alike ------------------------------
DO $$
DECLARE r RECORD; u UUID;
BEGIN
  FOREACH u IN ARRAY ARRAY['aaaaaaaa-0081-4000-8000-000000000001', 'aaaaaaaa-0081-4000-8000-000000000002',
                           'aaaaaaaa-0081-4000-8000-000000000003']::uuid[] LOOP
    SELECT * INTO r FROM pg_temp.seen(u);
    IF r.chats IS DISTINCT FROM 'Carded,Client' OR r.msgs <> 2 THEN
      RAISE EXCEPTION 'leads only: % sees chats %', u, r;
    END IF;
    -- Hand stays a contact (added by hand), without their chat.
    IF r.people IS DISTINCT FROM 'Carded,Client,Hand' THEN
      RAISE EXCEPTION 'leads only: % sees people %', u, r.people;
    END IF;
    IF r.log <> 0 THEN RAISE EXCEPTION 'leads only: % sees a hidden person in the log', u; END IF;
  END LOOP;
  SELECT * INTO r FROM pg_temp.seen('aaaaaaaa-0081-4000-8000-000000000001');
  IF r.alerts IS DISTINCT FROM 'Carded,Client' THEN RAISE EXCEPTION 'leads only: alerts %', r.alerts; END IF;
END $$;

-- What was done with a hidden person doesn't name them either: a note
-- on them, a card of theirs that was deleted, a flow's or automation's run.
RESET ROLE;
DO $$
DECLARE v_acct UUID := (SELECT account FROM ids); v_friend UUID; v_flow UUID; v_auto UUID;
BEGIN
  SELECT id INTO v_friend FROM contacts WHERE account_id = v_acct AND name = 'Friend';
  INSERT INTO contact_notes (contact_id, account_id, user_id, note_text)
  VALUES (v_friend, v_acct, 'aaaaaaaa-0081-4000-8000-000000000001', 'Friend is my brother');
  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, contact_id, title, value, status)
  SELECT 'aaaaaaaa-0081-4000-8000-000000000001', v_acct, board, stage, v_friend, 'Friend card', 0, 'open' FROM ids;
  DELETE FROM deals WHERE account_id = v_acct AND title = 'Friend card';
  IF NOT EXISTS (SELECT 1 FROM audit_log WHERE account_id = v_acct AND record_label = 'Friend card' AND action = 'delete') THEN
    RAISE EXCEPTION 'nothing logged to hide';
  END IF;
  INSERT INTO flows (user_id, account_id, name, trigger_type) VALUES ('aaaaaaaa-0081-4000-8000-000000000001', v_acct, 'F', 'keyword') RETURNING id INTO v_flow;
  INSERT INTO flow_runs (flow_id, user_id, account_id, contact_id, status) VALUES (v_flow, 'aaaaaaaa-0081-4000-8000-000000000001', v_acct, v_friend, 'completed');
  INSERT INTO automations (user_id, account_id, name, trigger_type) VALUES ('aaaaaaaa-0081-4000-8000-000000000001', v_acct, 'A', 'new_message_received') RETURNING id INTO v_auto;
  INSERT INTO automation_logs (automation_id, user_id, account_id, contact_id, trigger_event, status) VALUES (v_auto, 'aaaaaaaa-0081-4000-8000-000000000001', v_acct, v_friend, 'x', 'success');
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'aaaaaaaa-0081-4000-8000-000000000001', true);
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM audit_log WHERE record_label ILIKE '%friend%' OR changes::text ILIKE '%friend%';
  IF n <> 0 THEN RAISE EXCEPTION 'leads only: % log entries name a hidden person', n; END IF;
  IF EXISTS (SELECT 1 FROM flow_runs) OR EXISTS (SELECT 1 FROM automation_logs) THEN
    RAISE EXCEPTION 'leads only: a hidden person''s run can be read';
  END IF;
END $$;

-- Adding a hidden person by hand makes them the contact, as if new; the
-- chat stays hidden. Nobody else's number does anything.
DO $$
DECLARE v_acct UUID := (SELECT account FROM ids); v_id UUID; r RECORD;
BEGIN
  IF adopt_hidden_contact(v_acct, '+91 90000 00003', 'X', NULL, NULL, 'manual') IS NOT NULL
     OR adopt_hidden_contact(v_acct, '918888888888', 'X', NULL, NULL, 'manual') IS NOT NULL THEN
    RAISE EXCEPTION 'adopted someone who is not hidden';
  END IF;
  BEGIN
    v_id := adopt_hidden_contact(v_acct, '+91 90000 00001', 'New person', NULL, NULL, 'manual');
    SELECT * INTO r FROM contacts WHERE id = v_id;
    IF r.name IS DISTINCT FROM 'New person' OR r.lead_source <> 'manual' THEN RAISE EXCEPTION 'adopted wrongly: %', r; END IF;
    IF EXISTS (SELECT 1 FROM conversations WHERE contact_id = v_id) THEN RAISE EXCEPTION 'adding them showed their chat'; END IF;
    RAISE EXCEPTION USING ERRCODE = 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL;  -- undone, for the checks below
  END;
  PERFORM set_config('app.user_id', 'aaaaaaaa-0081-4000-8000-000000000003', true);
  BEGIN
    PERFORM adopt_hidden_contact(v_acct, '919000000001', 'X', NULL, NULL, 'manual');
    RAISE EXCEPTION 'a viewer adopted a contact';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('app.user_id', 'aaaaaaaa-0081-4000-8000-000000000001', true);
END $$;
-- The server, for the public API: named as added for the owner.
RESET ROLE;
SELECT set_config('app.user_id', '', true);
DO $$
DECLARE v_id UUID;
BEGIN
  v_id := adopt_hidden_contact((SELECT account FROM ids), '919000000001', 'By API', NULL, NULL, 'other', 'aaaaaaaa-0081-4000-8000-000000000001');
  IF (SELECT name || '/' || lead_source FROM contacts WHERE id = v_id) <> 'By API/other' THEN RAISE EXCEPTION 'API adoption'; END IF;
  RAISE EXCEPTION USING ERRCODE = 'P0099';
EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'aaaaaaaa-0081-4000-8000-000000000001', true);

-- No way in by writing: a chat can't be opened, changed or deleted.
DO $$
DECLARE n INT;
BEGIN
  UPDATE conversations SET unread_count = 0; GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 2 THEN RAISE EXCEPTION 'leads only: updated % chats', n; END IF;
  DELETE FROM contacts WHERE name = 'Friend'; GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'leads only: deleted a hidden contact'; END IF;
  IF ((dashboard_overview(30, 'UTC')) -> 'attention' ->> 'waiting')::int > 2 THEN
    RAISE EXCEPTION 'the dashboard counts hidden chats: %', dashboard_overview(30, 'UTC') -> 'attention';
  END IF;
  IF dashboard_overview(30, 'UTC')::text LIKE '%Friend%' THEN RAISE EXCEPTION 'the dashboard names a hidden person'; END IF;
END $$;
DO $$
BEGIN
  PERFORM sheet_add_leads(gen_random_uuid(), '[]');
  RAISE EXCEPTION 'a browser role can add sheet leads';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
DO $$
BEGIN
  PERFORM 1 FROM lead_sheets;
  RAISE EXCEPTION 'a browser role can read lead_sheets';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;
SELECT set_config('app.user_id', '', true);

DO $$
DECLARE i ids%ROWTYPE; h UUID;
BEGIN
  SELECT * INTO i FROM ids;
  SELECT id INTO h FROM contacts WHERE account_id = i.account AND name = 'Friend';
  IF chat_scope(i.account, h) <> 'hidden' THEN RAISE EXCEPTION 'Friend should be hidden'; END IF;
  SELECT id INTO h FROM contacts WHERE account_id = i.account AND name = 'Carded';
  IF chat_scope(i.account, h) <> 'lead' THEN RAISE EXCEPTION 'Carded should be a lead'; END IF;
END $$;

-- ---- The sheet ------------------------------------------------------
INSERT INTO lead_sheets (account_id, spreadsheet_id, access, columns, pipeline_id, stage_id)
SELECT account, 'sheet-aaaaaaaaaaaaaaaaaaaa', 'link', '{"phone":"phone_number"}', board, stage FROM ids;
UPDATE ids SET sheet = (SELECT id FROM lead_sheets WHERE account_id = ids.account);

DO $$
DECLARE i ids%ROWTYPE; got TEXT; n INT;
  rows JSONB := '[
    {"key":"l:1","row":2,"name":"Asha","phone":"919111111111","variants":["919111111111"],"email":"asha@example.test","notes":"Goal: lose weight","detail":{"ad_name":"Diwali"}},
    {"key":"l:2","row":3,"name":"Ravi K","phone":"919000000002","variants":["919000000002"],"detail":{}},
    {"key":"l:3","row":4,"name":"Carded","phone":"919000000005","variants":["919000000005"],"detail":{}},
    {"key":"l:4","row":5,"name":"Client","phone":"919000000004","variants":["919000000004"],"detail":{}},
    {"key":"l:5","row":6,"name":"Asha again","phone":"919111111111","variants":["919111111111"],"detail":{}}]';
BEGIN
  SELECT * INTO i FROM ids;
  SELECT string_agg(row_key || '=' || result, ' ' ORDER BY row_key) INTO got FROM sheet_add_leads(i.sheet, rows);
  IF got <> 'l:1=added l:2=added l:3=existing l:4=client l:5=existing' THEN RAISE EXCEPTION 'first pass: %', got; END IF;
  SELECT count(*) INTO n FROM sheet_add_leads(i.sheet, rows);
  IF n <> 0 THEN RAISE EXCEPTION 'a second pass took % rows', n; END IF;
  SELECT count(*) INTO n FROM deals WHERE account_id = i.account;
  IF n <> 3 THEN RAISE EXCEPTION '% cards instead of 3', n; END IF;
  IF EXISTS (SELECT 1 FROM deals WHERE account_id = i.account AND stage_id <> i.stage) THEN RAISE EXCEPTION 'wrong stage'; END IF;
  IF (SELECT string_agg(n.note_text, '|') FROM contact_notes n WHERE n.account_id = i.account AND n.note_text NOT LIKE 'Friend%') <> 'Goal: lose weight' THEN
    RAISE EXCEPTION 'the sheet''s answers are not on the person';
  END IF;
  -- Ravi's saved chat hangs on his card now, and can be read.
  IF NOT EXISTS (SELECT 1 FROM deals d JOIN contacts c ON c.id = d.contact_id
                 WHERE c.name = 'Ravi' AND d.conversation_id IS NOT NULL AND d.lead_source = 'meta_lead_form') THEN
    RAISE EXCEPTION 'Ravi''s card has no chat';
  END IF;

  PERFORM sheet_finish_sync(i.sheet, '[{"key":"bad:1","row":7,"name":"X","phone":"12"}]', 'h1');
  PERFORM sheet_finish_sync(i.sheet, '[{"key":"bad:2","row":8,"name":"Y","phone":"13"}]', 'h2');
  SELECT string_agg(row_key, ',') INTO got FROM lead_sheet_rows WHERE sheet_id = i.sheet AND result = 'bad_phone';
  IF got <> 'bad:2' THEN RAISE EXCEPTION 'rows to fix: %', got; END IF;

  -- The picked stage goes: the board's first takes over. The board goes: says so.
  UPDATE deals SET stage_id = (SELECT id FROM pipeline_stages WHERE pipeline_id = i.board AND name = 'First') WHERE stage_id = i.stage;
  DELETE FROM pipeline_stages WHERE id = i.stage;
  SELECT string_agg(result, ',') INTO got FROM sheet_add_leads(i.sheet,
    '[{"key":"l:9","row":9,"name":"Late","phone":"919222222222","variants":["919222222222"],"detail":{}}]');
  IF got <> 'added' THEN RAISE EXCEPTION 'after the stage went: %', got; END IF;
  UPDATE lead_sheets SET pipeline_id = NULL WHERE id = i.sheet;
  BEGIN
    PERFORM sheet_add_leads(i.sheet, '[]');
    RAISE EXCEPTION 'no error without a board';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;
END $$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE r RECORD;
BEGIN
  SELECT * INTO r FROM pg_temp.seen('aaaaaaaa-0081-4000-8000-000000000002');
  IF r.chats IS DISTINCT FROM 'Carded,Client,Ravi' OR r.msgs <> 3 THEN RAISE EXCEPTION 'a new lead''s saved chat: %', r; END IF;
  -- An agent still only sees chats assigned to them.
  SELECT * INTO r FROM pg_temp.seen('aaaaaaaa-0081-4000-8000-000000000004');
  IF r.chats IS NOT NULL THEN RAISE EXCEPTION 'an agent sees unassigned chats: %', r; END IF;
END $$;

-- Off again: everything saved is back.
SELECT set_config('app.user_id', 'aaaaaaaa-0081-4000-8000-000000000001', true);
UPDATE accounts SET leads_only = false WHERE id = (SELECT account FROM ids);
DO $$
DECLARE r RECORD;
BEGIN
  SELECT * INTO r FROM pg_temp.seen('aaaaaaaa-0081-4000-8000-000000000001');
  IF r.msgs <> 5 THEN RAISE EXCEPTION 'turning it off lost chats: %', r; END IF;
END $$;

ROLLBACK;
