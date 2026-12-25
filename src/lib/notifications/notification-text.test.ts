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

describe('notificationText: unassigned, deals and clients', () => {
  it('tells admins when nobody has the chat now', () => {
    expect(
      notificationText({ type: 'team_assigned', title: '', body: 'x', actor_user_id: 'u1' }, { actor: 'Asha', contact: 'Pooja' }, t)
    ).toEqual({ title: 'teamUnassignedTitle', body: 'teamUnassignedBody(actor=Asha,contact=Pooja)' });
  });

  it('tells the person given a deal, and the admins who got it', () => {
    expect(
      notificationText({ type: 'deal_assigned', title: 'Gold plan', body: '', actor_user_id: 'u1' }, { actor: 'Priya' }, t)
    ).toEqual({ title: 'dealAssignedTitle', body: 'dealAssignedBody(actor=Priya,item=Gold plan)' });
    expect(
      notificationText({ type: 'deal_assigned', title: 'Gold plan', body: 'Sana Agent', actor_user_id: 'u1' }, { actor: 'Priya' }, t)
    ).toEqual({ title: 'dealTeamAssignedTitle', body: 'dealTeamAssignedBody(actor=Priya,item=Gold plan,assignee=Sana Agent)' });
    // Taking it yourself doesn't repeat your name.
    expect(
      notificationText({ type: 'client_assigned', title: 'Neha', body: 'Asha Owner', actor_user_id: 'u1' }, { actor: 'Asha Owner' }, t)
    ).toEqual({ title: 'clientTeamAssignedTitle', body: 'clientTeamAssignedAutoBody(item=Neha,assignee=Asha Owner)' });
  });

  it('tells a coach about a new client, even with nobody acting', () => {
    expect(
      notificationText({ type: 'client_assigned', title: 'Pooja Iyer', body: '' }, {}, t)
    ).toEqual({ title: 'clientAssignedTitle', body: 'clientAssignedAutoBody(item=Pooja Iyer)' });
  });
});

describe('notificationText for a website lead (migration 080)', () => {
  it("names the contact and shows the start of their message, or a plain line when they wrote none", () => {
    expect(notificationText({ type: 'website_lead', title: 'Meera Iyer', body: 'Is the plan online?' }, {}, t)).toEqual({
      title: 'websiteLeadTitle(contact=Meera Iyer)',
      body: 'Is the plan online?',
    });
    expect(notificationText({ type: 'website_lead', title: 'Meera Iyer', body: '' }, {}, t)).toEqual({
      title: 'websiteLeadTitle(contact=Meera Iyer)',
      body: 'websiteLeadBody',
    });
  });

  it('round 4: the summary that stands in for a burst says how many more came in', () => {
    expect(notificationText({ type: 'website_lead_summary', title: '7', body: '' }, {}, t)).toEqual({
      title: 'websiteLeadsSummaryTitle(count=7)',
      body: 'websiteLeadsSummaryBody',
    });
    expect(notificationText({ type: 'website_lead_summary', title: 'junk', body: '' }, {}, t).title).toBe('websiteLeadsSummaryTitle(count=1)');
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
    expect(notificationHref({ type: 'deal_assigned' })).toBe('/boards');
    expect(notificationHref({ type: 'client_assigned' })).toBe('/clients');
    expect(notificationHref({ type: 'website_lead' })).toBe('/boards?source=website');
    expect(notificationHref({ type: 'website_lead_summary' })).toBe('/boards?source=website');
  });
});
