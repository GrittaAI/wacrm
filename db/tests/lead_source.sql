-- lead_source.sql
--
-- Migration 080: lead source on every contact and card.
--
--   - filling: a contact made by a person with no source is "manual",
--     one made by the system "other"; a card with none takes its
--     contact's source and detail; a given source is kept; the list and
--     the detail's shape are checked
--   - the first source is never overwritten by the system (webhook, API,
--     website form: no person signed in), source and detail both; a
--     person can change it
--   - who may change it by hand: owner, admin and an agent with the
--     contact; a viewer, an agent without the contact and another
--     account can't (RLS leaves the row as it was)
--   - activity: a person's change shows on the card's history under
--     Edits (contact and card entries), with before and after; the
--     system's refused overwrite writes nothing
--   - open_enquiry_for_contact stamps the card with the message's source
--     (WhatsApp by default, Website from the form, Meta ad with the ad)
--     while the contact keeps its first; refuses an unknown source
--   - the Dashboard's leadsBySource: per source, the period's leads, won
--     and won value; an agent counts only the cards they can see; a
--     viewer counts all; the per-source leads add up to the Leads tile;
--     a card assigned to an agent's profile (079's rule) counts for them
--   - the Contacts filter (filter_contacts_by_tags with p_lead_sources)
--   - the website form: settings only for owners and admins (one key per
--     account, kept between calls, a country code from the currency),
--     origins checked, a new key replaces the old; nobody signed in can
--     read website_forms directly; the hourly cap on new contacts from
--     the form (website_form_take_slot), the limit per known person
--     (website_form_take_known: three an hour, each also an account
--     slot) and the refused-site notice (website_form_note_refused, at
--     most every 10 minutes; cleared when the site, www or not, is
--     added, or by Dismiss), all three for the server only
--   - back-fill (backfill_lead_sources): ad referral -> meta_ad, made
--     with others by one person at one moment (an import) -> import,
--     made by a person -> manual, chat started by them -> whatsapp, else other,
--     all flagged backfill; cards: ad near the card -> meta_ad, made by a
--     person -> the contact's, Opportunity card with a chat -> whatsapp,
--     else the contact's; run in the migration's sixteen slices per table
--
-- Runs as the app does (role authenticated, app.user_id set), inside
-- one transaction that rolls back. Run from the repo root:
--   psql -v ON_ERROR_STOP=1 -q -f db/tests/lead_source.sql

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('ffffffff-7900-4000-8000-000000000001', 'ls-owner@example.test',    '{"full_name":"Asha Owner"}'),
  ('ffffffff-7900-4000-8000-000000000002', 'ls-admin@example.test',    '{"full_name":"Priya Admin"}'),
  ('ffffffff-7900-4000-8000-000000000003', 'ls-agent@example.test',    '{"full_name":"Ritu Agent"}'),
  ('ffffffff-7900-4000-8000-000000000004', 'ls-viewer@example.test',   '{"full_name":"Vik Viewer"}'),
  ('ffffffff-7900-4000-8000-000000000005', 'ls-outsider@example.test', '{"full_name":"Olga Outsider"}');

UPDATE profiles p
SET account_id = a.id,
    account_role = CASE p.user_id
      WHEN 'ffffffff-7900-4000-8000-000000000002' THEN 'admin'::account_role_enum
      WHEN 'ffffffff-7900-4000-8000-000000000004' THEN 'viewer'::account_role_enum
      ELSE 'agent'::account_role_enum
    END
FROM accounts a
WHERE a.owner_user_id = 'ffffffff-7900-4000-8000-000000000001'
  AND p.user_id IN ('ffffffff-7900-4000-8000-000000000002', 'ffffffff-7900-4000-8000-000000000003',
                    'ffffffff-7900-4000-8000-000000000004');
DELETE FROM accounts WHERE owner_user_id IN ('ffffffff-7900-4000-8000-000000000002', 'ffffffff-7900-4000-8000-000000000003',
                                             'ffffffff-7900-4000-8000-000000000004');

CREATE TEMP TABLE ls_ids (name TEXT PRIMARY KEY, id UUID);
GRANT ALL ON ls_ids TO authenticated;

CREATE OR REPLACE FUNCTION pg_temp.id(p_name TEXT) RETURNS UUID
LANGUAGE sql AS $$ SELECT id FROM ls_ids WHERE name = p_name $$;

CREATE OR REPLACE FUNCTION pg_temp.expect(p_label TEXT, p_got TEXT, p_want TEXT) RETURNS VOID
LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    RAISE EXCEPTION '%: got %, expected %', p_label, p_got, p_want;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.who(p_n INT) RETURNS TEXT
LANGUAGE sql AS $$ SELECT 'ffffffff-7900-4000-8000-00000000000' || p_n $$;

-- Source of a row, read as postgres.
CREATE OR REPLACE FUNCTION pg_temp.csrc(p_contact UUID) RETURNS TEXT
LANGUAGE sql AS $$ SELECT lead_source || ' ' || lead_source_detail::text FROM contacts WHERE id = p_contact $$;
CREATE OR REPLACE FUNCTION pg_temp.dsrc(p_deal UUID) RETURNS TEXT
LANGUAGE sql AS $$ SELECT lead_source || ' ' || lead_source_detail::text FROM deals WHERE id = p_deal $$;

-- leadsBySource for a member, as "source:leads/won/value" in order.
CREATE OR REPLACE FUNCTION pg_temp.by_source(p_user INT, p_days INT) RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE v JSONB;
BEGIN
  PERFORM set_config('app.user_id', pg_temp.who(p_user), true);
  PERFORM set_config('role', 'authenticated', true);
  v := dashboard_overview(p_days, 'UTC') -> 'sales';
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('app.user_id', '', true);
  RETURN (SELECT coalesce(string_agg((e ->> 'source') || ':' || (e ->> 'leads') || '/' || (e ->> 'won') || '/' || (e ->> 'wonValue'), ' '
                                     ORDER BY ord), '')
          FROM jsonb_array_elements(v -> 'leadsBySource') WITH ORDINALITY AS t(e, ord))
         || ' total=' || (v ->> 'leads');
END $$;

-- ------------------------------------------------------------
-- Setup as postgres: the account and its Opportunity board.
-- Ritu (agent) has Karan's chat.
-- ------------------------------------------------------------
DO $$
DECLARE
  v_acct UUID := (SELECT id FROM accounts WHERE owner_user_id = 'ffffffff-7900-4000-8000-000000000001');
  v_other UUID := (SELECT id FROM accounts WHERE owner_user_id = 'ffffffff-7900-4000-8000-000000000005');
  v_owner UUID := 'ffffffff-7900-4000-8000-000000000001';
  v_opp UUID;
  v_id UUID;
BEGIN
  IF v_acct IS NULL OR v_other IS NULL THEN
    RAISE EXCEPTION 'signup did not create the test accounts';
  END IF;
  INSERT INTO ls_ids VALUES ('acct', v_acct), ('other_acct', v_other);
  v_opp := ensure_enquiries_pipeline(v_acct);
  INSERT INTO ls_ids VALUES ('opp', v_opp);
  INSERT INTO ls_ids SELECT 'opp_' || stage_key, id FROM pipeline_stages WHERE pipeline_id = v_opp;

  PERFORM set_config('app.user_id', '', true);
  -- The webhook's way: a source given.
  INSERT INTO contacts (user_id, account_id, phone, name, lead_source, lead_source_detail)
    VALUES (v_owner, v_acct, '+919800079001', 'Karan Mehta', 'whatsapp', '{}') RETURNING id INTO v_id;
  INSERT INTO ls_ids VALUES ('karan', v_id);
  INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id)
    VALUES (v_owner, v_acct, v_id, 'ffffffff-7900-4000-8000-000000000003') RETURNING id INTO v_id;
  INSERT INTO ls_ids VALUES ('karan_chat', v_id);
  -- An ad lead.
  INSERT INTO contacts (user_id, account_id, phone, name, lead_source, lead_source_detail)
    VALUES (v_owner, v_acct, '+919800079002', 'Meera Iyer', 'meta_ad', '{"ad_id":"120","ad_name":"New Year fat loss"}') RETURNING id INTO v_id;
  INSERT INTO ls_ids VALUES ('meera', v_id);
  -- No source, no person: other.
  INSERT INTO contacts (user_id, account_id, phone, name) VALUES (v_owner, v_acct, '+919800079003', 'Sys Made') RETURNING id INTO v_id;
  INSERT INTO ls_ids VALUES ('sys', v_id);
END $$;

-- ------------------------------------------------------------
-- 1. Filling, and the checks.
-- ------------------------------------------------------------
SELECT pg_temp.expect('system-made contact with no source', pg_temp.csrc(pg_temp.id('sys')), 'other {}');
SELECT pg_temp.expect('given source kept', pg_temp.csrc(pg_temp.id('meera')), 'meta_ad {"ad_id": "120", "ad_name": "New Year fat loss"}');

SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', pg_temp.who(1), true);
INSERT INTO contacts (user_id, account_id, phone, name)
  VALUES (pg_temp.who(1)::uuid, pg_temp.id('acct'), '+919800079004', 'Hand Made');
RESET ROLE;
INSERT INTO ls_ids SELECT 'hand', id FROM contacts WHERE phone = '+919800079004';
SELECT pg_temp.expect('person-made contact with no source', pg_temp.csrc(pg_temp.id('hand')), 'manual {}');

DO $$
BEGIN
  BEGIN
    INSERT INTO contacts (user_id, account_id, phone, lead_source)
      VALUES ('ffffffff-7900-4000-8000-000000000001', pg_temp.id('acct'), '+919800079099', 'tiktok');
    RAISE EXCEPTION 'an unknown lead source was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO contacts (user_id, account_id, phone, lead_source, lead_source_detail)
      VALUES ('ffffffff-7900-4000-8000-000000000001', pg_temp.id('acct'), '+919800079098', 'website', '["x"]');
    RAISE EXCEPTION 'a detail that is not an object was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

-- A card with no source takes its contact's (system and person alike).
DO $$
DECLARE v UUID;
BEGIN
  PERFORM set_config('app.user_id', '', true);
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title)
    VALUES ('ffffffff-7900-4000-8000-000000000001', pg_temp.id('acct'), pg_temp.id('meera'), pg_temp.id('opp'), pg_temp.id('opp_new'), 'Meera')
    RETURNING id INTO v;
  INSERT INTO ls_ids VALUES ('meera_card', v);
  PERFORM pg_temp.expect('system card takes the contact''s source', pg_temp.dsrc(v),
    'meta_ad {"ad_id": "120", "ad_name": "New Year fat loss"}');
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', pg_temp.who(1), true);
INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title)
  VALUES (pg_temp.who(1)::uuid, pg_temp.id('acct'), pg_temp.id('hand'), pg_temp.id('opp'), pg_temp.id('opp_new'), 'Hand card');
RESET ROLE;
INSERT INTO ls_ids SELECT 'hand_card', id FROM deals WHERE title = 'Hand card';
SELECT pg_temp.expect('person-made card takes the contact''s source', pg_temp.dsrc(pg_temp.id('hand_card')), 'manual {}');

-- ------------------------------------------------------------
-- 2. open_enquiry_for_contact: the card gets the message's source.
-- ------------------------------------------------------------
DO $$
DECLARE v UUID;
BEGIN
  PERFORM set_config('app.user_id', '', true);
  v := open_enquiry_for_contact(pg_temp.id('acct'), pg_temp.id('karan'), pg_temp.id('karan_chat'));
  INSERT INTO ls_ids VALUES ('karan_card', v);
  PERFORM pg_temp.expect('enquiry card defaults to WhatsApp', pg_temp.dsrc(v), 'whatsapp {}');

  -- The website form opens Sys Made's card with page and campaign.
  v := open_enquiry_for_contact(pg_temp.id('acct'), pg_temp.id('sys'), NULL, 'website',
                                '{"page_url":"https://coach.example/join","utm_campaign":"newyear"}'::jsonb);
  INSERT INTO ls_ids VALUES ('sys_card', v);
  PERFORM pg_temp.expect('website card', pg_temp.dsrc(v), 'website {"page_url": "https://coach.example/join", "utm_campaign": "newyear"}');
  PERFORM pg_temp.expect('the contact keeps its first source', pg_temp.csrc(pg_temp.id('sys')), 'other {}');

  BEGIN
    PERFORM open_enquiry_for_contact(pg_temp.id('acct'), pg_temp.id('hand'), NULL, 'tiktok', NULL);
    RAISE EXCEPTION 'an unknown source opened a card';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END $$;

-- Only the system opens enquiries.
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', pg_temp.who(1), true);
DO $$
BEGIN
  PERFORM open_enquiry_for_contact(pg_temp.id('acct'), pg_temp.id('hand'), NULL, 'website', NULL);
  RAISE EXCEPTION 'a person could open an enquiry';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;

-- ------------------------------------------------------------
-- 3. The first source is never overwritten by the system.
-- ------------------------------------------------------------
SELECT set_config('app.user_id', '', true);
UPDATE contacts SET lead_source = 'website', lead_source_detail = '{"page_url":"https://x.example"}' WHERE id = pg_temp.id('karan');
UPDATE deals SET lead_source = 'meta_ad', lead_source_detail = '{"ad_id":"9"}' WHERE id = pg_temp.id('karan_card');
-- Other fields still change.
UPDATE contacts SET name = 'Karan M' WHERE id = pg_temp.id('karan');
SELECT pg_temp.expect('system overwrite of a contact source', pg_temp.csrc(pg_temp.id('karan')), 'whatsapp {}');
SELECT pg_temp.expect('system overwrite of a card source', pg_temp.dsrc(pg_temp.id('karan_card')), 'whatsapp {}');
SELECT pg_temp.expect('system still edits other fields', (SELECT name FROM contacts WHERE id = pg_temp.id('karan')), 'Karan M');
SELECT pg_temp.expect('a refused overwrite writes no activity',
  (SELECT count(*)::text FROM audit_log
   WHERE record_id IN (pg_temp.id('karan')::text, pg_temp.id('karan_card')::text)
     AND action = 'update' AND (changes ? 'lead_source' OR changes ? 'lead_source_detail')), '0');

-- ------------------------------------------------------------
-- 4. Who may change it by hand.
-- ------------------------------------------------------------
SET LOCAL ROLE authenticated;

-- Viewer: nothing changes.
SELECT set_config('app.user_id', pg_temp.who(4), true);
UPDATE contacts SET lead_source = 'referral' WHERE id = pg_temp.id('karan');
UPDATE deals SET lead_source = 'referral' WHERE id = pg_temp.id('karan_card');
-- Another account: nothing changes.
SELECT set_config('app.user_id', pg_temp.who(5), true);
UPDATE contacts SET lead_source = 'referral' WHERE id = pg_temp.id('karan');
-- An agent without the contact (Meera is not Ritu's): nothing changes.
SELECT set_config('app.user_id', pg_temp.who(3), true);
UPDATE contacts SET lead_source = 'referral' WHERE id = pg_temp.id('meera');
RESET ROLE;
SELECT pg_temp.expect('viewer / outsider left the contact alone', pg_temp.csrc(pg_temp.id('karan')), 'whatsapp {}');
SELECT pg_temp.expect('viewer left the card alone', pg_temp.dsrc(pg_temp.id('karan_card')), 'whatsapp {}');
SELECT pg_temp.expect('agent without the contact left it alone', split_part(pg_temp.csrc(pg_temp.id('meera')), ' ', 1), 'meta_ad');

-- The agent with Karan's chat changes his source to Referral (by Meera),
-- and the card's to Meta ad; the admin corrects Meera's card.
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', pg_temp.who(3), true);
UPDATE contacts SET lead_source = 'referral',
  lead_source_detail = jsonb_build_object('referred_by_contact_id', pg_temp.id('meera'))
  WHERE id = pg_temp.id('karan');
UPDATE deals SET lead_source = 'meta_ad', lead_source_detail = '{"ad_name":"Promo"}' WHERE id = pg_temp.id('karan_card');
SELECT set_config('app.user_id', pg_temp.who(2), true);
UPDATE deals SET lead_source = 'referral' WHERE id = pg_temp.id('meera_card');
RESET ROLE;
SELECT pg_temp.expect('agent changed the contact', split_part(pg_temp.csrc(pg_temp.id('karan')), ' ', 1), 'referral');
SELECT pg_temp.expect('agent changed the card', pg_temp.dsrc(pg_temp.id('karan_card')), 'meta_ad {"ad_name": "Promo"}');
SELECT pg_temp.expect('admin changed a card', split_part(pg_temp.dsrc(pg_temp.id('meera_card')), ' ', 1), 'referral');
SELECT pg_temp.expect('the contact kept its own source', split_part(pg_temp.csrc(pg_temp.id('meera')), ' ', 1), 'meta_ad');

-- ------------------------------------------------------------
-- 5. The hand edits are on the card's history, under Edits.
-- ------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', pg_temp.who(1), true);
DO $$
DECLARE r RECORD; n INT := 0;
BEGIN
  FOR r IN SELECT * FROM card_activity(pg_temp.id('karan_card'), 'edit', NULL, NULL, 100, 'UTC') LOOP
    IF r.record_table = 'contacts' AND r.changes ? 'lead_source' THEN
      PERFORM pg_temp.expect('contact entry: before/after', (r.changes -> 'lead_source')::text, '["whatsapp", "referral"]');
      PERFORM pg_temp.expect('contact entry: by the agent', r.actor_user_id::text, pg_temp.who(3));
      PERFORM pg_temp.expect('contact entry: kinds', array_to_string(r.kinds, ','), 'edit');
      n := n + 1;
    ELSIF r.record_table = 'deals' AND r.changes ? 'lead_source' THEN
      PERFORM pg_temp.expect('card entry: before/after', (r.changes -> 'lead_source')::text, '["whatsapp", "meta_ad"]');
      PERFORM pg_temp.expect('card entry: detail too', (r.changes -> 'lead_source_detail')::text, '[{}, {"ad_name": "Promo"}]');
      PERFORM pg_temp.expect('card entry: kinds', array_to_string(r.kinds, ','), 'edit');
      n := n + 1;
    END IF;
  END LOOP;
  PERFORM pg_temp.expect('both lead source entries under Edits', n::text, '2');
  -- The created entry names the website for the form's card.
  PERFORM pg_temp.expect('website card created entry carries its source',
    (SELECT (changes -> 'lead_source' ->> 1) FROM card_activity(pg_temp.id('sys_card'), 'all', NULL, NULL, 100, 'UTC')
     WHERE record_table = 'deals' AND action = 'create'), 'website');
END $$;
RESET ROLE;

-- ------------------------------------------------------------
-- 6. Dashboard: leads by source, per role.
--    Opportunity cards in the period: Karan (meta_ad now, agent's),
--    Meera (referral), Sys Made (website), Hand Made (manual), plus
--    one won WhatsApp card worth 18000 on a new contact, and an old
--    card outside 7 days.
-- ------------------------------------------------------------
DO $$
DECLARE v_c UUID; v_d UUID;
BEGIN
  PERFORM set_config('app.user_id', '', true);
  INSERT INTO contacts (user_id, account_id, phone, name, lead_source)
    VALUES ('ffffffff-7900-4000-8000-000000000001', pg_temp.id('acct'), '+919800079005', 'Won Lead', 'whatsapp') RETURNING id INTO v_c;
  v_d := open_enquiry_for_contact(pg_temp.id('acct'), v_c, NULL);
  UPDATE deals SET stage_id = pg_temp.id('opp_won'), status = 'won', value = 18000, closed_at = now() WHERE id = v_d;
  INSERT INTO contacts (user_id, account_id, phone, name, lead_source)
    VALUES ('ffffffff-7900-4000-8000-000000000001', pg_temp.id('acct'), '+919800079006', 'Old Lead', 'whatsapp') RETURNING id INTO v_c;
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, created_at)
    VALUES ('ffffffff-7900-4000-8000-000000000001', pg_temp.id('acct'), v_c, pg_temp.id('opp'), pg_temp.id('opp_new'), 'Old', now() - interval '20 days');
END $$;

SELECT pg_temp.expect('owner, 7 days', pg_temp.by_source(1, 7),
  'manual:1/0/0 meta_ad:1/0/0 referral:1/0/0 website:1/0/0 whatsapp:1/1/18000.00 total=5');
SELECT pg_temp.expect('owner, 30 days', pg_temp.by_source(1, 30),
  'whatsapp:2/1/18000.00 manual:1/0/0 meta_ad:1/0/0 referral:1/0/0 website:1/0/0 total=6');
SELECT pg_temp.expect('viewer counts all', pg_temp.by_source(4, 7),
  'manual:1/0/0 meta_ad:1/0/0 referral:1/0/0 website:1/0/0 whatsapp:1/1/18000.00 total=5');
SELECT pg_temp.expect('agent counts only their card', pg_temp.by_source(3, 7), 'meta_ad:1/0/0 total=1');

-- 079's rule kept: a card assigned to the agent (deals.assigned_to holds
-- their PROFILE id, not their user id) counts for them, with no chat.
DO $$
DECLARE v_c UUID;
BEGIN
  PERFORM set_config('app.user_id', '', true);
  INSERT INTO contacts (user_id, account_id, phone, name, lead_source)
    VALUES ('ffffffff-7900-4000-8000-000000000001', pg_temp.id('acct'), '+919800079007', 'Assigned Lead', 'referral') RETURNING id INTO v_c;
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, assigned_to)
    VALUES ('ffffffff-7900-4000-8000-000000000001', pg_temp.id('acct'), v_c, pg_temp.id('opp'), pg_temp.id('opp_new'), 'Assigned',
            (SELECT id FROM profiles WHERE user_id = 'ffffffff-7900-4000-8000-000000000003'));
END $$;
SELECT pg_temp.expect('agent counts a card assigned to their profile', pg_temp.by_source(3, 7), 'meta_ad:1/0/0 referral:1/0/0 total=2');

-- ------------------------------------------------------------
-- 7. The Contacts filter, with a tag (filter_contacts_by_tags; the
--    page filters with a plain lead_source = ... without tags).
-- ------------------------------------------------------------
DO $$
DECLARE v_tag UUID;
BEGIN
  INSERT INTO tags (user_id, account_id, name) VALUES ('ffffffff-7900-4000-8000-000000000001', pg_temp.id('acct'), 'Fitness')
    RETURNING id INTO v_tag;
  INSERT INTO ls_ids VALUES ('fitness', v_tag);
  INSERT INTO contact_tags (contact_id, tag_id)
    SELECT id, v_tag FROM contacts WHERE id IN (pg_temp.id('meera'), pg_temp.id('hand'), pg_temp.id('sys'), pg_temp.id('karan'));
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('app.user_id', pg_temp.who(1), true);
SELECT pg_temp.expect('filter by meta_ad',
  (SELECT string_agg((contact).name, ',' ORDER BY (contact).name)
   FROM filter_contacts_by_tags(ARRAY[pg_temp.id('fitness')], NULL, 50, 0, ARRAY['meta_ad'])),
  'Meera Iyer');
SELECT pg_temp.expect('filter by two sources',
  (SELECT string_agg((contact).name, ',' ORDER BY (contact).name)
   FROM filter_contacts_by_tags(ARRAY[pg_temp.id('fitness')], NULL, 50, 0, ARRAY['manual', 'other'])),
  'Hand Made,Sys Made');
SELECT pg_temp.expect('no source filter: every tagged contact',
  (SELECT count(*)::text FROM filter_contacts_by_tags(ARRAY[pg_temp.id('fitness')], NULL, 50, 0, NULL)), '4');
SELECT pg_temp.expect('the old four-argument call still works',
  (SELECT count(*)::text FROM filter_contacts_by_tags(ARRAY[pg_temp.id('fitness')], NULL, 50, 0)), '4');
RESET ROLE;

-- ------------------------------------------------------------
-- 8. The website form's settings.
-- ------------------------------------------------------------
SET LOCAL ROLE authenticated;
DO $$
DECLARE k1 TEXT; k2 TEXT; r RECORD;
BEGIN
  -- Agent, viewer and another account: refused.
  FOREACH k1 IN ARRAY ARRAY['3', '4', '5'] LOOP
    PERFORM set_config('app.user_id', pg_temp.who(k1::int), true);
    BEGIN
      PERFORM website_form_settings(pg_temp.id('acct'));
      RAISE EXCEPTION 'member % read the website form settings', k1;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;

  PERFORM set_config('app.user_id', pg_temp.who(2), true);
  SELECT * INTO r FROM website_form_settings(pg_temp.id('acct'));
  k1 := r.form_key;
  IF k1 !~ '^wf_[0-9a-f]{32}$' THEN RAISE EXCEPTION 'form key looks wrong: %', k1; END IF;
  PERFORM pg_temp.expect('country code from the currency (INR)', r.default_country_code, '91');
  PERFORM pg_temp.expect('no sites at first', array_length(r.allowed_origins, 1)::text, NULL);
  SELECT form_key INTO k2 FROM website_form_settings(pg_temp.id('acct'));
  PERFORM pg_temp.expect('the key is kept', k2, k1);

  SELECT * INTO r FROM update_website_form(pg_temp.id('acct'), ARRAY['https://coach.example', 'http://localhost:3000'], '44');
  PERFORM pg_temp.expect('sites saved (sorted, once each)', array_to_string(r.allowed_origins, ' '), 'http://localhost:3000 https://coach.example');
  PERFORM pg_temp.expect('country code saved', r.default_country_code, '44');
  BEGIN
    PERFORM update_website_form(pg_temp.id('acct'), ARRAY['https://coach.example/path'], '44');
    RAISE EXCEPTION 'a site with a path was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM update_website_form(pg_temp.id('acct'), ARRAY[]::text[], '0');
    RAISE EXCEPTION 'a bad country code was accepted';
  EXCEPTION WHEN check_violation OR invalid_parameter_value THEN NULL;
  END;

  SELECT form_key INTO k2 FROM rotate_website_form_key(pg_temp.id('acct'));
  IF k2 = k1 OR k2 !~ '^wf_[0-9a-f]{32}$' THEN RAISE EXCEPTION 'rotate gave %', k2; END IF;

  -- The table itself is closed to people.
  BEGIN
    PERFORM 1 FROM website_forms;
    RAISE EXCEPTION 'website_forms is readable by a person';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

-- The hourly cap on new contacts from the form (website_form_take_slot):
-- only the server may ask; it says no once the hour's cap is used, and
-- a new hour starts afresh.
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM set_config('app.user_id', pg_temp.who(1), true);
  PERFORM website_form_take_slot(pg_temp.id('acct'));
  RAISE EXCEPTION 'a person asked for a website form slot';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;
DO $$
DECLARE i INT; v_ok BOOLEAN;
BEGIN
  UPDATE website_forms SET hourly_cap = 3, hour_started_at = NULL, hour_count = 0 WHERE account_id = pg_temp.id('acct');
  FOR i IN 1..3 LOOP
    PERFORM pg_temp.expect('slot ' || i || ' of 3', website_form_take_slot(pg_temp.id('acct'))::text, 'true');
  END LOOP;
  PERFORM pg_temp.expect('the fourth in the hour is refused', website_form_take_slot(pg_temp.id('acct'))::text, 'false');
  PERFORM pg_temp.expect('the count stays at the cap', (SELECT hour_count::text FROM website_forms WHERE account_id = pg_temp.id('acct')), '3');
  UPDATE website_forms SET hour_started_at = now() - interval '61 minutes' WHERE account_id = pg_temp.id('acct');
  PERFORM pg_temp.expect('a new hour starts afresh', website_form_take_slot(pg_temp.id('acct'))::text, 'true');
  PERFORM pg_temp.expect('counted from one', (SELECT hour_count::text FROM website_forms WHERE account_id = pg_temp.id('acct')), '1');
  PERFORM pg_temp.expect('an account with no form gets no slot', website_form_take_slot(pg_temp.id('other_acct'))::text, 'false');
END $$;

-- A known person (website_form_take_known): three posts per person per
-- hour, each also a slot of the account's cap; past the cap the
-- person's count is given back. Server only.
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM set_config('app.user_id', pg_temp.who(1), true);
  PERFORM website_form_take_known(pg_temp.id('acct'), pg_temp.id('karan'));
  RAISE EXCEPTION 'a person asked for a known-person slot';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
DO $$
BEGIN
  PERFORM 1 FROM website_form_contact_posts;
  RAISE EXCEPTION 'website_form_contact_posts is readable by a person';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;
DO $$
DECLARE i INT;
BEGIN
  UPDATE website_forms SET hourly_cap = 100, hour_started_at = NULL, hour_count = 0 WHERE account_id = pg_temp.id('acct');
  FOR i IN 1..3 LOOP
    PERFORM pg_temp.expect('known post ' || i || ' of 3', website_form_take_known(pg_temp.id('acct'), pg_temp.id('karan')), 'ok');
  END LOOP;
  PERFORM pg_temp.expect('a fourth for the same person in the hour', website_form_take_known(pg_temp.id('acct'), pg_temp.id('karan')), 'person');
  PERFORM pg_temp.expect('each known post took an account slot', (SELECT hour_count::text FROM website_forms WHERE account_id = pg_temp.id('acct')), '3');
  PERFORM pg_temp.expect('another person has their own three', website_form_take_known(pg_temp.id('acct'), pg_temp.id('meera')), 'ok');
  PERFORM pg_temp.expect('a contact of another account', website_form_take_known(pg_temp.id('other_acct'), pg_temp.id('karan')), 'person');
  UPDATE website_form_contact_posts SET hour_started_at = now() - interval '61 minutes' WHERE contact_id = pg_temp.id('karan');
  PERFORM pg_temp.expect('a new hour for the person', website_form_take_known(pg_temp.id('acct'), pg_temp.id('karan')), 'ok');
  PERFORM pg_temp.expect('counted from one', (SELECT post_count::text FROM website_form_contact_posts WHERE contact_id = pg_temp.id('karan')), '1');
  -- The account's cap used up: busy, and the person's count given back.
  UPDATE website_forms SET hourly_cap = 1, hour_started_at = now(), hour_count = 1 WHERE account_id = pg_temp.id('acct');
  PERFORM pg_temp.expect('the account cap stops a known person', website_form_take_known(pg_temp.id('acct'), pg_temp.id('karan')), 'busy');
  PERFORM pg_temp.expect('the person''s count is given back', (SELECT post_count::text FROM website_form_contact_posts WHERE contact_id = pg_temp.id('karan')), '1');
  UPDATE website_forms SET hourly_cap = 200, hour_started_at = NULL, hour_count = 0 WHERE account_id = pg_temp.id('acct');
END $$;

-- A refused site (website_form_note_refused, round 4): every call adds
-- its count (the endpoint gathers refusals and writes them in one call);
-- a different site takes the notice's place with its own count at once;
-- a site already on the list writes nothing; only what looks like a
-- site is kept; Settings reads it; adding the site (www or not) or
-- Dismiss clears it, refused_at included.
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM set_config('app.user_id', pg_temp.who(1), true);
  PERFORM website_form_note_refused('wf_00000000000000000000000000000000', 'https://x.example', 1);
  RAISE EXCEPTION 'a person noted a refused site';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;
DO $$
DECLARE v_key TEXT := (SELECT form_key FROM website_forms WHERE account_id = pg_temp.id('acct'));
BEGIN
  UPDATE website_forms SET refused_origin = NULL, refused_count = 0, refused_at = NULL, allowed_origins = '{}' WHERE account_id = pg_temp.id('acct');
  PERFORM pg_temp.expect('first refusal is written', website_form_note_refused(v_key, 'https://WWW.Coach-Two.example/', 3)::text, 'true');
  PERFORM pg_temp.expect('kept lower case, no slash',
    (SELECT refused_origin || ' ' || refused_count FROM website_forms WHERE account_id = pg_temp.id('acct')), 'https://www.coach-two.example 3');
  PERFORM pg_temp.expect('the same site again within minutes adds its count', website_form_note_refused(v_key, 'https://www.coach-two.example', 2)::text, 'true');
  PERFORM pg_temp.expect('every refusal counted', (SELECT refused_count::text FROM website_forms WHERE account_id = pg_temp.id('acct')), '5');
  PERFORM pg_temp.expect('the bare site is the same site', website_form_note_refused(v_key, 'https://coach-two.example', 1)::text, 'true');
  PERFORM pg_temp.expect('counted on the same notice', (SELECT refused_count::text FROM website_forms WHERE account_id = pg_temp.id('acct')), '6');
  PERFORM pg_temp.expect('a junk origin is counted', website_form_note_refused(v_key, 'null', 2)::text, 'true');
  PERFORM pg_temp.expect('but not kept', (SELECT refused_origin || ' ' || refused_count FROM website_forms WHERE account_id = pg_temp.id('acct')), 'https://coach-two.example 8');
  PERFORM pg_temp.expect('a different site within minutes is written at once', website_form_note_refused(v_key, 'https://other.example', 4)::text, 'true');
  PERFORM pg_temp.expect('and shown with its own count', (SELECT refused_origin || ' ' || refused_count FROM website_forms WHERE account_id = pg_temp.id('acct')), 'https://other.example 4');
  PERFORM pg_temp.expect('an unknown key writes nothing', website_form_note_refused('wf_00000000000000000000000000000000', 'https://x.example', 1)::text, 'false');
  -- A site on the list by now (a post refused from an old copy just
  -- before "Add it", www or not) writes nothing.
  UPDATE website_forms SET allowed_origins = ARRAY['https://coach-three.example'] WHERE account_id = pg_temp.id('acct');
  PERFORM pg_temp.expect('an allowed site is not noted', website_form_note_refused(v_key, 'https://www.coach-three.example', 1)::text, 'false');
  PERFORM pg_temp.expect('the notice is unchanged', (SELECT refused_origin || ' ' || refused_count FROM website_forms WHERE account_id = pg_temp.id('acct')), 'https://other.example 4');
  UPDATE website_forms SET allowed_origins = '{}', refused_origin = 'https://www.coach-two.example', refused_count = 5 WHERE account_id = pg_temp.id('acct');
END $$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE r RECORD;
BEGIN
  PERFORM set_config('app.user_id', pg_temp.who(2), true);
  SELECT * INTO r FROM website_form_settings(pg_temp.id('acct'));
  PERFORM pg_temp.expect('Settings reads the refused site', r.refused_origin || ' ' || r.refused_count, 'https://www.coach-two.example 5');
  -- Saving another site keeps the notice.
  SELECT * INTO r FROM update_website_form(pg_temp.id('acct'), ARRAY['https://coach.example'], '91');
  PERFORM pg_temp.expect('kept while its site is not on the list', r.refused_origin, 'https://www.coach-two.example');
  PERFORM pg_temp.expect('its time kept too', (r.refused_at IS NOT NULL)::text, 'true');
  -- The bare domain of a www site counts as that site.
  SELECT * INTO r FROM update_website_form(pg_temp.id('acct'), ARRAY['https://coach.example', 'https://coach-two.example'], '91');
  PERFORM pg_temp.expect('cleared once its site (without www) is added', coalesce(r.refused_origin, '-') || ' ' || r.refused_count, '- 0');
  PERFORM pg_temp.expect('Add it clears refused_at too', coalesce(r.refused_at::text, '-'), '-');
END $$;
RESET ROLE;
DO $$
DECLARE v_key TEXT := (SELECT form_key FROM website_forms WHERE account_id = pg_temp.id('acct'));
BEGIN
  PERFORM pg_temp.expect('another site right after Add it shows at once', website_form_note_refused(v_key, 'https://someone-else.example', 1)::text, 'true');
END $$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE r RECORD; v_many TEXT[];
BEGIN
  PERFORM set_config('app.user_id', pg_temp.who(1), true);
  SELECT * INTO r FROM update_website_form(pg_temp.id('acct'), ARRAY['https://coach.example', 'https://coach-two.example'], '91', true);
  PERFORM pg_temp.expect('Dismiss clears it', coalesce(r.refused_origin, '-') || ' ' || coalesce(r.refused_at::text, '-'), '- -');
  PERFORM pg_temp.expect('Dismiss keeps the sites', (SELECT string_agg(o, ' ' ORDER BY o COLLATE "C") FROM unnest(r.allowed_origins) o), 'https://coach-two.example https://coach.example');
  -- Twenty sites at most, said plainly (Settings: "Your list is full").
  SELECT array_agg('https://site' || i || '.example') INTO v_many FROM generate_series(1, 21) i;
  BEGIN
    PERFORM update_website_form(pg_temp.id('acct'), v_many, '91');
    RAISE EXCEPTION 'a list of 21 sites was saved';
  EXCEPTION WHEN program_limit_exceeded THEN
    PERFORM pg_temp.expect('a full list says so', (SQLERRM LIKE 'website_form_list_full%')::text, 'true');
  END;
  SELECT * INTO r FROM update_website_form(pg_temp.id('acct'), v_many[1:20], '91');
  PERFORM pg_temp.expect('twenty sites are fine', cardinality(r.allowed_origins)::text, '20');
  SELECT * INTO r FROM update_website_form(pg_temp.id('acct'), ARRAY['https://coach.example', 'https://coach-two.example'], '91');
END $$;
RESET ROLE;

-- Round 5: "Add it" appends to the list as it is now; Dismiss keeps the
-- list; a save over a list changed since the page loaded is refused.
SET LOCAL ROLE authenticated;
DO $$
DECLARE r RECORD;
BEGIN
  PERFORM set_config('app.user_id', pg_temp.who(1), true);
  SELECT * INTO r FROM update_website_form(pg_temp.id('acct'), ARRAY['https://coach.example'], '91');
  -- Someone else (the admin) saves another site; the owner's page still shows one.
  PERFORM set_config('app.user_id', pg_temp.who(2), true);
  SELECT * INTO r FROM update_website_form(pg_temp.id('acct'), ARRAY['https://coach.example', 'https://admin-added.example'], '91', false, ARRAY['https://coach.example']);
  PERFORM pg_temp.expect('a save on the list it loaded goes through', array_to_string(r.allowed_origins, ' '), 'https://admin-added.example https://coach.example');
  PERFORM set_config('app.user_id', pg_temp.who(1), true);
  -- The owner's stale save is refused and changes nothing.
  BEGIN
    PERFORM update_website_form(pg_temp.id('acct'), ARRAY['https://coach.example', 'https://owner-typed.example'], '44', false, ARRAY['https://coach.example']);
    RAISE EXCEPTION 'a save over a changed list went through';
  EXCEPTION WHEN raise_exception THEN
    PERFORM pg_temp.expect('a stale save says so', (SQLERRM LIKE 'website_form_stale%')::text, 'true');
  END;
  -- The same list, spelled with a slash and in another order, is not stale.
  SELECT * INTO r FROM update_website_form(pg_temp.id('acct'), ARRAY['https://coach.example', 'https://admin-added.example'], '91', false, ARRAY['https://admin-added.example/', 'HTTPS://coach.example']);
  PERFORM pg_temp.expect('the same list in another spelling is current', cardinality(r.allowed_origins)::text, '2');
END $$;
RESET ROLE;
UPDATE website_forms SET refused_origin = 'https://www.refused.example', refused_count = 3, refused_at = now() WHERE account_id = pg_temp.id('acct');
SET LOCAL ROLE authenticated;
DO $$
DECLARE r RECORD; v_many TEXT[];
BEGIN
  PERFORM set_config('app.user_id', pg_temp.who(1), true);
  SELECT * INTO r FROM website_form_add_site(pg_temp.id('acct'), 'https://www.refused.example/');
  PERFORM pg_temp.expect('Add it appends to the current list (the admin''s site kept) and clears the notice',
    array_to_string(r.allowed_origins, ' ') || ' ' || coalesce(r.refused_origin, '-') || ' ' || r.refused_count,
    'https://admin-added.example https://coach.example https://www.refused.example - 0');
  SELECT * INTO r FROM website_form_add_site(pg_temp.id('acct'), 'https://refused.example');
  PERFORM pg_temp.expect('a site already listed (www or not) isn''t added twice', cardinality(r.allowed_origins)::text, '3');
  BEGIN
    PERFORM website_form_add_site(pg_temp.id('acct'), 'https://refused.example/path');
    RAISE EXCEPTION 'a site with a path was added';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  -- A full list: Add it says so and changes nothing.
  SELECT array_agg('https://full' || i || '.example') INTO v_many FROM generate_series(1, 20) i;
  PERFORM update_website_form(pg_temp.id('acct'), v_many, '91');
  BEGIN
    PERFORM website_form_add_site(pg_temp.id('acct'), 'https://one-more.example');
    RAISE EXCEPTION 'a 21st site was added';
  EXCEPTION WHEN program_limit_exceeded THEN
    PERFORM pg_temp.expect('Add it on a full list says so', (SQLERRM LIKE 'website_form_list_full%')::text, 'true');
  END;
  PERFORM pg_temp.expect('still twenty', (SELECT cardinality(allowed_origins)::text FROM website_form_settings(pg_temp.id('acct'))), '20');
  -- Dismiss clears the notice and keeps the list as it is now.
  PERFORM update_website_form(pg_temp.id('acct'), ARRAY['https://coach.example', 'https://coach-two.example'], '91');
END $$;
RESET ROLE;
UPDATE website_forms SET refused_origin = 'https://dismiss-me.example', refused_count = 2, refused_at = now() WHERE account_id = pg_temp.id('acct');
SET LOCAL ROLE authenticated;
DO $$
DECLARE r RECORD; i INT;
BEGIN
  PERFORM set_config('app.user_id', pg_temp.who(2), true);
  SELECT * INTO r FROM website_form_dismiss_refused(pg_temp.id('acct'));
  PERFORM pg_temp.expect('Dismiss clears the notice and keeps the list',
    (SELECT string_agg(o, ' ' ORDER BY o COLLATE "C") FROM unnest(r.allowed_origins) o) || ' ' || coalesce(r.refused_origin, '-') || ' ' || coalesce(r.refused_at::text, '-'),
    'https://coach-two.example https://coach.example - -');
  -- Agents and viewers can't do either.
  FOR i IN 3..4 LOOP
    PERFORM set_config('app.user_id', pg_temp.who(i), true);
    BEGIN
      PERFORM website_form_add_site(pg_temp.id('acct'), 'https://sneaky.example');
      RAISE EXCEPTION 'member % added a site', i;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      PERFORM website_form_dismiss_refused(pg_temp.id('acct'));
      RAISE EXCEPTION 'member % dismissed the notice', i;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
END $$;
RESET ROLE;

-- Round 4: the list of every form key (website_form_keys) is the
-- server's alone.
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM set_config('app.user_id', pg_temp.who(1), true);
  PERFORM website_form_keys();
  RAISE EXCEPTION 'a person read the list of form keys';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;
DO $$
BEGIN
  PERFORM pg_temp.expect('the list holds the account''s key',
    ((SELECT form_key FROM website_forms WHERE account_id = pg_temp.id('acct')) = ANY (website_form_keys()))::text, 'true');
  PERFORM pg_temp.expect('one key per form', cardinality(website_form_keys())::text, (SELECT count(*)::text FROM website_forms));
END $$;

-- Round 4 (L-2): a person the website form adds has used one of their
-- three posts this hour, like a person already known; nothing is
-- counted for a contact made by anyone else.
DO $$
DECLARE v_new UUID; v_hand UUID; i INT;
BEGIN
  PERFORM set_config('app.user_id', '', true);
  PERFORM set_config('app.actor_kind', 'website_form', true);
  PERFORM set_config('app.actor_label', 'Website form', true);
  INSERT INTO contacts (user_id, account_id, phone, name, lead_source)
    VALUES ('ffffffff-7900-4000-8000-000000000001', pg_temp.id('acct'), '+919800079301', 'Form New', 'website') RETURNING id INTO v_new;
  PERFORM set_config('app.actor_kind', '', true);
  PERFORM set_config('app.actor_label', '', true);
  INSERT INTO contacts (user_id, account_id, phone, name, lead_source)
    VALUES ('ffffffff-7900-4000-8000-000000000001', pg_temp.id('acct'), '+919800079302', 'API Website', 'website') RETURNING id INTO v_hand;
  PERFORM pg_temp.expect('the form''s new person starts at one post',
    (SELECT post_count::text FROM website_form_contact_posts WHERE contact_id = v_new), '1');
  PERFORM pg_temp.expect('a Website contact the form didn''t make isn''t counted',
    (SELECT count(*)::text FROM website_form_contact_posts WHERE contact_id = v_hand), '0');
  UPDATE website_forms SET hourly_cap = 100, hour_started_at = NULL, hour_count = 0 WHERE account_id = pg_temp.id('acct');
  FOR i IN 2..3 LOOP
    PERFORM pg_temp.expect('the new person''s post ' || i || ' of 3', website_form_take_known(pg_temp.id('acct'), v_new), 'ok');
  END LOOP;
  PERFORM pg_temp.expect('their fourth is refused like a known person''s', website_form_take_known(pg_temp.id('acct'), v_new), 'person');
  UPDATE website_forms SET hourly_cap = 200, hour_started_at = NULL, hour_count = 0 WHERE account_id = pg_temp.id('acct');
END $$;

-- Round 4 (M2): a note the website form writes on a person is in the
-- activity log as the website form's (contact_notes keeps only what
-- people do otherwise), so every card of theirs shows "Website form
-- added a note".
DO $$
DECLARE v_note UUID; v_sys UUID;
BEGIN
  PERFORM set_config('app.user_id', '', true);
  PERFORM set_config('app.actor_kind', 'website_form', true);
  PERFORM set_config('app.actor_label', 'Website form', true);
  INSERT INTO contact_notes (contact_id, account_id, user_id, note_text)
    VALUES (pg_temp.id('karan'), pg_temp.id('acct'), 'ffffffff-7900-4000-8000-000000000001', E'From the website form:\nR4 evening slots?')
    RETURNING id INTO v_note;
  PERFORM set_config('app.actor_kind', 'automation', true);
  PERFORM set_config('app.actor_label', 'Welcome flow', true);
  INSERT INTO contact_notes (contact_id, account_id, user_id, note_text)
    VALUES (pg_temp.id('karan'), pg_temp.id('acct'), 'ffffffff-7900-4000-8000-000000000001', 'R4 automation note')
    RETURNING id INTO v_sys;
  PERFORM set_config('app.actor_kind', '', true);
  PERFORM set_config('app.actor_label', '', true);
  PERFORM pg_temp.expect('the form''s note is logged as the website form''s',
    (SELECT actor_kind || ' ' || actor_label || ' ' || action || ' ' || (actor_user_id IS NULL)::text
       FROM audit_log WHERE record_table = 'contact_notes' AND record_id = v_note::text),
    'website_form Website form create true');
  PERFORM pg_temp.expect('with the contact and the text, as card Activity reads them',
    (SELECT (changes #>> '{contact_id,1}') = pg_temp.id('karan')::text AND (changes #>> '{note_text,1}') LIKE 'From the website form:%'
       FROM audit_log WHERE record_table = 'contact_notes' AND record_id = v_note::text)::text, 'true');
  PERFORM pg_temp.expect('other system notes stay out of the log',
    (SELECT count(*)::text FROM audit_log WHERE record_table = 'contact_notes' AND record_id = v_sys::text), '0');
END $$;

-- Round 4 (L-7), round 5: website-lead notifications per account per
-- hour. The sixth makes the summary itself (one per owner and admin,
-- never the agent or the viewer, not yet delivered so the app's flush
-- sends it); from the seventh on its count goes up and it reads as
-- unread. A person with none this hour gets one at the current count.
DO $$
DECLARE v_owner UUID := 'ffffffff-7900-4000-8000-000000000001'; i INT;
BEGIN
  DELETE FROM notifications WHERE account_id = pg_temp.id('acct') AND type = 'website_lead_summary';
  UPDATE website_forms SET notice_hour_started_at = NULL, notice_count = 0 WHERE account_id = pg_temp.id('acct');
  FOR i IN 1..5 LOOP
    PERFORM pg_temp.expect('notice ' || i, website_form_take_notice(pg_temp.id('acct'))::text, i::text);
  END LOOP;
  PERFORM pg_temp.expect('no summary in the first five',
    (SELECT count(*)::text FROM notifications WHERE account_id = pg_temp.id('acct') AND type = 'website_lead_summary'), '0');
  PERFORM pg_temp.expect('notice 6', website_form_take_notice(pg_temp.id('acct'))::text, '6');
  PERFORM pg_temp.expect('the sixth makes one summary each for the owner and the admin, undelivered, no contact',
    (SELECT string_agg(user_id::text || ' ' || title || ' ' || (delivered_at IS NULL)::text || ' ' || (contact_id IS NULL)::text || ' ' || (read_at IS NULL)::text, ', ' ORDER BY user_id)
       FROM notifications WHERE account_id = pg_temp.id('acct') AND type = 'website_lead_summary'),
    pg_temp.who(1) || ' 1 true true true, ' || pg_temp.who(2) || ' 1 true true true');
  -- The app's flush delivers them; the owner reads theirs.
  UPDATE notifications SET delivered_at = now() WHERE account_id = pg_temp.id('acct') AND type = 'website_lead_summary';
  UPDATE notifications SET read_at = now() WHERE account_id = pg_temp.id('acct') AND type = 'website_lead_summary' AND user_id = v_owner;
  PERFORM pg_temp.expect('notice 7', website_form_take_notice(pg_temp.id('acct'))::text, '7');
  PERFORM pg_temp.expect('notice 8', website_form_take_notice(pg_temp.id('acct'))::text, '8');
  PERFORM pg_temp.expect('each summary counts 3 more, unread again, still one each, not delivered again',
    (SELECT string_agg(title || ' ' || (read_at IS NULL)::text || ' ' || (delivered_at IS NOT NULL)::text, ', ' ORDER BY user_id)
       FROM notifications WHERE account_id = pg_temp.id('acct') AND type = 'website_lead_summary'),
    '3 true true, 3 true true');
  -- An admin with no summary this hour (made admin since) gets one at the current count.
  UPDATE profiles SET account_role = 'admin' WHERE user_id = pg_temp.who(3)::uuid;
  PERFORM pg_temp.expect('notice 9', website_form_take_notice(pg_temp.id('acct'))::text, '9');
  PERFORM pg_temp.expect('the new admin gets one at 4, undelivered',
    (SELECT title || ' ' || (delivered_at IS NULL)::text FROM notifications
      WHERE account_id = pg_temp.id('acct') AND type = 'website_lead_summary' AND user_id = pg_temp.who(3)::uuid), '4 true');
  PERFORM pg_temp.expect('the viewer never gets one',
    (SELECT count(*)::text FROM notifications WHERE type = 'website_lead_summary' AND user_id = pg_temp.who(4)::uuid), '0');
  UPDATE profiles SET account_role = 'agent' WHERE user_id = pg_temp.who(3)::uuid;
  UPDATE website_forms SET notice_hour_started_at = now() - interval '61 minutes' WHERE account_id = pg_temp.id('acct');
  PERFORM pg_temp.expect('a new hour starts at one', website_form_take_notice(pg_temp.id('acct'))::text, '1');
  PERFORM pg_temp.expect('an account with no form', website_form_take_notice(pg_temp.id('other_acct'))::text, '1');
  DELETE FROM notifications WHERE account_id = pg_temp.id('acct') AND type = 'website_lead_summary';
  UPDATE website_forms SET notice_hour_started_at = NULL, notice_count = 0 WHERE account_id = pg_temp.id('acct');
END $$;
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM set_config('app.user_id', pg_temp.who(1), true);
  PERFORM website_form_take_notice(pg_temp.id('acct'));
  RAISE EXCEPTION 'a person took a website-lead notice';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;

-- ------------------------------------------------------------
-- 9. Back-fill rules, on rows made with no source (as before 080).
-- ------------------------------------------------------------
ALTER TABLE contacts ALTER COLUMN lead_source DROP NOT NULL;
ALTER TABLE deals ALTER COLUMN lead_source DROP NOT NULL;
ALTER TABLE contacts DISABLE TRIGGER contacts_fill_lead_source;
ALTER TABLE deals DISABLE TRIGGER deals_fill_lead_source;
-- Only to move this test's own entries back in time (see below).
ALTER TABLE audit_log DISABLE TRIGGER audit_log_no_update;

DO $$
DECLARE
  v_acct UUID := pg_temp.id('acct');
  v_owner UUID := 'ffffffff-7900-4000-8000-000000000001';
  v_ad UUID; v_hand UUID; v_wa UUID; v_out UUID; v_none UUID;
  v_conv UUID; v_d UUID; i INT;
BEGIN
  PERFORM set_config('app.user_id', '', true);
  INSERT INTO contacts (user_id, account_id, phone, name, lead_source, created_at)
    VALUES (v_owner, v_acct, '+919800079101', 'BF Ad', NULL, now() - interval '3 days') RETURNING id INTO v_ad;
  -- Made by a person: the activity log's create entry names them.
  PERFORM set_config('app.user_id', v_owner::text, true);
  INSERT INTO contacts (user_id, account_id, phone, name, lead_source) VALUES (v_owner, v_acct, '+919800079102', 'BF Hand', NULL) RETURNING id INTO v_hand;
  -- A CSV import's chunk: two rows in one statement by the same person.
  INSERT INTO contacts (user_id, account_id, phone, name, lead_source) VALUES
    (v_owner, v_acct, '+919800079106', 'BF Imported 1', NULL),
    (v_owner, v_acct, '+919800079107', 'BF Imported 2', NULL);
  INSERT INTO ls_ids SELECT 'bf_imp' || right(phone, 1), id FROM contacts WHERE phone IN ('+919800079106', '+919800079107');
  PERFORM set_config('app.user_id', '', true);
  -- This whole test is one transaction, so every activity entry so far
  -- has the same moment; give them the moments separate requests would.
  UPDATE audit_log SET occurred_at = now() - interval '1 day'
  WHERE record_table = 'contacts' AND action = 'create' AND record_id = v_hand::text;
  UPDATE audit_log SET occurred_at = now() - interval '2 days'
  WHERE record_table = 'contacts' AND action = 'create'
    AND record_id IN (SELECT id::text FROM contacts WHERE phone IN ('+919800079106', '+919800079107'));
  INSERT INTO contacts (user_id, account_id, phone, name, lead_source) VALUES (v_owner, v_acct, '+919800079103', 'BF WA', NULL) RETURNING id INTO v_wa;
  INSERT INTO contacts (user_id, account_id, phone, name, lead_source) VALUES (v_owner, v_acct, '+919800079104', 'BF Outbound', NULL) RETURNING id INTO v_out;
  INSERT INTO contacts (user_id, account_id, phone, name, lead_source) VALUES (v_owner, v_acct, '+919800079105', 'BF None', NULL) RETURNING id INTO v_none;
  INSERT INTO ls_ids VALUES ('bf_ad', v_ad), ('bf_hand', v_hand), ('bf_wa', v_wa), ('bf_out', v_out), ('bf_none', v_none);

  -- The ad lead: a chat and an ad referral 10 minutes after the contact was made.
  INSERT INTO conversations (user_id, account_id, contact_id) VALUES (v_owner, v_acct, v_ad) RETURNING id INTO v_conv;
  INSERT INTO ad_referrals (account_id, contact_id, conversation_id, message_id, source_id, source_type, source_url, headline, created_at)
    VALUES (v_acct, v_ad, v_conv, 'wamid.bf777', '777', 'ad', 'https://fb.me/777', 'Summer shred', now() - interval '3 days' + interval '10 minutes');
  -- Their own first message started the chat.
  INSERT INTO conversations (user_id, account_id, contact_id) VALUES (v_owner, v_acct, v_wa) RETURNING id INTO v_conv;
  INSERT INTO ls_ids VALUES ('bf_wa_chat', v_conv);
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, created_at) VALUES
    (v_conv, 'customer', 'text', 'Hi', now() - interval '2 days'),
    (v_conv, 'agent', 'text', 'Hello', now() - interval '2 days' + interval '1 minute');
  -- The business wrote first: not a WhatsApp lead.
  INSERT INTO conversations (user_id, account_id, contact_id) VALUES (v_owner, v_acct, v_out) RETURNING id INTO v_conv;
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, created_at) VALUES
    (v_conv, 'agent', 'text', 'Offer!', now() - interval '2 days'),
    (v_conv, 'customer', 'text', 'Thanks', now() - interval '1 day');

  -- Cards: the ad lead's card opened with the ad; an Opportunity card
  -- with a chat; a card made by a person; one with nothing to go on.
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, lead_source, created_at)
    VALUES (v_owner, v_acct, v_ad, pg_temp.id('opp'), pg_temp.id('opp_new'), 'BF ad card', NULL, now() - interval '3 days' + interval '11 minutes')
    RETURNING id INTO v_d;
  INSERT INTO ls_ids VALUES ('bf_ad_card', v_d);
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, lead_source, conversation_id)
    VALUES (v_owner, v_acct, v_out, pg_temp.id('opp'), pg_temp.id('opp_new'), 'BF chat card', NULL, v_conv)
    RETURNING id INTO v_d;
  INSERT INTO ls_ids VALUES ('bf_chat_card', v_d);
  PERFORM set_config('app.user_id', v_owner::text, true);
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, lead_source)
    VALUES (v_owner, v_acct, v_hand, pg_temp.id('opp'), pg_temp.id('opp_new'), 'BF hand card', NULL)
    RETURNING id INTO v_d;
  PERFORM set_config('app.user_id', '', true);
  INSERT INTO ls_ids VALUES ('bf_hand_card', v_d);
  INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, lead_source)
    VALUES (v_owner, v_acct, v_none, pg_temp.id('opp'), pg_temp.id('opp_new'), 'BF none card', NULL)
    RETURNING id INTO v_d;
  INSERT INTO ls_ids VALUES ('bf_none_card', v_d);

  -- As the migration runs it: sixteen slices of contacts, then of cards.
  FOR i IN 0..15 LOOP
    PERFORM backfill_lead_sources('contacts', i);
  END LOOP;
  FOR i IN 0..15 LOOP
    PERFORM backfill_lead_sources('deals', i);
  END LOOP;
END $$;

DO $$
BEGIN
  BEGIN
    PERFORM backfill_lead_sources('messages', 0);
    RAISE EXCEPTION 'backfill took an unknown table';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'p_table must be%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM backfill_lead_sources('contacts', 16);
    RAISE EXCEPTION 'backfill took slice 16';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'p_slice must be%' THEN RAISE; END IF;
  END;
END $$;

ALTER TABLE audit_log ENABLE TRIGGER audit_log_no_update;

SELECT pg_temp.expect('backfill: ad referral', pg_temp.csrc(pg_temp.id('bf_ad')),
  'meta_ad {"ad_id": "777", "ad_url": "https://fb.me/777", "ad_name": "Summer shred", "ad_type": "ad", "backfill": true}');
SELECT pg_temp.expect('backfill: made by a person', pg_temp.csrc(pg_temp.id('bf_hand')), 'manual {"backfill": true}');
SELECT pg_temp.expect('backfill: an import''s chunk (1)', pg_temp.csrc(pg_temp.id('bf_imp6')), 'import {"backfill": true}');
SELECT pg_temp.expect('backfill: an import''s chunk (2)', pg_temp.csrc(pg_temp.id('bf_imp7')), 'import {"backfill": true}');
SELECT pg_temp.expect('backfill: they wrote first', pg_temp.csrc(pg_temp.id('bf_wa')), 'whatsapp {"backfill": true}');
SELECT pg_temp.expect('backfill: the business wrote first', pg_temp.csrc(pg_temp.id('bf_out')), 'other {"backfill": true}');
SELECT pg_temp.expect('backfill: nothing to go on', pg_temp.csrc(pg_temp.id('bf_none')), 'other {"backfill": true}');
SELECT pg_temp.expect('backfill card: ad near the card', split_part(pg_temp.dsrc(pg_temp.id('bf_ad_card')), ' ', 1), 'meta_ad');
SELECT pg_temp.expect('backfill card: Opportunity card with a chat', pg_temp.dsrc(pg_temp.id('bf_chat_card')), 'whatsapp {"backfill": true}');
SELECT pg_temp.expect('backfill card: made by a person', pg_temp.dsrc(pg_temp.id('bf_hand_card')), 'manual {"backfill": true}');
SELECT pg_temp.expect('backfill card: the contact''s', pg_temp.dsrc(pg_temp.id('bf_none_card')), 'other {"backfill": true}');
SELECT pg_temp.expect('backfill leaves rows that had a source',
  split_part(pg_temp.csrc(pg_temp.id('karan')), ' ', 1), 'referral');
SELECT pg_temp.expect('backfill left nothing empty',
  (SELECT count(*)::text FROM contacts WHERE lead_source IS NULL) || '/' || (SELECT count(*)::text FROM deals WHERE lead_source IS NULL), '0/0');

-- Nobody but the database owner may run the back-fill.
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM backfill_lead_sources();
  RAISE EXCEPTION 'a person ran the back-fill';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;

SELECT 'lead source: passed' AS result;

ROLLBACK;
