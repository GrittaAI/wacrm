// ============================================================
// Server-side account context — for API routes and server
// components. Reads the caller's profile + account in one round
// of requests and verifies role on demand.
//
// IMPORTANT: this module is server-only. It imports the Supabase
// SSR client (`@/lib/supabase/server`), which reads `next/headers`
// cookies. Importing it from a client component will fail at
// build time with the standard Next.js "You're importing a
// component that needs `next/headers`" error — that's the
// boundary check; we don't need the `server-only` package.
//
// Calling convention
// ------------------
// API routes don't need to resolve the session themselves — they
// receive a fully-loaded context from `requireRole`:
//
//   try {
//     const ctx = await requireRole("admin");
//     // ctx.supabase — the SSR client (RLS scoped to this user)
//     // ctx.userId  — auth.uid()
//     // ctx.accountId / ctx.role / ctx.account
//   } catch (err) {
//     return errorResponse(err); // see toErrorResponse() below
//   }
// ============================================================

import { NextResponse } from "next/server";
import type { DataClient } from "@/lib/data";

import { createServerDataClient } from "@/lib/data/server";
import { getSession } from "@/server/platform/auth";
import { hasMinRole, isAccountRole, type AccountRole } from "./roles";
import { logAuditEvent } from "@/lib/audit/log-event";
import { getT } from "@/lib/i18n/translate";

const t = getT("LibErrors.auth");

// ------------------------------------------------------------
// Errors
//
// Custom classes so API routes can map a single `catch` to the
// right HTTP status without sprinkling 401/403 strings everywhere.
// ------------------------------------------------------------

export class UnauthorizedError extends Error {
  readonly status = 401 as const;
  constructor(message = t("unauthorized")) {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends Error {
  readonly status = 403 as const;
  constructor(message = t("forbidden")) {
    super(message);
    this.name = "ForbiddenError";
  }
}

/**
 * Convert one of the typed errors above (or anything else) into a
 * `NextResponse`. Routes can do:
 *
 *   } catch (err) {
 *     return toErrorResponse(err);
 *   }
 *
 * Unknown errors collapse to 500 with the generic message — we
 * never leak `err.message` for non-classified errors to keep
 * server internals out of the wire.
 */
export function toErrorResponse(err: unknown): NextResponse {
  if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  console.error("[toErrorResponse] uncategorized error:", err);
  return NextResponse.json({ error: t("internal") }, { status: 500 });
}

// ------------------------------------------------------------
// Account context
// ------------------------------------------------------------

export interface AccountContext {
  /** Supabase SSR client, RLS scoped to the calling user. */
  supabase: DataClient;
  /** `auth.uid()` for the caller. Always defined when this resolves. */
  userId: string;
  /** Caller's account_id from their profile row. */
  accountId: string;
  /** Caller's role within their account. */
  role: AccountRole;
  /** Lightweight account meta — id + name. */
  account: { id: string; name: string };
}

/**
 * Resolve the caller's user + account + role in one round of requests
 * (the profile and the account are read side by side).
 *
 * Throws `UnauthorizedError` if there's no signed-in session.
 * Throws `ForbiddenError` if the profile is missing account
 * fields (shouldn't happen post-017 migration; defensive guard
 * against profile rows that pre-date the backfill or were
 * inserted by hand).
 *
 * Use `requireRole(min)` instead when the route also needs a
 * minimum-role check — it's a thin wrapper over this.
 */
export async function getCurrentAccount(): Promise<AccountContext> {
  const session = await getSession();
  if (!session) {
    throw new UnauthorizedError();
  }
  const user = session.user;
  const supabase = await createServerDataClient();

  // The profile and the account are read side by side (one round of
  // requests, not two). Both are plain reads, not an embedded FK join
  // (`account:accounts!inner(...)`): an embed depends on the schema
  // cache knowing the profiles.account_id -> accounts.id relationship,
  // and when that cache is stale the embed fails hard and takes down
  // the whole account context (issue #294). The accounts read policy
  // (is_account_member(id)) shows only the account the user is in now,
  // so the account read needs no id filter (more than one row would be
  // an error, never a pick); it is still checked against the profile's
  // account_id below.
  const [
    { data, error },
    { data: account, error: accountErr },
  ] = await Promise.all([
    supabase
      .from("profiles")
      .select("account_id, account_role")
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase.from("accounts").select("id, name").maybeSingle(),
  ]);

  if (error) {
    console.error("[getCurrentAccount] profile fetch error:", error);
    throw new ForbiddenError(t("loadContext"));
  }
  if (!data || !data.account_id || !data.account_role) {
    // Pre-migration profile, or a manual insert that skipped the
    // signup trigger. The user is authenticated but the app has
    // no way to scope their queries — treat as forbidden.
    throw new ForbiddenError(t("notLinked"));
  }
  if (!isAccountRole(data.account_role)) {
    // The DB enum should make this impossible, but a future
    // migration that broadens the enum without updating TS would
    // hit this — surface it rather than silently widening.
    throw new ForbiddenError(`Unknown account role: ${data.account_role}`);
  }

  if (accountErr) {
    console.error("[getCurrentAccount] account fetch error:", accountErr);
    throw new ForbiddenError(t("loadContext"));
  }
  if (!account || account.id !== data.account_id) {
    // No readable account row, or one that isn't the profile's account
    // (an orphaned profile, an RLS gap, or the user switched accounts
    // between the two reads). Same "can't scope this user" outcome as
    // above; it fails closed.
    throw new ForbiddenError(t("notLinked"));
  }

  return {
    supabase,
    userId: user.id,
    accountId: data.account_id,
    role: data.account_role,
    account: { id: account.id, name: account.name },
  };
}

/**
 * Resolve the caller's account context and enforce a minimum role.
 *
 * Throws `UnauthorizedError` / `ForbiddenError` as documented on
 * `getCurrentAccount`, plus `ForbiddenError("Insufficient role")`
 * when the caller is below `min`.
 */
export async function requireRole(min: AccountRole): Promise<AccountContext> {
  const ctx = await getCurrentAccount();
  if (!hasMinRole(ctx.role, min)) {
    // Recorded for the owner: someone tried something their role
    // doesn't allow (usually a hand-made request, since the app hides
    // those buttons).
    await logAuditEvent({
      userId: ctx.userId,
      accountId: ctx.accountId,
      action: "access_denied",
      category: "security",
      changes: { needed_role: min },
      ownerOnly: true,
    });
    throw new ForbiddenError(
      t("requiresRole", { min: t(`roleNames.${min}`) }),
    );
  }
  return ctx;
}
