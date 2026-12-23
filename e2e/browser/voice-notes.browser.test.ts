// Voice notes in the Inbox, end to end in a real Chromium, on the WAHA
// provider the live CRM uses today:
//
//   1. A customer's WhatsApp voice note arrives (WAHA webhook) and plays
//      in the chat.
//   2. The coach records voice notes with the mic button beside the
//      message box, the way WhatsApp works: tap to record hands-free,
//      hold to talk and let go to send, slide left to cancel, the bin to
//      throw a take away, Stop to listen first. Each time WAHA's
//      /api/sendVoice is asked to send it, and the file it is given is a
//      real Ogg/Opus voice note of the right length. Also on a phone.
//
// Chromium's fake microphone (a steady beep) stands in for a real one,
// and a small local server stands in for WAHA, so nothing leaves CI.
// Screenshots go to e2e-screenshots/voice-*.png.
import { mkdirSync, readFileSync } from 'node:fs';
import { createHmac, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page, type Route } from 'playwright';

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
  // An <audio> element streams its file with range requests, which a
  // fulfilled response can't serve. Let those go straight to the fake S3
  // (bucket.localhost resolves to this machine), which needs no CORS.
  if (req.resourceType() === 'media' && new URL(req.url()).hostname.endsWith('.localhost')) return route.continue();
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
  try {
    await expect
      .poll(() => audio.evaluate((a: HTMLAudioElement) => (a.readyState >= 1 && Number.isFinite(a.duration) ? a.duration : 0)), { timeout: 20_000 })
      .toBeGreaterThan(1);
  } catch (err) {
    // Say why the player didn't load, not just that it didn't.
    const why = await audio.evaluate(async (a: HTMLAudioElement) => {
      let fetched = '';
      try {
        const r = await fetch(a.currentSrc || a.src);
        const b = new Uint8Array(await r.arrayBuffer());
        fetched = `${r.status} ${r.headers.get('content-type')} ${b.length} bytes, starts ${String.fromCharCode(...b.slice(0, 4))}`;
      } catch (e) {
        fetched = `fetch failed: ${e}`;
      }
      return { src: a.src, currentSrc: a.currentSrc, readyState: a.readyState, networkState: a.networkState, duration: a.duration, error: a.error && `${a.error.code} ${a.error.message}`, canPlayOgg: a.canPlayType('audio/ogg; codecs=opus'), fetched };
    });
    console.log('audio player state', JSON.stringify(why));
    throw err;
  }
  // A message just sent is drawn again once the server confirms it, which
  // replaces its player; press play on whichever player is there now.
  await expect
    .poll(
      () =>
        audio.evaluate((a: HTMLAudioElement) => {
          a.muted = true;
          if (a.paused) void a.play().catch(() => {});
          return a.currentTime;
        }),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(0.3);
  await audio.evaluate((a: HTMLAudioElement) => a.pause());
}

/** The mic button, once any earlier voice note has finished uploading. */
async function micReady(on: Page = page) {
  const mic = on.getByRole('button', { name: 'Record a voice note' });
  await mic.waitFor({ timeout: 20_000 });
  await expect.poll(() => mic.isEnabled(), { timeout: 30_000 }).toBe(true);
  // The mic ignores presses for a moment after it appears (so a double tap
  // on Send can't start a recording).
  await on.waitForTimeout(900);
  return mic;
}

/** Wait until the microphone is actually open (not just the bar shown),
 *  so the timed waits that follow measure real recording. */
function live(on: Page = page) {
  return on.locator('[data-testid="voice-recorder"][data-phase="recording"]').waitFor({ timeout: 15_000 });
}

/** A real touch on a phone, through the browser's own touch input. */
const touchSessions = new WeakMap<Page, CDPSession>();
async function touch(on: Page, type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number) {
  // One session per page: a touch begun on one session can't end on another.
  let cdp = touchSessions.get(on);
  if (!cdp) {
    cdp = await on.context().newCDPSession(on);
    touchSessions.set(on, cdp);
  }
  await cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }],
  });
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
  // (expect.poll only works inside a test, so poll by hand here.)
  for (let tries = 0; ; tries++) {
    const r = await sql.query(
      `SELECT count(*)::int AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id
         JOIN contacts ct ON ct.id = c.contact_id
        WHERE ct.phone = $1 AND ct.account_id = $2 AND m.content_type = 'audio' AND m.media_url IS NOT NULL`,
      [PHONE, coach.accountId]
    );
    if (r.rows[0].n === 1) break;
    if (tries > 60) throw new Error(`the customer's voice note was not stored (found ${r.rows[0].n})`);
    await new Promise((res) => setTimeout(res, 500));
  }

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
  // A test that failed mid-recording must not leave the next one without a mic.
  beforeEach(async () => {
    const del = page?.getByRole('button', { name: 'Delete recording' });
    if (del && (await del.count())) await del.click();
  });

  it('plays a voice note the customer sent', async () => {
    await page.goto(`${inject('e2e').app}/inbox`);
    await page.getByText(NAME).first().click();
    await page.getByText('Hi coach, sending you a voice note about my diet').first().waitFor({ timeout: 20_000 });
    await expectPlays(page, 0);
    await snap(page, 'received-plays');
  });

  it('shows the mic where Send is while the box is empty, and Send once you type', async () => {
    const mic = page.getByRole('button', { name: 'Record a voice note' });
    await mic.waitFor();
    const box = page.getByPlaceholder(/Type a message/);
    const [boxRect, micRect] = [await box.boundingBox(), await mic.boundingBox()];
    expect(micRect!.x, 'mic sits to the right of the message box').toBeGreaterThan(boxRect!.x + boxRect!.width - 1);
    await snap(page, 'mic-in-composer');
    await box.fill('Sure, listening now');
    await page.getByRole('button', { name: 'Send', exact: true }).waitFor();
    expect(await mic.count()).toBe(0);
    await snap(page, 'send-when-typing');
    await box.fill('');
    await mic.waitFor();
  });

  it('tap the mic: records hands-free with a live level meter, and Send sends it', async () => {
    const before = wahaCalls.length;
    const audios = await page.locator('audio').count();
    await micReady();
    await page.getByRole('button', { name: 'Record a voice note' }).click();
    const bar = page.getByTestId('voice-recorder');
    await bar.waitFor({ timeout: 10_000 });
    await live();
    await page.waitForTimeout(3_200);
    await expect.poll(() => bar.innerText(), { timeout: 5_000 }).toMatch(/0:0[3-9]/);
    // The fake microphone beeps once a second; the meter shows the beeps.
    await expect
      .poll(
        () =>
          bar.getByTestId('voice-level').locator('span').evaluateAll((els) =>
            Math.max(...els.map((e) => parseFloat((e as HTMLElement).style.height) || 0)),
          ),
        { timeout: 5_000, message: 'level meter moves with the microphone' },
      )
      .toBeGreaterThan(20);
    await snap(page, 'tap-recording');
    await page.getByRole('button', { name: 'Send voice note' }).click();
    const call = await nextVoiceSend(before);
    await expectRealVoiceNote(call, 2.5);
    await expectPlays(page, audios);
    await snap(page, 'tap-sent');
  });

  it('hold the mic to talk, and let go to send', async () => {
    const before = wahaCalls.length;
    const audios = await page.locator('audio').count();
    const mic = await micReady();
    const r = (await mic.boundingBox())!;
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await page.mouse.down();
    await page.getByTestId('voice-recorder').waitFor({ timeout: 10_000 });
    await page.getByText('Slide left to cancel, let go to send').waitFor();
    await live();
    await page.waitForTimeout(2_500);
    await snap(page, 'hold-recording');
    await page.mouse.up();
    const call = await nextVoiceSend(before);
    await expectRealVoiceNote(call, 2);
    await expectPlays(page, audios);
    await snap(page, 'hold-sent');
  });

  it('sliding left while holding cancels, and nothing is sent', async () => {
    const before = wahaCalls.length;
    const audios = await page.locator('audio').count();
    const mic = await micReady();
    const r = (await mic.boundingBox())!;
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await page.mouse.down();
    await page.getByTestId('voice-recorder').waitFor({ timeout: 10_000 });
    await live();
    await page.waitForTimeout(1_500);
    await page.mouse.move(r.x - 160, r.y + r.height / 2, { steps: 8 });
    await page.getByTestId('voice-recorder').waitFor({ state: 'detached', timeout: 5_000 });
    await page.mouse.up();
    await page.waitForTimeout(3_000);
    expect(wahaCalls.slice(before).filter((c) => c.path === '/api/sendVoice')).toEqual([]);
    expect(await page.locator('audio').count()).toBe(audios);
  });

  it('the bin throws a take away; Stop lets you listen before sending', async () => {
    const before = wahaCalls.length;
    const audios = await page.locator('audio').count();
    await micReady();
    await page.getByRole('button', { name: 'Record a voice note' }).click();
    const bar = page.getByTestId('voice-recorder');
    await bar.waitFor({ timeout: 10_000 });
    await live();
    await page.waitForTimeout(1_200);
    await bar.getByRole('button', { name: 'Delete recording' }).click();
    await bar.waitFor({ state: 'detached' });
    await page.waitForTimeout(2_000);
    expect(wahaCalls.slice(before).filter((c) => c.path === '/api/sendVoice')).toEqual([]);

    await micReady();
    await page.getByRole('button', { name: 'Record a voice note' }).click();
    await bar.waitFor({ timeout: 10_000 });
    await live();
    await page.waitForTimeout(2_500);
    await bar.getByRole('button', { name: 'Stop and listen before sending' }).click();
    const draft = page.locator('div.rounded-xl.p-3:has(audio)').last();
    await draft.locator('audio').waitFor({ timeout: 20_000 });
    await expectPlays(page, audios);
    await snap(page, 'listen-before-sending');
    expect(wahaCalls.slice(before).filter((c) => c.path === '/api/sendVoice')).toEqual([]);
    await draft.getByRole('button', { name: 'Send', exact: true }).click();
    const call = await nextVoiceSend(before);
    await expectRealVoiceNote(call, 1.5);
    await expect.poll(() => page.locator('audio').count(), { timeout: 20_000 }).toBe(audios + 1);
  });

  it('works the same on a phone: mic on the right, tap to record, hold to talk, slide to cancel', async () => {
    const before = wahaCalls.length;
    const phone = await browser.newContext({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark', permissions: ['microphone'],
    });
    await phone.route(/^https?:\/\/[^/]+\.(localhost:\d+|s3[.-][^/]*amazonaws\.com)\//, routeS3);
    phone.on('page', (p) => p.on('pageerror', (e) => pageErrors.push(`${p.url()}: ${e.message}`)));
    await signIn(phone, coach);
    const p = await phone.newPage();
    await p.goto(`${inject('e2e').app}/inbox`);
    await p.getByText(NAME).first().click();
    const mic = p.getByRole('button', { name: 'Record a voice note' });
    await mic.waitFor({ timeout: 20_000 });
    await p.getByText('Hi coach, sending you a voice note about my diet').first().waitFor({ timeout: 20_000 });
    const phoneAudios = await p.locator('audio').count();
    const box = p.getByPlaceholder(/Type a message/);
    const [boxRect, micRect] = [await box.boundingBox(), await mic.boundingBox()];
    expect(micRect!.x, 'mic sits to the right of the message box on a phone').toBeGreaterThan(boxRect!.x + boxRect!.width - 1);
    expect(micRect!.x + micRect!.width).toBeLessThanOrEqual(390);
    await snap(p, 'phone-composer');
    await mic.tap();
    const bar = p.getByTestId('voice-recorder');
    await bar.waitFor({ timeout: 10_000 });
    await live(p);
    await p.waitForTimeout(2_500);
    const barRect = await bar.boundingBox();
    expect(barRect!.x + barRect!.width).toBeLessThanOrEqual(390);
    await snap(p, 'phone-recording');
    await p.getByRole('button', { name: 'Send voice note' }).tap();
    const call = await nextVoiceSend(before);
    await expectRealVoiceNote(call, 2);
    await expect.poll(() => p.locator('audio').count(), { timeout: 20_000 }).toBe(phoneAudios + 1);
    await p.waitForTimeout(1_500); // the sent note is drawn again once confirmed
    await p.locator('audio').last().evaluate((a) => a.scrollIntoView({ block: 'center' }));
    await snap(p, 'phone-sent');

    // Hold with a finger, talk, and lift it: sent straight away.
    const held = wahaCalls.length;
    let m = (await (await micReady(p)).boundingBox())!;
    let [x, y] = [m.x + m.width / 2, m.y + m.height / 2];
    await touch(p, 'touchStart', x, y);
    await p.getByText('Slide left to cancel, let go to send').waitFor({ timeout: 10_000 });
    await live(p);
    await p.waitForTimeout(2_500);
    await snap(p, 'phone-hold');
    await touch(p, 'touchEnd', x, y);
    await expectRealVoiceNote(await nextVoiceSend(held), 2);
    await expect.poll(() => p.locator('audio').count(), { timeout: 20_000 }).toBe(phoneAudios + 2);

    // Hold, then slide the finger left: thrown away, nothing sent.
    const slid = wahaCalls.length;
    m = (await (await micReady(p)).boundingBox())!;
    [x, y] = [m.x + m.width / 2, m.y + m.height / 2];
    await touch(p, 'touchStart', x, y);
    await p.getByTestId('voice-recorder').waitFor({ timeout: 10_000 });
    await live(p);
    await p.waitForTimeout(1_500);
    for (let i = 1; i <= 8; i++) await touch(p, 'touchMove', x - i * 20, y);
    await p.getByTestId('voice-recorder').waitFor({ state: 'detached', timeout: 5_000 });
    await touch(p, 'touchEnd', x - 160, y);
    await p.waitForTimeout(3_000);
    expect(wahaCalls.slice(slid).filter((c) => c.path === '/api/sendVoice')).toEqual([]);
    expect(await p.locator('audio').count()).toBe(phoneAudios + 2);

    // A quick second tap, with the microphone already warm: it keeps
    // recording hands-free (the tap must not land on Send voice note).
    const tapped = wahaCalls.length;
    await (await micReady(p)).tap();
    await live(p);
    await p.waitForTimeout(1_200);
    expect(await p.getByTestId('voice-recorder').isVisible()).toBe(true);
    expect(wahaCalls.slice(tapped).filter((c) => c.path === '/api/sendVoice')).toEqual([]);
    await p.getByRole('button', { name: 'Delete recording' }).tap();
    await p.getByTestId('voice-recorder').waitFor({ state: 'detached', timeout: 5_000 });
    await phone.close();
  }, 150_000);

  it('had no uncaught errors', () => {
    expect(pageErrors).toEqual([]);
  });
});
