import { beforeEach, describe, expect, it, vi } from 'vitest';

const DEAL = '11111111-1111-4111-8111-111111111111';
const s = vi.hoisted(() => ({
  role: 'agent', deal: null as unknown, assigned: null as string | null, updates: 0,
}));
vi.mock('@/lib/auth/account', async () => {
  const { NextResponse } = await import('next/server');
  const db = {
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq']) q[m] = () => q;
      // The chat as this caller may see it: agents only their own.
      q.maybeSingle = async () => ({
        data: table === 'deals' ? s.deal : s.role !== 'agent' || s.assigned === 'me' ? { id: 'conv' } : null,
      });
      return q;
    },
  };
  return {
    requireRole: async () => ({ supabase: db, accountId: 'acc', userId: 'me', role: s.role }),
    toErrorResponse: (e: unknown) => NextResponse.json({ error: String(e) }, { status: 500 }),
  };
});
vi.mock('@/lib/data/server', () => ({
  createSystemDataClient: () => ({
    from: () => ({
      update: (u: { assigned_agent_id: string }) => ({
        eq: () => ({
          is: async () => {
            s.updates++;
            if (s.assigned === null) s.assigned = u.assigned_agent_id;
            return { error: null };
          },
        }),
      }),
    }),
  }),
}));
const row = vi.hoisted(() => vi.fn(async () => ({ id: 'conv', created: true })));
vi.mock('@/lib/whatsapp/resolve-conversation', () => ({ findOrCreateConversationRow: row }));

import { POST } from './route';
const open = (dealId: unknown = DEAL) => POST(new Request('http://x', { method: 'POST', body: JSON.stringify({ dealId }) }));

beforeEach(() => {
  Object.assign(s, { role: 'agent', deal: { id: DEAL, contact_id: 'c1' }, assigned: null, updates: 0 });
  row.mockClear();
});

describe('POST /api/chats/open', () => {
  it('opens the chat of a lead who never wrote, and gives it to the agent', async () => {
    const res = await open();
    expect(await res.json()).toEqual({ conversationId: 'conv' });
    expect(s.assigned).toBe('me');
  });
  it("leaves a teammate's chat alone", async () => {
    s.assigned = 'other';
    expect((await open()).status).toBe(403);
    expect(s.assigned).toBe('other');
  });
  it('assigns nothing for an owner', async () => {
    s.role = 'owner';
    expect((await open()).status).toBe(200);
    expect(s.updates).toBe(0);
  });
  it('needs a card the caller can see, with a person on it', async () => {
    s.deal = null;
    expect((await open()).status).toBe(404);
    expect((await open('nope')).status).toBe(404);
    s.deal = { id: DEAL, contact_id: null };
    expect((await open()).status).toBe(422);
    expect(row).not.toHaveBeenCalled();
  });
});
