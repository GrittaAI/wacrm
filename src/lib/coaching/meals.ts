import { matchCaptionKeyword, normalizeTerm } from '@/lib/coach-progress/classify';
import type { Meal } from './types';

/**
 * Where a client's WhatsApp photo goes.
 *
 *   1. A caption naming a meal ("lunch", "my breakfast") → that meal.
 *   2. A caption that says progress / check-in → progress photos.
 *   3. Any other food word ("meal", "food") or no caption → by the
 *      client's local time: before 11 breakfast, 11–16 lunch,
 *      16–19 snacks, from 19 dinner.
 *   4. Three or more photos within minutes on the check-in day, with
 *      no caption, look like front/side/back → progress.
 *
 * Only coaching clients' photos are ever sorted; the caller checks that.
 */

export type PhotoDestination =
  | { kind: 'meal'; meal: Meal; reason: 'caption' | 'time' }
  | { kind: 'progress'; reason: 'caption' | 'burst' };

const MEAL_WORDS: Record<Exclude<Meal, 'other'>, string[]> = {
  breakfast: ['breakfast', 'brekkie', 'nashta'],
  lunch: ['lunch'],
  snacks: ['snack', 'snacks', 'pre workout', 'post workout'],
  dinner: ['dinner', 'supper'],
};

export function mealByTime(localHour: number): Exclude<Meal, 'other'> {
  if (localHour < 11) return 'breakfast';
  if (localHour < 16) return 'lunch';
  if (localHour < 19) return 'snacks';
  return 'dinner';
}

export function mealFromCaption(caption: string | null | undefined): Meal | null {
  if (!caption || !normalizeTerm(caption)) return null;
  for (const meal of ['breakfast', 'lunch', 'snacks', 'dinner'] as const) {
    if (matchCaptionKeyword(caption, MEAL_WORDS[meal])) return meal;
  }
  return null;
}

export interface PhotoContext {
  caption: string | null | undefined;
  localHour: number;
  /** Progress words from the account (064's caption_keywords). */
  progressKeywords: readonly string[];
  /** Other photos from this client in the last few minutes, no caption. */
  recentUncaptionedPhotos: number;
  isCheckinDay: boolean;
}

export const BURST_SIZE = 3;

export function sortClientPhoto(ctx: PhotoContext): PhotoDestination {
  const meal = mealFromCaption(ctx.caption);
  if (meal) return { kind: 'meal', meal, reason: 'caption' };
  if (matchCaptionKeyword(ctx.caption, ctx.progressKeywords)) {
    return { kind: 'progress', reason: 'caption' };
  }
  const uncaptioned = !ctx.caption || !normalizeTerm(ctx.caption);
  if (
    uncaptioned &&
    ctx.isCheckinDay &&
    ctx.recentUncaptionedPhotos + 1 >= BURST_SIZE
  ) {
    return { kind: 'progress', reason: 'burst' };
  }
  return { kind: 'meal', meal: mealByTime(ctx.localHour), reason: 'time' };
}
