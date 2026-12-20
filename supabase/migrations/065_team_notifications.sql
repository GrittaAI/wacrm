-- ============================================================
-- 065 — Team notifications: lead replies, new conversations and
-- status changes, delivered live.
--
-- 1. More notification types. `conversation_assigned` (027) stays;
--    new_conversation / new_message are written by the app when a lead
--    writes in (src/lib/notifications/team.ts), status_changed by the
--    trigger below.
-- 2. An outbox column, `delivered_at`. Rows are created inside
--    database transactions (triggers) that can't publish to AppSync
--    themselves, so the app claims undelivered rows after a write and
--    publishes each to its recipient (flushNotifications). Existing
--    rows are marked delivered so nothing old is replayed.
-- 3. Status changes made by a teammate notify the assigned agent.
-- ============================================================

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'conversation_assigned',
    'new_conversation',
    'new_message',
    'status_changed'
  ));

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;

UPDATE public.notifications
SET delivered_at = created_at
WHERE delivered_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_undelivered
  ON public.notifications(account_id)
  WHERE delivered_at IS NULL;

-- A lead's follow-up messages refresh the recipient's unread
-- notification for that conversation instead of stacking new ones.
CREATE INDEX IF NOT EXISTS idx_notifications_user_conversation_unread
  ON public.notifications(user_id, conversation_id)
  WHERE read_at IS NULL;

-- ============================================================
-- TRIGGER — notify the assignee when a teammate changes the status
-- ============================================================
-- Only changes made by a signed-in teammate notify: a customer writing
-- in re-opens the thread (already a new_message notification) and
-- automations closing threads would only be noise.
CREATE OR REPLACE FUNCTION public.notify_conversation_status_changed()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status
     OR NEW.assigned_agent_id IS NULL
     OR auth.uid() IS NULL
     OR auth.uid() = NEW.assigned_agent_id THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM profiles
    WHERE user_id = NEW.assigned_agent_id
      AND account_id = NEW.account_id
  ) THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
  FROM contacts WHERE id = NEW.contact_id;

  SELECT full_name INTO v_actor_name
  FROM profiles WHERE user_id = auth.uid();

  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body
  ) VALUES (
    NEW.account_id,
    NEW.assigned_agent_id,
    'status_changed',
    NEW.id,
    NEW.contact_id,
    auth.uid(),
    -- The new status; the UI words it (notificationText).
    NEW.status,
    COALESCE(NULLIF(v_actor_name, ''), 'Someone') || ' marked your conversation with '
      || COALESCE(v_contact_name, 'a contact') || ' as ' || NEW.status
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never let a notification failure block the status change itself.
  RAISE WARNING 'Failed to create status notification for conversation %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.notify_conversation_status_changed() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.notify_conversation_status_changed() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_conversation_status_changed ON public.conversations;
CREATE TRIGGER on_conversation_status_changed
  AFTER UPDATE OF status ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.notify_conversation_status_changed();
