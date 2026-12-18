'use client';

import { useEffect, useRef, useState } from 'react';
import type { SubscriptionStatus } from './appsync-client';
import { getRealtimeTransport } from './client';
import type { RealtimeEventMap, RealtimeTopic } from './events';

export interface UseRealtimeTopicOptions {
  /** false skips the subscription (status stays `connecting`). */
  enabled?: boolean;
}

export interface UseRealtimeTopicResult {
  status: SubscriptionStatus;
  /** True while events are flowing. A false → true change after the
   *  first connect means events may have been missed: refetch. */
  isConnected: boolean;
}

/**
 * Listen to one of the signed-in user's live-update topics.
 *
 * The callback is kept in a ref, so passing a fresh closure each render
 * doesn't resubscribe. Events are typed by topic (see events.ts).
 */
export function useRealtimeTopic<T extends RealtimeTopic>(
  topic: T,
  onEvent: (event: RealtimeEventMap[T]) => void,
  { enabled = true }: UseRealtimeTopicOptions = {}
): UseRealtimeTopicResult {
  const [status, setStatus] = useState<SubscriptionStatus>('connecting');
  const onEventRef = useRef(onEvent);
  useEffect(() => {
    onEventRef.current = onEvent;
  });

  useEffect(() => {
    if (!enabled) return;
    const unsubscribe = getRealtimeTransport().subscribe(
      topic,
      (payload) => onEventRef.current(payload as RealtimeEventMap[T]),
      setStatus
    );
    return () => {
      unsubscribe();
      setStatus('connecting');
    };
  }, [topic, enabled]);

  return { status, isConnected: enabled && status === 'subscribed' };
}
