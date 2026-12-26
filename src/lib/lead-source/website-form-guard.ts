/**
 * In-memory guards for the public website form endpoint (one process's
 * memory, like src/lib/rate-limit.ts; the database's hourly caps are the
 * guards that hold across instances). They exist so junk costs no
 * database call: the database is Aurora Serverless behind the Data API
 * and pauses when idle, and a post that reads it wakes it (the owner's
 * rule: no always-on database).
 *
 *  - FormLookupCache: what a form key names (account, allowed sites,
 *    dialling code), or that it names nothing, kept 30 seconds, with
 *    the time it was read. A made-up key, a post without an Origin and
 *    junk posts to a real form are answered from it; the service reads
 *    the form afresh only for a post with an Origin when the copy is
 *    more than 5 seconds old (before refusing its site, and before
 *    writing anything).
 *  - FormKeyList: every form key that exists (one read for all of them,
 *    kept 30 seconds and read again at most every 5 seconds for a key
 *    it lacks, or at once after a read found a listed key gone), so a
 *    flood of made-up keys costs a few reads and never
 *    a budget a real coach's post needs (round 4, L-1).
 *  - RefusedOrigins: a (form, site) pair refused on 3 fresh reads is
 *    answered from memory for 30 seconds; its count is kept 10 minutes,
 *    so after those 30 seconds one fresh read remembers it again
 *    (round 4, L-3): a site that keeps posting costs one read per 30 s.
 *  - RefusedNotes: refused posts per form, counted here and handed to
 *    the database with everything gathered since the last write: on the
 *    first, when another site is refused, along with a read the post
 *    cost anyway, or else every 10 minutes, paced to three writes back
 *    to back and then one per 5 s (Settings shows "Posts from … were
 *    refused (N posts)"; round 4, L1 and M1).
 *  - RecentSubmissions: the same phone and message sent to the same
 *    form again within 10 minutes (a double click, a retry after a
 *    slow answer, a script replaying a post) is answered as a success
 *    without writing anything again.
 *
 * Pure apart from Date.now(); the tests drive the clock.
 */

import { createHash } from 'node:crypto';

export interface CachedForm {
  account_id: string;
  allowed_origins: string[];
  default_country_code: string | null;
}

export const FORM_CACHE_TTL_MS = 30_000;
/** A copy younger than this is used even for a post that writes, or to refuse a site. */
export const FORM_FRESH_MS = 5_000;
export const FORM_CACHE_MAX = 2_000;

export class FormLookupCache {
  private entries = new Map<string, { form: CachedForm | null; readAt: number }>();

  constructor(
    private ttlMs = FORM_CACHE_TTL_MS,
    private max = FORM_CACHE_MAX,
    private now: () => number = () => Date.now(),
  ) {}

  /** The cached answer (a form, or null for "no such key"), or undefined when not cached. */
  get(key: string): CachedForm | null | undefined {
    return this.peek(key)?.form;
  }

  /** The cached answer with its age, or undefined when not cached (or expired). */
  peek(key: string): { form: CachedForm | null; ageMs: number } | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    const age = this.now() - hit.readAt;
    if (age >= this.ttlMs) {
      this.entries.delete(key);
      return undefined;
    }
    return { form: hit.form, ageMs: age };
  }

  set(key: string, form: CachedForm | null): void {
    this.entries.delete(key);
    // Oldest first (a Map keeps insertion order): drop it when full, so
    // a flood of random keys can't grow memory without bound.
    while (this.entries.size >= this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    this.entries.set(key, { form, readAt: this.now() });
  }

  clear(): void {
    this.entries.clear();
  }
}

export const KEY_LIST_TTL_MS = 30_000;

/**
 * Every form key that exists, as one read returns them all
 * (website_form_keys, migration 080). `has` answers true or false from
 * a list younger than KEY_LIST_TTL_MS, or undefined when there is none
 * (read it). `stale(ms)` says the list is older than `ms`, so a key it
 * lacks may be one made since. Pure; the service does the reading.
 */
export class FormKeyList {
  private keys: Set<string> | null = null;
  private readAt = 0;

  constructor(
    private ttlMs = KEY_LIST_TTL_MS,
    private now: () => number = () => Date.now(),
  ) {}

  has(key: string): boolean | undefined {
    if (!this.keys || this.now() - this.readAt >= this.ttlMs) return undefined;
    return this.keys.has(key);
  }

  /** Older than `ms` (or never read). */
  stale(ms: number): boolean {
    return !this.keys || this.now() - this.readAt >= ms;
  }

  set(keys: Iterable<string>): void {
    this.keys = new Set(keys);
    this.readAt = this.now();
  }

  /** A key a read found (a new one, made since the list was read). */
  add(key: string): void {
    this.keys?.add(key);
  }

  /**
   * A key a read didn't find (replaced in Settings): gone from the list,
   * and the list is read again at the next key it doesn't hold, since
   * the replacement was made after it was read.
   */
  drop(key: string): void {
    if (this.keys?.delete(key)) this.readAt = Number.NEGATIVE_INFINITY;
  }

  clear(): void {
    this.keys = null;
    this.readAt = 0;
  }
}

export const REFUSED_PAIR_TTL_MS = 30_000;
/** How long a pair's count of fresh-read refusals is kept (round 4, L-3). */
export const REFUSED_PAIR_COUNT_MS = 10 * 60_000;
export const REFUSED_PAIR_MAX = 2_000;
/** Fresh-read refusals of one (form, site) pair before it is remembered. */
export const REFUSED_PAIR_AFTER = 3;

/**
 * (form key, site) pairs that keep being refused, so a site that keeps
 * posting doesn't read the database each time. A pair is answered from
 * memory only after REFUSED_PAIR_AFTER refusals on a fresh read (each
 * at least 5 seconds apart, as reads are), for 30 seconds from the last
 * one: a coach who tries their form once or twice before listing the
 * site, then lists it, isn't held back by this. The count itself is
 * kept 10 minutes (round 4, L-3), so once the 30 seconds are up a
 * single fresh read that refuses the site again remembers it again,
 * rather than three more.
 */
export class RefusedOrigins {
  private seen = new Map<string, { at: number; count: number }>();
  private lists = new Map<string, string | null>();

  constructor(
    private ttlMs = REFUSED_PAIR_TTL_MS,
    private max = REFUSED_PAIR_MAX,
    private now: () => number = () => Date.now(),
    private after = REFUSED_PAIR_AFTER,
    private countMs = REFUSED_PAIR_COUNT_MS,
  ) {}

  private live(id: string): { at: number; count: number } | undefined {
    const entry = this.seen.get(id);
    if (!entry) return undefined;
    if (this.now() - entry.at >= this.countMs) {
      this.seen.delete(id);
      return undefined;
    }
    return entry;
  }

  has(formKey: string, origin: string): boolean {
    const entry = this.live(`${formKey} ${origin}`);
    return !!entry && entry.count >= this.after && this.now() - entry.at < this.ttlMs;
  }

  add(formKey: string, origin: string): void {
    const id = `${formKey} ${origin}`;
    const count = (this.live(id)?.count ?? 0) + 1;
    this.seen.delete(id);
    while (this.seen.size >= this.max) {
      const oldest = this.seen.keys().next().value;
      if (oldest === undefined) break;
      this.seen.delete(oldest);
    }
    this.seen.set(id, { at: this.now(), count });
  }

  /** A form's site list changed (seen on a fresh read): forget its refusals. */
  forget(formKey: string): void {
    for (const id of this.seen.keys()) if (id.startsWith(`${formKey} `)) this.seen.delete(id);
  }

  /**
   * What a fresh read found as the form's site list (null: no such
   * form). Its refusals are forgotten only when the list differs from
   * the last one seen, kept apart from the 30-second form copy so they
   * outlive it (L-3).
   */
  sawList(formKey: string, origins: readonly string[] | null): void {
    const sig = origins ? origins.join(' ') : null;
    const before = this.lists.get(formKey);
    if (before !== undefined && before === sig) return;
    if (before !== undefined || sig === null) this.forget(formKey);
    this.lists.delete(formKey);
    while (this.lists.size >= this.max) {
      const oldest = this.lists.keys().next().value;
      if (oldest === undefined) break;
      this.lists.delete(oldest);
    }
    this.lists.set(formKey, sig);
  }

  clear(): void {
    this.seen.clear();
    this.lists.clear();
  }
}

export const REFUSED_NOTE_EVERY_MS = 10 * 60_000;
/** Past a short burst, one write per this long for one form (per server). */
export const REFUSED_NOTE_MIN_GAP_MS = 5_000;
/** Writes one form may make back to back before the 5-second pace holds. */
export const REFUSED_NOTE_BURST = 3;
export const REFUSED_NOTE_MAX = 2_000;
/**
 * Refusals held back (counted in memory, not yet written) are written
 * this long after the first of them if nothing else wrote them first
 * (round 5), so Settings shows them without waiting for the next
 * refused post. At most one such write per form per this long.
 */
export const REFUSED_NOTE_FLUSH_MS = 10_000;

/**
 * Refused posts per form, handed to the database (website_form_note_refused)
 * with every refusal gathered since the last write (round 4, L1: every
 * refusal is counted, not one per write). A write is due on the first
 * refusal, when the site differs from the one last written (a second
 * site shows at once, round 4, M1), when the refusal came with a fresh
 * read (the database is awake for that post anyway), or when 10
 * minutes have passed. Writes are paced: up to three back to back (so
 * two or three sites refused within seconds all show), then one per 5
 * seconds, so a flood of made-up sites can't turn every post into a
 * write. A different site
 * starts its own count (the notice names one site); a post with no
 * site worth showing ('null') adds to the current one.
 */
export class RefusedNotes {
  private pending = new Map<
    string,
    { count: number; origin: string | null; lastAt: number | null; lastOrigin: string | null; tokens: number; refillAt: number }
  >();

  constructor(
    private everyMs = REFUSED_NOTE_EVERY_MS,
    private max = REFUSED_NOTE_MAX,
    private now: () => number = () => Date.now(),
    private minGapMs = REFUSED_NOTE_MIN_GAP_MS,
    private burst = REFUSED_NOTE_BURST,
  ) {}

  /** Counts one refusal; returns what to write now, or null to wait. */
  add(formKey: string, origin: string | null, opts: { freshRead?: boolean } = {}): { count: number; origin: string | null } | null {
    let entry = this.pending.get(formKey);
    if (!entry) {
      while (this.pending.size >= this.max) {
        const oldest = this.pending.keys().next().value;
        if (oldest === undefined) break;
        this.pending.delete(oldest);
      }
      entry = { count: 0, origin: null, lastAt: null, lastOrigin: null, tokens: this.burst, refillAt: this.now() };
      this.pending.set(formKey, entry);
    }
    if (origin && entry.origin && siteOf(origin) !== siteOf(entry.origin)) {
      // Another site: the notice will name it, with its own count.
      entry.count = 0;
    }
    entry.count += 1;
    if (origin) entry.origin = origin;
    const now = this.now();
    // One write back per 5 s, up to the burst.
    entry.tokens = Math.min(this.burst, entry.tokens + (now - entry.refillAt) / this.minGapMs);
    entry.refillAt = now;
    const newSite = !!entry.origin && (!entry.lastOrigin || siteOf(entry.origin) !== siteOf(entry.lastOrigin));
    const due =
      entry.lastAt === null ||
      (entry.tokens >= 1 && (newSite || !!opts.freshRead || now - entry.lastAt >= this.everyMs));
    if (!due) return null;
    entry.tokens = Math.max(0, entry.tokens - 1);
    const out = { count: entry.count, origin: entry.origin };
    entry.count = 0;
    entry.lastAt = now;
    entry.lastOrigin = entry.origin;
    return out;
  }

  /**
   * What is held back for one form, to write now (the short timer,
   * round 5), or null when nothing is. Counts as a write.
   */
  takeHeld(formKey: string): { count: number; origin: string | null } | null {
    const entry = this.pending.get(formKey);
    if (!entry || entry.count === 0) return null;
    const now = this.now();
    entry.tokens = Math.max(0, Math.min(this.burst, entry.tokens + (now - entry.refillAt) / this.minGapMs) - 1);
    entry.refillAt = now;
    const out = { count: entry.count, origin: entry.origin };
    entry.count = 0;
    entry.lastAt = now;
    entry.lastOrigin = entry.origin;
    return out;
  }

  /** A write didn't go through: keep its count for the next one. */
  restore(formKey: string, count: number): void {
    const entry = this.pending.get(formKey);
    if (entry) entry.count += count;
  }

  clear(): void {
    this.pending.clear();
  }
}

/** www.example.com and example.com are one site here too (siteKey in website-form.ts). */
function siteOf(origin: string): string {
  return origin.trim().replace(/\/+$/, '').toLowerCase().replace(/^(https?:\/\/)www\./, '$1');
}

export const DUPLICATE_WINDOW_MS = 10 * 60_000;
export const DUPLICATE_MAX = 5_000;

export class RecentSubmissions {
  private seen = new Map<string, number>();

  constructor(
    private windowMs = DUPLICATE_WINDOW_MS,
    private max = DUPLICATE_MAX,
    private now: () => number = () => Date.now(),
  ) {}

  private fingerprint(formKey: string, phone: string, message: string | null): string {
    return createHash('sha256').update(`${formKey}\n${phone}\n${(message ?? '').trim()}`).digest('base64url');
  }

  /** True when this exact submission was already taken in the window. */
  isDuplicate(formKey: string, phone: string, message: string | null): boolean {
    const id = this.fingerprint(formKey, phone, message);
    const at = this.seen.get(id);
    if (at === undefined) return false;
    if (this.now() - at > this.windowMs) {
      this.seen.delete(id);
      return false;
    }
    return true;
  }

  /** Remember a submission that was taken (call after it was saved). */
  remember(formKey: string, phone: string, message: string | null): void {
    const id = this.fingerprint(formKey, phone, message);
    this.seen.delete(id);
    while (this.seen.size >= this.max) {
      const oldest = this.seen.keys().next().value;
      if (oldest === undefined) break;
      this.seen.delete(oldest);
    }
    this.seen.set(id, this.now());
  }

  clear(): void {
    this.seen.clear();
  }
}
