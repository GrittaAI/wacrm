-- ============================================================
-- 080: Lead source on every contact and every card.
--
-- Where a person first came from, filled in by the CRM wherever it can
-- tell and editable by hand:
--
--   whatsapp        messaged the coach's number directly, no ad
--   meta_ad         the first message came from a Facebook / Instagram
--                   click-to-WhatsApp ad (063's ad_referrals)
--   meta_lead_form  a Facebook / Instagram instant form (part 7 builds
--                   the intake; the value is here so it can plug in)
--   website         the website form snippet (Settings > Deals) or the
--                   public API (POST /api/v1/contacts)
--   referral        set by hand, with an optional "referred by" contact
--   manual          added in the CRM by a team member
--   import          a CSV import (contacts, or a broadcast's CSV)
--   other           anything else, with a short note
--
-- lead_source_detail (jsonb object) keeps what came with it: the ad's
-- id and name, the form's name, the website page and its campaign tags
-- (utm_source ...), a referral's contact, a note. The Dashboard counts
-- leads per source from it, and later per ad.
--
-- Rules (docs/DECISIONS.md, 2026-12-25):
--   - A new contact with no source gets 'manual' when a person made it,
--     else 'other'. A new card with no source takes its contact's (a
--     card someone adds for a known person), else the same fallback.
--     The WhatsApp webhook, the website form and the API pass theirs.
--   - The first source never changes on its own: an update with no
--     person signed in (webhook, API, automation, import) can't change
--     it. A person can correct it by hand (RLS decides who), and the
--     activity log records the change like any other edit.
--   - A card opened for a returning person carries its own source
--     (open_enquiry_for_contact takes it), so each enquiry is counted
--     where it came from, while the contact keeps their first source.
--
-- Also here:
--   - website_forms: one public form key per account for the snippet;
--     read and changed only by owners and admins through the functions
--     below, read by the form endpoint (no person, no RLS);
--   - card_activity (078) shows lead source edits under Edits, for the
--     card and its contact;
--   - the Dashboard's Sales row gets leadsBySource (dashboard_overview);
--   - the Contacts list filters by source together with tags
--     (filter_contacts_by_tags takes p_lead_sources).
-- ============================================================

-- Fail fast instead of queuing the app behind the table locks below if
-- a table is busy; db-deploy rolls the file back and it can simply be
-- re-run.
SET LOCAL lock_timeout = '5s';

-- ------------------------------------------------------------
-- 1. Columns. The detail has a constant default, so adding it doesn't
--    rewrite the table; the source is filled below, then required.
-- ------------------------------------------------------------
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS lead_source TEXT;
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS lead_source_detail JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS lead_source TEXT;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS lead_source_detail JSONB NOT NULL DEFAULT '{}'::jsonb;

-- The fixed list, in one place for the checks below.
CREATE OR REPLACE FUNCTION public.lead_source_values()
RETURNS TEXT[]
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT ARRAY['whatsapp', 'meta_ad', 'meta_lead_form', 'website', 'referral', 'manual', 'import', 'other']::TEXT[]
$$;
ALTER FUNCTION public.lead_source_values() OWNER TO postgres;
GRANT EXECUTE ON FUNCTION public.lead_source_values() TO authenticated, service_role;

-- ------------------------------------------------------------
-- 2. Back-fill (set-based; no updated_at change, no activity entries:
--    nobody changed these rows). Every back-filled detail carries
--    "backfill": true, so the app can say the source was worked out
--    afterwards. How (DECISIONS.md):
--    contacts
--      a. an ad referral on their first chat (recorded within an hour
--         of the contact being made)                         -> meta_ad
--      i. made with others by one person at the same moment
--         (a CSV import's chunk; 070 onwards)                -> import
--      b. made by a person (the activity log's create entry
--         names one; 070 onwards)                            -> manual
--      c. made with a chat whose first message is theirs    -> whatsapp
--      d. anything else (made by hand or imported before the
--         activity log; nothing says which)                  -> other
--    cards
--      a. an ad referral within an hour of the card opening  -> meta_ad
--      b. added by a person                -> the contact's source
--      c. an Opportunity card opened with a chat            -> whatsapp
--      d. anything else                    -> the contact's source,
--                                             else other
-- ------------------------------------------------------------
ALTER TABLE public.contacts DISABLE TRIGGER set_updated_at;
ALTER TABLE public.contacts DISABLE TRIGGER audit_contacts;
ALTER TABLE public.deals DISABLE TRIGGER set_updated_at;
ALTER TABLE public.deals DISABLE TRIGGER audit_deals;

-- The rules as a function (only the database owner may run it), so
-- db/tests/lead_source.sql can check them on rows made for the test.
-- Fills only rows whose source is still empty.
--
-- Run in slices so no single statement does the whole database: the
-- deploy sends each slice as its own statement through the Data API
-- (which limits how long one statement may run), all inside 080's one
-- transaction. A slice is the rows whose id starts with one hex digit
-- (ids are random, so 16 even slices, each read through the primary
-- key). Contacts first, then cards, which may take their contact's.
-- p_table NULL: both; p_slice NULL: every row.
CREATE OR REPLACE FUNCTION public.backfill_lead_sources(p_table TEXT DEFAULT NULL, p_slice INT DEFAULT NULL)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_lo UUID := '00000000-0000-0000-0000-000000000000';
  v_hi UUID := 'ffffffff-ffff-ffff-ffff-ffffffffffff';
  v_last BOOLEAN := true;
BEGIN
  IF p_table IS NOT NULL AND p_table NOT IN ('contacts', 'deals') THEN
    RAISE EXCEPTION 'p_table must be contacts or deals, not %', p_table;
  END IF;
  IF p_slice IS NOT NULL THEN
    IF p_slice < 0 OR p_slice > 15 THEN
      RAISE EXCEPTION 'p_slice must be 0 to 15, not %', p_slice;
    END IF;
    v_lo := (to_hex(p_slice) || '0000000-0000-0000-0000-000000000000')::uuid;
    v_last := p_slice = 15;
    IF NOT v_last THEN
      v_hi := (to_hex(p_slice + 1) || '0000000-0000-0000-0000-000000000000')::uuid;
    END IF;
  END IF;

  IF p_table IS NULL OR p_table = 'contacts' THEN
    UPDATE public.contacts c
    SET lead_source = 'meta_ad',
        lead_source_detail = jsonb_strip_nulls(jsonb_build_object(
          'ad_id', f.source_id, 'ad_name', f.headline, 'ad_url', f.source_url,
          'ad_type', f.source_type, 'backfill', true))
    FROM (
      SELECT DISTINCT ON (r.contact_id) r.contact_id, r.source_id, r.headline, r.source_url, r.source_type, r.created_at
      FROM public.ad_referrals r
      WHERE r.contact_id >= v_lo AND (r.contact_id < v_hi OR (v_last AND r.contact_id <= v_hi))
      ORDER BY r.contact_id, r.created_at, r.id
    ) f
    WHERE f.contact_id = c.id
      AND c.lead_source IS NULL
      AND f.created_at <= c.created_at + interval '1 hour';

    -- A CSV import (070 onwards) inserts its rows 50 to a statement, so
    -- their activity entries share one actor and one moment (now() is
    -- the transaction's time). Two or more contacts made by one person
    -- at the very same moment were imported; nobody adds two by hand in
    -- one go. (An import's last chunk of one row, or a row retried on
    -- its own after a duplicate, still reads as made by hand; see
    -- DECISIONS.md, round 3.)
    UPDATE public.contacts c
    SET lead_source = 'import', lead_source_detail = '{"backfill": true}'::jsonb
    WHERE c.id >= v_lo AND (c.id < v_hi OR (v_last AND c.id <= v_hi))
      AND c.lead_source IS NULL
      AND EXISTS (
        SELECT 1 FROM public.audit_log a
        JOIN public.audit_log b
          ON b.account_id = a.account_id AND b.occurred_at = a.occurred_at
         AND b.actor_user_id = a.actor_user_id
         AND b.record_table = 'contacts' AND b.action = 'create' AND b.record_id <> a.record_id
        WHERE a.account_id = c.account_id AND a.record_table = 'contacts' AND a.record_id = c.id::text
          AND a.action = 'create' AND a.actor_user_id IS NOT NULL
      );

    UPDATE public.contacts c
    SET lead_source = 'manual', lead_source_detail = '{"backfill": true}'::jsonb
    WHERE c.id >= v_lo AND (c.id < v_hi OR (v_last AND c.id <= v_hi))
      AND c.lead_source IS NULL
      AND EXISTS (
        SELECT 1 FROM public.audit_log a
        WHERE a.account_id = c.account_id AND a.record_table = 'contacts' AND a.record_id = c.id::text
          AND a.action = 'create' AND a.actor_user_id IS NOT NULL
      );

    UPDATE public.contacts c
    SET lead_source = 'whatsapp', lead_source_detail = '{"backfill": true}'::jsonb
    WHERE c.id >= v_lo AND (c.id < v_hi OR (v_last AND c.id <= v_hi))
      AND c.lead_source IS NULL
      AND EXISTS (
        SELECT 1 FROM public.conversations v
        WHERE v.contact_id = c.id
          AND (SELECT m.sender_type FROM public.messages m
               WHERE m.conversation_id = v.id
               ORDER BY m.created_at, m.id
               LIMIT 1) = 'customer'
      );

    UPDATE public.contacts c
    SET lead_source = 'other', lead_source_detail = '{"backfill": true}'::jsonb
    WHERE c.id >= v_lo AND (c.id < v_hi OR (v_last AND c.id <= v_hi))
      AND c.lead_source IS NULL;
  END IF;

  IF p_table IS NULL OR p_table = 'deals' THEN
    UPDATE public.deals d
    SET lead_source = 'meta_ad',
        lead_source_detail = jsonb_strip_nulls(jsonb_build_object(
          'ad_id', x.source_id, 'ad_name', x.headline, 'ad_url', x.source_url,
          'ad_type', x.source_type, 'backfill', true))
    FROM (
      SELECT DISTINCT ON (d2.id) d2.id, r.source_id, r.headline, r.source_url, r.source_type
      FROM public.deals d2
      JOIN public.ad_referrals r
        ON r.contact_id = d2.contact_id
       AND r.created_at BETWEEN d2.created_at - interval '1 hour' AND d2.created_at + interval '1 hour'
      WHERE d2.contact_id IS NOT NULL
        AND d2.id >= v_lo AND (d2.id < v_hi OR (v_last AND d2.id <= v_hi))
      ORDER BY d2.id, r.created_at, r.id
    ) x
    WHERE x.id = d.id AND d.lead_source IS NULL;

    UPDATE public.deals d
    SET lead_source = c.lead_source,
        lead_source_detail = c.lead_source_detail || '{"backfill": true}'::jsonb
    FROM public.contacts c
    WHERE d.id >= v_lo AND (d.id < v_hi OR (v_last AND d.id <= v_hi))
      AND c.id = d.contact_id
      AND d.lead_source IS NULL
      AND EXISTS (
        SELECT 1 FROM public.audit_log a
        WHERE a.account_id = d.account_id AND a.record_table = 'deals' AND a.record_id = d.id::text
          AND a.action = 'create' AND a.actor_user_id IS NOT NULL
      );

    UPDATE public.deals d
    SET lead_source = 'whatsapp', lead_source_detail = '{"backfill": true}'::jsonb
    FROM public.pipelines p
    WHERE d.id >= v_lo AND (d.id < v_hi OR (v_last AND d.id <= v_hi))
      AND p.id = d.pipeline_id AND p.is_enquiries
      AND d.conversation_id IS NOT NULL
      AND d.lead_source IS NULL;

    UPDATE public.deals d
    SET lead_source = c.lead_source,
        lead_source_detail = c.lead_source_detail || '{"backfill": true}'::jsonb
    FROM public.contacts c
    WHERE d.id >= v_lo AND (d.id < v_hi OR (v_last AND d.id <= v_hi))
      AND c.id = d.contact_id AND d.lead_source IS NULL;

    UPDATE public.deals d
    SET lead_source = 'other', lead_source_detail = '{"backfill": true}'::jsonb
    WHERE d.id >= v_lo AND (d.id < v_hi OR (v_last AND d.id <= v_hi))
      AND d.lead_source IS NULL;
  END IF;
END;
$$;

-- Sixteen slices of contacts, then sixteen of cards: one statement each.
SELECT public.backfill_lead_sources('contacts', 0);
SELECT public.backfill_lead_sources('contacts', 1);
SELECT public.backfill_lead_sources('contacts', 2);
SELECT public.backfill_lead_sources('contacts', 3);
SELECT public.backfill_lead_sources('contacts', 4);
SELECT public.backfill_lead_sources('contacts', 5);
SELECT public.backfill_lead_sources('contacts', 6);
SELECT public.backfill_lead_sources('contacts', 7);
SELECT public.backfill_lead_sources('contacts', 8);
SELECT public.backfill_lead_sources('contacts', 9);
SELECT public.backfill_lead_sources('contacts', 10);
SELECT public.backfill_lead_sources('contacts', 11);
SELECT public.backfill_lead_sources('contacts', 12);
SELECT public.backfill_lead_sources('contacts', 13);
SELECT public.backfill_lead_sources('contacts', 14);
SELECT public.backfill_lead_sources('contacts', 15);
SELECT public.backfill_lead_sources('deals', 0);
SELECT public.backfill_lead_sources('deals', 1);
SELECT public.backfill_lead_sources('deals', 2);
SELECT public.backfill_lead_sources('deals', 3);
SELECT public.backfill_lead_sources('deals', 4);
SELECT public.backfill_lead_sources('deals', 5);
SELECT public.backfill_lead_sources('deals', 6);
SELECT public.backfill_lead_sources('deals', 7);
SELECT public.backfill_lead_sources('deals', 8);
SELECT public.backfill_lead_sources('deals', 9);
SELECT public.backfill_lead_sources('deals', 10);
SELECT public.backfill_lead_sources('deals', 11);
SELECT public.backfill_lead_sources('deals', 12);
SELECT public.backfill_lead_sources('deals', 13);
SELECT public.backfill_lead_sources('deals', 14);
SELECT public.backfill_lead_sources('deals', 15);

ALTER FUNCTION public.backfill_lead_sources(TEXT, INT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.backfill_lead_sources(TEXT, INT) FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.deals ENABLE TRIGGER audit_deals;
ALTER TABLE public.deals ENABLE TRIGGER set_updated_at;
ALTER TABLE public.contacts ENABLE TRIGGER audit_contacts;
ALTER TABLE public.contacts ENABLE TRIGGER set_updated_at;

-- ------------------------------------------------------------
-- 3. The checks, now that every row has a source.
-- ------------------------------------------------------------
ALTER TABLE public.contacts ALTER COLUMN lead_source SET NOT NULL;
ALTER TABLE public.deals ALTER COLUMN lead_source SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contacts_lead_source_check') THEN
    ALTER TABLE public.contacts ADD CONSTRAINT contacts_lead_source_check
      CHECK (lead_source = ANY (ARRAY['whatsapp', 'meta_ad', 'meta_lead_form', 'website', 'referral', 'manual', 'import', 'other']));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contacts_lead_source_detail_check') THEN
    ALTER TABLE public.contacts ADD CONSTRAINT contacts_lead_source_detail_check
      CHECK (jsonb_typeof(lead_source_detail) = 'object' AND length(lead_source_detail::text) <= 4000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'deals_lead_source_check') THEN
    ALTER TABLE public.deals ADD CONSTRAINT deals_lead_source_check
      CHECK (lead_source = ANY (ARRAY['whatsapp', 'meta_ad', 'meta_lead_form', 'website', 'referral', 'manual', 'import', 'other']));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'deals_lead_source_detail_check') THEN
    ALTER TABLE public.deals ADD CONSTRAINT deals_lead_source_detail_check
      CHECK (jsonb_typeof(lead_source_detail) = 'object' AND length(lead_source_detail::text) <= 4000);
  END IF;
END;
$$;

-- The Contacts filter (newest first within a source). Cards need none:
-- the boards filter the cards already loaded, and the Dashboard counts
-- the period's cards it has already found by date.
CREATE INDEX IF NOT EXISTS contacts_lead_source_idx ON public.contacts (account_id, lead_source, created_at DESC);

-- ------------------------------------------------------------
-- 4. Filling and keeping the first source.
-- ------------------------------------------------------------

-- A new contact with no source: a person made it by hand, or "other".
CREATE OR REPLACE FUNCTION public.fill_contact_lead_source()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.lead_source IS NULL THEN
    NEW.lead_source := CASE WHEN auth.uid() IS NOT NULL THEN 'manual' ELSE 'other' END;
  END IF;
  NEW.lead_source_detail := COALESCE(NEW.lead_source_detail, '{}'::jsonb);
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.fill_contact_lead_source() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fill_contact_lead_source() FROM PUBLIC, anon, authenticated;

-- A new card with no source takes its contact's (the person came from
-- there; a card added for them by hand is still that lead), else the
-- same fallback as a contact. Definer: the contact is read whatever
-- the inserting role may see.
CREATE OR REPLACE FUNCTION public.fill_deal_lead_source()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_source TEXT;
  v_detail JSONB;
BEGIN
  IF NEW.lead_source IS NULL THEN
    IF NEW.contact_id IS NOT NULL THEN
      SELECT c.lead_source, c.lead_source_detail INTO v_source, v_detail
      FROM contacts c
      WHERE c.id = NEW.contact_id AND c.account_id = NEW.account_id;
    END IF;
    IF v_source IS NOT NULL THEN
      NEW.lead_source := v_source;
      NEW.lead_source_detail := COALESCE(v_detail, '{}'::jsonb);
    ELSE
      NEW.lead_source := CASE WHEN auth.uid() IS NOT NULL THEN 'manual' ELSE 'other' END;
    END IF;
  END IF;
  NEW.lead_source_detail := COALESCE(NEW.lead_source_detail, '{}'::jsonb);
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.fill_deal_lead_source() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fill_deal_lead_source() FROM PUBLIC, anon, authenticated;

-- The first source never changes on its own: with nobody signed in (the
-- webhook, the API, an automation, an import), an update keeps it. A
-- person may correct it; whether they may edit the row at all is RLS's
-- call (agents and up, on rows they can see), and the activity log
-- records it.
CREATE OR REPLACE FUNCTION public.keep_first_lead_source()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL AND OLD.lead_source IS NOT NULL THEN
    NEW.lead_source := OLD.lead_source;
    NEW.lead_source_detail := OLD.lead_source_detail;
  END IF;
  NEW.lead_source := COALESCE(NEW.lead_source, OLD.lead_source);
  NEW.lead_source_detail := COALESCE(NEW.lead_source_detail, OLD.lead_source_detail, '{}'::jsonb);
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.keep_first_lead_source() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.keep_first_lead_source() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS contacts_fill_lead_source ON public.contacts;
CREATE TRIGGER contacts_fill_lead_source BEFORE INSERT ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.fill_contact_lead_source();
DROP TRIGGER IF EXISTS contacts_keep_lead_source ON public.contacts;
CREATE TRIGGER contacts_keep_lead_source BEFORE UPDATE OF lead_source, lead_source_detail ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.keep_first_lead_source();
DROP TRIGGER IF EXISTS deals_fill_lead_source ON public.deals;
CREATE TRIGGER deals_fill_lead_source BEFORE INSERT ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.fill_deal_lead_source();
DROP TRIGGER IF EXISTS deals_keep_lead_source ON public.deals;
CREATE TRIGGER deals_keep_lead_source BEFORE UPDATE OF lead_source, lead_source_detail ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.keep_first_lead_source();

-- ------------------------------------------------------------
-- 5. Enquiry cards carry their own source. Unchanged from 069 but for
--    the two new arguments: the webhook passes 'whatsapp' or 'meta_ad'
--    (with the ad), the website form 'website' (with the page and its
--    campaign tags). Left out (an older caller): 'whatsapp'.
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS public.open_enquiry_for_contact(UUID, UUID, UUID);

CREATE OR REPLACE FUNCTION public.open_enquiry_for_contact(
  p_account_id UUID,
  p_contact_id UUID,
  p_conversation_id UUID,
  p_lead_source TEXT DEFAULT NULL,
  p_lead_source_detail JSONB DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pipeline UUID;
  v_stage UUID;
  v_owner UUID;
  v_title TEXT;
  v_deal UUID;
  v_source TEXT := COALESCE(NULLIF(btrim(p_lead_source), ''), 'whatsapp');
  v_detail JSONB := CASE WHEN jsonb_typeof(p_lead_source_detail) = 'object' THEN p_lead_source_detail ELSE '{}'::jsonb END;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'System only' USING ERRCODE = '42501';
  END IF;
  IF NOT (v_source = ANY (lead_source_values())) THEN
    RAISE EXCEPTION 'Unknown lead source %', v_source USING ERRCODE = '22023';
  END IF;

  -- The contact must belong to the account.
  SELECT coalesce(nullif(btrim(name), ''), phone) INTO v_title
  FROM contacts WHERE id = p_contact_id AND account_id = p_account_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- Clients (active or paused) are looked after in Coaching. Checked
  -- before the lock: this runs on every message, and most of a
  -- coach's messages come from clients.
  IF EXISTS (
    SELECT 1 FROM coaching_clients
    WHERE contact_id = p_contact_id AND status IN ('active', 'paused')
  ) THEN
    RETURN NULL;
  END IF;

  SELECT id INTO v_pipeline
  FROM pipelines WHERE account_id = p_account_id AND is_enquiries;
  IF v_pipeline IS NOT NULL AND EXISTS (
    SELECT 1 FROM deals
    WHERE pipeline_id = v_pipeline AND contact_id = p_contact_id AND status = 'open'
  ) THEN
    RETURN NULL;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('enquiry:' || p_contact_id::TEXT));

  IF EXISTS (
    SELECT 1 FROM coaching_clients
    WHERE contact_id = p_contact_id AND status IN ('active', 'paused')
  ) THEN
    RETURN NULL;
  END IF;

  v_pipeline := ensure_enquiries_pipeline(p_account_id);

  IF EXISTS (
    SELECT 1 FROM deals
    WHERE pipeline_id = v_pipeline AND contact_id = p_contact_id
      AND (
        status = 'open'
        OR coalesce(closed_at, updated_at, created_at) > NOW() - INTERVAL '7 days'
      )
  ) THEN
    RETURN NULL;
  END IF;

  SELECT id INTO v_stage FROM pipeline_stages
  WHERE pipeline_id = v_pipeline AND stage_key = 'new';
  IF v_stage IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT owner_user_id INTO v_owner FROM accounts WHERE id = p_account_id;

  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, contact_id,
                     conversation_id, title, value, status, lead_source, lead_source_detail)
  VALUES (v_owner, p_account_id, v_pipeline, v_stage, p_contact_id,
          p_conversation_id, v_title, 0, 'open', v_source, v_detail)
  RETURNING id INTO v_deal;
  RETURN v_deal;
END;
$$;

ALTER FUNCTION public.open_enquiry_for_contact(UUID, UUID, UUID, TEXT, JSONB) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.open_enquiry_for_contact(UUID, UUID, UUID, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.open_enquiry_for_contact(UUID, UUID, UUID, TEXT, JSONB) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.open_enquiry_for_contact(UUID, UUID, UUID, TEXT, JSONB) TO service_role;

-- ------------------------------------------------------------
-- 6. The Contacts list: tags and lead source together. Unchanged from
--    025 but for p_lead_sources (NULL or empty: any source). Without
--    tags the page filters the table directly.
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS public.filter_contacts_by_tags(UUID[], TEXT, INT, INT);

CREATE OR REPLACE FUNCTION public.filter_contacts_by_tags(
  p_tag_ids UUID[],
  p_search TEXT DEFAULT NULL,
  p_limit INT DEFAULT 25,
  p_offset INT DEFAULT 0,
  p_lead_sources TEXT[] DEFAULT NULL
)
RETURNS TABLE (contact contacts, total_count BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH matched AS (
    SELECT DISTINCT c.id, c.created_at
    FROM contacts c
    JOIN contact_tags ct ON ct.contact_id = c.id
    WHERE ct.tag_id = ANY(p_tag_ids)
      AND (COALESCE(cardinality(p_lead_sources), 0) = 0 OR c.lead_source = ANY (p_lead_sources))
      AND (
        p_search IS NULL
        OR c.name ILIKE '%' || p_search || '%'
        OR c.phone ILIKE '%' || p_search || '%'
        OR c.email ILIKE '%' || p_search || '%'
      )
  ),
  page AS (
    SELECT id, count(*) OVER() AS total_count
    FROM matched
    ORDER BY created_at DESC, id
    LIMIT p_limit OFFSET p_offset
  )
  SELECT c AS contact, page.total_count
  FROM page
  JOIN contacts c ON c.id = page.id
  ORDER BY c.created_at DESC, c.id;
$$;

ALTER FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT[]) TO authenticated;

-- ------------------------------------------------------------
-- 7. The website form: one public key per account.
--
-- The key is in the page's HTML for anyone to see, so it is an
-- address, not a secret: all it lets someone do is send the form, the
-- same as a visitor. The endpoint limits how often per visitor, drops
-- bots that fill the hidden field, and accepts posts only from the
-- account's own sites (www.example.com and example.com count as the
-- same site): an empty list accepts nothing (the form is off until a
-- site is added in Settings). The database caps how many new contacts
-- the form may add per account per hour (website_form_take_slot), and
-- how often one person already in the CRM may be written to
-- (website_form_take_known). The last site refused, and how many posts
-- were refused, are kept for Settings ("Posts from ... were refused",
-- website_form_note_refused; the endpoint gathers refusals in memory
-- and writes them along with a read it makes anyway, a new site, or
-- every 10 minutes).
-- A new key stops the old snippet. Owners and admins read and change it
-- through the functions below; nothing else of the app's can (RLS on,
-- no policy). The form endpoint reads it with no person signed in.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.website_forms (
  account_id           UUID PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  form_key             TEXT NOT NULL UNIQUE,
  -- Sites allowed to send the form ('https://example.com'); empty:
  -- none (the form is off until one is added).
  allowed_origins      TEXT[] NOT NULL DEFAULT '{}',
  -- Dialling code for numbers typed without one ('91'); NULL: a number
  -- must start with +.
  default_country_code TEXT,
  -- New contacts the form may add per hour, and this hour's count.
  hourly_cap           INT NOT NULL DEFAULT 200,
  hour_started_at      TIMESTAMPTZ,
  hour_count           INT NOT NULL DEFAULT 0,
  -- The last site whose posts were refused (not on the list), how many
  -- posts were refused since it was last cleared, and when it was last
  -- written. Cleared when that site is added, or by hand (Dismiss).
  refused_origin       TEXT,
  refused_count        INT NOT NULL DEFAULT 0,
  refused_at           TIMESTAMPTZ,
  -- Website-lead notifications sent this hour (a fixed hour from the
  -- first): past five, one summary stands in for the rest
  -- (website_form_take_notice).
  notice_hour_started_at TIMESTAMPTZ,
  notice_count         INT NOT NULL DEFAULT 0,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT website_forms_key_check CHECK (form_key ~ '^wf_[0-9a-f]{32}$'),
  CONSTRAINT website_forms_cc_check CHECK (default_country_code IS NULL OR default_country_code ~ '^[1-9][0-9]{0,3}$'),
  CONSTRAINT website_forms_origins_check CHECK (cardinality(allowed_origins) <= 20),
  CONSTRAINT website_forms_cap_check CHECK (hourly_cap BETWEEN 1 AND 10000 AND hour_count >= 0),
  CONSTRAINT website_forms_refused_check CHECK (
    (refused_origin IS NULL OR (length(refused_origin) <= 200 AND refused_origin ~ '^https?://[a-z0-9.-]+(:[0-9]{1,5})?$'))
    AND refused_count >= 0
  ),
  CONSTRAINT website_forms_notice_check CHECK (notice_count >= 0)
);

ALTER TABLE public.website_forms ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.website_forms FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.website_forms TO service_role;

-- How often the form wrote to each person already in the CRM this hour
-- (website_form_take_known). Server only, like website_forms.
CREATE TABLE IF NOT EXISTS public.website_form_contact_posts (
  contact_id      UUID PRIMARY KEY REFERENCES public.contacts(id) ON DELETE CASCADE,
  account_id      UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  hour_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  post_count      INT NOT NULL DEFAULT 0 CHECK (post_count >= 0)
);
ALTER TABLE public.website_form_contact_posts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.website_form_contact_posts FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.website_form_contact_posts TO service_role;
-- An account delete reaches the rows through account_id.
CREATE INDEX IF NOT EXISTS website_form_contact_posts_account_idx ON public.website_form_contact_posts (account_id);

CREATE OR REPLACE FUNCTION public.new_website_form_key()
RETURNS TEXT
LANGUAGE sql
VOLATILE
SET search_path = public
AS $$
  SELECT 'wf_' || replace(gen_random_uuid()::text, '-', '')
$$;
ALTER FUNCTION public.new_website_form_key() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.new_website_form_key() FROM PUBLIC, anon, authenticated;

-- A site with any leading "www." taken off, so www.example.com and
-- example.com compare as the same site (the app does the same).
CREATE OR REPLACE FUNCTION public.website_form_site(p_origin TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT regexp_replace(lower(rtrim(btrim(p_origin), '/')), '^(https?://)www\.', '\1')
$$;
ALTER FUNCTION public.website_form_site(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.website_form_site(TEXT) FROM PUBLIC, anon, authenticated;

-- Every form key, in one row, for the endpoint's list of keys that
-- exist (round 4, L-1): a post for a key it hasn't cached is checked
-- against this list (read at most every 5 seconds per server) instead
-- of one read per key, so a flood of made-up keys costs a few reads and
-- never a budget a real coach's post needs. One text array: about 35
-- bytes a key, so well inside the Data API's answer size for many
-- thousands of accounts.
CREATE OR REPLACE FUNCTION public.website_form_keys()
RETURNS TEXT[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(array_agg(form_key), '{}') FROM website_forms
$$;
ALTER FUNCTION public.website_form_keys() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.website_form_keys() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.website_form_keys() TO service_role;

-- The account's form (made on first use), for Settings. Owners and
-- admins only. The first dialling code follows the account's currency
-- (rupees: 91), and can be changed. Also the last refused site.
DROP FUNCTION IF EXISTS public.website_form_settings(UUID);
CREATE OR REPLACE FUNCTION public.website_form_settings(p_account_id UUID)
RETURNS TABLE (form_key TEXT, allowed_origins TEXT[], default_country_code TEXT,
               refused_origin TEXT, refused_count INT, refused_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  IF NOT is_account_member(p_account_id, 'admin') THEN
    RAISE EXCEPTION 'Only owners and admins can see the website form' USING ERRCODE = '42501';
  END IF;
  INSERT INTO website_forms (account_id, form_key, default_country_code)
  SELECT p_account_id, new_website_form_key(),
         CASE a.default_currency
           WHEN 'INR' THEN '91' WHEN 'USD' THEN '1' WHEN 'GBP' THEN '44' WHEN 'AED' THEN '971'
           WHEN 'AUD' THEN '61' WHEN 'CAD' THEN '1' WHEN 'SGD' THEN '65' ELSE NULL END
  FROM accounts a WHERE a.id = p_account_id
  ON CONFLICT (account_id) DO NOTHING;
  RETURN QUERY
  SELECT w.form_key, w.allowed_origins, w.default_country_code,
         w.refused_origin, w.refused_count, w.refused_at
  FROM website_forms w WHERE w.account_id = p_account_id;
END;
$$;
ALTER FUNCTION public.website_form_settings(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.website_form_settings(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.website_form_settings(UUID) TO authenticated, service_role;

-- One more new contact from the form this hour, if the account's cap
-- allows it (the endpoint asks before it adds a contact; a person
-- already known goes through website_form_take_known). One row update,
-- so two posts at once can't both take the last slot. A fixed hour
-- from the first post.
CREATE OR REPLACE FUNCTION public.website_form_take_slot(p_account_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH took AS (
    UPDATE website_forms w
    SET hour_started_at = CASE WHEN w.hour_started_at > now() - interval '1 hour' THEN w.hour_started_at ELSE now() END,
        hour_count      = CASE WHEN w.hour_started_at > now() - interval '1 hour' THEN w.hour_count + 1 ELSE 1 END
    WHERE w.account_id = p_account_id
      AND (w.hour_started_at IS NULL OR w.hour_started_at <= now() - interval '1 hour' OR w.hour_count < w.hourly_cap)
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM took)
$$;
ALTER FUNCTION public.website_form_take_slot(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.website_form_take_slot(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.website_form_take_slot(UUID) TO service_role;

-- A post for someone already in the CRM (found by the number typed):
-- at most three per person per hour (a fixed hour from their first),
-- and each one also takes a slot of the account's hourly cap, so a
-- list of known numbers can't be used to flood the account either.
-- 'ok', 'person' (this person's three are used) or 'busy' (the
-- account's cap is used; the person's count is given back).
CREATE OR REPLACE FUNCTION public.website_form_take_known(p_account_id UUID, p_contact_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_took BOOLEAN;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM contacts WHERE id = p_contact_id AND account_id = p_account_id) THEN
    RETURN 'person';
  END IF;
  WITH took AS (
    INSERT INTO website_form_contact_posts AS p (contact_id, account_id, hour_started_at, post_count)
    VALUES (p_contact_id, p_account_id, now(), 1)
    ON CONFLICT (contact_id) DO UPDATE
      SET hour_started_at = CASE WHEN p.hour_started_at > now() - interval '1 hour' THEN p.hour_started_at ELSE now() END,
          post_count      = CASE WHEN p.hour_started_at > now() - interval '1 hour' THEN p.post_count + 1 ELSE 1 END
      WHERE p.hour_started_at <= now() - interval '1 hour' OR p.post_count < 3
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM took) INTO v_took;
  IF NOT v_took THEN
    RETURN 'person';
  END IF;
  IF NOT website_form_take_slot(p_account_id) THEN
    UPDATE website_form_contact_posts SET post_count = greatest(0, post_count - 1) WHERE contact_id = p_contact_id;
    RETURN 'busy';
  END IF;
  RETURN 'ok';
END;
$$;
ALTER FUNCTION public.website_form_take_known(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.website_form_take_known(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.website_form_take_known(UUID, UUID) TO service_role;

-- A person the form itself adds has used the first of their three posts
-- this hour (round 4, L-2): the endpoint's write names the website form
-- as the actor (app.actor_kind, audit_current_actor), and this counts
-- it, so a new number and a number already in the CRM get the same
-- answers (nobody can tell from the form whether a number is in the
-- CRM). Only for contacts inserted with source Website.
CREATE OR REPLACE FUNCTION public.website_form_count_new_contact()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (SELECT a.kind FROM audit_current_actor() a) IS DISTINCT FROM 'website_form' THEN
    RETURN NULL;
  END IF;
  INSERT INTO website_form_contact_posts (contact_id, account_id, hour_started_at, post_count)
  VALUES (NEW.id, NEW.account_id, now(), 1)
  ON CONFLICT (contact_id) DO NOTHING;
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.website_form_count_new_contact() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.website_form_count_new_contact() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS contacts_website_form_post ON public.contacts;
CREATE TRIGGER contacts_website_form_post AFTER INSERT ON public.contacts
  FOR EACH ROW WHEN (NEW.lead_source = 'website')
  EXECUTE FUNCTION public.website_form_count_new_contact();

-- The n-th website-lead notification of this hour for the account (a
-- fixed hour from the first), counted before the endpoint sends one
-- (round 4, L-7). The endpoint sends the first five as usual. Past five,
-- this function keeps the one summary per person itself, in the same
-- transaction as the count (round 5): the sixth makes it ("1 more
-- website lead in the last hour", not yet delivered, so the endpoint's
-- flush sends it to phones once), and from the seventh on it raises that
-- summary's count and marks it unread. The count's row is held while
-- this runs, so two leads at once take turns: the seventh can't run
-- before the sixth's summary exists and leave the count at 1. Who gets
-- it is the endpoint's rule for a website lead (inboundRecipients with
-- no assignee): every owner and admin, never an agent or a viewer. A
-- person with no summary this hour (an admin added since) gets one at
-- the current count. Inline, no timer.
CREATE OR REPLACE FUNCTION public.website_form_take_notice(p_account_id UUID)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_n INT;
  v_since TIMESTAMPTZ;
BEGIN
  UPDATE website_forms w
  SET notice_hour_started_at = CASE WHEN w.notice_hour_started_at > now() - interval '1 hour' THEN w.notice_hour_started_at ELSE now() END,
      notice_count           = CASE WHEN w.notice_hour_started_at > now() - interval '1 hour' THEN w.notice_count + 1 ELSE 1 END
  WHERE w.account_id = p_account_id
  RETURNING w.notice_count, w.notice_hour_started_at INTO v_n, v_since;
  IF v_n IS NULL THEN
    RETURN 1;
  END IF;
  IF v_n > 5 THEN
    UPDATE notifications n
    SET title = (v_n - 5)::text, read_at = NULL
    WHERE n.account_id = p_account_id
      AND n.type = 'website_lead_summary'
      AND n.created_at >= v_since;
    INSERT INTO notifications (account_id, user_id, type, conversation_id, contact_id, actor_user_id, title, body)
    SELECT p_account_id, p.user_id, 'website_lead_summary', NULL, NULL, NULL, (v_n - 5)::text, ''
    FROM (SELECT DISTINCT pr.user_id FROM profiles pr
          WHERE pr.account_id = p_account_id
            AND pr.account_role IN ('owner', 'admin')) p
    WHERE NOT EXISTS (
      SELECT 1 FROM notifications n
      WHERE n.account_id = p_account_id
        AND n.user_id = p.user_id
        AND n.type = 'website_lead_summary'
        AND n.created_at >= v_since
    );
  END IF;
  RETURN v_n;
END;
$$;
ALTER FUNCTION public.website_form_take_notice(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.website_form_take_notice(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.website_form_take_notice(UUID) TO service_role;

-- Posts from a site that isn't on the list were refused: p_count of
-- them since the endpoint's last write (it gathers them in memory and
-- writes along with a read it makes anyway, when a new site is refused,
-- or every 10 minutes; round 4, L1 and M1). Every refusal is counted.
-- A site that differs from the one shown takes its place, with its own
-- count, so a second refused site shows at once. Nothing is written
-- when the site is on the list by now (round 4, L-4: a post refused
-- from an old copy just before "Add it"). A site that doesn't look like
-- one ('null', a path) is counted but not kept. True when it wrote.
CREATE OR REPLACE FUNCTION public.website_form_note_refused(p_form_key TEXT, p_origin TEXT, p_count INT DEFAULT 1)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH site AS (
    SELECT CASE WHEN length(o) <= 200 AND o ~ '^https?://[a-z0-9.-]+(:[0-9]{1,5})?$' THEN o END AS origin
    FROM (SELECT lower(rtrim(btrim(COALESCE(p_origin, '')), '/')) AS o) x
  ), n AS (
    SELECT greatest(1, least(COALESCE(p_count, 1), 1000000)) AS c
  ), wrote AS (
    UPDATE website_forms w
    SET refused_origin = COALESCE((SELECT origin FROM site), w.refused_origin),
        refused_count  = CASE
                           WHEN (SELECT origin FROM site) IS NOT NULL
                                AND w.refused_origin IS NOT NULL
                                AND website_form_site(w.refused_origin) <> website_form_site((SELECT origin FROM site))
                             THEN (SELECT c FROM n)
                           ELSE least(1000000000, w.refused_count + (SELECT c FROM n))
                         END,
        refused_at     = now()
    WHERE w.form_key = p_form_key
      AND NOT ((SELECT origin FROM site) IS NOT NULL
               AND website_form_site((SELECT origin FROM site)) IN (SELECT website_form_site(a) FROM unnest(w.allowed_origins) a))
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM wrote)
$$;
ALTER FUNCTION public.website_form_note_refused(TEXT, TEXT, INT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.website_form_note_refused(TEXT, TEXT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.website_form_note_refused(TEXT, TEXT, INT) TO service_role;

-- Change the allowed sites and the dialling code (owners and admins).
-- Sites are 'https://host' or 'http://host' with an optional port, no
-- path, twenty at most. The refused-site notice is cleared when its
-- site is now on the list (www or not), or when p_clear_refused asks.
-- p_expected_origins (round 5): the list the page showed when it
-- loaded. When the saved list is another by now (someone else saved in
-- the meantime), nothing is written and the answer says so
-- ('website_form_stale'), so Settings reads the list again and puts the
-- person's own change on it instead of dropping what the other person
-- saved. NULL: no check.
DROP FUNCTION IF EXISTS public.update_website_form(UUID, TEXT[], TEXT);
DROP FUNCTION IF EXISTS public.update_website_form(UUID, TEXT[], TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS public.update_website_form(UUID, TEXT[], TEXT, BOOLEAN, TEXT[]);
CREATE OR REPLACE FUNCTION public.update_website_form(
  p_account_id UUID,
  p_allowed_origins TEXT[],
  p_default_country_code TEXT,
  p_clear_refused BOOLEAN DEFAULT false,
  p_expected_origins TEXT[] DEFAULT NULL
)
RETURNS TABLE (form_key TEXT, allowed_origins TEXT[], default_country_code TEXT,
               refused_origin TEXT, refused_count INT, refused_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_origins TEXT[];
  v_current TEXT[];
  v_cc TEXT := NULLIF(regexp_replace(COALESCE(p_default_country_code, ''), '[^0-9]', '', 'g'), '');
BEGIN
  IF NOT is_account_member(p_account_id, 'admin') THEN
    RAISE EXCEPTION 'Only owners and admins can change the website form' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(array_agg(DISTINCT lower(rtrim(btrim(o), '/'))), '{}')
    INTO v_origins
  FROM unnest(COALESCE(p_allowed_origins, '{}')) o
  WHERE btrim(o) <> '';
  IF EXISTS (SELECT 1 FROM unnest(v_origins) o WHERE o !~ '^https?://[a-z0-9.-]+(:[0-9]{1,5})?$') THEN
    RAISE EXCEPTION 'A site must look like https://example.com' USING ERRCODE = '22023';
  END IF;
  -- Twenty sites at most (website_forms_origins_check); said plainly so
  -- Settings can say "Your list is full" (round 4, L-6).
  IF cardinality(v_origins) > 20 THEN
    RAISE EXCEPTION 'website_form_list_full: at most 20 sites' USING ERRCODE = '54000';
  END IF;
  PERFORM website_form_settings(p_account_id);
  -- The row is held until this ends, so a save and an "Add it" at the
  -- same moment take turns, each on the list the other left.
  SELECT w.allowed_origins INTO v_current FROM website_forms w WHERE w.account_id = p_account_id FOR UPDATE;
  IF p_expected_origins IS NOT NULL
     AND (SELECT COALESCE(array_agg(DISTINCT lower(rtrim(btrim(o), '/'))), '{}') FROM unnest(p_expected_origins) o WHERE btrim(o) <> '')
         IS DISTINCT FROM
         (SELECT COALESCE(array_agg(DISTINCT lower(rtrim(btrim(o), '/'))), '{}') FROM unnest(v_current) o WHERE btrim(o) <> '') THEN
    RAISE EXCEPTION 'website_form_stale: the list changed since the page loaded' USING ERRCODE = 'P0001';
  END IF;
  UPDATE website_forms w
  SET allowed_origins = v_origins, default_country_code = v_cc, updated_at = now()
  WHERE w.account_id = p_account_id;
  -- refused_at too (round 4, M1), so nothing about the old notice holds
  -- the next refused site back.
  UPDATE website_forms w
  SET refused_origin = NULL, refused_count = 0, refused_at = NULL
  WHERE w.account_id = p_account_id
    AND w.refused_origin IS NOT NULL
    AND (COALESCE(p_clear_refused, false)
         OR website_form_site(w.refused_origin) IN (SELECT website_form_site(o) FROM unnest(v_origins) o));
  RETURN QUERY
  SELECT w.form_key, w.allowed_origins, w.default_country_code,
         w.refused_origin, w.refused_count, w.refused_at
  FROM website_forms w WHERE w.account_id = p_account_id;
END;
$$;
ALTER FUNCTION public.update_website_form(UUID, TEXT[], TEXT, BOOLEAN, TEXT[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.update_website_form(UUID, TEXT[], TEXT, BOOLEAN, TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_website_form(UUID, TEXT[], TEXT, BOOLEAN, TEXT[]) TO authenticated, service_role;

-- "Add it" on Settings' refused-site notice (round 5): one site added to
-- the list as it is now in the database, not to the copy the page
-- loaded, so a site someone else saved in the meantime is never
-- dropped. The row is held while it adds, so two at once take turns.
-- A site already on the list (www or not) isn't added twice. Over
-- twenty sites: 'website_form_list_full', nothing changed. The notice
-- is cleared when its site is now on the list. Owners and admins.
DROP FUNCTION IF EXISTS public.website_form_add_site(UUID, TEXT);
CREATE OR REPLACE FUNCTION public.website_form_add_site(p_account_id UUID, p_origin TEXT)
RETURNS TABLE (form_key TEXT, allowed_origins TEXT[], default_country_code TEXT,
               refused_origin TEXT, refused_count INT, refused_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_site TEXT := lower(rtrim(btrim(COALESCE(p_origin, '')), '/'));
  v_current TEXT[];
  v_origins TEXT[];
BEGIN
  IF NOT is_account_member(p_account_id, 'admin') THEN
    RAISE EXCEPTION 'Only owners and admins can change the website form' USING ERRCODE = '42501';
  END IF;
  IF v_site !~ '^https?://[a-z0-9.-]+(:[0-9]{1,5})?$' OR length(v_site) > 200 THEN
    RAISE EXCEPTION 'A site must look like https://example.com' USING ERRCODE = '22023';
  END IF;
  PERFORM website_form_settings(p_account_id);
  SELECT w.allowed_origins INTO v_current FROM website_forms w WHERE w.account_id = p_account_id FOR UPDATE;
  IF website_form_site(v_site) IN (SELECT website_form_site(o) FROM unnest(v_current) o) THEN
    v_origins := v_current;
  ELSE
    SELECT COALESCE(array_agg(DISTINCT o), '{}') INTO v_origins
    FROM unnest(array_append(v_current, v_site)) o;
    IF cardinality(v_origins) > 20 THEN
      RAISE EXCEPTION 'website_form_list_full: at most 20 sites' USING ERRCODE = '54000';
    END IF;
    UPDATE website_forms w SET allowed_origins = v_origins, updated_at = now()
    WHERE w.account_id = p_account_id;
  END IF;
  UPDATE website_forms w
  SET refused_origin = NULL, refused_count = 0, refused_at = NULL
  WHERE w.account_id = p_account_id
    AND w.refused_origin IS NOT NULL
    AND website_form_site(w.refused_origin) IN (SELECT website_form_site(o) FROM unnest(v_origins) o);
  RETURN QUERY
  SELECT w.form_key, w.allowed_origins, w.default_country_code,
         w.refused_origin, w.refused_count, w.refused_at
  FROM website_forms w WHERE w.account_id = p_account_id;
END;
$$;
ALTER FUNCTION public.website_form_add_site(UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.website_form_add_site(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.website_form_add_site(UUID, TEXT) TO authenticated, service_role;

-- "Dismiss" on the refused-site notice (round 5): clears the notice and
-- touches nothing else (the list stays as it is in the database).
-- Owners and admins.
DROP FUNCTION IF EXISTS public.website_form_dismiss_refused(UUID);
CREATE OR REPLACE FUNCTION public.website_form_dismiss_refused(p_account_id UUID)
RETURNS TABLE (form_key TEXT, allowed_origins TEXT[], default_country_code TEXT,
               refused_origin TEXT, refused_count INT, refused_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  IF NOT is_account_member(p_account_id, 'admin') THEN
    RAISE EXCEPTION 'Only owners and admins can change the website form' USING ERRCODE = '42501';
  END IF;
  PERFORM website_form_settings(p_account_id);
  UPDATE website_forms w
  SET refused_origin = NULL, refused_count = 0, refused_at = NULL
  WHERE w.account_id = p_account_id;
  RETURN QUERY
  SELECT w.form_key, w.allowed_origins, w.default_country_code,
         w.refused_origin, w.refused_count, w.refused_at
  FROM website_forms w WHERE w.account_id = p_account_id;
END;
$$;
ALTER FUNCTION public.website_form_dismiss_refused(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.website_form_dismiss_refused(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.website_form_dismiss_refused(UUID) TO authenticated, service_role;

-- A new key: the old snippet stops working (owners and admins).
DROP FUNCTION IF EXISTS public.rotate_website_form_key(UUID);
CREATE OR REPLACE FUNCTION public.rotate_website_form_key(p_account_id UUID)
RETURNS TABLE (form_key TEXT, allowed_origins TEXT[], default_country_code TEXT,
               refused_origin TEXT, refused_count INT, refused_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  IF NOT is_account_member(p_account_id, 'admin') THEN
    RAISE EXCEPTION 'Only owners and admins can change the website form' USING ERRCODE = '42501';
  END IF;
  PERFORM website_form_settings(p_account_id);
  UPDATE website_forms w SET form_key = new_website_form_key(), updated_at = now()
  WHERE w.account_id = p_account_id;
  RETURN QUERY
  SELECT w.form_key, w.allowed_origins, w.default_country_code,
         w.refused_origin, w.refused_count, w.refused_at
  FROM website_forms w WHERE w.account_id = p_account_id;
END;
$$;
ALTER FUNCTION public.rotate_website_form_key(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rotate_website_form_key(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rotate_website_form_key(UUID) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 8. The card's Activity (078): lead source edits, under Edits, for
--    the card and for its contact. Both functions are 078's with the
--    lead source fields added.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.card_activity_trim(p_table TEXT, p_changes JSONB)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE WHEN p_changes IS NULL THEN NULL ELSE COALESCE((
    SELECT jsonb_object_agg(e.key, e.value)
    FROM jsonb_each(p_changes) e
    WHERE e.key = ANY (CASE p_table
      WHEN 'deals' THEN ARRAY['stage_id', 'status', 'lost_reason', 'value', 'currency', 'title', 'assigned_to',
                              'expected_close_date', 'contact_id', 'pipeline_id', 'notes', 'conversation_id',
                              'lead_source', 'lead_source_detail']
      WHEN 'contacts' THEN ARRAY['name', 'phone', 'email', 'tag', 'tag_id', 'lead_source', 'lead_source_detail']
      WHEN 'contact_notes' THEN ARRAY['note_text']
      WHEN 'coaching_clients' THEN ARRAY['status', 'package_name', 'coach_user_id']
      ELSE ARRAY[]::TEXT[]
    END)
  ), '{}'::jsonb) END
$$;
ALTER FUNCTION public.card_activity_trim(TEXT, JSONB) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.card_activity_trim(TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.card_activity_trim(TEXT, JSONB) TO service_role;

CREATE OR REPLACE FUNCTION public.card_activity_kinds(
  p_table TEXT,
  p_action TEXT,
  p_changes JSONB
) RETURNS TEXT[]
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_table = 'deals' THEN
      CASE p_action
        WHEN 'create' THEN ARRAY['created']
        WHEN 'delete' THEN ARRAY['deleted']
        WHEN 'update' THEN array_remove(ARRAY[
          CASE WHEN p_changes ?| ARRAY['stage_id', 'status'] THEN 'stage' END,
          CASE WHEN p_changes ?| ARRAY['title', 'value', 'currency', 'assigned_to', 'expected_close_date',
                                       'contact_id', 'pipeline_id', 'lead_source', 'lead_source_detail']
                 OR (p_changes ? 'lost_reason' AND NOT p_changes ? 'status') THEN 'edit' END,
          CASE WHEN p_changes ? 'notes' THEN 'note' END
        ], NULL)
        ELSE ARRAY[]::TEXT[]
      END
    WHEN p_table = 'contacts' THEN
      CASE
        WHEN p_action IN ('tag_added', 'tag_removed') THEN ARRAY['edit']
        WHEN p_action = 'update' AND p_changes ?| ARRAY['name', 'phone', 'email', 'lead_source', 'lead_source_detail'] THEN ARRAY['edit']
        ELSE ARRAY[]::TEXT[]
      END
    WHEN p_table = 'contact_notes' THEN ARRAY['note']
    WHEN p_table = 'coaching_clients' THEN
      CASE
        WHEN p_action = 'create' THEN ARRAY['client', 'edit']
        WHEN p_action = 'update' AND p_changes ?| ARRAY['status', 'package_name', 'coach_user_id'] THEN ARRAY['edit']
        WHEN p_action = 'delete' THEN ARRAY['edit']
        ELSE ARRAY[]::TEXT[]
      END
    WHEN p_table = 'appointments' THEN ARRAY['call']
    ELSE ARRAY[]::TEXT[]
  END
$$;
ALTER FUNCTION public.card_activity_kinds(TEXT, TEXT, JSONB) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.card_activity_kinds(TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.card_activity_kinds(TEXT, TEXT, JSONB) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 9. Dashboard: leads by source, in the Sales row. 079's
--    dashboard_overview (assignee compared with the caller's profile
--    id) with `leadsBySource` added to `sales`: per
--    source, the leads opened in the period (the same leads the Leads
--    tile counts: Opportunity cards, or new contacts for an account
--    with no Opportunity board), how many of them are won now, and
--    their won value. Same visibility as the other Sales tiles
--    (agents: their deals and deals on contacts they have).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dashboard_overview(p_days integer, p_tz text DEFAULT 'UTC'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_account UUID;
  v_uid UUID := auth.uid();
  v_pid UUID;  -- the caller's profile id: deals.assigned_to holds one (079)
  v_all BOOLEAN := false;
  v_manager BOOLEAN := false;
  v_role account_role_enum;
  v_tz TEXT := 'UTC';
  v_now TIMESTAMPTZ := now();
  v_start TIMESTAMPTZ;
  v_prev_start TIMESTAMPTZ;
  v_prev_end TIMESTAMPTZ;
  v_unit TEXT;
  v_step INTERVAL;
  v_target INTEGER;
  v_attention JSONB;
  v_replies JSONB;
  v_volume JSONB;
  v_kpis JSONB;
  v_pipeline JSONB;
  v_campaigns JSONB;
  v_setup JSONB;
  v_sales JSONB;
  v_has_enquiries BOOLEAN;
BEGIN
  SELECT p.account_id, p.account_role, p.id
    INTO v_account, v_role, v_pid
  FROM profiles p
  WHERE p.user_id = auth.uid();

  -- Owners, admins and viewers see the whole account; agents see their
  -- own chats and deals. Broadcast and automation numbers are for
  -- owners and admins only (070).
  v_all := v_role IN ('owner', 'admin', 'viewer');
  v_manager := v_role IN ('owner', 'admin');

  IF v_account IS NULL THEN
    RAISE EXCEPTION 'caller is not a member of an account' USING ERRCODE = '42501';
  END IF;

  IF p_days IS NULL OR p_days NOT IN (1, 7, 30, 90) THEN
    RAISE EXCEPTION 'p_days must be one of 1, 7, 30, 90' USING ERRCODE = '22023';
  END IF;

  IF p_tz IS NOT NULL THEN
    BEGIN
      PERFORM v_now AT TIME ZONE p_tz;
      v_tz := p_tz;
    EXCEPTION WHEN invalid_parameter_value THEN
      v_tz := 'UTC';
    END;
  END IF;

  v_start := (date_trunc('day', v_now AT TIME ZONE v_tz) - make_interval(days => p_days - 1)) AT TIME ZONE v_tz;
  v_prev_start := v_start - make_interval(days => p_days);
  v_prev_end := v_now - make_interval(days => p_days);
  v_unit := CASE WHEN p_days = 1 THEN 'hour' ELSE 'day' END;
  v_step := CASE WHEN p_days = 1 THEN interval '1 hour' ELSE interval '1 day' END;

  SELECT a.reply_target_minutes INTO v_target FROM accounts a WHERE a.id = v_account;
  v_target := COALESCE(v_target, 5);

  WITH awaiting AS (
    SELECT
      c.id,
      c.contact_id,
      c.assigned_agent_id,
      c.last_message_text,
      c.last_inbound_at,
      (c.ai_autoreply_disabled AND c.ai_handoff_summary IS NOT NULL) AS handed_off,
      COALESCE((
        SELECT min(m.created_at)
        FROM messages m
        WHERE m.conversation_id = c.id
          AND m.sender_type = 'customer'
          AND m.created_at > COALESCE(c.last_reply_at, '-infinity'::timestamptz)
      ), c.last_inbound_at) AS waiting_since
    FROM conversations c
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid)
      AND c.status <> 'closed'
      AND c.last_inbound_at IS NOT NULL
      AND (c.last_reply_at IS NULL OR c.last_reply_at < c.last_inbound_at)
  ),
  failed AS (
    SELECT m.id, m.conversation_id, m.content_text, m.error_code, m.error_title, m.created_at,
           ct.name AS contact_name, ct.phone AS contact_phone
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    LEFT JOIN contacts ct ON ct.id = c.contact_id
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid)
      AND m.sender_type <> 'customer'
      AND m.status = 'failed'
      AND m.created_at >= v_now - interval '24 hours'
  )
  SELECT jsonb_build_object(
    'waiting', (SELECT count(*) FROM awaiting),
    'oldestWaitingSince', (SELECT min(waiting_since) FROM awaiting),
    'waitingOverTarget', (SELECT count(*) FROM awaiting WHERE waiting_since < v_now - make_interval(mins => v_target)),
    'unassigned', (
      SELECT count(*) FROM conversations c
      WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid) AND c.status = 'open' AND c.assigned_agent_id IS NULL
    ),
    'windowsClosing', (
      SELECT count(*) FROM awaiting
      WHERE last_inbound_at > v_now - interval '24 hours'
        AND last_inbound_at <= v_now - interval '22 hours'
    ),
    'failed', (SELECT count(*) FROM failed),
    'failedMessages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id,
        'conversationId', f.conversation_id,
        'contactName', f.contact_name,
        'contactPhone', f.contact_phone,
        'preview', left(f.content_text, 120),
        'errorCode', f.error_code,
        'errorTitle', f.error_title,
        'at', f.created_at
      ) ORDER BY f.created_at DESC)
      FROM (SELECT * FROM failed ORDER BY created_at DESC LIMIT 10) f
    ), '[]'::jsonb),
    'queue', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'conversationId', q.id,
        'contactName', ct.name,
        'contactPhone', ct.phone,
        'avatarUrl', ct.avatar_url,
        'preview', left(q.last_message_text, 120),
        'waitingSince', q.waiting_since,
        'windowClosesAt', q.last_inbound_at + interval '24 hours',
        'assignedAgentId', q.assigned_agent_id,
        'handedOff', COALESCE(q.handed_off, false)
      ) ORDER BY q.waiting_since)
      FROM (SELECT * FROM awaiting ORDER BY waiting_since LIMIT 6) q
      LEFT JOIN contacts ct ON ct.id = q.contact_id
    ), '[]'::jsonb)
  ) INTO v_attention;

  WITH msgs AS (
    SELECT m.id, m.conversation_id, m.sender_type, m.ai_generated, m.status, m.created_at
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid)
      AND m.created_at >= v_prev_start - interval '1 day'
  ),
  streams AS (
    SELECT
      'human'::text AS kind,
      conversation_id,
      created_at,
      sender_type = 'customer' AS is_customer,
      lag(sender_type = 'customer') OVER (PARTITION BY conversation_id ORDER BY created_at, id) AS prev_customer
    FROM msgs
    WHERE sender_type = 'customer' OR (sender_type = 'agent' AND status <> 'failed')
    UNION ALL
    SELECT
      'ai'::text,
      conversation_id,
      created_at,
      sender_type = 'customer',
      lag(sender_type = 'customer') OVER (PARTITION BY conversation_id ORDER BY created_at, id)
    FROM msgs
    WHERE sender_type = 'customer' OR (ai_generated AND status <> 'failed')
  ),
  turns AS (
    SELECT
      s.kind,
      s.created_at AS asked_at,
      r.sender_id AS reply_agent,
      extract(epoch FROM r.created_at - s.created_at) / 60.0 AS minutes
    FROM streams s
    CROSS JOIN LATERAL (
      SELECT m2.sender_id, m2.created_at
      FROM messages m2
      WHERE m2.conversation_id = s.conversation_id
        AND m2.created_at > s.created_at
        AND m2.status <> 'failed'
        AND CASE WHEN s.kind = 'human' THEN m2.sender_type = 'agent' ELSE m2.ai_generated END
      ORDER BY m2.created_at, m2.id
      LIMIT 1
    ) r
    WHERE s.is_customer
      AND s.prev_customer IS NOT TRUE
      AND s.created_at >= v_prev_start
  ),
  members AS (
    SELECT p.user_id, p.full_name, p.avatar_url, p.account_role
    FROM profiles p
    WHERE p.account_id = v_account
  )
  SELECT jsonb_build_object(
    'medianHuman', (
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
      FROM turns WHERE kind = 'human' AND asked_at >= v_start
    ),
    'medianHumanPrevious', (
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
      FROM turns WHERE kind = 'human' AND asked_at >= v_prev_start AND asked_at < v_prev_end
    ),
    'team', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'userId', mb.user_id,
        'name', mb.full_name,
        'avatarUrl', mb.avatar_url,
        'role', mb.account_role,
        'presence', mp.status,
        'lastSeenAt', mp.last_seen_at,
        'open', (
          SELECT count(*) FROM conversations c
          WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid) AND c.status <> 'closed' AND c.assigned_agent_id = mb.user_id
        ),
        'replies', (
          SELECT count(*) FROM turns
          WHERE kind = 'human' AND reply_agent = mb.user_id AND asked_at >= v_start
        ),
        'medianMinutes', (
          SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
          FROM turns
          WHERE kind = 'human' AND reply_agent = mb.user_id AND asked_at >= v_start
        )
      ) ORDER BY mb.full_name NULLS LAST)
      FROM members mb
      LEFT JOIN member_presence mp ON mp.user_id = mb.user_id AND mp.account_id = v_account
    ), '[]'::jsonb),
    'ai', jsonb_build_object(
      'replies', (
        SELECT count(*)
        FROM messages m
        JOIN conversations c ON c.id = m.conversation_id
        WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid) AND m.ai_generated AND m.created_at >= v_start
      ),
      'medianMinutes', (
        SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
        FROM turns WHERE kind = 'ai' AND asked_at >= v_start
      )
    )
  ) INTO v_replies;

  WITH buckets AS (
    SELECT b
    FROM generate_series(
      date_trunc(v_unit, v_start AT TIME ZONE v_tz),
      date_trunc(v_unit, v_now AT TIME ZONE v_tz),
      v_step
    ) AS b
  ),
  period_msgs AS (
    SELECT m.sender_type, m.created_at AT TIME ZONE v_tz AS local_at
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid)
      AND m.created_at >= v_start
  ),
  msg_counts AS (
    SELECT date_trunc(v_unit, local_at) AS b,
           count(*) FILTER (WHERE sender_type = 'customer') AS incoming,
           count(*) FILTER (WHERE sender_type <> 'customer') AS outgoing
    FROM period_msgs
    GROUP BY 1
  ),
  conv_counts AS (
    SELECT date_trunc(v_unit, created_at AT TIME ZONE v_tz) AS b, count(*) AS n
    FROM conversations
    WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND created_at >= v_start
    GROUP BY 1
  ),
  resolved_counts AS (
    SELECT date_trunc(v_unit, closed_at AT TIME ZONE v_tz) AS b, count(*) AS n
    FROM conversations
    WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND status = 'closed' AND closed_at >= v_start
    GROUP BY 1
  ),
  won_counts AS (
    SELECT date_trunc(v_unit, closed_at AT TIME ZONE v_tz) AS b, count(*) AS n
    FROM deals
    WHERE account_id = v_account AND (v_all OR assigned_to = v_pid OR user_id = v_uid OR (contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = deals.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND status = 'won' AND closed_at >= v_start
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'series', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        't', to_char(bk.b, 'YYYY-MM-DD"T"HH24":"MI'),
        'incoming', COALESCE(mc.incoming, 0),
        'outgoing', COALESCE(mc.outgoing, 0),
        'newConversations', COALESCE(cc.n, 0),
        'resolved', COALESCE(rc.n, 0),
        'dealsWon', COALESCE(wc.n, 0)
      ) ORDER BY bk.b)
      FROM buckets bk
      LEFT JOIN msg_counts mc ON mc.b = bk.b
      LEFT JOIN conv_counts cc ON cc.b = bk.b
      LEFT JOIN resolved_counts rc ON rc.b = bk.b
      LEFT JOIN won_counts wc ON wc.b = bk.b
    ), '[]'::jsonb),
    'hourly', (
      SELECT jsonb_agg(COALESCE(h.n, 0) ORDER BY hr.hour)
      FROM generate_series(0, 23) AS hr(hour)
      LEFT JOIN (
        SELECT extract(hour FROM local_at)::int AS hour, count(*) AS n
        FROM period_msgs
        WHERE sender_type = 'customer'
        GROUP BY 1
      ) h ON h.hour = hr.hour
    )
  ) INTO v_volume;

  SELECT jsonb_build_object(
    'newConversations', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND created_at >= v_start
    ),
    'newConversationsPrevious', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND created_at >= v_prev_start AND created_at < v_prev_end
    ),
    'resolved', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND status = 'closed' AND closed_at >= v_start
    ),
    'resolvedPrevious', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND status = 'closed' AND closed_at >= v_prev_start AND closed_at < v_prev_end
    ),
    'dealsWon', (
      SELECT count(*) FROM deals
      WHERE account_id = v_account AND (v_all OR assigned_to = v_pid OR user_id = v_uid OR (contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = deals.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND status = 'won' AND closed_at >= v_start
    ),
    'dealsWonPrevious', (
      SELECT count(*) FROM deals
      WHERE account_id = v_account AND (v_all OR assigned_to = v_pid OR user_id = v_uid OR (contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = deals.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND status = 'won' AND closed_at >= v_prev_start AND closed_at < v_prev_end
    ),
    'dealsWonValue', (
      SELECT COALESCE(sum(value), 0) FROM deals
      WHERE account_id = v_account AND (v_all OR assigned_to = v_pid OR user_id = v_uid OR (contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = deals.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND status = 'won' AND closed_at >= v_start
    ),
    'broadcastDelivered', (
      SELECT COALESCE(sum(delivered_count), 0) FROM broadcasts
      WHERE v_manager AND account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_start
    ),
    'broadcastRead', (
      SELECT COALESCE(sum(read_count), 0) FROM broadcasts
      WHERE v_manager AND account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_start
    ),
    'broadcastDeliveredPrevious', (
      SELECT COALESCE(sum(delivered_count), 0) FROM broadcasts
      WHERE v_manager AND account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_prev_start
        AND COALESCE(scheduled_at, created_at) < v_prev_end
    ),
    'broadcastReadPrevious', (
      SELECT COALESCE(sum(read_count), 0) FROM broadcasts
      WHERE v_manager AND account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_prev_start
        AND COALESCE(scheduled_at, created_at) < v_prev_end
    )
  ) INTO v_kpis;

  SELECT jsonb_build_object(
    'pipelines', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', pl.id, 'name', pl.name) ORDER BY pl.created_at, pl.id)
      FROM pipelines pl
      WHERE pl.account_id = v_account
    ), '[]'::jsonb),
    'stages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id,
        'pipelineId', s.pipeline_id,
        'name', s.name,
        'color', s.color,
        'dealCount', (SELECT count(*) FROM deals d WHERE d.stage_id = s.id AND (v_all OR d.assigned_to = v_pid OR d.user_id = v_uid OR (d.contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = d.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND d.status = 'open'),
        'totalValue', (SELECT COALESCE(sum(d.value), 0) FROM deals d WHERE d.stage_id = s.id AND (v_all OR d.assigned_to = v_pid OR d.user_id = v_uid OR (d.contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = d.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND d.status = 'open')
      ) ORDER BY s.position, s.created_at)
      FROM pipeline_stages s
      JOIN pipelines pl ON pl.id = s.pipeline_id
      WHERE pl.account_id = v_account
    ), '[]'::jsonb),
    'stats', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'pipelineId', pl.id,
        'won', (
          SELECT count(*) FROM deals d
          WHERE d.pipeline_id = pl.id AND (v_all OR d.assigned_to = v_pid OR d.user_id = v_uid OR (d.contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = d.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND d.status = 'won' AND d.closed_at >= v_start
        ),
        'lost', (
          SELECT count(*) FROM deals d
          WHERE d.pipeline_id = pl.id AND (v_all OR d.assigned_to = v_pid OR d.user_id = v_uid OR (d.contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = d.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND d.status = 'lost' AND d.closed_at >= v_start
        ),
        'avgDaysToWin', (
          SELECT avg(extract(epoch FROM d.closed_at - d.created_at) / 86400.0) FROM deals d
          WHERE d.pipeline_id = pl.id AND (v_all OR d.assigned_to = v_pid OR d.user_id = v_uid OR (d.contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = d.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND d.status = 'won' AND d.closed_at >= v_start
        ),
        'idleDeals', (
          SELECT count(*) FROM deals d
          WHERE d.pipeline_id = pl.id AND (v_all OR d.assigned_to = v_pid OR d.user_id = v_uid OR (d.contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = d.contact_id AND agent_has_contact(c.id, c.user_id, v_uid)))) AND d.status = 'open' AND d.updated_at < v_now - interval '7 days'
        )
      ))
      FROM pipelines pl
      WHERE pl.account_id = v_account
    ), '[]'::jsonb)
  ) INTO v_pipeline;

  SELECT jsonb_build_object(
    'latestBroadcast', (
      SELECT jsonb_build_object(
        'id', b.id,
        'name', b.name,
        'status', b.status,
        'at', COALESCE(b.scheduled_at, b.created_at),
        'recipients', b.total_recipients,
        'delivered', b.delivered_count,
        'read', b.read_count,
        'replied', b.replied_count,
        'failed', b.failed_count
      )
      FROM broadcasts b
      WHERE b.account_id = v_account AND b.status IN ('sending', 'sent', 'failed')
      ORDER BY COALESCE(b.scheduled_at, b.created_at) DESC
      LIMIT 1
    ),
    'automationRuns', (
      SELECT count(*) FROM automation_logs
      WHERE account_id = v_account AND created_at >= v_start
    ),
    'automationFailed', (
      SELECT count(*) FROM automation_logs
      WHERE account_id = v_account AND created_at >= v_start AND status = 'failed'
    ),
    'flowFailed', (
      SELECT count(*) FROM flow_runs
      WHERE account_id = v_account AND status = 'failed' AND ended_at >= v_start
    ),
    'topFailingFlow', (
      SELECT jsonb_build_object('id', f.id, 'name', f.name, 'failed', count(*))
      FROM flow_runs r
      JOIN flows f ON f.id = r.flow_id
      WHERE r.account_id = v_account AND r.status = 'failed' AND r.ended_at >= v_start
      GROUP BY f.id, f.name
      ORDER BY count(*) DESC, f.name
      LIMIT 1
    ),
    'templatesApproved', (
      SELECT count(*) FROM message_templates
      WHERE account_id = v_account AND status = 'APPROVED'
    ),
    'templatesRejected', (
      SELECT count(*) FROM message_templates
      WHERE account_id = v_account AND status = 'REJECTED'
    )
  ) INTO v_campaigns;

  IF NOT v_manager THEN
    v_campaigns := NULL;
  END IF;

  SELECT jsonb_build_object(
    'whatsappConnected', EXISTS (
      SELECT 1 FROM whatsapp_config WHERE account_id = v_account AND status = 'connected'
    ),
    'hasContacts', EXISTS (SELECT 1 FROM contacts WHERE account_id = v_account),
    'hasApprovedTemplate', EXISTS (
      SELECT 1 FROM message_templates WHERE account_id = v_account AND status = 'APPROVED'
    ),
    'memberCount', (SELECT count(*) FROM profiles WHERE account_id = v_account),
    'hasConversations', EXISTS (SELECT 1 FROM conversations WHERE account_id = v_account)
  ) INTO v_setup;

  -- Sales (071): leads, closed deals, open deals, pipeline value and
  -- calls booked. Agents count what they see on the Enquiries board and
  -- in Pipelines: their own deals and deals on contacts they have.
  v_has_enquiries := EXISTS (
    SELECT 1 FROM pipelines WHERE account_id = v_account AND is_enquiries
  );

  WITH vis AS (
    SELECT d.status, d.value, d.created_at, d.closed_at, d.call_booked_at, d.contact_id, d.lead_source,
           COALESCE(pl.is_enquiries, false) AS is_enquiry
    FROM deals d
    JOIN pipelines pl ON pl.id = d.pipeline_id
    LEFT JOIN contacts ct ON ct.id = d.contact_id
    WHERE d.account_id = v_account
      AND (v_all OR d.assigned_to = v_pid OR d.user_id = v_uid
           OR (ct.id IS NOT NULL AND agent_has_contact(ct.id, ct.user_id, v_uid)))
  ),
  new_contacts AS (
    SELECT c.id, c.created_at, c.lead_source
    FROM contacts c
    WHERE NOT v_has_enquiries
      AND c.account_id = v_account
      AND c.created_at >= v_prev_start
      AND (v_all OR agent_has_contact(c.id, c.user_id, v_uid))
  ),
  -- 080: won cards per contact, aggregated once and joined by contact
  -- (a lateral scan of vis per new contact was quadratic: 13 s for a
  -- 20k-contact account with no Opportunity board).
  won_by_contact AS (
    SELECT v.contact_id, count(*) AS n, sum(v.value) AS v
    FROM vis v
    WHERE NOT v_has_enquiries AND v.status = 'won' AND v.contact_id IS NOT NULL
    GROUP BY v.contact_id
  )
  SELECT jsonb_build_object(
    'leadSource', CASE WHEN v_has_enquiries THEN 'enquiries' ELSE 'contacts' END,
    'leads', CASE WHEN v_has_enquiries
      THEN (SELECT count(*) FROM vis WHERE is_enquiry AND created_at >= v_start)
      ELSE (SELECT count(*) FROM new_contacts WHERE created_at >= v_start) END,
    'leadsPrevious', CASE WHEN v_has_enquiries
      THEN (SELECT count(*) FROM vis WHERE is_enquiry AND created_at >= v_prev_start AND created_at < v_prev_end)
      ELSE (SELECT count(*) FROM new_contacts WHERE created_at >= v_prev_start AND created_at < v_prev_end) END,
    'closed', (SELECT count(*) FROM vis WHERE status = 'won' AND closed_at >= v_start),
    'closedPrevious', (SELECT count(*) FROM vis WHERE status = 'won' AND closed_at >= v_prev_start AND closed_at < v_prev_end),
    'closedValue', (SELECT COALESCE(sum(value), 0) FROM vis WHERE status = 'won' AND closed_at >= v_start),
    'openDeals', (SELECT count(*) FROM vis WHERE status = 'open'),
    'openDealsNew', (SELECT count(*) FROM vis WHERE status = 'open' AND created_at >= v_start),
    'pipelineValue', (SELECT COALESCE(sum(value), 0) FROM vis WHERE status = 'open'),
    'pipelineValueNew', (SELECT COALESCE(sum(value), 0) FROM vis WHERE status = 'open' AND created_at >= v_start),
    'callsBooked', (SELECT count(*) FROM vis WHERE call_booked_at >= v_start),
    'callsBookedPrevious', (SELECT count(*) FROM vis WHERE call_booked_at >= v_prev_start AND call_booked_at < v_prev_end),
    'hasBookingStage', EXISTS (
      SELECT 1 FROM pipeline_stages s
      JOIN pipelines pl ON pl.id = s.pipeline_id
      WHERE pl.account_id = v_account AND s.stage_key = 'call_booked'
    ),
    -- 080: the period's leads per source (the same leads the Leads tile
    -- counts); won and won value are those leads won by now.
    'leadsBySource', CASE WHEN v_has_enquiries THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object('source', x.lead_source, 'leads', x.leads, 'won', x.won, 'wonValue', x.won_value)
                       ORDER BY x.leads DESC, x.lead_source)
      FROM (
        SELECT v.lead_source, count(*) AS leads,
               count(*) FILTER (WHERE v.status = 'won') AS won,
               COALESCE(sum(v.value) FILTER (WHERE v.status = 'won'), 0) AS won_value
        FROM vis v
        WHERE v.is_enquiry AND v.created_at >= v_start
        GROUP BY v.lead_source
      ) x
    ), '[]'::jsonb)
    ELSE COALESCE((
      SELECT jsonb_agg(jsonb_build_object('source', x.lead_source, 'leads', x.leads, 'won', x.won, 'wonValue', x.won_value)
                       ORDER BY x.leads DESC, x.lead_source)
      FROM (
        SELECT nc.lead_source, count(*) AS leads,
               count(*) FILTER (WHERE w.n > 0) AS won,
               COALESCE(sum(w.v), 0) AS won_value
        FROM new_contacts nc
        LEFT JOIN won_by_contact w ON w.contact_id = nc.id
        WHERE nc.created_at >= v_start
        GROUP BY nc.lead_source
      ) x
    ), '[]'::jsonb) END
  ) INTO v_sales;

  RETURN jsonb_build_object(
    'generatedAt', v_now,
    'timeZone', v_tz,
    'days', p_days,
    'unit', v_unit,
    'periodStart', v_start,
    'previousStart', v_prev_start,
    'previousEnd', v_prev_end,
    'replyTargetMinutes', v_target,
    'attention', v_attention,
    'replies', v_replies,
    'volume', v_volume,
    'kpis', v_kpis,
    'pipeline', v_pipeline,
    'campaigns', v_campaigns,
    'setup', v_setup,
    'sales', v_sales
  );
END;
$$;

ALTER FUNCTION public.dashboard_overview(INTEGER, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dashboard_overview(INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dashboard_overview(INTEGER, TEXT) TO authenticated;

-- ------------------------------------------------------------
-- 10. A website lead tells the team, like a new WhatsApp lead does
--     (owners and admins: website_lead, written by the form endpoint),
--     and the card's Activity names the website form as who did it
--     (app.actor_kind = 'website_form', label "Website form").
--     Both checks are swapped NOT VALID: existing rows already satisfy
--     them, so neither table is scanned.
-- ------------------------------------------------------------
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'conversation_assigned',
    'new_conversation',
    'new_message',
    'status_changed',
    'team_assigned',
    'team_status_changed',
    'conversation_unassigned',
    'checkin_submitted',
    'deal_assigned',
    'client_assigned',
    'website_lead',
    'website_lead_summary'
  )) NOT VALID;

ALTER TABLE public.audit_log DROP CONSTRAINT IF EXISTS audit_log_actor_kind_check;
ALTER TABLE public.audit_log
  ADD CONSTRAINT audit_log_actor_kind_check
  CHECK (actor_kind IS NULL OR actor_kind IN ('automation', 'ai', 'website_form')) NOT VALID;

-- 078's, with 'website_form' allowed.
CREATE OR REPLACE FUNCTION public.audit_current_actor(OUT kind TEXT, OUT label TEXT)
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
BEGIN
  kind := NULLIF(current_setting('app.actor_kind', true), '');
  IF kind IS NULL OR kind NOT IN ('automation', 'ai', 'website_form') OR auth.uid() IS NOT NULL THEN
    kind := NULL;
    label := NULL;
    RETURN;
  END IF;
  label := left(NULLIF(current_setting('app.actor_label', true), ''), 200);
END;
$$;
ALTER FUNCTION public.audit_current_actor() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.audit_current_actor() FROM PUBLIC, anon, authenticated;

-- 078's generic row trigger, with one change: a users-only table also
-- records what the website form wrote (round 4, M2). Otherwise as 078.
CREATE OR REPLACE FUNCTION public.audit_row_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_category TEXT := TG_ARGV[0];
  v_label_col TEXT := NULLIF(TG_ARGV[1], '');
  v_owner_only BOOLEAN := COALESCE(TG_ARGV[2], '') = 'owner';
  v_ignore TEXT[] := string_to_array(COALESCE(NULLIF(TG_ARGV[3], ''), 'updated_at'), ',');
  v_users_only BOOLEAN := COALESCE(TG_ARGV[4], '') = 'users';
  v_uid UUID := auth.uid();
  v_old JSONB;
  v_new JSONB;
  v_row JSONB;
  v_changes JSONB := '{}'::jsonb;
  v_key TEXT;
  v_account UUID;
  v_name TEXT;
  v_role account_role_enum;
  v_action TEXT;
  v_kind TEXT;
  v_kind_label TEXT;
BEGIN
  -- Users-only tables (a note, a template...) skip what no person did,
  -- except what the website form wrote (080, round 4, M2): its note on a
  -- person then shows as "Website form added a note" in every card's
  -- Activity, like the card it opened.
  IF v_users_only AND v_uid IS NULL
     AND (SELECT a.kind FROM audit_current_actor() a) IS DISTINCT FROM 'website_form' THEN
    RETURN NULL;
  END IF;

  v_ignore := v_ignore || ARRAY['updated_at'];

  IF TG_OP = 'INSERT' THEN
    v_action := 'create';
    v_row := to_jsonb(NEW);
    FOR v_key IN SELECT jsonb_object_keys(v_row) LOOP
      IF v_key = ANY (v_ignore) OR v_key IN ('created_at', 'account_id') THEN
        CONTINUE;
      END IF;
      IF v_row -> v_key IS NULL OR v_row -> v_key = 'null'::jsonb THEN
        CONTINUE;
      END IF;
      v_changes := v_changes || jsonb_build_object(
        v_key,
        jsonb_build_array(NULL,
          CASE WHEN audit_secret_column(v_key) THEN to_jsonb('(set)'::text) ELSE v_row -> v_key END)
      );
    END LOOP;
  ELSIF TG_OP = 'UPDATE' THEN
    v_action := 'update';
    v_old := to_jsonb(OLD);
    v_new := to_jsonb(NEW);
    v_row := v_new;
    FOR v_key IN SELECT jsonb_object_keys(v_new) LOOP
      IF v_key = ANY (v_ignore) THEN
        CONTINUE;
      END IF;
      IF (v_old -> v_key) IS DISTINCT FROM (v_new -> v_key) THEN
        v_changes := v_changes || jsonb_build_object(
          v_key,
          CASE WHEN audit_secret_column(v_key)
            THEN jsonb_build_array(to_jsonb('(hidden)'::text), to_jsonb('(changed)'::text))
            ELSE jsonb_build_array(v_old -> v_key, v_new -> v_key)
          END
        );
      END IF;
    END LOOP;
    IF v_changes = '{}'::jsonb THEN
      RETURN NULL;
    END IF;
  ELSE
    v_action := 'delete';
    v_row := to_jsonb(OLD);
    FOR v_key IN SELECT jsonb_object_keys(v_row) LOOP
      IF v_key = ANY (v_ignore) OR v_key IN ('created_at', 'account_id') THEN
        CONTINUE;
      END IF;
      IF v_row -> v_key IS NULL OR v_row -> v_key = 'null'::jsonb THEN
        CONTINUE;
      END IF;
      v_changes := v_changes || jsonb_build_object(
        v_key,
        jsonb_build_array(
          CASE WHEN audit_secret_column(v_key) THEN to_jsonb('(hidden)'::text) ELSE v_row -> v_key END,
          NULL)
      );
    END LOOP;
  END IF;

  IF TG_TABLE_NAME = 'accounts' THEN
    v_account := (v_row ->> 'id')::uuid;
  ELSE
    v_account := (v_row ->> 'account_id')::uuid;
  END IF;
  -- No entry when the account itself is being deleted (its log goes
  -- with it).
  IF v_account IS NULL
     OR NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = v_account) THEN
    RETURN NULL;
  END IF;

  IF v_uid IS NOT NULL THEN
    SELECT p.full_name, p.account_role INTO v_name, v_role
    FROM profiles p WHERE p.user_id = v_uid;
  ELSE
    SELECT a.kind, a.label INTO v_kind, v_kind_label FROM audit_current_actor() a;
  END IF;

  INSERT INTO audit_log (
    account_id, actor_user_id, actor_name, actor_role, action, category,
    record_table, record_id, record_label, changes, owner_only,
    actor_kind, actor_label
  ) VALUES (
    v_account, v_uid, v_name, v_role, v_action, v_category,
    TG_TABLE_NAME, v_row ->> 'id',
    CASE WHEN v_label_col IS NOT NULL THEN left(v_row ->> v_label_col, 200) END,
    v_changes, v_owner_only,
    v_kind, v_kind_label
  );

  RETURN NULL;
END;
$$;

ALTER FUNCTION public.audit_row_change() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.audit_row_change() FROM PUBLIC, anon, authenticated;
