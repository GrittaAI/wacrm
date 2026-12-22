import type { Metadata } from "next";
import type { ReactNode } from "react";

/**
 * /c/[token] — a client's weekly check-in, opened from a WhatsApp link
 * with no login. Outside (auth) and (dashboard) so neither layout's
 * redirects apply. The token is in the path, so no Referer leaves the
 * page and nothing is indexed.
 */
export const metadata: Metadata = {
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function CheckinLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-background">{children}</div>;
}
