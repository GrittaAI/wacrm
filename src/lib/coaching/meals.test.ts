import { describe, expect, it } from 'vitest';
import { mealByTime, mealFromCaption, sortClientPhoto, type PhotoContext } from './meals';

const ctx: PhotoContext = {
  caption: null,
  localHour: 13,
  progressKeywords: ['progress', 'check-in'],
  recentUncaptionedPhotos: 0,
  isCheckinDay: false,
};

describe('meal sorting', () => {
  it('files by time of day', () => {
    expect([8, 10, 11, 15, 16, 18, 19, 23].map(mealByTime)).toEqual([
      'breakfast', 'breakfast', 'lunch', 'lunch', 'snacks', 'snacks', 'dinner', 'dinner',
    ]);
  });

  it('reads a meal from the caption', () => {
    expect(mealFromCaption('My Breakfast today!')).toBe('breakfast');
    expect(mealFromCaption('post-workout shake')).toBe('snacks');
    expect(mealFromCaption('lunchbox')).toBeNull();
    expect(mealFromCaption('')).toBeNull();
  });

  it('lets the caption beat the clock', () => {
    expect(sortClientPhoto({ ...ctx, caption: 'dinner', localHour: 9 })).toEqual({
      kind: 'meal', meal: 'dinner', reason: 'caption',
    });
  });

  it('sends progress captions to progress photos', () => {
    expect(sortClientPhoto({ ...ctx, caption: 'Check in week 3' })).toEqual({
      kind: 'progress', reason: 'caption',
    });
  });

  it('files an uncaptioned photo as the meal for that time', () => {
    expect(sortClientPhoto({ ...ctx, localHour: 20 })).toEqual({
      kind: 'meal', meal: 'dinner', reason: 'time',
    });
    expect(sortClientPhoto({ ...ctx, caption: 'food', localHour: 9 })).toEqual({
      kind: 'meal', meal: 'breakfast', reason: 'time',
    });
  });

  it('treats a burst of three uncaptioned photos on check-in day as progress', () => {
    expect(sortClientPhoto({ ...ctx, isCheckinDay: true, recentUncaptionedPhotos: 2 })).toEqual({
      kind: 'progress', reason: 'burst',
    });
    expect(sortClientPhoto({ ...ctx, isCheckinDay: true, recentUncaptionedPhotos: 1 }).kind).toBe('meal');
    expect(sortClientPhoto({ ...ctx, isCheckinDay: false, recentUncaptionedPhotos: 5 }).kind).toBe('meal');
  });
});
