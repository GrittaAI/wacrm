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
 *  - RefusedOrigins: a (form, site) pair just refused, kept 30 seconds,
 *    so a site that keeps posting costs one read per 30 seconds.
 *  - RefusedNotes: refused posts per form, counted here and handed to
 *    the database at most every 10 minutes (Settings shows "Posts from
 *    … were refused").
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

export const REFUSED_PAIR_TTL_MS = 30_000;
export const REFUSED_PAIR_MAX = 2_000;
/** Fresh-read refusals of one (form, site) pair before it is remembered. */
export const REFUSED_PAIR_AFTER = 3;

/**
 * (form key, site) pairs that keep being refused, so a site that keeps
 * posting doesn't read the database each time. A pair is remembered
 * only after REFUSED_PAIR_AFTER refusals on a fresh read (each at least
 * 5 seconds apart, as reads are), for 30 seconds from the last one: a
 * coach who tries their form once or twice before listing the site, then
 * lists it, isn't held back by this.
 */
export class RefusedOrigins {
  private seen = new Map<string, { at: number; count: number }>();

  constructor(
    private ttlMs = REFUSED_PAIR_TTL_MS,
    private max = REFUSED_PAIR_MAX,
    private now: () => number = () => Date.now(),
    private after = REFUSED_PAIR_AFTER,
  ) {}

  private live(id: string): { at: number; count: number } | undefined {
    const entry = this.seen.get(id);
    if (!entry) return undefined;
    if (this.now() - entry.at >= this.ttlMs) {
      this.seen.delete(id);
      return undefined;
    }
    return entry;
  }

  has(formKey: string, origin: string): boolean {
    const entry = this.live(`${formKey} ${origin}`);
    return !!entry && entry.count >= this.after;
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

  clear(): void {
    this.seen.clear();
  }
}

export const REFUSED_NOTE_EVERY_MS = 10 * 60_000;
export const REFUSED_NOTE_MAX = 2_000;

/**
 * Refused posts per form, handed to the database (website_form_note_refused)
 * on the first refusal and then at most every 10 minutes, with how many
 * were refused since and the latest site worth showing.
 */
export class RefusedNotes {
  private pending = new Map<string, { count: number; origin: string | null; lastAt: number | null }>();

  constructor(
    private everyMs = REFUSED_NOTE_EVERY_MS,
    private max = REFUSED_NOTE_MAX,
    private now: () => number = () => Date.now(),
  ) {}

  /** Counts one refusal; returns what to write now, or null to wait. */
  add(formKey: string, origin: string | null): { count: number; origin: string | null } | null {
    let entry = this.pending.get(formKey);
    if (!entry) {
      while (this.pending.size >= this.max) {
        const oldest = this.pending.keys().next().value;
        if (oldest === undefined) break;
        this.pending.delete(oldest);
      }
      entry = { count: 0, origin: null, lastAt: null };
      this.pending.set(formKey, entry);
    }
    entry.count += 1;
    if (origin) entry.origin = origin;
    const now = this.now();
    if (entry.lastAt !== null && now - entry.lastAt < this.everyMs) return null;
    const out = { count: entry.count, origin: entry.origin };
    entry.count = 0;
    entry.lastAt = now;
    return out;
  }

  clear(): void {
    this.pending.clear();
  }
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
