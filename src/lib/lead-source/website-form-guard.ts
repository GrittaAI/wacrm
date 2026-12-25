/**
 * In-memory guards for the public website form endpoint (one process's
 * memory, like src/lib/rate-limit.ts; the database's hourly cap is the
 * guard that holds across instances):
 *
 *  - FormLookupCache: what a form key names (account, allowed sites,
 *    dialling code), or that it names nothing, kept 30 seconds. A post
 *    with a made-up key then costs no database call, and junk posts to
 *    a real form (a bad phone, the honeypot) are answered from it. The
 *    service reads the form afresh before it refuses a site or writes
 *    anything, so a change in Settings (a new site, a new key) applies
 *    at once.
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
export const FORM_CACHE_MAX = 2_000;

export class FormLookupCache {
  private entries = new Map<string, { form: CachedForm | null; expires: number }>();

  constructor(
    private ttlMs = FORM_CACHE_TTL_MS,
    private max = FORM_CACHE_MAX,
    private now: () => number = Date.now,
  ) {}

  /** The cached answer (a form, or null for "no such key"), or undefined when not cached. */
  get(key: string): CachedForm | null | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (hit.expires <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return hit.form;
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
    this.entries.set(key, { form, expires: this.now() + this.ttlMs });
  }

  clear(): void {
    this.entries.clear();
  }
}

export const DUPLICATE_WINDOW_MS = 10 * 60_000;
export const DUPLICATE_MAX = 5_000;

export class RecentSubmissions {
  private seen = new Map<string, number>();

  constructor(
    private windowMs = DUPLICATE_WINDOW_MS,
    private max = DUPLICATE_MAX,
    private now: () => number = Date.now,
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
