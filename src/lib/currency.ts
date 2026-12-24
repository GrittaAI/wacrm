/**
 * Currency — single source of truth for deal-value formatting and
 * the currency picker options.
 *
 * Before this module, ~6 components each defined their own
 * `Intl.NumberFormat(..., { currency: "USD" })` helper with USD
 * baked in. The default currency is now configurable per account
 * (accounts.default_currency, migration 021), so every formatter
 * takes a currency and falls back to DEFAULT_CURRENCY only when
 * nothing is known.
 */

import { getT } from "@/lib/i18n/translate";

/**
 * App-wide fallback when no account/deal currency is available. Matches
 * the `accounts.default_currency` column default, which is INR for new
 * accounts since migration 075 (existing accounts keep their choice).
 */
export const DEFAULT_CURRENCY = "INR";

export interface CurrencyOption {
  /** ISO-4217 code, e.g. "USD". Stored verbatim in the DB. */
  code: string;
  /** Human label for the dropdown, e.g. "US Dollar". */
  label: string;
  /** Symbol for compact display, e.g. "$". */
  symbol: string;
}

const t = getT("Currency");

/**
 * The currencies offered in pickers. Codes must be valid ISO-4217 so
 * `Intl.NumberFormat` renders the right symbol/grouping. Extend this
 * list to offer more — nothing else needs to change.
 */
export const CURRENCIES: CurrencyOption[] = [
  { code: "INR", label: t("INR"), symbol: "₹" },
  { code: "USD", label: t("USD"), symbol: "$" },
  { code: "EUR", label: t("EUR"), symbol: "€" },
  { code: "GBP", label: t("GBP"), symbol: "£" },
  { code: "AUD", label: t("AUD"), symbol: "A$" },
  { code: "CAD", label: t("CAD"), symbol: "C$" },
  { code: "BRL", label: t("BRL"), symbol: "R$" },
  { code: "JPY", label: t("JPY"), symbol: "¥" },
  { code: "CNY", label: t("CNY"), symbol: "¥" },
  { code: "AED", label: t("AED"), symbol: "د.إ" },
  { code: "ZAR", label: t("ZAR"), symbol: "R" },
  { code: "NGN", label: t("NGN"), symbol: "₦" },
  { code: "SGD", label: t("SGD"), symbol: "S$" },
  { code: "MXN", label: t("MXN"), symbol: "$" },
  { code: "COP", label: t("COP"), symbol: "$" },
];

/** The picker's name for a code ("Indian Rupee"), or the code itself. */
export function currencyLabel(currency: string | null | undefined): string {
  const code = (currency ?? "").trim().toUpperCase();
  return CURRENCIES.find((c) => c.code === code)?.label ?? code;
}

/** The symbol we show for `code` ("₹", "€", "د.إ"), or the code itself when we carry none. */
export function currencySymbol(currency: string | null | undefined): string {
  const code = (currency || DEFAULT_CURRENCY).trim().toUpperCase();
  return CURRENCIES.find((c) => c.code === code)?.symbol ?? code;
}

/**
 * The currency to show one deal's amount in. One currency per account,
 * but a deal saved earlier in another currency keeps its own symbol.
 * A deal with no saved currency, or an amount of 0 (enquiry cards are
 * opened at 0, and before migration 075 they were stamped USD by the
 * column default whatever the account used), reads in the account's.
 */
export function dealCurrency(
  deal: { value?: number | null; currency?: string | null },
  accountCurrency: string | null | undefined,
): string {
  const account = accountCurrency || DEFAULT_CURRENCY;
  if (!Number(deal.value)) return account;
  return deal.currency || account;
}

/**
 * Number locale for a currency's amounts: Indian grouping for rupees
 * (₹1,20,000), the usual 1,234,567 grouping for everything else. Fixed
 * rather than the browser's locale so the same account reads the same
 * on every device, and server and client render alike.
 */
function localeFor(code: string): string {
  return code === "INR" ? "en-IN" : "en-US";
}

/**
 * Format a deal value as a currency string. Whole-number output
 * (no minor units). `currency` falls back to DEFAULT_CURRENCY so callers
 * with nothing better stay safe, but pass the account/deal currency
 * wherever known.
 *
 * Rupees use Indian grouping (₹1,20,000); other currencies the usual
 * grouping ($120,000, €120,000).
 *
 * Total by design: `Intl.NumberFormat` throws a RangeError on a
 * structurally invalid currency code, and `deals.currency` carries
 * NO DB CHECK (only `accounts.default_currency` does), so legacy
 * rows, imports, or hand-edited data can hold malformed values like
 * "United States". We never let that crash a render — on a bad code
 * we fall back to "CODE 1,234".
 */
export function formatCurrency(
  value: number,
  currency: string | null = DEFAULT_CURRENCY,
): string {
  const code = (currency || DEFAULT_CURRENCY).trim();
  const amount = Number(value) || 0;
  try {
    return new Intl.NumberFormat(localeFor(code), {
      style: "currency",
      currency: code,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    // Invalid ISO code — show the raw code + grouped number so the
    // value is still legible instead of throwing.
    return `${code} ${new Intl.NumberFormat("en-US", {
      maximumFractionDigits: 0,
    }).format(amount)}`;
  }
}

/**
 * Compact currency for tight spaces (donut center, legend rows):
 * "$1.2M" / "€34.5k" / "₹900". Rupees count in lakhs and crores, as
 * Indian readers do: "₹12.0L", "₹1.2Cr". Uses the currency's symbol
 * from CURRENCIES, falling back to the code when we don't carry one.
 */
export function formatCurrencyShort(
  value: number,
  currency: string | null = DEFAULT_CURRENCY,
): string {
  const code = currency || DEFAULT_CURRENCY;
  const symbol = CURRENCIES.find((c) => c.code === code)?.symbol ?? `${code} `;
  if (code === "INR") {
    const v = Number(value || 0);
    const a = Math.abs(v);
    if (a >= 10_000_000) return `${symbol}${(v / 10_000_000).toFixed(1)}Cr`;
    if (a >= 100_000) return `${symbol}${(v / 100_000).toFixed(1)}L`;
  }
  return `${symbol}${formatCompactNumber(value)}`;
}

/**
 * Compact number for tight spaces (chart tiles, legends): 1_234 → "1.2k",
 * 1_200_000 → "1.2M", 900 → "900". The unit-less core shared with
 * {@link formatCurrencyShort}.
 */
export function formatCompactNumber(value: number): string {
  const v = Number(value || 0);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}k`;
  return v.toFixed(0);
}
