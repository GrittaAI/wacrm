import type { ClientLifecycle, ClientStatus } from './types';
import { daysBetween } from './zoned-time';
import type { CheckinDisplay } from './schedule';

/**
 * A client's status on the Clients list. The most urgent rule wins:
 *
 *   paused / ended   the coach paused or ended the package
 *   waiting          a check-in waits for review, or the client's
 *                    last message has no reply yet
 *   at_risk          the last two check-ins were missed, or nothing
 *                    from the client for `atRiskQuietDays`
 *   missed           the latest check-in is late past the grace period
 *   ending_soon      the package ends within `endingSoonDays`
 *   new              in the first 7 days
 *   on_track         none of the above
 */

export interface StatusInput {
  lifecycle: ClientLifecycle;
  startDate: string;
  endDate: string;
  /** Today in the client's timezone, YYYY-MM-DD. */
  today: string;
  now: Date;
  /** Check-ins newest first, as displayed (open / missed / …). */
  checkins: readonly CheckinDisplay[];
  /** The client's last message is inbound and unanswered. */
  awaitingReply: boolean;
  /** Last message, meal or check-in from the client (ISO), if any. */
  lastClientActivityAt: string | null;
  atRiskQuietDays: number;
  endingSoonDays: number;
}

export interface StatusResult {
  status: ClientStatus;
  reason:
    | 'paused'
    | 'ended'
    | 'checkin_to_review'
    | 'message_unanswered'
    | 'two_missed'
    | 'quiet'
    | 'missed'
    | 'ending_soon'
    | 'new'
    | 'on_track';
}

export function computeClientStatus(input: StatusInput): StatusResult {
  if (input.lifecycle === 'ended' || input.today > input.endDate) {
    return { status: 'ended', reason: 'ended' };
  }
  if (input.lifecycle === 'paused') return { status: 'paused', reason: 'paused' };

  if (input.checkins.includes('submitted')) {
    return { status: 'waiting', reason: 'checkin_to_review' };
  }
  if (input.awaitingReply) {
    return { status: 'waiting', reason: 'message_unanswered' };
  }

  const [latest, previous] = input.checkins;
  if (latest === 'missed' && previous === 'missed') {
    return { status: 'at_risk', reason: 'two_missed' };
  }
  const started = daysBetween(input.startDate, input.today);
  const quietSince = input.lastClientActivityAt
    ? (input.now.getTime() - new Date(input.lastClientActivityAt).getTime()) /
      86_400_000
    : started;
  if (started >= input.atRiskQuietDays && quietSince >= input.atRiskQuietDays) {
    return { status: 'at_risk', reason: 'quiet' };
  }
  if (latest === 'missed') return { status: 'missed', reason: 'missed' };

  const left = daysBetween(input.today, input.endDate);
  if (left <= input.endingSoonDays) {
    return { status: 'ending_soon', reason: 'ending_soon' };
  }
  if (started < 7) return { status: 'new', reason: 'new' };
  return { status: 'on_track', reason: 'on_track' };
}

/** Sort key: most urgent first, then by name. */
export function statusRank(status: ClientStatus): number {
  return [
    'waiting',
    'at_risk',
    'missed',
    'ending_soon',
    'new',
    'on_track',
    'paused',
    'ended',
  ].indexOf(status);
}
