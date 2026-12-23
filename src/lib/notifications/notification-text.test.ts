import { describe, expect, it } from 'vitest';
import { notificationHref, notificationText } from './notification-text';

// A stand-in translator that shows which key and values were used.
const t = (key: string, values?: Record<string, string | number | Date>) =>
  values
    ? `${key}(${Object.entries(values)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(',')})`
    : key;

describe('notificationText for the team notifications', () => {
  it('tells admins who got a conversation, and by whom', () => {
    expect(
      notificationText(
        { type: 'team_assigned', title: 'Ravi', body: 'x', actor_user_id: 'u1' },
        { actor: 'Priya', contact: 'Pooja' },
        t
      )
    ).toEqual({
      title: 'teamAssignedTitle',
      body: 'teamAssignedBody(actor=Priya,contact=Pooja,assignee=Ravi)',
    });
  });

  it('says an automatic assignment was automatic', () => {
    expect(
      notificationText(
        { type: 'team_assigned', title: 'Ravi', body: 'x' },
        { contact: 'Pooja' },
        t
      ).body
    ).toBe('teamAssignedAutoBody(contact=Pooja,assignee=Ravi)');
  });

  it('tells an agent their conversation moved, or was unassigned', () => {
    expect(
      notificationText(
        { type: 'conversation_unassigned', title: 'Sana', body: 'x' },
        { actor: 'Priya', contact: 'Pooja' },
        t
      ).body
    ).toBe('unassignedBody(actor=Priya,contact=Pooja,assignee=Sana)');
    expect(
      notificationText(
        { type: 'conversation_unassigned', title: '', body: 'x' },
        { actor: 'Priya', contact: 'Pooja' },
        t
      ).body
    ).toBe('unassignedNobodyBody(actor=Priya,contact=Pooja)');
  });

  it('translates the status for admins', () => {
    expect(
      notificationText(
        { type: 'team_status_changed', title: 'closed', body: 'x' },
        { actor: 'Sana', contact: 'Pooja' },
        t
      )
    ).toEqual({
      title: 'statusChangedTitle',
      body: 'teamStatusChangedBody(actor=Sana,contact=Pooja,status=status.closed)',
    });
  });

  it('names the client and the week of a check-in', () => {
    expect(
      notificationText(
        {
          type: 'checkin_submitted',
          title: 'Pooja Iyer',
          body: 'Pooja Iyer sent their week 3 check-in',
        },
        {},
        t
      )
    ).toEqual({
      title: 'checkinTitle',
      body: 'checkinBody(client=Pooja Iyer,week=3)',
    });
  });
});

describe('notificationHref', () => {
  it('opens the conversation, the check-ins, or the list', () => {
    expect(
      notificationHref({ type: 'team_assigned', conversation_id: 'c1' })
    ).toBe('/inbox?c=c1');
    expect(
      notificationHref({ type: 'checkin_submitted', conversation_id: undefined })
    ).toBe('/check-ins');
    expect(notificationHref({ type: 'new_message' })).toBe('/notifications');
  });
});
