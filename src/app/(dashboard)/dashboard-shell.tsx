"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import type { SessionUser } from "@/lib/auth/session-user";
import {
  DashboardHomeSkeleton,
  InboxPageSkeleton,
  ListPageSkeleton,
  ShellSkeleton,
} from "@/components/skeletons/page-skeletons";
import { MENU_SCREENS, Sidebar } from "@/components/layout/sidebar";
import { HOME_PATH, canSeePath } from "@/lib/auth/permissions";
import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { Header } from "@/components/layout/header";
import { AccountAccessAlert } from "@/components/layout/account-access-alert";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";
import { BrowserNotificationsListener } from "@/components/notifications/browser-notifications-listener";
import { NotificationPermissionBanner } from "@/components/notifications/notification-permission-banner";
import { APP_FILL_BANNERS, APP_FILL_MAIN } from "@/components/layout/app-fill";
import { useToastsBelowBanners } from "@/components/layout/use-toasts-below-banners";
import { useVisualViewportFrame } from "@/components/layout/use-visual-viewport-frame";
import { cn } from "@/lib/utils";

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

/**
 * Once the app is open and quiet, fetches every menu screen's frame and
 * code in the background, so a click on the menu shows that screen at
 * once (the frame is kept for 30 minutes, see staleTimes in
 * next.config.ts). Runs on phones too, where the menu is hidden and its
 * links would never be fetched ahead on their own. Skipped when the
 * phone is set to save data.
 */
function PrefetchMenuScreens() {
  const router = useRouter();
  const { accountRole, leadsOnly } = useAuth();
  useEffect(() => {
    if (!accountRole) return;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    let cancelled = false;
    const run = () => {
      if (cancelled) return;
      for (const href of MENU_SCREENS) {
        if (href === "/inbox" && leadsOnly) continue;
        if (canSeePath(accountRole, href)) router.prefetch(href, { kind: PrefetchKind.FULL });
      }
      // Ask the app's worker to bring every screen's code onto the device.
      // Only signed-in screens ask, so the sign-in page and a client's
      // check-in link never download the whole app.
      navigator.serviceWorker?.ready
        .then((reg) => reg.active?.postMessage({ type: "pushup:precache" }))
        .catch(() => undefined);
    };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
    const timer = window.setTimeout(() => (w.requestIdleCallback ? w.requestIdleCallback(run, { timeout: 2000 }) : run()), 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [router, accountRole, leadsOnly]);
  return null;
}

/**
 * Keeps each role out of screens it can't see. A screen outside the
 * role's areas (src/lib/auth/permissions.ts) never renders: the person
 * is sent to the inbox. The data behind it is refused by the database
 * and the API as well, so this is about not showing the screen at all.
 */
function RoleGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const { accountRole, profileLoading } = useAuth();
  // Screens every role has render at once; others wait for the role.
  const openToAll = canSeePath("viewer", pathname);
  const allowed = openToAll || (accountRole ? canSeePath(accountRole, pathname) : false);
  const decided = openToAll || !!accountRole || !profileLoading;

  useEffect(() => {
    if (decided && !allowed) router.replace(HOME_PATH);
  }, [decided, allowed, router]);

  if (!allowed) return <PagePlaceholder />;
  return <>{children}</>;
}

function DashboardShellInner({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  // The server draws the frame's shape in shimmer, so it shows with the
  // first bytes. The real frame and page mount in the browser, as they
  // always have: they read the clock, the time zone and the device,
  // which the server can't match.
  const hydrated = useHydrated();

  // Sidebar drawer state — only used on mobile. On lg+ the sidebar is
  // always visible and this stays at `false` (ignored by the component).
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);
  const mainRef = useRef<HTMLElement>(null);
  const bannersRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const shellShown = !!user && hydrated && !loading;
  // iPhone Safari, on the inbox: with the keyboard open, the frame follows
  // the visible screen so the top bar and chat header stay on it. Before
  // the toasts' hook, so its listeners run first and the toasts read the
  // frame where it now is.
  useVisualViewportFrame(frameRef, mainRef, shellShown);
  useToastsBelowBanners(mainRef, bannersRef, shellShown);

  useEffect(() => {
    if (!loading && !user) {
      router.push("/login");
    }
  }, [user, loading, router]);

  if (loading || !hydrated) {
    return (
      <ShellSkeleton>
        <PagePlaceholder />
      </ShellSkeleton>
    );
  }

  if (!user) return null;

  return (
    // The shell is pinned to the screen and never scrolls: only <main>
    // does. Pinned (fixed inset-0), not h-screen: on a phone 100vh is
    // taller than the visible screen while the address bar shows, and
    // anything that made the page itself a little taller let a
    // scrollIntoView (a card brought on screen) push the whole frame up,
    // the top bar half off the top. overflow-clip, not overflow-hidden:
    // a hidden box can still be scrolled by script; a clipped one can't.
    // While an iPhone keyboard is open, its top and height follow the
    // visible screen (the two CSS variables, use-visual-viewport-frame.ts);
    // otherwise they fall back to the whole page, as inset-0 did.
    <div
      ref={frameRef}
      data-app-frame=""
      className="fixed inset-x-0 top-[var(--pushup-frame-top,0px)] flex h-[var(--pushup-frame-height,100%)] overflow-clip bg-background"
    >
      {/* Reports this tab's online/away presence once we know a user is
          signed in. Headless — renders nothing. */}
      <PresenceHeartbeat />
      <PrefetchMenuScreens />
      {/* Live alerts for the user's notifications: in-app toast, chime,
          device pop-ups and Web Push setup. Always on. Headless. */}
      <BrowserNotificationsListener />
      <Sidebar open={sidebarOpen} onClose={closeSidebar} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-clip">
        <Header onOpenSidebar={() => setSidebarOpen(true)} />
        {/* Thinner horizontal padding on mobile so cards have room to breathe. */}
        {/* <main> is the only scroller. A full-height screen (the inbox)
            marks its root data-app-fill: <main> then turns into a column
            and the screen takes exactly the room left under the banners
            (flex-1 min-h-0), so its composer is always on screen, with no
            100vh math (100vh on a phone is the height with the address bar
            hidden). Every other screen keeps plain block layout and
            scrolls inside <main> as before. */}
        <main
          ref={mainRef}
          className={cn("min-h-0 flex-1 overflow-y-auto p-4 sm:p-6", APP_FILL_MAIN)}
        >
          {/* The banners above every page. The wrapper is empty (and
              hidden) when neither shows; while one does, a full-height
              screen starts under it and toasts are kept below it. Above
              the inbox on a phone, each banner is one compact strip
              (APP_FILL_BANNERS and the banners' fill-banner: classes). */}
          <div
            ref={bannersRef}
            data-shell-banners=""
            className={cn("shrink-0 empty:hidden", APP_FILL_BANNERS)}
          >
            {/* Writes are being rejected and here's why. Renders nothing
                unless the account/role failed to resolve. */}
            <AccountAccessAlert />
            {/* Asks for notification permission until it's given. */}
            <NotificationPermissionBanner />
          </div>
          <RoleGate>{children}</RoleGate>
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
