import { afterEach, describe, expect, it, vi } from 'vitest'
import { isWahaEnabled } from './waha-enabled'

describe('isWahaEnabled', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('is off when the variable is unset', () => {
    vi.stubEnv('NEXT_PUBLIC_WAHA_ENABLED', '')
    expect(isWahaEnabled()).toBe(false)
  })

  it('is on only for exactly "true"', () => {
    vi.stubEnv('NEXT_PUBLIC_WAHA_ENABLED', 'true')
    expect(isWahaEnabled()).toBe(true)
    vi.stubEnv('NEXT_PUBLIC_WAHA_ENABLED', '1')
    expect(isWahaEnabled()).toBe(false)
  })
})
