import { describe, expect, it } from "vitest";
import {
  CURRENCIES,
  DEFAULT_CURRENCY,
  currencyLabel,
  currencySymbol,
  dealCurrency,
  formatCurrency,
  formatCurrencyShort,
} from "./currency";

describe("formatCurrency", () => {
  it("formats whole amounts with no minor units", () => {
    // Use a non-breaking-space-tolerant check: Intl may insert NBSP.
    const out = formatCurrency(1234, "USD");
    expect(out).toContain("1,234");
    expect(out).not.toContain(".00");
  });

  it("defaults to the new-account currency (INR) when none is given", () => {
    expect(DEFAULT_CURRENCY).toBe("INR");
    expect(formatCurrency(10)).toBe(formatCurrency(10, DEFAULT_CURRENCY));
  });

  it("uses Indian grouping for rupees", () => {
    expect(formatCurrency(120000, "INR")).toBe("₹1,20,000");
    expect(formatCurrency(12345678, "INR")).toBe("₹1,23,45,678");
    expect(formatCurrency(999, "INR")).toBe("₹999");
  });

  it("uses the usual grouping for other currencies", () => {
    expect(formatCurrency(120000, "USD")).toBe("$120,000");
    expect(formatCurrency(120000, "EUR")).toBe("€120,000");
    expect(formatCurrency(1234567, "GBP")).toBe("£1,234,567");
  });

  it("treats an empty-string currency as the default", () => {
    expect(formatCurrency(10, "")).toBe(formatCurrency(10, DEFAULT_CURRENCY));
  });

  it("coerces non-finite values to 0", () => {
    expect(formatCurrency(Number.NaN, "USD")).toContain("0");
  });

  it("renders a well-formed but unknown ISO code without throwing", () => {
    // Intl is lenient here — it uses the code as the symbol.
    const out = formatCurrency(1234, "ZZZ");
    expect(out).toContain("ZZZ");
    expect(out).toContain("1,234");
  });

  it("never throws on a structurally invalid code (no DB CHECK on deals.currency)", () => {
    for (const bad of ["United States", "US", "USDD", "12", "u$d"]) {
      expect(() => formatCurrency(1234, bad)).not.toThrow();
      expect(formatCurrency(1234, bad)).toContain("1,234");
    }
  });

  it("formats every offered currency without throwing", () => {
    for (const c of CURRENCIES) {
      expect(() => formatCurrency(1000, c.code)).not.toThrow();
    }
  });
});

describe("formatCurrencyShort", () => {
  it("abbreviates millions and thousands with the currency symbol", () => {
    expect(formatCurrencyShort(2_500_000, "USD")).toBe("$2.5M");
    expect(formatCurrencyShort(3_400, "USD")).toBe("$3.4k");
    expect(formatCurrencyShort(900, "USD")).toBe("$900");
  });

  it("uses the matching symbol for non-USD currencies", () => {
    expect(formatCurrencyShort(1_000, "EUR")).toBe("€1.0k");
    expect(formatCurrencyShort(1_000, "INR")).toBe("₹1.0k");
  });

  it("falls back to the code prefix for unknown currencies (no throw)", () => {
    expect(formatCurrencyShort(1_000, "ZZZ")).toBe("ZZZ 1.0k");
  });
});

describe("formatCurrencyShort in rupees", () => {
  it("counts lakhs and crores", () => {
    expect(formatCurrencyShort(1_200_000, "INR")).toBe("₹12.0L");
    expect(formatCurrencyShort(150_000, "INR")).toBe("₹1.5L");
    expect(formatCurrencyShort(25_000_000, "INR")).toBe("₹2.5Cr");
    expect(formatCurrencyShort(99_000, "INR")).toBe("₹99.0k");
  });
});

describe("currencySymbol", () => {
  it("returns the symbol, or the code when we carry none", () => {
    expect(currencySymbol("INR")).toBe("₹");
    expect(currencySymbol("AED")).toBe("د.إ");
    expect(currencySymbol("ZZZ")).toBe("ZZZ");
    expect(currencySymbol(null)).toBe("₹");
  });
});

describe("currencyLabel", () => {
  it("returns the picker's name, or the code when we carry none", () => {
    expect(currencyLabel("INR")).toBe(CURRENCIES.find((c) => c.code === "INR")!.label);
    expect(currencyLabel(" usd ")).toBe(CURRENCIES.find((c) => c.code === "USD")!.label);
    expect(currencyLabel("ZZZ")).toBe("ZZZ");
  });
});

describe("dealCurrency", () => {
  it("keeps a deal's own saved currency", () => {
    expect(dealCurrency({ value: 5000, currency: "GBP" }, "INR")).toBe("GBP");
  });
  it("falls back to the account's currency when the deal has none", () => {
    expect(dealCurrency({ value: 5000, currency: null }, "EUR")).toBe("EUR");
    expect(dealCurrency({ value: 5000 }, "EUR")).toBe("EUR");
  });
  it("shows a 0 amount in the account's currency", () => {
    expect(dealCurrency({ value: 0, currency: "USD" }, "INR")).toBe("INR");
  });
});

describe("CURRENCIES", () => {
  it("offers rupees first, and every code once", () => {
    expect(CURRENCIES[0].code).toBe("INR");
    expect(new Set(CURRENCIES.map((c) => c.code)).size).toBe(CURRENCIES.length);
  });
});
