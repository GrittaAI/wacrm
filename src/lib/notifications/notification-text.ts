import type { Notification } from '@/types';
import type { Translate } from '@/lib/i18n/translate';

const STATUSES = new Set(['open', 'pending', 'closed']);

/** Localize system notifications without rewriting stored text or personal names. */
export function notificationText(
  notification: Pick<Notification, 'type' | 'title' | 'body'>,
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
    default:
      return { title: notification.title, body: notification.body };
  }
}
