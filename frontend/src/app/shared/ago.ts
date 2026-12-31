const STEPS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
];
const WORDS = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/** The tracker writes times without a zone; they are UTC. */
export function toDate(time: string | null | undefined): Date | null {
  if (!time) return null;
  const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(time) ? time : `${time}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** How long ago a time was, in words: "3 days ago", "yesterday", "just now". */
export function ago(time: string | null | undefined, now = Date.now()): string {
  const date = toDate(time);
  if (!date) return '';
  const seconds = (date.getTime() - now) / 1000;
  for (const [unit, size] of STEPS) {
    if (Math.abs(seconds) >= size) return WORDS.format(Math.round(seconds / size), unit);
  }
  return 'just now';
}

const EXACT = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

/** The exact time where the reader is: "29 Dec 2026, 09:40". */
export function exactly(time: string | null | undefined): string {
  const date = toDate(time);
  return date ? EXACT.format(date) : '';
}
