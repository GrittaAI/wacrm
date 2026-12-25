import { describe, expect, it } from 'vitest';

import { adReferralFrom } from '@/lib/whatsapp/inbound/waha-translate';

import {
  apiLeadSource,
  cleanDetail,
  detailSummary,
  handEdit,
  IMPORT_LEAD_SOURCE,
  inboundLeadSource,
  isLeadSource,
  matchesSource,
  parseSourceFilter,
  shortUrl,
} from './sources';

describe('inboundLeadSource', () => {
  it('reads a Cloud API ad referral as a Meta ad with its headline', () => {
    const referral = {
      source_url: 'https://fb.me/ad123',
      source_id: '120210000000',
      source_type: 'ad',
      headline: 'New Year fat loss',
      body: 'Join now',
      ctwa_clid: 'abc',
    };
    expect(inboundLeadSource(referral)).toEqual({
      source: 'meta_ad',
      detail: {
        ad_id: '120210000000',
        ad_name: 'New Year fat loss',
        ad_url: 'https://fb.me/ad123',
        ad_type: 'ad',
      },
    });
  });

  it("reads WAHA's ctwaContext (translated) as a Meta ad", () => {
    const referral = adReferralFrom({
      sourceUrl: 'https://fb.me/xyz',
      sourceId: '555',
      sourceType: 'ad',
      title: '21 day challenge',
    });
    expect(inboundLeadSource(referral)).toEqual({
      source: 'meta_ad',
      detail: { ad_id: '555', ad_name: '21 day challenge', ad_url: 'https://fb.me/xyz', ad_type: 'ad' },
    });
  });

  it('is WhatsApp when WAHA passed no ad (it does not always)', () => {
    expect(inboundLeadSource(adReferralFrom({}))).toEqual({ source: 'whatsapp', detail: {} });
    expect(inboundLeadSource(undefined)).toEqual({ source: 'whatsapp', detail: {} });
    expect(inboundLeadSource({ source_type: 'ad' })).toEqual({ source: 'whatsapp', detail: {} });
  });
});

describe('apiLeadSource', () => {
  it('defaults to other (an API caller can be anything)', () => {
    expect(apiLeadSource({ phone: '+14155550123' })).toEqual({ ok: true, source: 'other', detail: {} });
  });

  it('takes a known source and a cleaned detail', () => {
    expect(
      apiLeadSource({
        lead_source: 'meta_lead_form',
        lead_source_detail: { form_name: ' Fat loss form ', nested: { a: 1 }, bogus: 'x' },
      }),
    ).toEqual({ ok: true, source: 'meta_lead_form', detail: { form_name: 'Fat loss form' } });
  });

  it('refuses an unknown source', () => {
    const r = apiLeadSource({ lead_source: 'tiktok' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('whatsapp');
  });
});

describe('import and hand-made', () => {
  it('imports are Imported with no detail', () => {
    expect(IMPORT_LEAD_SOURCE).toEqual({ lead_source: 'import', lead_source_detail: {} });
  });

  it('a hand edit to referral keeps the referring contact', () => {
    const id = '0b9f1a8e-4c2d-4d6a-9b1e-2f3a4b5c6d7e';
    expect(handEdit({}, { source: 'referral', referredBy: id })).toEqual({
      lead_source: 'referral',
      lead_source_detail: { referred_by_contact_id: id },
    });
  });

  it('a hand edit keeps what was recorded automatically but drops the old note, referrer and backfill flag', () => {
    expect(
      handEdit(
        { ad_name: 'Promo', note: 'old', referred_by_contact_id: '0b9f1a8e-4c2d-4d6a-9b1e-2f3a4b5c6d7e', backfill: true },
        { source: 'other', note: 'Met at the gym' },
      ),
    ).toEqual({ lead_source: 'other', lead_source_detail: { ad_name: 'Promo', note: 'Met at the gym' } });
  });

  it('a referral contact is only kept for referral', () => {
    expect(handEdit({}, { source: 'manual', referredBy: '0b9f1a8e-4c2d-4d6a-9b1e-2f3a4b5c6d7e' })).toEqual({
      lead_source: 'manual',
      lead_source_detail: {},
    });
  });
});

describe('cleanDetail', () => {
  it('drops unknown keys, empties and bad ids, and caps length', () => {
    const d = cleanDetail({
      utm_source: 'facebook',
      utm_medium: '',
      referred_by_contact_id: 'not-an-id',
      page_url: `https://coach.com/${'x'.repeat(500)}`,
      note: 'n'.repeat(500),
      evil: '<script>',
      backfill: 'yes',
    });
    expect(d).toEqual({ utm_source: 'facebook', page_url: `https://coach.com/${'x'.repeat(500)}`.slice(0, 300), note: 'n'.repeat(200) });
  });

  it('keeps only http(s) addresses as the ad link, page and referrer', () => {
    expect(
      cleanDetail({
        ad_url: 'javascript:alert(1)',
        page_url: 'data:text/html,<b>x</b>',
        referrer: 'not an address',
        utm_source: 'ok',
      }),
    ).toEqual({ utm_source: 'ok' });
    expect(cleanDetail({ ad_url: 'https://fb.me/1', page_url: 'http://coach.com/join', referrer: 'https://google.com/' })).toEqual({
      ad_url: 'https://fb.me/1',
      page_url: 'http://coach.com/join',
      referrer: 'https://google.com/',
    });
  });

  it('is empty for non-objects', () => {
    expect(cleanDetail(null)).toEqual({});
    expect(cleanDetail(['a'])).toEqual({});
    expect(cleanDetail('x')).toEqual({});
  });
});

describe('detailSummary, filter helpers', () => {
  it('summarises per source', () => {
    expect(detailSummary('meta_ad', { ad_name: 'Promo', ad_id: '1' })).toBe('Promo');
    expect(detailSummary('meta_lead_form', { form_name: 'Form A' })).toBe('Form A');
    expect(detailSummary('website', { page_url: 'https://coach.com/join/?x=1', utm_campaign: 'newyear' })).toBe(
      'coach.com/join · newyear',
    );
    expect(detailSummary('other', { note: 'Gym flyer' })).toBe('Gym flyer');
    expect(detailSummary('whatsapp', {})).toBeNull();
  });

  it('shortUrl tolerates junk', () => {
    expect(shortUrl('https://a.com/')).toBe('a.com');
    expect(shortUrl('not a url')).toBe('not a url');
  });

  it('parses and matches the filter', () => {
    expect(parseSourceFilter('website')).toBe('website');
    expect(parseSourceFilter('bogus')).toBe('all');
    expect(parseSourceFilter(null)).toBe('all');
    expect(matchesSource({ lead_source: 'website' }, 'website')).toBe(true);
    expect(matchesSource({ lead_source: 'manual' }, 'website')).toBe(false);
    expect(matchesSource({ lead_source: 'manual' }, 'all')).toBe(true);
    expect(isLeadSource('meta_ad')).toBe(true);
    expect(isLeadSource('Meta')).toBe(false);
  });
});
