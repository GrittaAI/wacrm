import { describe, expect, it } from 'vitest';
import { anonymous, createCoach } from './session';

describe('the production build is up', () => {
  it('answers signed-out visitors and sends them to the login page', async () => {
    const res = await anonymous('/clients');
    expect([302, 303, 307, 308]).toContain(res.status);
    expect(res.headers.get('location')).toMatch(/\/login/);
  });

  it('signs a new coach in and opens the coaching pages', async () => {
    const coach = await createCoach('Asha Coach');
    const session = await (await coach.fetch('/api/auth/session')).json();
    expect(session.user).toMatchObject({ id: coach.id, email: coach.email });
    for (const page of ['/boards', '/clients', '/check-ins', '/settings']) {
      const res = await coach.fetch(page);
      expect(res.status, page).toBe(200);
    }
    // Enquiries and Pipelines became the Boards screen.
    for (const old of ['/enquiries', '/pipelines']) {
      const res = await coach.fetch(old);
      expect([307, 308], old).toContain(res.status);
      expect(new URL(res.headers.get('location')!, 'http://x').pathname, old).toBe('/boards');
    }
  });
});
