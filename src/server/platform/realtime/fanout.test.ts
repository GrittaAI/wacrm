import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetRealtimeForTests } from './events-api';
import { publishToAccount, publishToConversation, publishToUser } from './fanout';
import {
  accountMemberSubs,
  forgetAccountMembers,
  MEMBERS_CACHE_TTL_MS,
  setConversationAudienceLookupForTests,
  setMemberLookupForTests,
} from './members';

const DOMAIN = 'abc123.appsync-api.ap-south-1.amazonaws.com';
const ACCOUNT = '11111111-1111-1111-1111-111111111111';
const credentials = { accessKeyId: 'AKID', secretAccessKey: 'secret' };

let fetchMock: ReturnType<typeof vi.fn>;
let lookup: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubEnv('EVENTS_HTTP_DOMAIN', DOMAIN);
  fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
  resetRealtimeForTests({ fetch: fetchMock as typeof fetch, credentials });
  lookup = vi.fn(async () => ['sub-a', 'sub-b']);
  setMemberLookupForTests(lookup as (id: string) => Promise<string[]>);
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetRealtimeForTests();
  setMemberLookupForTests();
});

function channels(): string[] {
  return fetchMock.mock.calls
    .map((c) => JSON.parse(String((c[1] as RequestInit).body)).channel)
    .sort();
}

describe('publishToAccount', () => {
  it('fans an event out to every member of the account', async () => {
    const result = await publishToAccount(ACCOUNT, 'messages', [{ id: 'm1' }]);
    expect(lookup).toHaveBeenCalledWith(ACCOUNT);
    expect(result).toEqual({ published: 2, failed: 0 });
    expect(channels()).toEqual(['/user/sub-a/messages', '/user/sub-b/messages']);
  });

  it('skips the membership lookup while realtime is not configured', async () => {
    vi.stubEnv('EVENTS_HTTP_DOMAIN', '');
    await publishToAccount(ACCOUNT, 'messages', [{ id: 'm1' }]);
    expect(lookup).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('publishes nothing for an account without members', async () => {
    lookup.mockResolvedValueOnce([]);
    await expect(
      publishToAccount(ACCOUNT, 'messages', [{ id: 'm1' }])
    ).resolves.toEqual({ published: 0, failed: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('publishToUser', () => {
  it('publishes to one user only', async () => {
    await publishToUser('sub-z', 'notifications', [{ id: 'n1' }]);
    expect(lookup).not.toHaveBeenCalled();
    expect(channels()).toEqual(['/user/sub-z/notifications']);
  });
});

describe('accountMemberSubs', () => {
  it('caches members briefly', async () => {
    await accountMemberSubs(ACCOUNT, 1_000);
    await accountMemberSubs(ACCOUNT, 1_000 + MEMBERS_CACHE_TTL_MS - 1);
    expect(lookup).toHaveBeenCalledTimes(1);
    await accountMemberSubs(ACCOUNT, 1_000 + MEMBERS_CACHE_TTL_MS + 1);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('forgets an account on demand', async () => {
    await accountMemberSubs(ACCOUNT, 1_000);
    forgetAccountMembers(ACCOUNT);
    await accountMemberSubs(ACCOUNT, 1_000);
    expect(lookup).toHaveBeenCalledTimes(2);
  });
});

describe('publishToConversation', () => {
  afterEach(() => setConversationAudienceLookupForTests());

  it('sends only to the conversation\'s audience, looked up every time', async () => {
    const audience = vi.fn(async () => ['sub-admin', 'sub-assignee']);
    setConversationAudienceLookupForTests(audience);
    await publishToConversation(ACCOUNT, 'conv-1', 'messages', [{ id: 'm1' }]);
    await publishToConversation(ACCOUNT, 'conv-1', 'messages', [{ id: 'm2' }]);
    expect(audience).toHaveBeenCalledTimes(2);
    expect(audience).toHaveBeenCalledWith(ACCOUNT, 'conv-1');
    expect(lookup).not.toHaveBeenCalled();
    expect(new Set(channels())).toEqual(
      new Set(['/user/sub-admin/messages', '/user/sub-assignee/messages'])
    );
  });

  it('does no lookup while realtime is off', async () => {
    vi.stubEnv('EVENTS_HTTP_DOMAIN', '');
    resetRealtimeForTests({ fetch: fetchMock as typeof fetch, credentials });
    const audience = vi.fn(async () => ['sub-a']);
    setConversationAudienceLookupForTests(audience);
    await publishToConversation(ACCOUNT, 'conv-1', 'messages', [{ id: 'm1' }]);
    expect(audience).not.toHaveBeenCalled();
  });
});
