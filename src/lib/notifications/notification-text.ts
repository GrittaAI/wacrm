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
      // '' means nobody has the chat now.
      if (!notification.title) {
        return {
          title: t('teamUnassignedTitle'),
          body: notification.actor_user_id
            ? t('teamUnassignedBody', { actor, contact })
            : t('teamUnassignedAutoBody', { contact }),
        };
      }
      const assignee = notification.title;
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
    // Stored title is the deal's title or the client's name; body is ''
    // for the person given it, else that person's name.
    case 'deal_assigned':
    case 'client_assigned': {
      const kind = notification.type === 'deal_assigned' ? 'deal' : 'client';
      const item = notification.title;
      const assignee = notification.body;
      if (!assignee) {
        return {
          title: t(`${kind}AssignedTitle`),
          body: notification.actor_user_id
            ? t(`${kind}AssignedBody`, { actor, item })
            : t(`${kind}AssignedAutoBody`, { item }),
        };
      }
      return {
        title: t(`${kind}TeamAssignedTitle`),
        // Someone who took it themselves reads as "X is now the coach", not "X made X the coach".
        body: notification.actor_user_id && actor !== assignee
          ? t(`${kind}TeamAssignedBody`, { actor, item, assignee })
          : t(`${kind}TeamAssignedAutoBody`, { item, assignee }),
      };
    }
    // Stored title is the contact's name, body the start of their message.
    case 'website_lead':
      return {
        title: t('websiteLeadTitle', { contact: notification.title || contact }),
        body: notification.body || t('websiteLeadBody'),
      };
    // Stands in for a burst's website leads past the first five of the
    // hour; the stored title is how many more came in.
    case 'website_lead_summary': {
      const count = Math.max(1, Number.parseInt(notification.title, 10) || 1);
      return {
        title: t('websiteLeadsSummaryTitle', { count }),
        body: t('websiteLeadsSummaryBody'),
      };
    }
    case 'sheet_lead':
      return {
        title: t('sheetLeadTitle', { contact: notification.title || contact }),
        body: notification.body || t('sheetLeadBody'),
      };
    case 'sheet_leads_summary': {
      const count = Math.max(1, Number.parseInt(notification.title, 10) || 1);
      return {
        title: t('sheetLeadsSummaryTitle', { count }),
        body: notification.body || t('sheetLeadsSummaryBody'),
      };
    }
    case 'sheet_error':
      return {
        title: t('sheetErrorTitle', { sheet: notification.title || 'Google Sheet' }),
        body: t('sheetErrorBody'),
      };
    default:
      return { title: notification.title, body: notification.body };
  }
}

/** Where tapping a notification goes. */
export function notificationHref(
  notification: Pick<Notification, 'type' | 'conversation_id'>
): string {
  if (notification.type === 'checkin_submitted') return '/check-ins';
  if (notification.type === 'deal_assigned') return '/boards';
  if (notification.type === 'client_assigned') return '/clients';
  // The card it opened is on the Opportunity board, filtered to the form.
  if (notification.type === 'website_lead' || notification.type === 'website_lead_summary') return '/boards?source=website';
  if (notification.type === 'sheet_lead' || notification.type === 'sheet_leads_summary') return '/boards';
  if (notification.type === 'sheet_error') return '/settings?tab=deals';
  return notification.conversation_id
    ? `/inbox?c=${notification.conversation_id}`
    : '/notifications';
}
