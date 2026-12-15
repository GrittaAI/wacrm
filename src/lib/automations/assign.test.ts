import { describe, expect, it, vi } from 'vitest'
import { pickAgent, resolveAssignee, type AgentLoad } from './assign'

const load = (userId: string, over: Partial<AgentLoad> = {}): AgentLoad => ({
  userId,
  open: 0,
  total: 0,
  lastAssignedAt: null,
  online: true,
  ...over,
})

describe('pickAgent', () => {
  it('least busy: fewest open chats wins', () => {
    expect(pickAgent('least_busy', [load('a', { open: 3 }), load('b', { open: 1 }), load('c', { open: 2 })], false)).toBe('b')
  })

  it('round robin: fewest chats overall wins, then whoever waited longest', () => {
    expect(pickAgent('round_robin', [load('a', { total: 5, open: 0 }), load('b', { total: 2, open: 2 })], false)).toBe('b')
    expect(
      pickAgent(
        'round_robin',
        [load('a', { total: 2, lastAssignedAt: '2026-12-02' }), load('b', { total: 2, lastAssignedAt: '2026-12-01' })],
        false
      )
    ).toBe('b')
  })

  it('prefers online agents, but falls back to everyone when nobody is online', () => {
    const team = [load('a', { open: 0, online: false }), load('b', { open: 4, online: true })]
    expect(pickAgent('least_busy', team, true)).toBe('b')
    expect(pickAgent('least_busy', team, false)).toBe('a')
    expect(pickAgent('least_busy', team.map((x) => ({ ...x, online: false })), true)).toBe('a')
  })

  it('returns null for an empty pool', () => {
    expect(pickAgent('least_busy', [], true)).toBeNull()
  })
})

function fakeDb(tables: Record<string, unknown[]>) {
  return {
    from: vi.fn((table: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        in: () => q,
        then: (resolve: (v: unknown) => void) => resolve({ data: tables[table] ?? [], error: null }),
      }
      return q
    }),
  }
}

describe('resolveAssignee', () => {
  const profiles = [
    { user_id: 'owner', account_role: 'owner' },
    { user_id: 'agent1', account_role: 'agent' },
    { user_id: 'viewer', account_role: 'viewer' },
  ]

  it('returns the configured agent for specific mode', async () => {
    expect(await resolveAssignee(fakeDb({ profiles }) as never, 'acc', { mode: 'specific', agent_id: 'agent1' })).toBe('agent1')
  })

  it('specific mode: returns null when the agent left the account or is now a viewer', async () => {
    expect(await resolveAssignee(fakeDb({ profiles }) as never, 'acc', { mode: 'specific', agent_id: 'gone' })).toBeNull()
    expect(await resolveAssignee(fakeDb({ profiles }) as never, 'acc', { mode: 'specific', agent_id: 'viewer' })).toBeNull()
  })

  it('specific mode: returns null when no agent is configured', async () => {
    expect(await resolveAssignee(fakeDb({ profiles }) as never, 'acc', { mode: 'specific', agent_id: '' })).toBeNull()
  })

  it('never picks viewers, and counts only open/pending chats for least busy', async () => {
    const db = fakeDb({
      profiles,
      conversations: [
        { assigned_agent_id: 'owner', status: 'open', updated_at: '2026-12-01' },
        { assigned_agent_id: 'agent1', status: 'closed', updated_at: '2026-12-01' },
        { assigned_agent_id: 'agent1', status: 'closed', updated_at: '2026-12-02' },
      ],
    })
    expect(await resolveAssignee(db as never, 'acc', { mode: 'least_busy' })).toBe('agent1')
    expect(await resolveAssignee(db as never, 'acc', { mode: 'round_robin' })).toBe('owner')
  })

  it('limits the pool to the chosen agents', async () => {
    const db = fakeDb({ profiles, conversations: [{ assigned_agent_id: 'owner', status: 'open', updated_at: 'x' }] })
    expect(await resolveAssignee(db as never, 'acc', { mode: 'least_busy', agent_ids: ['owner'] })).toBe('owner')
    expect(await resolveAssignee(db as never, 'acc', { mode: 'least_busy', agent_ids: ['viewer'] })).toBeNull()
  })

  it('uses presence when only_online is set', async () => {
    const now = Date.parse('2026-12-12T10:00:00Z')
    const db = fakeDb({
      profiles,
      conversations: [{ assigned_agent_id: 'owner', status: 'open', updated_at: 'x' }],
      member_presence: [{ user_id: 'owner', status: 'online', last_seen_at: '2026-12-12T09:59:50Z' }],
    })
    expect(await resolveAssignee(db as never, 'acc', { mode: 'least_busy', only_online: true }, now)).toBe('owner')
  })
})
