-- ============================================================
-- 068: Coaching — Enquiries board, coaching clients, weekly
-- check-ins and the food diary.
--
-- 1. coach_progress_settings gains the coaching defaults: food diary
--    switch and meal words, the "Logged as lunch" auto-reply switch,
--    the default check-in day/time, one evening reminder, and the
--    thresholds behind each client's status.
--
-- 2. checkin_forms: the coach's weekly check-in forms (ordered
--    questions as JSON). One may be the account default.
--
-- 3. coaching_clients: one row per paying client (a contact), with
--    package, dates, check-in day and coach. Created by "Make client".
--
-- 4. checkin_submissions: one per client per programme week. The
--    client fills it through a private link (token stored hashed);
--    the coach reviews it and sends feedback.
--
-- 5. food_log_entries: meal photos a client sends on WhatsApp, filed
--    by day and meal.
--
-- 6. Enquiries: one pipeline per account is the Enquiries board
--    (stable stage keys new / replied / call_booked / payment_pending
--    / won / lost), deals get a lost reason, and two functions keep
--    the board up to date from WhatsApp traffic.
--
-- 7. Public check-in page: checkin_get / checkin_save, the only way
--    a signed-out client reaches the database, keyed by the hashed
--    link token.
--
-- 8. redeem_invitation counts the new tables as data.
--
-- 9. Backfill: contacts that already carry a client tag become
--    coaching clients, so nobody has to set existing clients up again.
--
-- Isolation: every table carries account_id with RLS through
-- is_account_member(account_id) like 064, and composite foreign keys
-- keep every row pointing at rows of its own account, even for system
-- (webhook) writes that bypass RLS.
--
-- Idempotent: IF NOT EXISTS everywhere; constraints, policies and
-- triggers are dropped before being re-created.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Settings
-- ------------------------------------------------------------
ALTER TABLE public.coach_progress_settings
  ADD COLUMN IF NOT EXISTS food_diary_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS meal_keywords TEXT[] NOT NULL DEFAULT ARRAY[
    'breakfast', 'lunch', 'dinner', 'snack', 'snacks', 'meal', 'food'
  ]::TEXT[],
  ADD COLUMN IF NOT EXISTS meal_auto_reply BOOLEAN NOT NULL DEFAULT FALSE,
  -- 0 = Sunday … 6 = Saturday, in the account's timezone.
  ADD COLUMN IF NOT EXISTS checkin_weekday SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS checkin_time TIME NOT NULL DEFAULT '09:00',
  ADD COLUMN IF NOT EXISTS checkin_reminder BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS missed_after_hours INTEGER NOT NULL DEFAULT 24,
  ADD COLUMN IF NOT EXISTS at_risk_quiet_days INTEGER NOT NULL DEFAULT 4,
  ADD COLUMN IF NOT EXISTS ending_soon_days INTEGER NOT NULL DEFAULT 14;

ALTER TABLE public.coach_progress_settings
  DROP CONSTRAINT IF EXISTS coach_progress_settings_checkin_weekday_range;
ALTER TABLE public.coach_progress_settings
  ADD CONSTRAINT coach_progress_settings_checkin_weekday_range
  CHECK (checkin_weekday BETWEEN 0 AND 6);
ALTER TABLE public.coach_progress_settings
  DROP CONSTRAINT IF EXISTS coach_progress_settings_thresholds_range;
ALTER TABLE public.coach_progress_settings
  ADD CONSTRAINT coach_progress_settings_thresholds_range
  CHECK (
    missed_after_hours BETWEEN 1 AND 168
    AND at_risk_quiet_days BETWEEN 1 AND 60
    AND ending_soon_days BETWEEN 1 AND 90
  );

-- ------------------------------------------------------------
-- 2. Check-in forms
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.checkin_forms (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  -- [{ "id": "weight", "label": "...", "type": "number", "unit": "kg",
  --    "required": true, "options": [] }, ...]
  questions   JSONB NOT NULL DEFAULT '[]'::JSONB,
  is_default  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT checkin_forms_name_length CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  CONSTRAINT checkin_forms_questions_array CHECK (jsonb_typeof(questions) = 'array'),
  CONSTRAINT checkin_forms_id_account_unique UNIQUE (id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_checkin_forms_account ON public.checkin_forms (account_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_checkin_forms_one_default
  ON public.checkin_forms (account_id) WHERE is_default;

ALTER TABLE public.checkin_forms ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON public.checkin_forms;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.checkin_forms
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP POLICY IF EXISTS checkin_forms_select ON public.checkin_forms;
DROP POLICY IF EXISTS checkin_forms_insert ON public.checkin_forms;
DROP POLICY IF EXISTS checkin_forms_update ON public.checkin_forms;
DROP POLICY IF EXISTS checkin_forms_delete ON public.checkin_forms;
CREATE POLICY checkin_forms_select ON public.checkin_forms
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY checkin_forms_insert ON public.checkin_forms
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY checkin_forms_update ON public.checkin_forms
  FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY checkin_forms_delete ON public.checkin_forms
  FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ------------------------------------------------------------
-- 3. Coaching clients
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coaching_clients (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id          UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id          UUID NOT NULL,
  status              TEXT NOT NULL DEFAULT 'active',
  package_name        TEXT NOT NULL,
  start_date          DATE NOT NULL,
  length_weeks        INTEGER NOT NULL,
  end_date            DATE NOT NULL,
  -- 0 = Sunday … 6 = Saturday, in the client's timezone.
  checkin_weekday     SMALLINT NOT NULL DEFAULT 0,
  checkin_time        TIME NOT NULL DEFAULT '09:00',
  form_id             UUID,
  coach_user_id       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  goal                TEXT,
  start_weight_kg     NUMERIC(6, 2),
  goal_weight_kg      NUMERIC(6, 2),
  -- NULL: the account's timezone (coach_progress_settings.timezone).
  timezone            TEXT,
  paused_at           TIMESTAMPTZ,
  ended_at            TIMESTAMPTZ,
  -- The enquiry this client came from, when there was one.
  deal_id             UUID REFERENCES public.deals(id) ON DELETE SET NULL,
  created_by_user_id  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT coaching_clients_status_check
    CHECK (status IN ('active', 'paused', 'ended')),
  CONSTRAINT coaching_clients_package_length
    CHECK (length(btrim(package_name)) BETWEEN 1 AND 120),
  CONSTRAINT coaching_clients_length_range CHECK (length_weeks BETWEEN 1 AND 104),
  CONSTRAINT coaching_clients_dates CHECK (end_date >= start_date),
  CONSTRAINT coaching_clients_weekday_range CHECK (checkin_weekday BETWEEN 0 AND 6),
  CONSTRAINT coaching_clients_weights_range CHECK (
    (start_weight_kg IS NULL OR (start_weight_kg > 0 AND start_weight_kg < 1000))
    AND (goal_weight_kg IS NULL OR (goal_weight_kg > 0 AND goal_weight_kg < 1000))
  ),
  CONSTRAINT coaching_clients_one_per_contact UNIQUE (contact_id),
  CONSTRAINT coaching_clients_id_account_unique UNIQUE (id, account_id),
  CONSTRAINT coaching_clients_contact_same_account
    FOREIGN KEY (contact_id, account_id)
    REFERENCES public.contacts (id, account_id) ON DELETE CASCADE,
  CONSTRAINT coaching_clients_form_same_account
    FOREIGN KEY (form_id, account_id)
    REFERENCES public.checkin_forms (id, account_id) ON DELETE SET NULL (form_id)
);

CREATE INDEX IF NOT EXISTS idx_coaching_clients_account_status
  ON public.coaching_clients (account_id, status);

ALTER TABLE public.coaching_clients ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON public.coaching_clients;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.coaching_clients
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP POLICY IF EXISTS coaching_clients_select ON public.coaching_clients;
DROP POLICY IF EXISTS coaching_clients_insert ON public.coaching_clients;
DROP POLICY IF EXISTS coaching_clients_update ON public.coaching_clients;
DROP POLICY IF EXISTS coaching_clients_delete ON public.coaching_clients;
CREATE POLICY coaching_clients_select ON public.coaching_clients
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY coaching_clients_insert ON public.coaching_clients
  FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY coaching_clients_update ON public.coaching_clients
  FOR UPDATE USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY coaching_clients_delete ON public.coaching_clients
  FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ------------------------------------------------------------
-- 4. Weekly check-ins
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.checkin_submissions (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id           UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  client_id            UUID NOT NULL,
  -- Programme week this check-in closes (week 1 = first 7 days).
  week_number          INTEGER NOT NULL,
  due_at               TIMESTAMPTZ NOT NULL,
  -- open: waiting for the client. submitted: waiting for the coach.
  -- reviewed: the coach is done. "Missed" is open past the
  -- account's missed_after_hours, worked out when read.
  status               TEXT NOT NULL DEFAULT 'open',
  -- The questions as they were that week, so a later form change
  -- doesn't rewrite history.
  questions            JSONB NOT NULL DEFAULT '[]'::JSONB,
  -- { "<question id>": <number | string | boolean> }
  answers              JSONB NOT NULL DEFAULT '{}'::JSONB,
  -- [{ "slot": "front", "key": "<accountId>/progress-photos/<uuid>.jpg" }]
  photos               JSONB NOT NULL DEFAULT '[]'::JSONB,
  client_note          TEXT,
  submitted_at         TIMESTAMPTZ,
  edited_at            TIMESTAMPTZ,
  reviewed_at          TIMESTAMPTZ,
  reviewed_by_user_id  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  feedback             TEXT,
  -- sha256 (hex) of the private link token; the token itself is never stored.
  token_hash           TEXT,
  token_expires_at     TIMESTAMPTZ,
  link_sent_at         TIMESTAMPTZ,
  reminder_sent_at     TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT checkin_submissions_status_check
    CHECK (status IN ('open', 'submitted', 'reviewed')),
  CONSTRAINT checkin_submissions_week_positive CHECK (week_number >= 1),
  CONSTRAINT checkin_submissions_questions_array CHECK (jsonb_typeof(questions) = 'array'),
  CONSTRAINT checkin_submissions_answers_object CHECK (jsonb_typeof(answers) = 'object'),
  CONSTRAINT checkin_submissions_photos_array CHECK (jsonb_typeof(photos) = 'array'),
  CONSTRAINT checkin_submissions_note_length CHECK (client_note IS NULL OR length(client_note) <= 2000),
  CONSTRAINT checkin_submissions_feedback_length CHECK (feedback IS NULL OR length(feedback) <= 4000),
  CONSTRAINT checkin_submissions_token_hash_format
    CHECK (token_hash IS NULL OR token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT checkin_submissions_one_per_week UNIQUE (client_id, week_number),
  CONSTRAINT checkin_submissions_id_account_unique UNIQUE (id, account_id),
  CONSTRAINT checkin_submissions_client_same_account
    FOREIGN KEY (client_id, account_id)
    REFERENCES public.coaching_clients (id, account_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_checkin_submissions_token
  ON public.checkin_submissions (token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_checkin_submissions_account_status
  ON public.checkin_submissions (account_id, status, due_at DESC);

ALTER TABLE public.checkin_submissions ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON public.checkin_submissions;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.checkin_submissions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP POLICY IF EXISTS checkin_submissions_select ON public.checkin_submissions;
DROP POLICY IF EXISTS checkin_submissions_insert ON public.checkin_submissions;
DROP POLICY IF EXISTS checkin_submissions_update ON public.checkin_submissions;
DROP POLICY IF EXISTS checkin_submissions_delete ON public.checkin_submissions;
CREATE POLICY checkin_submissions_select ON public.checkin_submissions
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY checkin_submissions_insert ON public.checkin_submissions
  FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY checkin_submissions_update ON public.checkin_submissions
  FOR UPDATE USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY checkin_submissions_delete ON public.checkin_submissions
  FOR DELETE USING (is_account_member(account_id, 'admin'));

-- Progress entries made from a submitted check-in are marked as such.
ALTER TABLE public.coach_progress_entries
  DROP CONSTRAINT IF EXISTS coach_progress_entries_source_check;
ALTER TABLE public.coach_progress_entries
  ADD CONSTRAINT coach_progress_entries_source_check
  CHECK (source IN ('whatsapp', 'manual', 'checkin'));

-- ------------------------------------------------------------
-- 5. Food diary
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.food_log_entries (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  client_id      UUID NOT NULL,
  log_date       DATE NOT NULL,
  meal           TEXT NOT NULL,
  storage_key    TEXT NOT NULL,
  mime_type      TEXT,
  caption        TEXT,
  taken_at       TIMESTAMPTZ NOT NULL,
  message_id     UUID REFERENCES public.messages(id) ON DELETE SET NULL,
  -- The coach's tick or short comment on the meal.
  coach_reaction TEXT,
  coach_comment  TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT food_log_entries_meal_check
    CHECK (meal IN ('breakfast', 'lunch', 'snacks', 'dinner', 'other')),
  CONSTRAINT food_log_entries_key_nonempty CHECK (length(storage_key) > 0),
  CONSTRAINT food_log_entries_comment_length
    CHECK (coach_comment IS NULL OR length(coach_comment) <= 1000),
  CONSTRAINT food_log_entries_client_same_account
    FOREIGN KEY (client_id, account_id)
    REFERENCES public.coaching_clients (id, account_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_food_log_entries_client_date
  ON public.food_log_entries (client_id, log_date DESC);
CREATE INDEX IF NOT EXISTS idx_food_log_entries_account
  ON public.food_log_entries (account_id);
-- A webhook redelivery must not file the same photo twice.
CREATE UNIQUE INDEX IF NOT EXISTS idx_food_log_entries_message
  ON public.food_log_entries (message_id) WHERE message_id IS NOT NULL;

ALTER TABLE public.food_log_entries ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON public.food_log_entries;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.food_log_entries
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP POLICY IF EXISTS food_log_entries_select ON public.food_log_entries;
DROP POLICY IF EXISTS food_log_entries_insert ON public.food_log_entries;
DROP POLICY IF EXISTS food_log_entries_update ON public.food_log_entries;
DROP POLICY IF EXISTS food_log_entries_delete ON public.food_log_entries;
CREATE POLICY food_log_entries_select ON public.food_log_entries
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY food_log_entries_insert ON public.food_log_entries
  FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY food_log_entries_update ON public.food_log_entries
  FOR UPDATE USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY food_log_entries_delete ON public.food_log_entries
  FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ------------------------------------------------------------
-- 6. Enquiries board
-- ------------------------------------------------------------
ALTER TABLE public.pipelines
  ADD COLUMN IF NOT EXISTS is_enquiries BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX IF NOT EXISTS idx_pipelines_one_enquiries_board
  ON public.pipelines (account_id) WHERE is_enquiries;

-- Stable meaning of a stage, independent of its (editable) name.
ALTER TABLE public.pipeline_stages
  ADD COLUMN IF NOT EXISTS stage_key TEXT;
ALTER TABLE public.pipeline_stages
  DROP CONSTRAINT IF EXISTS pipeline_stages_stage_key_check;
ALTER TABLE public.pipeline_stages
  ADD CONSTRAINT pipeline_stages_stage_key_check
  CHECK (stage_key IS NULL OR stage_key IN (
    'new', 'replied', 'call_booked', 'payment_pending', 'won', 'lost'
  ));
CREATE UNIQUE INDEX IF NOT EXISTS idx_pipeline_stages_key
  ON public.pipeline_stages (pipeline_id, stage_key) WHERE stage_key IS NOT NULL;

ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS lost_reason TEXT;
ALTER TABLE public.deals DROP CONSTRAINT IF EXISTS deals_lost_reason_check;
ALTER TABLE public.deals
  ADD CONSTRAINT deals_lost_reason_check
  CHECK (lost_reason IS NULL OR lost_reason IN ('price', 'timing', 'no_reply', 'other'));
CREATE INDEX IF NOT EXISTS idx_deals_contact_open
  ON public.deals (contact_id) WHERE status = 'open';

-- The account's Enquiries board, created with its six stages the first
-- time it is asked for. Signed-in callers must be members (agent+);
-- system callers (the webhook, no auth.uid()) are trusted.
CREATE OR REPLACE FUNCTION public.ensure_enquiries_pipeline(p_account_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pipeline UUID;
  v_owner UUID;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT is_account_member(p_account_id, 'agent') THEN
    RAISE EXCEPTION 'Not a member of this account' USING ERRCODE = '42501';
  END IF;

  -- Two first messages at once must not create two boards.
  PERFORM pg_advisory_xact_lock(hashtext('enquiries:' || p_account_id::TEXT));

  SELECT id INTO v_pipeline
  FROM pipelines WHERE account_id = p_account_id AND is_enquiries;
  IF v_pipeline IS NOT NULL THEN
    RETURN v_pipeline;
  END IF;

  SELECT owner_user_id INTO v_owner FROM accounts WHERE id = p_account_id;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'Account not found' USING ERRCODE = '22023';
  END IF;

  INSERT INTO pipelines (user_id, account_id, name, is_enquiries)
  VALUES (v_owner, p_account_id, 'Enquiries', TRUE)
  RETURNING id INTO v_pipeline;

  INSERT INTO pipeline_stages (pipeline_id, name, position, color, stage_key) VALUES
    (v_pipeline, 'New',             0, '#3b82f6', 'new'),
    (v_pipeline, 'Replied',         1, '#14b8a6', 'replied'),
    (v_pipeline, 'Call booked',     2, '#f59e0b', 'call_booked'),
    (v_pipeline, 'Payment pending', 3, '#f97316', 'payment_pending'),
    (v_pipeline, 'Won',             4, '#22c55e', 'won'),
    (v_pipeline, 'Lost',            5, '#64748b', 'lost');

  RETURN v_pipeline;
END;
$$;

ALTER FUNCTION public.ensure_enquiries_pipeline(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.ensure_enquiries_pipeline(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ensure_enquiries_pipeline(UUID) TO authenticated, service_role;

-- A first message from someone who isn't a coaching client opens an
-- enquiry in New, unless they already have an open one. Returns the
-- new deal's id, or NULL when nothing was created. System only.
CREATE OR REPLACE FUNCTION public.open_enquiry_for_contact(
  p_account_id UUID,
  p_contact_id UUID,
  p_conversation_id UUID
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
BEGIN
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'System only' USING ERRCODE = '42501';
  END IF;

  -- The contact must belong to the account.
  SELECT coalesce(nullif(btrim(name), ''), phone) INTO v_title
  FROM contacts WHERE id = p_contact_id AND account_id = p_account_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('enquiry:' || p_contact_id::TEXT));

  -- Clients (active or paused) are looked after in Coaching.
  IF EXISTS (
    SELECT 1 FROM coaching_clients
    WHERE contact_id = p_contact_id AND status IN ('active', 'paused')
  ) THEN
    RETURN NULL;
  END IF;

  v_pipeline := ensure_enquiries_pipeline(p_account_id);

  IF EXISTS (
    SELECT 1 FROM deals
    WHERE pipeline_id = v_pipeline AND contact_id = p_contact_id AND status = 'open'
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
                     conversation_id, title, value, status)
  VALUES (v_owner, p_account_id, v_pipeline, v_stage, p_contact_id,
          p_conversation_id, v_title, 0, 'open')
  RETURNING id INTO v_deal;
  RETURN v_deal;
END;
$$;

ALTER FUNCTION public.open_enquiry_for_contact(UUID, UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.open_enquiry_for_contact(UUID, UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.open_enquiry_for_contact(UUID, UUID, UUID) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.open_enquiry_for_contact(UUID, UUID, UUID) TO service_role;

-- ------------------------------------------------------------
-- 7. Public check-in page
--
-- The client is signed out; the private link's token is the only
-- credential. Both functions take the token's sha256 (the server
-- hashes it), answer nothing for an unknown or expired token, and
-- never return another client's data.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.checkin_get(p_token_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row RECORD;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN NULL;
  END IF;

  SELECT s.id, s.account_id, s.week_number, s.due_at, s.status,
         s.questions, s.answers, s.photos, s.client_note, s.submitted_at,
         cc.length_weeks, cc.status AS client_status,
         coalesce(nullif(btrim(ct.name), ''), '') AS client_name,
         coalesce(nullif(btrim(cp.full_name), ''), nullif(btrim(a.name), ''), '') AS coach_name
  INTO v_row
  FROM checkin_submissions s
  JOIN coaching_clients cc ON cc.id = s.client_id AND cc.account_id = s.account_id
  JOIN contacts ct ON ct.id = cc.contact_id AND ct.account_id = cc.account_id
  JOIN accounts a ON a.id = s.account_id
  LEFT JOIN profiles cp ON cp.user_id = cc.coach_user_id
  WHERE s.token_hash = p_token_hash
    AND s.token_expires_at > NOW();

  IF NOT FOUND OR v_row.client_status = 'ended' THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'submission_id', v_row.id,
    'account_id', v_row.account_id,
    'week_number', v_row.week_number,
    'length_weeks', v_row.length_weeks,
    'due_at', v_row.due_at,
    'status', v_row.status,
    'questions', v_row.questions,
    'answers', v_row.answers,
    'photos', v_row.photos,
    'client_note', v_row.client_note,
    'submitted_at', v_row.submitted_at,
    'client_first_name', split_part(v_row.client_name, ' ', 1),
    'coach_name', v_row.coach_name
  );
END;
$$;

-- Saves the client's answers (a draft while p_submit is false). A
-- second submit updates the same week and marks it edited; a reviewed
-- check-in that the client changes goes back to the coach.
CREATE OR REPLACE FUNCTION public.checkin_save(
  p_token_hash TEXT,
  p_answers JSONB,
  p_photos JSONB,
  p_client_note TEXT,
  p_submit BOOLEAN
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
  v_status TEXT;
  v_submitted TIMESTAMPTZ;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN NULL;
  END IF;
  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'object'
     OR p_photos IS NULL OR jsonb_typeof(p_photos) <> 'array' THEN
    RAISE EXCEPTION 'Invalid answers' USING ERRCODE = '22023';
  END IF;

  SELECT s.id, s.status, s.submitted_at INTO v_id, v_status, v_submitted
  FROM checkin_submissions s
  JOIN coaching_clients cc ON cc.id = s.client_id AND cc.account_id = s.account_id
  WHERE s.token_hash = p_token_hash
    AND s.token_expires_at > NOW()
    AND cc.status <> 'ended'
  FOR UPDATE OF s;

  IF v_id IS NULL THEN
    RETURN NULL;
  END IF;

  UPDATE checkin_submissions
  SET answers = p_answers,
      photos = p_photos,
      client_note = nullif(btrim(coalesce(p_client_note, '')), ''),
      status = CASE WHEN p_submit THEN 'submitted' ELSE status END,
      submitted_at = CASE
        WHEN p_submit AND v_submitted IS NULL THEN NOW() ELSE submitted_at END,
      edited_at = CASE
        WHEN p_submit AND v_submitted IS NOT NULL THEN NOW() ELSE edited_at END,
      reviewed_at = CASE WHEN p_submit THEN NULL ELSE reviewed_at END
  WHERE id = v_id
  RETURNING status INTO v_status;

  RETURN jsonb_build_object('submission_id', v_id, 'status', v_status);
END;
$$;

ALTER FUNCTION public.checkin_get(TEXT) OWNER TO postgres;
ALTER FUNCTION public.checkin_save(TEXT, JSONB, JSONB, TEXT, BOOLEAN) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.checkin_get(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.checkin_save(TEXT, JSONB, JSONB, TEXT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.checkin_get(TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.checkin_save(TEXT, JSONB, JSONB, TEXT, BOOLEAN)
  TO anon, authenticated, service_role;


-- ------------------------------------------------------------
-- 8. redeem_invitation (re-created from 064) also treats coaching
--    data as "not empty".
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
    UNION ALL SELECT 1 FROM checkin_forms WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM coaching_clients WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM checkin_submissions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM food_log_entries WHERE account_id = v_old_account_id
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

-- ------------------------------------------------------------
-- 9. Backfill: contacts already tagged as clients (064's tag rule)
--    become active coaching clients on a 12-week package starting
--    today, so existing coaches see their clients straight away.
--    The coach can correct the package from the client's profile.
-- ------------------------------------------------------------
INSERT INTO public.coaching_clients (
  account_id, contact_id, status, package_name, start_date,
  length_weeks, end_date, checkin_weekday, checkin_time
)
SELECT DISTINCT ON (c.id)
  c.account_id, c.id, 'active', 'Coaching',
  CURRENT_DATE, 12, CURRENT_DATE + 83,
  coalesce(s.checkin_weekday, 0), coalesce(s.checkin_time, '09:00'::TIME)
FROM public.contacts c
JOIN public.contact_tags ct ON ct.contact_id = c.id
JOIN public.tags t ON t.id = ct.tag_id AND t.account_id = c.account_id
LEFT JOIN public.coach_progress_settings s ON s.account_id = c.account_id
WHERE lower(btrim(t.name)) = ANY (
  SELECT lower(btrim(x))
  FROM unnest(coalesce(s.client_tag_names, ARRAY['coaching client', 'client']::TEXT[])) AS x
)
ON CONFLICT (contact_id) DO NOTHING;
