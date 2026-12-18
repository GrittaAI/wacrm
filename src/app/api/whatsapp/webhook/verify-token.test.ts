import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({ configSelects: 0 }))

vi.mock('next/server', () => ({
  after: () => {},
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}))

vi.mock('@/lib/data/server', () => ({
  createSystemDataClient: () => ({
    from: () => ({
      select: () => {
        h.configSelects++
        return Promise.resolve({ data: [], error: null })
      },
    }),
  }),
}))

vi.mock('@/lib/whatsapp/inbound/process-webhook', () => ({
  processWebhook: vi.fn(),
}))

import { GET } from './route'

function handshake(token: string) {
  return new Request(
    `https://crm.example.com/api/whatsapp/webhook?hub.mode=subscribe&hub.challenge=12345&hub.verify_token=${encodeURIComponent(token)}`,
  )
}

describe('webhook GET: app-level verify token', () => {
  const original = process.env.META_WEBHOOK_VERIFY_TOKEN

  beforeEach(() => {
    h.configSelects = 0
  })
  afterEach(() => {
    if (original === undefined) delete process.env.META_WEBHOOK_VERIFY_TOKEN
    else process.env.META_WEBHOOK_VERIFY_TOKEN = original
  })

  it('answers the challenge when the token matches META_WEBHOOK_VERIFY_TOKEN', async () => {
    process.env.META_WEBHOOK_VERIFY_TOKEN = 'app-level-token'
    const res = (await GET(handshake('app-level-token'))) as Response
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('12345')
    expect(h.configSelects).toBe(0)
  })

  it('falls through to per-account tokens when the app token does not match', async () => {
    process.env.META_WEBHOOK_VERIFY_TOKEN = 'app-level-token'
    const res = (await GET(handshake('something-else'))) as unknown as {
      status: number
    }
    expect(res.status).toBe(403)
    expect(h.configSelects).toBe(1)
  })

  it('ignores the app-level path when the env var is unset', async () => {
    delete process.env.META_WEBHOOK_VERIFY_TOKEN
    const res = (await GET(handshake('app-level-token'))) as unknown as {
      status: number
    }
    expect(res.status).toBe(403)
    expect(h.configSelects).toBe(1)
  })
})
