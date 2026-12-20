-- ============================================================
-- 067: auto-assign rules for new chats, and out of office.
--
-- Since 065 a new inbound chat arrives unassigned and only owners and
-- admins see it until someone routes it. This lets an admin have the
-- app route it instead, and lets a member step away without being
-- handed work.
--
--   1. accounts.auto_assign — the account's rules, as JSON. Written
--      through the existing accounts_update policy (admins and owners
--      only); read by the inbound webhook (service role). Shape, see
--      src/lib/conversations/auto-assign.ts:
--        {
--          "enabled": true,
--          "mode": "round_robin" | "least_busy",
--          "only_online": false,
--          "agent_ids": [],                       -- empty = everyone
--          "country_rules": [
--            { "codes": ["91"], "agent_ids": ["<uuid>", ...] }
--          ]
--        }
--   2. profiles.out_of_office_until — while it is in the future, the
--      member is skipped by auto-assign and by the "Assign conversation"
--      automation step's pools.
--   3. set_out_of_office(user, until) — a member sets their own; an
--      owner or admin can set it for anyone in their account. NULL
--      clears it.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- ---- 1. rules ----------------------------------------------------
ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS auto_assign JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'accounts_auto_assign_is_object'
  ) THEN
    ALTER TABLE public.accounts
      ADD CONSTRAINT accounts_auto_assign_is_object
      CHECK (jsonb_typeof(auto_assign) = 'object');
  END IF;
END $$;

-- ---- 2. out of office ------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS out_of_office_until TIMESTAMPTZ;

-- ---- 3. setter ---------------------------------------------------
-- SECURITY DEFINER so an admin can write another member's row (the
-- profiles_update policy only lets a user write their own). The
-- target must be in the caller's account; members other than owners
-- and admins may only set their own.
CREATE OR REPLACE FUNCTION public.set_out_of_office(
  p_user_id UUID,
  p_until TIMESTAMPTZ
) RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account UUID;
  v_caller_role account_role_enum;
  v_target_account UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role INTO v_caller_account, v_caller_role
  FROM profiles WHERE user_id = auth.uid();

  SELECT account_id INTO v_target_account
  FROM profiles WHERE user_id = p_user_id;

  IF v_caller_account IS NULL
     OR v_target_account IS DISTINCT FROM v_caller_account
     OR (p_user_id <> auth.uid() AND v_caller_role NOT IN ('owner', 'admin'))
  THEN
    RAISE EXCEPTION 'Not allowed to change this member''s out of office'
      USING ERRCODE = '42501';
  END IF;

  -- A time already past means "back now".
  IF p_until IS NOT NULL AND p_until <= now() THEN
    p_until := NULL;
  END IF;

  UPDATE profiles SET out_of_office_until = p_until WHERE user_id = p_user_id;
  RETURN p_until;
END;
$$;

ALTER FUNCTION public.set_out_of_office(UUID, TIMESTAMPTZ) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_out_of_office(UUID, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_out_of_office(UUID, TIMESTAMPTZ) TO authenticated, service_role;
