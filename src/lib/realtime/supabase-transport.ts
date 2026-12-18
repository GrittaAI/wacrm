import type { RealtimeChannel } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import type { SubscriptionStatus } from './appsync-client';
import { TOPIC_TABLES, type RealtimeTopic } from './events';
import type { RealtimeTransport } from './transport';

/**
 * Interim transport while the app still runs on Supabase: turns
 * postgres_changes on each topic's table into the same event shape the
 * server publishes over AppSync. RLS scopes the stream to the caller's
 * account (and, for notifications, to the recipient), just as the
 * AppSync channels do. Delete this file at cutover.
 */
let counter = 0;

export const supabaseTransport: RealtimeTransport = {
  subscribe(
    topic: RealtimeTopic,
    onEvent: (payload: unknown) => void,
    onStatus: (status: SubscriptionStatus) => void
  ) {
    const supabase = createClient();
    onStatus('connecting');
    const channel: RealtimeChannel = supabase
      .channel(`rt:${topic}:${++counter}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: TOPIC_TABLES[topic] },
        (payload) => {
          onEvent({
            eventType: payload.eventType,
            new: payload.new,
            old: payload.old,
          });
        }
      )
      .subscribe((status) => {
        onStatus(status === 'SUBSCRIBED' ? 'subscribed' : 'connecting');
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  },
};
