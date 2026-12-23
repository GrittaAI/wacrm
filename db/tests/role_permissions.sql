-- role_permissions.sql
--
-- Migration 070: what each role sees and can do, checked under
-- row-level security exactly as the app runs (role authenticated,
-- app.user_id set per transaction).
--
--   owner   everything
--   admin   everything but API keys, webhooks and WhatsApp setup;
--           manages agents and viewers only
--   agent   own chats and the contacts, deals and clients from them;
--           no broadcasts, automations or flows
--   viewer  reads chats, contacts, deals and clients; changes nothing
--
-- Plus the activity log: written by the database, readable by owners
-- (all) and admins (all but owner-only areas), never changed.
--
-- Every check runs in its own subtransaction that is rolled back, so
-- checks don't affect each other. Runs inside one transaction and
-- rolls back, so it leaves nothing behind. Any failed expectation
-- raises at the end and fails the CI job.

BEGIN;

CREATE TEMP TABLE rp_users (name TEXT PRIMARY KEY, id UUID NOT NULL);
CREATE TEMP TABLE rp_ids (name TEXT PRIMARY KEY, id UUID);
CREATE TEMP TABLE rp_fail (label TEXT, who TEXT, got INT, expected INT);
GRANT ALL ON rp_users, rp_ids, rp_fail TO authenticated;

INSERT INTO rp_users VALUES
  ('owner',  'bbbbbbbb-2222-4000-8000-000000000001'),
  ('admin',  'bbbbbbbb-2222-4000-8000-000000000002'),
  ('agent',  'bbbbbbbb-2222-4000-8000-000000000003'),
  ('agent2', 'bbbbbbbb-2222-4000-8000-000000000004'),
  ('viewer', 'bbbbbbbb-2222-4000-8000-000000000005'),
  ('admin2', 'bbbbbbbb-2222-4000-8000-000000000006');

INSERT INTO auth.users (id, email, raw_user_meta_data)
SELECT id, name || '@example.test', jsonb_build_object('full_name', initcap(name)) FROM rp_users;

-- Everyone joins the owner's account with their role.
UPDATE profiles p
SET account_id = a.id,
    account_role = CASE u.name WHEN 'admin2' THEN 'admin' WHEN 'agent2' THEN 'agent' ELSE u.name END::account_role_enum
FROM accounts a, rp_users u
WHERE a.owner_user_id = 'bbbbbbbb-2222-4000-8000-000000000001'
  AND p.user_id = u.id AND u.name <> 'owner';
DELETE FROM accounts WHERE owner_user_id IN (SELECT id FROM rp_users WHERE name <> 'owner');

INSERT INTO rp_ids SELECT 'account', id FROM accounts WHERE owner_user_id = 'bbbbbbbb-2222-4000-8000-000000000001';

-- Seed, as the platform (no RLS).
DO $$
DECLARE
  v_acct UUID := (SELECT id FROM rp_ids WHERE name = 'account');
  v_owner UUID := 'bbbbbbbb-2222-4000-8000-000000000001';
  v_agent UUID := 'bbbbbbbb-2222-4000-8000-000000000003';
  v_agent2 UUID := 'bbbbbbbb-2222-4000-8000-000000000004';
  v_a UUID; v_b UUID; v_c UUID; v_d UUID;
  v_pipe UUID; v_stage UUID; v_id UUID;
BEGIN
  -- A: chat with agent2. B: chat with agent. C: no chat, agent coaches
  -- them. D: added by agent.
  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_owner, v_acct, '+910000002001', 'A') RETURNING id INTO v_a;
  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_owner, v_acct, '+910000002002', 'B') RETURNING id INTO v_b;
  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_owner, v_acct, '+910000002003', 'C') RETURNING id INTO v_c;
  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_agent, v_acct, '+910000002004', 'D') RETURNING id INTO v_d;
  INSERT INTO rp_ids VALUES ('A', v_a), ('B', v_b), ('C', v_c), ('D', v_d);

  INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id) VALUES (v_owner, v_acct, v_a, v_agent2) RETURNING id INTO v_id;
  INSERT INTO rp_ids VALUES ('chatA', v_id);
  INSERT INTO messages (conversation_id, sender_type, content_text) VALUES (v_id, 'customer', 'hi');
  INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id) VALUES (v_owner, v_acct, v_b, v_agent) RETURNING id INTO v_id;
  INSERT INTO rp_ids VALUES ('chatB', v_id);
  INSERT INTO messages (conversation_id, sender_type, content_text) VALUES (v_id, 'customer', 'hi');

  INSERT INTO pipelines (user_id, account_id, name) VALUES (v_owner, v_acct, 'Sales') RETURNING id INTO v_pipe;
  INSERT INTO pipeline_stages (pipeline_id, name) VALUES (v_pipe, 'New') RETURNING id INTO v_stage;
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value) VALUES (v_owner, v_acct, v_a, v_pipe, v_stage, 'Deal A', 100) RETURNING id INTO v_id;
  INSERT INTO rp_ids VALUES ('dealA', v_id), ('pipeline', v_pipe), ('stage', v_stage);
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value) VALUES (v_owner, v_acct, v_b, v_pipe, v_stage, 'Deal B', 200) RETURNING id INTO v_id;
  INSERT INTO rp_ids VALUES ('dealB', v_id);

  INSERT INTO coaching_clients (account_id, contact_id, coach_user_id, package_name, start_date, length_weeks, end_date) VALUES (v_acct, v_c, v_agent, 'Plan', current_date, 12, current_date + 84) RETURNING id INTO v_id;
  INSERT INTO rp_ids VALUES ('clientC', v_id);
  INSERT INTO coaching_clients (account_id, contact_id, coach_user_id, package_name, start_date, length_weeks, end_date) VALUES (v_acct, v_a, v_agent2, 'Plan', current_date, 12, current_date + 84) RETURNING id INTO v_id;
  INSERT INTO rp_ids VALUES ('clientA', v_id);
  INSERT INTO contact_notes (contact_id, user_id, account_id, note_text) VALUES (v_a, v_owner, v_acct, 'note A');
  INSERT INTO contact_notes (contact_id, user_id, account_id, note_text) VALUES (v_b, v_owner, v_acct, 'note B');

  INSERT INTO broadcasts (user_id, account_id, name, template_name) VALUES (v_owner, v_acct, 'Promo', 't') RETURNING id INTO v_id;
  INSERT INTO rp_ids VALUES ('broadcast', v_id);
  INSERT INTO automations (user_id, account_id, name, trigger_type) VALUES (v_owner, v_acct, 'Welcome', 'new_message_received') RETURNING id INTO v_id;
  INSERT INTO rp_ids VALUES ('automation', v_id);
  INSERT INTO flows (user_id, account_id, name, trigger_type) VALUES (v_owner, v_acct, 'Flow', 'keyword') RETURNING id INTO v_id;
  INSERT INTO rp_ids VALUES ('flow', v_id);
  INSERT INTO quick_replies (user_id, account_id, title, content_text) VALUES (v_owner, v_acct, 'hi', 'Hello') RETURNING id INTO v_id;
  INSERT INTO rp_ids VALUES ('quickreply', v_id);
  INSERT INTO message_templates (user_id, account_id, name, body_text) VALUES (v_owner, v_acct, 'tmpl', 'Hello') RETURNING id INTO v_id;
  INSERT INTO rp_ids VALUES ('template', v_id);
  INSERT INTO api_keys (account_id, created_by, name, key_prefix, key_hash, scopes) VALUES (v_acct, v_owner, 'k', 'wk_', 'hash', '{}');
  INSERT INTO ai_configs (account_id, created_by, provider, model, api_key) VALUES (v_acct, v_owner, 'openai', 'gpt-4o-mini', 'enc');
  INSERT INTO webhook_endpoints (account_id, created_by, url, secret, events) VALUES (v_acct, v_owner, 'https://example.test/h', 'ENC:s', '{}');
  INSERT INTO whatsapp_config (user_id, account_id, provider, phone_number_id, status, access_token, verify_token, waha_base_url, waha_session, waha_webhook_secret) VALUES (v_owner, v_acct, 'waha', 'waha_test', 'connected', 'ENC:key', 'ENC:verify', 'http://waha.test', 'default', 'ENC:hmac');
END $$;

-- check(who, sql, expected rows): runs sql as `who` under RLS in a
-- subtransaction that is always rolled back. -1 means the database
-- refused (permission error). $acct, $A, ... in sql are replaced with
-- seeded ids.
CREATE OR REPLACE FUNCTION pg_temp.rp_check(p_who TEXT, p_sql TEXT, p_expect INT, p_label TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  v_sql TEXT := p_sql;
  v_got INT;
  r RECORD;
BEGIN
  FOR r IN SELECT name, id FROM rp_ids ORDER BY length(name) DESC LOOP
    v_sql := replace(v_sql, '$' || r.name, quote_literal(r.id::text));
  END LOOP;
  FOR r IN SELECT name, id FROM rp_users ORDER BY length(name) DESC LOOP
    v_sql := replace(v_sql, '@' || r.name, quote_literal(r.id::text));
  END LOOP;

  BEGIN
    PERFORM set_config('app.user_id', (SELECT id::text FROM rp_users WHERE name = p_who), true);
    PERFORM set_config('role', 'authenticated', true);
    EXECUTE v_sql;
    GET DIAGNOSTICS v_got = ROW_COUNT;
    RAISE EXCEPTION 'rp:%', v_got USING ERRCODE = 'P0099';
  EXCEPTION
    WHEN SQLSTATE 'P0099' THEN
      v_got := substring(SQLERRM FROM 4)::int;
    WHEN insufficient_privilege OR check_violation OR raise_exception OR invalid_parameter_value THEN
      v_got := -1;
  END;
  PERFORM set_config('role', 'none', true);

  IF v_got IS DISTINCT FROM p_expect THEN
    INSERT INTO rp_fail VALUES (p_label, p_who, v_got, p_expect);
  END IF;
END;
$$;

-- rp(label, sql, owner, admin, agent, viewer)
CREATE OR REPLACE FUNCTION pg_temp.rp(p_label TEXT, p_sql TEXT, p_owner INT, p_admin INT, p_agent INT, p_viewer INT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM pg_temp.rp_check('owner',  p_sql, p_owner,  p_label);
  PERFORM pg_temp.rp_check('admin',  p_sql, p_admin,  p_label);
  PERFORM pg_temp.rp_check('agent',  p_sql, p_agent,  p_label);
  PERFORM pg_temp.rp_check('viewer', p_sql, p_viewer, p_label);
END;
$$;

--                    label                                  sql                                                                                       owner admin agent viewer
-- Chats
SELECT pg_temp.rp('see chats',                     'SELECT 1 FROM conversations WHERE account_id = $account',                                           2, 2, 1, 2);
SELECT pg_temp.rp('read messages',                 'SELECT 1 FROM messages',                                                                           2, 2, 1, 2);
SELECT pg_temp.rp('reply in a chat',               'INSERT INTO messages (conversation_id, sender_type, content_text) VALUES ($chatB, ''agent'', ''x'')', 1, 1, 1, -1);
SELECT pg_temp.rp('close another agent''s chat',   'UPDATE conversations SET status = ''closed'' WHERE id = $chatA',                                   1, 1, 0, 0);
SELECT pg_temp.rp('delete own chat',               'DELETE FROM conversations WHERE id = $chatB',                                                      1, 1, 0, 0);

-- Contacts: agents see B (their chat), C (they coach), D (they added)
SELECT pg_temp.rp('see contacts',                  'SELECT 1 FROM contacts WHERE account_id = $account',                                               4, 4, 3, 4);
SELECT pg_temp.rp('see contact A',                 'SELECT 1 FROM contacts WHERE id = $A',                                                             1, 1, 0, 1);
SELECT pg_temp.rp('edit own contact',              'UPDATE contacts SET name = ''x'' WHERE id = $B',                                                   1, 1, 1, 0);
SELECT pg_temp.rp('edit someone else''s contact',  'UPDATE contacts SET name = ''x'' WHERE id = $A',                                                   1, 1, 0, 0);
SELECT pg_temp.rp('add a contact as yourself',     'INSERT INTO contacts (user_id, account_id, phone) SELECT user_id, account_id, ''+910000002099'' FROM profiles WHERE user_id = auth.uid()', 1, 1, 1, -1);
SELECT pg_temp.rp('add a contact in another name', 'INSERT INTO contacts (user_id, account_id, phone) VALUES (@owner, $account, ''+910000002098'')',   1, 1, -1, -1);
SELECT pg_temp.rp('delete a contact',              'DELETE FROM contacts WHERE id = $B',                                                               1, 1, 0, 0);
SELECT pg_temp.rp('see notes',                     'SELECT 1 FROM contact_notes WHERE account_id = $account',                                          2, 2, 1, 2);
SELECT pg_temp.rp('add a note to contact A',       'INSERT INTO contact_notes (contact_id, user_id, account_id, note_text) VALUES ($A, auth.uid(), $account, ''n'')', 1, 1, -1, -1);

-- Deals: agents see the deal on their contact B
SELECT pg_temp.rp('see deals',                     'SELECT 1 FROM deals WHERE account_id = $account',                                                  2, 2, 1, 2);
SELECT pg_temp.rp('move own deal',                 'UPDATE deals SET value = 1 WHERE id = $dealB',                                                     1, 1, 1, 0);
SELECT pg_temp.rp('move someone else''s deal',     'UPDATE deals SET value = 1 WHERE id = $dealA',                                                     1, 1, 0, 0);
SELECT pg_temp.rp('point own deal at contact A',   'UPDATE deals SET contact_id = $A WHERE id = $dealB',                                               1, 1, -1, 0);
SELECT pg_temp.rp('delete a deal',                 'DELETE FROM deals WHERE id = $dealB',                                                              1, 1, 0, 0);

-- Coaching
SELECT pg_temp.rp('see clients',                   'SELECT 1 FROM coaching_clients WHERE account_id = $account',                                       2, 2, 1, 2);
-- An agent can't move the client they coach onto a contact they don't have.
SELECT pg_temp.rp_check('agent', 'UPDATE coaching_clients SET contact_id = $A WHERE id = $clientC', -1, 'move own client to contact A');
SELECT pg_temp.rp('edit someone else''s client',   'UPDATE coaching_clients SET goal = ''x'' WHERE id = $clientA',                                     1, 1, 0, 0);

-- Marketing: hidden from agents and viewers
SELECT pg_temp.rp('see broadcasts',                'SELECT 1 FROM broadcasts WHERE account_id = $account',                                             1, 1, 0, 0);
SELECT pg_temp.rp('create a broadcast',            'INSERT INTO broadcasts (user_id, account_id, name, template_name) VALUES (auth.uid(), $account, ''b'', ''t'')', 1, 1, -1, -1);
SELECT pg_temp.rp('see automations',               'SELECT 1 FROM automations WHERE account_id = $account',                                            1, 1, 0, 0);
SELECT pg_temp.rp('turn an automation on or off',  'UPDATE automations SET is_active = NOT is_active WHERE id = $automation',                         1, 1, 0, 0);
SELECT pg_temp.rp('see flows',                     'SELECT 1 FROM flows WHERE account_id = $account',                                                  1, 1, 0, 0);

-- Templates and quick replies: agents read to use in chats
SELECT pg_temp.rp('read templates',                'SELECT 1 FROM message_templates WHERE account_id = $account',                                      1, 1, 1, 0);
SELECT pg_temp.rp('read quick replies',            'SELECT 1 FROM quick_replies WHERE account_id = $account',                                          1, 1, 1, 0);
SELECT pg_temp.rp('edit a quick reply',            'UPDATE quick_replies SET content_text = ''x'' WHERE id = $quickreply',                            1, 1, 0, 0);

-- Owner-only
SELECT pg_temp.rp('see API keys',                  'SELECT 1 FROM api_keys WHERE account_id = $account',                                               1, 0, 0, 0);
SELECT pg_temp.rp('see webhooks',                  'SELECT 1 FROM webhook_endpoints WHERE account_id = $account',                                      1, 0, 0, 0);
SELECT pg_temp.rp('change the AI key',             'UPDATE ai_configs SET api_key = ''other'' WHERE account_id = $account',                           1, -1, 0, 0);
SELECT pg_temp.rp('change the AI provider',        'UPDATE ai_configs SET provider = ''anthropic'' WHERE account_id = $account',                      1, -1, 0, 0);
SELECT pg_temp.rp('change the AI model',           'UPDATE ai_configs SET model = ''gpt-4o'' WHERE account_id = $account',                            1, 1, 0, 0);
SELECT pg_temp.rp('change WhatsApp setup',         'UPDATE whatsapp_config SET status = ''disconnected'' WHERE account_id = $account',                 1, 0, 0, 0);

-- Team
SELECT pg_temp.rp('invite an admin',               'INSERT INTO account_invitations (account_id, token_hash, role, expires_at) VALUES ($account, ''h1'', ''admin'', now() + interval ''1 day'')', 1, -1, -1, -1);
SELECT pg_temp.rp('invite an agent',               'INSERT INTO account_invitations (account_id, token_hash, role, expires_at) VALUES ($account, ''h2'', ''agent'', now() + interval ''1 day'')', 1, 1, -1, -1);
SELECT pg_temp.rp('make the other admin an agent', 'SELECT set_member_role(@admin2, ''agent'')',                                                       1, -1, -1, -1);
SELECT pg_temp.rp('make agent2 a viewer',          'SELECT set_member_role(@agent2, ''viewer'')',                                                      1, 1, -1, -1);
SELECT pg_temp.rp('promote agent2 to admin',       'SELECT set_member_role(@agent2, ''admin'')',                                                       1, -1, -1, -1);
SELECT pg_temp.rp('remove the other admin',        'SELECT remove_account_member(@admin2)',                                                            1, -1, -1, -1);
SELECT pg_temp.rp('remove agent2',                 'SELECT remove_account_member(@agent2)',                                                            1, 1, -1, -1);

-- The browser-side lease check must refuse agents and viewers: run it
-- again and look at what it returned, not just that it ran.
SELECT pg_temp.rp('lease returned for agent',      'SELECT 1 WHERE acquire_broadcast_delivery_lease($broadcast) IS NOT NULL',                         1, 1, 0, 0);

-- Activity log -------------------------------------------------------
-- Owner changes the WhatsApp setup (owner-only area) and the admin
-- edits a contact; both are logged by the database.
DO $$
BEGIN
  PERFORM set_config('app.user_id', 'bbbbbbbb-2222-4000-8000-000000000001', true);
  PERFORM set_config('role', 'authenticated', true);
  UPDATE whatsapp_config SET status = 'disconnected' WHERE account_id = (SELECT id FROM rp_ids WHERE name = 'account');
  PERFORM set_config('app.user_id', 'bbbbbbbb-2222-4000-8000-000000000002', true);
  UPDATE contacts SET email = 'a@example.test' WHERE id = (SELECT id FROM rp_ids WHERE name = 'A');
  PERFORM set_config('role', 'none', true);
END $$;

DO $$
DECLARE
  v_entry RECORD;
BEGIN
  SELECT * INTO v_entry FROM audit_log
  WHERE record_table = 'contacts' AND action = 'update'
    AND record_id = (SELECT id::text FROM rp_ids WHERE name = 'A');
  IF v_entry IS NULL THEN
    RAISE EXCEPTION 'contact edit was not logged';
  END IF;
  IF v_entry.actor_user_id <> 'bbbbbbbb-2222-4000-8000-000000000002' OR v_entry.actor_role <> 'admin' THEN
    RAISE EXCEPTION 'contact edit logged with the wrong person or role: % %', v_entry.actor_user_id, v_entry.actor_role;
  END IF;
  IF v_entry.changes -> 'email' <> '[null, "a@example.test"]'::jsonb THEN
    RAISE EXCEPTION 'contact edit logged wrong change: %', v_entry.changes;
  END IF;
  IF v_entry.changes ? 'updated_at' THEN
    RAISE EXCEPTION 'updated_at should not be logged';
  END IF;

  -- WhatsApp secrets never appear in the log.
  IF EXISTS (SELECT 1 FROM audit_log WHERE changes::text LIKE '%ENC:%') THEN
    RAISE EXCEPTION 'a secret value reached the activity log';
  END IF;
END $$;

SELECT pg_temp.rp('read the activity log',         'SELECT 1 FROM audit_log WHERE record_table = ''contacts'' AND action = ''update''',               1, 1, 0, 0);
SELECT pg_temp.rp('read owner-only log entries',   'SELECT 1 FROM audit_log WHERE record_table = ''whatsapp_config'' AND action = ''update''',               1, 0, 0, 0);
SELECT pg_temp.rp('change a log entry',            'UPDATE audit_log SET action = ''x''',                                                              -1, -1, -1, -1);
SELECT pg_temp.rp('delete log entries',            'DELETE FROM audit_log',                                                                            -1, -1, -1, -1);
SELECT pg_temp.rp('write a fake log entry',        'INSERT INTO audit_log (account_id, action, category) VALUES ($account, ''x'', ''x'')',            -1, -1, -1, -1);

-- Even the platform can't edit an entry.
DO $$
BEGIN
  BEGIN
    UPDATE audit_log SET action = 'tampered';
    RAISE EXCEPTION 'audit_log UPDATE was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    TRUNCATE audit_log;
    RAISE EXCEPTION 'audit_log TRUNCATE was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

-- The deleted chat from the table above was rolled back; delete one for
-- real as the owner and check the log has it.
DO $$
DECLARE
  v_acct UUID := (SELECT id FROM rp_ids WHERE name = 'account');
  v_conv UUID;
BEGIN
  INSERT INTO conversations (user_id, account_id, contact_id)
  VALUES ('bbbbbbbb-2222-4000-8000-000000000001', v_acct, (SELECT id FROM rp_ids WHERE name = 'D'))
  RETURNING id INTO v_conv;
  PERFORM set_config('app.user_id', 'bbbbbbbb-2222-4000-8000-000000000001', true);
  PERFORM set_config('role', 'authenticated', true);
  DELETE FROM conversations WHERE id = v_conv;
  PERFORM set_config('role', 'none', true);
  IF NOT EXISTS (SELECT 1 FROM audit_log WHERE category = 'chats' AND action = 'delete' AND record_id = v_conv::text) THEN
    RAISE EXCEPTION 'a deleted chat was not logged';
  END IF;
END $$;

SELECT pg_temp.rp('archive (remove) old entries',  'SELECT archive_audit_log_delete($account, now() - interval ''13 months'', 9000000000)',       -1, -1, -1, -1);

-- The archive job removes only entries older than 12 months, and only
-- through archive_audit_log_delete.
DO $$
DECLARE
  v_acct UUID := (SELECT id FROM rp_ids WHERE name = 'account');
  v_old BIGINT;
  v_recent BIGINT;
  v_n INTEGER;
BEGIN
  INSERT INTO audit_log (account_id, occurred_at, action, category)
  VALUES (v_acct, now() - interval '2 years', 'update', 'contacts') RETURNING id INTO v_old;
  SELECT max(id) INTO v_recent FROM audit_log WHERE account_id = v_acct;
  BEGIN
    DELETE FROM audit_log WHERE id = v_old;
    RAISE EXCEPTION 'a plain DELETE of an old entry was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM archive_audit_log_delete(v_acct, now() - interval '1 month', v_recent);
    RAISE EXCEPTION 'archive accepted a cutoff under 12 months';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  v_n := archive_audit_log_delete(v_acct, now() - interval '12 months 1 day', v_recent);
  IF v_n <> 1 OR EXISTS (SELECT 1 FROM audit_log WHERE id = v_old) THEN
    RAISE EXCEPTION 'archive removed % entries, expected exactly the old one', v_n;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM audit_log WHERE account_id = v_acct AND id <> v_old) THEN
    RAISE EXCEPTION 'archive removed recent entries';
  END IF;
  IF COALESCE(current_setting('app.audit_archive', true), '') = 'on' THEN
    RAISE EXCEPTION 'archive left deletes switched on';
  END IF;
END $$;

-- Dashboard numbers ---------------------------------------------------
DO $$
DECLARE
  v JSONB;
BEGIN
  PERFORM set_config('app.user_id', 'bbbbbbbb-2222-4000-8000-000000000003', true);
  PERFORM set_config('role', 'authenticated', true);
  v := dashboard_overview(7, 'UTC');
  PERFORM set_config('role', 'none', true);
  IF v -> 'campaigns' <> 'null'::jsonb THEN
    RAISE EXCEPTION 'agent dashboard shows broadcast numbers: %', v -> 'campaigns';
  END IF;
  IF (v #>> '{pipeline,stages,0,dealCount}')::int <> 1 THEN
    -- Deal B is the owner's on the agent's contact. Since 071 the
    -- dashboard counts the deals the agent can open in Pipelines, so B
    -- counts.
    RAISE EXCEPTION 'agent dashboard counts % deals, expected 1', v #>> '{pipeline,stages,0,dealCount}';
  END IF;

  PERFORM set_config('app.user_id', 'bbbbbbbb-2222-4000-8000-000000000005', true);
  PERFORM set_config('role', 'authenticated', true);
  v := dashboard_overview(7, 'UTC');
  PERFORM set_config('role', 'none', true);
  IF v -> 'campaigns' <> 'null'::jsonb THEN
    RAISE EXCEPTION 'viewer dashboard shows broadcast numbers';
  END IF;
  IF (v #>> '{pipeline,stages,0,dealCount}')::int <> 2 THEN
    RAISE EXCEPTION 'viewer dashboard counts % deals, expected 2', v #>> '{pipeline,stages,0,dealCount}';
  END IF;

  PERFORM set_config('app.user_id', 'bbbbbbbb-2222-4000-8000-000000000001', true);
  PERFORM set_config('role', 'authenticated', true);
  v := dashboard_overview(7, 'UTC');
  PERFORM set_config('role', 'none', true);
  IF v -> 'campaigns' IS NULL OR v -> 'campaigns' = 'null'::jsonb THEN
    RAISE EXCEPTION 'owner dashboard lost the broadcast numbers';
  END IF;
END $$;

-- Report ---------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
  v_msg TEXT := '';
BEGIN
  FOR r IN SELECT * FROM rp_fail ORDER BY label, who LOOP
    v_msg := v_msg || format(E'\n  %s as %s: got %s, expected %s', r.label, r.who, r.got, r.expected);
  END LOOP;
  IF v_msg <> '' THEN
    RAISE EXCEPTION 'role permissions failed:%', v_msg;
  END IF;
  RAISE NOTICE 'role permissions: passed';
END $$;

ROLLBACK;
