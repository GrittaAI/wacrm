-- agent_conversation_scope.sql
--
-- Migration 065: inside one account, an agent sees and works only the
-- conversations assigned to them; the owner (and admins) see them all.
--
-- Runs inside one transaction and rolls back, so it leaves nothing
-- behind. Any failed expectation raises and fails the CI job.

BEGIN;

-- An owner and two agents, all in the owner's account.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('aaaaaaaa-1111-4000-8000-000000000001', 'owner@example.test',   '{"full_name":"Owner"}'),
  ('aaaaaaaa-1111-4000-8000-000000000002', 'agent-1@example.test', '{"full_name":"Agent 1"}'),
  ('aaaaaaaa-1111-4000-8000-000000000003', 'agent-2@example.test', '{"full_name":"Agent 2"}');

-- Move both agents into the owner's account, as redeem_invitation does.
UPDATE profiles p
SET account_id = a.id, account_role = 'agent'
FROM accounts a
WHERE a.owner_user_id = 'aaaaaaaa-1111-4000-8000-000000000001'
  AND p.user_id IN ('aaaaaaaa-1111-4000-8000-000000000002',
                    'aaaaaaaa-1111-4000-8000-000000000003');
DELETE FROM accounts
WHERE owner_user_id IN ('aaaaaaaa-1111-4000-8000-000000000002',
                        'aaaaaaaa-1111-4000-8000-000000000003');

-- Four clients, one conversation each: assigned to agent 1, to agent 2,
-- unassigned, and one with no thread yet.
INSERT INTO contacts (user_id, account_id, phone, name)
SELECT a.owner_user_id, a.id, v.phone, v.name
FROM accounts a
CROSS JOIN (VALUES
  ('+910000001001', 'Client 1'),
  ('+910000001002', 'Client 2'),
  ('+910000001003', 'Client 3'),
  ('+910000001004', 'Client 4')
) AS v(phone, name)
WHERE a.owner_user_id = 'aaaaaaaa-1111-4000-8000-000000000001';

INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id)
SELECT c.user_id, c.account_id, c.id,
       CASE c.name
         WHEN 'Client 1' THEN 'aaaaaaaa-1111-4000-8000-000000000002'::uuid
         WHEN 'Client 2' THEN 'aaaaaaaa-1111-4000-8000-000000000003'::uuid
       END
FROM contacts c
WHERE c.name IN ('Client 1', 'Client 2', 'Client 3');

INSERT INTO messages (conversation_id, sender_type, content_text)
SELECT id, 'customer', 'hello' FROM conversations;

SET LOCAL ROLE authenticated;

-- ---- Agent 1 ------------------------------------------------------
SELECT set_config('app.user_id', 'aaaaaaaa-1111-4000-8000-000000000002', true);

DO $$
DECLARE
  v_n INT;
  v_other UUID;
  v_new UUID;
BEGIN
  SELECT count(*) INTO v_n FROM conversations;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Agent 1 sees % conversations, expected 1 (their own)', v_n;
  END IF;
  SELECT count(*) INTO v_n FROM messages;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Agent 1 sees % messages, expected 1', v_n;
  END IF;

  -- Can't touch agent 2's thread (invisible, so 0 rows).
  SELECT id INTO v_other FROM conversations
  WHERE assigned_agent_id = 'aaaaaaaa-1111-4000-8000-000000000003';
  IF v_other IS NOT NULL THEN
    RAISE EXCEPTION 'Agent 1 can read agent 2''s conversation';
  END IF;
  UPDATE conversations SET status = 'closed'
  WHERE assigned_agent_id IS DISTINCT FROM 'aaaaaaaa-1111-4000-8000-000000000002';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'Agent 1 updated % conversations not assigned to them', v_n;
  END IF;

  -- Can work their own thread.
  UPDATE conversations SET status = 'pending';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Agent 1 could not update their own conversation';
  END IF;

  -- Can't hand it to agent 2 (would lose it): admins assign.
  BEGIN
    UPDATE conversations
    SET assigned_agent_id = 'aaaaaaaa-1111-4000-8000-000000000003';
    RAISE EXCEPTION 'Agent 1 reassigned their conversation';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  -- Starting a thread with a new client assigns it to them. Since 070
  -- agents see only contacts from their own chats (or that they added),
  -- so the agent adds the client first.
  INSERT INTO contacts (user_id, account_id, phone, name)
  SELECT 'aaaaaaaa-1111-4000-8000-000000000002', p.account_id, '+910000001005', 'Client 5'
  FROM profiles p WHERE p.user_id = 'aaaaaaaa-1111-4000-8000-000000000002';
  INSERT INTO conversations (user_id, account_id, contact_id)
  SELECT c.user_id, c.account_id, c.id FROM contacts c WHERE c.name = 'Client 5'
  RETURNING id INTO v_new;
  IF NOT EXISTS (
    SELECT 1 FROM conversations
    WHERE id = v_new AND assigned_agent_id = 'aaaaaaaa-1111-4000-8000-000000000002'
  ) THEN
    RAISE EXCEPTION 'Agent 1''s new conversation was not assigned to them';
  END IF;

  -- Dashboard: only their own conversations count.
  SELECT (dashboard_overview(7, 'UTC') -> 'attention' ->> 'waiting')::int INTO v_n;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Agent 1''s dashboard shows % waiting conversations, expected 1', v_n;
  END IF;
END $$;

-- ---- Owner --------------------------------------------------------
SELECT set_config('app.user_id', 'aaaaaaaa-1111-4000-8000-000000000001', true);

DO $$
DECLARE
  v_n INT;
BEGIN
  SELECT count(*) INTO v_n FROM conversations;
  IF v_n <> 4 THEN
    RAISE EXCEPTION 'Owner sees % conversations, expected 4', v_n;
  END IF;
  SELECT count(*) INTO v_n FROM messages;
  IF v_n <> 3 THEN
    RAISE EXCEPTION 'Owner sees % messages, expected 3', v_n;
  END IF;
  SELECT (dashboard_overview(7, 'UTC') -> 'attention' ->> 'waiting')::int INTO v_n;
  IF v_n <> 3 THEN
    RAISE EXCEPTION 'Owner''s dashboard shows % waiting conversations, expected 3', v_n;
  END IF;

  -- The owner can reassign.
  UPDATE conversations
  SET assigned_agent_id = 'aaaaaaaa-1111-4000-8000-000000000003'
  WHERE assigned_agent_id IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Owner could not assign the unassigned conversation';
  END IF;
END $$;

ROLLBACK;
