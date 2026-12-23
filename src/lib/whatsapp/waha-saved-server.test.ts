import { describe, expect, it } from 'vitest'

import {
  isSingleSessionRefusal,
  pickSavedWahaServer,
  pickSessionsTakenOn,
} from './waha-saved-server'

// Stand-in for decrypt: "enc:<key>" decrypts to <key>, anything else fails.
const dec = (s: string) => {
  if (!s.startsWith('enc:')) throw new Error('bad ciphertext')
  return s.slice(4)
}

const row = (o: Partial<{
  account_id: string
  waha_base_url: string | null
  waha_session: string | null
  access_token: string | null
  updated_at: string | null
}>) => ({
  account_id: 'a1',
  waha_base_url: 'https://waha.example.com',
  waha_session: 'default',
  access_token: 'enc:key-1',
  updated_at: '2026-12-01T00:00:00Z',
  ...o,
})

describe('pickSavedWahaServer', () => {
  it('is null with no saved rows', () => {
    expect(pickSavedWahaServer([], dec)).toBeNull()
  })

  it('reuses the one saved server and its key', () => {
    expect(pickSavedWahaServer([row({ waha_base_url: 'https://waha.example.com/' })], dec)).toEqual({
      baseUrl: 'https://waha.example.com',
      apiKey: 'key-1',
    })
  })

  it('takes the most recently saved key when several rows share the server', () => {
    const picked = pickSavedWahaServer(
      [
        row({ account_id: 'a1', access_token: 'enc:old', updated_at: '2026-11-01T00:00:00Z' }),
        row({ account_id: 'a2', access_token: 'enc:new', updated_at: '2026-12-20T00:00:00Z' }),
      ],
      dec
    )
    expect(picked?.apiKey).toBe('new')
  })

  it('uses none when rows name different servers', () => {
    expect(
      pickSavedWahaServer(
        [row({ account_id: 'a1' }), row({ account_id: 'a2', waha_base_url: 'https://other.example.com' })],
        dec
      )
    ).toBeNull()
  })

  it('ignores rows whose key this site cannot read, or that have none', () => {
    expect(pickSavedWahaServer([row({ access_token: 'garbage' })], dec)).toBeNull()
    expect(pickSavedWahaServer([row({ access_token: null })], dec)).toBeNull()
    expect(pickSavedWahaServer([row({ access_token: 'enc:   ' })], dec)).toBeNull()
    // An unreadable row on another server doesn't block the readable one.
    expect(
      pickSavedWahaServer(
        [row({}), row({ account_id: 'a2', waha_base_url: 'https://evil.example.com', access_token: 'x' })],
        dec
      )?.baseUrl
    ).toBe('https://waha.example.com')
  })

  it('ignores rows with an address that is not http(s)', () => {
    expect(pickSavedWahaServer([row({ waha_base_url: 'file:///etc/passwd' })], dec)).toBeNull()
  })
})

describe('pickSessionsTakenOn', () => {
  const rows = [
    row({ account_id: 'a1', waha_session: 'default' }),
    row({ account_id: 'a2', waha_session: 'acct_2', waha_base_url: 'https://waha.example.com/' }),
    row({ account_id: 'a3', waha_session: 'default', waha_base_url: 'https://other.example.com' }),
  ]

  it('lists sessions other accounts use on the same server', () => {
    expect([...pickSessionsTakenOn(rows, 'https://waha.example.com', 'new')].sort()).toEqual([
      'acct_2',
      'default',
    ])
  })

  it("leaves out the account's own session", () => {
    expect(pickSessionsTakenOn(rows, 'https://waha.example.com', 'a1').has('default')).toBe(false)
  })
})

describe('isSingleSessionRefusal', () => {
  it("spots WAHA Core's one-session refusal", () => {
    expect(
      isSingleSessionRefusal(
        "WAHA: WAHA Core support only 'default' session. If you want to run more then one WhatsApp account - please get WAHA PLUS version."
      )
    ).toBe(true)
    expect(isSingleSessionRefusal('WAHA: Session not found')).toBe(false)
  })
})
