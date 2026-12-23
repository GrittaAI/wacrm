import { describe, expect, it } from 'vitest'
import { connectorNeutral } from './connector-wording'

describe('connectorNeutral', () => {
  it('drops the connector, its plans and its settings from text a client can see', () => {
    const out = connectorNeutral(
      "WAHA: WAHA Core support only 'default' session. If you want to run more then one WhatsApp account - please get WAHA PLUS version."
    )
    expect(out).toBe(
      'This site can link only one WhatsApp number right now. Please contact support to link another number.'
    )
  })

  it('drops addresses and host names that carry the name', () => {
    const out = connectorNeutral(
      'Could not reach the WhatsApp server: getaddrinfo ENOTFOUND waha.grittaai.com (https://waha.grittaai.com/api/sessions)'
    )
    expect(out).not.toMatch(/waha/i)
    expect(out).not.toMatch(/grittaai/)
  })

  it('drops setting names and the long name', () => {
    expect(connectorNeutral('Check WAHA_API_KEY on the WhatsApp HTTP API server')).toBe(
      'Check a site setting on the WhatsApp connection server'
    )
  })

  it('maps the plans apart and hides routing keys', () => {
    expect(connectorNeutral('Needs WAHA Plus, not WAHA Core')).toBe('Needs a larger server plan, not the current server plan')
    expect(connectorNeutral('No route for waha_ab12cd')).toBe('No route for the connection')
  })

  it('leaves other text alone', () => {
    expect(connectorNeutral('Session not found')).toBe('Session not found')
  })
})
