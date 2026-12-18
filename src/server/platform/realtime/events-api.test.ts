import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isRealtimeConfigured,
  publish,
  publishToUsers,
  regionFromDomain,
  resetRealtimeForTests,
  userChannel,
} from './events-api';

const DOMAIN = 'abc123.appsync-api.ap-south-1.amazonaws.com';
const SUB = '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0';
const credentials = {
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
};

function okResponse(body: unknown = { successful: [], failed: [] }) {
  return new Response(JSON.stringify(body), { status: 200 });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubEnv('EVENTS_HTTP_DOMAIN', DOMAIN);
  vi.stubEnv('EVENTS_REGION', '');
  fetchMock = vi.fn(async () => okResponse());
  resetRealtimeForTests({ fetch: fetchMock as typeof fetch, credentials });
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetRealtimeForTests();
});

function requestBody(call: number) {
  const init = fetchMock.mock.calls[call][1] as RequestInit;
  return JSON.parse(String(init.body)) as { channel: string; events: string[] };
}

describe('userChannel', () => {
  it('builds /user/<sub>/<topic>', () => {
    expect(userChannel(SUB, 'messages')).toBe(`/user/${SUB}/messages`);
    expect(userChannel(SUB, 'inbox/typing')).toBe(`/user/${SUB}/inbox/typing`);
  });

  it.each([
    ['', 'messages'],
    ['a/b', 'messages'],
    [SUB, 'a/b/c/d'],
    [SUB, ''],
    [SUB, 'bad topic'],
    ['*', 'messages'],
  ])('rejects sub=%j topic=%j', (sub, topic) => {
    expect(() => userChannel(sub, topic)).toThrow(/Invalid realtime channel/);
  });
});

describe('regionFromDomain', () => {
  it('reads the region from the default domain', () => {
    expect(regionFromDomain(DOMAIN)).toBe('ap-south-1');
    expect(regionFromDomain('events.example.com')).toBeUndefined();
  });
});

describe('publish', () => {
  it('is a no-op when EVENTS_HTTP_DOMAIN is unset', async () => {
    vi.stubEnv('EVENTS_HTTP_DOMAIN', '');
    expect(isRealtimeConfigured()).toBe(false);
    await expect(
      publish([{ sub: SUB, topic: 'messages', payload: { a: 1 } }])
    ).resolves.toEqual({ published: 0, failed: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('POSTs a SigV4-signed request to /event', async () => {
    const result = await publish([
      { sub: SUB, topic: 'messages', payload: { id: 'm1' } },
    ]);
    expect(result).toEqual({ published: 1, failed: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://${DOMAIN}/event`);
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/ap-south-1\/appsync\/aws4_request, SignedHeaders=.*host.*, Signature=[0-9a-f]{64}$/
    );
    expect(headers['x-amz-date']).toMatch(/^\d{8}T\d{6}Z$/);
    expect(headers['x-amz-content-sha256']).toMatch(/^[0-9a-f]{64}$/);
    // Host is set by fetch itself.
    expect(headers.host).toBeUndefined();
    expect(requestBody(0)).toEqual({
      channel: `/user/${SUB}/messages`,
      events: [JSON.stringify({ id: 'm1' })],
    });
  });

  it('prefers EVENTS_REGION for a custom domain', async () => {
    vi.stubEnv('EVENTS_HTTP_DOMAIN', 'events.example.com');
    vi.stubEnv('EVENTS_REGION', 'eu-west-1');
    await publish([{ sub: SUB, topic: 'messages', payload: 1 }]);
    const headers = (fetchMock.mock.calls[0][1] as RequestInit)
      .headers as Record<string, string>;
    expect(headers.authorization).toContain('/eu-west-1/appsync/');
  });

  it('batches 5 events per request per channel', async () => {
    const events = Array.from({ length: 7 }, (_, i) => ({
      sub: SUB,
      topic: 'messages',
      payload: { i },
    }));
    events.push({ sub: SUB, topic: 'presence', payload: { i: 99 } });
    const result = await publish(events);
    expect(result.published).toBe(8);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const sizes = fetchMock.mock.calls
      .map((_, i) => requestBody(i))
      .map((b) => `${b.channel.split('/').pop()}:${b.events.length}`)
      .sort();
    expect(sizes).toEqual(['messages:2', 'messages:5', 'presence:1']);
  });

  it('counts per-event failures reported with a 200', async () => {
    fetchMock.mockResolvedValueOnce(
      okResponse({ successful: [{}], failed: [{ index: 1 }] })
    );
    const result = await publish([
      { sub: SUB, topic: 'messages', payload: 1 },
      { sub: SUB, topic: 'messages', payload: 2 },
    ]);
    expect(result).toEqual({ published: 1, failed: 1 });
  });

  it('throws an AggregateError when a request fails, after sending the rest', async () => {
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { channel: string };
      return body.channel.endsWith('/messages')
        ? new Response('denied', { status: 403 })
        : okResponse();
    });
    await expect(
      publish([
        { sub: SUB, topic: 'messages', payload: 1 },
        { sub: SUB, topic: 'presence', payload: 2 },
      ])
    ).rejects.toThrow(/1 of 2 publish requests failed/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects an invalid channel before sending anything', async () => {
    await expect(
      publish([{ sub: '../other', topic: 'messages', payload: 1 }])
    ).rejects.toThrow(/Invalid realtime channel/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('publishToUsers', () => {
  it('sends each payload to each distinct user', async () => {
    const other = SUB.replace('0f', 'aa');
    await publishToUsers([SUB, other, SUB], 'messages', [{ a: 1 }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const channels = [requestBody(0).channel, requestBody(1).channel].sort();
    expect(channels).toEqual(
      [`/user/${SUB}/messages`, `/user/${other}/messages`].sort()
    );
  });
});
