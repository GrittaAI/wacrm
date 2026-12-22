// Voice notes in the Inbox, end to end in a real Chromium, on the WAHA
// provider the live CRM uses today:
//
//   1. A customer's WhatsApp voice note arrives (WAHA webhook) and plays
//      in the chat.
//   2. The coach records a voice note with the microphone and sends it.
//      WAHA's /api/sendVoice is asked to send it, and the file it is
//      given is a real Ogg/Opus voice note of the right length.
//
// Chromium's fake microphone (a steady beep) stands in for a real one,
// and a small local server stands in for WAHA, so nothing leaves CI.
// Screenshots go to e2e-screenshots/voice-*.png.
import { mkdirSync, readFileSync } from 'node:fs';
import { createHmac, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import { chromium, type Browser, type BrowserContext, type Page, type Route } from 'playwright';

import { encrypt } from '@/lib/whatsapp/encryption';

import { createCoach, pgClient, type Coach } from '../session';

const OUT = path.resolve(__dirname, '../../e2e-screenshots');
const FIXTURE = readFileSync(path.resolve(__dirname, '../fixtures/voice-note.ogg'));
const WAHA_PORT = 4592;
const WAHA_URL = `http://localhost:${WAHA_PORT}`;
const ROUTING_KEY = `waha_${randomBytes(16).toString('hex')}`;
const WEBHOOK_SECRET = 'e2e-waha-webhook-secret';
const PHONE = `9197${String(Date.now()).slice(-8)}`;
const NAME = 'Kabir Malhotra';

interface WahaCall {
  path: string;
  body: Record<string, unknown>;
}

let browser: Browser;
let ctx: BrowserContext;
let page: Page;
let coach: Coach;
let waha: Server;
const wahaCalls: WahaCall[] = [];
const sql = pgClient();
const pageErrors: string[] = [];
let shot = 0;

async function snap(p: Page, name: string) {
  shot += 1;
  await p.screenshot({ path: path.join(OUT, `voice-${String(shot).padStart(2, '0')}-${name}.png`), animations: 'disabled' });
}

/** A stand-in WAHA server: serves the customer's voice note and records what the CRM asks it to send. */
function startFakeWaha(): Promise<Server> {
  const server = createServer((req, res) => {
    const url = req.url ?? '/';
    if (req.method === 'GET' && url.startsWith('/api/files/')) {
      res.writeHead(200, { 'content-type': 'audio/ogg; codecs=opus', 'content-length': FIXTURE.length });
      res.end(FIXTURE);
      return;
    }
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      let body: Record<string, unknown> = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        // not JSON
      }
      wahaCalls.push({ path: url, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      if (/^\/api\/send/.test(url)) {
        res.end(JSON.stringify({ id: `true_${PHONE}@c.us_3EB0${randomBytes(8).toString('hex').toUpperCase()}` }));
      } else {
        res.end('{}');
      }
    });
  });
  return new Promise((resolve) => server.listen(WAHA_PORT, () => resolve(server)));
}

/** Post a signed WAHA webhook event, the way the WAHA server does. */
async function wahaEvent(payload: Record<string, unknown>) {
  const body = JSON.stringify({ event: 'message', session: 'default', timestamp: Date.now(), payload });
  const sig = createHmac('sha512', WEBHOOK_SECRET).update(body).digest('hex');
  const res = await fetch(new URL(`/api/waha/webhook/${ROUTING_KEY}`, inject('e2e').app), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-webhook-hmac': sig },
    body,
  });
  expect(res.status).toBe(200);
}

function inbound(extra: Record<string, unknown>) {
  return wahaEvent({
    id: `false_${PHONE}@c.us_3EB0${randomBytes(8).toString('hex').toUpperCase()}`,
    timestamp: Math.floor(Date.now() / 1000),
    from: `${PHONE}@c.us`,
    fromMe: false,
    _data: { notifyName: NAME },
    ...extra,
  });
}

/** Presigned S3 URL (virtual-hosted, at the local fake) → the fake's path-style URL. */
function s3ToFake(href: string): string {
  const u = new URL(href);
  const bucket = u.hostname.split('.')[0];
  return `${inject('e2e').fake}/${bucket}${u.pathname}${u.search}`;
}

async function routeS3(route: Route) {
  const req = route.request();
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, PUT, HEAD',
    'access-control-allow-headers': '*',
  };
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors, body: '' });
  const res = await route.fetch({ url: s3ToFake(req.url()) });
  return route.fulfill({ response: res, headers: { ...res.headers(), ...cors } });
}

/** Seconds of audio in an Ogg/Opus file, from the last page's granule position (48 kHz). */
function oggOpusSeconds(buf: Buffer): number {
  const last = buf.lastIndexOf(Buffer.from('OggS'));
  if (last < 0) return 0;
  const granule = buf.readBigUInt64LE(last + 6);
  const preSkip = buf.indexOf(Buffer.from('OpusHead')) >= 0 ? buf.readUInt16LE(buf.indexOf(Buffer.from('OpusHead')) + 10) : 0;
  return (Number(granule) - preSkip) / 48_000;
}

/** Wait for WAHA to be asked to send a voice note, after `since` earlier calls. */
async function nextVoiceSend(since: number): Promise<WahaCall> {
  await expect
    .poll(() => wahaCalls.slice(since).filter((c) => c.path === '/api/sendVoice').length, { timeout: 30_000 })
    .toBeGreaterThan(0);
  return wahaCalls.slice(since).find((c) => c.path === '/api/sendVoice')!;
}

/** The voice note WAHA was handed is a real Ogg/Opus file of about the recorded length. */
async function expectRealVoiceNote(call: WahaCall, minSeconds: number) {
  expect(call.body.chatId).toBe(`${PHONE}@c.us`);
  const file = call.body.file as { url: string; mimetype: string };
  expect(file.mimetype).toMatch(/^audio\/ogg/);
  const res = await fetch(s3ToFake(file.url));
  expect(res.status).toBe(200);
  const bytes = Buffer.from(await res.arrayBuffer());
  expect(bytes.subarray(0, 4).toString('latin1')).toBe('OggS');
  expect(bytes.includes(Buffer.from('OpusHead'))).toBe(true);
  const secs = oggOpusSeconds(bytes);
  expect(secs).toBeGreaterThanOrEqual(minSeconds);
  expect(secs).toBeLessThan(minSeconds + 8);
  return secs;
}

/** The n-th voice player in the open chat loads and actually plays. */
async function expectPlays(p: Page, index: number) {
  const audio = p.locator('audio').nth(index);
  await audio.waitFor({ state: 'attached', timeout: 20_000 });
  await expect
    .poll(() => audio.evaluate((a: HTMLAudioElement) => (a.readyState >= 1 && Number.isFinite(a.duration) ? a.duration : 0)), { timeout: 20_000 })
    .toBeGreaterThan(1);
  await audio.evaluate((a: HTMLAudioElement) => {
    a.muted = true;
    return a.play();
  });
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.currentTime), { timeout: 10_000 }).toBeGreaterThan(0.3);
  await audio.evaluate((a: HTMLAudioElement) => a.pause());
}

function signIn(context: BrowserContext, who: Coach) {
  const cookies = who.cookie.split('; ').map((pair) => {
    const i = pair.indexOf('=');
    return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' as const };
  });
  return context.addCookies(cookies);
}

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  await sql.connect();
  waha = await startFakeWaha();
  coach = await createCoach('Voice Coach');
  await sql.query(
    `INSERT INTO whatsapp_config (user_id, account_id, provider, phone_number_id, access_token, status, connected_at,
                                  waha_base_url, waha_session, waha_webhook_secret, waha_phone)
     VALUES ($1, $2, 'waha', $3, $4, 'connected', now(), $5, 'default', $6, '919900000000')`,
    [coach.id, coach.accountId, ROUTING_KEY, encrypt('e2e-waha-api-key'), WAHA_URL, encrypt(WEBHOOK_SECRET)]
  );

  await inbound({ body: 'Hi coach, sending you a voice note about my diet' });
  await inbound({
    body: '',
    hasMedia: true,
    media: { url: 'http://localhost:3000/api/files/default/voice-from-kabir.oga', mimetype: 'audio/ogg; codecs=opus' },
    _data: { notifyName: NAME, type: 'ptt' },
  });
  // The voice note is copied into storage after the webhook answers; wait for it.
  await expect
    .poll(async () => {
      const r = await sql.query(
        `SELECT count(*)::int AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id
           JOIN contacts ct ON ct.id = c.contact_id
          WHERE ct.phone = $1 AND ct.account_id = $2 AND m.content_type = 'audio' AND m.media_url IS NOT NULL`,
        [PHONE, coach.accountId]
      );
      return r.rows[0].n;
    }, { timeout: 30_000 })
    .toBe(1);

  browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  });
  ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', permissions: ['microphone'] });
  await ctx.route(/^https?:\/\/[^/]+\.(localhost:\d+|s3[.-][^/]*amazonaws\.com)\//, routeS3);
  ctx.on('page', (p) => p.on('pageerror', (e) => pageErrors.push(`${p.url()}: ${e.message}`)));
  await signIn(ctx, coach);
  page = await ctx.newPage();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await new Promise((r) => waha?.close(r));
  await sql.end();
});

describe('voice notes in the Inbox (WAHA)', () => {
  it('plays a voice note the customer sent', async () => {
    await page.goto(`${inject('e2e').app}/inbox`);
    await page.getByText(NAME).first().click();
    await page.getByText('Hi coach, sending you a voice note about my diet').first().waitFor({ timeout: 20_000 });
    await expectPlays(page, 0);
    await snap(page, 'received-plays');
  });

  it('records with the microphone and sends it as a WhatsApp voice note (attach menu)', async () => {
    const before = wahaCalls.length;
    await page.getByTitle('Attach media').click();
    await page.getByRole('menuitem', { name: 'Voice note' }).click();
    await page.getByText(/Recording…/).waitFor({ timeout: 10_000 });
    await page.waitForTimeout(3_000);
    await snap(page, 'attach-recording');
    await page.getByTitle('Stop and attach').click();
    const draft = page.locator('div.rounded-xl.p-3:has(audio)').last();
    await draft.locator('audio').waitFor({ timeout: 20_000 });
    await snap(page, 'attach-draft');
    await draft.locator('button').last().click();
    const call = await nextVoiceSend(before);
    await expectRealVoiceNote(call, 2);
    await expectPlays(page, 1);
    await snap(page, 'attach-sent');
  });

  it('had no uncaught errors', () => {
    expect(pageErrors).toEqual([]);
  });
});
