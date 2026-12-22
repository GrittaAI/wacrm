import { cn } from "@/lib/utils";

/** The product's name, wherever it shows in the app. */
export const PRODUCT_NAME = "Pushup CRM";

/**
 * The Pushup mark: two stacked upward chevrons, the lower one lighter,
 * so the pair reads as one rep going up. Drawn in currentColor.
 */
export function PushupMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn("h-4 w-4", className)}
    >
      <path d="m5.5 11.5 6.5-6.5 6.5 6.5" />
      <path d="m5.5 19 6.5-6.5 6.5 6.5" opacity={0.55} />
    </svg>
  );
}

/**
 * The Pushup CRM logo tile: the mark in dark navy on a Pushup cyan
 * rounded square. `size` is the tile's side in px. Pass `decorative`
 * where the name "Pushup CRM" is already written next to it, so screen
 * readers don't announce the name twice.
 */
export function PushupLogo({
  size = 32,
  className,
  decorative = false,
}: {
  size?: number;
  className?: string;
  decorative?: boolean;
}) {
  return (
    <span
      {...(decorative
        ? { "aria-hidden": true }
        : { role: "img", "aria-label": PRODUCT_NAME })}
      className={cn(
        "inline-flex shrink-0 items-center justify-center bg-[#5bc6d4] text-[#070a12]",
        className,
      )}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.28),
      }}
    >
      <PushupMark className="h-[62%] w-[62%]" />
    </span>
  );
}
