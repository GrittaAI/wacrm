import type { ProgressSettings } from './types';

/**
 * Is this inbound WhatsApp message a progress photo?
 *
 * Rule (per account, see ProgressSettings):
 *   - the account has capture enabled, and
 *   - it is an image (or video) with media, and
 *   - the contact carries one of the client tags, OR the caption
 *     contains one of the keywords (whole words; case, hyphens and
 *     spacing ignored, so "Check-in", "check in" and "#checkin" match
 *     the keyword "check-in" alike).
 */

export type ProgressMatch =
  | { matched: true; reason: 'client_tag' | 'caption_keyword' }
  | {
      matched: false;
      reason: 'disabled' | 'not_media' | 'no_media' | 'no_rule_matched';
    };

export interface ClassifyInput {
  /** messages.content_type. */
  contentType: string;
  /** Media URL / key; nothing to file without it. */
  mediaUrl: string | null | undefined;
  caption: string | null | undefined;
  /** Names of the tags on the sending contact. */
  contactTagNames: readonly string[];
  settings: ProgressSettings;
}

/**
 * Lower-case, unicode-normalised, separators collapsed to one space.
 * "Check-In", "check_in" and "check  in" all become "check in".
 */
export function normalizeTerm(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_\-–—]+/gu, ' ')
    .trim();
}

/** The keyword with separators removed too: "check in" → "checkin". */
function compact(value: string): string {
  return value.replace(/ /g, '');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** First keyword found in the caption as a whole word, or null. */
export function matchCaptionKeyword(
  caption: string | null | undefined,
  keywords: readonly string[]
): string | null {
  if (!caption) return null;
  const text = normalizeTerm(caption);
  if (!text) return null;
  for (const keyword of keywords) {
    const term = normalizeTerm(keyword);
    if (!term) continue;
    // "check in" also matches "checkin" and vice versa.
    const variants = new Set([term, compact(term)]);
    for (const variant of variants) {
      const pattern = new RegExp(
        `(^|[^\\p{L}\\p{N}])${escapeRegExp(variant).replace(/ /g, ' ?')}(?=$|[^\\p{L}\\p{N}])`,
        'u'
      );
      if (pattern.test(text)) return keyword;
    }
  }
  return null;
}

export function hasClientTag(
  contactTagNames: readonly string[],
  clientTagNames: readonly string[]
): boolean {
  const wanted = new Set(clientTagNames.map(normalizeTerm).filter(Boolean));
  return contactTagNames.some((name) => wanted.has(normalizeTerm(name)));
}

const MEDIA_TYPES = new Set(['image', 'video']);

export function classifyProgressMedia(input: ClassifyInput): ProgressMatch {
  if (!input.settings.enabled) return { matched: false, reason: 'disabled' };
  if (!MEDIA_TYPES.has(input.contentType)) {
    return { matched: false, reason: 'not_media' };
  }
  if (!input.mediaUrl) return { matched: false, reason: 'no_media' };
  if (hasClientTag(input.contactTagNames, input.settings.clientTagNames)) {
    return { matched: true, reason: 'client_tag' };
  }
  if (matchCaptionKeyword(input.caption, input.settings.captionKeywords)) {
    return { matched: true, reason: 'caption_keyword' };
  }
  return { matched: false, reason: 'no_rule_matched' };
}
