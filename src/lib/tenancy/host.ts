import { isValidSlug } from './slug';

/**
 * Host header → tenant. Pure: no I/O, no Next.js imports, so the
 * routing rules are tested on their own (host.test.ts) and can be
 * composed into middleware/proxy or a server component alike.
 *
 *   crm.grittaai.com              root: the main app and login
 *   www.crm.grittaai.com          root
 *   <slug>.crm.grittaai.com       tenant <slug>
 *   localhost:3000                root (dev)
 *   <slug>.localhost:3000         tenant <slug> (dev)
 *   *.amplifyapp.com              root: Amplify branch / PR previews
 *                                 have no wildcard subdomains
 *   anything else                 unknown (self-hosted custom domain,
 *                                 bare IP, malformed or nested label)
 *
 * Resolving a slug says nothing about access: the caller must still
 * check that the signed-in user belongs to that account
 * (see ./access.ts).
 */

export const DEFAULT_ROOT_DOMAIN = 'crm.grittaai.com';

export type HostTenant =
  { kind: 'root' } | { kind: 'tenant'; slug: string } | { kind: 'unknown' };

export interface ResolveHostOptions {
  /** Production apex of the CRM. Default `crm.grittaai.com`. */
  rootDomain?: string;
}

const ROOT: HostTenant = { kind: 'root' };
const UNKNOWN: HostTenant = { kind: 'unknown' };

/** Lower-case hostname without port or trailing dot, or null. */
export function normalizeHost(raw: string | null | undefined): string | null {
  if (!raw) return null;
  // x-forwarded-host may carry a proxy chain: the first is the client's.
  let host = raw.split(',')[0].trim().toLowerCase();
  if (!host) return null;
  if (host.startsWith('[')) {
    // IPv6 literal, possibly with a port: [::1]:3000
    const end = host.indexOf(']');
    return end > 0 ? host.slice(0, end + 1) : null;
  }
  host = host.replace(/:\d+$/, '').replace(/\.$/, '');
  if (!/^[a-z0-9.-]+$/.test(host) || host.includes('..')) return null;
  return host;
}

function subdomainOf(host: string, apex: string): string | null {
  if (!host.endsWith(`.${apex}`)) return null;
  return host.slice(0, -(apex.length + 1));
}

function tenantFromLabel(label: string): HostTenant {
  if (label === 'www') return ROOT;
  // Nested labels (a.b.crm…) and non-slugs never map to an account.
  if (label.includes('.') || !isValidSlug(label)) return UNKNOWN;
  return { kind: 'tenant', slug: label };
}

export function resolveHostTenant(
  rawHost: string | null | undefined,
  opts: ResolveHostOptions = {}
): HostTenant {
  const host = normalizeHost(rawHost);
  if (!host) return UNKNOWN;
  const apex = (normalizeHost(opts.rootDomain) ?? DEFAULT_ROOT_DOMAIN).replace(
    /^www\./,
    ''
  );

  if (host === apex) return ROOT;
  const sub = subdomainOf(host, apex);
  if (sub !== null) return tenantFromLabel(sub);

  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') {
    return ROOT;
  }
  const local = subdomainOf(host, 'localhost');
  if (local !== null) return tenantFromLabel(local);

  // <branch>.<appId>.amplifyapp.com — previews serve the root app.
  if (/^[a-z0-9-]+\.[a-z0-9]+\.amplifyapp\.com$/.test(host)) return ROOT;

  return UNKNOWN;
}

/**
 * The host to read from request headers. Behind Amplify/CloudFront the
 * original host arrives as x-forwarded-host; Host may be the origin's.
 */
export function hostFromHeaders(headers: {
  get(name: string): string | null;
}): string | null {
  return headers.get('x-forwarded-host') || headers.get('host');
}

/** `https://<slug>.<root>` for links and redirects. */
export function tenantOrigin(
  slug: string,
  opts: ResolveHostOptions & { protocol?: 'https' | 'http'; port?: number } = {}
): string {
  const apex = normalizeHost(opts.rootDomain) ?? DEFAULT_ROOT_DOMAIN;
  const port = opts.port ? `:${opts.port}` : '';
  return `${opts.protocol ?? 'https'}://${slug}.${apex}${port}`;
}
