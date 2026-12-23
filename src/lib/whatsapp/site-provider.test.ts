import { afterEach, describe, expect, it, vi } from 'vitest'
import { cloudApiOffered, CLOUD_API_NOT_OFFERED_MESSAGE, OFFER_CLOUD_API_ON_QR_SITES } from './site-provider'

afterEach(() => vi.unstubAllEnvs())

describe('site provider switch', () => {
  it('is off in code: the chat site offers only Connect your WhatsApp', () => {
    expect(OFFER_CLOUD_API_ON_QR_SITES).toBe(false)
    vi.stubEnv('NEXT_PUBLIC_WAHA_ENABLED', 'true')
    expect(cloudApiOffered()).toBe(false)
  })

  it('keeps the Cloud API on sites without QR linking', () => {
    vi.stubEnv('NEXT_PUBLIC_WAHA_ENABLED', '')
    expect(cloudApiOffered()).toBe(true)
  })

  it('refuses in words that name no connector', () => {
    expect(CLOUD_API_NOT_OFFERED_MESSAGE).not.toMatch(/WAHA|self-hosted/i)
  })
})
