import 'server-only';
import { createSign } from 'node:crypto';

import { FIRST_TAB, parseCsv } from './parse';
import { LeadSheetError, type SheetAccess } from './types';

/**
 * Reading a Google Sheet, two ways:
 *  - 'email': the sheet is shared with our address, a Google service
 *    account (GOOGLE_SHEETS_CLIENT_EMAIL, GOOGLE_SHEETS_PRIVATE_KEY, from
 *    Secrets Manager), and read through the Sheets API;
 *  - 'link': it is open to anyone with the link, and read as the CSV any
 *    visitor can download. Needs no Google account of ours.
 * Read only: nothing here writes to a sheet.
 */

const TIMEOUT_MS = 10_000;
/** About 20,000 leads. */
export const MAX_BYTES = 8 * 1024 * 1024;
export const MAX_ROWS = 20_000;

export interface SheetTab {
  spreadsheetId: string;
  gid: number;
}

/** The address to share sheets with, once a founder has set it up. */
export function sheetsEmail(): string | null {
  const email = process.env.GOOGLE_SHEETS_CLIENT_EMAIL?.trim();
  return email && process.env.GOOGLE_SHEETS_PRIVATE_KEY ? email : null;
}

async function call(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new LeadSheetError('unavailable');
  }
}

/** The body, stopped past MAX_BYTES whatever the headers say. */
async function readText(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel().catch(() => {});
        throw new LeadSheetError('too_big');
      }
      chunks.push(value);
    }
  } catch (err) {
    throw err instanceof LeadSheetError ? err : new LeadSheetError('unavailable');
  }
  return Buffer.concat(chunks).toString('utf8');
}

let token: { value: string; email: string; until: number } | null = null;

export function __resetGoogleTokenForTests() {
  token = null;
}

/** An access token for the service account (an hour long, kept until shortly before it ends). */
async function accessToken(email: string): Promise<string> {
  if (token && token.email === email && token.until > Date.now()) return token.value;
  const now = Math.floor(Date.now() / 1000);
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  // batchGetByDataFilter doesn't take the read-only scope. What the
  // address may really do is what each sheet is shared as (Viewer).
  const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({
    iss: email,
    scope: 'https://www.googleapis.com/auth/spreadsheets',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  let signature: string;
  try {
    // Pasted into a JSON secret, the key's line breaks may arrive as \n.
    const key = process.env.GOOGLE_SHEETS_PRIVATE_KEY!.replace(/\\n/g, '\n');
    signature = createSign('RSA-SHA256').update(unsigned).sign(key, 'base64url');
  } catch {
    console.error('[lead-sheets] GOOGLE_SHEETS_PRIVATE_KEY is not a usable private key');
    throw new LeadSheetError('unavailable');
  }
  const res = await call('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`,
    }),
  });
  const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
  if (!res.ok || !body?.access_token) {
    console.error('[lead-sheets] Google refused the service account:', res.status);
    throw new LeadSheetError('unavailable');
  }
  token = { value: body.access_token, email, until: Date.now() + ((body.expires_in ?? 3600) - 300) * 1000 };
  return token.value;
}

function apiError(status: number): LeadSheetError {
  if (status === 403 || status === 401) return new LeadSheetError('not_shared');
  if (status === 404 || status === 400) return new LeadSheetError('not_found');
  return new LeadSheetError('unavailable', `google ${status}`);
}

function checkSize(cells: string[][]): string[][] {
  if (cells.length > MAX_ROWS) throw new LeadSheetError('too_big');
  return cells;
}

async function readShared(tab: SheetTab): Promise<string[][]> {
  const email = sheetsEmail();
  if (!email) throw new LeadSheetError('not_shared');
  const bearer = await accessToken(email);
  const res = await call(`https://sheets.googleapis.com/v4/spreadsheets/${tab.spreadsheetId}/values:batchGetByDataFilter`, {
    method: 'POST',
    headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
    // By the tab's id, so renaming the tab changes nothing.
    body: JSON.stringify({ dataFilters: [{ gridRange: { sheetId: tab.gid } }], valueRenderOption: 'FORMATTED_VALUE' }),
  });
  if (!res.ok) throw apiError(res.status);
  let body: { valueRanges?: { valueRange?: { values?: unknown[][] } }[] };
  try {
    body = JSON.parse(await readText(res));
  } catch (err) {
    throw err instanceof LeadSheetError ? err : new LeadSheetError('unavailable');
  }
  const values = body.valueRanges?.[0]?.valueRange?.values ?? [];
  return checkSize(values.map((r) => r.map((c) => (c === null || c === undefined ? '' : String(c)))));
}

async function readOpen(tab: SheetTab): Promise<{ cells: string[][]; title: string }> {
  const res = await call(`https://docs.google.com/spreadsheets/d/${tab.spreadsheetId}/export?format=csv${tab.gid === FIRST_TAB ? '' : `&gid=${tab.gid}`}`);
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw apiError(res.status);
  }
  // A sheet that isn't open answers with Google's sign-in page.
  if (!(res.headers.get('content-type') ?? '').includes('text/csv')) {
    await res.body?.cancel().catch(() => {});
    throw new LeadSheetError('not_shared');
  }
  return { cells: checkSize(parseCsv(await readText(res))), title: fileTitle(res.headers.get('content-disposition')) };
}

/** "Leads - Sheet1.csv" in the download's name: the sheet's title and tab. */
function fileTitle(disposition: string | null): string {
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? '')?.[1];
  if (!star) return '';
  try {
    return decodeURIComponent(star).replace(/\.csv$/i, '').slice(0, 200);
  } catch {
    return '';
  }
}

export async function readSheet(tab: SheetTab, access: SheetAccess): Promise<string[][]> {
  return access === 'email' ? readShared(tab) : (await readOpen(tab)).cells;
}

/**
 * A sheet just pasted: tried as shared with our address first (the safer
 * way), then as open to anyone with the link.
 */
export async function openSheet(
  tab: SheetTab,
): Promise<{ access: SheetAccess; gid: number; title: string; cells: string[][] }> {
  const email = sheetsEmail();
  if (email) {
    try {
      const res = await call(
        `https://sheets.googleapis.com/v4/spreadsheets/${tab.spreadsheetId}?fields=properties.title,sheets.properties(sheetId,index)`,
        { headers: { authorization: `Bearer ${await accessToken(email)}` } },
      );
      if (!res.ok) throw apiError(res.status);
      const body = (await res.json().catch(() => null)) as {
        properties?: { title?: string };
        sheets?: { properties?: { sheetId?: number; index?: number } }[];
      } | null;
      // The API needs the tab's id, so the first tab is looked up once, here.
      const first = body?.sheets?.find((s) => (s.properties?.index ?? 0) === 0)?.properties?.sheetId ?? 0;
      const gid = tab.gid === FIRST_TAB ? first : tab.gid;
      const cells = await readShared({ ...tab, gid });
      return { access: 'email', gid, title: (body?.properties?.title ?? '').slice(0, 200).toWellFormed(), cells };
    } catch (err) {
      if (!(err instanceof LeadSheetError) || err.code === 'too_big') throw err;
    }
  }
  return { access: 'link', gid: tab.gid, ...(await readOpen(tab)) };
}
