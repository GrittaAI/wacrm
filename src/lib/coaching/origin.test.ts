import { afterEach, describe, expect, it, vi } from 'vitest';
import { appOrigin } from './origin';

afterEach(() => vi.unstubAllEnvs());

describe('appOrigin', () => {
  it('prefers the configured site URL', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://crm.example.com/');
    expect(appOrigin(new Request('http://internal:3000/x'))).toBe('https://crm.example.com');
  });

  it('uses the proxy host, then the request host', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
    const viaProxy = new Request('http://internal:3000/x', {
      headers: { 'x-forwarded-host': 'chat.example.com', 'x-forwarded-proto': 'https' },
    });
    expect(appOrigin(viaProxy)).toBe('https://chat.example.com');
    expect(appOrigin(new Request('http://localhost:3000/x'))).toBe('http://localhost:3000');
  });

  it('ignores hosts outside the allow-list', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
    vi.stubEnv('ALLOWED_INVITE_HOSTS', 'crm.example.com');
    const spoofed = new Request('http://crm.example.com/x', {
      headers: { 'x-forwarded-host': 'evil.example' },
    });
    expect(appOrigin(spoofed)).toBe('http://crm.example.com');
  });
});
