import { describe, expect, it } from 'vitest';

import {
  classifyProgressMedia,
  hasClientTag,
  matchCaptionKeyword,
  normalizeTerm,
} from './classify';
import { DEFAULT_PROGRESS_SETTINGS, type ProgressSettings } from './types';

const settings = (over: Partial<ProgressSettings> = {}): ProgressSettings => ({
  ...DEFAULT_PROGRESS_SETTINGS,
  clientTagNames: [...DEFAULT_PROGRESS_SETTINGS.clientTagNames],
  captionKeywords: [...DEFAULT_PROGRESS_SETTINGS.captionKeywords],
  ...over,
});

describe('normalizeTerm', () => {
  it.each([
    ['Check-In', 'check in'],
    ['check_in', 'check in'],
    ['  check   in ', 'check in'],
    ['WEIGH—IN', 'weigh in'],
  ])('%j → %j', (input, out) => {
    expect(normalizeTerm(input)).toBe(out);
  });
});

describe('matchCaptionKeyword', () => {
  const kw = DEFAULT_PROGRESS_SETTINGS.captionKeywords;

  it.each([
    'Progress pic',
    'week 4 progress!',
    'Check-in day',
    'check in',
    '#checkin 💪',
    'CHECKIN',
    'Monday weigh-in',
    'my transformation so far',
  ])('matches %j', (caption) => {
    expect(matchCaptionKeyword(caption, kw)).not.toBeNull();
  });

  it.each([
    null,
    '',
    'progression of the lift', // not a whole word
    'checking in on you', // "checking" is not "check in"
    'lunch',
  ])('does not match %j', (caption) => {
    expect(matchCaptionKeyword(caption, kw)).toBeNull();
  });

  it('works with non-latin keywords', () => {
    expect(matchCaptionKeyword('मेरी प्रगति आज', ['प्रगति'])).toBe('प्रगति');
  });

  it('treats regex characters in keywords literally', () => {
    expect(matchCaptionKeyword('week (1) done', ['(1)'])).toBe('(1)');
    expect(matchCaptionKeyword('week 1 done', ['w..k'])).toBeNull();
  });

  it('ignores blank keywords', () => {
    expect(matchCaptionKeyword('anything', ['', '  '])).toBeNull();
  });
});

describe('hasClientTag', () => {
  it('matches case- and separator-insensitively', () => {
    expect(hasClientTag(['VIP', 'Coaching-Client'], ['coaching client'])).toBe(
      true
    );
  });
  it('is false without a matching tag', () => {
    expect(hasClientTag(['lead'], ['client'])).toBe(false);
    expect(hasClientTag([], ['client'])).toBe(false);
  });
});

describe('classifyProgressMedia', () => {
  const base = {
    contentType: 'image',
    mediaUrl: 'https://cdn.example/x.jpg',
    caption: null,
    contactTagNames: [] as string[],
    settings: settings(),
  };

  it('captures any image from a tagged client', () => {
    expect(
      classifyProgressMedia({ ...base, contactTagNames: ['Client'] })
    ).toEqual({ matched: true, reason: 'client_tag' });
  });

  it('captures an untagged contact’s image with a keyword caption', () => {
    expect(classifyProgressMedia({ ...base, caption: 'progress' })).toEqual({
      matched: true,
      reason: 'caption_keyword',
    });
  });

  it('captures videos too', () => {
    expect(
      classifyProgressMedia({
        ...base,
        contentType: 'video',
        caption: 'check-in',
      })
    ).toMatchObject({ matched: true });
  });

  it('skips images that match no rule', () => {
    expect(
      classifyProgressMedia({ ...base, caption: 'look at my dog' })
    ).toEqual({
      matched: false,
      reason: 'no_rule_matched',
    });
  });

  it('skips non-media and media without a URL', () => {
    expect(
      classifyProgressMedia({
        ...base,
        contentType: 'text',
        contactTagNames: ['client'],
      })
    ).toEqual({ matched: false, reason: 'not_media' });
    expect(
      classifyProgressMedia({
        ...base,
        contentType: 'document',
        contactTagNames: ['client'],
      })
    ).toEqual({ matched: false, reason: 'not_media' });
    expect(
      classifyProgressMedia({
        ...base,
        mediaUrl: null,
        contactTagNames: ['client'],
      })
    ).toEqual({ matched: false, reason: 'no_media' });
  });

  it('respects a disabled account', () => {
    expect(
      classifyProgressMedia({
        ...base,
        contactTagNames: ['client'],
        settings: settings({ enabled: false }),
      })
    ).toEqual({ matched: false, reason: 'disabled' });
  });

  it('uses the account’s own tags and keywords', () => {
    const custom = settings({
      clientTagNames: ['athlete'],
      captionKeywords: ['avance'],
    });
    expect(
      classifyProgressMedia({
        ...base,
        contactTagNames: ['client'],
        settings: custom,
      })
    ).toMatchObject({ matched: false });
    expect(
      classifyProgressMedia({
        ...base,
        contactTagNames: ['Athlete'],
        settings: custom,
      })
    ).toMatchObject({ matched: true, reason: 'client_tag' });
    expect(
      classifyProgressMedia({ ...base, caption: 'mi avance', settings: custom })
    ).toMatchObject({ matched: true, reason: 'caption_keyword' });
  });
});
