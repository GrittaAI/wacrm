import { describe, expect, it, vi } from 'vitest'
import {
  assignHandoffConversation,
  autoAssignConversation,
  chooseAutoAssignee,
  matchCountryRule,
  normalizeAutoAssign,
} from './auto-assign'

const NOW = Date.parse('2026-12-20T12:00:00Z')
const LATER = '2026-12-21T12:00:00Z'
const EARLIER = '2026-12-19T12:00:00Z'

/** Minimal chainable fake of the data client, keyed by table. */
function fakeDb(tables: Record<string, unknown>, updated: unknown[] = [{ id: 'c1' }]) {
  const updates: unknown[] = []
  const db = {
    updates,
    from: vi.fn((table: string) => {
      let isUpdate = false
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        in: () => q,
        is: () => q,
        update: (v: unknown) => {
          isUpdate = true
          updates.push(v)
          return q
        },
        maybeSingle: () => Promise.resolve({ data: tables[table] ?? null, error: null }),
        then: (resolve: (v: unknown) => void) =>
          resolve({ data: isUpdate ? updated : (tables[table] ?? []), error: null }),
      }
      return q
    }),
  }
  return db
}

const team = [
  { user_id: 'owner', account_role: 'owner', out_of_office_until: null },
  { user_id: 'in1', account_role: 'agent', out_of_office_until: null },
  { user_id: 'in2', account_role: 'agent', out_of_office_until: EARLIER },
  { user_id: 'ae1', account_role: 'agent', out_of_office_until: LATER },
  { user_id: 'viewer', account_role: 'viewer', out_of_office_until: null },
]

describe('normalizeAutoAssign', () => {
  it('defaults to off and drops broken rules', () => {
    expect(normalizeAutoAssign({}).enabled).toBe(false)
    const s = normalizeAutoAssign({
      enabled: true,
      mode: 'nonsense',
      country_rules: [
        { codes: ['+91', '91'], agent_ids: ['a'] },
        { codes: [], agent_ids: ['a'] },
        { codes: ['971'], agent_ids: [] },
      ],
    })
    expect(s.mode).toBe('round_robin')
    expect(s.country_rules).toEqual([{ codes: ['91'], agent_ids: ['a'] }])
  })
})

describe('matchCountryRule', () => {
  const rules = [
    { codes: ['1'], agent_ids: ['us'] },
    { codes: ['1876'], agent_ids: ['jm'] },
    { codes: ['91'], agent_ids: ['in'] },
  ]
  it('takes the longest matching code', () => {
    expect(matchCountryRule('18765551234', rules)?.agent_ids).toEqual(['jm'])
    expect(matchCountryRule('+1 415 555 0123', rules)?.agent_ids).toEqual(['us'])
    expect(matchCountryRule('919876543210', rules)?.agent_ids).toEqual(['in'])
    expect(matchCountryRule('447700900000', rules)).toBeNull()
    expect(matchCountryRule(null, rules)).toBeNull()
  })
})

describe('chooseAutoAssignee', () => {
  const base = normalizeAutoAssign({ enabled: true })

  it('never picks viewers or members who are out of office', async () => {
    const db = fakeDb({ profiles: team, conversations: [] })
    const settings = { ...base, agent_ids: ['ae1', 'viewer'] }
    // Whole explicit pool unavailable → nobody.
    expect(await chooseAutoAssignee(db as never, 'acc', settings, '91', NOW)).toBeNull()
  })

  it('treats an out-of-office time in the past as back', async () => {
    const db = fakeDb({ profiles: team, conversations: [] })
    const settings = { ...base, agent_ids: ['in2', 'ae1'] }
    expect(await chooseAutoAssignee(db as never, 'acc', settings, '91', NOW)).toBe('in2')
  })

  it('uses the country rule, falling back to the pool when its agents are away', async () => {
    const db = fakeDb({
      profiles: team,
      conversations: [{ assigned_agent_id: 'owner', status: 'open', updated_at: EARLIER }],
    })
    const rules = [
      { codes: ['91'], agent_ids: ['in1'] },
      { codes: ['971'], agent_ids: ['ae1'] },
    ]
    const settings = { ...base, country_rules: rules }
    expect(await chooseAutoAssignee(db as never, 'acc', settings, '919800000000', NOW)).toBe('in1')
    // UAE agent is out of office → general pool (everyone available).
    const picked = await chooseAutoAssignee(db as never, 'acc', settings, '971500000000', NOW)
    expect(['in1', 'in2']).toContain(picked)
  })

  it('round robin hands the chat to whoever has had fewest', async () => {
    const db = fakeDb({
      profiles: team,
      conversations: [
        { assigned_agent_id: 'owner', status: 'closed', updated_at: EARLIER },
        { assigned_agent_id: 'in1', status: 'closed', updated_at: EARLIER },
      ],
    })
    expect(await chooseAutoAssignee(db as never, 'acc', base, null, NOW)).toBe('in2')
  })
})

describe('autoAssignConversation', () => {
  it('does nothing when rules are off or the chat already has an agent', async () => {
    const off = fakeDb({ accounts: { auto_assign: {} }, profiles: team })
    expect(await autoAssignConversation(off as never, 'acc', { id: 'c1' }, '91', NOW)).toBeNull()
    expect(off.updates).toHaveLength(0)

    const on = fakeDb({ accounts: { auto_assign: { enabled: true } }, profiles: team })
    expect(
      await autoAssignConversation(on as never, 'acc', { id: 'c1', assigned_agent_id: 'x' }, '91', NOW)
    ).toBeNull()
    expect(on.updates).toHaveLength(0)
  })

  it('assigns when on, and reports nothing if someone else got there first', async () => {
    const db = fakeDb({ accounts: { auto_assign: { enabled: true } }, profiles: team, conversations: [] })
    const conv: { id: string; assigned_agent_id?: string | null } = { id: 'c1', assigned_agent_id: null }
    const agent = await autoAssignConversation(db as never, 'acc', conv, '91', NOW)
    expect(agent).toBeTruthy()
    expect(conv.assigned_agent_id).toBe(agent)
    expect(db.updates).toEqual([{ assigned_agent_id: agent }])

    const raced = fakeDb({ accounts: { auto_assign: { enabled: true } }, profiles: team, conversations: [] }, [])
    expect(await autoAssignConversation(raced as never, 'acc', { id: 'c1' }, '91', NOW)).toBeNull()
  })
})

describe('assignHandoffConversation', () => {
  it('routes a handed-off chat even when auto-assign is off for new chats', async () => {
    const db = fakeDb({ accounts: { auto_assign: {} }, contacts: { phone: '919800000001' }, profiles: team, conversations: [] })
    const agent = await assignHandoffConversation(db as never, 'acc', 'c1', 'ct1', NOW)
    expect(['owner', 'in1', 'in2']).toContain(agent)
    expect(db.updates).toEqual([{ assigned_agent_id: agent }])
  })

  it('follows the country rules and the pool', async () => {
    const db = fakeDb({
      accounts: { auto_assign: { enabled: true, agent_ids: ['in1'], country_rules: [{ codes: ['971'], agent_ids: ['in2'] }] } },
      contacts: { phone: '971501234567' },
      profiles: team,
      conversations: [],
    })
    expect(await assignHandoffConversation(db as never, 'acc', 'c1', 'ct1', NOW)).toBe('in2')
  })

  it('reports nothing when the chat already has an owner', async () => {
    const db = fakeDb({ accounts: { auto_assign: {} }, contacts: { phone: '91' }, profiles: team, conversations: [] }, [])
    expect(await assignHandoffConversation(db as never, 'acc', 'c1', 'ct1', NOW)).toBeNull()
  })

  it('never throws', async () => {
    const db = { from: () => { throw new Error('boom') } }
    expect(await assignHandoffConversation(db as never, 'acc', 'c1', 'ct1', NOW)).toBeNull()
  })
})
