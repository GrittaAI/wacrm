import { describe, expect, it } from 'vitest';

import { FormLookupCache, RecentSubmissions, RefusedNotes, RefusedOrigins } from './website-form-guard';

const form = { account_id: 'acc-1', allowed_origins: ['https://coach.com'], default_country_code: '91' };

describe('FormLookupCache', () => {
  it('keeps a form, and "no such key", for its time, then forgets', () => {
    let now = 1_000;
    const cache = new FormLookupCache(30_000, 10, () => now);
    expect(cache.get('wf_a')).toBeUndefined();
    cache.set('wf_a', form);
    cache.set('wf_none', null);
    expect(cache.get('wf_a')).toEqual(form);
    expect(cache.get('wf_none')).toBeNull();
    now += 29_999;
    expect(cache.get('wf_a')).toEqual(form);
    now += 1;
    expect(cache.get('wf_a')).toBeUndefined();
    expect(cache.get('wf_none')).toBeUndefined();
  });

  it('drops the oldest entry when full, so made-up keys cannot grow memory', () => {
    const cache = new FormLookupCache(60_000, 3, () => 0);
    for (const k of ['k1', 'k2', 'k3', 'k4']) cache.set(k, null);
    expect(cache.get('k1')).toBeUndefined();
    expect(cache.get('k2')).toBeNull();
    expect(cache.get('k4')).toBeNull();
  });

  it('setting a key again moves it to the newest end', () => {
    const cache = new FormLookupCache(60_000, 2, () => 0);
    cache.set('k1', form);
    cache.set('k2', null);
    cache.set('k1', form);
    cache.set('k3', null);
    expect(cache.get('k1')).toEqual(form);
    expect(cache.get('k2')).toBeUndefined();
  });
});

describe('FormLookupCache.peek', () => {
  it('says how old the copy is', () => {
    let now = 0;
    const cache = new FormLookupCache(30_000, 10, () => now);
    cache.set('wf_a', form);
    now = 4_000;
    expect(cache.peek('wf_a')).toEqual({ form, ageMs: 4_000 });
    now = 30_000;
    expect(cache.peek('wf_a')).toBeUndefined();
  });
});

describe('RefusedOrigins', () => {
  it('remembers a (form, site) only after 3 refusals, for 30 s from the last, per form, and forgets a form on demand', () => {
    let now = 0;
    const seen = new RefusedOrigins(30_000, 10, () => now);
    seen.add('wf_a', 'https://x.com');
    seen.add('wf_a', 'https://x.com');
    expect(seen.has('wf_a', 'https://x.com'), 'two refusals are not enough').toBe(false);
    seen.add('wf_a', 'https://x.com');
    expect(seen.has('wf_a', 'https://x.com')).toBe(true);
    expect(seen.has('wf_b', 'https://x.com')).toBe(false);
    expect(seen.has('wf_a', 'https://y.com')).toBe(false);
    now = 29_999;
    expect(seen.has('wf_a', 'https://x.com')).toBe(true);
    now = 30_000;
    expect(seen.has('wf_a', 'https://x.com')).toBe(false);
    // Expired: counting starts again.
    seen.add('wf_a', 'https://x.com');
    expect(seen.has('wf_a', 'https://x.com')).toBe(false);
    const once = new RefusedOrigins(30_000, 10, () => now, 1);
    once.add('wf_a', 'https://x.com');
    once.add('wf_b', 'https://x.com');
    once.forget('wf_a');
    expect(once.has('wf_a', 'https://x.com')).toBe(false);
    expect(once.has('wf_b', 'https://x.com')).toBe(true);
  });

  it('stays bounded', () => {
    const seen = new RefusedOrigins(60_000, 2, () => 0, 1);
    for (const o of ['a', 'b', 'c']) seen.add('wf_a', o);
    expect(seen.has('wf_a', 'a')).toBe(false);
    expect(seen.has('wf_a', 'c')).toBe(true);
  });
});

describe('RefusedNotes', () => {
  it('writes the first refusal, then the count at most every 10 minutes', () => {
    let now = 0;
    const notes = new RefusedNotes(600_000, 10, () => now);
    expect(notes.add('wf_a', 'https://x.com')).toEqual({ count: 1, origin: 'https://x.com' });
    expect(notes.add('wf_a', 'https://y.com')).toBeNull();
    expect(notes.add('wf_a', null)).toBeNull();
    now = 600_000;
    expect(notes.add('wf_a', null)).toEqual({ count: 3, origin: 'https://y.com' });
    expect(notes.add('wf_b', 'https://z.com')).toEqual({ count: 1, origin: 'https://z.com' });
  });
});

describe('RecentSubmissions', () => {
  it('answers the same phone and message to the same form within 10 minutes as a duplicate', () => {
    let now = 0;
    const recent = new RecentSubmissions(10 * 60_000, 100, () => now);
    expect(recent.isDuplicate('wf_a', '919800000001', 'Hi')).toBe(false);
    recent.remember('wf_a', '919800000001', 'Hi');
    expect(recent.isDuplicate('wf_a', '919800000001', 'Hi')).toBe(true);
    // Whitespace around the message doesn't make it new.
    expect(recent.isDuplicate('wf_a', '919800000001', '  Hi \n')).toBe(true);
    // Another message, another phone or another form is new.
    expect(recent.isDuplicate('wf_a', '919800000001', 'Hi again')).toBe(false);
    expect(recent.isDuplicate('wf_a', '919800000002', 'Hi')).toBe(false);
    expect(recent.isDuplicate('wf_b', '919800000001', 'Hi')).toBe(false);
    now += 10 * 60_000 + 1;
    expect(recent.isDuplicate('wf_a', '919800000001', 'Hi')).toBe(false);
  });

  it('treats no message and an empty one alike', () => {
    const recent = new RecentSubmissions(60_000, 100, () => 0);
    recent.remember('wf_a', '919800000001', null);
    expect(recent.isDuplicate('wf_a', '919800000001', '')).toBe(true);
  });

  it('stays bounded', () => {
    const recent = new RecentSubmissions(60_000, 2, () => 0);
    recent.remember('wf_a', '1', null);
    recent.remember('wf_a', '2', null);
    recent.remember('wf_a', '3', null);
    expect(recent.isDuplicate('wf_a', '1', null)).toBe(false);
    expect(recent.isDuplicate('wf_a', '3', null)).toBe(true);
  });
});
