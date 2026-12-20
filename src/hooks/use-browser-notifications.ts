'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { createDataClient } from '@/lib/data/client';
import { useAuth } from '@/hooks/use-auth';
import { useRealtimeTopic } from '@/lib/realtime/use-realtime-topic';
import type { Notification } from '@/types';
import {
  conversationHref,
  getNotificationPermission,
  readBrowserNotifyPref,
  readNotifySoundPref,
  subscribeBrowserNotifyPref,
  viewedConversationFromLocation,
} from '@/lib/notifications/browser-notify';
import { planLiveAlert } from '@/lib/notifications/live-alerts';
import { notificationText } from '@/lib/notifications/notification-text';
import { playNotificationChime } from '@/lib/notifications/chime';
import type { Translate } from '@/lib/i18n/translate';

const serverSnapshot = () => false;

/**
 * The device-scoped "desktop alerts" opt-in, kept in sync with
 * localStorage across this tab (settings toggle) and other tabs.
 */
export function useBrowserNotifyPref(): boolean {
  return useSyncExternalStore(
    subscribeBrowserNotifyPref,
    readBrowserNotifyPref,
    serverSnapshot
  );
}

/** The device-scoped chime preference (on unless turned off). */
export function useNotifySoundPref(): boolean {
  return useSyncExternalStore(
    subscribeBrowserNotifyPref,
    readNotifySoundPref,
    serverSnapshot
  );
}

/**
 * Live alerts for the signed-in user's notifications: a lead replied or
 * started a conversation, a conversation was assigned to them, or a
 * teammate changed the status of theirs. Mount ONCE per signed-in
 * dashboard tab (the dashboard shell does, via
 * <BrowserNotificationsListener />) so alerts fire on any page.
 *
 * Listens on the per-user `notifications` topic, so the server has
 * already decided who hears about what (src/lib/notifications/team.ts):
 * an agent only hears about conversations assigned to them. Shows an
 * in-app toast while the tab is visible, a desktop notification when
 * it's hidden or unfocused (if turned on in Settings), and a chime.
 *
 * Only live events are considered: there is no initial fetch, so a
 * backlog never produces a burst of alerts on page load. Fires only
 * while a dashboard tab is open (no service worker / Web Push).
 */
export function useBrowserNotifications(): void {
  const { accountId } = useAuth();
  const router = useRouter();
  const t = useTranslations('Notifications');

  // Read inside the realtime callback; kept in refs (assigned in an
  // effect, not during render) so changes don't re-open the channel.
  const tRef = useRef(t);
  const routerRef = useRef(router);
  useEffect(() => {
    tRef.current = t;
    routerRef.current = router;
  });

  // (id, created_at) pairs already alerted, for replay dedupe.
  const seenRef = useRef<Map<string, number>>(new Map());

  useRealtimeTopic(
    'notifications',
    (event) => {
      if (event.eventType !== 'INSERT') return;
      const row = event.new;
      const plan = planLiveAlert(row, {
        accountId,
        documentVisible: document.visibilityState === 'visible',
        documentFocused: document.hasFocus(),
        viewingConversationId: viewedConversationFromLocation(
          window.location.pathname,
          window.location.search
        ),
        seen: seenRef.current,
      });
      const desktop =
        plan.desktop &&
        readBrowserNotifyPref() &&
        getNotificationPermission() === 'granted';
      if (!plan.toast && !desktop) return;
      void showAlert(
        row,
        { toast: plan.toast, desktop },
        tRef.current,
        (href) => routerRef.current.push(href)
      );
    },
    { enabled: !!accountId }
  );
}

async function showAlert(
  row: Notification,
  channels: { toast: boolean; desktop: boolean },
  tt: Translate,
  navigate: (href: string) => void
) {
  const names = await lookupNames(row);
  const { title, body } = notificationText(row, names, tt);
  const open = () => {
    navigate(
      row.conversation_id
        ? conversationHref(row.conversation_id)
        : '/notifications'
    );
  };

  if (readNotifySoundPref()) playNotificationChime();

  if (channels.toast) {
    toast(title, {
      description: body,
      // One toast per conversation: a follow-up replaces the last one.
      id: row.conversation_id ? `notif:${row.conversation_id}` : row.id,
      action: { label: tt('openConversation'), onClick: open },
    });
  }

  if (channels.desktop) {
    try {
      const n = new Notification(title, {
        body,
        tag: row.conversation_id ?? row.id,
        icon: '/icon',
      });
      n.onclick = () => {
        window.focus();
        open();
        n.close();
      };
    } catch (err) {
      // Some browsers throw from the constructor (e.g. Android Chrome
      // requires a service worker). The toast still shows.
      console.error('[notifications] desktop alert failed:', err);
    }
  }
}

/**
 * Teammate and contact names for the alert text. Lead messages carry
 * the contact's name already; assignment and status alerts name who did
 * it. A failed lookup just means the generic "Someone" / "a contact".
 */
async function lookupNames(
  row: Notification
): Promise<{ actor?: string; contact?: string }> {
  if (row.type === 'new_message' || row.type === 'new_conversation') return {};
  const db = createDataClient();
  const [actor, contact] = await Promise.all([
    row.actor_user_id
      ? db
          .from('profiles')
          .select('full_name')
          .eq('user_id', row.actor_user_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    row.contact_id
      ? db
          .from('contacts')
          .select('name, phone')
          .eq('id', row.contact_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const a = actor.data as { full_name?: string | null } | null;
  const c = contact.data as {
    name?: string | null;
    phone?: string | null;
  } | null;
  return {
    actor: a?.full_name?.trim() || undefined,
    contact: c?.name?.trim() || c?.phone || undefined,
  };
}
