/**
 * A Google Sheet's cells to leads. Pure, so it is tested on its own.
 */
import { createHash } from 'node:crypto';

import { cleanDetail, type LeadSourceDetail } from '@/lib/lead-source/sources';
import { normalizeFormPhone } from '@/lib/lead-source/website-form';
import { phoneVariants } from '@/lib/whatsapp/phone-utils';

import type { SheetColumns, SheetField } from './types';

/** A link from Share names no tab: Google then means the first one, whose id we don't know. */
export const FIRST_TAB = -1;

/**
 * The sheet and tab a pasted link points at. Only the id is kept (never
 * the address itself), so nothing but Google is ever fetched.
 */
export function parseSheetLink(input: string): { spreadsheetId: string; gid: number } | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'docs.google.com') return null;
  // /spreadsheets/d/<id>/..., or /spreadsheets/u/1/d/<id>/... from a second Google account.
  const id = /^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,100})(?:\/|$)/.exec(url.pathname)?.[1];
  if (!id) return null;
  const gid = /(?:^|[#&?])gid=(\d{1,15})/.exec(url.hash)?.[1] ?? url.searchParams.get('gid') ?? '';
  return { spreadsheetId: id, gid: /^\d{1,15}$/.test(gid) ? Number(gid) : FIRST_TAB };
}

export function sheetUrl(spreadsheetId: string, gid: number): string {
  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit${gid === FIRST_TAB ? '' : `#gid=${gid}`}`;
}

/** RFC 4180 CSV, as Google exports it: quoted cells may hold commas, quotes and line breaks. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (src[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** First match wins, in this order: Meta's own headings first, then what people write. */
const GUESSES: Record<SheetField, RegExp[]> = {
  phone: [/^phone number$/, /^whats ?app( (number|no))?$/, /^(phone|mobile|contact)( (number|no))?$/, /whats ?app/, /\b(phone|mobile)\b/, /\bcontact (number|no)\b/],
  name: [/^full name$/, /^name$/, /^(lead|customer|client|your) name$/, /^first name$/],
  email: [/^e ?mail( (address|id))?$/, /\be ?mail\b/],
  ad: [/^ad name$/, /^campaign name$/, /^form name$/, /^(ad|campaign)$/],
  lead_id: [/^id$/, /^lead id$/],
};

/** The row of headings: the first with anything in it. */
export function headingRow(cells: string[][]): number {
  return cells.findIndex((r) => r.some((c) => c.trim() !== ''));
}

/** The columns' headings, trimmed, without the empty ones. */
export function headings(cells: string[][]): string[] {
  const at = headingRow(cells);
  return at < 0 ? [] : [...new Set(cells[at].map((h) => h.trim()).filter(Boolean))];
}

export function guessColumns(heads: string[]): Partial<Record<SheetField, string>> {
  const out: Partial<Record<SheetField, string>> = {};
  const used = new Set<string>();
  for (const field of Object.keys(GUESSES) as SheetField[]) {
    for (const re of GUESSES[field]) {
      const hit = heads.find((h) => !used.has(h) && re.test(norm(h)));
      if (hit) {
        out[field] = hit;
        used.add(hit);
        break;
      }
    }
  }
  return out;
}

export interface SheetLead {
  key: string;
  row: number;
  name: string;
  phone: string;
  variants: string[];
  email: string | null;
  detail: LeadSourceDetail;
  notes: string;
}

export interface BadRow {
  key: string;
  row: number;
  name: string;
  phone: string;
}

/** Meta's own bookkeeping columns: not an answer the person gave. */
const NOT_ANSWERS =
  /^(id|lead id|created time|ad id|ad name|adset id|adset name|campaign id|campaign name|form id|form name|is organic|platform|lead status|inbox url)$/;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NOTES_MAX = 3000;

/** Meta writes "p:+9198..." and "l:123...": a prefix so Sheets keeps it as text. */
const bare = (v: string) => v.trim().replace(/^'/, '').replace(/^[a-z]{1,2}:(?=[+\d])/i, '');

/** Cut to length without halving an emoji, and without NULs: the database refuses either. */
const cut = (s: string, max: number) => s.replace(/\0/g, '').slice(0, max).toWellFormed();

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function sheetHash(cells: string[][]): string {
  return sha(JSON.stringify(cells));
}

/**
 * Every row with something in it, as a lead or as a row to fix. A lead
 * is known again by its id in the sheet, else by its number; so rows may
 * be sorted, moved or edited without coming in twice. Null when the
 * phone column, or the id column it had, isn't there (renamed or removed).
 */
export function readLeads(
  cells: string[][],
  columns: SheetColumns,
  defaultCountryCode: string | null,
): { leads: SheetLead[]; bad: BadRow[] } | null {
  const at = headingRow(cells);
  if (at < 0) return null;
  const heads = cells[at].map((h) => h.trim());
  const index = (field: SheetField) => (columns[field] ? heads.indexOf(columns[field]!) : -1);
  const col = { phone: index('phone'), name: index('name'), email: index('email'), ad: index('ad'), id: index('lead_id') };
  if (col.phone < 0) return null;
  // Without the ids every row would look new, so stop rather than guess.
  if (columns.lead_id && col.id < 0) return null;
  const named = (heading: string) => heads.findIndex((h) => norm(h) === heading);
  const meta = { ad_id: named('ad id'), form_id: named('form id'), form_name: named('form name') };
  const mapped = new Set([col.phone, col.name, col.email, col.ad, col.id]);

  const leads: SheetLead[] = [];
  const bad: BadRow[] = [];
  const seen = new Set<string>();
  for (let r = at + 1; r < cells.length; r++) {
    const get = (c: number) => (c >= 0 ? (cells[r][c] ?? '').trim() : '');
    if (!cells[r].some((c) => c.trim() !== '')) continue;
    const rawPhone = get(col.phone);
    const name = cut(get(col.name).replace(/\s+/g, ' '), 120);
    const phone = normalizeFormPhone(bare(rawPhone), defaultCountryCode);
    if (!phone) {
      const key = `bad:${sha(JSON.stringify([rawPhone, name, get(col.id)])).slice(0, 40)}`;
      if (!seen.has(key)) bad.push({ key, row: r + 1, name, phone: cut(rawPhone, 100) });
      seen.add(key);
      continue;
    }
    const id = cut(bare(get(col.id)), 150);
    const key = id ? `id:${id}` : `tel:${phone}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const email = get(col.email).toLowerCase();
    const notes = cut(heads
      .map((h, c) => (h && !mapped.has(c) && !NOT_ANSWERS.test(norm(h)) && get(c) ? `${h}: ${get(c)}` : ''))
      .filter(Boolean)
      .join('\n'), NOTES_MAX);
    leads.push({
      key,
      row: r + 1,
      name,
      phone,
      variants: phoneVariants(phone),
      email: EMAIL_RE.test(email) ? cut(email, 200) : null,
      detail: cleanDetail({
        ad_name: get(col.ad),
        ad_id: bare(get(meta.ad_id)),
        form_id: bare(get(meta.form_id)),
        form_name: get(meta.form_name) || get(col.ad),
      }),
      notes,
    });
  }
  return { leads, bad };
}
