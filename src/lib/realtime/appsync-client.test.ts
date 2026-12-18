import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AppSyncEventsClient,
  base64UrlEncode,
  subFromToken,
  type RealtimeIdentity,
} from './appsync-client';

const HTTP = 'abc.appsync-api.ap-south-1.amazonaws.com';
const REALTIME = 'abc.appsync-realtime-api.ap-south-1.amazonaws.com';
const IDENTITY: RealtimeIdentity = { sub: 'sub-1', idToken: 'id-token-1' };

class FakeSocket {
  static instances: FakeSocket[] = [];
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(
    public url: string,
    public protocols: string[]
  ) {
    FakeSocket.instances.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
  // Test helpers
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(msg: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  ack(connectionTimeoutMs = 300_000) {
    this.receive({ type: 'connection_ack', connectionTimeoutMs });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }
  subscriptions() {
    return this.sent.filter((m) => m.type === 'subscribe');
  }
}

const latest = () => FakeSocket.instances[FakeSocket.instances.length - 1];

function makeClient(
  getIdentity = vi.fn<() => Promise<RealtimeIdentity | null>>(
    async () => IDENTITY
  )
) {
  const client = new AppSyncEventsClient({
    httpDomain: HTTP,
    realtimeDomain: REALTIME,
    getIdentity,
    WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
    baseDelayMs: 1_000,
    maxDelayMs: 8_000,
    idleCloseMs: 2_000,
    random: () => 0.5,
  });
  return { client, getIdentity };
}

/** Let the identity promise resolve. */
const flush = () => vi.advanceTimersByTimeAsync(0);

/** Wait for the client's socket, then open and acknowledge it. */
async function connected() {
  await flush();
  const socket = latest();
  socket.open();
  socket.ack();
  return socket;
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.instances = [];
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('helpers', () => {
  it('base64url-encodes without padding', () => {
    expect(base64UrlEncode('??>')).toBe('Pz8-');
    expect(base64UrlEncode('a')).toBe('YQ');
  });

  it('reads sub from a JWT', () => {
    const payload = base64UrlEncode(JSON.stringify({ sub: 'abc-123' }));
    expect(subFromToken(`h.${payload}.s`)).toBe('abc-123');
    expect(subFromToken('garbage')).toBeNull();
    expect(subFromToken('h.!!!.s')).toBeNull();
  });
});

describe('AppSyncEventsClient', () => {
  it('connects with the token in the subprotocol header and subscribes after ack', async () => {
    const { client } = makeClient();
    const onEvent = vi.fn();
    const onStatus = vi.fn();
    client.subscribe('messages', onEvent, onStatus);
    expect(onStatus).toHaveBeenLastCalledWith('connecting');

    await flush();
    const socket = latest();
    expect(socket.url).toBe(`wss://${REALTIME}/event/realtime`);
    expect(socket.protocols[0]).toBe('aws-appsync-event-ws');
    const header = socket.protocols[1].replace(/^header-/, '');
    expect(header).toBe(
      base64UrlEncode(JSON.stringify({ host: HTTP, Authorization: 'id-token-1' }))
    );

    socket.open();
    expect(socket.sent[0]).toEqual({ type: 'connection_init' });
    expect(socket.subscriptions()).toHaveLength(0);
    socket.ack();

    const [sub] = socket.subscriptions();
    expect(sub).toMatchObject({
      channel: '/user/sub-1/messages',
      authorization: { host: HTTP, Authorization: 'id-token-1' },
    });

    socket.receive({ type: 'subscribe_success', id: sub.id });
    expect(onStatus).toHaveBeenLastCalledWith('subscribed');

    socket.receive({
      type: 'data',
      id: sub.id,
      event: JSON.stringify({ eventType: 'INSERT', new: { id: 'm1' }, old: {} }),
    });
    expect(onEvent).toHaveBeenCalledWith({
      eventType: 'INSERT',
      new: { id: 'm1' },
      old: {},
    });
  });

  it('shares one subscription per topic and unsubscribes after the last listener', async () => {
    const { client } = makeClient();
    const a = vi.fn();
    const b = vi.fn();
    const offA = client.subscribe('messages', a);
    const offB = client.subscribe('messages', b);
    const socket = await connected();
    const subs = socket.subscriptions();
    expect(subs).toHaveLength(1);

    socket.receive({ type: 'data', id: subs[0].id, event: '{"x":1}' });
    expect(a).toHaveBeenCalledWith({ x: 1 });
    expect(b).toHaveBeenCalledWith({ x: 1 });

    offA();
    expect(socket.sent.some((m) => m.type === 'unsubscribe')).toBe(false);
    offB();
    expect(socket.sent).toContainEqual({ type: 'unsubscribe', id: subs[0].id });

    // Idle socket closes after idleCloseMs.
    expect(socket.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(socket.closed).toBe(true);
  });

  it('subscribes a topic added after the connection is up', async () => {
    const { client } = makeClient();
    client.subscribe('messages', vi.fn());
    const socket = await connected();
    client.subscribe('presence', vi.fn());
    expect(socket.subscriptions().map((s) => s.channel)).toEqual([
      '/user/sub-1/messages',
      '/user/sub-1/presence',
    ]);
  });

  it('reconnects with exponential backoff and resubscribes', async () => {
    const { client, getIdentity } = makeClient();
    const onStatus = vi.fn();
    client.subscribe('messages', vi.fn(), onStatus);
    let socket = await connected();
    socket.receive({ type: 'subscribe_success', id: socket.subscriptions()[0].id });
    expect(onStatus).toHaveBeenLastCalledWith('subscribed');

    // First drop: delay = 1000/2 + 0.5 * 1000/2 = 750ms.
    socket.drop();
    expect(onStatus).toHaveBeenLastCalledWith('connecting');
    await vi.advanceTimersByTimeAsync(749);
    expect(FakeSocket.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.instances).toHaveLength(2);
    expect(getIdentity).toHaveBeenCalledTimes(2);

    // Fails before ack: next delay doubles (1500ms).
    latest().drop();
    await vi.advanceTimersByTimeAsync(1_499);
    expect(FakeSocket.instances).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.instances).toHaveLength(3);

    socket = latest();
    socket.open();
    socket.ack();
    const [sub] = socket.subscriptions();
    expect(sub.channel).toBe('/user/sub-1/messages');
    socket.receive({ type: 'subscribe_success', id: sub.id });
    expect(onStatus).toHaveBeenLastCalledWith('subscribed');

    // A successful ack resets the backoff.
    socket.drop();
    await vi.advanceTimersByTimeAsync(750);
    expect(FakeSocket.instances).toHaveLength(4);
  });

  it('caps the backoff at maxDelayMs', async () => {
    const getIdentity = vi.fn(async () => null);
    const { client } = makeClient(getIdentity);
    client.subscribe('messages', vi.fn());
    await flush();
    // Delays: 750, 1500, 3000, 6000, 6000 (cap 8000 * 0.75).
    for (const delay of [750, 1_500, 3_000, 6_000, 6_000]) {
      const calls = getIdentity.mock.calls.length;
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(getIdentity).toHaveBeenCalledTimes(calls);
      await vi.advanceTimersByTimeAsync(1);
      expect(getIdentity).toHaveBeenCalledTimes(calls + 1);
    }
    expect(FakeSocket.instances).toHaveLength(0);
  });

  it('reconnects when keep-alives stop', async () => {
    const { client } = makeClient();
    client.subscribe('messages', vi.fn());
    await flush();
    const socket = latest();
    socket.open();
    socket.ack(10_000);
    await vi.advanceTimersByTimeAsync(9_000);
    socket.receive({ type: 'ka' });
    await vi.advanceTimersByTimeAsync(9_000);
    expect(socket.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(socket.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(750);
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it('starts over with a fresh identity after a subscribe error', async () => {
    const getIdentity = vi
      .fn<() => Promise<RealtimeIdentity | null>>()
      .mockResolvedValueOnce(IDENTITY)
      .mockResolvedValue({ sub: 'sub-1', idToken: 'id-token-2' });
    const { client } = makeClient(getIdentity);
    client.subscribe('messages', vi.fn());
    const socket = await connected();
    socket.receive({
      type: 'subscribe_error',
      id: socket.subscriptions()[0].id,
      errors: [{ errorType: 'UnauthorizedException' }],
    });
    expect(socket.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(750);
    const next = latest();
    next.open();
    next.ack();
    expect(next.subscriptions()[0].authorization).toEqual({
      host: HTTP,
      Authorization: 'id-token-2',
    });
  });

  it('restart() reconnects at once as the new user', async () => {
    const getIdentity = vi
      .fn<() => Promise<RealtimeIdentity | null>>()
      .mockResolvedValueOnce(IDENTITY)
      .mockResolvedValue({ sub: 'sub-2', idToken: 'other' });
    const { client } = makeClient(getIdentity);
    const onStatus = vi.fn();
    client.subscribe('notifications', vi.fn(), onStatus);
    const first = await connected();
    first.receive({ type: 'subscribe_success', id: first.subscriptions()[0].id });

    client.restart();
    expect(first.closed).toBe(true);
    expect(onStatus).toHaveBeenLastCalledWith('connecting');
    const second = await connected();
    expect(second.subscriptions()[0].channel).toBe('/user/sub-2/notifications');
  });

  it('ignores events from a dropped socket', async () => {
    const { client } = makeClient();
    const onEvent = vi.fn();
    client.subscribe('messages', onEvent);
    const socket = await connected();
    const id = socket.subscriptions()[0].id;
    client.restart();
    socket.receive({ type: 'data', id, event: '{"stale":true}' });
    expect(onEvent).not.toHaveBeenCalled();
  });

  it('a listener that throws does not stop the others', async () => {
    const { client } = makeClient();
    const good = vi.fn();
    client.subscribe('messages', () => {
      throw new Error('boom');
    });
    client.subscribe('messages', good);
    const socket = await connected();
    socket.receive({
      type: 'data',
      id: socket.subscriptions()[0].id,
      event: '{"ok":1}',
    });
    expect(good).toHaveBeenCalledWith({ ok: 1 });
  });

  it('close() drops everything and does not reconnect', async () => {
    const { client } = makeClient();
    client.subscribe('messages', vi.fn());
    const socket = await connected();
    client.close();
    expect(socket.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.instances).toHaveLength(1);
  });
});
