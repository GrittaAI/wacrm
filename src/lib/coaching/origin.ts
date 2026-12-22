/**
 * The address check-in links are built on. NEXT_PUBLIC_SITE_URL wins;
 * otherwise the host the request came in on (the proxy's forwarded host
 * first), limited to ALLOWED_INVITE_HOSTS when that is set.
 */
export function appOrigin(request: Request): string {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  const allow = process.env.ALLOWED_INVITE_HOSTS?.split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const ok = (host: string) => !allow?.length || allow.includes(host.toLowerCase());
  const fwdHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const fwdProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  if (fwdHost && ok(fwdHost)) return `${fwdProto || 'https'}://${fwdHost}`;
  const url = new URL(request.url);
  const host = request.headers.get('host')?.trim() || url.host;
  if (host && ok(host)) return `${url.protocol}//${host}`;
  return url.origin;
}
