import { describe, expect, it } from 'vitest';

import { FormKeyList, FormLookupCache, RecentSubmissions, RefusedNotes, RefusedOrigins } from './website-form-guard';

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
    // Round 4 (L-3): the count is kept 10 minutes, so one more fresh-read
    // refusal remembers the pair again at once.
    seen.add('wf_a', 'https://x.com');
    expect(seen.has('wf_a', 'https://x.com')).toBe(true);
    // Past 10 minutes the count starts again.
    now = 30_000 + 10 * 60_000;
    seen.add('wf_a', 'https://x.com');
    expect(seen.has('wf_a', 'https://x.com')).toBe(false);
    const once = new RefusedOrigins(30_000, 10, () => now, 1);
    once.add('wf_a', 'https://x.com');
    once.add('wf_b', 'https://x.com');
    once.forget('wf_a');
    expect(once.has('wf_a', 'https://x.com')).toBe(false);
    expect(once.has('wf_b', 'https://x.com')).toBe(true);
  });

  it('forgets a form\'s refusals only when its site list changed, even after the form copy expired', () => {
    const seen = new RefusedOrigins(30_000, 10, () => 0, 1);
    seen.sawList('wf_a', ['https://coach.com']);
    seen.add('wf_a', 'https://x.com');
    seen.sawList('wf_a', ['https://coach.com']);
    expect(seen.has('wf_a', 'https://x.com')).toBe(true);
    seen.sawList('wf_a', ['https://coach.com', 'https://x.com']);
    expect(seen.has('wf_a', 'https://x.com')).toBe(false);
    seen.add('wf_a', 'https://y.com');
    seen.sawList('wf_a', null);
    expect(seen.has('wf_a', 'https://y.com')).toBe(false);
  });

  it('stays bounded', () => {
    const seen = new RefusedOrigins(60_000, 2, () => 0, 1);
    for (const o of ['a', 'b', 'c']) seen.add('wf_a', o);
    expect(seen.has('wf_a', 'a')).toBe(false);
    expect(seen.has('wf_a', 'c')).toBe(true);
  });
});

describe('RefusedNotes', () => {
  it('round 4: counts every refusal and writes it with the first, a fresh read, a new site or after 10 minutes, paced past a burst of 3', () => {
    let now = 0;
    const notes = new RefusedNotes(600_000, 10, () => now);
    expect(notes.add('wf_a', 'https://x.com')).toEqual({ count: 1, origin: 'https://x.com' });
    // The same site, no read: gathered in memory.
    expect(notes.add('wf_a', 'https://x.com')).toBeNull();
    expect(notes.add('wf_a', null)).toBeNull();
    // A fresh read writes what was gathered (www. is the same site).
    now = 3_000;
    expect(notes.add('wf_a', 'https://www.x.com', { freshRead: true })).toEqual({ count: 3, origin: 'https://www.x.com' });
    // Gathered from memory, no read: waits.
    now = 20_000;
    expect(notes.add('wf_a', 'https://x.com')).toBeNull();
    // Another site: at once, its own count; a third one a moment later too.
    now = 26_000;
    expect(notes.add('wf_a', 'https://y.com')).toEqual({ count: 1, origin: 'https://y.com' });
    now = 26_500;
    expect(notes.add('wf_a', 'https://w.com')).toEqual({ count: 1, origin: 'https://w.com' });
    // A flood of made-up sites: what is left of the burst, then one write per 5 s.
    let writes = 0;
    for (let i = 0; i < 100; i++) {
      now = 27_000 + i * 100;
      if (notes.add('wf_a', `https://s${i}.example`)) writes += 1;
    }
    expect(writes).toBeGreaterThanOrEqual(2);
    expect(writes).toBeLessThanOrEqual(4);
    // 10 minutes on, a memory-only refusal writes what was gathered.
    now = 27_000 + 10 * 60_000;
    expect(notes.add('wf_a', null)).toMatchObject({ origin: 'https://s99.example' });
    expect(notes.add('wf_b', 'https://z.com')).toEqual({ count: 1, origin: 'https://z.com' });
  });

  it('round 4: three sites refused within a second all show; a fourth waits for the pace', () => {
    let now = 0;
    const notes = new RefusedNotes(600_000, 10, () => now);
    expect(notes.add('wf_a', 'https://a.com')).not.toBeNull();
    now = 300;
    expect(notes.add('wf_a', 'https://b.com')).not.toBeNull();
    now = 600;
    expect(notes.add('wf_a', 'https://c.com')).not.toBeNull();
    now = 900;
    expect(notes.add('wf_a', 'https://d.com')).toBeNull();
    now = 5_000;
    expect(notes.add('wf_a', 'https://d.com')).toEqual({ count: 2, origin: 'https://d.com' });
  });

  it('a write that failed gives its count back', () => {
    let now = 0;
    const notes = new RefusedNotes(600_000, 10, () => now);
    const first = notes.add('wf_a', 'https://x.com')!;
    notes.restore('wf_a', first.count);
    now = 6_000;
    expect(notes.add('wf_a', 'https://x.com', { freshRead: true })).toEqual({ count: 2, origin: 'https://x.com' });
  });
});

describe('FormKeyList', () => {
  it('answers from a list under 30 s old, says when it is stale, follows reads', () => {
    let now = 0;
    const list = new FormKeyList(30_000, () => now);
    expect(list.has('wf_a')).toBeUndefined();
    expect(list.stale(5_000)).toBe(true);
    list.set(['wf_a']);
    expect(list.has('wf_a')).toBe(true);
    expect(list.has('wf_b')).toBe(false);
    expect(list.stale(5_000)).toBe(false);
    now = 5_000;
    expect(list.stale(5_000)).toBe(true);
    list.add('wf_b');
    expect([list.has('wf_a'), list.has('wf_b')]).toEqual([true, true]);
    // A replaced key: gone, and the list wants a read (its replacement is newer).
    list.drop('wf_a');
    expect(list.has('wf_b')).toBeUndefined();
    expect(list.stale(5_000)).toBe(true);
    list.set(['wf_b', 'wf_c']);
    // A key it never held changes nothing.
    list.drop('wf_x');
    expect([list.has('wf_a'), list.has('wf_c')]).toEqual([false, true]);
    now = 35_000;
    expect(list.has('wf_b')).toBeUndefined();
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
