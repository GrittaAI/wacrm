import { describe, expect, it } from 'vitest'

import { activityCsv, changeList, type ActivityEntry } from './activity'

const entry = (over: Partial<ActivityEntry> = {}): ActivityEntry => ({
  id: 1,
  occurred_at: '2026-12-23T05:00:00Z',
  actor_user_id: 'u1',
  actor_name: 'Priya',
  actor_role: 'agent',
  action: 'update',
  category: 'contacts',
  record_table: 'contacts',
  record_id: 'c1',
  record_label: 'Ravi',
  changes: { name: ['Ravi', 'Ravi K'] },
  ip: '1.2.3.4',
  user_agent: 'Chrome',
  owner_only: false,
  ...over,
})

describe('activityCsv', () => {
  it('writes a header and one line per entry', () => {
    const csv = activityCsv([entry(), entry({ id: 2 })])
    const lines = csv.trim().split('\r\n')
    expect(lines).toHaveLength(3)
    expect(lines[0]).toContain('Who')
    expect(lines[1]).toContain('Priya')
  })

  it('neutralises spreadsheet formulas in what people typed', () => {
    const csv = activityCsv([entry({ record_label: '=HYPERLINK("http://x")', actor_name: '+cmd' })])
    expect(csv).not.toMatch(/,"?=HYPERLINK/)
    expect(csv).not.toMatch(/,"?\+cmd/)
  })

  it('names the system when no person did it', () => {
    const csv = activityCsv([entry({ actor_name: null, actor_user_id: null })])
    expect(csv).toContain('System')
  })
})

describe('changeList', () => {
  it('lists before and after for each field', () => {
    const list = changeList({ name: ['a', 'b'], stage: [null, 'Won'] })
    expect(list).toContainEqual(['name', 'a', 'b'])
    expect(list.find(([f]) => f === 'stage')?.[2]).toBe('Won')
  })

  it('handles an entry with no changes', () => {
    expect(changeList(null)).toEqual([])
  })
})
