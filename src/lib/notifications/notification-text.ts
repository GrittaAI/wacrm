import type { Notification } from '@/types';
import type { Translate } from '@/lib/i18n/translate';

const STATUSES = new Set(['open', 'pending', 'closed']);

/** Localize system notifications without rewriting stored text or personal names. */
export function notificationText(
  notification: Pick<Notification, 'type' | 'title' | 'body'> &
    Partial<Pick<Notification, 'actor_user_id'>>,
  names: { actor?: string | null; contact?: string | null },
  t: Translate
): { title: string; body: string | undefined } {
  const actor = names.actor || t('unknownActor');
  const contact = names.contact || t('unknownContact');
  switch (notification.type) {
    case 'conversation_assigned':
      return {
        title: t('assignedTitle'),
        body: t('assignedBody', { actor, contact }),
      };
    // Stored title is the contact's display name, body the message preview.
    case 'new_message':
      return {
        title: t('newMessageTitle', {
          contact: notification.title || contact,
        }),
        body: notification.body,
      };
    case 'new_conversation':
      return {
        title: t('newConversationTitle', {
          contact: notification.title || contact,
        }),
        body: notification.body,
      };
    // Stored title is the new status.
    case 'status_changed': {
      const status = STATUSES.has(notification.title)
        ? t(`status.${notification.title}`)
        : notification.title;
      return {
        title: t('statusChangedTitle'),
        body: t('statusChangedBody', { actor, contact, status }),
      };
    }
    // Stored title is the assignee's name. No actor: an automation or
    // auto-assign rule did it.
    case 'team_assigned': {
      const assignee = notification.title || t('unknownTeammate');
      return {
        title: t('teamAssignedTitle'),
        body: notification.actor_user_id
          ? t('teamAssignedBody', { actor, contact, assignee })
          : t('teamAssignedAutoBody', { contact, assignee }),
      };
    }
    // Stored title is the new assignee's name, or '' when unassigned.
    case 'conversation_unassigned':
      return {
        title: t('unassignedTitle'),
        body: notification.title
          ? t('unassignedBody', {
              actor,
              contact,
              assignee: notification.title,
            })
          : t('unassignedNobodyBody', { actor, contact }),
      };
    case 'team_status_changed': {
      const status = STATUSES.has(notification.title)
        ? t(`status.${notification.title}`)
        : notification.title;
      return {
        title: t('statusChangedTitle'),
        body: t('teamStatusChangedBody', { actor, contact, status }),
      };
    }
    // Stored title is the client's name; the body names the week.
    case 'checkin_submitted': {
      const client = notification.title || contact;
      const week = /week (\d+)/.exec(notification.body ?? '')?.[1];
      return {
        title: t('checkinTitle'),
        body: week
          ? t('checkinBody', { client, week })
          : t('checkinBodyNoWeek', { client }),
      };
    }
    default:
      return { title: notification.title, body: notification.body };
  }
}

/** Where tapping a notification goes. */
export function notificationHref(
  notification: Pick<Notification, 'type' | 'conversation_id'>
): string {
  if (notification.type === 'checkin_submitted') return '/check-ins';
  return notification.conversation_id
    ? `/inbox?c=${notification.conversation_id}`
    : '/notifications';
}
