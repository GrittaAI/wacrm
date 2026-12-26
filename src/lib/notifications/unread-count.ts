import type { Notification } from "@/types";

export type UnreadCountChange = { kind: "delta"; delta: number } | { kind: "refetch" };

type NotificationChange = {
  eventType: "INSERT" | "UPDATE" | "DELETE";
  new: Partial<Notification>;
  old: Partial<Notification>;
};

const NO_CHANGE: UnreadCountChange = { kind: "delta", delta: 0 };

export function notificationsAccountFilter(accountId: string): string {
  return `account_id=eq.${accountId}`;
}

export function unreadCountChange(
  change: NotificationChange,
  accountId: string,
): UnreadCountChange {
  if (change.eventType === "DELETE") return { kind: "refetch" };
  if (change.new.account_id !== accountId) return NO_CHANGE;
  if (change.eventType === "INSERT") {
    // Refetch rather than +1: an INSERT event can also be an unread
    // notification refreshed by a lead's follow-up message (see
    // flushNotifications), which is already in the count.
    return change.new.read_at ? NO_CHANGE : { kind: "refetch" };
  }
  // Marked read: one fewer. An update that leaves it unread may have
  // made a read one unread again (a website-lead summary whose count
  // rose, round 5), so recount.
  return change.new.read_at ? { kind: "delta", delta: -1 } : { kind: "refetch" };
}
