import type { Metadata } from "next";
import { DashboardShell } from "./dashboard-shell";
import { PushupSplash } from "@/components/brand/pushup-splash";
import { enforceTenantHost } from "@/lib/tenancy/server";
import { getSession } from "@/server/platform/auth";
import type { SessionUser } from "@/lib/auth/session-user";

// Server layout whose only job is to declare "do not index" metadata
// for the authed app. robots.ts already disallows these paths at the
// crawler-level and middleware redirects unauthenticated visitors, so
// this is belt-and-suspenders — but SEO-critical if a URL ever leaks
// via a link shared externally.
export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // On <slug>.crm.grittaai.com, only that coach's members get in.
  await enforceTenantHost();
  // Hand the signed-in user to the client shell with the HTML, so the
  // sidebar and header paint on the first frame instead of waiting for
  // a round trip to /api/auth/session. This is a local token check (no
  // database call). The client still re-checks the session right after
  // it mounts, so a stale or missing value only costs that one check.
  let initialUser: SessionUser | null = null;
  try {
    const session = await getSession();
    if (session) {
      initialUser = {
        id: session.user.id,
        email: session.user.email,
        emailVerified: session.user.emailVerified,
        name: session.user.name,
      };
    }
  } catch {
    initialUser = null;
  }
  return (
    <>
      <PushupSplash />
      <DashboardShell initialUser={initialUser}>{children}</DashboardShell>
    </>
  );
}
