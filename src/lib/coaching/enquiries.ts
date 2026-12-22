/**
 * The Enquiries board: one pipeline per account (pipelines.is_enquiries)
 * whose stages carry stable keys, so the app can move cards whatever
 * the coach renamed the columns to.
 */

export const ENQUIRY_STAGE_KEYS = [
  'new',
  'replied',
  'call_booked',
  'payment_pending',
  'won',
  'lost',
] as const;
export type EnquiryStageKey = (typeof ENQUIRY_STAGE_KEYS)[number];

export const LOST_REASONS = ['price', 'timing', 'no_reply', 'other'] as const;
export type LostReason = (typeof LOST_REASONS)[number];

export function isEnquiryStageKey(value: unknown): value is EnquiryStageKey {
  return ENQUIRY_STAGE_KEYS.includes(value as EnquiryStageKey);
}

export function isLostReason(value: unknown): value is LostReason {
  return LOST_REASONS.includes(value as LostReason);
}

/** deals.status that goes with a stage. */
export function dealStatusFor(key: EnquiryStageKey | null): 'open' | 'won' | 'lost' {
  if (key === 'won') return 'won';
  if (key === 'lost') return 'lost';
  return 'open';
}

/**
 * When the coach replies on WhatsApp, an enquiry in New moves to
 * Replied. Later stages are the coach's to move.
 */
export function stageAfterCoachReply(key: EnquiryStageKey | null): EnquiryStageKey | null {
  return key === 'new' ? 'replied' : null;
}

/** How long someone has been waiting for the coach's answer. */
export type WaitLevel = 'none' | 'fresh' | 'waiting' | 'overdue';

export function waitLevel(
  lastInboundAt: string | null,
  lastOutboundAt: string | null,
  now: Date
): { level: WaitLevel; minutes: number } {
  if (!lastInboundAt) return { level: 'none', minutes: 0 };
  const inbound = new Date(lastInboundAt).getTime();
  if (lastOutboundAt && new Date(lastOutboundAt).getTime() >= inbound) {
    return { level: 'none', minutes: 0 };
  }
  const minutes = Math.max(0, Math.floor((now.getTime() - inbound) / 60_000));
  if (minutes < 60) return { level: 'fresh', minutes };
  if (minutes < 24 * 60) return { level: 'waiting', minutes };
  return { level: 'overdue', minutes };
}

/** "5m", "3h", "2d": the wait as the card shows it. */
export function shortDuration(minutes: number): { unit: 'm' | 'h' | 'd'; value: number } {
  if (minutes < 60) return { unit: 'm', value: Math.max(1, minutes) };
  if (minutes < 24 * 60) return { unit: 'h', value: Math.floor(minutes / 60) };
  return { unit: 'd', value: Math.floor(minutes / (24 * 60)) };
}
