import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The WhatsApp link route, with the database, WAHA and auth stubbed.
const h = vi.hoisted(() => ({
  own: null as Record<string, unknown> | null,
  saved: [] as Record<string, unknown>[],
  upserts: [] as Array<{ baseUrl: string; apiKey: string; session: string }>,
  writes: [] as Record<string, unknown>[],
  upsertError: null as Error | null,
  onServer: null as { status: string } | null,
}))

vi.mock('@/lib/auth/account', () => {
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  const own = {
    select: () => own,
    eq: () => own,
    maybeSingle: async () => ({ data: h.own, error: null }),
    update: (r: Record<string, unknown>) => {
      h.writes.push(r)
      return { eq: async () => ({ error: null }) }
    },
    insert: async (r: Record<string, unknown>) => {
      h.writes.push(r)
      return { error: null }
    },
  }
  return {
    UnauthorizedError,
    ForbiddenError,
    getCurrentAccount: async () => ({}),
    requireRole: async () => ({
      accountId: 'acc-new',
      userId: 'user-1',
      role: 'owner',
      supabase: { from: () => own },
    }),
    toErrorResponse: (err: unknown) => {
      throw err
    },
  }
})

vi.mock('@/lib/data/server', () => {
  const q = {
    select: () => q,
    eq: () => q,
    not: async () => ({ data: h.saved, error: null }),
  }
  return { createSystemDataClient: () => ({ from: () => q }) }
})

vi.mock('@/lib/whatsapp/encryption', () => ({
  encrypt: (s: string) => `enc:${s}`,
  decrypt: (s: string) => {
    if (!s.startsWith('enc:')) throw new Error('bad')
    return s.slice(4)
  },
}))

vi.mock('@/lib/whatsapp/waha-api', async (orig) => {
  const real = await orig<typeof import('@/lib/whatsapp/waha-api')>()
  return {
    ...real,
    getWahaSession: async () => h.onServer,
    upsertWahaSession: async (a: { baseUrl: string; apiKey: string; session: string }) => {
      if (h.upsertError) throw h.upsertError
      h.upserts.push({ baseUrl: a.baseUrl, apiKey: a.apiKey, session: a.session })
      return {}
    },
  }
})

vi.mock('@/lib/whatsapp/waha-session', () => ({
  readWahaState: async () => ({ status: 'SCAN_QR_CODE', phone: null, pushName: null, qr: 'data:image/png;base64,AAAA' }),
  syncWahaStatus: async () => {},
  wahaConnectionFromConfig: () => ({}),
}))

import { GET, POST } from './route'
import { WahaApiError } from '@/lib/whatsapp/waha-api'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

const SAVED = {
  account_id: 'acc-first',
  waha_base_url: 'https://waha.example.com',
  waha_session: 'default',
  access_token: 'enc:the-saved-key',
  updated_at: '2026-12-01T00:00:00Z',
}

const post = () => POST(new Request('https://chat.example.com/api/whatsapp/waha', { method: 'POST' }))

beforeEach(() => {
  __resetRateLimitForTests()
  h.own = null
  h.saved = []
  h.upserts = []
  h.writes = []
  h.upsertError = null
  h.onServer = null
  vi.stubEnv('NEXT_PUBLIC_WAHA_ENABLED', 'true')
  vi.stubEnv('WAHA_BASE_URL', '')
  vi.stubEnv('WAHA_API_KEY', '')
  vi.stubEnv('WAHA_SESSION', '')
  vi.stubEnv('WAHA_ALLOWED_HOSTS', '')
})
afterEach(() => vi.unstubAllEnvs())

describe('linking with no WAHA server in the deploy settings', () => {
  it('reuses the server and key saved in the database, in a session of its own', async () => {
    h.saved = [SAVED]
    const res = await post()
    expect(res.status).toBe(200)
    expect(h.upserts).toHaveLength(1)
    expect(h.upserts[0].baseUrl).toBe('https://waha.example.com')
    expect(h.upserts[0].apiKey).toBe('the-saved-key')
    expect(h.upserts[0].session).toMatch(/^acct_/)
    expect(h.writes[0].waha_base_url).toBe('https://waha.example.com')
    expect(h.writes[0].access_token).toBe('enc:the-saved-key')
  })

  it('never sends the key to the browser', async () => {
    h.saved = [SAVED]
    const body = await (await post()).text()
    expect(body).not.toContain('the-saved-key')
    const g = await (await GET()).text()
    expect(g).not.toContain('the-saved-key')
    expect(JSON.parse(g).server_ready).toBe(true)
  })

  it('says the server is not set up when nothing is saved', async () => {
    const res = await post()
    expect(res.status).toBe(503)
    expect((await res.json()).code).toBe('waha_not_deployed')
    expect(JSON.parse(await (await GET()).text()).server_ready).toBe(false)
  })

  it('respects WAHA_ALLOWED_HOSTS', async () => {
    h.saved = [SAVED]
    vi.stubEnv('WAHA_ALLOWED_HOSTS', 'waha.grittaai.com')
    const res = await post()
    expect(res.status).toBe(503)
    expect(h.upserts).toHaveLength(0)
  })

  it("won't take over another account's session", async () => {
    h.saved = [SAVED]
    vi.stubEnv('WAHA_SESSION', 'default')
    const res = await post()
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('waha_server_full')
    expect(h.upserts).toHaveLength(0)
    expect(h.writes).toHaveLength(0)
  })

  it('leaves a pinned session with a linked phone alone, even with no saved row for it', async () => {
    h.saved = [SAVED]
    vi.stubEnv('WAHA_SESSION', 'shared')
    h.onServer = { status: 'WORKING' }
    const res = await post()
    expect(res.status).toBe(409)
    expect(h.upserts).toHaveLength(0)
    h.onServer = { status: 'SCAN_QR_CODE' }
    expect((await post()).status).toBe(200)
  })

  it("explains WAHA Core's one-number limit instead of failing", async () => {
    h.saved = [SAVED]
    h.upsertError = new WahaApiError(
      "WAHA: WAHA Core support only 'default' session. If you want to run more then one WhatsApp account - please get WAHA PLUS version.",
      422
    )
    const res = await post()
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('waha_server_full')
    expect(h.writes).toHaveLength(0)
  })

  it('stays off on a site without WAHA', async () => {
    h.saved = [SAVED]
    vi.stubEnv('NEXT_PUBLIC_WAHA_ENABLED', '')
    expect((await post()).status).toBe(403)
    expect(JSON.parse(await (await GET()).text()).server_ready).toBe(false)
  })
})

describe('deploy settings and existing links', () => {
  it('prefers the deploy settings over the saved server', async () => {
    h.saved = [SAVED]
    vi.stubEnv('WAHA_BASE_URL', 'https://deploy.example.com')
    vi.stubEnv('WAHA_API_KEY', 'deploy-key')
    expect((await post()).status).toBe(200)
    expect(h.upserts[0]).toMatchObject({ baseUrl: 'https://deploy.example.com', apiKey: 'deploy-key' })
  })

  it('an account already linked keeps its own server, key and session', async () => {
    h.own = { ...SAVED, account_id: 'acc-new', provider: 'waha', phone_number_id: 'waha_x', waha_webhook_secret: 'enc:h' }
    h.saved = [SAVED]
    expect((await post()).status).toBe(200)
    expect(h.upserts[0]).toEqual({ baseUrl: 'https://waha.example.com', apiKey: 'the-saved-key', session: 'default' })
  })
})
