import { generateKeyPairSync } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { __resetGoogleTokenForTests, openSheet, readSheet, sheetsEmail } from './google';

const TAB = { spreadsheetId: 'S'.repeat(30), gid: 5 };
const csv = (body: string) =>
  new Response(body, { headers: { 'content-type': 'text/csv', 'content-disposition': "attachment; filename=\"L.csv\"; filename*=UTF-8''My%20leads.csv" } });

let calls: string[];
function google(answer: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(url);
    return answer(url, init);
  }));
}
beforeEach(() => {
  calls = [];
  __resetGoogleTokenForTests();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function withAccount() {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  vi.stubEnv('GOOGLE_SHEETS_CLIENT_EMAIL', 'leads@x.iam.gserviceaccount.com');
  // As it sits in a JSON secret: line breaks written as \n.
  vi.stubEnv('GOOGLE_SHEETS_PRIVATE_KEY', String(privateKey.export({ type: 'pkcs8', format: 'pem' })).replace(/\n/g, '\\n'));
}

describe('a sheet open to anyone with the link', () => {
  it('is read as CSV, with its title', async () => {
    google(() => csv('Phone\r\n1'));
    expect(sheetsEmail()).toBeNull();
    expect(await openSheet(TAB)).toEqual({ access: 'link', gid: 5, title: 'My leads', cells: [['Phone'], ['1']] });
    expect(calls).toEqual([`https://docs.google.com/spreadsheets/d/${TAB.spreadsheetId}/export?format=csv&gid=5`]);
  });
  it('says not_shared when Google answers with its sign-in page', async () => {
    google(() => new Response('<html>', { headers: { 'content-type': 'text/html' } }));
    await expect(readSheet(TAB, 'link')).rejects.toMatchObject({ code: 'not_shared' });
  });
  it.each([[404, 'not_found'], [401, 'not_shared'], [429, 'unavailable'], [500, 'unavailable']])('%i is %s', async (status, code) => {
    google(() => new Response('', { status }));
    await expect(readSheet(TAB, 'link')).rejects.toMatchObject({ code });
  });
  it('a network failure is unavailable', async () => {
    google(() => Promise.reject(new Error('down')));
    await expect(readSheet(TAB, 'link')).rejects.toMatchObject({ code: 'unavailable' });
  });
  it('stops at too many rows', async () => {
    google(() => csv('1\n'.repeat(20_001)));
    await expect(readSheet(TAB, 'link')).rejects.toMatchObject({ code: 'too_big' });
  });
});

describe('a sheet shared with our address', () => {
  const api = (url: string) => {
    if (url.includes('oauth2')) return Response.json({ access_token: 'tok', expires_in: 3600 });
    if (url.includes('batchGetByDataFilter')) return Response.json({ valueRanges: [{ valueRange: { values: [['Phone', null], [12]] } }] });
    return Response.json({ properties: { title: 'Shared leads' }, sheets: [{ properties: { sheetId: 77, index: 0 } }, { properties: { sheetId: 5, index: 1 } }] });
  };
  it('is read through the API, signing in once', async () => {
    withAccount();
    google(api);
    expect(await openSheet(TAB)).toEqual({ access: 'email', gid: 5, title: 'Shared leads', cells: [['Phone', ''], ['12']] });
    await readSheet(TAB, 'email');
    expect(calls.filter((u) => u.includes('oauth2'))).toHaveLength(1);
  });
  it('finds the first tab when the link names none', async () => {
    withAccount();
    google(api);
    expect(await openSheet({ ...TAB, gid: -1 })).toMatchObject({ access: 'email', gid: 77 });
  });
  it('falls back to the open link when it is not shared with us', async () => {
    withAccount();
    google((url) => (url.includes('docs.google.com') ? csv('Phone') : url.includes('oauth2') ? api(url) : new Response('{}', { status: 403 })));
    expect(await openSheet(TAB)).toMatchObject({ access: 'link' });
  });
  it('a broken key is unavailable, not the coach\'s problem', async () => {
    vi.stubEnv('GOOGLE_SHEETS_CLIENT_EMAIL', 'a@b');
    vi.stubEnv('GOOGLE_SHEETS_PRIVATE_KEY', 'junk');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    google(api);
    await expect(readSheet(TAB, 'email')).rejects.toMatchObject({ code: 'unavailable' });
  });
});
