import { describe, expect, it } from 'vitest'
import { checkCronAuth } from './auth'

const req = (headers: Record<string, string>) =>
  new Request('https://crm.example.com/api/automations/cron', { headers })

describe('checkCronAuth', () => {
  it('is unconfigured with no secret set', () => {
    expect(checkCronAuth(req({ 'x-cron-secret': 'x' }), {})).toBe('unconfigured')
  })

  it('accepts the x-cron-secret header', () => {
    const env = { AUTOMATION_CRON_SECRET: 's3cret' }
    expect(checkCronAuth(req({ 'x-cron-secret': 's3cret' }), env)).toBe('ok')
    expect(checkCronAuth(req({ 'x-cron-secret': 'wrong' }), env)).toBe('unauthorized')
  })

  it('accepts Vercel Cron Bearer auth with CRON_SECRET or AUTOMATION_CRON_SECRET', () => {
    expect(
      checkCronAuth(req({ authorization: 'Bearer abc' }), { CRON_SECRET: 'abc' })
    ).toBe('ok')
    expect(
      checkCronAuth(req({ authorization: 'Bearer abc' }), { AUTOMATION_CRON_SECRET: 'abc' })
    ).toBe('ok')
    expect(
      checkCronAuth(req({ authorization: 'Bearer nope' }), { CRON_SECRET: 'abc' })
    ).toBe('unauthorized')
  })

  it('rejects a request with no secret', () => {
    expect(checkCronAuth(req({}), { CRON_SECRET: 'abc' })).toBe('unauthorized')
    expect(checkCronAuth(req({ authorization: 'Basic abc' }), { CRON_SECRET: 'abc' })).toBe(
      'unauthorized'
    )
  })
})
