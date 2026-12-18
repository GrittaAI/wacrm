import { createHash, createHmac, type Hash, type Hmac } from 'node:crypto';
import { defaultProvider } from '@aws-sdk/credential-provider-node';
import { SignatureV4 } from '@smithy/signature-v4';

/**
 * Server-side publishing to the AppSync Events API.
 *
 * Every browser subscribes to its own channels only, `/user/<sub>/<topic>`
 * (the `user` namespace's onSubscribe handler rejects anything else), so
 * the server addresses events to users, not to accounts. Account-wide
 * events are fanned out to each member, see `members.ts`.
 *
 * Requests go to `https://<EVENTS_HTTP_DOMAIN>/event`, signed with SigV4
 * for the `appsync` service using the default credential chain (the
 * Amplify SSR compute role in production, which has appsync:EventPublish).
 */

/** One event for one user. `payload` must be JSON-serialisable. */
export interface RealtimeEvent {
  /** Cognito `sub` of the recipient (== auth.users.id / profiles.user_id). */
  sub: string;
  /** Channel path under the user, e.g. `messages` or `inbox/typing`. */
  topic: string;
  payload: unknown;
}

export interface PublishResult {
  published: number;
  failed: number;
}

/** AppSync Events accepts at most 5 events per publish request. */
export const MAX_EVENTS_PER_REQUEST = 5;

const NAMESPACE = 'user';
const PUBLISH_TIMEOUT_MS = 5_000;
// AppSync channel segments: 1-50 alphanumerics or dashes.
const SEGMENT_RE = /^[A-Za-z0-9-]{1,50}$/;

/** `/user/<sub>/<topic>`, validated so a bad id can't address another channel. */
export function userChannel(sub: string, topic: string): string {
  const segments = [sub, ...topic.split('/')];
  // Namespace + sub + topic segments; AppSync allows at most 5 in total.
  if (segments.length > 4 || !segments.every((s) => SEGMENT_RE.test(s))) {
    throw new Error(`Invalid realtime channel for topic "${topic}"`);
  }
  return `/${NAMESPACE}/${segments.join('/')}`;
}

interface EventsConfig {
  httpDomain: string;
  region: string;
}

/** The publish domain, or undefined when realtime isn't configured. */
function httpDomain(): string | undefined {
  return process.env.EVENTS_HTTP_DOMAIN || undefined;
}

/** Whether publishing is configured. When it isn't, publish() is a no-op. */
export function isRealtimeConfigured(): boolean {
  return !!httpDomain();
}

/** `<id>.appsync-api.<region>.amazonaws.com` → `<region>`. */
export function regionFromDomain(domain: string): string | undefined {
  return /\.appsync-api\.([a-z0-9-]+)\.amazonaws\.com$/.exec(domain)?.[1];
}

function readConfig(): EventsConfig | undefined {
  const domain = httpDomain();
  if (!domain) return undefined;
  const region =
    process.env.EVENTS_REGION ||
    regionFromDomain(domain) ||
    process.env.AWS_REGION;
  if (!region) {
    throw new Error(
      'EVENTS_REGION (or AWS_REGION) must be set when EVENTS_HTTP_DOMAIN is a custom domain.'
    );
  }
  return { httpDomain: domain, region };
}

/** SHA-256 / HMAC-SHA256 for the signer, from node:crypto. */
class Sha256 {
  private readonly hash: Hash | Hmac;
  constructor(secret?: string | ArrayBuffer | ArrayBufferView) {
    this.hash = secret
      ? createHmac('sha256', toBuffer(secret))
      : createHash('sha256');
  }
  update(data: string | ArrayBuffer | ArrayBufferView): void {
    this.hash.update(toBuffer(data));
  }
  async digest(): Promise<Uint8Array> {
    return new Uint8Array(this.hash.digest());
  }
}

function toBuffer(data: string | ArrayBuffer | ArrayBufferView): Buffer {
  if (typeof data === 'string') return Buffer.from(data, 'utf8');
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  return Buffer.from(data);
}

type Credentials = ConstructorParameters<typeof SignatureV4>[0]['credentials'];

interface Deps {
  fetch: typeof fetch;
  credentials: Credentials;
}

let deps: Deps | undefined;
let signerCache: { key: string; signer: SignatureV4 } | undefined;

function getDeps(): Deps {
  deps ??= { fetch: globalThis.fetch, credentials: defaultProvider() };
  return deps;
}

/** For tests: inject fetch and static credentials, or reset to defaults. */
export function resetRealtimeForTests(overrides?: Partial<Deps>) {
  signerCache = undefined;
  deps = overrides
    ? {
        fetch: overrides.fetch ?? globalThis.fetch,
        credentials: overrides.credentials ?? defaultProvider(),
      }
    : undefined;
}

function getSigner(config: EventsConfig): SignatureV4 {
  const key = config.region;
  if (signerCache?.key !== key) {
    signerCache = {
      key,
      signer: new SignatureV4({
        service: 'appsync',
        region: config.region,
        credentials: getDeps().credentials,
        sha256: Sha256,
      }),
    };
  }
  return signerCache.signer;
}

async function postBatch(
  config: EventsConfig,
  channel: string,
  payloads: unknown[]
): Promise<PublishResult> {
  const body = JSON.stringify({
    channel,
    // The HTTP API takes each event as a JSON-encoded string.
    events: payloads.map((p) => JSON.stringify(p)),
  });
  const signed = await getSigner(config).sign({
    method: 'POST',
    protocol: 'https:',
    hostname: config.httpDomain,
    path: '/event',
    headers: { 'content-type': 'application/json', host: config.httpDomain },
    body,
  });
  // fetch sets Host itself (it's a forbidden request header); the value
  // is the same one that was signed.
  const headers = { ...signed.headers };
  delete headers.host;

  const res = await getDeps().fetch(`https://${config.httpDomain}/event`, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(
      `AppSync Events publish to ${channel} failed: ${res.status} ${detail}`.trim()
    );
  }
  // 200 can still carry per-event failures (e.g. a payload over 240 KB).
  const result = (await res.json().catch(() => ({}))) as {
    successful?: unknown[];
    failed?: unknown[];
  };
  const failed = result.failed?.length ?? 0;
  return { published: payloads.length - failed, failed };
}

/**
 * Publish events, each to `/user/<sub>/<topic>`. Events for the same
 * channel are batched (5 per request, the API's limit); channels are
 * published in parallel. No-op when EVENTS_HTTP_DOMAIN is unset.
 *
 * Throws if a request fails. Callers on a hot path (webhooks) should
 * treat realtime as best-effort and catch.
 */
export async function publish(events: RealtimeEvent[]): Promise<PublishResult> {
  const config = readConfig();
  if (!config || events.length === 0) return { published: 0, failed: 0 };

  const byChannel = new Map<string, unknown[]>();
  for (const event of events) {
    const channel = userChannel(event.sub, event.topic);
    const list = byChannel.get(channel) ?? [];
    list.push(event.payload);
    byChannel.set(channel, list);
  }

  const requests: Promise<PublishResult>[] = [];
  for (const [channel, payloads] of byChannel) {
    for (let i = 0; i < payloads.length; i += MAX_EVENTS_PER_REQUEST) {
      requests.push(
        postBatch(config, channel, payloads.slice(i, i + MAX_EVENTS_PER_REQUEST))
      );
    }
  }

  const settled = await Promise.allSettled(requests);
  const total: PublishResult = { published: 0, failed: 0 };
  const errors: unknown[] = [];
  for (const s of settled) {
    if (s.status === 'fulfilled') {
      total.published += s.value.published;
      total.failed += s.value.failed;
    } else {
      errors.push(s.reason);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(
      errors,
      `AppSync Events: ${errors.length} of ${requests.length} publish requests failed`
    );
  }
  return total;
}

/** Publish the same payloads to one topic for each of `subs`. */
export function publishToUsers(
  subs: Iterable<string>,
  topic: string,
  payloads: unknown[]
): Promise<PublishResult> {
  const events: RealtimeEvent[] = [];
  for (const sub of new Set(subs)) {
    for (const payload of payloads) events.push({ sub, topic, payload });
  }
  return publish(events);
}
