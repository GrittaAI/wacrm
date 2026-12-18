import { describe, expect, it } from 'vitest';

import {
  hostFromHeaders,
  normalizeHost,
  resolveHostTenant,
  tenantOrigin,
} from './host';

const tenant = (slug: string) => ({ kind: 'tenant', slug });
const ROOT = { kind: 'root' };
const UNKNOWN = { kind: 'unknown' };

describe('resolveHostTenant', () => {
  describe('production', () => {
    it.each([
      ['crm.grittaai.com', ROOT],
      ['CRM.GrittaAI.com', ROOT],
      ['crm.grittaai.com:443', ROOT],
      ['crm.grittaai.com.', ROOT],
      ['www.crm.grittaai.com', ROOT],
      ['coach-raj.crm.grittaai.com', tenant('coach-raj')],
      ['Coach-Raj.CRM.grittaai.com', tenant('coach-raj')],
      ['fit4life.crm.grittaai.com:443', tenant('fit4life')],
      ['fit4life.crm.grittaai.com.', tenant('fit4life')],
    ])('%s', (host, expected) => {
      expect(resolveHostTenant(host)).toEqual(expected);
    });

    it.each([
      'admin.crm.grittaai.com', // reserved
      'api.crm.grittaai.com',
      'a.b.crm.grittaai.com', // nested
      'ab.crm.grittaai.com', // too short
      'xn--80ak6aa92e.crm.grittaai.com', // punycode
      'bad_slug.crm.grittaai.com',
      '-x-.crm.grittaai.com',
      '.crm.grittaai.com',
      'grittaai.com', // the apex of the company site, not the CRM
      'evilcrm.grittaai.com', // suffix without the dot
      'coach-raj.crm.grittaai.com.evil.test',
      'crm.grittaai.com.evil.test',
    ])('%s is unknown', (host) => {
      expect(resolveHostTenant(host)).toEqual(UNKNOWN);
    });
  });

  describe('local development', () => {
    it.each([
      ['localhost:3000', ROOT],
      ['localhost', ROOT],
      ['127.0.0.1:3000', ROOT],
      ['[::1]:3000', ROOT],
      ['coach-raj.localhost:3000', tenant('coach-raj')],
      ['coach-raj.localhost', tenant('coach-raj')],
    ])('%s', (host, expected) => {
      expect(resolveHostTenant(host)).toEqual(expected);
    });

    it.each(['www.localhost:3000'])('%s is root', (host) => {
      expect(resolveHostTenant(host)).toEqual(ROOT);
    });

    it.each([
      'a.b.localhost:3000',
      'admin.localhost:3000',
      '192.168.1.20:3000',
    ])('%s is unknown', (host) => {
      expect(resolveHostTenant(host)).toEqual(UNKNOWN);
    });
  });

  describe('Amplify previews', () => {
    it.each([
      'main.d1a2b3c4d5e6f7.amplifyapp.com',
      'pr-42.d1a2b3c4d5e6f7.amplifyapp.com',
      'feat-coach-os.d1a2b3c4d5e6f7.amplifyapp.com',
    ])('%s serves the root app', (host) => {
      expect(resolveHostTenant(host)).toEqual(ROOT);
    });

    it.each([
      'd1a2b3c4d5e6f7.amplifyapp.com',
      'x.main.d1a2b3c4d5e6f7.amplifyapp.com',
      'main.d1a2b3c4d5e6f7.amplifyapp.com.evil.test',
    ])('%s is unknown', (host) => {
      expect(resolveHostTenant(host)).toEqual(UNKNOWN);
    });
  });

  describe('custom root domain', () => {
    const opts = { rootDomain: 'crm.example.org' };

    it('resolves against the configured apex', () => {
      expect(resolveHostTenant('crm.example.org', opts)).toEqual(ROOT);
      expect(resolveHostTenant('coach-raj.crm.example.org', opts)).toEqual(
        tenant('coach-raj')
      );
      expect(resolveHostTenant('coach-raj.crm.grittaai.com', opts)).toEqual(
        UNKNOWN
      );
    });

    it('tolerates a configured www. prefix, case and port', () => {
      expect(
        resolveHostTenant('coach-raj.crm.example.org', {
          rootDomain: 'WWW.crm.example.org:443',
        })
      ).toEqual(tenant('coach-raj'));
    });

    it('falls back to the default when the setting is garbage', () => {
      expect(
        resolveHostTenant('coach-raj.crm.grittaai.com', { rootDomain: ' ' })
      ).toEqual(tenant('coach-raj'));
    });
  });

  describe('malformed input', () => {
    it.each([
      null,
      undefined,
      '',
      '   ',
      'crm grittaai com',
      'a..crm.grittaai.com',
      'crm.grittaai.com/x',
      'user@crm.grittaai.com',
      '[::1',
    ])('%j is unknown', (host) => {
      expect(resolveHostTenant(host)).toEqual(UNKNOWN);
    });

    it('uses the first host of a forwarded chain', () => {
      expect(
        resolveHostTenant('coach-raj.crm.grittaai.com, internal.lb:8080')
      ).toEqual(tenant('coach-raj'));
    });
  });
});

describe('normalizeHost', () => {
  it('lower-cases and strips port and trailing dot', () => {
    expect(normalizeHost('Coach.CRM.grittaai.com.:8443')).toBe(
      'coach.crm.grittaai.com'
    );
  });
});

describe('hostFromHeaders', () => {
  const h = (entries: Record<string, string>) => ({
    get: (name: string) => entries[name] ?? null,
  });

  it('prefers x-forwarded-host', () => {
    expect(
      hostFromHeaders(
        h({ host: 'origin.internal', 'x-forwarded-host': 'a.crm.grittaai.com' })
      )
    ).toBe('a.crm.grittaai.com');
  });

  it('falls back to host', () => {
    expect(hostFromHeaders(h({ host: 'crm.grittaai.com' }))).toBe(
      'crm.grittaai.com'
    );
    expect(hostFromHeaders(h({}))).toBeNull();
  });
});

describe('tenantOrigin', () => {
  it('builds the coach URL', () => {
    expect(tenantOrigin('coach-raj')).toBe(
      'https://coach-raj.crm.grittaai.com'
    );
    expect(
      tenantOrigin('coach-raj', {
        rootDomain: 'localhost',
        protocol: 'http',
        port: 3000,
      })
    ).toBe('http://coach-raj.localhost:3000');
  });
});
