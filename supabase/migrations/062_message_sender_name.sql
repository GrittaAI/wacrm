-- ============================================================
-- 062: author name on group messages.
--
-- With the WAHA provider a WhatsApp group is one conversation, so a
-- customer message needs to say which group member wrote it. NULL for
-- every 1:1 message (Meta and WAHA alike).
-- ============================================================

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS sender_name TEXT;

COMMENT ON COLUMN public.messages.sender_name IS
  'Group messages (WAHA): display name of the group member who sent it. NULL otherwise.';
