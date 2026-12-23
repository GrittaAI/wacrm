import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  role: 'owner' as string,
  rows: [] as Record<string, unknown>[],
  calls: [] as Array<[string, unknown[]]>,
  logged: [] as unknown[],
}))

vi.mock('@/lib/auth/account', () => {
  const chain: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'ilike', 'gte', 'lt', 'order']) {
    chain[m] = (...args: unknown[]) => {
      h.calls.push([m, args])
      return chain
    }
  }
  chain.limit = async (...args: unknown[]) => {
    h.calls.push(['limit', args])
    return { data: h.rows, error: null }
  }
  return {
    requireRole: async () => ({
      accountId: 'acc-1',
      userId: 'user-1',
      role: h.role,
      supabase: { from: () => chain },
    }),
    toErrorResponse: (err: unknown) => {
      throw err
    },
  }
})
vi.mock('@/lib/audit/log-event', () => ({
  logAuditEvent: async (e: unknown) => {
    h.logged.push(e)
  },
}))

import { GET } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

const row = {
  id: 7,
  occurred_at: '2026-12-23T05:00:00Z',
  actor_user_id: 'u1',
  actor_name: 'Priya',
  actor_role: 'agent',
  action: 'update',
  category: 'contacts',
  record_table: 'contacts',
  record_id: 'c1',
  record_label: 'Ravi',
  changes: null,
  ip: '1.2.3.4',
  user_agent: 'Chrome',
  owner_only: false,
}

beforeEach(() => {
  __resetRateLimitForTests()
  h.role = 'owner'
  h.rows = [row]
  h.calls = []
  h.logged = []
})

const get = (qs = '') => GET(new Request(`http://t/api/account/activity${qs}`))

describe('GET /api/account/activity', () => {
  it('shows the owner the device and address', async () => {
    const res = await get()
    const body = await res.json()
    expect(body.entries[0].ip).toBe('1.2.3.4')
    expect(body.can_export).toBe(true)
  })

  it('hides the device and address from admins', async () => {
    h.role = 'admin'
    const body = await (await get()).json()
    expect(body.entries[0].ip).toBeNull()
    expect(body.entries[0].user_agent).toBeNull()
    expect(body.can_export).toBe(false)
  })

  it('refuses the download to admins', async () => {
    h.role = 'admin'
    const res = await get('?format=csv')
    expect(res.status).toBe(403)
    // Logged as a refused attempt, not as a download.
    expect(h.logged).toEqual([expect.objectContaining({ action: 'access_denied', ownerOnly: true })])
  })

  it('logs the owner download', async () => {
    const res = await get('?format=csv')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/csv')
    expect(h.logged).toHaveLength(1)
  })

  it('rejects malformed filters', async () => {
    expect((await get('?actor=nope')).status).toBe(400)
    expect((await get('?category=DROP%20TABLE')).status).toBe(400)
    expect((await get('?from=yesterday')).status).toBe(400)
  })

  it('escapes wildcards in the record search', async () => {
    await get('?q=50%25_off')
    const ilike = h.calls.find(([m]) => m === 'ilike')
    expect(ilike?.[1][1]).toBe('%50\\%\\_off%')
  })
})
