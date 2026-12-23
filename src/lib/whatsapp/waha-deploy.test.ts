import { describe, expect, it } from 'vitest'

import { wahaDeploySettings, wahaSessionFor } from './waha-deploy'

describe('wahaDeploySettings', () => {
  it('is null when the site has no WhatsApp server', () => {
    expect(wahaDeploySettings({})).toBeNull()
    expect(wahaDeploySettings({ WAHA_BASE_URL: '  ' })).toBeNull()
  })

  it('reads the server and key from the deployment', () => {
    const s = wahaDeploySettings({ WAHA_BASE_URL: 'https://waha.example.com/', WAHA_API_KEY: ' k ' })
    expect(s?.apiKey).toBe('k')
    expect(s?.baseUrl.startsWith('https://waha.example.com')).toBe(true)
    expect(s?.baseUrl.endsWith('/')).toBe(false)
  })
})

describe('wahaSessionFor', () => {
  it('gives each account its own session name', () => {
    const a = wahaSessionFor('11111111-2222-3333-4444-555555555555', {})
    const b = wahaSessionFor('99999999-2222-3333-4444-555555555555', {})
    expect(a).toMatch(/^acct_[0-9a-f]{24}$/)
    expect(a).not.toBe(b)
  })

  it('uses a fixed session when the deployment sets one', () => {
    expect(wahaSessionFor('11111111-2222-3333-4444-555555555555', { WAHA_SESSION: 'default' })).toBe('default')
  })
})
