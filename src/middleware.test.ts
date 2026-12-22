import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { NextRequest, type NextResponse } from "next/server";

// --- Scenario knobs the mock reads -----------------------------------------
// `mockUser`         — the user refreshProxySession() resolves (a refreshed
//                      session ⇒ user, or null for the logged-out path).
// `refreshedCookies` — cookies the session step wants written, i.e. freshly
//                      refreshed tokens (or a cleared dead session). The whole
//                      point of the first block is that these must survive onto
//                      whatever response the middleware returns — including
//                      redirects.
let mockUser: { id: string } | null = null;
let refreshedCookies: Array<{
  name: string;
  value: string;
  options: Record<string, unknown>;
}> = [];

vi.mock("@/server/platform/auth", () => ({
  // Mirrors the real proxy step: refreshed tokens are copied onto the
  // request and handed back through applyCookies() for any response.
  refreshProxySession: async (request: NextRequest) => {
    for (const c of refreshedCookies) request.cookies.set(c.name, c.value);
    return {
      user: mockUser,
      applyCookies: <T extends NextResponse>(response: T): T => {
        for (const c of refreshedCookies) {
          response.cookies.set(c.name, c.value, c.options);
        }
        return response;
      },
    };
  },
}));

// Imported after the mock is registered.
const { middleware } = await import("./middleware");

beforeEach(() => {
  mockUser = null;
  refreshedCookies = [];
});

afterEach(() => vi.clearAllMocks());

const ROTATED = {
  name: "wacrm_at",
  value: "refreshed-access-token",
  options: { path: "/", httpOnly: true },
};

describe("middleware — refreshed session cookies survive redirects", () => {
  it("carries the refreshed token when redirecting a signed-in user off /login", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];

    const res = await middleware(
      new NextRequest("https://app.test/login"),
    );

    // Redirect to /dashboard…
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/dashboard");
    // …and the refreshed cookie MUST ride along, otherwise the browser keeps
    // replaying stale tokens and the session wedges until the user manually
    // clears cookies.
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });

  it("carries the refreshed token when redirecting an unauth user to /login", async () => {
    mockUser = null;
    // Even on the logged-out path the session step may emit cookie writes (e.g.
    // clearing a dead session); those must not be dropped on the redirect.
    refreshedCookies = [{ ...ROTATED, value: "cleared" }];

    const res = await middleware(
      new NextRequest("https://app.test/dashboard"),
    );

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login");
    expect(res.cookies.get(ROTATED.name)?.value).toBe("cleared");
  });

  it("redirects a signed-in user with an invite token to /join/<token>", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];

    const res = await middleware(
      new NextRequest("https://app.test/login?invite=abc123"),
    );

    expect(res.headers.get("location")).toContain("/join/abc123");
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });

  it("passes through (no redirect) for a signed-in user on a protected page", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];

    const res = await middleware(
      new NextRequest("https://app.test/dashboard"),
    );

    // No redirect — the normal NextResponse.next() already carries cookies.
    expect(res.headers.get("location")).toBeNull();
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });
});

describe("middleware — every dashboard route requires a session", () => {
  // Read the route group rather than hard-coding a list, so a new page added
  // under src/app/(dashboard)/ fails here until it is added to
  // protectedPaths. /flows, /agents and /notifications were missed that way
  // and rendered a broken page to signed-out visitors instead of redirecting.
  const dashboardRoutes = readdirSync(join(__dirname, "app", "(dashboard)"), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `/${entry.name}`);

  it("finds the dashboard route group", () => {
    expect(dashboardRoutes).toContain("/dashboard");
  });

  it.each(dashboardRoutes)("redirects a signed-out visitor from %s to /login", async (route) => {
    mockUser = null;

    const res = await middleware(new NextRequest(`https://app.test${route}`));

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });
});

describe("middleware — API and pass-through", () => {
  it("answers 401 JSON for a signed-out call to a WhatsApp API route", async () => {
    const res = await middleware(
      new NextRequest("https://app.test/api/whatsapp/send"),
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
  });

  it("lets WhatsApp webhooks through without a session", async () => {
    const res = await middleware(
      new NextRequest("https://app.test/api/whatsapp/webhook"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it("forwards refreshed tokens to the page via the request headers", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];
    const res = await middleware(new NextRequest("https://app.test/inbox"));
    // NextResponse.next({ request }) encodes overridden request headers.
    expect(res.headers.get("x-middleware-request-cookie")).toContain(
      `${ROTATED.name}=${ROTATED.value}`,
    );
  });

  it("leaves public pages alone when signed out", async () => {
    const res = await middleware(new NextRequest("https://app.test/reset-password"));
    expect(res.headers.get("location")).toBeNull();
  });

  it("leaves a client's check-in link and its API open without a session", async () => {
    mockUser = null;
    const token = "a".repeat(43);
    for (const path of [`/c/${token}`, `/api/checkin/${token}`]) {
      const res = await middleware(new NextRequest(`https://app.test${path}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    }
  });
});
