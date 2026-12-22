"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import type { SessionUser } from "@/lib/auth/session-user";
import {
  DashboardHomeSkeleton,
  InboxPageSkeleton,
  ListPageSkeleton,
  ShellSkeleton,
} from "@/components/skeletons/page-skeletons";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";
import { AccountAccessAlert } from "@/components/layout/account-access-alert";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";
import { BrowserNotificationsListener } from "@/components/notifications/browser-notifications-listener";

// Auth-gated dashboard shell. Extracted from the layout so the layout
// itself can stay a server component and export metadata (noindex) —
// client components can't export Next's metadata object.

const noop = () => () => {};

/** False while the server renders and while the page hydrates, then true. */
function useHydrated() {
  return useSyncExternalStore(noop, () => true, () => false);
}

/** The page's rough shape, drawn in the frame until the page itself mounts. */
function PagePlaceholder() {
  const pathname = usePathname() ?? "";
  if (pathname === "/inbox" || pathname.startsWith("/inbox/")) return <InboxPageSkeleton />;
  if (pathname === "/dashboard") return <DashboardHomeSkeleton />;
  return <ListPageSkeleton />;
}

function DashboardShellInner({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  // The frame (sidebar, header) is drawn by the server so it shows on the
  // first frame. The page inside it mounts in the browser, as it always
  // has: pages read the clock, the time zone and the device, which the
  // server can't match, so drawing them there would only cause mismatches.
  const hydrated = useHydrated();

  // Sidebar drawer state — only used on mobile. On lg+ the sidebar is
  // always visible and this stays at `false` (ignored by the component).
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);

  useEffect(() => {
    if (!loading && !user) {
      router.push("/login");
    }
  }, [user, loading, router]);

  // Only reached when the server could not hand over the session
  // (the usual path paints the real shell on the first frame).
  if (loading) return <ShellSkeleton />;

  if (!user) return null;

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      {/* Reports this tab's online/away presence once we know a user is
          signed in. Headless — renders nothing. */}
      <PresenceHeartbeat />
      {/* Live alerts for the user's notifications: in-app toast + chime,
          desktop alerts opt-in via Settings → Your profile. Headless. */}
      <BrowserNotificationsListener />
      <Sidebar open={sidebarOpen} onClose={closeSidebar} />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Header onOpenSidebar={() => setSidebarOpen(true)} />
        {/* Thinner horizontal padding on mobile so cards have room to breathe. */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          {/* Above every page: writes are being rejected and here's why.
              Renders nothing unless the account/role failed to resolve. */}
          <AccountAccessAlert />
          {hydrated ? children : <PagePlaceholder />}
        </main>
      </div>
    </div>
  );
}

export function DashboardShell({
  children,
  initialUser = null,
}: {
  children: React.ReactNode;
  initialUser?: SessionUser | null;
}) {
  return (
    <AuthProvider initialUser={initialUser}>
      <DashboardShellInner>{children}</DashboardShellInner>
    </AuthProvider>
  );
}
