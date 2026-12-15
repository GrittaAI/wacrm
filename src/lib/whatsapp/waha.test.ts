import crypto from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertWahaHostAllowed,
  chatIdFromWahaMessageId,
  extractWahaMessageId,
  guessWahaMimetype,
  normalizeWahaBaseUrl,
  phoneFromWahaChatId,
  toWahaChatId,
  upsertWahaSession,
  wahaSendText,
} from './waha-api'
import { verifyWahaWebhookSignature } from './webhook-signature'
import { channelForConfig, renderInteractiveAsText } from './channel'
import { ProviderUnsupportedError, isWahaRoutingKey, providerOf } from './provider'
import { matchInteractiveReply } from './inbound/waha-interactive'

vi.mock('./encryption', () => ({ decrypt: (v: string) => `dec(${v})` }))

afterEach(() => {
  vi.unstubAllGlobals()
})

function mockFetch(responses: Array<{ status?: number; body?: unknown }>) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fn = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    const r = responses.shift() ?? { status: 200, body: {} }
    return new Response(r.body === undefined ? '' : JSON.stringify(r.body), {
      status: r.status ?? 200,
      headers: { 'content-type': 'application/json' },
    })
  })
  vi.stubGlobal('fetch', fn)
  return calls
}

const conn = { baseUrl: 'http://waha:3000', apiKey: 'k', session: 'default' }

describe('waha-api ids', () => {
  it('converts between phones and chat ids', () => {
    expect(toWahaChatId('+91 98765-43210')).toBe('919876543210@c.us')
    expect(toWahaChatId('111@lid')).toBe('111@lid')
    expect(phoneFromWahaChatId('919876543210@c.us')).toBe('919876543210')
    expect(phoneFromWahaChatId('919876543210@s.whatsapp.net')).toBe('919876543210')
    expect(phoneFromWahaChatId('1203630@g.us')).toBeNull()
    expect(phoneFromWahaChatId('111@lid')).toBeNull()
  })

  it('reads the message id from each engine response shape', () => {
    expect(extractWahaMessageId({ id: 'true_1@c.us_A' })).toBe('true_1@c.us_A')
    expect(extractWahaMessageId({ id: { _serialized: 'true_1@c.us_B' } })).toBe('true_1@c.us_B')
    expect(extractWahaMessageId({ key: { id: 'C', remoteJid: '1@s.whatsapp.net', fromMe: true } })).toBe(
      'true_1@s.whatsapp.net_C'
    )
    expect(() => extractWahaMessageId({})).toThrow()
  })

  it('finds the chat inside a serialized message id', () => {
    expect(chatIdFromWahaMessageId('false_919876543210@c.us_3EB0')).toBe('919876543210@c.us')
    expect(chatIdFromWahaMessageId('wamid.HBgM')).toBeNull()
  })

  it('guesses a mimetype for remote files', () => {
    expect(guessWahaMimetype('image', 'https://x/a.PNG')).toBe('image/png')
    expect(guessWahaMimetype('document', 'https://x/r.pdf?sig=1')).toBe('application/pdf')
    expect(guessWahaMimetype('image', 'https://x/no-ext')).toBe('image/jpeg')
    expect(guessWahaMimetype('video', 'https://x/a.pdf')).toBe('video/mp4')
  })

  it('validates the base URL', () => {
    expect(normalizeWahaBaseUrl(' http://waha:3000/ ')).toBe('http://waha:3000')
    expect(() => normalizeWahaBaseUrl('ftp://waha')).toThrow()
    expect(() => normalizeWahaBaseUrl('not a url')).toThrow()
  })
})

describe('assertWahaHostAllowed', () => {
  const prod = { NODE_ENV: 'production' }

  it('always refuses link-local and cloud metadata addresses', () => {
    for (const env of [prod, { NODE_ENV: 'development' }]) {
      expect(() => assertWahaHostAllowed('http://169.254.169.254', env)).toThrow()
      expect(() => assertWahaHostAllowed('http://[::ffff:169.254.169.254]', env)).toThrow()
      expect(() => assertWahaHostAllowed('http://metadata.google.internal', env)).toThrow()
      expect(() => assertWahaHostAllowed('http://[fe80::1]:3000', env)).toThrow()
    }
  })

  it('refuses private addresses in production unless allowed', () => {
    for (const url of [
      'http://localhost:3100',
      'http://127.0.0.1:3000',
      'http://10.0.0.5',
      'http://172.20.1.1',
      'http://192.168.1.10',
      'http://[::1]:3000',
      'http://[fd00::1]',
    ]) {
      expect(() => assertWahaHostAllowed(url, prod)).toThrow()
      expect(() =>
        assertWahaHostAllowed(url, { ...prod, WAHA_ALLOW_PRIVATE_HOSTS: 'true' })
      ).not.toThrow()
      expect(() => assertWahaHostAllowed(url, { NODE_ENV: 'development' })).not.toThrow()
    }
  })

  it('allows public hosts and Docker service names', () => {
    expect(() => assertWahaHostAllowed('https://waha.example.com', prod)).not.toThrow()
    expect(() => assertWahaHostAllowed('http://waha:3000', prod)).not.toThrow()
    expect(() => assertWahaHostAllowed('http://172.32.0.1', prod)).not.toThrow()
  })

  it('enforces WAHA_ALLOWED_HOSTS when set', () => {
    const env = { ...prod, WAHA_ALLOWED_HOSTS: 'waha.example.com, waha2.example.com:8443' }
    expect(() => assertWahaHostAllowed('https://waha.example.com', env)).not.toThrow()
    expect(() => assertWahaHostAllowed('https://waha2.example.com:8443', env)).not.toThrow()
    expect(() => assertWahaHostAllowed('https://waha2.example.com', env)).toThrow()
    expect(() => assertWahaHostAllowed('https://evil.example.com', env)).toThrow()
  })
})

describe('waha-api requests', () => {
  it('sends text with the API key and reply id', async () => {
    const calls = mockFetch([{ status: 201, body: { id: 'true_919876543210@c.us_X' } }])
    const r = await wahaSendText({ ...conn, to: '919876543210', text: 'hi', replyTo: 'false_1@c.us_Q' })
    expect(r.messageId).toBe('true_919876543210@c.us_X')
    expect(calls[0].url).toBe('http://waha:3000/api/sendText')
    expect((calls[0].init.headers as Record<string, string>)['X-Api-Key']).toBe('k')
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      session: 'default',
      chatId: '919876543210@c.us',
      text: 'hi',
      reply_to: 'false_1@c.us_Q',
    })
  })

  it('surfaces WAHA error messages', async () => {
    mockFetch([{ status: 422, body: { error: 'Session status is not as expected' } }])
    await expect(wahaSendText({ ...conn, to: '1', text: 'x' })).rejects.toThrow(
      'Session status is not as expected'
    )
  })

  it('creates a missing session with our signed webhook', async () => {
    const calls = mockFetch([{ status: 404, body: { error: 'nope' } }, { status: 201, body: { name: 'default', status: 'STARTING' } }])
    await upsertWahaSession({ ...conn, webhookUrl: 'http://app/api/waha/webhook/k', hmacKey: 's' })
    expect(calls[1].url).toBe('http://waha:3000/api/sessions')
    const body = JSON.parse(calls[1].init.body as string)
    expect(body).toMatchObject({ name: 'default', start: true })
    expect(body.config.webhooks[0]).toMatchObject({ url: 'http://app/api/waha/webhook/k', hmac: { key: 's' } })
  })

  it('updates an existing session, keeping other webhooks, and starts it if stopped', async () => {
    const calls = mockFetch([
      {
        body: {
          name: 'default',
          status: 'STOPPED',
          config: {
            debug: true,
            webhooks: [
              { url: 'http://other/hook', events: ['message'] },
              { url: 'http://app/api/waha/webhook/k', events: ['message'] },
            ],
          },
        },
      },
      { body: { name: 'default', status: 'STOPPED' } },
      { status: 201, body: { name: 'default', status: 'STARTING' } },
    ])
    const r = await upsertWahaSession({ ...conn, webhookUrl: 'http://app/api/waha/webhook/k', hmacKey: 's' })
    expect(r.status).toBe('STARTING')
    const put = JSON.parse(calls[1].init.body as string)
    expect(calls[1].init.method).toBe('PUT')
    expect(put.config.debug).toBe(true)
    expect(put.config.webhooks.map((w: { url: string }) => w.url)).toEqual([
      'http://other/hook',
      'http://app/api/waha/webhook/k',
    ])
    expect(calls[2].url).toBe('http://waha:3000/api/sessions/default/start')
  })
})

describe('verifyWahaWebhookSignature', () => {
  const body = '{"event":"message"}'
  const sig = crypto.createHmac('sha512', 'secret').update(body).digest('hex')
  it('accepts the right HMAC-SHA512 and rejects everything else', () => {
    expect(verifyWahaWebhookSignature(body, sig, 'secret')).toBe(true)
    expect(verifyWahaWebhookSignature(body, sig.toUpperCase(), 'secret')).toBe(true)
    expect(verifyWahaWebhookSignature(body + ' ', sig, 'secret')).toBe(false)
    expect(verifyWahaWebhookSignature(body, sig, 'other')).toBe(false)
    expect(verifyWahaWebhookSignature(body, null, 'secret')).toBe(false)
    expect(verifyWahaWebhookSignature(body, sig, null)).toBe(false)
  })
})

describe('provider + channel', () => {
  it('defaults to meta', () => {
    expect(providerOf(null)).toBe('meta')
    expect(providerOf({ provider: 'waha' })).toBe('waha')
    expect(providerOf({ provider: 'weird' })).toBe('meta')
    expect(isWahaRoutingKey('waha_0123456789abcdef0123456789abcdef')).toBe(true)
    expect(isWahaRoutingKey('123456')).toBe(false)
  })

  const wahaConfig = {
    provider: 'waha',
    phone_number_id: 'waha_x',
    access_token: 'enc',
    waha_base_url: 'http://waha:3000',
    waha_session: 'default',
  }

  it('refuses templates on WAHA', async () => {
    const ch = channelForConfig(wahaConfig)
    expect(ch.provider).toBe('waha')
    expect(ch.supportsTemplates).toBe(false)
    await expect(ch.sendTemplate({ to: '1', templateName: 't' })).rejects.toBeInstanceOf(
      ProviderUnsupportedError
    )
  })

  it('sends interactive buttons on WAHA as a numbered text menu, with the decrypted key', async () => {
    const calls = mockFetch([{ status: 201, body: { id: 'true_9@c.us_M' } }])
    await channelForConfig(wahaConfig).sendInteractiveButtons({
      to: '919876543210',
      bodyText: 'Pick one',
      buttons: [
        { id: 'a', title: 'Yes' },
        { id: 'b', title: 'No' },
      ],
    })
    const sent = JSON.parse(calls[0].init.body as string)
    expect(sent.text).toContain('Pick one')
    expect(sent.text).toContain('1. Yes')
    expect(sent.text).toContain('2. No')
    expect((calls[0].init.headers as Record<string, string>)['X-Api-Key']).toBe('dec(enc)')
  })

  it('builds a Meta channel for meta rows', () => {
    const ch = channelForConfig({ provider: 'meta', phone_number_id: '123', access_token: 'enc' })
    expect(ch.provider).toBe('meta')
    expect(ch.supportsTemplates).toBe(true)
  })

  it('renders list rows with descriptions and a footer', () => {
    const text = renderInteractiveAsText({
      header: 'Menu',
      body: 'Choose',
      footer: 'Thanks',
      options: [{ title: 'Tea', description: 'hot' }, { title: 'Coffee' }],
    })
    expect(text).toBe('*Menu*\nChoose\n\n1. Tea — hot\n2. Coffee\n\n_Thanks_\n\nReply with the number of your choice.')
  })
})

describe('matchInteractiveReply', () => {
  const buttons = {
    kind: 'buttons' as const,
    body: 'b',
    buttons: [
      { id: 'yes', title: 'Yes' },
      { id: 'no', title: 'No' },
    ],
  }
  const list = {
    kind: 'list' as const,
    body: 'b',
    button_label: 'Open',
    sections: [
      { title: 'A', rows: [{ id: 'r1', title: 'Tea', description: 'hot' }] },
      { title: 'B', rows: [{ id: 'r2', title: 'Coffee' }] },
    ],
  }
  it('matches by number or title', () => {
    expect(matchInteractiveReply(buttons, '2')).toEqual({ type: 'button_reply', id: 'no', title: 'No', description: undefined })
    expect(matchInteractiveReply(buttons, ' yes ')?.id).toBe('yes')
    expect(matchInteractiveReply(buttons, '1.')?.id).toBe('yes')
    expect(matchInteractiveReply(list, '2')).toMatchObject({ type: 'list_reply', id: 'r2' })
  })
  it('returns null for anything else', () => {
    expect(matchInteractiveReply(buttons, '3')).toBeNull()
    expect(matchInteractiveReply(buttons, 'maybe')).toBeNull()
    expect(matchInteractiveReply(null, '1')).toBeNull()
  })
})
