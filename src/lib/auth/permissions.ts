// ============================================================
// Role permissions: the one list of who sees what and who can do
// what. Pure, no I/O, safe to import from client and server.
//
// Two rules per area:
//   - visibility: does the role see the menu item, the screen and its
//     data at all? A role without it never sees the screen; it is not
//     shown greyed out.
//   - actions: what the role can do there.
//
// The menu (sidebar), the Settings rail, the page guards, the API
// route guards and the browser data endpoint all read this file. The
// database enforces the same rules with row-level security (migration
// 070_role_permissions.sql); keep the two in step.
//
//   Area            owner  admin  agent           viewer
//   dashboard        all    all   own numbers     all
//   inbox            all    all   assigned chats  all, read-only
//   enquiries        all    all   own             all, read-only
//    (the Boards screen: Opportunity and every other board)
//   contacts         all    all   own             all, read-only
//   clients          all    all   own             all, read-only
//   check-ins        all    all   own             all, read-only
//   notifications    own    own   own             own
//   broadcasts       yes    yes   hidden          hidden
//   automations      yes    yes   hidden          hidden
//   flows            yes    yes   hidden          hidden
//   ai-agents        yes    yes   hidden          hidden
//   settings         per section, see SETTINGS_SECTION_ROLES
//                    (the activity log is a Settings section)
// ============================================================

import { type AccountRole } from "./roles";

export type AppArea =
  | "dashboard"
  | "inbox"
  | "notifications"
  | "enquiries"
  | "contacts"
  | "clients"
  | "check-ins"
  | "broadcasts"
  | "automations"
  | "flows"
  | "ai-agents"
  | "settings";

const ALL: readonly AccountRole[] = ["owner", "admin", "agent", "viewer"];
const MANAGERS: readonly AccountRole[] = ["owner", "admin"];
const OWNER: readonly AccountRole[] = ["owner"];

/** Who sees each area of the app (menu item + screen + data). */
export const AREA_ROLES: Record<AppArea, readonly AccountRole[]> = {
  dashboard: ALL,
  inbox: ALL,
  notifications: ALL,
  enquiries: ALL,
  contacts: ALL,
  clients: ALL,
  "check-ins": ALL,
  broadcasts: MANAGERS,
  automations: MANAGERS,
  flows: MANAGERS,
  "ai-agents": MANAGERS,
  settings: ALL,
};

/**
 * First path segment of each screen → its area. Every top-level route
 * under src/app/(dashboard)/ must be listed (permissions.test.ts reads
 * that directory), so a new screen can't ship without a rule.
 */
export const ROUTE_AREAS: Record<string, AppArea> = {
  dashboard: "dashboard",
  inbox: "inbox",
  notifications: "notifications",
  boards: "enquiries",
  // Old screens, now redirects to /boards; kept so links still resolve.
  enquiries: "enquiries",
  pipelines: "enquiries",
  contacts: "contacts",
  clients: "clients",
  "check-ins": "check-ins",
  broadcasts: "broadcasts",
  automations: "automations",
  flows: "flows",
  agents: "ai-agents",
  settings: "settings",
};

/** True when `role` may see `area` at all. */
export function canSeeArea(role: AccountRole | null | undefined, area: AppArea): boolean {
  if (!role) return false;
  return AREA_ROLES[area].includes(role);
}

/** Area a pathname belongs to, or null for paths outside the app. */
export function areaForPath(pathname: string): AppArea | null {
  const first = pathname.split("?")[0].split("/").filter(Boolean)[0];
  if (!first) return null;
  return ROUTE_AREAS[first] ?? null;
}

/** True when `role` may open `pathname`. Paths outside the app pass. */
export function canSeePath(role: AccountRole | null | undefined, pathname: string): boolean {
  const area = areaForPath(pathname);
  if (!area) return true;
  return canSeeArea(role, area);
}

/** Where a role lands when it opens a screen it can't see. */
export const HOME_PATH = "/inbox";

// ------------------------------------------------------------
// Settings sections
// ------------------------------------------------------------

export type SettingsSectionId =
  | "overview"
  | "profile"
  | "security"
  | "appearance"
  | "whatsapp"
  | "templates"
  | "quick-replies"
  | "inbox"
  | "fields"
  | "deals"
  | "coaching"
  | "members"
  | "activity"
  | "api";

/** Who sees each Settings section. Agents and viewers get only their own. */
export const SETTINGS_SECTION_ROLES: Record<SettingsSectionId, readonly AccountRole[]> = {
  overview: MANAGERS,
  profile: ALL,
  security: ALL,
  appearance: ALL,
  // Owner links the phone; admins see only whether it is connected.
  whatsapp: MANAGERS,
  templates: MANAGERS,
  "quick-replies": MANAGERS,
  inbox: MANAGERS,
  fields: MANAGERS,
  deals: MANAGERS,
  coaching: MANAGERS,
  members: MANAGERS,
  activity: MANAGERS,
  api: OWNER,
};

export function canSeeSettingsSection(
  role: AccountRole | null | undefined,
  section: SettingsSectionId,
): boolean {
  if (!role) return false;
  return SETTINGS_SECTION_ROLES[section].includes(role);
}

/** The section a role lands on when it opens Settings with none chosen. */
export function defaultSettingsSection(role: AccountRole | null | undefined): SettingsSectionId {
  return role === "owner" || role === "admin" ? "overview" : "profile";
}

// ------------------------------------------------------------
// Actions
// ------------------------------------------------------------

const isManager = (role: AccountRole) => role === "owner" || role === "admin";

/** Link WhatsApp (QR), log it out, import chats, set up Meta. */
export function canManageWhatsAppConnection(role: AccountRole): boolean {
  return role === "owner";
}

/** See whether WhatsApp is connected (no server details). */
export function canSeeWhatsAppStatus(role: AccountRole): boolean {
  return isManager(role);
}

/** Set or remove the AI provider key. */
export function canManageAiKey(role: AccountRole): boolean {
  return role === "owner";
}

/** AI agent setup and playground (everything but the key). */
export function canManageAiAgents(role: AccountRole): boolean {
  return isManager(role);
}

/** Create, list and revoke API keys and outgoing webhooks. */
export function canManageApiKeys(role: AccountRole): boolean {
  return role === "owner";
}

/** Create, send and delete broadcasts. */
export function canManageBroadcasts(role: AccountRole): boolean {
  return isManager(role);
}

/** Create, change and delete automations and flows. */
export function canManageAutomations(role: AccountRole): boolean {
  return isManager(role);
}

/** Delete contacts, deals and clients; export data. */
export function canDeleteRecords(role: AccountRole): boolean {
  return isManager(role);
}

/** Export contacts or other data to a file. */
export function canExportData(role: AccountRole): boolean {
  return isManager(role);
}

/** Read the activity log (admins: all but owner-only areas). */
export function canViewActivityLog(role: AccountRole): boolean {
  return isManager(role);
}

/** Export the activity log to a file. */
export function canExportActivityLog(role: AccountRole): boolean {
  return role === "owner";
}

/**
 * Roles `actor` may hand out (invite as, or change a member to).
 * Owners: admin, agent, viewer (ownership moves only by transfer).
 * Admins: agent, viewer.
 */
export function assignableRoles(actor: AccountRole): AccountRole[] {
  if (actor === "owner") return ["admin", "agent", "viewer"];
  if (actor === "admin") return ["agent", "viewer"];
  return [];
}

/** True when `actor` may invite someone as `target`. */
export function canInviteAs(actor: AccountRole, target: AccountRole): boolean {
  return assignableRoles(actor).includes(target);
}

/**
 * True when `actor` may change or remove a member who has `current`
 * role (and, when given, move them to `next`).
 */
export function canManageMember(
  actor: AccountRole,
  current: AccountRole,
  next?: AccountRole,
): boolean {
  const allowed = assignableRoles(actor);
  if (!allowed.includes(current)) return false;
  return next === undefined || allowed.includes(next);
}
