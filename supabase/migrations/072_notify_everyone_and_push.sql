-- ============================================================
-- 072: Everyone who should hear about it is told, and phones get it
-- even when the app is closed.
--
-- 1. Owners and admins now hear about everything that happens to a
--    conversation, not only the assignee:
--      team_assigned          a chat was assigned to a teammate
--                             (by someone, or by auto-assign)
--      team_status_changed    a teammate changed a chat's status
--    and the person a chat was taken away from is told:
--      conversation_unassigned
--    (Lead messages for owners/admins are written by the app,
--    src/lib/notifications/team.ts.)
-- 2. A client sending their weekly check-in tells their coach and the
--    owners/admins: checkin_submitted.
--    Giving someone a deal (deals.assigned_to) or a coaching client
--    (coaching_clients.coach_user_id) tells them and the owners/admins:
--    deal_assigned, client_assigned. Title: the deal's title or the
--    client's name; body: '' for the person given it, else their name.
-- 3. Web Push: push_subscriptions (one row per browser/phone that
--    allowed notifications) and web_push_keys (this server's VAPID key
--    pair, made on first use, private half encrypted with
--    ENCRYPTION_KEY). Both are server-only: no browser role can read
--    or write them.
--
-- Viewers are never notified (they can't act), and the person who did
-- the thing is never told about it.
-- ============================================================

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check;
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
    'client_assigned'
  ));

-- ============================================================
-- Helper: one row for each owner/admin of the account, minus the
-- people listed in p_skip (the actor, the assignee who already gets
-- their own row). Internal: triggers call it, nobody else may.
-- ============================================================
CREATE OR REPLACE FUNCTION public.notify_account_admins(
  p_account_id UUID,
  p_skip UUID[],
  p_type TEXT,
  p_conversation_id UUID,
  p_contact_id UUID,
  p_actor UUID,
  p_title TEXT,
  p_body TEXT
) RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body
  )
  SELECT p_account_id, p.user_id, p_type, p_conversation_id, p_contact_id,
         p_actor, p_title, p_body
  FROM profiles p
  WHERE p.account_id = p_account_id
    AND p.account_role IN ('owner', 'admin')
    AND NOT (p.user_id = ANY (array_remove(COALESCE(p_skip, ARRAY[]::UUID[]), NULL)));
$$;
ALTER FUNCTION public.notify_account_admins(UUID, UUID[], TEXT, UUID, UUID, UUID, TEXT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.notify_account_admins(UUID, UUID[], TEXT, UUID, UUID, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;

-- ============================================================
-- Assignment: the new assignee (as before), the owners/admins, and the
-- teammate the chat was taken from.
-- ============================================================
CREATE OR REPLACE FUNCTION public.notify_conversation_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_old UUID := CASE WHEN TG_OP = 'UPDATE' THEN OLD.assigned_agent_id END;
  v_new UUID := NEW.assigned_agent_id;
  v_contact_name TEXT;
  v_actor_name TEXT;
  v_assignee_name TEXT;
  v_new_is_member BOOLEAN := false;
  v_new_role TEXT;
BEGIN
  IF v_new IS NOT DISTINCT FROM v_old THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
  FROM contacts WHERE id = NEW.contact_id;
  IF v_actor IS NOT NULL THEN
    SELECT full_name INTO v_actor_name FROM profiles WHERE user_id = v_actor;
  END IF;

  IF v_new IS NOT NULL THEN
    SELECT true, account_role::TEXT, COALESCE(NULLIF(full_name, ''), email)
    INTO v_new_is_member, v_new_role, v_assignee_name
    FROM profiles
    WHERE user_id = v_new AND account_id = NEW.account_id;
  END IF;

  -- The new assignee, unless they took it themselves.
  IF v_new_is_member AND v_new_role <> 'viewer'
     AND v_new IS DISTINCT FROM v_actor
     AND EXISTS (
       SELECT 1 FROM profiles
       WHERE user_id = NEW.assigned_agent_id AND account_id = NEW.account_id
     ) THEN
    INSERT INTO notifications (
      account_id, user_id, type, conversation_id, contact_id,
      actor_user_id, title, body
    ) VALUES (
      NEW.account_id, v_new, 'conversation_assigned', NEW.id, NEW.contact_id,
      v_actor,
      'New conversation assigned',
      COALESCE(v_actor_name, 'Someone') || ' assigned you a conversation with '
        || COALESCE(v_contact_name, 'a contact')
    );
  END IF;

  -- Owners and admins: who got it. Title is the assignee's name.
  IF v_new_is_member THEN
    PERFORM notify_account_admins(
      NEW.account_id,
      ARRAY[v_new, v_actor]::UUID[],
      'team_assigned', NEW.id, NEW.contact_id, v_actor,
      COALESCE(v_assignee_name, 'a teammate'),
      CASE WHEN v_actor IS NULL
        THEN COALESCE(v_contact_name, 'A contact') || ' was assigned to '
             || COALESCE(v_assignee_name, 'a teammate')
        ELSE COALESCE(v_actor_name, 'Someone') || ' assigned '
             || COALESCE(v_contact_name, 'a contact') || ' to '
             || COALESCE(v_assignee_name, 'a teammate')
      END
    );
  END IF;

  -- Nobody has it now: owners and admins hear who let it go. Title ''
  -- means "unassigned" (src/lib/notifications/notification-text.ts).
  IF v_new IS NULL AND v_old IS NOT NULL THEN
    PERFORM notify_account_admins(
      NEW.account_id,
      ARRAY[v_old, v_actor]::UUID[],
      'team_assigned', NEW.id, NEW.contact_id, v_actor,
      '',
      COALESCE(v_actor_name, 'Someone') || ' unassigned '
        || COALESCE(v_contact_name, 'a contact')
    );
  END IF;

  -- The teammate it was taken from, unless they let it go themselves.
  IF v_old IS NOT NULL AND v_old IS DISTINCT FROM v_actor
     AND EXISTS (
       SELECT 1 FROM profiles
       WHERE user_id = v_old AND account_id = NEW.account_id
         AND account_role <> 'viewer'
     ) THEN
    INSERT INTO notifications (
      account_id, user_id, type, conversation_id, contact_id,
      actor_user_id, title, body
    ) VALUES (
      NEW.account_id, v_old, 'conversation_unassigned', NEW.id, NEW.contact_id,
      v_actor,
      -- The new assignee's name, or '' when nobody has it now.
      COALESCE(v_assignee_name, ''),
      COALESCE(v_actor_name, 'Someone') || ' moved your conversation with '
        || COALESCE(v_contact_name, 'a contact')
        || CASE WHEN v_assignee_name IS NOT NULL THEN ' to ' || v_assignee_name ELSE '' END
    );
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to create assignment notification for conversation %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.notify_conversation_assigned() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.notify_conversation_assigned() FROM PUBLIC, anon, authenticated;

-- ============================================================
-- Status: the assignee (as before) and the owners/admins. Only changes
-- made by a signed-in teammate, as before: a lead writing in re-opens
-- the chat (already a message notification) and automations closing
-- chats would only be noise.
-- ============================================================
CREATE OR REPLACE FUNCTION public.notify_conversation_status_changed()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status OR v_actor IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
  FROM contacts WHERE id = NEW.contact_id;
  SELECT full_name INTO v_actor_name FROM profiles WHERE user_id = v_actor;

  IF NEW.assigned_agent_id IS NOT NULL
     AND NEW.assigned_agent_id <> v_actor
     AND EXISTS (
       SELECT 1 FROM profiles
       WHERE user_id = NEW.assigned_agent_id AND account_id = NEW.account_id
         AND account_role <> 'viewer'
     ) THEN
    INSERT INTO notifications (
      account_id, user_id, type, conversation_id, contact_id,
      actor_user_id, title, body
    ) VALUES (
      NEW.account_id, NEW.assigned_agent_id, 'status_changed', NEW.id,
      NEW.contact_id, v_actor,
      NEW.status,
      COALESCE(NULLIF(v_actor_name, ''), 'Someone') || ' marked your conversation with '
        || COALESCE(v_contact_name, 'a contact') || ' as ' || NEW.status
    );
  END IF;

  PERFORM notify_account_admins(
    NEW.account_id,
    ARRAY[v_actor, NEW.assigned_agent_id]::UUID[],
    'team_status_changed', NEW.id, NEW.contact_id, v_actor,
    NEW.status,
    COALESCE(NULLIF(v_actor_name, ''), 'Someone') || ' marked the conversation with '
      || COALESCE(v_contact_name, 'a contact') || ' as ' || NEW.status
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to create status notification for conversation %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.notify_conversation_status_changed() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.notify_conversation_status_changed() FROM PUBLIC, anon, authenticated;

-- ============================================================
-- Check-ins: a client sent theirs. Their coach (if they have one on
-- the team) and the owners/admins hear about it. Title: the client's
-- name; body: which week.
-- ============================================================
CREATE OR REPLACE FUNCTION public.notify_checkin_submitted()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_coach UUID;
  v_contact_id UUID;
  v_name TEXT;
  v_body TEXT;
BEGIN
  IF NEW.status <> 'submitted'
     OR (TG_OP = 'UPDATE' AND OLD.status = 'submitted') THEN
    RETURN NEW;
  END IF;

  SELECT cc.coach_user_id, cc.contact_id, COALESCE(NULLIF(c.name, ''), c.phone)
  INTO v_coach, v_contact_id, v_name
  FROM coaching_clients cc
  LEFT JOIN contacts c ON c.id = cc.contact_id
  WHERE cc.id = NEW.client_id;

  v_name := COALESCE(v_name, 'A client');
  v_body := v_name || ' sent their week ' || NEW.week_number || ' check-in';

  IF v_coach IS NOT NULL AND EXISTS (
    SELECT 1 FROM profiles
    WHERE user_id = v_coach AND account_id = NEW.account_id
      AND account_role <> 'viewer'
  ) THEN
    INSERT INTO notifications (
      account_id, user_id, type, conversation_id, contact_id,
      actor_user_id, title, body
    ) VALUES (
      NEW.account_id, v_coach, 'checkin_submitted', NULL, v_contact_id,
      NULL, v_name, v_body
    );
  END IF;

  PERFORM notify_account_admins(
    NEW.account_id, ARRAY[v_coach]::UUID[],
    'checkin_submitted', NULL, v_contact_id, NULL, v_name, v_body
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to create check-in notification for %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.notify_checkin_submitted() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.notify_checkin_submitted() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_checkin_submitted ON public.checkin_submissions;
CREATE TRIGGER on_checkin_submitted
  AFTER INSERT OR UPDATE OF status ON public.checkin_submissions
  FOR EACH ROW EXECUTE FUNCTION public.notify_checkin_submitted();

-- ============================================================
-- Deals and coaching clients given to a teammate: they hear about it,
-- and so do the owners/admins (minus whoever did it). Title: the deal's
-- title or the client's name. Body: '' in the row for the person given
-- it, their name in the owners'/admins' rows.
-- ============================================================
CREATE OR REPLACE FUNCTION public.notify_item_assigned(
  p_account_id UUID,
  p_type TEXT,
  p_assignee UUID,
  p_contact_id UUID,
  p_title TEXT
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_role TEXT;
  v_name TEXT;
BEGIN
  SELECT account_role::TEXT, COALESCE(NULLIF(full_name, ''), email)
  INTO v_role, v_name
  FROM profiles
  WHERE user_id = p_assignee AND account_id = p_account_id;
  IF v_role IS NULL THEN
    RETURN; -- not on this team
  END IF;

  IF v_role <> 'viewer' AND p_assignee IS DISTINCT FROM v_actor THEN
    INSERT INTO notifications (
      account_id, user_id, type, conversation_id, contact_id,
      actor_user_id, title, body
    ) VALUES (
      p_account_id, p_assignee, p_type, NULL, p_contact_id, v_actor, p_title, ''
    );
  END IF;

  PERFORM notify_account_admins(
    p_account_id, ARRAY[p_assignee, v_actor]::UUID[],
    p_type, NULL, p_contact_id, v_actor, p_title, COALESCE(v_name, 'a teammate')
  );
END;
$$;
ALTER FUNCTION public.notify_item_assigned(UUID, TEXT, UUID, UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.notify_item_assigned(UUID, TEXT, UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.notify_deal_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user UUID;
BEGIN
  IF NEW.assigned_to IS NULL
     OR (TG_OP = 'UPDATE' AND NEW.assigned_to IS NOT DISTINCT FROM OLD.assigned_to) THEN
    RETURN NEW;
  END IF;
  -- deals.assigned_to points at profiles.id, not the user id.
  SELECT user_id INTO v_user FROM profiles
  WHERE id = NEW.assigned_to AND account_id = NEW.account_id;
  IF v_user IS NOT NULL THEN
    PERFORM notify_item_assigned(NEW.account_id, 'deal_assigned', v_user, NEW.contact_id, NEW.title);
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to create deal assignment notification for %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.notify_deal_assigned() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.notify_deal_assigned() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_deal_assigned ON public.deals;
CREATE TRIGGER on_deal_assigned
  AFTER INSERT OR UPDATE OF assigned_to ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.notify_deal_assigned();

CREATE OR REPLACE FUNCTION public.notify_client_coach_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name TEXT;
BEGIN
  IF NEW.coach_user_id IS NULL
     OR (TG_OP = 'UPDATE' AND NEW.coach_user_id IS NOT DISTINCT FROM OLD.coach_user_id) THEN
    RETURN NEW;
  END IF;
  SELECT COALESCE(NULLIF(name, ''), phone) INTO v_name FROM contacts WHERE id = NEW.contact_id;
  PERFORM notify_item_assigned(
    NEW.account_id, 'client_assigned', NEW.coach_user_id, NEW.contact_id, COALESCE(v_name, 'A client')
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to create client assignment notification for %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.notify_client_coach_assigned() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.notify_client_coach_assigned() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_client_coach_assigned ON public.coaching_clients;
CREATE TRIGGER on_client_coach_assigned
  AFTER INSERT OR UPDATE OF coach_user_id ON public.coaching_clients
  FOR EACH ROW EXECUTE FUNCTION public.notify_client_coach_assigned();

-- ============================================================
-- Web Push
-- ============================================================
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- The push service address the browser gave (Google, Apple, Mozilla,
  -- Microsoft). Unique: one browser is one subscription.
  endpoint      TEXT NOT NULL UNIQUE,
  p256dh        TEXT NOT NULL,
  auth          TEXT NOT NULL,
  user_agent    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_push_at  TIMESTAMPTZ,
  CONSTRAINT push_subscriptions_endpoint_https CHECK (endpoint LIKE 'https://%'),
  CONSTRAINT push_subscriptions_endpoint_length CHECK (length(endpoint) <= 1000),
  CONSTRAINT push_subscriptions_keys_length CHECK (length(p256dh) <= 200 AND length(auth) <= 100)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
  ON public.push_subscriptions(user_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions TO service_role;

CREATE TABLE IF NOT EXISTS public.web_push_keys (
  id                     SMALLINT PRIMARY KEY DEFAULT 1,
  public_key             TEXT NOT NULL,
  private_key_encrypted  TEXT NOT NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT web_push_keys_single_row CHECK (id = 1)
);

ALTER TABLE public.web_push_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.web_push_keys FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.web_push_keys TO service_role;
