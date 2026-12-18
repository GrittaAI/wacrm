import { AppSyncEventsClient } from './appsync-client';
import type { RealtimeTopic } from './events';
import { getRealtimeIdentity, onRealtimeIdentityChange } from './identity';
import type { RealtimeTransport } from './transport';

/**
 * Picks the browser's live-update transport.
 *
 * Hooks listen to the server-published AppSync Events channels
 * (NEXT_PUBLIC_EVENTS_REALTIME_DOMAIN). Without that configuration, or
 * outside the browser, there are no live updates: subscriptions stay
 * `connecting` and pages rely on their own refetching.
 */

export interface EventsDomains {
  httpDomain: string;
  realtimeDomain: string;
}

/**
 * `<id>.appsync-realtime-api.<region>.amazonaws.com` →
 * `<id>.appsync-api.<region>.amazonaws.com`. Custom domains can't be
 * derived; set NEXT_PUBLIC_EVENTS_HTTP_DOMAIN for those.
 */
export function httpDomainFromRealtime(realtimeDomain: string): string | null {
  const replaced = realtimeDomain.replace(
    /\.appsync-realtime-api\./,
    '.appsync-api.'
  );
  return replaced === realtimeDomain ? null : replaced;
}

export function eventsDomainsFromEnv(env: {
  realtimeDomain?: string;
  httpDomain?: string;
}): EventsDomains | null {
  const realtimeDomain = env.realtimeDomain?.trim();
  if (!realtimeDomain) return null;
  const httpDomain =
    env.httpDomain?.trim() || httpDomainFromRealtime(realtimeDomain);
  if (!httpDomain) {
    console.error(
      '[realtime] NEXT_PUBLIC_EVENTS_HTTP_DOMAIN is required with a custom realtime domain'
    );
    return null;
  }
  return { httpDomain, realtimeDomain };
}

export function createAppSyncTransport(
  client: AppSyncEventsClient
): RealtimeTransport {
  return {
    subscribe: (topic: RealtimeTopic, onEvent, onStatus) =>
      client.subscribe(topic, onEvent, onStatus),
  };
}

/** No live updates: subscribers stay `connecting`. */
export const offlineTransport: RealtimeTransport = {
  subscribe(_topic, _onEvent, onStatus) {
    onStatus('connecting');
    return () => {};
  },
};

let transport: RealtimeTransport | undefined;

export function getRealtimeTransport(): RealtimeTransport {
  if (transport) return transport;
  const domains = eventsDomainsFromEnv({
    // Literal property access so Next inlines them into the bundle.
    realtimeDomain: process.env.NEXT_PUBLIC_EVENTS_REALTIME_DOMAIN,
    httpDomain: process.env.NEXT_PUBLIC_EVENTS_HTTP_DOMAIN,
  });
  if (!domains || typeof window === 'undefined') {
    transport = offlineTransport;
    return transport;
  }
  const client = new AppSyncEventsClient({
    ...domains,
    getIdentity: getRealtimeIdentity,
  });
  onRealtimeIdentityChange(() => client.restart());
  window.addEventListener('online', () => client.reconnectNow());
  transport = createAppSyncTransport(client);
  return transport;
}
