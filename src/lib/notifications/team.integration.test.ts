/**
 * Team notifications on real Postgres with every migration applied
 * (CI: migrations.yml job `aws`; locally: PGHOST/PGPORT/... or
 * DATA_TEST_DATABASE_URL). Skipped when no database is configured.
 *
 * Proves who hears about a lead's message (assignee plus owners and
 * admins), that follow-ups refresh one
 * row instead of stacking, that trigger-made rows (assignment, status)
 * are flushed exactly once, and what is published to whom.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const published: { userId: string; type: string; id: string }[] = [];
vi.mock('@/lib/realtime/server', () => ({
  publishNotificationEvent: vi.fn(
    async (
      userId: string,
      ...events: { new: { type: string; id: string } }[]
    ) => {
      for (const e of events)
        published.push({ userId, type: e.new.type, id: e.new.id });
    }
  ),
}));

import {
  connectTestDb,
  databaseConfigured,
} from '@/server/data/pg-executor.test-helper';
import { flushNotifications, notifyInboundMessage } from './team';

const OWNER = 'aaaaaaaa-0000-4000-8000-0000000000f1';
const AGENT = 'cccccccc-0000-4000-8000-0000000000f3';

type Db = Awaited<ReturnType<typeof connectTestDb>>;

describe.skipIf(!databaseConfigured())('team notifications on Postgres', () => {
  let db: Db;
  let accountId: string;
  let contactId: string;
  let conversationId: string;
  const q = (sql: string, values: unknown[] = []) =>
    db.client.query(sql, values);
  const message = (text: string) => ({
    id: crypto.randomUUID(),
    conversation_id: conversationId,
    sender_type: 'customer' as const,
    content_type: 'text' as const,
    content_text: text,
  });

  beforeAll(async () => {
    db = await connectTestDb();
    await q(
      `INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
         ($1, 'notif-owner@example.test', '{"full_name":"Owner"}'),
         ($2, 'notif-agent@example.test', '{"full_name":"Agent"}')`,
      [OWNER, AGENT]
    );
    accountId = (
      await q('SELECT id FROM accounts WHERE owner_user_id = $1', [OWNER])
    ).rows[0].id;
    await q(
      `UPDATE profiles SET account_id = $1, account_role = 'agent' WHERE user_id = $2`,
      [accountId, AGENT]
    );
    contactId = (
      await q(
        `INSERT INTO contacts (user_id, account_id, phone, name)
         VALUES ($1, $2, '+910000000901', 'Lead') RETURNING id`,
        [OWNER, accountId]
      )
    ).rows[0].id;
    conversationId = (
      await q(
        `INSERT INTO conversations (user_id, account_id, contact_id, status)
         VALUES ($1, $2, $3, 'open') RETURNING id`,
        [OWNER, accountId, contactId]
      )
    ).rows[0].id;
  });

  afterAll(async () => {
    await db?.close();
  });

  it('notifies the owner about an unassigned lead, once per conversation', async () => {
    const system = db.system();
    const base = { accountId, conversationId, contactId, contactName: 'Lead' };
    await notifyInboundMessage(system, {
      ...base,
      message: message('Hi there'),
      isNewConversation: true,
    });
    await notifyInboundMessage(system, {
      ...base,
      message: message('Are you open today?'),
      isNewConversation: false,
    });
    const rows = (
      await q(
        'SELECT user_id, type, body FROM notifications WHERE conversation_id = $1',
        [conversationId]
      )
    ).rows;
    expect(rows).toEqual([
      { user_id: OWNER, type: 'new_conversation', body: 'Are you open today?' },
    ]);

    published.length = 0;
    expect(await flushNotifications(system, accountId)).toBe(1);
    expect(published).toEqual([
      expect.objectContaining({ userId: OWNER, type: 'new_conversation' }),
    ]);
    // Claimed: a second flush publishes nothing.
    expect(await flushNotifications(system, accountId)).toBe(0);
  });

  it('flushes assignment and status rows made by triggers to the agent', async () => {
    await db
      .tenant(OWNER, false)
      .from('conversations')
      .update({ assigned_agent_id: AGENT })
      .eq('id', conversationId);
    await db
      .tenant(OWNER, false)
      .from('conversations')
      .update({ status: 'closed' })
      .eq('id', conversationId);

    published.length = 0;
    expect(await flushNotifications(db.system(), accountId)).toBe(2);
    expect(published.map((p) => [p.userId, p.type]).sort()).toEqual([
      [AGENT, 'conversation_assigned'],
      [AGENT, 'status_changed'],
    ]);
  });

  it('sends a lead reply on an assigned conversation to the assignee and the owner', async () => {
    await notifyInboundMessage(db.system(), {
      accountId,
      conversationId,
      contactId,
      contactName: 'Lead',
      message: message('Following up'),
      isNewConversation: false,
    });
    published.length = 0;
    await flushNotifications(db.system(), accountId);
    expect(published.map((p) => [p.userId, p.type]).sort()).toEqual(
      [
        [AGENT, 'new_message'],
        // The owner's unread row from the first message is refreshed,
        // so it keeps its type.
        [OWNER, 'new_conversation'],
      ].sort()
    );
  });
});
