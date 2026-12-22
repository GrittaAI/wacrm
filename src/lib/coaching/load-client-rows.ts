/**
 * Loads what the Clients list and a client's profile need, then hands
 * it to buildClientRows. Works with any tenant DataClient (browser or
 * server); RLS keeps it to the caller's account.
 */
import type { DataClient } from '@/lib/data';
import {
  buildClientRows,
  type ClientRow,
  type ListCheckin,
  type ListClient,
  type ListConversation,
  type ListMeal,
} from './client-list';
import type { CoachingSettings } from './types';

export const CLIENT_LIST_COLUMNS =
  'id, contact_id, status, package_name, start_date, length_weeks, end_date, checkin_weekday, checkin_time, timezone, goal, start_weight_kg, goal_weight_kg, contact:contacts(id, name, phone)';

/** Check-ins older than this are not needed for the list. */
const CHECKIN_WEEKS = 10;

export async function loadClientRows(
  db: DataClient,
  settings: CoachingSettings,
  now: Date,
  opts: { clientId?: string } = {}
): Promise<ClientRow[]> {
  let clientQuery = db
    .from('coaching_clients')
    .select(CLIENT_LIST_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(1000);
  if (opts.clientId) clientQuery = clientQuery.eq('id', opts.clientId);
  const { data: clientData, error } = await clientQuery;
  if (error) throw error;
  const clients = (clientData ?? []) as unknown as ListClient[];
  if (clients.length === 0) return [];

  const ids = clients.map((c) => c.id);
  const contactIds = [...new Set(clients.map((c) => c.contact_id))];
  const since = new Date(now.getTime() - CHECKIN_WEEKS * 7 * 86_400_000).toISOString();
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString();

  const [subs, convs, meals] = await Promise.all([
    db
      .from('checkin_submissions')
      .select('id, client_id, week_number, status, due_at, submitted_at, answers')
      .in('client_id', ids)
      .gte('due_at', since)
      .lte('due_at', now.toISOString()),
    db
      .from('conversations')
      .select('id, contact_id, last_inbound_at, last_reply_at, last_message_at')
      .in('contact_id', contactIds),
    db
      .from('food_log_entries')
      .select('client_id, log_date, taken_at')
      .in('client_id', ids)
      .gte('taken_at', weekAgo),
  ]);
  if (subs.error) throw subs.error;

  // One chat per contact: the most recent.
  const latestConv = new Map<string, ListConversation & { last_message_at?: string | null }>();
  for (const c of (convs.data ?? []) as (ListConversation & { last_message_at?: string | null })[]) {
    const prev = latestConv.get(c.contact_id);
    if (!prev || (c.last_message_at ?? '') > (prev.last_message_at ?? '')) latestConv.set(c.contact_id, c);
  }

  return buildClientRows(
    {
      clients,
      checkins: (subs.data ?? []) as ListCheckin[],
      conversations: [...latestConv.values()],
      meals: (meals.data ?? []) as ListMeal[],
    },
    settings,
    now
  );
}
