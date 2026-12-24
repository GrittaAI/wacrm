-- card_order.sql
--
-- Migration 076: cards keep their order inside a stage (deals.position)
-- and move through move_deal.
--
--   - back-fill: an ordinary board's cards are numbered newest first;
--     the Opportunity board's by longest waiting reply first, then most
--     recent activity, Won and Lost by most recent activity; 1024 apart;
--     updated_at untouched and nothing written to the activity log
--   - a new card lands at the top of its stage: from the app (an agent's
--     insert under RLS, above a card the agent can't see), from a WhatsApp
--     chat (open_enquiry_for_contact), and into an empty stage
--   - a move inside a stage writes exactly one row, lands between the
--     two neighbours given, leaves updated_at alone, and logs one
--     "reorder" entry (stage from = to) and no "update" entry
--   - a move to another stage lands between its new neighbours, and to
--     the top or the bottom; the activity log has the stage from -> to
--     and never `position`; on Opportunity the status follows the stage
--     (Won, Lost with its reason, back to open) and Call booked stamps
--     call_booked_at; on another board the status stays
--   - a stage change made another way (a plain UPDATE, as the deal form
--     does) puts the card at the top of its new stage
--   - two people moving at once both keep their moves: a move made
--     from an out-of-date screen (its neighbours moved meanwhile) still
--     lands next to the card it was dropped under
--   - dropping into the same gap again and again (as an agent, under
--     RLS) renumbers the stage when the gap runs out, a card hidden from
--     the agent included; the order stays right, every move is logged
--     once, and the renumbering itself logs nothing
--   - a viewer is refused (42501), an agent can't move a card hidden
--     from them, someone from another account gets "not found", a
--     stage from another board is refused; nothing changes
--   - anon can't call move_deal or renumber_stage_cards
--
-- Runs as the app does (role authenticated, app.user_id set), inside
-- one transaction that rolls back. Two moves really at the same moment
-- (two connections, the second waiting for the stage's lock) are tested
-- in src/server/data/engine.integration.test.ts; section 5 here covers a
-- move made from an out-of-date screen. Run from the repo root:
--   psql -v ON_ERROR_STOP=1 -q -f db/tests/card_order.sql

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('ffffffff-7600-4000-8000-000000000001', 'co-owner@example.test',    '{"full_name":"Owner"}'),
  ('ffffffff-7600-4000-8000-000000000002', 'co-admin@example.test',    '{"full_name":"Admin"}'),
  ('ffffffff-7600-4000-8000-000000000003', 'co-agent@example.test',    '{"full_name":"Agent"}'),
  ('ffffffff-7600-4000-8000-000000000004', 'co-viewer@example.test',   '{"full_name":"Viewer"}'),
  ('ffffffff-7600-4000-8000-000000000005', 'co-outsider@example.test', '{"full_name":"Outsider"}');

UPDATE profiles p
SET account_id = a.id,
    account_role = CASE p.user_id
      WHEN 'ffffffff-7600-4000-8000-000000000002' THEN 'admin'::account_role_enum
      WHEN 'ffffffff-7600-4000-8000-000000000003' THEN 'agent'::account_role_enum
      ELSE 'viewer'::account_role_enum
    END
FROM accounts a
WHERE a.owner_user_id = 'ffffffff-7600-4000-8000-000000000001'
  AND p.user_id IN ('ffffffff-7600-4000-8000-000000000002', 'ffffffff-7600-4000-8000-000000000003', 'ffffffff-7600-4000-8000-000000000004');
DELETE FROM accounts WHERE owner_user_id IN ('ffffffff-7600-4000-8000-000000000002', 'ffffffff-7600-4000-8000-000000000003', 'ffffffff-7600-4000-8000-000000000004');

CREATE TEMP TABLE co_ids (name TEXT PRIMARY KEY, id UUID);
GRANT ALL ON co_ids TO authenticated;

CREATE OR REPLACE FUNCTION pg_temp.id(p_name TEXT) RETURNS UUID
LANGUAGE sql AS $$ SELECT id FROM co_ids WHERE name = p_name $$;

CREATE OR REPLACE FUNCTION pg_temp.expect(p_label TEXT, p_got TEXT, p_want TEXT) RETURNS VOID
LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    RAISE EXCEPTION '%: got %, expected %', p_label, p_got, p_want;
  END IF;
END $$;

-- A stage's cards top to bottom, by title, in the app's order
-- (position, then newest first, then id).
CREATE OR REPLACE FUNCTION pg_temp.cards(p_stage TEXT) RETURNS TEXT
LANGUAGE sql AS $$
  SELECT coalesce(string_agg(title, ',' ORDER BY position, created_at DESC, id), '')
  FROM deals WHERE stage_id = pg_temp.id(p_stage);
$$;

-- Setup as postgres: one account with an ordinary board (Renewals) and
-- its Opportunity board; another account with a board of its own.
DO $$
DECLARE
  v_acct UUID := (SELECT id FROM accounts WHERE owner_user_id = 'ffffffff-7600-4000-8000-000000000001');
  v_other UUID := (SELECT id FROM accounts WHERE owner_user_id = 'ffffffff-7600-4000-8000-000000000005');
  v_owner UUID := 'ffffffff-7600-4000-8000-000000000001';
  v_board UUID;
  v_opp UUID;
  v_theirs UUID;
  v_stage UUID;
  v_contact UUID;
  r RECORD;
BEGIN
  IF v_acct IS NULL OR v_other IS NULL THEN
    RAISE EXCEPTION 'signup did not create the test accounts';
  END IF;
  INSERT INTO co_ids VALUES ('acct', v_acct), ('other_acct', v_other);

  INSERT INTO pipelines (user_id, account_id, name) VALUES (v_owner, v_acct, 'Renewals') RETURNING id INTO v_board;
  INSERT INTO co_ids VALUES ('renewals', v_board);
  FOR r IN SELECT * FROM (VALUES ('due', 'Due soon', 0), ('reminded', 'Reminded', 1), ('renewed', 'Renewed', 2), ('empty', 'Empty', 3)) AS t(k, n, p) LOOP
    INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES (v_board, r.n, r.p) RETURNING id INTO v_stage;
    INSERT INTO co_ids VALUES (r.k, v_stage);
  END LOOP;

  v_opp := ensure_enquiries_pipeline(v_acct);
  INSERT INTO co_ids VALUES ('opp', v_opp);
  INSERT INTO co_ids SELECT 'opp_' || stage_key, id FROM pipeline_stages WHERE pipeline_id = v_opp;

  INSERT INTO pipelines (user_id, account_id, name)
    VALUES ('ffffffff-7600-4000-8000-000000000005', v_other, 'Theirs') RETURNING id INTO v_theirs;
  INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES (v_theirs, 'Only', 0) RETURNING id INTO v_stage;
  INSERT INTO co_ids VALUES ('theirs_stage', v_stage);
  INSERT INTO contacts (user_id, account_id, phone, name)
    VALUES ('ffffffff-7600-4000-8000-000000000005', v_other, '+910000076999', 'Their contact') RETURNING id INTO v_contact;
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title)
    VALUES ('ffffffff-7600-4000-8000-000000000005', v_other, v_contact, v_theirs, v_stage, 'Their card')
    RETURNING id INTO v_contact;
  INSERT INTO co_ids VALUES ('their_card', v_contact);
END $$;

-- ------------------------------------------------------------
-- 1. Back-fill, on cards made with no place (as before 076).
-- ------------------------------------------------------------
ALTER TABLE deals ALTER COLUMN position DROP NOT NULL;
ALTER TABLE deals DISABLE TRIGGER deals_place_in_stage;

DO $$
DECLARE
  v_acct UUID := pg_temp.id('acct');
  v_owner UUID := 'ffffffff-7600-4000-8000-000000000001';
  v_c UUID;
  v_conv UUID;
  v_deal UUID;
  r RECORD;
BEGIN
  -- Renewals, Due soon: made 3, 2 and 1 days ago.
  FOR r IN SELECT * FROM (VALUES ('Old', 3), ('Middle', 2), ('Recent', 1)) AS t(title, days) LOOP
    INSERT INTO contacts (user_id, account_id, phone, name)
      VALUES (v_owner, v_acct, '+91000007610' || r.days, r.title) RETURNING id INTO v_c;
    INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, created_at, updated_at)
      VALUES (v_owner, v_acct, v_c, pg_temp.id('renewals'), pg_temp.id('due'), r.title,
              now() - make_interval(days => r.days), now() - make_interval(days => r.days))
      RETURNING id INTO v_deal;
    INSERT INTO co_ids VALUES (r.title, v_deal);
  END LOOP;

  -- Opportunity, New: replied (activity 10 min ago), fresh wait (5 min),
  -- overdue (2 days), waiting (3 hours), no chat at all (made 1 hour ago).
  FOR r IN SELECT * FROM (VALUES
      ('Replied',  interval '20 minutes', interval '10 minutes'),
      ('Fresh',    interval '5 minutes',  NULL),
      ('Overdue',  interval '2 days',     NULL),
      ('Waiting',  interval '3 hours',    NULL),
      ('No chat',  NULL,                  NULL)
    ) AS t(title, inbound_ago, reply_ago) LOOP
    INSERT INTO contacts (user_id, account_id, phone, name)
      VALUES (v_owner, v_acct, '+9100000762' || length(r.title) || substr(md5(r.title), 1, 4), r.title) RETURNING id INTO v_c;
    IF r.inbound_ago IS NOT NULL THEN
      INSERT INTO conversations (user_id, account_id, contact_id, last_inbound_at, last_reply_at, last_message_at)
        VALUES (v_owner, v_acct, v_c, now() - r.inbound_ago, now() - r.reply_ago,
                now() - coalesce(r.reply_ago, r.inbound_ago));
    END IF;
    INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, created_at, updated_at)
      VALUES (v_owner, v_acct, v_c, pg_temp.id('opp'), pg_temp.id('opp_new'), r.title, now() - interval '1 hour', now() - interval '1 hour')
      RETURNING id INTO v_deal;
    INSERT INTO co_ids VALUES (r.title, v_deal);
  END LOOP;
END $$;

CREATE TEMP TABLE co_before AS SELECT id, updated_at FROM deals WHERE position IS NULL;
SELECT pg_temp.expect('back-fill fills every card with no place',
  (SELECT backfill_deal_positions())::text, (SELECT count(*) FROM co_before)::text);
SELECT pg_temp.expect('ordinary board: newest first', pg_temp.cards('due'), 'Recent,Middle,Old');
SELECT pg_temp.expect('Opportunity: longest wait first, then most recent activity', pg_temp.cards('opp_new'),
  'Overdue,Waiting,Fresh,Replied,No chat');
SELECT pg_temp.expect('places 1024 apart',
  (SELECT string_agg(position::text, ',' ORDER BY position) FROM deals WHERE stage_id = pg_temp.id('due')), '1024,2048,3072');
SELECT pg_temp.expect('back-fill left updated_at alone',
  (SELECT count(*) FROM deals d JOIN co_before b ON b.id = d.id WHERE d.updated_at IS DISTINCT FROM b.updated_at)::text, '0');
SELECT pg_temp.expect('back-fill wrote nothing to the activity log',
  (SELECT count(*) FROM audit_log WHERE record_id IN (SELECT id::text FROM co_before) AND action <> 'create')::text, '0');
SELECT pg_temp.expect('a second back-fill finds nothing to do', (SELECT backfill_deal_positions())::text, '0');

ALTER TABLE deals ENABLE TRIGGER deals_place_in_stage;
ALTER TABLE deals ALTER COLUMN position SET NOT NULL;

-- ------------------------------------------------------------
-- 2. New cards land at the top.
-- ------------------------------------------------------------
DO $$
DECLARE
  v_acct UUID := pg_temp.id('acct');
  v_c UUID;
  v_deal UUID;
BEGIN
  -- A WhatsApp chat opens a card in New: above every card there.
  INSERT INTO contacts (user_id, account_id, phone, name)
    VALUES ('ffffffff-7600-4000-8000-000000000001', v_acct, '+910000076301', 'From WhatsApp') RETURNING id INTO v_c;
  v_deal := open_enquiry_for_contact(v_acct, v_c, NULL);
  UPDATE deals SET title = 'From WhatsApp' WHERE id = v_deal;
  INSERT INTO co_ids VALUES ('From WhatsApp', v_deal);
  -- The agent's own contact, for the agent's card below.
  INSERT INTO contacts (user_id, account_id, phone, name)
    VALUES ('ffffffff-7600-4000-8000-000000000003', v_acct, '+910000076302', 'Agent contact') RETURNING id INTO v_c;
  INSERT INTO co_ids VALUES ('agent_contact', v_c);
END $$;
SELECT pg_temp.expect('a WhatsApp chat''s card is at the top of New', split_part(pg_temp.cards('opp_new'), ',', 1), 'From WhatsApp');

SET LOCAL ROLE authenticated;

-- The agent adds a card to Due soon (as the app does, under RLS): it
-- goes above the owner's cards too, which the agent can't see.
SELECT set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000003', true);
INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title)
VALUES ('ffffffff-7600-4000-8000-000000000003', pg_temp.id('acct'), pg_temp.id('agent_contact'),
        pg_temp.id('renewals'), pg_temp.id('due'), 'Agent card');
SELECT pg_temp.expect('the agent sees only their card in Due soon', pg_temp.cards('due'), 'Agent card');
RESET ROLE;
INSERT INTO co_ids SELECT 'Agent card', id FROM deals WHERE title = 'Agent card';
SELECT pg_temp.expect('the agent''s new card is at the top for everyone', pg_temp.cards('due'), 'Agent card,Recent,Middle,Old');

-- Into an empty stage.
INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, title)
VALUES ('ffffffff-7600-4000-8000-000000000001', pg_temp.id('acct'), pg_temp.id('renewals'), pg_temp.id('renewed'), 'Alone');
INSERT INTO co_ids SELECT 'Alone', id FROM deals WHERE title = 'Alone';
SELECT pg_temp.expect('a card in an empty stage gets a place', (SELECT (position IS NOT NULL)::text FROM deals WHERE title = 'Alone'), 'true');

-- ------------------------------------------------------------
-- 3. A move inside a stage: one row, between its neighbours, logged once.
-- ------------------------------------------------------------
CREATE TEMP TABLE co_snap (id UUID, position DOUBLE PRECISION, updated_at TIMESTAMPTZ);
GRANT ALL ON co_snap TO authenticated;
CREATE OR REPLACE FUNCTION pg_temp.snap() RETURNS VOID LANGUAGE sql AS $$
  DELETE FROM co_snap;
  INSERT INTO co_snap SELECT id, position, updated_at FROM deals;
$$;
CREATE OR REPLACE FUNCTION pg_temp.changed() RETURNS TEXT LANGUAGE sql AS $$
  SELECT coalesce(string_agg(d.title, ',' ORDER BY d.title), '')
  FROM deals d JOIN co_snap s ON s.id = d.id
  WHERE d.position IS DISTINCT FROM s.position;
$$;

SELECT pg_temp.snap();
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000001', true);
-- Old goes between Agent card and Recent.
SELECT move_deal(pg_temp.id('Old'), pg_temp.id('due'), pg_temp.id('Agent card'), pg_temp.id('Recent'), NULL);
RESET ROLE;
SELECT pg_temp.expect('reorder: Old between Agent card and Recent', pg_temp.cards('due'), 'Agent card,Old,Recent,Middle');
SELECT pg_temp.expect('reorder wrote exactly one row', pg_temp.changed(), 'Old');
SELECT pg_temp.expect('reorder left updated_at alone',
  (SELECT (d.updated_at = s.updated_at)::text FROM deals d JOIN co_snap s ON s.id = d.id WHERE d.id = pg_temp.id('Old')), 'true');
SELECT pg_temp.expect('reorder is one "reorder" entry with the stage it stayed in',
  (SELECT string_agg(action || ' ' || (changes->'stage_id'->>0 = pg_temp.id('due')::text)::text || ' '
                     || (changes->'stage_id'->>1 = pg_temp.id('due')::text)::text || ' ' || actor_name, ';')
   FROM audit_log WHERE record_id = pg_temp.id('Old')::text AND action IN ('reorder', 'update')),
  'reorder true true Owner');

-- To the top and to the bottom of the same stage.
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000002', true);
SELECT move_deal(pg_temp.id('Middle'), pg_temp.id('due'), NULL, pg_temp.id('Agent card'), NULL);
SELECT move_deal(pg_temp.id('Agent card'), pg_temp.id('due'), pg_temp.id('Recent'), NULL, NULL);
RESET ROLE;
SELECT pg_temp.expect('admin: Middle to the top, Agent card to the bottom', pg_temp.cards('due'), 'Middle,Old,Recent,Agent card');

-- ------------------------------------------------------------
-- 4. Moves to another stage.
-- ------------------------------------------------------------
SELECT pg_temp.snap();
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000001', true);
-- Ordinary board: Recent into Reminded (empty), then Old under it.
SELECT move_deal(pg_temp.id('Recent'), pg_temp.id('reminded'), NULL, NULL, NULL);
SELECT move_deal(pg_temp.id('Old'), pg_temp.id('reminded'), pg_temp.id('Recent'), NULL, NULL);
-- And Middle between them.
SELECT move_deal(pg_temp.id('Middle'), pg_temp.id('reminded'), pg_temp.id('Recent'), pg_temp.id('Old'), NULL);
RESET ROLE;
SELECT pg_temp.expect('stage move lands where dropped', pg_temp.cards('reminded'), 'Recent,Middle,Old');
SELECT pg_temp.expect('Due soon keeps the rest', pg_temp.cards('due'), 'Agent card');
SELECT pg_temp.expect('ordinary board: status stays open', (SELECT string_agg(DISTINCT status, ',') FROM deals WHERE stage_id = pg_temp.id('reminded')), 'open');
SELECT pg_temp.expect('a stage move is an "update" with the stage from -> to, no position',
  (SELECT string_agg(action || ' ' || (changes->'stage_id'->>0 = pg_temp.id('due')::text)::text || ' '
                     || (changes->'stage_id'->>1 = pg_temp.id('reminded')::text)::text || ' ' || (changes ? 'position')::text, ';')
   FROM audit_log WHERE record_id = pg_temp.id('Middle')::text AND action = 'update' AND changes ? 'stage_id'
     AND (changes->'stage_id'->>1) = pg_temp.id('reminded')::text),
  'update true true false');
SELECT pg_temp.expect('no "reorder" entry for a stage move',
  (SELECT count(*) FROM audit_log WHERE record_id = pg_temp.id('Recent')::text AND action = 'reorder')::text, '0');
SELECT pg_temp.expect('no activity entry anywhere lists position',
  (SELECT count(*) FROM audit_log WHERE record_table = 'deals' AND changes ? 'position')::text, '0');
SELECT pg_temp.expect('a stage move stamps updated_at',
  (SELECT (d.updated_at > s.updated_at OR d.updated_at = now())::text FROM deals d JOIN co_snap s ON s.id = d.id WHERE d.id = pg_temp.id('Recent')), 'true');

-- Opportunity: Fresh to Call booked (stamp), Waiting to Lost (reason),
-- Replied to Won, then Waiting back to New (open again).
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000001', true);
SELECT move_deal(pg_temp.id('Fresh'), pg_temp.id('opp_call_booked'), NULL, NULL, NULL);
SELECT move_deal(pg_temp.id('Waiting'), pg_temp.id('opp_lost'), NULL, NULL, 'price');
SELECT move_deal(pg_temp.id('Replied'), pg_temp.id('opp_won'), NULL, NULL, 'price');
RESET ROLE;
SELECT pg_temp.expect('Call booked stamps call_booked_at',
  (SELECT (call_booked_at IS NOT NULL)::text || ' ' || status FROM deals WHERE id = pg_temp.id('Fresh')), 'true open');
SELECT pg_temp.expect('Lost: status lost with the reason, closed_at set',
  (SELECT status || ' ' || lost_reason || ' ' || (closed_at IS NOT NULL)::text FROM deals WHERE id = pg_temp.id('Waiting')), 'lost price true');
SELECT pg_temp.expect('Won: status won, no lost reason',
  (SELECT status || ' ' || coalesce(lost_reason, '-') FROM deals WHERE id = pg_temp.id('Replied')), 'won -');
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000001', true);
SELECT move_deal(pg_temp.id('Waiting'), pg_temp.id('opp_new'), pg_temp.id('Overdue'), NULL, NULL);
RESET ROLE;
SELECT pg_temp.expect('back to New: open, no reason, no closed_at',
  (SELECT status || ' ' || coalesce(lost_reason, '-') || ' ' || (closed_at IS NULL)::text FROM deals WHERE id = pg_temp.id('Waiting')), 'open - true');
SELECT pg_temp.expect('back in New right under Overdue', pg_temp.cards('opp_new'), 'From WhatsApp,Overdue,Waiting,No chat');

-- A stage change made another way (the deal form's plain UPDATE) goes
-- to the top of the new stage.
UPDATE deals SET stage_id = pg_temp.id('reminded') WHERE id = pg_temp.id('Agent card');
SELECT pg_temp.expect('plain stage change: top of the new stage', pg_temp.cards('reminded'), 'Agent card,Recent,Middle,Old');

-- ------------------------------------------------------------
-- 5. Two people at once: the second works from a screen that is out
--    of date and still keeps its move, next to the card it chose.
-- ------------------------------------------------------------
-- Both see Reminded as Agent card, Recent, Middle, Old.
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000001', true);
-- Owner drops Old between Agent card and Recent.
SELECT move_deal(pg_temp.id('Old'), pg_temp.id('reminded'), pg_temp.id('Agent card'), pg_temp.id('Recent'), NULL);
SELECT set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000002', true);
-- Admin, not yet seeing that, drops Middle between Agent card and Recent too.
SELECT move_deal(pg_temp.id('Middle'), pg_temp.id('reminded'), pg_temp.id('Agent card'), pg_temp.id('Recent'), NULL);
RESET ROLE;
SELECT pg_temp.expect('both moves kept (the later one right under the card it was dropped under)',
  pg_temp.cards('reminded'), 'Agent card,Middle,Old,Recent');
-- Its upper neighbour gone meanwhile: lands above the lower one.
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000001', true);
SELECT move_deal(pg_temp.id('Recent'), pg_temp.id('reminded'), pg_temp.id('Overdue'), pg_temp.id('Old'), NULL);
RESET ROLE;
SELECT pg_temp.expect('neighbour above gone: lands above the one below', pg_temp.cards('reminded'), 'Agent card,Middle,Recent,Old');

-- ------------------------------------------------------------
-- 6. The same gap again and again: the stage is renumbered when it
--    runs out, the order stays right and each move is logged once.
--    Run as the app runs it: an agent (role authenticated, under RLS),
--    on the agent's own cards, with a card the agent can't see below
--    them (Alone, the owner's): the renumbering (definer) keeps that
--    one in its place too.
-- ------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000003', true);
INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title)
VALUES ('ffffffff-7600-4000-8000-000000000003', pg_temp.id('acct'), pg_temp.id('agent_contact'), pg_temp.id('renewals'), pg_temp.id('renewed'), 'Agent two');
INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title)
VALUES ('ffffffff-7600-4000-8000-000000000003', pg_temp.id('acct'), pg_temp.id('agent_contact'), pg_temp.id('renewals'), pg_temp.id('renewed'), 'Agent one');
INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title)
VALUES ('ffffffff-7600-4000-8000-000000000003', pg_temp.id('acct'), pg_temp.id('agent_contact'), pg_temp.id('renewals'), pg_temp.id('renewed'), 'Agent top');
INSERT INTO co_ids SELECT title, id FROM deals WHERE stage_id = pg_temp.id('renewed') AND title LIKE 'Agent %';
SELECT pg_temp.expect('the agent sees only their three cards in Renewed', pg_temp.cards('renewed'), 'Agent top,Agent one,Agent two');
RESET ROLE;
SELECT pg_temp.expect('Renewed for everyone: the agent''s cards above Alone', pg_temp.cards('renewed'), 'Agent top,Agent one,Agent two,Alone');

-- The agent can't read the activity log; count it as postgres.
CREATE TEMP TABLE co_count AS
  SELECT count(*)::int AS n FROM audit_log WHERE action = 'reorder' AND actor_user_id = 'ffffffff-7600-4000-8000-000000000003';
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  i INT;
BEGIN
  PERFORM set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000003', true);
  IF current_user <> 'authenticated' THEN
    RAISE EXCEPTION 'section 6 runs as %, not authenticated', current_user;
  END IF;
  -- Alternately drop Agent two and Agent one right under Agent top, so
  -- the gap under it halves each time.
  FOR i IN 1..70 LOOP
    IF i % 2 = 1 THEN
      PERFORM move_deal(pg_temp.id('Agent two'), pg_temp.id('renewed'), pg_temp.id('Agent top'), pg_temp.id('Agent one'), NULL);
    ELSE
      PERFORM move_deal(pg_temp.id('Agent one'), pg_temp.id('renewed'), pg_temp.id('Agent top'), pg_temp.id('Agent two'), NULL);
    END IF;
  END LOOP;
  PERFORM pg_temp.expect('after 70 drops into the same gap (as the agent sees it)', pg_temp.cards('renewed'), 'Agent top,Agent one,Agent two');
END $$;
RESET ROLE;
SELECT pg_temp.expect('the moves renumbered the stage, the card hidden from the agent too (Alone was at 0)',
  (SELECT position::text FROM deals WHERE id = pg_temp.id('Alone')), '4096');

-- The agent can respace the stage directly too: same order, nothing logged.
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000003', true);
SELECT renumber_stage_cards(pg_temp.id('renewed'));
SELECT pg_temp.expect('a direct renumber keeps the order', pg_temp.cards('renewed'), 'Agent top,Agent one,Agent two');
SELECT set_config('app.user_id', '', true);
RESET ROLE;
SELECT pg_temp.expect('70 moves, 70 reorder entries by the agent (renumbering, and the direct renumber, log nothing)',
  ((SELECT count(*) FROM audit_log WHERE action = 'reorder' AND actor_user_id = 'ffffffff-7600-4000-8000-000000000003') - (SELECT n FROM co_count))::text, '70');
SELECT pg_temp.expect('Renewed for everyone after the renumbering: Alone still last', pg_temp.cards('renewed'), 'Agent top,Agent one,Agent two,Alone');
SELECT pg_temp.expect('the renumbering spaced every card, the hidden one too',
  (SELECT string_agg(position::text, ',' ORDER BY position) FROM deals WHERE stage_id = pg_temp.id('renewed')), '1024,2048,3072,4096');
SELECT pg_temp.expect('no activity entry for the hidden card',
  (SELECT count(*) FROM audit_log WHERE record_id = pg_temp.id('Alone')::text AND action <> 'create')::text, '0');

-- Ties (two cards with the same place) are split before a drop between them.
UPDATE deals SET position = (SELECT position FROM deals WHERE id = pg_temp.id('Agent card'))
WHERE id = pg_temp.id('Middle');
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000001', true);
SELECT move_deal(pg_temp.id('Old'), pg_temp.id('reminded'), pg_temp.id('Agent card'), pg_temp.id('Middle'), NULL);
RESET ROLE;
SELECT pg_temp.expect('a drop between two tied cards lands between them',
  (SELECT string_agg(title, ',' ORDER BY position, created_at DESC, id) FROM deals
   WHERE stage_id = pg_temp.id('reminded') AND title IN ('Agent card', 'Old', 'Middle')),
  CASE WHEN (SELECT created_at FROM deals WHERE id = pg_temp.id('Agent card')) >= (SELECT created_at FROM deals WHERE id = pg_temp.id('Middle'))
    THEN 'Agent card,Old,Middle' ELSE 'Middle,Old,Agent card' END);

-- ------------------------------------------------------------
-- 7. Who can't.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp.refused(p_label TEXT, p_user TEXT, p_deal UUID, p_stage UUID, p_code TEXT) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE
  v_before TEXT;
BEGIN
  -- Read as the owner, who sees every card of the account.
  PERFORM set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000001', true);
  v_before := (SELECT string_agg(id::text || stage_id::text || position::text, ',' ORDER BY id) FROM deals);
  PERFORM set_config('app.user_id', p_user, true);
  BEGIN
    PERFORM move_deal(p_deal, p_stage, NULL, NULL, NULL);
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> p_code THEN
      RAISE EXCEPTION '%: failed with % (%), expected %', p_label, SQLSTATE, SQLERRM, p_code;
    END IF;
    PERFORM set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000001', true);
    IF (SELECT string_agg(id::text || stage_id::text || position::text, ',' ORDER BY id) FROM deals) IS DISTINCT FROM v_before THEN
      RAISE EXCEPTION '%: refused but a card moved', p_label;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION '%: was allowed', p_label;
END $$;

SET LOCAL ROLE authenticated;
SELECT pg_temp.refused('viewer moves a card', 'ffffffff-7600-4000-8000-000000000004', pg_temp.id('Old'), pg_temp.id('due'), '42501');
SELECT pg_temp.refused('agent moves a card hidden from them', 'ffffffff-7600-4000-8000-000000000003', pg_temp.id('Old'), pg_temp.id('due'), '22023');
SELECT pg_temp.refused('outsider moves our card', 'ffffffff-7600-4000-8000-000000000005', pg_temp.id('Old'), pg_temp.id('due'), '22023');
SELECT pg_temp.refused('owner moves another account''s card', 'ffffffff-7600-4000-8000-000000000001', pg_temp.id('their_card'), pg_temp.id('due'), '22023');
SELECT pg_temp.refused('a stage from another board', 'ffffffff-7600-4000-8000-000000000001', pg_temp.id('Old'), pg_temp.id('opp_new'), '22023');
SELECT pg_temp.refused('a stage from another account', 'ffffffff-7600-4000-8000-000000000001', pg_temp.id('Old'), pg_temp.id('theirs_stage'), '22023');
-- The agent can move their own card.
SELECT set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000003', true);
SELECT move_deal(pg_temp.id('Agent card'), pg_temp.id('due'), NULL, NULL, NULL);
SELECT pg_temp.expect('agent moves their own card', pg_temp.cards('due'), 'Agent card');
-- Renumbering: viewers and outsiders can't.
SELECT set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000004', true);
DO $$
BEGIN
  BEGIN
    PERFORM renumber_stage_cards(pg_temp.id('reminded'));
    RAISE EXCEPTION 'a viewer renumbered a stage';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END $$;
SELECT set_config('app.user_id', 'ffffffff-7600-4000-8000-000000000005', true);
DO $$
BEGIN
  BEGIN
    PERFORM renumber_stage_cards(pg_temp.id('reminded'));
    RAISE EXCEPTION 'an outsider renumbered a stage';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END $$;
RESET ROLE;
SELECT set_config('app.user_id', '', true);

-- Signed-out callers can't call either.
SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM move_deal(gen_random_uuid(), gen_random_uuid(), NULL, NULL, NULL);
    RAISE EXCEPTION 'anon can call move_deal';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM renumber_stage_cards(gen_random_uuid());
    RAISE EXCEPTION 'anon can call renumber_stage_cards';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

SELECT 'card order: passed' AS result;

ROLLBACK;
