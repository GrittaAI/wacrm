/**
 * Lead source (migration 080): where a person first came from, on every
 * contact and every card. The list is fixed (the database checks it);
 * the words are in messages/*.json under LeadSource.sources.
 *
 * This file is pure so the detection rules are tested on their own.
 */

export const LEAD_SOURCES = [
  'whatsapp',
  'meta_ad',
  'meta_lead_form',
  'website',
  'referral',
  'manual',
  'import',
  'other',
] as const;

export type LeadSource = (typeof LEAD_SOURCES)[number];

/** Sources a person may pick by hand (all of them; the automatic ones too, to correct a wrong guess). */
export const PICKABLE_LEAD_SOURCES: readonly LeadSource[] = LEAD_SOURCES;

export function isLeadSource(value: unknown): value is LeadSource {
  return typeof value === 'string' && (LEAD_SOURCES as readonly string[]).includes(value);
}

/**
 * What is kept with a source (lead_source_detail). Every key is
 * optional; a source fills the ones it knows.
 */
export interface LeadSourceDetail {
  /** Meta ad (click to WhatsApp): the ad's id, headline, link and kind ('ad' or 'post'). */
  ad_id?: string;
  ad_name?: string;
  ad_url?: string;
  ad_type?: string;
  /** Meta lead form (part 7). */
  form_id?: string;
  form_name?: string;
  /** Website: the page the form was on, and where the visitor came from. */
  page_url?: string;
  referrer?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_term?: string;
  utm_content?: string;
  /** Referral: the contact who sent them. */
  referred_by_contact_id?: string;
  /** Other (or any source): a short note. */
  note?: string;
  /** Worked out by migration 080 for rows made before lead sources existed. */
  backfill?: boolean;
}

export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const;

const TEXT_KEYS = [
  'ad_id',
  'ad_name',
  'ad_url',
  'ad_type',
  'form_id',
  'form_name',
  'page_url',
  'referrer',
  ...UTM_KEYS,
  'referred_by_contact_id',
  'note',
] as const;

/** Detail fields that hold an address: only http(s) ones are kept. */
const URL_KEYS = ['ad_url', 'page_url', 'referrer'] as const;

/** An absolute http(s) address. */
export function isWebAddress(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Longest text kept for one detail field. */
export const DETAIL_FIELD_MAX = 300;
export const NOTE_MAX = 200;
/**
 * Longest the whole detail may be, as JSON: well under the database's
 * 4000 characters (13 fields of 300 could reach it), so a long ad name
 * plus long tags never makes the insert fail and lose the lead.
 */
export const DETAIL_TOTAL_MAX = 2000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Keeps only the known keys, as trimmed text of sensible length; drops
 * empty ones. Anything else (a nested object, an unknown key) is left
 * out, so whatever a caller sends, the detail stays small and flat.
 */
export function cleanDetail(input: unknown): LeadSourceDetail {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const raw = input as Record<string, unknown>;
  const out: LeadSourceDetail = {};
  for (const key of TEXT_KEYS) {
    const v = raw[key];
    if (typeof v !== 'string' && typeof v !== 'number') continue;
    const s = String(v).replace(/\0/g, '').trim();
    if (!s) continue;
    if (key === 'referred_by_contact_id') {
      if (UUID_RE.test(s)) out.referred_by_contact_id = s.toLowerCase();
      continue;
    }
    // Addresses are kept only when they are web addresses: a
    // "javascript:" or "data:" value is dropped, whoever sent it.
    if ((URL_KEYS as readonly string[]).includes(key) && !isWebAddress(s)) continue;
    // toWellFormed: an emoji cut in half would make the database refuse the row.
    out[key] = s.slice(0, key === 'note' ? NOTE_MAX : DETAIL_FIELD_MAX).toWellFormed();
  }
  if (raw.backfill === true) out.backfill = true;
  return capDetail(out);
}

/**
 * Keeps the detail under DETAIL_TOTAL_MAX: fields are kept in TEXT_KEYS
 * order (ad, form, page and campaign first) and the first one that
 * doesn't fit is shortened to what is left; later ones are dropped.
 */
function capDetail(detail: LeadSourceDetail): LeadSourceDetail {
  if (JSON.stringify(detail).length <= DETAIL_TOTAL_MAX) return detail;
  const out: LeadSourceDetail = {};
  if (detail.backfill) out.backfill = true;
  for (const key of TEXT_KEYS) {
    const v = detail[key];
    if (typeof v !== 'string') continue;
    const used = JSON.stringify(out).length;
    // ,"key":"" plus escapes: measure the real cost of the full value.
    const full = JSON.stringify({ [key]: v }).length - 1;
    if (used + full <= DETAIL_TOTAL_MAX) {
      out[key] = v;
      continue;
    }
    let room = DETAIL_TOTAL_MAX - used - (JSON.stringify({ [key]: '' }).length - 1);
    if (room < 20 || key === 'referred_by_contact_id') break;
    let cut = v.slice(0, room);
    while (cut && JSON.stringify({ ...out, [key]: cut }).length > DETAIL_TOTAL_MAX) {
      room -= 10;
      cut = v.slice(0, Math.max(0, room));
    }
    if (cut) out[key] = cut;
    break;
  }
  return out;
}

/** The ad fields an inbound WhatsApp message can carry (Meta's `referral`; WAHA's ctwaContext, translated). */
export interface InboundReferral {
  source_id?: string;
  source_type?: string;
  source_url?: string;
  headline?: string;
}

/**
 * A WhatsApp message's source: a Meta ad when it carries an ad
 * referral (the official Cloud API always passes it on a chat started
 * from an ad; WAHA only sometimes), otherwise WhatsApp.
 */
export function inboundLeadSource(referral: InboundReferral | null | undefined): {
  source: LeadSource;
  detail: LeadSourceDetail;
} {
  if (referral && (referral.source_id || referral.source_url || referral.headline)) {
    return {
      source: 'meta_ad',
      detail: cleanDetail({
        ad_id: referral.source_id,
        ad_name: referral.headline,
        ad_url: referral.source_url,
        ad_type: referral.source_type,
      }),
    };
  }
  return { source: 'whatsapp', detail: {} };
}

/**
 * A contact made through the public API: the caller says where it came
 * from (lead_source, e.g. "website" for a custom form); otherwise
 * "other", since an API caller can be anything (a sync from another
 * tool, a script). Unknown values are refused by the caller.
 * DECISIONS.md 2026-12-25.
 */
export function apiLeadSource(
  body: Record<string, unknown>,
): { ok: true; source: LeadSource; detail: LeadSourceDetail } | { ok: false; message: string } {
  const raw = body.lead_source;
  if (raw !== undefined && raw !== null && !isLeadSource(raw)) {
    return { ok: false, message: `'lead_source' must be one of: ${LEAD_SOURCES.join(', ')}` };
  }
  return {
    ok: true,
    source: isLeadSource(raw) ? raw : 'other',
    detail: cleanDetail(body.lead_source_detail),
  };
}

/** Rows written by a CSV import (contacts, or a broadcast's CSV). */
export const IMPORT_LEAD_SOURCE = { lead_source: 'import' as LeadSource, lead_source_detail: {} as LeadSourceDetail };

/**
 * What a hand edit saves: the source and its detail. Switching source
 * keeps only what belongs to the new one (a referral's contact, a
 * note) plus what the CRM recorded automatically (ad, form, page,
 * campaign tags), so correcting "WhatsApp" to "Meta ad" by hand keeps
 * nothing stale and a wrong guess can be put back.
 */
export function handEdit(
  current: LeadSourceDetail,
  next: { source: LeadSource; note?: string | null; referredBy?: string | null },
): { lead_source: LeadSource; lead_source_detail: LeadSourceDetail } {
  const kept = cleanDetail(current);
  delete kept.note;
  delete kept.referred_by_contact_id;
  delete kept.backfill;
  const extra: Record<string, unknown> = {};
  if (next.note && next.note.trim()) extra.note = next.note;
  if (next.source === 'referral' && next.referredBy) extra.referred_by_contact_id = next.referredBy;
  return { lead_source: next.source, lead_source_detail: cleanDetail({ ...kept, ...extra }) };
}

/** One short line describing the detail, for under the chip (ad name, form name, page, campaign). */
export function detailSummary(source: LeadSource, detail: LeadSourceDetail | null | undefined): string | null {
  const d = detail ?? {};
  if (source === 'meta_ad') return d.ad_name || d.ad_id || null;
  if (source === 'meta_lead_form') return d.form_name || d.form_id || null;
  if (source === 'website') {
    const page = d.page_url ? shortUrl(d.page_url) : null;
    const campaign = d.utm_campaign || d.utm_source || null;
    return [page, campaign].filter(Boolean).join(' · ') || null;
  }
  return d.note || null;
}

/** example.com/path, without the scheme, query or a trailing slash. */
export function shortUrl(raw: string): string {
  try {
    const u = new URL(raw);
    const path = u.pathname.replace(/\/+$/, '');
    return `${u.host}${path}`;
  } catch {
    return raw.slice(0, 60);
  }
}

/**
 * The chip's colours per source, as in the designs: green WhatsApp,
 * blue Meta, amber website, violet referral, grey for the rest. Light
 * and dark (night:) shades both pass 4.5:1 on the card background.
 */
export const SOURCE_TONE: Record<LeadSource, string> = {
  whatsapp: 'bg-green-500/15 text-green-800 night:text-green-300',
  meta_ad: 'bg-blue-500/15 text-blue-800 night:text-blue-300',
  meta_lead_form: 'bg-blue-500/15 text-blue-800 night:text-blue-300',
  website: 'bg-amber-500/15 text-amber-800 night:text-amber-300',
  referral: 'bg-violet-500/15 text-violet-800 night:text-violet-300',
  manual: 'bg-muted text-muted-foreground',
  import: 'bg-muted text-muted-foreground',
  other: 'bg-muted text-muted-foreground',
};

/** Bar colours for the Dashboard tile, matching the chips. */
export const SOURCE_BAR: Record<LeadSource, string> = {
  whatsapp: 'bg-green-500',
  meta_ad: 'bg-blue-400',
  meta_lead_form: 'bg-blue-500',
  website: 'bg-amber-500',
  referral: 'bg-violet-500',
  manual: 'bg-slate-400',
  import: 'bg-slate-500',
  other: 'bg-slate-400',
};

/** Filter value: every source, or one. */
export type LeadSourceFilter = LeadSource | 'all';

export function parseSourceFilter(raw: string | null | undefined): LeadSourceFilter {
  return isLeadSource(raw) ? raw : 'all';
}

/** Rows shown under a source filter. */
export function matchesSource<T extends { lead_source?: string | null }>(row: T, filter: LeadSourceFilter): boolean {
  return filter === 'all' || row.lead_source === filter;
}
