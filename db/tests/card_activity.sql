-- card_activity.sql
--
-- Migration 078: every card's activity history (card_activity).
--
--   - what the history holds, newest first: the card created from a
--     WhatsApp enquiry (no person: "System", the chat on the entry), a
--     stage move made by dragging (move_deal) with both stages named,
--     the value edited (before -> after), won, reopened, the contact's
--     note added / edited / deleted, a tag added by a person and one by
--     an automation (actor_kind / actor_label), the contact's name
--     changed, the person made a coaching client; a move inside a stage
--     (076's 'reorder') is left out; a change only to a field the card
--     doesn't show (closed_at) is left out
--   - WhatsApp: one line per chat per day, in the caller's time zone
--     (two messages either side of midnight in India are two days, one
--     UTC day), with the counts in / out and who wrote the last reply
--     (a person by name, or the AI)
--   - filters: Stage moves, Edits, Notes, Calls (none yet), Messages;
--     an unknown filter is refused
--   - pagination: pages of 3 walk the whole history once, in order,
--     including entries made in the same instant (key tiebreak)
--   - who sees it: owner, admin and viewer see everything; an agent
--     whose chat it is sees everything; an agent who opens the card
--     because they made it (deals_select's user_id branch) sees the
--     card and its contact's entries but not a chat that isn't theirs;
--     an agent who can't open the card, someone from another account
--     and a signed-out caller get nothing ("Card not found" /
--     no EXECUTE); for every person and every card, card_activity opens
--     exactly when deals_select shows the card (can_view_deal_row
--     mirrors the policy; since 079 both compare assigned_to with the
--     caller's profile id)
--   - entries can't be changed or deleted, by the app or by anyone
--   - tags removed because the contact or the tag was deleted write
--     nothing; a person's change never takes an automation's label
--   - an agent's contact check finds a contact's cards by index
--     (deals_contact_idx), not by scanning every card
--   - deleting a contact whose notification was touched earlier in the
--     same transaction works whatever order Postgres runs the cascades
--     in (notifications_conversation_id_fkey checked at commit)
--   - names in `extra` come from the card's account only (another
--     account's stage id names nothing); a coaching client moved off
--     the card's contact to one the agent doesn't have leaves the
--     agent's history, while it exists and once deleted
--
-- Runs as the app does (role authenticated, app.user_id set), inside
-- one transaction that rolls back. Run from the repo root:
--   psql -v ON_ERROR_STOP=1 -q -f db/tests/card_activity.sql

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('ffffffff-7800-4000-8000-000000000001', 'ca-owner@example.test',    '{"full_name":"Asha Owner"}'),
  ('ffffffff-7800-4000-8000-000000000002', 'ca-admin@example.test',    '{"full_name":"Priya Admin"}'),
  ('ffffffff-7800-4000-8000-000000000003', 'ca-agent@example.test',    '{"full_name":"Ritu Agent"}'),
  ('ffffffff-7800-4000-8000-000000000004', 'ca-viewer@example.test',   '{"full_name":"Vik Viewer"}'),
  ('ffffffff-7800-4000-8000-000000000005', 'ca-outsider@example.test', '{"full_name":"Olga Outsider"}'),
  ('ffffffff-7800-4000-8000-000000000006', 'ca-maker@example.test',    '{"full_name":"Mo Maker"}'),
  ('ffffffff-7800-4000-8000-000000000007', 'ca-other@example.test',    '{"full_name":"Neel Nobody"}');

UPDATE profiles p
SET account_id = a.id,
    account_role = CASE p.user_id
      WHEN 'ffffffff-7800-4000-8000-000000000002' THEN 'admin'::account_role_enum
      WHEN 'ffffffff-7800-4000-8000-000000000004' THEN 'viewer'::account_role_enum
      ELSE 'agent'::account_role_enum
    END
FROM accounts a
WHERE a.owner_user_id = 'ffffffff-7800-4000-8000-000000000001'
  AND p.user_id IN ('ffffffff-7800-4000-8000-000000000002', 'ffffffff-7800-4000-8000-000000000003',
                    'ffffffff-7800-4000-8000-000000000004', 'ffffffff-7800-4000-8000-000000000006',
                    'ffffffff-7800-4000-8000-000000000007');
DELETE FROM accounts WHERE owner_user_id IN ('ffffffff-7800-4000-8000-000000000002', 'ffffffff-7800-4000-8000-000000000003',
                                             'ffffffff-7800-4000-8000-000000000004', 'ffffffff-7800-4000-8000-000000000006',
                                             'ffffffff-7800-4000-8000-000000000007');

CREATE TEMP TABLE ca_ids (name TEXT PRIMARY KEY, id UUID);
GRANT ALL ON ca_ids TO authenticated;

CREATE OR REPLACE FUNCTION pg_temp.id(p_name TEXT) RETURNS UUID
LANGUAGE sql AS $$ SELECT id FROM ca_ids WHERE name = p_name $$;

CREATE OR REPLACE FUNCTION pg_temp.expect(p_label TEXT, p_got TEXT, p_want TEXT) RETURNS VOID
LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    RAISE EXCEPTION '%: got %, expected %', p_label, p_got, p_want;
  END IF;
END $$;

-- One line per history row: "<record_table>:<action>[kinds]", newest first.
CREATE OR REPLACE FUNCTION pg_temp.history(p_deal UUID, p_filter TEXT DEFAULT 'all', p_tz TEXT DEFAULT 'Asia/Kolkata')
RETURNS TEXT
LANGUAGE sql AS $$
  SELECT coalesce(string_agg(h.record_table || ':' || h.action || '[' || array_to_string(h.kinds, ',') || ']', ' | '
                             ORDER BY h.occurred_at DESC, h.entry_key DESC), '')
  FROM card_activity(p_deal, p_filter, NULL, NULL, 100, p_tz) h;
$$;

-- The lines of a query's plan.
CREATE OR REPLACE FUNCTION pg_temp.plan_lines(p_sql TEXT) RETURNS SETOF TEXT
LANGUAGE plpgsql AS $$
DECLARE
  l TEXT;
BEGIN
  FOR l IN EXECUTE 'EXPLAIN (FORMAT TEXT) ' || p_sql LOOP
    RETURN NEXT l;
  END LOOP;
END $$;

-- Signs in as a member of the test account by name.
CREATE OR REPLACE FUNCTION pg_temp.who(p_n INT) RETURNS TEXT
LANGUAGE sql AS $$ SELECT 'ffffffff-7800-4000-8000-00000000000' || p_n $$;

-- ------------------------------------------------------------
-- Setup as postgres. The account, its Opportunity board and a
-- second board; Karan's chat is the agent's (Ritu); Meera's card was
-- made by Mo (an agent) but her contact isn't Mo's.
-- ------------------------------------------------------------
DO $$
DECLARE
  v_acct UUID := (SELECT id FROM accounts WHERE owner_user_id = 'ffffffff-7800-4000-8000-000000000001');
  v_other UUID := (SELECT id FROM accounts WHERE owner_user_id = 'ffffffff-7800-4000-8000-000000000005');
  v_owner UUID := 'ffffffff-7800-4000-8000-000000000001';
  v_opp UUID;
  v_board UUID;
  v_stage UUID;
  v_karan UUID;
  v_meera UUID;
  v_conv UUID;
  v_deal UUID;
  v_tag UUID;
BEGIN
  IF v_acct IS NULL OR v_other IS NULL THEN
    RAISE EXCEPTION 'signup did not create the test accounts';
  END IF;
  INSERT INTO ca_ids VALUES ('acct', v_acct), ('other_acct', v_other);

  v_opp := ensure_enquiries_pipeline(v_acct);
  INSERT INTO ca_ids VALUES ('opp', v_opp);
  INSERT INTO ca_ids SELECT 'opp_' || stage_key, id FROM pipeline_stages WHERE pipeline_id = v_opp;

  INSERT INTO pipelines (user_id, account_id, name) VALUES (v_owner, v_acct, 'Renewals') RETURNING id INTO v_board;
  INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES (v_board, 'Due soon', 0) RETURNING id INTO v_stage;
  INSERT INTO ca_ids VALUES ('renewals', v_board), ('due', v_stage);

  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_owner, v_acct, '+919800078001', 'Karan Mehta') RETURNING id INTO v_karan;
  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_owner, v_acct, '+919800078002', 'Meera Iyer') RETURNING id INTO v_meera;
  INSERT INTO ca_ids VALUES ('karan', v_karan), ('meera', v_meera);

  INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id)
    VALUES (v_owner, v_acct, v_karan, 'ffffffff-7800-4000-8000-000000000003') RETURNING id INTO v_conv;
  INSERT INTO ca_ids VALUES ('karan_chat', v_conv);

  INSERT INTO tags (user_id, account_id, name) VALUES (v_owner, v_acct, 'Hot lead') RETURNING id INTO v_tag;
  INSERT INTO ca_ids VALUES ('hot', v_tag);
  INSERT INTO tags (user_id, account_id, name) VALUES (v_owner, v_acct, 'Wants 8-week plan') RETURNING id INTO v_tag;
  INSERT INTO ca_ids VALUES ('plan', v_tag);
  INSERT INTO tags (user_id, account_id, name) VALUES (v_owner, v_acct, 'Doomed tag') RETURNING id INTO v_tag;
  INSERT INTO ca_ids VALUES ('doomed', v_tag);

  -- Karan's card, made the way a WhatsApp enquiry makes it (no person).
  PERFORM set_config('app.user_id', '', true);
  v_deal := open_enquiry_for_contact(v_acct, v_karan, v_conv);
  IF v_deal IS NULL THEN
    RAISE EXCEPTION 'open_enquiry_for_contact made no card';
  END IF;
  INSERT INTO ca_ids VALUES ('karan_card', v_deal);

  -- A second card in New, so a move inside the stage has a neighbour.
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title)
    VALUES (v_owner, v_acct, v_meera, v_opp, pg_temp.id('opp_new'), 'Meera enquiry') RETURNING id INTO v_deal;
  INSERT INTO ca_ids VALUES ('meera_enquiry', v_deal);

  -- Meera's renewal, made by Mo (an agent); Meera isn't Mo's contact.
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, currency)
    VALUES ('ffffffff-7800-4000-8000-000000000006', v_acct, v_meera, v_board, v_stage, 'Meera renewal', 4999, 'INR')
    RETURNING id INTO v_deal;
  INSERT INTO ca_ids VALUES ('meera_renewal', v_deal);
END $$;

-- ------------------------------------------------------------
-- 1. What happens to Karan's card.
-- ------------------------------------------------------------

-- The owner drags it inside New (a reorder: hidden), then to Replied.
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000001', true);
SELECT move_deal(pg_temp.id('karan_card'), pg_temp.id('opp_new'), pg_temp.id('meera_enquiry'), NULL, NULL);
SELECT move_deal(pg_temp.id('karan_card'), pg_temp.id('opp_replied'), NULL, NULL, NULL);
-- The value, as the deal form saves it.
UPDATE deals SET value = 5000, currency = 'INR' WHERE id = pg_temp.id('karan_card');
UPDATE deals SET value = 8000 WHERE id = pg_temp.id('karan_card');
-- A note on the contact: added, edited, and a second one deleted.
INSERT INTO contact_notes (contact_id, user_id, account_id, note_text)
  VALUES (pg_temp.id('karan'), 'ffffffff-7800-4000-8000-000000000001', pg_temp.id('acct'), 'Wants to start after New Year');
UPDATE contact_notes SET note_text = 'Wants to start after New Year. Asked about the 8-week plan.'
  WHERE contact_id = pg_temp.id('karan');
INSERT INTO contact_notes (contact_id, user_id, account_id, note_text)
  VALUES (pg_temp.id('karan'), 'ffffffff-7800-4000-8000-000000000001', pg_temp.id('acct'), 'Typo note');
DELETE FROM contact_notes WHERE note_text = 'Typo note';
-- A tag added by the owner.
INSERT INTO contact_tags (contact_id, tag_id) VALUES (pg_temp.id('karan'), pg_temp.id('hot'));
-- Nothing an automation might have left set may stick to a person's change.
SELECT set_config('app.actor_kind', 'automation', true), set_config('app.actor_label', 'Should not show', true);
UPDATE contacts SET name = 'Karan M.' WHERE id = pg_temp.id('karan');
SELECT set_config('app.actor_kind', '', true), set_config('app.actor_label', '', true);
RESET ROLE;

-- An automation tags Karan (server code, no person, with its name set).
SELECT set_config('app.user_id', '', true);
SELECT set_config('app.actor_kind', 'automation', true), set_config('app.actor_label', 'Welcome flow', true);
INSERT INTO contact_tags (contact_id, tag_id) VALUES (pg_temp.id('karan'), pg_temp.id('plan'));
INSERT INTO contact_tags (contact_id, tag_id) VALUES (pg_temp.id('karan'), pg_temp.id('doomed'));
SELECT set_config('app.actor_kind', '', true), set_config('app.actor_label', '', true);
-- Deleting a tag takes it off Karan: no "tag removed" entry for that.
DELETE FROM tags WHERE id = pg_temp.id('doomed');

-- The admin marks it Won, then reopens it, then makes Karan a client.
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000002', true);
SELECT move_deal(pg_temp.id('karan_card'), pg_temp.id('opp_won'), NULL, NULL, NULL);
SELECT move_deal(pg_temp.id('karan_card'), pg_temp.id('opp_replied'), NULL, NULL, NULL);
INSERT INTO coaching_clients (account_id, contact_id, package_name, start_date, length_weeks, end_date, deal_id, created_by_user_id)
  VALUES (pg_temp.id('acct'), pg_temp.id('karan'), '8-week plan', current_date, 8, current_date + 56, pg_temp.id('karan_card'),
          'ffffffff-7800-4000-8000-000000000002');
RESET ROLE;

-- A change to a field the card doesn't show (closed_at, by the system).
SELECT set_config('app.user_id', '', true);
UPDATE deals SET closed_at = now() - interval '1 day' WHERE id = pg_temp.id('karan_card');

-- The chat: three messages on 22 Dec (India), the last two either side
-- of midnight in India but on the same UTC day (22 Dec 18:20-18:40
-- UTC); six on 23 Dec, ending with an AI reply.
INSERT INTO messages (conversation_id, sender_type, sender_id, content_type, content_text, status, created_at) VALUES
  (pg_temp.id('karan_chat'), 'customer', NULL, 'text', 'Hi', 'delivered', '2026-12-22 10:00:00+05:30'),
  (pg_temp.id('karan_chat'), 'agent', 'ffffffff-7800-4000-8000-000000000003', 'text', 'Hello Karan', 'read', '2026-12-22 16:12:00+05:30'),
  (pg_temp.id('karan_chat'), 'customer', NULL, 'text', 'Thanks', 'delivered', '2026-12-22 23:50:00+05:30'),
  (pg_temp.id('karan_chat'), 'customer', NULL, 'text', 'One more thing', 'delivered', '2026-12-23 00:10:00+05:30'),
  (pg_temp.id('karan_chat'), 'agent', 'ffffffff-7800-4000-8000-000000000003', 'text', 'Sure', 'read', '2026-12-23 09:00:00+05:30'),
  (pg_temp.id('karan_chat'), 'customer', NULL, 'text', 'Price?', 'delivered', '2026-12-23 09:05:00+05:30'),
  (pg_temp.id('karan_chat'), 'bot', NULL, 'text', 'Rs 18,000 for 8 weeks', 'read', '2026-12-23 09:06:00+05:30'),
  (pg_temp.id('karan_chat'), 'customer', NULL, 'text', 'OK', 'delivered', '2026-12-23 09:10:00+05:30'),
  (pg_temp.id('karan_chat'), 'bot', NULL, 'text', 'Booked you in', 'read', '2026-12-23 09:11:00+05:30');
UPDATE messages SET ai_generated = true WHERE content_text IN ('Rs 18,000 for 8 weeks', 'Booked you in');

-- ------------------------------------------------------------
-- 2. The owner reads the whole history.
-- ------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000001', true);

DO $$
DECLARE
  v_card UUID := pg_temp.id('karan_card');
  r RECORD;
BEGIN
  -- Audit entries share the transaction's clock, so the chat days (older)
  -- come after them and the entries read newest (last written) first.
  PERFORM pg_temp.expect('owner: the whole history',
    pg_temp.history(v_card),
    'coaching_clients:create[client,edit] | deals:update[stage] | deals:update[stage] | '
    || 'contacts:tag_added[edit] | contacts:tag_added[edit] | contacts:update[edit] | contacts:tag_added[edit] | '
    || 'contact_notes:delete[note] | contact_notes:create[note] | contact_notes:update[note] | contact_notes:create[note] | '
    || 'deals:update[edit] | deals:update[edit] | deals:update[stage] | deals:create[created] | '
    || 'conversations:messages[message] | conversations:messages[message]');

  -- Created from the WhatsApp chat, by no one (System).
  SELECT * INTO r FROM card_activity(v_card) h WHERE h.action = 'create' AND h.record_table = 'deals';
  PERFORM pg_temp.expect('created: no person', r.actor_user_id::text, NULL);
  PERFORM pg_temp.expect('created: no automation', r.actor_kind, NULL);
  PERFORM pg_temp.expect('created: from the chat', r.changes #>> '{conversation_id,1}', pg_temp.id('karan_chat')::text);

  -- The drag from New to Replied: who, their role, both stages named.
  SELECT * INTO r FROM card_activity(v_card) h
  WHERE h.action = 'update' AND h.changes #>> '{stage_id,0}' = pg_temp.id('opp_new')::text;
  PERFORM pg_temp.expect('move: who', r.actor_name, 'Asha Owner');
  PERFORM pg_temp.expect('move: role', r.actor_role, 'owner');
  PERFORM pg_temp.expect('move: to', r.changes #>> '{stage_id,1}', pg_temp.id('opp_replied')::text);
  PERFORM pg_temp.expect('move: from named', r.extra #>> ARRAY['stages', pg_temp.id('opp_new')::text, 'key'], 'new');
  PERFORM pg_temp.expect('move: to named', r.extra #>> ARRAY['stages', pg_temp.id('opp_replied')::text, 'name'], 'Replied');

  -- Won and reopened, by the admin.
  PERFORM pg_temp.expect('won and reopened',
    (SELECT string_agg(h.changes #>> '{status,0}' || '>' || (h.changes #>> '{status,1}'), ',' ORDER BY h.entry_key)
     FROM card_activity(v_card) h WHERE h.changes ? 'status'),
    'open>won,won>open');
  PERFORM pg_temp.expect('won: by the admin',
    (SELECT h.actor_name || '/' || h.actor_role FROM card_activity(v_card) h WHERE h.changes #>> '{status,1}' = 'won'),
    'Priya Admin/admin');

  -- The value edit, before and after.
  PERFORM pg_temp.expect('value edit',
    (SELECT h.changes ->> 'value' FROM card_activity(v_card) h WHERE h.changes #>> '{value,1}' = '8000.00'),
    '[5000.00, 8000.00]');

  -- Tags: the owner's, the automation's (named); the deleted tag left
  -- the one it was added with, and nothing for its removal.
  PERFORM pg_temp.expect('tags',
    (SELECT string_agg(h.changes #>> '{tag,1}' || '/' || coalesce(h.actor_name, h.actor_kind || ':' || h.actor_label), ',' ORDER BY h.entry_key)
     FROM card_activity(v_card) h WHERE h.action = 'tag_added'),
    'Hot lead/Asha Owner,Wants 8-week plan/automation:Welcome flow,Doomed tag/automation:Welcome flow');
  PERFORM pg_temp.expect('no tag removed entry',
    (SELECT count(*)::text FROM card_activity(v_card) h WHERE h.action = 'tag_removed'), '0');

  -- The name change is the owner's, without the leftover automation label.
  SELECT * INTO r FROM card_activity(v_card) h WHERE h.record_table = 'contacts' AND h.action = 'update';
  PERFORM pg_temp.expect('name change', r.changes ->> 'name', '["Karan Mehta", "Karan M."]');
  PERFORM pg_temp.expect('name change: the person', r.actor_name, 'Asha Owner');
  PERFORM pg_temp.expect('name change: no automation label', coalesce(r.actor_kind, '') || coalesce(r.actor_label, ''), '');

  -- The deleted note is still in the history.
  PERFORM pg_temp.expect('deleted note',
    (SELECT h.changes #>> '{note_text,0}' FROM card_activity(v_card) h WHERE h.record_table = 'contact_notes' AND h.action = 'delete'),
    'Typo note');

  -- Chat days in India: 23 Dec (6 messages, last reply from the AI) and
  -- 22 Dec (3 messages, last reply from Ritu at 16:12 IST).
  SELECT * INTO r FROM card_activity(v_card, 'message', NULL, NULL, 100, 'Asia/Kolkata') h ORDER BY h.occurred_at DESC LIMIT 1;
  PERFORM pg_temp.expect('23 Dec: day', r.extra ->> 'day', '2026-12-23');
  PERFORM pg_temp.expect('23 Dec: count', r.extra ->> 'count', '6');
  PERFORM pg_temp.expect('23 Dec: in/out', (r.extra ->> 'inbound') || '/' || (r.extra ->> 'outbound'), '3/3');
  PERFORM pg_temp.expect('23 Dec: last reply by', r.extra ->> 'last_reply_by', 'ai');
  PERFORM pg_temp.expect('23 Dec: last from', r.extra ->> 'last_from', 'bot');
  PERFORM pg_temp.expect('23 Dec: chat', r.extra ->> 'conversation_id', pg_temp.id('karan_chat')::text);
  PERFORM pg_temp.expect('23 Dec: line time = last message', r.occurred_at::text, '2026-12-23 03:41:00+00');
  SELECT * INTO r FROM card_activity(v_card, 'message', NULL, NULL, 100, 'Asia/Kolkata') h ORDER BY h.occurred_at ASC LIMIT 1;
  PERFORM pg_temp.expect('22 Dec: day', r.extra ->> 'day', '2026-12-22');
  PERFORM pg_temp.expect('22 Dec: count', r.extra ->> 'count', '3');
  PERFORM pg_temp.expect('22 Dec: last reply', (r.extra ->> 'last_reply_by') || '/' || (r.extra ->> 'last_reply_name'), 'person/Ritu Agent');
  PERFORM pg_temp.expect('22 Dec: last reply at', (r.extra ->> 'last_reply_at')::timestamptz::text, '2026-12-22 10:42:00+00');
  PERFORM pg_temp.expect('22 Dec: last from the customer', r.extra ->> 'last_from', 'customer');

  -- In UTC the 23:50 and 00:10 messages are the same day: still two days,
  -- split 4 + 5 instead of 3 + 6.
  PERFORM pg_temp.expect('UTC days',
    (SELECT string_agg((h.extra ->> 'day') || '=' || (h.extra ->> 'count'), ',' ORDER BY h.occurred_at)
     FROM card_activity(v_card, 'message', NULL, NULL, 100, 'UTC') h),
    '2026-12-22=4,2026-12-23=5');
  -- An unknown zone reads as UTC.
  PERFORM pg_temp.expect('bad zone = UTC',
    (SELECT string_agg((h.extra ->> 'day') || '=' || (h.extra ->> 'count'), ',' ORDER BY h.occurred_at)
     FROM card_activity(v_card, 'message', NULL, NULL, 100, 'Mars/Olympus') h),
    '2026-12-22=4,2026-12-23=5');
END $$;

-- ------------------------------------------------------------
-- 3. Filters.
-- ------------------------------------------------------------
DO $$
DECLARE
  v_card UUID := pg_temp.id('karan_card');
BEGIN
  PERFORM pg_temp.expect('Stage moves', pg_temp.history(v_card, 'stage'),
    'deals:update[stage] | deals:update[stage] | deals:update[stage]');
  PERFORM pg_temp.expect('Edits', pg_temp.history(v_card, 'edit'),
    'coaching_clients:create[client,edit] | contacts:tag_added[edit] | contacts:tag_added[edit] | contacts:update[edit] | '
    || 'contacts:tag_added[edit] | deals:update[edit] | deals:update[edit]');
  PERFORM pg_temp.expect('Notes', pg_temp.history(v_card, 'note'),
    'contact_notes:delete[note] | contact_notes:create[note] | contact_notes:update[note] | contact_notes:create[note]');
  PERFORM pg_temp.expect('Calls (none yet)', pg_temp.history(v_card, 'call'), '');
  PERFORM pg_temp.expect('Messages', pg_temp.history(v_card, 'message'),
    'conversations:messages[message] | conversations:messages[message]');
  BEGIN
    PERFORM * FROM card_activity(v_card, 'everything');
    RAISE EXCEPTION 'an unknown filter was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM * FROM card_activity(v_card, 'all', now(), NULL);
    RAISE EXCEPTION 'a page cursor with no key was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END $$;

-- ------------------------------------------------------------
-- 4. Pagination: pages of 3 walk the history once, in order.
-- ------------------------------------------------------------
DO $$
DECLARE
  v_card UUID := pg_temp.id('karan_card');
  v_at TIMESTAMPTZ := NULL;
  v_key TEXT := NULL;
  v_seen TEXT[] := ARRAY[]::TEXT[];
  v_pages INT := 0;
  v_page_size INT;
  v_all TEXT[];
  r RECORD;
BEGIN
  SELECT array_agg(h.entry_key ORDER BY h.occurred_at DESC, h.entry_key DESC) INTO v_all
  FROM card_activity(v_card, 'all', NULL, NULL, 100, 'Asia/Kolkata') h;
  LOOP
    v_page_size := 0;
    FOR r IN SELECT * FROM card_activity(v_card, 'all', v_at, v_key, 3, 'Asia/Kolkata') LOOP
      v_seen := v_seen || r.entry_key;
      v_at := r.occurred_at;
      v_key := r.entry_key;
      v_page_size := v_page_size + 1;
    END LOOP;
    EXIT WHEN v_page_size = 0;
    v_pages := v_pages + 1;
    IF v_pages > 20 THEN RAISE EXCEPTION 'pagination does not end'; END IF;
  END LOOP;
  PERFORM pg_temp.expect('pages of 3', v_pages::text, ceil(cardinality(v_all) / 3.0)::int::text);
  PERFORM pg_temp.expect('pages walk the history once, in order', array_to_string(v_seen, ','), array_to_string(v_all, ','));
  PERFORM pg_temp.expect('history size', cardinality(v_all)::text, '17');

  -- A filtered page continues inside the filter.
  SELECT h.occurred_at, h.entry_key INTO v_at, v_key
  FROM card_activity(v_card, 'note', NULL, NULL, 2, 'Asia/Kolkata') h ORDER BY h.occurred_at, h.entry_key LIMIT 1;
  PERFORM pg_temp.expect('second page of notes',
    (SELECT string_agg(h.action, ',' ORDER BY h.entry_key DESC) FROM card_activity(v_card, 'note', v_at, v_key, 2, 'Asia/Kolkata') h),
    'update,create');
  -- At most 100 a page.
  PERFORM pg_temp.expect('limit clamp',
    (SELECT count(*)::text FROM card_activity(v_card, 'all', NULL, NULL, 100000, 'UTC')), '17');
END $$;
RESET ROLE;

-- ------------------------------------------------------------
-- 5. Who sees it.
-- ------------------------------------------------------------

-- Admin, viewer and Ritu (whose chat it is) see the same 17 entries.
DO $$
DECLARE
  v_user TEXT;
BEGIN
  FOREACH v_user IN ARRAY ARRAY['ffffffff-7800-4000-8000-000000000002', 'ffffffff-7800-4000-8000-000000000004', 'ffffffff-7800-4000-8000-000000000003'] LOOP
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('app.user_id', v_user, true);
    PERFORM pg_temp.expect('sees the whole history: ' || v_user,
      (SELECT count(*)::text FROM card_activity(pg_temp.id('karan_card'), 'all', NULL, NULL, 100, 'Asia/Kolkata')), '17');
    PERFORM set_config('role', 'postgres', true);
  END LOOP;
END $$;
RESET ROLE;

-- Mo made Meera's renewal, so Mo opens the card (deals_select's
-- user_id branch) and, through it, Meera (agent_has_contact). Meera's
-- chat isn't Mo's: Mo sees the card and the contact's note, but not the
-- chat's day lines. Add a note and a chat to Meera first.
SELECT set_config('app.user_id', '', true);
DO $$
DECLARE
  v_conv UUID;
BEGIN
  INSERT INTO conversations (user_id, account_id, contact_id)
    VALUES ('ffffffff-7800-4000-8000-000000000001', pg_temp.id('acct'), pg_temp.id('meera')) RETURNING id INTO v_conv;
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status, created_at)
    VALUES (v_conv, 'customer', 'text', 'Renewing?', 'delivered', '2026-12-20 10:00:00+05:30');
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000001', true);
INSERT INTO contact_notes (contact_id, user_id, account_id, note_text)
  VALUES (pg_temp.id('meera'), 'ffffffff-7800-4000-8000-000000000001', pg_temp.id('acct'), 'Private to the team');
UPDATE deals SET value = 5999 WHERE id = pg_temp.id('meera_renewal');
DO $$
BEGIN
  PERFORM pg_temp.expect('owner on Meera renewal', pg_temp.history(pg_temp.id('meera_renewal')),
    'deals:update[edit] | contact_notes:create[note] | deals:create[created] | conversations:messages[message]');
END $$;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000006', true);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM deals WHERE id = pg_temp.id('meera_renewal')) THEN
    RAISE EXCEPTION 'test setup: Mo should see the card they made';
  END IF;
  IF EXISTS (SELECT 1 FROM conversations WHERE contact_id = pg_temp.id('meera')) THEN
    RAISE EXCEPTION 'test setup: Mo should not see Meera''s chat';
  END IF;
  PERFORM pg_temp.expect('Mo: the card and the note, not the chat', pg_temp.history(pg_temp.id('meera_renewal')),
    'deals:update[edit] | contact_notes:create[note] | deals:create[created]');
END $$;

-- Mo can't open Karan's card; Neel (an agent with nothing) opens none.
DO $$
BEGIN
  BEGIN
    PERFORM * FROM card_activity(pg_temp.id('karan_card'));
    RAISE EXCEPTION 'Mo read Karan''s card';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END $$;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000007', true);
DO $$
BEGIN
  BEGIN
    PERFORM * FROM card_activity(pg_temp.id('meera_renewal'));
    RAISE EXCEPTION 'Neel read Meera''s renewal';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END $$;

-- Someone from another account: "Card not found", for every card.
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000005', true);
DO $$
DECLARE
  v_card TEXT;
BEGIN
  FOREACH v_card IN ARRAY ARRAY['karan_card', 'meera_renewal', 'meera_enquiry'] LOOP
    BEGIN
      PERFORM * FROM card_activity(pg_temp.id(v_card));
      RAISE EXCEPTION 'the outsider read %', v_card;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  -- A card that doesn't exist reads the same.
  BEGIN
    PERFORM * FROM card_activity(gen_random_uuid());
    RAISE EXCEPTION 'a missing card was read';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END $$;
RESET ROLE;

-- Give Neel a card by assigned_to (a profile id, as the deal form saves
-- it) before the visibility check below: since 079 deals_select compares
-- it with the caller's profile id, so Neel sees it, and so does the
-- history.
UPDATE deals SET assigned_to = (SELECT id FROM profiles WHERE user_id = 'ffffffff-7800-4000-8000-000000000007')
WHERE id = pg_temp.id('meera_enquiry');

-- For every person and every card: card_activity opens exactly when
-- deals_select shows the card.
DO $$
DECLARE
  v_n INT;
  v_card TEXT;
  v_policy BOOLEAN;
  v_history BOOLEAN;
BEGIN
  FOR v_n IN 1..7 LOOP
    FOREACH v_card IN ARRAY ARRAY['karan_card', 'meera_enquiry', 'meera_renewal'] LOOP
      PERFORM set_config('role', 'authenticated', true);
      PERFORM set_config('app.user_id', pg_temp.who(v_n), true);
      v_policy := EXISTS (SELECT 1 FROM deals WHERE id = pg_temp.id(v_card));
      BEGIN
        PERFORM * FROM card_activity(pg_temp.id(v_card));
        v_history := true;
      EXCEPTION WHEN invalid_parameter_value THEN
        v_history := false;
      END;
      PERFORM set_config('role', 'postgres', true);
      IF v_policy IS DISTINCT FROM v_history THEN
        RAISE EXCEPTION 'user % card %: deals_select says %, card_activity says %', v_n, v_card, v_policy, v_history;
      END IF;
    END LOOP;
  END LOOP;
  -- 079: Neel is assigned (by profile id) and sees the card.
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('app.user_id', pg_temp.who(7), true);
  IF NOT EXISTS (SELECT 1 FROM deals WHERE id = pg_temp.id('meera_enquiry')) THEN
    RAISE EXCEPTION 'an agent assigned by profile id can''t see the card (deals_select, 079)';
  END IF;
  PERFORM set_config('role', 'postgres', true);
END $$;
RESET ROLE;

-- Signed out (anon) can't call it at all.
DO $$
BEGIN
  IF has_function_privilege('anon', 'public.card_activity(uuid,text,timestamptz,text,integer,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can execute card_activity';
  END IF;
  IF has_function_privilege('authenticated', 'public.can_view_deal_row(uuid,uuid,uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated can execute can_view_deal_row';
  END IF;
END $$;

-- ------------------------------------------------------------
-- 6. Entries can't be changed or deleted.
-- ------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000001', true);
DO $$
BEGIN
  BEGIN
    UPDATE audit_log SET actor_label = 'forged' WHERE record_id = pg_temp.id('karan_card')::text;
    RAISE EXCEPTION 'the owner changed an entry';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM audit_log WHERE record_id = pg_temp.id('karan_card')::text;
    RAISE EXCEPTION 'the owner deleted an entry';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
DO $$
BEGIN
  BEGIN
    UPDATE audit_log SET actor_label = 'forged' WHERE record_id = pg_temp.id('karan_card')::text;
    RAISE EXCEPTION 'an entry was changed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM audit_log WHERE record_table = 'contacts' AND action = 'tag_added';
    RAISE EXCEPTION 'an entry was deleted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

-- Deleting a contact takes its tags off with it: no "tag removed" entries.
DO $$
DECLARE
  v_before INT := (SELECT count(*) FROM audit_log WHERE action = 'tag_removed');
BEGIN
  DELETE FROM coaching_clients WHERE contact_id = pg_temp.id('karan');
  DELETE FROM deals WHERE contact_id = pg_temp.id('karan');
  DELETE FROM contacts WHERE id = pg_temp.id('karan');
  PERFORM pg_temp.expect('tags gone with the contact',
    ((SELECT count(*) FROM audit_log WHERE action = 'tag_removed') - v_before)::text, '0');
END $$;

-- A tag taken off by hand is logged.
DO $$
DECLARE
  v_c UUID;
BEGIN
  INSERT INTO contacts (user_id, account_id, phone, name)
    VALUES ('ffffffff-7800-4000-8000-000000000001', pg_temp.id('acct'), '+919800078003', 'Tara') RETURNING id INTO v_c;
  INSERT INTO contact_tags (contact_id, tag_id) VALUES (v_c, pg_temp.id('hot'));
  DELETE FROM contact_tags WHERE contact_id = v_c;
  PERFORM pg_temp.expect('tag removed by hand',
    (SELECT changes #>> '{tag,0}' FROM audit_log WHERE action = 'tag_removed' AND record_id = v_c::text), 'Hot lead');
END $$;

-- ------------------------------------------------------------
-- 7. A big account: an agent's card opens fast.
--
-- 4,000 contacts, each with a card, plus Mo's card whose contact was
-- changed, assignee set and stage moved (every name in `extra` looked
-- up). Names are looked up by primary key, and the agent's visibility
-- check runs only on the matched rows, not on every contact.
-- ------------------------------------------------------------
SELECT set_config('app.user_id', '', true);
DO $$
DECLARE
  v_acct UUID := pg_temp.id('acct');
  v_mo UUID := 'ffffffff-7800-4000-8000-000000000006';
  v_stage2 UUID;
  v_a UUID;
  v_b UUID;
  v_deal UUID;
BEGIN
  INSERT INTO contacts (user_id, account_id, phone, name)
  SELECT 'ffffffff-7800-4000-8000-000000000001', v_acct, '+9199' || lpad(g::text, 8, '0'), 'Bulk ' || g
  FROM generate_series(1, 4000) g;
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title)
  SELECT 'ffffffff-7800-4000-8000-000000000001', v_acct, c.id, pg_temp.id('renewals'), pg_temp.id('due'), 'Bulk card'
  FROM contacts c WHERE c.account_id = v_acct AND c.name LIKE 'Bulk %';
  INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES (pg_temp.id('renewals'), 'Renewed', 1) RETURNING id INTO v_stage2;
  INSERT INTO contacts (user_id, account_id, phone, name) VALUES ('ffffffff-7800-4000-8000-000000000001', v_acct, '+919800078101', 'Big A') RETURNING id INTO v_a;
  INSERT INTO contacts (user_id, account_id, phone, name) VALUES ('ffffffff-7800-4000-8000-000000000001', v_acct, '+919800078102', 'Big B') RETURNING id INTO v_b;
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title)
    VALUES (v_mo, v_acct, v_a, pg_temp.id('renewals'), pg_temp.id('due'), 'Big card') RETURNING id INTO v_deal;
  INSERT INTO ca_ids VALUES ('big_card', v_deal), ('big_a', v_a), ('big_b', v_b);
  PERFORM set_config('app.user_id', v_mo::text, true);
  UPDATE deals SET contact_id = v_b WHERE id = v_deal;
  UPDATE deals SET assigned_to = (SELECT id FROM profiles WHERE user_id = v_mo) WHERE id = v_deal;
  UPDATE deals SET stage_id = v_stage2 WHERE id = v_deal;
  INSERT INTO contact_notes (contact_id, user_id, account_id, note_text) VALUES (v_b, v_mo, v_acct, 'Big note');
  PERFORM set_config('app.user_id', '', true);
END $$;
ANALYZE contacts;
ANALYZE deals;
ANALYZE audit_log;

SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000006', true);
DO $$
DECLARE
  v_t0 TIMESTAMPTZ;
  v_ms NUMERIC;
  v_rows INT;
  v_contacts TEXT;
BEGIN
  v_t0 := clock_timestamp();
  SELECT count(*) INTO v_rows FROM card_activity(pg_temp.id('big_card'), 'all', NULL, NULL, 50, 'Asia/Kolkata');
  v_ms := round(extract(epoch FROM clock_timestamp() - v_t0) * 1000, 1);
  RAISE NOTICE 'card_activity, agent, 4,000-contact account: % ms (% rows)', v_ms, v_rows;
  IF v_ms > 2000 THEN
    RAISE EXCEPTION 'card_activity took % ms for an agent in a 4,000-contact account (limit 2000)', v_ms;
  END IF;
  PERFORM pg_temp.expect('big card: rows', v_rows::text, '5');
  -- The contact change names only the contact Mo still has (Big B).
  SELECT h.extra ->> 'contacts' INTO v_contacts FROM card_activity(pg_temp.id('big_card')) h WHERE h.changes ? 'contact_id';
  PERFORM pg_temp.expect('big card: contacts named', v_contacts, jsonb_build_object(pg_temp.id('big_b')::text, 'Big B')::text);
END $$;
RESET ROLE;

-- The name lookup's shape finds the contacts by id (an index on id),
-- not by scanning the account's contacts.
DO $$
DECLARE
  v_plan TEXT;
BEGIN
  SELECT string_agg(l, E'\n') INTO v_plan FROM pg_temp.plan_lines(
    format('SELECT c.id FROM contacts c WHERE c.id IN (SELECT card_activity_ids(%L::jsonb, ''contact_id'')) AND c.account_id = %L '
           || 'AND can_view_contact_row(c.account_id, c.id, c.user_id)',
           jsonb_build_object('contact_id', jsonb_build_array(pg_temp.id('big_a'), pg_temp.id('big_b'))), pg_temp.id('acct'))) l;
  -- contacts_pkey or contacts_id_account_unique (id, account_id): both
  -- start with the id.
  IF v_plan !~ 'Index (Only )?Scan using (contacts_pkey|contacts_id_account_unique) on contacts'
     OR v_plan ~ 'Seq Scan on contacts' THEN
    RAISE EXCEPTION 'the contact name lookup does not look contacts up by id: %', v_plan;
  END IF;
END $$;

-- An agent's contact check (agent_has_contact, 070) finds the
-- contact's cards by index (deals_contact_idx), not by scanning every
-- card: the same probe, on one of the 4,000 bulk contacts.
DO $$
DECLARE
  v_plan TEXT;
BEGIN
  SELECT string_agg(l, E'\n') INTO v_plan FROM pg_temp.plan_lines(
    format('SELECT EXISTS (SELECT 1 FROM deals d WHERE d.contact_id = %L AND (d.assigned_to = (SELECT pr.id FROM profiles pr WHERE pr.user_id = %L) OR d.user_id = %L))',
           (SELECT id FROM contacts WHERE account_id = pg_temp.id('acct') AND name = 'Bulk 1'),
           'ffffffff-7800-4000-8000-000000000006', 'ffffffff-7800-4000-8000-000000000006')) l;
  IF v_plan !~ 'Index Scan using deals_contact_idx on deals' OR v_plan ~ 'Seq Scan on deals' THEN
    RAISE EXCEPTION 'agent_has_contact''s card probe does not use deals_contact_idx: %', v_plan;
  END IF;
END $$;

-- ------------------------------------------------------------
-- 8. A coaching client linked to the card by deal_id, whose contact the
--    agent can't see, stays out of the agent's history (070's
--    coaching_clients_select), while it exists and after it is gone.
--    The owner sees it; what the browser gets of it is only what the
--    tab shows (no goal or weights).
-- ------------------------------------------------------------
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000001', true);
DO $$
DECLARE
  v_h UUID;
  v_cc UUID;
BEGIN
  INSERT INTO contacts (user_id, account_id, phone, name)
    VALUES ('ffffffff-7800-4000-8000-000000000001', pg_temp.id('acct'), '+919800078201', 'Hidden Harsh') RETURNING id INTO v_h;
  INSERT INTO coaching_clients (account_id, contact_id, package_name, start_date, length_weeks, end_date, deal_id,
                                created_by_user_id, goal, start_weight_kg, goal_weight_kg)
    VALUES (pg_temp.id('acct'), v_h, 'Secret plan', current_date, 8, current_date + 56, pg_temp.id('big_card'),
            'ffffffff-7800-4000-8000-000000000001', 'Lose 10 kg', 92, 82)
    RETURNING id INTO v_cc;
  UPDATE coaching_clients SET status = 'paused' WHERE id = v_cc;
  INSERT INTO ca_ids VALUES ('hidden', v_h), ('hidden_client', v_cc);
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000006', true);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM coaching_clients WHERE id = pg_temp.id('hidden_client')) THEN
    RAISE EXCEPTION 'test setup: Mo should not see the hidden client';
  END IF;
  PERFORM pg_temp.expect('Mo: no hidden coaching client (it exists)',
    (SELECT count(*)::text FROM card_activity(pg_temp.id('big_card')) h WHERE h.record_table = 'coaching_clients'), '0');
  PERFORM pg_temp.expect('Mo: no goal anywhere',
    (SELECT count(*)::text FROM card_activity(pg_temp.id('big_card')) h WHERE h.changes::text LIKE '%Lose 10 kg%'), '0');
END $$;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000001', true);
DO $$
DECLARE
  r RECORD;
BEGIN
  PERFORM pg_temp.expect('owner: the linked client shows',
    (SELECT string_agg(h.action, ',' ORDER BY h.entry_key) FROM card_activity(pg_temp.id('big_card')) h
     WHERE h.record_table = 'coaching_clients'), 'create,update');
  SELECT * INTO r FROM card_activity(pg_temp.id('big_card')) h WHERE h.record_table = 'coaching_clients' AND h.action = 'create';
  PERFORM pg_temp.expect('owner: package kept', r.changes #>> '{package_name,1}', 'Secret plan');
  PERFORM pg_temp.expect('owner: goal not sent', (r.changes ? 'goal')::text, 'false');
  PERFORM pg_temp.expect('owner: weights not sent', (r.changes ?| ARRAY['start_weight_kg', 'goal_weight_kg', 'contact_id', 'deal_id'])::text, 'false');
END $$;
RESET ROLE;
SELECT set_config('app.user_id', '', true);
DELETE FROM coaching_clients WHERE id = pg_temp.id('hidden_client');
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000006', true);
DO $$
BEGIN
  PERFORM pg_temp.expect('Mo: no hidden coaching client (gone)',
    (SELECT count(*)::text FROM card_activity(pg_temp.id('big_card')) h WHERE h.record_table = 'coaching_clients'), '0');
END $$;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000001', true);
DO $$
BEGIN
  PERFORM pg_temp.expect('owner: the gone client still shows',
    (SELECT string_agg(h.action, ',' ORDER BY h.entry_key) FROM card_activity(pg_temp.id('big_card')) h
     WHERE h.record_table = 'coaching_clients'), 'create,update,delete');
END $$;
RESET ROLE;

-- A client Mo coaches is Mo's to see, even linked only by deal_id.
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000001', true);
DO $$
DECLARE
  v_h UUID;
BEGIN
  INSERT INTO contacts (user_id, account_id, phone, name)
    VALUES ('ffffffff-7800-4000-8000-000000000001', pg_temp.id('acct'), '+919800078202', 'Coached Chitra') RETURNING id INTO v_h;
  INSERT INTO coaching_clients (account_id, contact_id, package_name, start_date, length_weeks, end_date, deal_id,
                                created_by_user_id, coach_user_id)
    VALUES (pg_temp.id('acct'), v_h, 'Mo plan', current_date, 8, current_date + 56, pg_temp.id('big_card'),
            'ffffffff-7800-4000-8000-000000000001', 'ffffffff-7800-4000-8000-000000000006');
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000006', true);
DO $$
BEGIN
  PERFORM pg_temp.expect('Mo: the client Mo coaches shows',
    (SELECT string_agg(h.changes #>> '{package_name,1}', ',') FROM card_activity(pg_temp.id('big_card')) h
     WHERE h.record_table = 'coaching_clients'), 'Mo plan');
END $$;
RESET ROLE;

-- ------------------------------------------------------------
-- 9. Names in `extra` come only from the card's own account: a stage
--    id from another account in a card's entry names nothing.
-- ------------------------------------------------------------
SELECT set_config('app.user_id', '', true);
DO $$
DECLARE
  v_other_opp UUID := ensure_enquiries_pipeline(pg_temp.id('other_acct'));
  v_foreign UUID;
BEGIN
  INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES (v_other_opp, 'Their secret stage', 9)
    RETURNING id INTO v_foreign;
  INSERT INTO ca_ids VALUES ('foreign_stage', v_foreign);
  -- The card's entry says it moved from the other account's stage to
  -- one of its own (as if stage_id had been set to it).
  INSERT INTO audit_log (account_id, action, category, record_table, record_id, changes)
  VALUES (pg_temp.id('acct'), 'update', 'deals', 'deals', pg_temp.id('meera_enquiry')::text,
          jsonb_build_object('stage_id', jsonb_build_array(v_foreign, pg_temp.id('due'))));
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000001', true);
DO $$
DECLARE
  v_stages JSONB;
BEGIN
  SELECT h.extra -> 'stages' INTO v_stages FROM card_activity(pg_temp.id('meera_enquiry')) h
  WHERE h.changes #>> '{stage_id,0}' = pg_temp.id('foreign_stage')::text;
  PERFORM pg_temp.expect('foreign stage: entry still listed', (v_stages IS NOT NULL)::text, 'true');
  PERFORM pg_temp.expect('foreign stage: not named', (v_stages ? pg_temp.id('foreign_stage')::text)::text, 'false');
  PERFORM pg_temp.expect('foreign stage: own stage named', v_stages #>> ARRAY[pg_temp.id('due')::text, 'name'], 'Due soon');
  PERFORM pg_temp.expect('foreign stage: its name nowhere',
    (SELECT count(*)::text FROM card_activity(pg_temp.id('meera_enquiry')) h WHERE h.extra::text LIKE '%Their secret stage%'), '0');
END $$;
RESET ROLE;

-- ------------------------------------------------------------
-- 10. A coaching client made on the card's contact and later moved to
--     a contact the agent doesn't have leaves the agent's history of
--     the card (coaching_clients_select judges it by its contact now),
--     while it exists and after it is gone; the owner still sees all.
-- ------------------------------------------------------------
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000006', true);
DO $$
DECLARE
  v_mo UUID := 'ffffffff-7800-4000-8000-000000000006';
  v_x UUID;
  v_y UUID;
  v_deal UUID;
  v_cc UUID;
BEGIN
  -- Mo's own contact and card.
  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_mo, pg_temp.id('acct'), '+919800078301', 'Mo Xavier')
    RETURNING id INTO v_x;
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title)
    VALUES (v_mo, pg_temp.id('acct'), v_x, pg_temp.id('renewals'), pg_temp.id('due'), 'Xavier card') RETURNING id INTO v_deal;
  PERFORM set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000001', true);
  -- The owner's contact, which Mo doesn't have.
  INSERT INTO contacts (user_id, account_id, phone, name)
    VALUES ('ffffffff-7800-4000-8000-000000000001', pg_temp.id('acct'), '+919800078302', 'Yusuf Hidden') RETURNING id INTO v_y;
  INSERT INTO coaching_clients (account_id, contact_id, package_name, start_date, length_weeks, end_date,
                                created_by_user_id)
    VALUES (pg_temp.id('acct'), v_x, 'Before move', current_date, 8, current_date + 56,
            'ffffffff-7800-4000-8000-000000000001')
    RETURNING id INTO v_cc;
  INSERT INTO ca_ids VALUES ('x_card', v_deal), ('x', v_x), ('y', v_y), ('moved_client', v_cc);
END $$;

-- Before the move Mo sees the client on the card.
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000006', true);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM contacts WHERE id = pg_temp.id('y')) THEN
    RAISE EXCEPTION 'test setup: Mo should not see Yusuf';
  END IF;
  PERFORM pg_temp.expect('Mo: the client on his contact shows',
    (SELECT string_agg(h.action, ',' ORDER BY h.entry_key) FROM card_activity(pg_temp.id('x_card')) h
     WHERE h.record_table = 'coaching_clients'), 'create');
END $$;
RESET ROLE;

-- The owner moves the client to Yusuf, then changes its package.
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000001', true);
UPDATE coaching_clients SET contact_id = pg_temp.id('y') WHERE id = pg_temp.id('moved_client');
UPDATE coaching_clients SET package_name = 'After move' WHERE id = pg_temp.id('moved_client');

SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000006', true);
DO $$
BEGIN
  PERFORM pg_temp.expect('Mo: moved client gone from the card (it exists)',
    (SELECT count(*)::text FROM card_activity(pg_temp.id('x_card')) h WHERE h.record_table = 'coaching_clients'), '0');
  PERFORM pg_temp.expect('Mo: no post-move package anywhere',
    (SELECT count(*)::text FROM card_activity(pg_temp.id('x_card')) h WHERE h.changes::text LIKE '%After move%'), '0');
END $$;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000001', true);
DO $$
BEGIN
  PERFORM pg_temp.expect('owner: moved client still on the card',
    (SELECT string_agg(h.action, ',' ORDER BY h.entry_key) FROM card_activity(pg_temp.id('x_card')) h
     WHERE h.record_table = 'coaching_clients'), 'create,update');
END $$;
RESET ROLE;

-- Deleted while on Yusuf: judged by the contact it last had, not by
-- the create entry on Mo's contact.
SELECT set_config('app.user_id', '', true);
DELETE FROM coaching_clients WHERE id = pg_temp.id('moved_client');
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000006', true);
DO $$
BEGIN
  PERFORM pg_temp.expect('Mo: moved client gone from the card (deleted)',
    (SELECT count(*)::text FROM card_activity(pg_temp.id('x_card')) h WHERE h.record_table = 'coaching_clients'), '0');
END $$;
RESET ROLE;

-- A client deleted while still on Mo's contact stays in Mo's history.
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000001', true);
DO $$
DECLARE
  v_cc UUID;
BEGIN
  INSERT INTO coaching_clients (account_id, contact_id, package_name, start_date, length_weeks, end_date,
                                created_by_user_id)
    VALUES (pg_temp.id('acct'), pg_temp.id('x'), 'Stayed put', current_date, 8, current_date + 56,
            'ffffffff-7800-4000-8000-000000000001')
    RETURNING id INTO v_cc;
  PERFORM set_config('app.user_id', '', true);
  DELETE FROM coaching_clients WHERE id = v_cc;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7800-4000-8000-000000000006', true);
DO $$
BEGIN
  PERFORM pg_temp.expect('Mo: a client deleted on his contact still shows',
    (SELECT string_agg(h.action, ',' ORDER BY h.entry_key) FROM card_activity(pg_temp.id('x_card')) h
     WHERE h.record_table = 'coaching_clients'), 'create,delete');
END $$;
RESET ROLE;

-- A malformed id in an entry's changes can't make the history fail.
DO $$
BEGIN
  PERFORM pg_temp.expect('not a uuid', (card_activity_uuid('nope') IS NULL)::text, 'true');
  PERFORM pg_temp.expect('ids skip junk',
    (SELECT count(*)::text FROM card_activity_ids('{"stage_id": ["x", null, "00000000-0000-4000-8000-000000000000"]}', 'stage_id')), '1');
  PERFORM pg_temp.expect('ids of a scalar', (SELECT count(*)::text FROM card_activity_ids('{"stage_id": "x"}', 'stage_id')), '0');
END $$;

-- ------------------------------------------------------------
-- 11. Deleting a contact whose notification was inserted earlier in the
-- same transaction. Postgres runs the contact's cascades in the order
-- of their trigger names (by object id); re-adding
-- conversations_contact_id_fkey gives it the newest id, so the
-- notification's "set null" runs before the chat's cascade: the order
-- that made notifications_conversation_id_fkey fail before 078 checked
-- it at commit. Undone with everything else by the ROLLBACK below.
-- ------------------------------------------------------------
ALTER TABLE public.conversations DROP CONSTRAINT conversations_contact_id_fkey;
ALTER TABLE public.conversations ADD CONSTRAINT conversations_contact_id_fkey
  FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE CASCADE;
DO $$
DECLARE
  v_acct UUID := pg_temp.id('acct');
  v_owner UUID := 'ffffffff-7800-4000-8000-000000000001';
  v_contact UUID;
  v_conv UUID;
  v_setnull TEXT;
  v_cascade TEXT;
BEGIN
  SELECT t.tgname INTO v_setnull FROM pg_trigger t JOIN pg_constraint c ON c.oid = t.tgconstraint
  WHERE t.tgrelid = 'public.contacts'::regclass AND c.conname = 'notifications_contact_id_fkey'
  ORDER BY t.tgname LIMIT 1;
  SELECT t.tgname INTO v_cascade FROM pg_trigger t JOIN pg_constraint c ON c.oid = t.tgconstraint
  WHERE t.tgrelid = 'public.contacts'::regclass AND c.conname = 'conversations_contact_id_fkey'
  ORDER BY t.tgname LIMIT 1;
  -- Postgres fires them in name order (byte order); the test needs "set null" first.
  IF NOT (v_setnull < v_cascade) THEN
    RAISE EXCEPTION 'contact delete: trigger order is % then %, not the order this test forces', v_setnull, v_cascade;
  END IF;

  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_owner, v_acct, '+919800078401', 'Gone soon')
    RETURNING id INTO v_contact;
  INSERT INTO conversations (user_id, account_id, contact_id) VALUES (v_owner, v_acct, v_contact)
    RETURNING id INTO v_conv;
  INSERT INTO notifications (account_id, user_id, conversation_id, contact_id, title)
    VALUES (v_acct, v_owner, v_conv, v_contact, 'New message from Gone soon');
  DELETE FROM contacts WHERE id = v_contact;
  -- What COMMIT would check (this test rolls back): no orphan left.
  SET CONSTRAINTS notifications_conversation_id_fkey IMMEDIATE;
  SET CONSTRAINTS notifications_conversation_id_fkey DEFERRED;
  PERFORM pg_temp.expect('contact delete: chat gone',
    (SELECT count(*)::text FROM conversations WHERE id = v_conv), '0');
  PERFORM pg_temp.expect('contact delete: its notification gone',
    (SELECT count(*)::text FROM notifications WHERE conversation_id = v_conv), '0');
END $$;

-- A notification pointing at a chat that doesn't exist still fails
-- (at commit now, here forced with SET CONSTRAINTS).
DO $$
BEGIN
  BEGIN
    INSERT INTO notifications (account_id, user_id, conversation_id, title)
      VALUES (pg_temp.id('acct'), 'ffffffff-7800-4000-8000-000000000001',
              '00000000-0000-4000-8000-0000000000aa', 'No such chat');
    SET CONSTRAINTS notifications_conversation_id_fkey IMMEDIATE;
    RAISE EXCEPTION 'a notification for a missing chat was accepted';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
  SET CONSTRAINTS notifications_conversation_id_fkey DEFERRED;
END $$;

SELECT 'card activity: passed' AS result;

ROLLBACK;
