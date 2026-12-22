/**
 * The rows of the Clients list, worked out from what the page loads:
 * the client records, their recent check-ins, their chats and meals.
 * Pure, so the rules are tested without a browser.
 */
import { checkinDisplayState, nextDue, programmeWeek, type CheckinDisplay } from './schedule';
import { computeClientStatus, statusRank, type StatusResult } from './status';
import type { CheckinState, ClientLifecycle, ClientStatus, CoachingSettings } from './types';
import { localParts } from './zoned-time';

export interface ListClient {
  id: string;
  contact_id: string;
  status: ClientLifecycle;
  package_name: string;
  start_date: string;
  length_weeks: number;
  end_date: string;
  checkin_weekday: number;
  checkin_time: string;
  timezone: string | null;
  goal: string | null;
  start_weight_kg: number | string | null;
  goal_weight_kg: number | string | null;
  contact: { id: string; name: string | null; phone: string | null; avatar_url?: string | null } | null;
}

export interface ListCheckin {
  id: string;
  client_id: string;
  week_number: number;
  status: CheckinState;
  due_at: string;
  submitted_at: string | null;
  answers: Record<string, unknown> | null;
}

export interface ListConversation {
  id: string;
  contact_id: string;
  last_inbound_at: string | null;
  last_reply_at: string | null;
}

export interface ListMeal {
  client_id: string;
  log_date: string;
  taken_at: string;
}

export interface ClientRow {
  client: ListClient;
  name: string;
  status: ClientStatus;
  reason: StatusResult['reason'];
  week: number;
  /** Check-ins newest first, as shown. */
  checkins: { week: number; state: CheckinDisplay; id: string }[];
  /** The check-in waiting for review, if any (oldest first). */
  toReview: ListCheckin | null;
  nextCheckin: Date | null;
  latestWeightKg: number | null;
  weightChangeKg: number | null;
  mealsLast7Days: number;
  conversationId: string | null;
  lastClientActivityAt: string | null;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const latest = (...values: (string | null | undefined)[]): string | null =>
  values.filter((v): v is string => !!v).sort().at(-1) ?? null;

export function buildClientRows(
  input: {
    clients: readonly ListClient[];
    checkins: readonly ListCheckin[];
    conversations: readonly ListConversation[];
    meals: readonly ListMeal[];
  },
  settings: CoachingSettings,
  now: Date
): ClientRow[] {
  const checkinsByClient = new Map<string, ListCheckin[]>();
  for (const c of input.checkins) {
    const list = checkinsByClient.get(c.client_id) ?? [];
    list.push(c);
    checkinsByClient.set(c.client_id, list);
  }
  const convByContact = new Map(input.conversations.map((c) => [c.contact_id, c]));
  const mealsByClient = new Map<string, ListMeal[]>();
  for (const m of input.meals) {
    const list = mealsByClient.get(m.client_id) ?? [];
    list.push(m);
    mealsByClient.set(m.client_id, list);
  }

  const rows = input.clients.map((client): ClientRow => {
    const tz = client.timezone ?? settings.timezone;
    const today = localParts(now, tz).date;
    const subs = [...(checkinsByClient.get(client.id) ?? [])].sort(
      (a, b) => b.week_number - a.week_number
    );
    const shown = subs.map((s) => ({
      id: s.id,
      week: s.week_number,
      state: checkinDisplayState(s, now, settings.missedAfterHours),
    }));
    const conv = convByContact.get(client.contact_id) ?? null;
    const awaitingReply =
      !!conv?.last_inbound_at &&
      (!conv.last_reply_at || conv.last_inbound_at > conv.last_reply_at);
    const meals = mealsByClient.get(client.id) ?? [];
    const lastClientActivityAt = latest(
      conv?.last_inbound_at,
      ...subs.map((s) => s.submitted_at),
      ...meals.map((m) => m.taken_at)
    );
    const { status, reason } = computeClientStatus({
      lifecycle: client.status,
      startDate: client.start_date,
      endDate: client.end_date,
      today,
      now,
      checkins: shown.map((s) => s.state),
      awaitingReply,
      lastClientActivityAt,
      atRiskQuietDays: settings.atRiskQuietDays,
      endingSoonDays: settings.endingSoonDays,
    });

    const weights = subs
      .map((s) => num(s.answers?.weight))
      .filter((w): w is number => w !== null);
    const latestWeightKg = weights[0] ?? null;
    const startWeight = num(client.start_weight_kg);
    const weightChangeKg =
      latestWeightKg !== null && startWeight !== null
        ? Math.round((latestWeightKg - startWeight) * 10) / 10
        : null;
    const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString();

    return {
      client,
      name: client.contact?.name?.trim() || client.contact?.phone || '',
      status,
      reason,
      week: programmeWeek(client, today),
      checkins: shown,
      toReview:
        [...subs].reverse().find((s) => s.status === 'submitted') ?? null,
      nextCheckin:
        client.status === 'active' ? (nextDue(client, now, tz)?.at ?? null) : null,
      latestWeightKg,
      weightChangeKg,
      mealsLast7Days: meals.filter((m) => m.taken_at >= weekAgo).length,
      conversationId: conv?.id ?? null,
      lastClientActivityAt,
    };
  });

  return rows.sort(
    (a, b) =>
      statusRank(a.status) - statusRank(b.status) ||
      a.name.localeCompare(b.name)
  );
}

/** Counts for the filter chips over the list. */
export function statusCounts(rows: readonly ClientRow[]): Record<ClientStatus | 'all' | 'current', number> {
  const counts = {
    all: rows.length,
    current: 0,
    waiting: 0,
    at_risk: 0,
    missed: 0,
    ending_soon: 0,
    new: 0,
    on_track: 0,
    paused: 0,
    ended: 0,
  } as Record<ClientStatus | 'all' | 'current', number>;
  for (const r of rows) {
    counts[r.status]++;
    if (r.status !== 'ended') counts.current++;
  }
  return counts;
}
