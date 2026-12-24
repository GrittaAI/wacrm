import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { CurrencyIcon, hasCurrencyIcon } from "./currency-icon";

const html = (currency: string | null) =>
  renderToStaticMarkup(React.createElement(CurrencyIcon, { currency, className: "size-3" }));

describe("CurrencyIcon", () => {
  it("draws the matching icon for rupees, euros, pounds, yen/yuan and dollars", () => {
    expect(html("INR")).toContain("lucide-indian-rupee");
    expect(html("EUR")).toContain("lucide-euro");
    expect(html("GBP")).toContain("lucide-pound-sterling");
    expect(html("JPY")).toContain("lucide-japanese-yen");
    expect(html("CNY")).toContain("lucide-japanese-yen");
    for (const code of ["USD", "CAD", "AUD", "SGD"]) {
      expect(html(code)).toContain("lucide-dollar-sign");
    }
  });

  it("shows the symbol as text for a currency with no drawn icon", () => {
    const out = html("AED");
    expect(out).toContain('data-kind="text"');
    expect(out).toContain("د.إ");
    expect(out).toContain("size-3");
    expect(html("ZAR")).toContain(">R<");
    expect(html("NGN")).toContain("₦");
    expect(hasCurrencyIcon("AED")).toBe(false);
    expect(hasCurrencyIcon("INR")).toBe(true);
  });

  it("falls back to the rupee icon when no currency is known", () => {
    expect(html(null)).toContain("lucide-indian-rupee");
  });

  it("is hidden from screen readers (the amount beside it carries the meaning)", () => {
    expect(html("INR")).toContain('aria-hidden="true"');
    expect(html("AED")).toContain('aria-hidden="true"');
  });
});

describe("CurrencyIcon text symbol size", () => {
  it("stands as tall as the icon it replaces", () => {
    const at = (className: string) =>
      renderToStaticMarkup(React.createElement(CurrencyIcon, { currency: "AED", className }));
    expect(at("size-3")).toContain("font-size:11px");
    expect(at("h-4 w-4 text-primary")).toContain("font-size:14px");
    expect(at("absolute left-2 top-1/2 h-3.5 w-3.5")).toContain("font-size:13px");
  });
});
