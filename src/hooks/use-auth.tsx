"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { createDataClient } from "@/lib/data/client";
import { signOutAction } from "@/lib/auth/actions";
import type { SessionUser } from "@/lib/auth/session-user";
import { fetchSessionUser } from "@/lib/auth/client-session";
import { DEFAULT_CURRENCY } from "@/lib/currency";
import { clearDeviceData, readLocal, writeLocal } from "@/lib/pwa/device-data";
import {
  canEditSettings as canEditSettingsFor,
  canManageMembers as canManageMembersFor,
  canSendMessages as canSendMessagesFor,
  isAccountRole,
  type AccountRole,
} from "@/lib/auth/roles";

interface Profile {
  id: string;
  full_name: string | null;
  email: string;
  avatar_url: string | null;
  role: string | null;
  /**
   * Opted-in beta feature keys for this account. No current feature
   * reads this — Flows was the last user and went to soft-GA in PR
   * #134 — but the column survives for future beta gates.
   */
  beta_features: string[];
  account_id: string | null;
  account_role: AccountRole | null;
}

interface AccountSummary {
  id: string;
  name: string;
  /** Default deal currency (ISO-4217). NOT NULL in the DB (migration
   *  021); new accounts start on 'INR' (migration 075). Narrowed to
   *  DEFAULT_CURRENCY when absent. */
  default_currency: string;
  /** Only leads' and clients' chats exist for the team: no inbox (migration 081). */
  leads_only: boolean;
}

/**
 * Whether we managed to establish what this user may do.
 *
 * `unlinked` and `error` are the states worth surfacing: every RLS
 * policy checks `is_account_member(account_id, …)` and every `useCan`
 * gate returns false without a role, so in both the app silently
 * becomes read-only — the whole UI renders, and nothing saves. That is
 * indistinguishable from a bug unless we say so (issue #471).
 */
export type AccountStatus =
  /** Profile row still in flight. */
  | "loading"
  /** Account + role resolved; normal operation. */
  | "ready"
  /** Signed in, but no profile row / no account / no role on it. */
  | "unlinked"
  /** The profile lookup itself failed after retrying. */
  | "error";

interface AuthContextValue {
  user: SessionUser | null;
  profile: Profile | null;
  /**
   * Session-level loading. Flips to false as soon as we know whether
   * a user is signed in, *without* waiting for the profile row. Use
   * this for chrome (sidebar / header) that can render with just the
   * user object.
   */
  loading: boolean;
  /**
   * Profile-row loading. Stays true until `fetchProfile` settles
   * (success, missing row, or error). Code that branches on
   * `profile.beta_features` MUST gate on this — otherwise it sees the
   * `{ loading: false, profile: null }` window during initial load
   * and may take the "not opted in" branch incorrectly.
   */
  profileLoading: boolean;
  signOut: () => Promise<void>;
  /** Re-fetch the current user's profile row — call after a save from
   *  the settings form so header/sidebar reflect the change without a
   *  full page reload. */
  refreshProfile: () => Promise<void>;

  // ----------------------------------------------------------
  // Account-scoped context (added by the account-sharing series)
  //
  // All of these are nullable until `profileLoading` is false.
  // After the profile resolves they're guaranteed to be set,
  // because migration 017 made `account_id` / `account_role`
  // NOT NULL on `profiles`.
  // ----------------------------------------------------------

  /**
   * Outcome of resolving this user's account + role. Anything other
   * than `ready` means writes will be rejected — render
   * `<AccountAccessAlert />` (already mounted in the dashboard shell)
   * rather than letting the user discover it one failed save at a time.
   */
  accountStatus: AccountStatus;
  /** Underlying message when `accountStatus` is 'error' / 'unlinked'. */
  accountStatusDetail: string | null;
  /** Account id the current user belongs to. Null while loading. */
  accountId: string | null;
  /** Role within that account. Null while loading. */
  accountRole: AccountRole | null;
  /** Lightweight account meta — id + name + default_currency. Null while loading. */
  account: AccountSummary | null;
  /** Account default deal currency. Falls back to DEFAULT_CURRENCY
   *  while loading or when no account is resolved, so callers can use
   *  it unconditionally. */
  defaultCurrency: string;
  /** Leads-only mode: no inbox, a chat opens from its card or client page. False while loading. */
  leadsOnly: boolean;
  /** True if `accountRole === 'owner'`. */
  isOwner: boolean;
  /** True if `accountRole === 'admin'` (does NOT include owner — use canManageMembers for "admin or above"). */
  isAdmin: boolean;
  /** True if `accountRole === 'agent'`. */
  isAgent: boolean;
  /** True if `accountRole === 'viewer'`. */
  isViewer: boolean;
  /** True if the caller can manage members (admin+). */
  canManageMembers: boolean;
  /** True if the caller can edit account-wide settings (admin+). */
  canEditSettings: boolean;
  /** True if the caller can send messages and edit operational data (agent+). */
  canSendMessages: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Attempts at the profile lookup, including the first. */
const PROFILE_FETCH_ATTEMPTS = 2;
const PROFILE_FETCH_RETRY_MS = 1500;

/** Where the last profile + account summary is kept on the device. */
const profileCacheKey = (userId: string) => `auth:v1:${userId}`;

interface CachedProfile {
  profile: Profile;
  account: AccountSummary | null;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Shape of the `profiles` select below. */
interface ProfileRow {
  id: string;
  full_name: string | null;
  email: string;
  avatar_url: string | null;
  role: string | null;
  beta_features: string[] | null;
  account_id: string | null;
  account_role: string | null;
}

/**
 * AuthProvider — wrap this around the dashboard layout.
 * Makes ONE session lookup for the whole tree instead of one per
 * component, and re-checks when the tab regains focus (a sign-out in
 * another tab or device then takes effect here too).
 */
export function AuthProvider({
  children,
  initialUser = null,
}: {
  children: ReactNode;
  /**
   * The signed-in user as the server saw it when it rendered the page.
   * With it the shell paints at once; the session is still re-checked
   * in the background right after mount.
   */
  initialUser?: SessionUser | null;
}) {
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [loading, setLoading] = useState(!initialUser);
  // Why the account/role couldn't be established, when it couldn't.
  // Null on the happy path.
  const [statusDetail, setStatusDetail] = useState<string | null>(null);
  // Tracked separately from `loading`. The session settles fast (one
  // local cookie read); the profile fetch crosses the network and
  // settles later. Callers that gate on `profile.*` need to know which
  // window they're in — see the type doc above.
  const [profileLoading, setProfileLoading] = useState(true);

  // Tracks the user ID we've successfully initiated/completed fetching
  // a profile for. This prevents redundant re-fetches and toggling
  // profileLoading back to true on window focus events/token refresh.
  const lastFetchedUserIdRef = useRef<string | null>(null);
  // Whose profile is on screen right now (a user id), so a re-check can
  // tell "refresh the same person" from "a different person signed in".
  const shownUserIdRef = useRef<string | null>(null);
  // The user id of the newest profile request; older answers are ignored.
  const latestProfileRequestRef = useRef<string | null>(null);

  // Shared across init, auth-state-change listener, and the exposed
  // refreshProfile() callback. Reads the current session's user id and
  // pulls the matching profile row along with its account summary.
  // `silent` is for refreshing a profile we already show (from the
  // device copy): no placeholder flash, and a failed refresh keeps
  // what is on screen instead of locking the session read-only.
  const fetchProfile = useCallback(async (userId: string, silent = false) => {
    const supabase = createDataClient();
    if (!silent) setProfileLoading(true);
    setStatusDetail(null);
    lastFetchedUserIdRef.current = userId;
    latestProfileRequestRef.current = userId;
    // A newer request (another person signed in meanwhile) owns the state.
    const stale = () => latestProfileRequestRef.current !== userId;
    try {
      let data: ProfileRow | null = null;
      for (let attempt = 1; ; attempt++) {
        const result = await supabase
          .from("profiles")
          .select(
            "id, full_name, email, avatar_url, role, beta_features, account_id, account_role",
          )
          .eq("user_id", userId)
          .maybeSingle();

        if (stale()) return;
        if (!result.error) {
          data = result.data;
          break;
        }

        const error = result.error;
        console.error("[AuthProvider] fetchProfile error:", {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        });
        // One hiccup here used to lock the session read-only for good:
        // the profile stayed null, so every `useCan` gate answered
        // false and no page offered a way to recover (issue #471).
        // Retry, then hand the reason to the UI.
        if (attempt < PROFILE_FETCH_ATTEMPTS) {
          await sleep(PROFILE_FETCH_RETRY_MS);
          continue;
        }
        lastFetchedUserIdRef.current = null;
        if (!silent) setStatusDetail(error.message);
        return;
      }

      if (data) {
        // Load the account with a plain lookup by id instead of an
        // embedded FK join. The embed (`account:accounts!inner(...)`)
        // forces PostgREST to resolve the profiles.account_id →
        // accounts.id relationship from its schema cache; a stale cache
        // (common right after a migration adds the FK) makes it fail
        // hard with PGRST200 and blanks the whole profile — the user
        // then loses account context everywhere (issue #294). A point
        // lookup by id needs no relationship inference, so the profile
        // (with account_id / account_role) still resolves even if the
        // account name lookup itself can't.
        let accountRow: AccountSummary | null = null;
        if (data.account_id) {
          const readAccount = (columns: string) =>
            supabase.from("accounts").select(columns).eq("id", data.account_id).maybeSingle();
          // default_currency added in migration 021; narrowed to the
          // DEFAULT_CURRENCY (INR) fallback below for older schemas
          // where it reads null.
          let { data: account, error: accountErr } = await readAccount("id, name, default_currency, leads_only");
          // leads_only came with migration 081: until it has run, the
          // account must still load (the mode is then off).
          if (accountErr && /leads_only/.test(accountErr.message)) {
            ({ data: account, error: accountErr } = await readAccount("id, name, default_currency"));
          }
          if (accountErr) {
            console.error("[AuthProvider] fetchAccount error:", {
              message: accountErr.message,
              details: accountErr.details,
              hint: accountErr.hint,
              code: accountErr.code,
            });
          } else if (account) {
            accountRow = {
              id: account.id,
              name: account.name,
              default_currency: account.default_currency ?? DEFAULT_CURRENCY,
              leads_only: account.leads_only === true,
            };
          }
        }

        // Narrow the DB enum into our AccountRole union. The DB
        // constraint should make this unconditional, but a future
        // migration that broadens the enum without updating TS would
        // otherwise crash here — fall back to null and let UI gates
        // treat the caller as least-privileged.
        if (stale()) return;
        const accountRole = isAccountRole(data.account_role)
          ? data.account_role
          : null;

        const nextProfile: Profile = {
          id: data.id,
          full_name: data.full_name,
          email: data.email,
          avatar_url: data.avatar_url,
          role: data.role,
          // `beta_features` is `NOT NULL DEFAULT ARRAY[]` in the DB, but
          // narrow defensively in case the column hasn't been migrated yet
          // (older deployments running 011 lazily) — `null` reads as no
          // opt-ins, which is the safe default for any future beta gate.
          beta_features: data.beta_features ?? [],
          account_id: data.account_id ?? null,
          account_role: accountRole,
        };
        setProfile(nextProfile);
        setAccount(accountRow);
        shownUserIdRef.current = userId;
        // Keep a copy on the device so the next visit paints the
        // sidebar and role-gated screens without waiting for this trip.
        writeLocal(profileCacheKey(userId), {
          profile: nextProfile,
          account: accountRow,
        } satisfies CachedProfile);
        if (!data.account_id || !accountRole) {
          // The row exists but carries no tenancy. Migration 017 made
          // both columns NOT NULL for new signups, so this is a user
          // whose bootstrap didn't complete (handle_new_user swallows a
          // failure as a WARNING) or one predating that migration.
          // Every insert and update they attempt will be denied by RLS.
          setStatusDetail(
            `profile ${data.id} has no ${!data.account_id ? "account_id" : "account_role"}`,
          );
        }
      } else {
        lastFetchedUserIdRef.current = null;
        // The row is gone for real: drop the device copy too.
        shownUserIdRef.current = null;
        setProfile(null);
        setAccount(null);
        writeLocal(profileCacheKey(userId), null);
        setStatusDetail("no profiles row for the signed-in user");
      }
    } catch (err) {
      console.error("[AuthProvider] fetchProfile threw:", err);
      if (stale()) return;
      lastFetchedUserIdRef.current = null;
      if (!silent) {
        setStatusDetail(err instanceof Error ? err.message : "profile fetch failed");
      }
    } finally {
      if (!stale()) setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;

    const safetyTimer = setTimeout(() => {
      if (mounted) {
        console.warn("[AuthProvider] session lookup timed out after 3s");
        setLoading(false);
        setProfileLoading(false);
      }
    }, 3000);

    // Apply a (re)loaded session: fetch the profile for a new user,
    // clear everything on sign-out.
    const apply = (currentUser: SessionUser | null) => {
      // Keep the same object when nothing changed, so effects keyed on
      // `user` don't re-run on every focus re-check.
      setUser((prev) =>
        prev &&
        currentUser &&
        prev.id === currentUser.id &&
        prev.email === currentUser.email &&
        prev.name === currentUser.name &&
        prev.emailVerified === currentUser.emailVerified
          ? prev
          : currentUser,
      );
      if (currentUser) {
        // Don't block session loading on profile fetch — chrome
        // (header, sidebar) can render from the user object alone,
        // profile enriches async. Callers that need to branch on
        // profile data gate on `profileLoading` instead.
        if (currentUser.id !== lastFetchedUserIdRef.current) {
          // Refresh quietly when the profile on screen is already this
          // person's; otherwise never show someone else's while loading.
          let shownIsSame = shownUserIdRef.current === currentUser.id;
          if (!shownIsSame) {
            // The server has just confirmed who this is, so the copy
            // kept on the device for this same person can paint now;
            // it is refreshed quietly below.
            const cached = readLocal<CachedProfile>(profileCacheKey(currentUser.id));
            if (cached?.profile && cached.profile.id && cached.account !== undefined) {
              shownUserIdRef.current = currentUser.id;
              setProfile(cached.profile);
              setAccount(cached.account);
              setProfileLoading(false);
              shownIsSame = true;
            } else {
              shownUserIdRef.current = null;
              setProfile(null);
              setAccount(null);
            }
          }
          fetchProfile(currentUser.id, shownIsSame);
        }
      } else {
        // No user → no profile to load. Flip profileLoading off so
        // pages that gate on it don't wait forever on the logged-out
        // path (the route guard or redirect should fire instead).
        lastFetchedUserIdRef.current = null;
        shownUserIdRef.current = null;
        setProfile(null);
        setAccount(null);
        setProfileLoading(false);
        void clearDeviceData();
      }
    };

    const init = async () => {
      try {
        const currentUser = await fetchSessionUser();
        if (mounted) apply(currentUser);
      } catch (err) {
        console.error("[AuthProvider] session lookup failed:", err);
      } finally {
        if (mounted) setLoading(false);
        clearTimeout(safetyTimer);
      }
    };

    init();

    // Stand-in for Supabase's onAuthStateChange: re-check when the tab
    // comes back, so a sign-out elsewhere (another tab, "sign out of
    // all devices") lands here as a redirect instead of failing saves.
    // A failed lookup (offline) keeps the current state.
    const recheck = () => {
      if (document.visibilityState !== "visible") return;
      fetchSessionUser()
        .then((currentUser) => {
          if (mounted) apply(currentUser);
        })
        .catch(() => {});
    };
    document.addEventListener("visibilitychange", recheck);

    return () => {
      mounted = false;
      clearTimeout(safetyTimer);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [fetchProfile]);

  const signOut = useCallback(async () => {
    try {
      const result = await signOutAction();
      if (!result.ok) console.error("[AuthProvider] signOut failed:", result.code);
    } catch (err) {
      // E.g. this tab still runs an older version whose action the
      // server no longer knows. Still clear the device and leave.
      console.error("[AuthProvider] signOut threw:", err);
    }
    await clearDeviceData();
    setUser(null);
    setProfile(null);
    setAccount(null);
    window.location.href = "/login";
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!user?.id) return;
    await fetchProfile(user.id);
  }, [user?.id, fetchProfile]);

  // Derive the role booleans once per profile change rather than on
  // every consumer render. Cheap regardless, but the memo also gives
  // each derived value a stable identity for React.memo / useEffect
  // dependencies downstream.
  const derived = useMemo(() => {
    const role = profile?.account_role ?? null;
    return {
      accountRole: role,
      accountId: profile?.account_id ?? null,
      isOwner: role === "owner",
      isAdmin: role === "admin",
      isAgent: role === "agent",
      isViewer: role === "viewer",
      canManageMembers: role ? canManageMembersFor(role) : false,
      canEditSettings: role ? canEditSettingsFor(role) : false,
      canSendMessages: role ? canSendMessagesFor(role) : false,
    };
  }, [profile?.account_role, profile?.account_id]);

  // Signed out is not a broken account — the shell redirects to /login
  // before anything reads this.
  const accountStatus: AccountStatus = !user
    ? "loading"
    : profileLoading
      ? "loading"
      : !profile
        ? "error"
        : derived.accountId && derived.accountRole
          ? "ready"
          : "unlinked";

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        loading,
        profileLoading,
        signOut,
        refreshProfile,
        account,
        defaultCurrency: account?.default_currency ?? DEFAULT_CURRENCY,
        leadsOnly: account?.leads_only === true,
        accountStatus,
        accountStatusDetail: statusDetail,
        ...derived,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

/**
 * useAuth — read the shared auth state from context.
 * Must be used inside an <AuthProvider>.
 */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    // Fallback for components rendered outside the provider (shouldn't
    // happen in normal flow, but don't crash the page). Account state
    // collapses to least-privileged null — every `canX` boolean is
    // false so UI gates fail closed.
    return {
      user: null,
      profile: null,
      loading: false,
      profileLoading: false,
      signOut: async () => {
        window.location.href = "/login";
      },
      refreshProfile: async () => {},
      account: null,
      defaultCurrency: DEFAULT_CURRENCY,
      leadsOnly: false,
      // Outside the provider there is nothing to resolve yet — 'loading'
      // keeps the access alert from firing on, say, the login page.
      accountStatus: "loading",
      accountStatusDetail: null,
      accountId: null,
      accountRole: null,
      isOwner: false,
      isAdmin: false,
      isAgent: false,
      isViewer: false,
      canManageMembers: false,
      canEditSettings: false,
      canSendMessages: false,
    };
  }
  return ctx;
}
