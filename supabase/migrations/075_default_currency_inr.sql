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
    FROM accounts a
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
