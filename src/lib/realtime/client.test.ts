import { describe, expect, it, vi } from 'vitest';

vi.mock('./supabase-transport', () => ({ supabaseTransport: { subscribe: vi.fn() } }));

import { eventsDomainsFromEnv, httpDomainFromRealtime } from './client';

describe('events domains', () => {
  it('derives the HTTP domain from the default realtime domain', () => {
    expect(
      httpDomainFromRealtime(
        '7zvr.appsync-realtime-api.ap-south-1.amazonaws.com'
      )
    ).toBe('7zvr.appsync-api.ap-south-1.amazonaws.com');
    expect(httpDomainFromRealtime('rt.example.com')).toBeNull();
  });

  it('is unconfigured without a realtime domain', () => {
    expect(eventsDomainsFromEnv({})).toBeNull();
    expect(eventsDomainsFromEnv({ realtimeDomain: '  ' })).toBeNull();
  });

  it('prefers an explicit HTTP domain', () => {
    expect(
      eventsDomainsFromEnv({
        realtimeDomain: 'rt.example.com',
        httpDomain: 'api.example.com',
      })
    ).toEqual({ realtimeDomain: 'rt.example.com', httpDomain: 'api.example.com' });
  });

  it('needs an explicit HTTP domain for a custom realtime domain', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(eventsDomainsFromEnv({ realtimeDomain: 'rt.example.com' })).toBeNull();
  });
});
