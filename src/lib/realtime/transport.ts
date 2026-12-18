import type { SubscriptionStatus } from './appsync-client';
import type { RealtimeTopic } from './events';

/** What the hooks need from a live-update connection. */
export interface RealtimeTransport {
  subscribe(
    topic: RealtimeTopic,
    onEvent: (payload: unknown) => void,
    onStatus: (status: SubscriptionStatus) => void
  ): () => void;
}
