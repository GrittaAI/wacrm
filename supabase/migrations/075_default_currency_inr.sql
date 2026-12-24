-- ============================================================
-- 075: New accounts start on Indian rupees.
--
-- Pushup CRM's coaches are mostly in India, so a new account's
-- currency is now INR instead of USD (accounts.default_currency,
-- added in 021 with DEFAULT 'USD'). Existing accounts keep whatever
-- they chose: no account row is changed here.
--
-- Accounts are created by the signup trigger (handle_new_user, 017)
-- and by remove_account_member (070), and neither names a currency:
-- both take the column default, so changing the default is enough.
--
-- Deals: deals.currency had its own DEFAULT 'USD' (001), so a card
-- opened without a currency (the WhatsApp enquiry card made by
-- open_enquiry_for_contact, 069, and the Add enquiry dialog) was
-- stamped USD even in a rupee account. That default goes, and a
-- BEFORE INSERT trigger fills a missing currency from the deal's
-- account instead. A currency given on insert is kept as given, and
-- deals already saved are not touched (a deal saved earlier in another
-- currency keeps its own symbol; the app shows a 0 amount in the
-- account's currency, see src/lib/currency.ts dealCurrency).
--
-- Switching the account currency (Settings > Deals) now goes through
-- one call, set_account_currency(p_account_id, p_currency), which in
-- the same transaction:
--   - sets accounts.default_currency to the new code, and
--   - relabels every deal of that account whose currency is the OLD
--     account currency (or is missing) to the new one.
-- Why: every account made before 075 got USD from the old default, so
-- the cards saved from the deal form hold 'USD'. Without this, a coach
-- who switches to rupees keeps seeing $ on those cards and the totals
-- add them up under ₹. A deal deliberately saved in another currency
-- (say EUR in a USD account) keeps its own. Amounts are NOT converted:
-- 1,000 USD becomes ₹1,000, only the label moves.
-- Same rule as before: only owners and admins (is_account_member
-- 'admin', the accounts_update policy of 017). SECURITY INVOKER, so
-- row-level security still applies to both UPDATEs; each relabelled
-- deal and the account change are written to audit_log by the
-- existing audit_deals / audit_accounts triggers (070/071).
-- ============================================================

ALTER TABLE public.accounts
  ALTER COLUMN default_currency SET DEFAULT 'INR';

ALTER TABLE public.deals
  ALTER COLUMN currency DROP DEFAULT;

CREATE OR REPLACE FUNCTION public.fill_deal_currency()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.currency IS NULL OR btrim(NEW.currency) = '' THEN
    SELECT a.default_currency INTO NEW.currency
    FROM public.accounts a
    WHERE a.id = NEW.account_id;
    NEW.currency := COALESCE(NEW.currency, 'INR');
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.fill_deal_currency() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fill_deal_currency() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS deals_fill_currency ON public.deals;
CREATE TRIGGER deals_fill_currency
  BEFORE INSERT ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.fill_deal_currency();

CREATE OR REPLACE FUNCTION public.set_account_currency(p_account_id UUID, p_currency TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_new TEXT := upper(btrim(COALESCE(p_currency, '')));
  v_old TEXT;
  v_relabelled INTEGER := 0;
BEGIN
  IF v_new !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'Currency must be a 3-letter code' USING ERRCODE = '22023';
  END IF;
  IF p_account_id IS NULL OR NOT is_account_member(p_account_id, 'admin') THEN
    RAISE EXCEPTION 'Only owners and admins can change the account currency' USING ERRCODE = '42501';
  END IF;

  -- Lock the account so two saves at once are applied one after the
  -- other (the second one sees the first one's currency as the old).
  SELECT a.default_currency INTO v_old
  FROM public.accounts a
  WHERE a.id = p_account_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found' USING ERRCODE = '22023';
  END IF;
  IF v_old = v_new THEN
    RETURN 0;
  END IF;

  UPDATE public.accounts SET default_currency = v_new WHERE id = p_account_id;

  UPDATE public.deals d
  SET currency = v_new
  WHERE d.account_id = p_account_id
    AND (d.currency IS NULL
         OR btrim(d.currency) = ''
         OR upper(btrim(d.currency)) = v_old);
  GET DIAGNOSTICS v_relabelled = ROW_COUNT;

  RETURN v_relabelled;
END;
$$;

ALTER FUNCTION public.set_account_currency(UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_account_currency(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_account_currency(UUID, TEXT) TO authenticated, service_role;
