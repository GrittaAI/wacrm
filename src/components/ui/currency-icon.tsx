import {
  DollarSign,
  Euro,
  IndianRupee,
  JapaneseYen,
  PoundSterling,
  type LucideIcon,
} from "lucide-react";

import { currencySymbol, DEFAULT_CURRENCY } from "@/lib/currency";
import { cn } from "@/lib/utils";

/**
 * Currencies with a drawn icon. Dollar-sign currencies (US, Canadian,
 * Australian, Singapore… dollars, and the pesos that write "$") share
 * the dollar glyph; yen and yuan share "¥".
 */
const ICONS: Record<string, LucideIcon> = {
  INR: IndianRupee,
  EUR: Euro,
  GBP: PoundSterling,
  JPY: JapaneseYen,
  CNY: JapaneseYen,
  USD: DollarSign,
  CAD: DollarSign,
  AUD: DollarSign,
  NZD: DollarSign,
  SGD: DollarSign,
  HKD: DollarSign,
  MXN: DollarSign,
  COP: DollarSign,
};

/**
 * Font size for a text symbol so it stands as tall as the icon it
 * replaces: read from the icon's own size class ("size-3" = 12px,
 * "h-3.5" = 14px, "h-4" = 16px), since the text around an icon is often
 * much smaller (a 10px label beside a 16px icon).
 */
function symbolFontSize(className: string | undefined): string {
  const m = className?.match(/(?:^|\s)(?:size|h)-(\d+(?:\.\d+)?)(?=\s|$)/);
  if (!m) return "0.85em";
  return `${Math.round(Number(m[1]) * 4 * 0.9)}px`;
}

/** Whether `currency` has a drawn icon (otherwise its symbol shows as text). */
export function hasCurrencyIcon(currency: string | null | undefined): boolean {
  return !!ICONS[(currency || DEFAULT_CURRENCY).trim().toUpperCase()];
}

/**
 * The little money icon, following the currency: ₹, €, £, ¥ or $ as a
 * drawn icon. Currencies with no drawn icon (dirham, rand, naira, real…)
 * show their symbol as text in the same spot, at the same height.
 *
 * Takes the same sizing/colour classes as a lucide icon ("size-3",
 * "h-3.5 w-3.5 text-muted-foreground", "absolute left-2 …"). Decorative:
 * the amount next to it carries the meaning, so it's hidden from screen
 * readers.
 */
export function CurrencyIcon({
  currency,
  className,
}: {
  currency: string | null | undefined;
  className?: string;
}) {
  const code = (currency || DEFAULT_CURRENCY).trim().toUpperCase();
  const Icon = ICONS[code];
  if (Icon) {
    return (
      <Icon
        aria-hidden="true"
        data-testid="currency-icon"
        data-currency={code}
        data-kind="icon"
        className={className}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      data-testid="currency-icon"
      data-currency={code}
      data-kind="text"
      // Same height as the icon it replaces; width grows to fit the
      // symbol ("د.إ", "R$") instead of clipping it.
      className={cn(
        "inline-flex shrink-0 items-center justify-center whitespace-nowrap font-semibold leading-none",
        className,
      )}
      style={{ width: "auto", minWidth: "1em", fontSize: symbolFontSize(className) }}
    >
      {currencySymbol(code)}
    </span>
  );
}
