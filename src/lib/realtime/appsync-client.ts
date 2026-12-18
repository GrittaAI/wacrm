/**
 * Browser client for the AppSync Events WebSocket API.
 *
 * One socket per tab, shared by every subscriber. Each topic is one
 * AppSync subscription to `/<namespace>/<sub>/<topic>`, where `<sub>` is
 * the signed-in user's Cognito sub, given by the injected identity
 * provider together with the ID token; the namespace's onSubscribe
 * handler rejects any other user's channel.
 *
 * Protocol (https://docs.aws.amazon.com/appsync/latest/eventapi/event-api-websocket-protocol.html):
 *   connect   wss://<realtime domain>/event/realtime, subprotocols
 *             `aws-appsync-event-ws` + `header-<base64url auth>`
 *   →  connection_init          ←  connection_ack { connectionTimeoutMs }
 *   ←  ka (keep-alive)            (no message for connectionTimeoutMs = dead)
 *   →  subscribe { id, channel, authorization }
 *   ←  subscribe_success | subscribe_error, then data { id, event }
 *   →  unsubscribe { id }
 *
 * The socket reconnects with exponential backoff and jitter after any
 * close, error or missed keep-alive, fetching a fresh identity each time
 * and re-subscribing every topic. Events published while disconnected
 * are lost (AppSync doesn't replay), which is why subscribers watch the
 * status and refetch when it returns to `subscribed`.
 */

export type SubscriptionStatus = 'connecting' | 'subscribed';

/** The signed-in user, as the auth layer gives it to realtime. */
export interface RealtimeIdentity {
  /** Cognito `sub`; names the user's channels. */
  sub: string;
  /** Cognito user-pool ID token, sent as the Authorization value. */
  idToken: string;
}

/** Current identity, refreshed if needed; null while signed out. */
export type IdentityProvider = () => Promise<RealtimeIdentity | null>;

export interface AppSyncEventsClientOptions {
  /** `<id>.appsync-api.<region>.amazonaws.com`; sent as the auth `host`. */
  httpDomain: string;
  /** `<id>.appsync-realtime-api.<region>.amazonaws.com`. */
  realtimeDomain: string;
  /** The signed-in user's sub and a fresh ID token; null while signed out. */
  getIdentity: IdentityProvider;
  namespace?: string;
  WebSocketImpl?: typeof WebSocket;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Keep an idle socket open this long, so remounts don't reconnect. */
  idleCloseMs?: number;
  random?: () => number;
}

type Listener = {
  onEvent: (payload: unknown) => void;
  onStatus: (status: SubscriptionStatus) => void;
};

interface TopicState {
  listeners: Set<Listener>;
  /** Subscription id on the current socket; undefined until sent. */
  id?: string;
  status: SubscriptionStatus;
}

const PROTOCOL = 'aws-appsync-event-ws';
const DEFAULT_KA_TIMEOUT_MS = 300_000;

export function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** The `sub` claim of a JWT. The server verified the token; this only reads it. */
export function subFromToken(token: string): string | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes)) as {
      sub?: unknown;
    };
    return typeof claims.sub === 'string' ? claims.sub : null;
  } catch {
    return null;
  }
}

function newId(): string {
  return globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export class AppSyncEventsClient {
  private readonly opts: Required<
    Omit<AppSyncEventsClientOptions, 'WebSocketImpl'>
  > & { WebSocketImpl?: typeof WebSocket };
  private readonly topics = new Map<string, TopicState>();
  private readonly topicById = new Map<string, string>();
  private socket: WebSocket | null = null;
  private connecting = false;
  private acked = false;
  private token: string | null = null;
  private sub: string | null = null;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private watchdog: ReturnType<typeof setTimeout> | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private kaTimeoutMs = DEFAULT_KA_TIMEOUT_MS;
  /** Bumped per connection so callbacks of a dead socket are ignored. */
  private generation = 0;

  constructor(options: AppSyncEventsClientOptions) {
    this.opts = {
      namespace: 'user',
      baseDelayMs: 1_000,
      maxDelayMs: 30_000,
      idleCloseMs: 2_000,
      random: Math.random,
      ...options,
    };
  }

  /**
   * Listen to one topic of the signed-in user. `onStatus` is called with
   * the current status right away and on every change. Returns the
   * unsubscribe function.
   */
  subscribe(
    topic: string,
    onEvent: (payload: unknown) => void,
    onStatus: (status: SubscriptionStatus) => void = () => {}
  ): () => void {
    const listener: Listener = { onEvent, onStatus };
    let state = this.topics.get(topic);
    if (!state) {
      state = { listeners: new Set(), status: 'connecting' };
      this.topics.set(topic, state);
      if (this.acked) this.sendSubscribe(topic, state);
    }
    state.listeners.add(listener);
    onStatus(state.status);

    clearTimeout(this.idleTimer);
    this.ensureConnected();

    return () => this.removeListener(topic, listener);
  }

  /**
   * Drop the current socket and connect again with a fresh identity,
   * keeping every subscription (e.g. after sign-in or a user switch).
   */
  restart(): void {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.dropSocket();
    this.onSocketGone({ reconnect: false });
    this.attempt = 0;
    this.token = null;
    this.sub = null;
    if (this.topics.size > 0) void this.connect();
  }

  /** Reconnect now instead of waiting out the backoff (e.g. on `online`). */
  reconnectNow(): void {
    if (this.socket || this.connecting || this.topics.size === 0) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.attempt = 0;
    void this.connect();
  }

  /** Close the socket and drop every subscription. */
  close(): void {
    this.topics.clear();
    this.teardown();
  }

  private removeListener(topic: string, listener: Listener): void {
    const state = this.topics.get(topic);
    if (!state || !state.listeners.delete(listener)) return;
    if (state.listeners.size > 0) return;

    this.topics.delete(topic);
    if (state.id) {
      this.topicById.delete(state.id);
      this.send({ type: 'unsubscribe', id: state.id });
    }
    if (this.topics.size === 0) {
      clearTimeout(this.idleTimer);
      this.idleTimer = setTimeout(() => {
        if (this.topics.size === 0) this.teardown();
      }, this.opts.idleCloseMs);
    }
  }

  private ensureConnected(): void {
    if (this.socket || this.connecting || this.reconnectTimer) return;
    void this.connect();
  }

  private async connect(): Promise<void> {
    this.connecting = true;
    const generation = ++this.generation;
    let identity: RealtimeIdentity | null = null;
    try {
      identity = await this.opts.getIdentity();
    } catch (err) {
      console.error('[realtime] identity provider failed:', err);
    }
    if (generation !== this.generation) return;
    this.connecting = false;
    if (this.topics.size === 0) return;

    if (!identity?.idToken || !identity.sub) {
      // Signed out (or auth not wired yet): try again later. restart()
      // skips the wait once the auth layer reports a sign-in.
      this.scheduleReconnect();
      return;
    }
    const token = identity.idToken;
    this.token = token;
    this.sub = identity.sub;

    const header = base64UrlEncode(
      JSON.stringify({ host: this.opts.httpDomain, Authorization: token })
    );
    const WS = this.opts.WebSocketImpl ?? globalThis.WebSocket;
    let socket: WebSocket;
    try {
      socket = new WS(`wss://${this.opts.realtimeDomain}/event/realtime`, [
        PROTOCOL,
        `header-${header}`,
      ]);
    } catch (err) {
      console.error('[realtime] could not open socket:', err);
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    this.acked = false;

    socket.onopen = () => {
      if (generation !== this.generation) return;
      this.send({ type: 'connection_init' });
      this.armWatchdog();
    };
    socket.onmessage = (ev: MessageEvent) => {
      if (generation !== this.generation) return;
      this.handleMessage(ev.data);
    };
    socket.onerror = () => {
      // Always followed by onclose, which handles the reconnect.
    };
    socket.onclose = () => {
      if (generation !== this.generation) return;
      this.onSocketGone();
    };
  }

  private handleMessage(raw: unknown): void {
    let msg: {
      type?: string;
      id?: string;
      event?: unknown;
      connectionTimeoutMs?: number;
      errors?: unknown;
    };
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    this.armWatchdog();

    switch (msg.type) {
      case 'connection_ack': {
        this.acked = true;
        this.attempt = 0;
        if (msg.connectionTimeoutMs) this.kaTimeoutMs = msg.connectionTimeoutMs;
        this.armWatchdog();
        for (const [topic, state] of this.topics) {
          this.sendSubscribe(topic, state);
        }
        return;
      }
      case 'ka':
        return;
      case 'subscribe_success': {
        const state = this.stateForId(msg.id);
        if (state) this.setStatus(state, 'subscribed');
        return;
      }
      case 'data': {
        const state = this.stateForId(msg.id);
        if (!state) return;
        let payload: unknown = msg.event;
        if (typeof payload === 'string') {
          try {
            payload = JSON.parse(payload);
          } catch {
            return;
          }
        }
        for (const l of [...state.listeners]) {
          try {
            l.onEvent(payload);
          } catch (err) {
            console.error('[realtime] listener failed:', err);
          }
        }
        return;
      }
      case 'subscribe_error':
      case 'connection_error':
      case 'error':
        // Usually an expired token. Start over with a fresh one.
        console.warn('[realtime]', msg.type, msg.errors ?? '');
        this.dropSocket();
        this.onSocketGone();
        return;
      default:
        return;
    }
  }

  private stateForId(id: string | undefined): TopicState | undefined {
    if (!id) return undefined;
    const topic = this.topicById.get(id);
    return topic ? this.topics.get(topic) : undefined;
  }

  private sendSubscribe(topic: string, state: TopicState): void {
    if (!this.token || !this.sub) return;
    const id = newId();
    if (state.id) this.topicById.delete(state.id);
    state.id = id;
    this.topicById.set(id, topic);
    this.send({
      type: 'subscribe',
      id,
      channel: `/${this.opts.namespace}/${this.sub}/${topic}`,
      authorization: {
        host: this.opts.httpDomain,
        Authorization: this.token,
      },
    });
  }

  private send(message: Record<string, unknown>): void {
    const socket = this.socket;
    // 1 = OPEN; the constant isn't on every WebSocket implementation.
    if (socket && socket.readyState === 1) {
      socket.send(JSON.stringify(message));
    }
  }

  private setStatus(state: TopicState, status: SubscriptionStatus): void {
    if (state.status === status) return;
    state.status = status;
    for (const l of [...state.listeners]) l.onStatus(status);
  }

  private armWatchdog(): void {
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => {
      console.warn('[realtime] keep-alive missed; reconnecting');
      this.dropSocket();
      this.onSocketGone();
    }, this.kaTimeoutMs);
  }

  /** Forget the current socket without triggering its onclose handling. */
  private dropSocket(): void {
    this.generation++;
    clearTimeout(this.watchdog);
    const socket = this.socket;
    this.socket = null;
    this.connecting = false;
    this.acked = false;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      try {
        socket.close();
      } catch {
        // already closed
      }
    }
  }

  private onSocketGone({ reconnect = true } = {}): void {
    clearTimeout(this.watchdog);
    this.socket = null;
    this.acked = false;
    this.topicById.clear();
    for (const state of this.topics.values()) {
      state.id = undefined;
      this.setStatus(state, 'connecting');
    }
    if (reconnect && this.topics.size > 0) this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    const exp = Math.min(
      this.opts.maxDelayMs,
      this.opts.baseDelayMs * 2 ** this.attempt
    );
    // Equal jitter: half fixed, half random, so a fleet of tabs dropped
    // by the same outage doesn't reconnect in lockstep.
    const delay = exp / 2 + this.opts.random() * (exp / 2);
    this.attempt++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (this.topics.size > 0 && !this.socket && !this.connecting) {
        void this.connect();
      }
    }, delay);
  }

  private teardown(): void {
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.idleTimer);
    this.reconnectTimer = undefined;
    this.dropSocket();
    this.topicById.clear();
    this.attempt = 0;
  }
}
