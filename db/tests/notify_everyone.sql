-- notify_everyone.sql
--
-- Migration 072: owners and admins hear about every assignment and
-- status change, the teammate a chat is taken from is told, a client's
-- check-in tells their coach and the owners/admins, giving someone a
-- deal or a client tells them and the owners/admins, viewers are never
-- notified, the person who acted is never told about their own act,
-- and the Web Push tables are out of every browser role's reach.
--
-- Runs inside one transaction and rolls back, so it leaves nothing
-- behind. Any failed expectation raises and fails the CI job.

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('dddddddd-7200-4000-8000-000000000001', 'ne-owner@example.test',  '{"full_name":"Asha Owner"}'),
  ('dddddddd-7200-4000-8000-000000000002', 'ne-admin@example.test',  '{"full_name":"Priya Admin"}'),
  ('dddddddd-7200-4000-8000-000000000003', 'ne-ravi@example.test',   '{"full_name":"Ravi Agent"}'),
  ('dddddddd-7200-4000-8000-000000000004', 'ne-sana@example.test',   '{"full_name":"Sana Agent"}'),
  ('dddddddd-7200-4000-8000-000000000005', 'ne-viewer@example.test', '{"full_name":"Vik Viewer"}');

-- Everyone joins the owner's account.
UPDATE profiles p
SET account_id = a.id,
    account_role = (CASE p.user_id
      WHEN 'dddddddd-7200-4000-8000-000000000002' THEN 'admin'
      WHEN 'dddddddd-7200-4000-8000-000000000005' THEN 'viewer'
      ELSE 'agent' END)::account_role_enum
FROM accounts a
WHERE a.owner_user_id = 'dddddddd-7200-4000-8000-000000000001'
  AND p.user_id IN (
    'dddddddd-7200-4000-8000-000000000002', 'dddddddd-7200-4000-8000-000000000003',
    'dddddddd-7200-4000-8000-000000000004', 'dddddddd-7200-4000-8000-000000000005');
DELETE FROM accounts WHERE owner_user_id IN (
  'dddddddd-7200-4000-8000-000000000002', 'dddddddd-7200-4000-8000-000000000003',
  'dddddddd-7200-4000-8000-000000000004', 'dddddddd-7200-4000-8000-000000000005');

CREATE TEMP TABLE ne_ids AS
SELECT id AS account_id FROM accounts
WHERE owner_user_id = 'dddddddd-7200-4000-8000-000000000001';

-- Counts this account's notifications of one type for one person.
CREATE FUNCTION pg_temp.n(p_user TEXT, p_type TEXT) RETURNS INT
LANGUAGE sql AS $$
  SELECT count(*)::INT FROM notifications n, ne_ids i
  WHERE n.account_id = i.account_id AND n.user_id = p_user::UUID AND n.type = p_type
$$;
CREATE FUNCTION pg_temp.total(p_user TEXT) RETURNS INT
LANGUAGE sql AS $$
  SELECT count(*)::INT FROM notifications n, ne_ids i
  WHERE n.account_id = i.account_id AND n.user_id = p_user::UUID
$$;

INSERT INTO contacts (id, account_id, user_id, phone, name)
SELECT 'dddddddd-7200-4000-8000-0000000000c1', account_id,
       'dddddddd-7200-4000-8000-000000000001', '+919800000001', 'Pooja Iyer'
FROM ne_ids;

DO $$
DECLARE
  OWNER  CONSTANT TEXT := 'dddddddd-7200-4000-8000-000000000001';
  ADMIN  CONSTANT TEXT := 'dddddddd-7200-4000-8000-000000000002';
  RAVI   CONSTANT TEXT := 'dddddddd-7200-4000-8000-000000000003';
  SANA   CONSTANT TEXT := 'dddddddd-7200-4000-8000-000000000004';
  VIEWER CONSTANT TEXT := 'dddddddd-7200-4000-8000-000000000005';
  v_conv UUID := 'dddddddd-7200-4000-8000-0000000000e1';
  v_client UUID := 'dddddddd-7200-4000-8000-0000000000f1';
  v_body TEXT;
BEGIN
  -- 1. Auto-assign (no signed-in user) puts a new chat with Ravi.
  PERFORM set_config('app.user_id', '', true);
  INSERT INTO conversations (id, account_id, user_id, contact_id, assigned_agent_id)
  SELECT v_conv, account_id, OWNER::UUID, 'dddddddd-7200-4000-8000-0000000000c1', RAVI::UUID
  FROM ne_ids;
  IF pg_temp.n(RAVI, 'conversation_assigned') <> 1 THEN
    RAISE EXCEPTION 'Ravi was not told about the auto-assigned chat';
  END IF;
  IF pg_temp.n(OWNER, 'team_assigned') <> 1 OR pg_temp.n(ADMIN, 'team_assigned') <> 1 THEN
    RAISE EXCEPTION 'Owner and admin were not told about the auto-assignment';
  END IF;
  SELECT body INTO v_body FROM notifications
  WHERE user_id = ADMIN::UUID AND type = 'team_assigned';
  IF v_body <> 'Pooja Iyer was assigned to Ravi Agent' THEN
    RAISE EXCEPTION 'Unexpected auto-assign text: %', v_body;
  END IF;

  -- 2. The admin moves it to Sana: Sana assigned, Ravi told it moved,
  --    the owner told, the admin (who did it) not.
  PERFORM set_config('app.user_id', ADMIN, true);
  UPDATE conversations SET assigned_agent_id = SANA::UUID WHERE id = v_conv;
  IF pg_temp.n(SANA, 'conversation_assigned') <> 1 THEN
    RAISE EXCEPTION 'Sana was not told about the assignment';
  END IF;
  IF pg_temp.n(RAVI, 'conversation_unassigned') <> 1 THEN
    RAISE EXCEPTION 'Ravi was not told his chat moved';
  END IF;
  SELECT body INTO v_body FROM notifications
  WHERE user_id = RAVI::UUID AND type = 'conversation_unassigned';
  IF v_body <> 'Priya Admin moved your conversation with Pooja Iyer to Sana Agent' THEN
    RAISE EXCEPTION 'Unexpected move text: %', v_body;
  END IF;
  IF pg_temp.n(OWNER, 'team_assigned') <> 2 THEN
    RAISE EXCEPTION 'The owner was not told about the reassignment';
  END IF;
  IF pg_temp.n(ADMIN, 'team_assigned') <> 1 THEN
    RAISE EXCEPTION 'The admin was told about her own reassignment';
  END IF;

  -- 3. Sana closes it herself: owner and admin told, Sana not.
  PERFORM set_config('app.user_id', SANA, true);
  UPDATE conversations SET status = 'closed' WHERE id = v_conv;
  IF pg_temp.n(OWNER, 'team_status_changed') <> 1 OR pg_temp.n(ADMIN, 'team_status_changed') <> 1 THEN
    RAISE EXCEPTION 'Owner/admin not told about the status change';
  END IF;
  IF pg_temp.n(SANA, 'status_changed') <> 0 THEN
    RAISE EXCEPTION 'Sana was told about her own status change';
  END IF;

  -- 4. The owner re-opens it: Sana (the assignee) and the admin told.
  PERFORM set_config('app.user_id', OWNER, true);
  UPDATE conversations SET status = 'open' WHERE id = v_conv;
  IF pg_temp.n(SANA, 'status_changed') <> 1 THEN
    RAISE EXCEPTION 'The assignee was not told the owner changed the status';
  END IF;
  IF pg_temp.n(ADMIN, 'team_status_changed') <> 2 OR pg_temp.n(OWNER, 'team_status_changed') <> 1 THEN
    RAISE EXCEPTION 'Admin not told, or owner told about her own change';
  END IF;

  -- 5. Sana lets it go (unassigns herself): nobody tells her about it.
  PERFORM set_config('app.user_id', SANA, true);
  UPDATE conversations SET assigned_agent_id = NULL WHERE id = v_conv;
  IF pg_temp.n(SANA, 'conversation_unassigned') <> 0 THEN
    RAISE EXCEPTION 'Sana was told she unassigned herself';
  END IF;
  -- ...but the owner and admin hear that nobody has it now.
  IF (SELECT count(*) FROM notifications
      WHERE conversation_id = v_conv AND type = 'team_assigned' AND title = ''
        AND user_id IN (OWNER::UUID, ADMIN::UUID)) <> 2 THEN
    RAISE EXCEPTION 'Owner/admin not told the chat was unassigned';
  END IF;

  -- 6. A client sends their check-in: coach (Ravi) and owner/admin told.
  PERFORM set_config('app.user_id', '', true);
  INSERT INTO coaching_clients (id, account_id, contact_id, package_name, start_date,
                                length_weeks, end_date, coach_user_id)
  SELECT v_client, account_id, 'dddddddd-7200-4000-8000-0000000000c1', '12 week plan',
         current_date, 12, current_date + 84, RAVI::UUID
  FROM ne_ids;
  INSERT INTO checkin_submissions (account_id, client_id, week_number, due_at)
  SELECT account_id, v_client, 1, now() FROM ne_ids;
  IF pg_temp.n(RAVI, 'checkin_submitted') <> 0 THEN
    RAISE EXCEPTION 'An open check-in notified someone';
  END IF;
  UPDATE checkin_submissions SET status = 'submitted', submitted_at = now()
  WHERE client_id = v_client;
  IF pg_temp.n(RAVI, 'checkin_submitted') <> 1
     OR pg_temp.n(OWNER, 'checkin_submitted') <> 1
     OR pg_temp.n(ADMIN, 'checkin_submitted') <> 1 THEN
    RAISE EXCEPTION 'Coach/owner/admin not told about the check-in';
  END IF;
  SELECT body INTO v_body FROM notifications
  WHERE user_id = RAVI::UUID AND type = 'checkin_submitted';
  IF v_body <> 'Pooja Iyer sent their week 1 check-in' THEN
    RAISE EXCEPTION 'Unexpected check-in text: %', v_body;
  END IF;
  -- An edit of a sent check-in doesn't notify again.
  UPDATE checkin_submissions SET status = 'submitted', edited_at = now()
  WHERE client_id = v_client;
  IF pg_temp.n(RAVI, 'checkin_submitted') <> 1 THEN
    RAISE EXCEPTION 'Editing a sent check-in notified again';
  END IF;

  -- 6b. Giving Ravi the client told him and the owner/admin.
  IF pg_temp.n(RAVI, 'client_assigned') <> 1
     OR pg_temp.n(OWNER, 'client_assigned') <> 1
     OR pg_temp.n(ADMIN, 'client_assigned') <> 1 THEN
    RAISE EXCEPTION 'Coach/owner/admin not told about the new client';
  END IF;
  IF (SELECT body FROM notifications WHERE user_id = ADMIN::UUID AND type = 'client_assigned') <> 'Ravi Agent'
     OR (SELECT body FROM notifications WHERE user_id = RAVI::UUID AND type = 'client_assigned') <> '' THEN
    RAISE EXCEPTION 'Unexpected client assignment text';
  END IF;

  -- 6c. The admin gives Sana a deal (assigned_to is her profile id):
  -- Sana and the owner told, the admin who did it not.
  PERFORM set_config('app.user_id', ADMIN, true);
  INSERT INTO pipelines (id, user_id, account_id, name)
  SELECT 'dddddddd-7200-4000-8000-0000000000a1', OWNER::UUID, account_id, 'Sales' FROM ne_ids;
  INSERT INTO pipeline_stages (id, pipeline_id, name)
  VALUES ('dddddddd-7200-4000-8000-0000000000a2', 'dddddddd-7200-4000-8000-0000000000a1', 'New');
  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, contact_id, title, assigned_to)
  SELECT OWNER::UUID, account_id, 'dddddddd-7200-4000-8000-0000000000a1',
         'dddddddd-7200-4000-8000-0000000000a2', 'dddddddd-7200-4000-8000-0000000000c1',
         'Pooja 12-week plan', (SELECT id FROM profiles WHERE user_id = SANA::UUID)
  FROM ne_ids;
  IF pg_temp.n(SANA, 'deal_assigned') <> 1
     OR pg_temp.n(OWNER, 'deal_assigned') <> 1
     OR pg_temp.n(ADMIN, 'deal_assigned') <> 0
     OR pg_temp.n(VIEWER, 'deal_assigned') <> 0 THEN
    RAISE EXCEPTION 'Deal assignment: wrong people told';
  END IF;

  -- 7. Viewers are never notified.
  IF pg_temp.total(VIEWER) <> 0 THEN
    RAISE EXCEPTION 'A viewer got % notifications', pg_temp.total(VIEWER);
  END IF;
END $$;

-- 8. The Web Push tables are server-only.
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'dddddddd-7200-4000-8000-000000000001', true);
DO $$
BEGIN
  BEGIN
    PERFORM 1 FROM push_subscriptions;
    RAISE EXCEPTION 'A signed-in member could read push_subscriptions';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM 1 FROM web_push_keys;
    RAISE EXCEPTION 'A signed-in member could read web_push_keys';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

ROLLBACK;
