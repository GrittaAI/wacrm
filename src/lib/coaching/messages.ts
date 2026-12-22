/**
 * WhatsApp texts the app sends a client. The welcome is the coach's to
 * edit; the rest are fixed. Placeholders: {first_name} {coach_name}
 * {day} {time} {link} {week}.
 */

export type MessageVars = Partial<
  Record<'first_name' | 'coach_name' | 'day' | 'time' | 'link' | 'week', string>
>;

/** Fills {placeholders}; an unknown or missing one is left empty. */
export function renderTemplate(template: string, vars: MessageVars): string {
  return template
    .replace(/\{(first_name|coach_name|day|time|link|week)\}/g, (_, key: keyof MessageVars) => vars[key] ?? '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ ([,.!?])/g, '$1')
    .trim();
}

/** "Priya Sharma" → "Priya"; nothing usable → "". */
export function firstName(name: string | null | undefined): string {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? '';
  return /\p{L}/u.test(first) ? first : '';
}

/** "09:00" → "9 AM", "18:30" → "6:30 PM". */
export function formatClock(time: string): string {
  const [h, m] = time.split(':').map(Number);
  const suffix = h < 12 ? 'AM' : 'PM';
  const hour = h % 12 === 0 ? 12 : h % 12;
  return m ? `${hour}:${String(m).padStart(2, '0')} ${suffix}` : `${hour} ${suffix}`;
}

/** The public link for a token, on the app's own origin. */
export function checkinLink(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, '')}/c/${token}`;
}
