/**
 * One written form per IP address, so two headers that name the same
 * address in different spellings compare equal and count in one bucket
 * (lead source round 5; DECISIONS.md 2026-12-25). Pure, no Node
 * modules, so it runs wherever the rate limiter does.
 *
 *  - trimmed, lower case;
 *  - IPv6 brackets, a zone ("%eth0") and a port taken off, as the
 *    header's format has them (`withPort`: the value always ends in
 *    ":port", as CloudFront-Viewer-Address does, IPv6 without brackets);
 *  - "::ffff:a.b.c.d" (and its hex spelling "::ffff:c633:6407") is the
 *    IPv4 address a.b.c.d;
 *  - IPv6 in its canonical short form (RFC 5952: no leading zeros, the
 *    longest run of two or more zero groups as "::", the first on a tie);
 *  - IPv4 as four plain numbers 0-255 (no leading zeros, which some
 *    parsers read as octal).
 *
 * Anything that isn't an address gives null.
 */
export function canonicalIp(raw: string | null | undefined, opts: { withPort?: boolean } = {}): string | null {
  if (typeof raw !== 'string') return null;
  let s = raw.trim().toLowerCase();
  if (!s || s.length > 100) return null;

  const bracket = /^\[([^\]]+)\](?::(\d{1,5}))?$/.exec(s);
  if (bracket) {
    s = bracket[1];
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(s)) {
    // IPv4 with a port.
    s = s.slice(0, s.lastIndexOf(':'));
  } else if (opts.withPort) {
    // "ip:port" with IPv6 unbracketed: the port is after the last colon.
    const at = s.lastIndexOf(':');
    if (at <= 0 || !/^\d{1,5}$/.test(s.slice(at + 1))) return null;
    s = s.slice(0, at);
  }

  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);

  const v4 = parseIpv4(s);
  if (v4) return v4.join('.');
  const groups = parseIpv6(s);
  if (!groups) return null;
  // IPv4-mapped (::ffff:0:0/96): the IPv4 address itself.
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff].join('.');
  }
  return formatIpv6(groups);
}

/** Which family an address (as canonicalIp writes it) is, or null. */
export function ipFamily(ip: string | null | undefined): 'ipv4' | 'ipv6' | null {
  if (!ip) return null;
  if (parseIpv4(ip)) return 'ipv4';
  return parseIpv6(ip) ? 'ipv6' : null;
}

function parseIpv4(s: string): number[] | null {
  const parts = s.split('.');
  if (parts.length !== 4) return null;
  const out: number[] = [];
  for (const p of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    out.push(n);
  }
  return out;
}

function parseIpv6(s: string): number[] | null {
  if (!s.includes(':') || !/^[0-9a-f:.]+$/.test(s)) return null;
  // A dotted IPv4 tail ("::ffff:1.2.3.4") stands for the last two groups.
  let tail: number[] = [];
  const lastColon = s.lastIndexOf(':');
  const last = s.slice(lastColon + 1);
  if (last.includes('.')) {
    const v4 = parseIpv4(last);
    if (!v4) return null;
    tail = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    s = s.slice(0, lastColon + 1) + '0:0';
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const read = (part: string): number[] | null => {
    if (part === '') return [];
    const out: number[] = [];
    for (const g of part.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const head = read(halves[0]);
  if (!head) return null;
  let groups: number[];
  if (halves.length === 2) {
    const rest = read(halves[1]);
    if (!rest) return null;
    const missing = 8 - head.length - rest.length;
    // "::" stands for at least one group.
    if (missing < 1) return null;
    groups = [...head, ...Array<number>(missing).fill(0), ...rest];
  } else {
    if (head.length !== 8) return null;
    groups = head;
  }
  if (tail.length) groups.splice(6, 2, ...tail);
  return groups;
}

function formatIpv6(groups: number[]): string {
  // The longest run of two or more zero groups (the first on a tie).
  let bestAt = -1;
  let bestLen = 1;
  for (let i = 0; i < 8; ) {
    if (groups[i] !== 0) {
      i += 1;
      continue;
    }
    let j = i;
    while (j < 8 && groups[j] === 0) j += 1;
    if (j - i > bestLen) {
      bestAt = i;
      bestLen = j - i;
    }
    i = j;
  }
  const hex = groups.map((g) => g.toString(16));
  if (bestAt < 0) return hex.join(':');
  return `${hex.slice(0, bestAt).join(':')}::${hex.slice(bestAt + bestLen).join(':')}`;
}
