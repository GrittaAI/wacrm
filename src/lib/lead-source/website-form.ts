/**
 * The website form (lead source "Website"): what a coach pastes on
 * their own site, and how the public endpoint reads what it posts.
 *
 * The snippet posts name, phone, email and message plus the page's
 * address, the visitor's referrer and any utm_* tags to
 * /api/forms/<form key>. It posts form-encoded (a "simple" request), so
 * the browser sends it straight away with no CORS preflight.
 *
 * Pure: the endpoint and the Settings card both build on this.
 */

import { isValidE164, parseInternationalPhone } from '@/lib/whatsapp/phone-utils';

import { cleanDetail, UTM_KEYS, type LeadSourceDetail } from './sources';

/**
 * The hidden field people never see; anything typed in it is a bot.
 * A made-up name on purpose: browsers autofill fields whose names look
 * like company, site, url, address or email (round 1's "company_site"
 * got filled for real visitors, who were then dropped as bots).
 */
export const HONEYPOT_FIELD = 'pf_hp_x7';

export const FORM_KEY_RE = /^wf_[0-9a-f]{32}$/;

export const NAME_MAX = 120;
export const EMAIL_MAX = 200;
export const MESSAGE_MAX = 2000;

export interface WebsiteSubmission {
  name: string;
  /** Digits only, with the country code (as contacts.phone holds it). */
  phone: string;
  email: string | null;
  message: string | null;
  detail: LeadSourceDetail;
}

export type ParsedSubmission =
  | { kind: 'ok'; value: WebsiteSubmission }
  | { kind: 'spam' }
  | { kind: 'invalid'; errors: ('phone' | 'name' | 'email')[] };

/**
 * A phone number as a visitor types it, to the digits contacts keep.
 * "+91 98765 43210" and "0091 98765 43210" carry their country code;
 * "98765 43210" or "098765 43210" get the account's (from Settings);
 * "919876543210" that already starts with it and is long enough for a
 * full national number is taken as already international.
 */
export function normalizeFormPhone(raw: unknown, defaultCountryCode: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const compact = raw.trim().replace(/[\s().-]/g, '');
  if (!compact) return null;
  if (compact.startsWith('+')) return parseInternationalPhone(compact);
  if (!/^\d+$/.test(compact)) return null;
  if (compact.startsWith('00')) return parseInternationalPhone(`+${compact.slice(2)}`);
  const cc = defaultCountryCode && /^[1-9]\d{0,3}$/.test(defaultCountryCode) ? defaultCountryCode : null;
  if (!cc) return null;
  if (compact.startsWith(cc) && compact.length - cc.length >= 10 && isValidE164(compact)) return compact;
  const national = compact.replace(/^0+/, '');
  const full = `${cc}${national}`;
  return national.length >= 6 && isValidE164(full) ? full : null;
}

function text(raw: unknown, max: number): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
}

function multiline(raw: unknown, max: number): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.replace(/\r\n/g, '\n').trim();
  return s ? s.slice(0, max) : null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Only http(s) addresses are kept as the page or referrer, and of their
 * query only the utm_* campaign tags: anything else in it (a search, a
 * session or sign-in token, a visitor's email) is not ours to keep. No
 * fragment, no user name or password.
 */
export function webAddress(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    const kept = new URLSearchParams();
    for (const [k, v] of u.searchParams) {
      if ((UTM_KEYS as readonly string[]).includes(k.toLowerCase())) kept.append(k.toLowerCase(), v);
    }
    u.search = kept.toString();
    u.hash = '';
    u.username = '';
    u.password = '';
    return u.toString();
  } catch {
    return undefined;
  }
}

/**
 * Reads one posted form. A filled honeypot is spam (the endpoint
 * answers as if it worked, so a bot learns nothing). A name is
 * optional (the phone stands in, as on WhatsApp); the phone is needed
 * because the CRM reaches people on WhatsApp.
 */
export function parseSubmission(raw: Record<string, unknown>, defaultCountryCode: string | null): ParsedSubmission {
  const trap = raw[HONEYPOT_FIELD];
  if (typeof trap === 'string' && trap.trim() !== '') return { kind: 'spam' };

  const errors: ('phone' | 'name' | 'email')[] = [];
  const phone = normalizeFormPhone(raw.phone, defaultCountryCode);
  if (!phone) errors.push('phone');
  const emailRaw = text(raw.email, EMAIL_MAX);
  const email = emailRaw && EMAIL_RE.test(emailRaw) ? emailRaw.toLowerCase() : null;
  if (emailRaw && !email) errors.push('email');
  if (errors.length || !phone) return { kind: 'invalid', errors };

  const detail: Record<string, unknown> = {
    page_url: webAddress(raw.page_url),
    referrer: webAddress(raw.referrer),
  };
  for (const key of UTM_KEYS) detail[key] = raw[key];

  return {
    kind: 'ok',
    value: {
      name: text(raw.name, NAME_MAX) ?? `+${phone}`,
      phone,
      email,
      message: multiline(raw.message, MESSAGE_MAX),
      detail: cleanDetail(detail),
    },
  };
}

/**
 * A site as compared: lower case, no trailing slash, and any leading
 * "www." taken off, so https://www.coach.com and https://coach.com are
 * the same site (a coach often lists one and their site sends the
 * other). The scheme and port still count. The database does the same
 * (website_form_site, migration 080).
 */
export function siteKey(origin: string): string {
  return origin.trim().replace(/\/+$/, '').toLowerCase().replace(/^(https?:\/\/)www\./, '$1');
}

/**
 * An origin ("https://coach.com") is allowed when the list names it,
 * with or without www. An empty list allows nothing: the form is off
 * until the coach adds their site in Settings (DECISIONS.md,
 * 2026-12-25), so a key copied from their page can't be used from
 * anywhere else.
 */
export function originAllowed(origin: string | null, allowed: readonly string[]): boolean {
  if (!allowed.length) return false;
  if (!origin) return false;
  const o = siteKey(origin);
  return allowed.some((a) => siteKey(a) === o);
}

/** A refused Origin worth showing in Settings ("Add it"): a plain site, as the database keeps it. */
export function refusedSite(origin: string | null): string | null {
  if (!origin) return null;
  const o = origin.trim().replace(/\/+$/, '').toLowerCase();
  return o.length <= 200 && /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(o) ? o : null;
}

/** Cleans what a person types in Settings into origins: one per line or comma, scheme + host (+ port). */
export function parseOriginList(input: string): { origins: string[]; invalid: string[] } {
  const origins: string[] = [];
  const invalid: string[] = [];
  for (const part of input.split(/[\s,]+/)) {
    const raw = part.trim();
    if (!raw) continue;
    try {
      const u = new URL(raw.includes('://') ? raw : `https://${raw}`);
      if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !u.hostname.includes('.') && u.hostname !== 'localhost') {
        invalid.push(raw);
        continue;
      }
      const origin = `${u.protocol}//${u.host}`.toLowerCase();
      if (!origins.includes(origin)) origins.push(origin);
    } catch {
      invalid.push(raw);
    }
  }
  return { origins, invalid };
}

/**
 * A person's edit of the site list, put on the list as it is now (round
 * 5): what they added to the list they loaded is added, what they took
 * off is taken off, and sites someone else saved in the meantime stay.
 * Order: the current list, then the additions.
 */
export function mergeSiteEdits(loaded: readonly string[], edited: readonly string[], current: readonly string[]): string[] {
  const removed = new Set(loaded.filter((o) => !edited.includes(o)));
  const out = current.filter((o) => !removed.has(o));
  for (const o of edited) if (!loaded.includes(o) && !out.includes(o)) out.push(o);
  return out;
}

export interface SnippetLabels {
  name: string;
  phone: string;
  email: string;
  message: string;
  send: string;
  sending: string;
  thanks: string;
  failed: string;
  /** The endpoint refused the number (400, fields ["phone"]). */
  badPhone: string;
  /** The endpoint refused the email (400, fields ["email"]). */
  badEmail: string;
  /** This person's posts this hour are in already (429, reason "person"). */
  alreadyReceived: string;
  /** Any other "not now" (429): too many posts from here or for the account. */
  busy: string;
}

export const ENGLISH_SNIPPET_LABELS: SnippetLabels = {
  name: 'Your name',
  phone: 'WhatsApp number',
  email: 'Email',
  message: 'Message',
  send: 'Send',
  sending: 'Sending…',
  thanks: "Thanks! We'll message you on WhatsApp soon.",
  failed: 'Something went wrong. Please try again.',
  badPhone: 'Please check your WhatsApp number.',
  badEmail: 'Please check your email address.',
  alreadyReceived: "We've already got your messages. Please message us on WhatsApp or try again later.",
  busy: "We can't take more messages right now. Please message us on WhatsApp or try again later.",
};

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * The HTML + JavaScript a coach pastes on their site. Self-contained
 * (no library, no cookies, no tracking): a plain form that, when sent,
 * adds the page address, referrer and utm_* tags and posts to the
 * endpoint. Without JavaScript it still posts (and lands on the
 * endpoint's short thank-you page).
 */
export function buildFormSnippet(opts: { endpoint: string; labels?: SnippetLabels }): string {
  const l = opts.labels ?? ENGLISH_SNIPPET_LABELS;
  const e = escapeHtml;
  const endpoint = e(opts.endpoint);
  // Text for the script goes through JSON so quotes in a translation can't break it.
  const js = (s: string) => JSON.stringify(s).replace(/</g, '\\u003c');
  return `<form class="pushup-form" data-pushup-form action="${endpoint}" method="post">
  <input name="name" placeholder="${e(l.name)}" autocomplete="name" maxlength="${NAME_MAX}">
  <input name="phone" type="tel" placeholder="${e(l.phone)}" autocomplete="tel" required>
  <input name="email" type="email" placeholder="${e(l.email)}" autocomplete="email" maxlength="${EMAIL_MAX}">
  <textarea name="message" placeholder="${e(l.message)}" maxlength="${MESSAGE_MAX}"></textarea>
  <div aria-hidden="true" style="position:absolute;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden">
    <input name="${HONEYPOT_FIELD}" type="text" tabindex="-1" autocomplete="off" data-lpignore="true" data-1p-ignore data-form-type="other" value="">
  </div>
  <button type="submit">${e(l.send)}</button>
  <p class="pushup-form-status" role="status"></p>
</form>
<script>
(function () {
  // Every Pushup form on the page that isn't wired yet, found by its
  // attribute rather than by this script's own tag (a site builder or
  // tag manager may move or load the script), and on a page with two.
  var forms = document.querySelectorAll('form[data-pushup-form]');
  for (var i = 0; i < forms.length; i++) wire(forms[i]);
  function wire(form) {
    if (form.getAttribute('data-pushup-ready')) return;
    form.setAttribute('data-pushup-ready', '1');
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var data = new URLSearchParams(new FormData(form));
      var q = new URLSearchParams(location.search);
      ${JSON.stringify([...UTM_KEYS])}.forEach(function (k) { if (q.get(k)) data.set(k, q.get(k)); });
      // The page without its query (utm tags go above, nothing else is sent).
      data.set('page_url', location.origin + location.pathname);
      if (document.referrer) data.set('referrer', document.referrer);
      var status = form.querySelector('.pushup-form-status');
      var button = form.querySelector('button');
      button.disabled = true;
      status.textContent = ${js(l.sending)};
      fetch(form.action, { method: 'POST', body: data })
        .then(function (r) {
          if (r.ok) {
            form.reset();
            status.textContent = ${js(l.thanks)};
            return;
          }
          // A 400 names the fields to fix: say which instead of a bare
          // failure. A 429 is "not now": their messages are in already, or
          // too many right now; either way WhatsApp still reaches the coach.
          return r.json().catch(function () { return {}; }).then(function (b) {
            var f = (b && b.fields) || [];
            status.textContent = r.status === 429
              ? (b && b.reason === 'person' ? ${js(l.alreadyReceived)} : ${js(l.busy)})
              : f.indexOf('phone') >= 0 ? ${js(l.badPhone)}
              : f.indexOf('email') >= 0 ? ${js(l.badEmail)}
              : ${js(l.failed)};
          });
        })
        .catch(function () { status.textContent = ${js(l.failed)}; })
        .then(function () { button.disabled = false; });
    });
  }
})();
</script>`;
}

/** The endpoint a form key posts to, on the CRM's own address. */
export function formEndpoint(appOrigin: string, formKey: string): string {
  return `${appOrigin.replace(/\/+$/, '')}/api/forms/${formKey}`;
}
