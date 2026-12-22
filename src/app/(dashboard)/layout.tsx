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
  // Tell the client shell that someone is signed in, so the frame paints
  // on the first load instead of waiting for /api/auth/session. This is
  // a local token check (no database call). Only the id goes into the
  // HTML: the app keeps this HTML on the device, so it must not carry a
  // name or email. The client re-checks the session right after it
  // mounts and shows who is signed in only once that check confirms it.
  let initialUser: SessionUser | null = null;
  try {
    const session = await getSession();
    if (session) {
      initialUser = { id: session.user.id, email: "", emailVerified: false, name: null };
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
