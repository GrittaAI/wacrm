-- ============================================================
-- 064: Coach OS — per-coach subdomains and client progress tracking.
--
-- 1. accounts.slug: the coach's subdomain, `<slug>.crm.grittaai.com`.
--    Nullable (existing accounts pick one later), unique, lowercase,
--    DNS-safe and never a reserved word. The same rules live in
--    src/lib/tenancy/slug.ts; a unit test keeps the reserved lists in
--    sync. Written through the existing accounts_update policy
--    (admins+), like every other account setting.
--
-- 2. coach_progress_settings: per account, how inbound WhatsApp images
--    are recognised as progress photos (client tag names, caption
--    keywords) and the timezone that decides "that day's" entry.
--
-- 3. coach_progress_entries: one check-in per client contact per day,
--    with optional weight, measurements and notes.
--
-- 4. coach_progress_media: photos (or videos) attached to an entry,
--    by storage key.
--
-- 5. redeem_invitation (re-created from 063) counts the progress tables
--    as data, so joining another account never deletes a coach's
--    client history.
--
-- Isolation: every table carries account_id and RLS checks
-- is_account_member(account_id) like contacts (017). Composite foreign
-- keys make it impossible for an entry to point at another account's
-- contact, or a photo at another account's entry, even for service-role
-- writes (the webhook), which bypass RLS.
--
-- Idempotent: IF NOT EXISTS everywhere, constraints and policies are
-- dropped before being re-created.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Account slugs
-- ------------------------------------------------------------

-- Reserved: labels the platform itself uses, or that would read as
-- the platform's (phishing a coach's clients from `admin.crm…`).
CREATE OR REPLACE FUNCTION public.account_slug_is_reserved(p_slug TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
  SELECT p_slug = ANY (ARRAY[
    'admin', 'api', 'app', 'apps', 'assets', 'auth', 'billing', 'blog',
    'cdn', 'console', 'crm', 'dashboard', 'dev', 'docs', 'email',
    'ftp', 'gritta', 'grittaai', 'help', 'internal', 'login', 'logout',
    'mail', 'main', 'media', 'preview', 'prod', 'production', 'pushup',
    'root', 'secure', 'settings', 'signin', 'signup', 'smtp', 'sso',
    'staging', 'static', 'status', 'support', 'system', 'test',
    'webhook', 'webhooks', 'www'
  ]::TEXT[]);
$$;

-- 3-32 characters of a-z, 0-9 and single hyphens; starts with a
-- letter, never ends with a hyphen. No `--`, which also rules out the
-- punycode `xn--` prefix.
CREATE OR REPLACE FUNCTION public.account_slug_is_valid(p_slug TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
  SELECT p_slug ~ '^[a-z][a-z0-9-]{1,30}[a-z0-9]$'
     AND position('--' IN p_slug) = 0
     AND NOT public.account_slug_is_reserved(p_slug);
$$;

ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS slug TEXT;

ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS accounts_slug_format;
ALTER TABLE public.accounts
  ADD CONSTRAINT accounts_slug_format
  CHECK (slug IS NULL OR public.account_slug_is_valid(slug));

CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_slug
  ON public.accounts (slug) WHERE slug IS NOT NULL;

-- ------------------------------------------------------------
-- Composite keys for same-account foreign keys
-- ------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'contacts_id_account_unique'
      AND conrelid = 'public.contacts'::regclass
  ) THEN
    ALTER TABLE public.contacts
      ADD CONSTRAINT contacts_id_account_unique UNIQUE (id, account_id);
  END IF;
END $$;

-- ------------------------------------------------------------
-- 2. Settings
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coach_progress_settings (
  account_id        UUID PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  -- Off: inbound images are never filed as progress photos.
  enabled           BOOLEAN NOT NULL DEFAULT TRUE,
  -- A contact carrying any of these tags (case-insensitive) is a
  -- coaching client: every image they send is a progress photo.
  client_tag_names  TEXT[] NOT NULL DEFAULT ARRAY['coaching client', 'client']::TEXT[],
  -- Otherwise an image counts when its caption contains one of these.
  caption_keywords  TEXT[] NOT NULL DEFAULT ARRAY[
    'progress', 'check-in', 'checkin', 'check in', 'transformation',
    'weigh-in', 'weigh in'
  ]::TEXT[],
  -- IANA zone deciding which calendar day a photo belongs to.
  timezone          TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT coach_progress_settings_timezone_nonempty CHECK (length(timezone) > 0)
);

ALTER TABLE public.coach_progress_settings ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON public.coach_progress_settings;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.coach_progress_settings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP POLICY IF EXISTS coach_progress_settings_select ON public.coach_progress_settings;
DROP POLICY IF EXISTS coach_progress_settings_insert ON public.coach_progress_settings;
DROP POLICY IF EXISTS coach_progress_settings_update ON public.coach_progress_settings;
DROP POLICY IF EXISTS coach_progress_settings_delete ON public.coach_progress_settings;
CREATE POLICY coach_progress_settings_select ON public.coach_progress_settings
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY coach_progress_settings_insert ON public.coach_progress_settings
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY coach_progress_settings_update ON public.coach_progress_settings
  FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY coach_progress_settings_delete ON public.coach_progress_settings
  FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ------------------------------------------------------------
-- 3. Entries: one check-in per client per day
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coach_progress_entries (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id          UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id          UUID NOT NULL,
  entry_date          DATE NOT NULL,
  weight_kg           NUMERIC(6, 2),
  -- e.g. {"waist_cm": 82, "chest_cm": 101}; numbers keyed by name.
  measurements        JSONB NOT NULL DEFAULT '{}'::JSONB,
  notes               TEXT,
  -- How the entry was first created.
  source              TEXT NOT NULL DEFAULT 'manual',
  created_by_user_id  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT coach_progress_entries_source_check
    CHECK (source IN ('whatsapp', 'manual')),
  CONSTRAINT coach_progress_entries_weight_range
    CHECK (weight_kg IS NULL OR (weight_kg > 0 AND weight_kg < 1000)),
  CONSTRAINT coach_progress_entries_measurements_object
    CHECK (jsonb_typeof(measurements) = 'object'),
  CONSTRAINT coach_progress_entries_one_per_day
    UNIQUE (contact_id, entry_date),
  CONSTRAINT coach_progress_entries_id_account_unique
    UNIQUE (id, account_id),
  CONSTRAINT coach_progress_entries_contact_same_account
    FOREIGN KEY (contact_id, account_id)
    REFERENCES public.contacts (id, account_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_coach_progress_entries_account
  ON public.coach_progress_entries (account_id);
CREATE INDEX IF NOT EXISTS idx_coach_progress_entries_contact_date
  ON public.coach_progress_entries (contact_id, entry_date DESC);

ALTER TABLE public.coach_progress_entries ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON public.coach_progress_entries;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.coach_progress_entries
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP POLICY IF EXISTS coach_progress_entries_select ON public.coach_progress_entries;
DROP POLICY IF EXISTS coach_progress_entries_insert ON public.coach_progress_entries;
DROP POLICY IF EXISTS coach_progress_entries_update ON public.coach_progress_entries;
DROP POLICY IF EXISTS coach_progress_entries_delete ON public.coach_progress_entries;
CREATE POLICY coach_progress_entries_select ON public.coach_progress_entries
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY coach_progress_entries_insert ON public.coach_progress_entries
  FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY coach_progress_entries_update ON public.coach_progress_entries
  FOR UPDATE USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY coach_progress_entries_delete ON public.coach_progress_entries
  FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ------------------------------------------------------------
-- 4. Media attached to an entry
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coach_progress_media (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  entry_id     UUID NOT NULL,
  -- Where the bytes live. Today the inbound message's media URL (the
  -- chat-media mirror or the media proxy path); an S3 object key once
  -- the storage module's 'progress-photos' area lands.
  storage_key  TEXT NOT NULL,
  kind         TEXT NOT NULL DEFAULT 'image',
  mime_type    TEXT,
  caption      TEXT,
  taken_at     TIMESTAMPTZ NOT NULL,
  -- The WhatsApp message it came from, when it came from one.
  message_id   UUID REFERENCES public.messages(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT coach_progress_media_kind_check CHECK (kind IN ('image', 'video')),
  CONSTRAINT coach_progress_media_key_nonempty CHECK (length(storage_key) > 0),
  CONSTRAINT coach_progress_media_entry_same_account
    FOREIGN KEY (entry_id, account_id)
    REFERENCES public.coach_progress_entries (id, account_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_coach_progress_media_entry
  ON public.coach_progress_media (entry_id, taken_at);
CREATE INDEX IF NOT EXISTS idx_coach_progress_media_account
  ON public.coach_progress_media (account_id);
-- A webhook redelivery must not file the same photo twice.
CREATE UNIQUE INDEX IF NOT EXISTS idx_coach_progress_media_message
  ON public.coach_progress_media (message_id) WHERE message_id IS NOT NULL;

ALTER TABLE public.coach_progress_media ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS coach_progress_media_select ON public.coach_progress_media;
DROP POLICY IF EXISTS coach_progress_media_insert ON public.coach_progress_media;
DROP POLICY IF EXISTS coach_progress_media_update ON public.coach_progress_media;
DROP POLICY IF EXISTS coach_progress_media_delete ON public.coach_progress_media;
CREATE POLICY coach_progress_media_select ON public.coach_progress_media
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY coach_progress_media_insert ON public.coach_progress_media
  FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY coach_progress_media_update ON public.coach_progress_media
  FOR UPDATE USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY coach_progress_media_delete ON public.coach_progress_media
  FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ------------------------------------------------------------
-- 5. redeem_invitation also treats progress data as "not empty"
--
-- Same function as 063, plus the three coach_progress tables: a
-- coach with client check-ins must never have that account deleted
-- when they accept an invitation elsewhere.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ad_referrals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM coach_progress_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM coach_progress_entries WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM coach_progress_media WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
