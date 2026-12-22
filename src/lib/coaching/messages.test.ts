import { describe, expect, it } from 'vitest';
import { checkinLink, firstName, formatClock, renderTemplate } from './messages';

describe('client messages', () => {
  it('fills placeholders and tidies gaps', () => {
    expect(renderTemplate('Hi {first_name}, welcome! Link: {link}', { first_name: 'Priya', link: 'https://x/c/t' })).toBe(
      'Hi Priya, welcome! Link: https://x/c/t'
    );
    expect(renderTemplate('Hi {first_name}, welcome {unknown}', {})).toBe('Hi, welcome {unknown}');
  });

  it('picks a usable first name', () => {
    expect(firstName('Priya Sharma')).toBe('Priya');
    expect(firstName('+91 98765')).toBe('');
    expect(firstName(null)).toBe('');
  });

  it('formats clock times', () => {
    expect(formatClock('09:00')).toBe('9 AM');
    expect(formatClock('18:30')).toBe('6:30 PM');
    expect(formatClock('00:00')).toBe('12 AM');
    expect(formatClock('12:15')).toBe('12:15 PM');
  });

  it('builds the link on the app origin', () => {
    expect(checkinLink('https://crm.example.com/', 'tok')).toBe('https://crm.example.com/c/tok');
  });
});
